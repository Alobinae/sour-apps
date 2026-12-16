//! Updates, Hermes Music edition: the page picks the release to take (the update rings stay in TypeScript,
//! src/renderer/platform/desktop-updates.ts) and hands over the address of its update file; this checks it,
//! downloads the new version in the background ("hermes-update" events, as the Electron app sent) and
//! installs it when the page asks.
//!
//! The update file is a release's sour-player.json (Citrus Player: citrus-player.json) in Tauri's latest.json
//! format: version, pub_date, notes and, per platform ("windows-x86_64", "linux-x86_64"), the installer's
//! address and signature. Releases only install when they are signed with the key whose public half is
//! plugins.updater.pubkey in tauri.conf.json. Signing happens at release time on the owner's computer
//! (tauri.release.conf.json turns bundle.createUpdaterArtifacts on; CI builds without the key), see
//! docs/release-desktop.md.

use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Clone, Serialize)]
pub struct HermesUpdate {
    #[serde(skip_serializing_if = "Option::is_none")]
    percent: Option<u32>,
    state: &'static str,
    version: String,
}

#[derive(Default)]
pub struct Updates {
    current: Mutex<Option<HermesUpdate>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    busy: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn publish(app: &AppHandle, update: Option<HermesUpdate>) {
    *lock(&app.state::<Updates>().current) = update.clone();
    let _ = app.emit("hermes-update", update);
}

async fn check(app: &AppHandle, url: &str) -> Result<Option<String>, String> {
    let endpoint = tauri::Url::parse(url).map_err(|e| e.to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let version = update.version.clone();
    publish(
        app,
        Some(HermesUpdate {
            percent: Some(0),
            state: "downloading",
            version: version.clone(),
        }),
    );
    let progress_app = app.clone();
    let progress_version = version.clone();
    let mut received: u64 = 0;
    let mut shown: u32 = 0;
    let downloaded = update
        .download(
            move |chunk, total| {
                received += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    let percent = ((received * 100) / total).min(100) as u32;
                    if percent != shown {
                        shown = percent;
                        publish(
                            &progress_app,
                            Some(HermesUpdate {
                                percent: Some(percent),
                                state: "downloading",
                                version: progress_version.clone(),
                            }),
                        );
                    }
                }
            },
            || {},
        )
        .await;
    match downloaded {
        Ok(bytes) => {
            *lock(&app.state::<Updates>().ready) = Some((update, bytes));
            publish(
                app,
                Some(HermesUpdate {
                    percent: None,
                    state: "ready",
                    version: version.clone(),
                }),
            );
            Ok(Some(version))
        }
        Err(e) => {
            // a download that broke off is not "downloading" forever; the page tries again later
            publish(app, None);
            Err(e.to_string())
        }
    }
}

/// Checks the update file at `url` (a release's latest.json); downloads a newer version if there is one.
/// Answers the version being taken, or nothing.
#[tauri::command]
pub async fn update_check(app: AppHandle, url: String) -> Result<Option<String>, String> {
    let updates = app.state::<Updates>();
    if lock(&updates.ready).is_some() || updates.busy.swap(true, Ordering::SeqCst) {
        return Ok(None);
    }
    let result = check(&app, &url).await;
    app.state::<Updates>().busy.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn update_state(updates: State<'_, Updates>) -> Option<HermesUpdate> {
    lock(&updates.current).clone()
}

/// Restarts into the downloaded version
#[tauri::command]
pub fn update_install(app: AppHandle) -> Result<(), String> {
    let Some((update, bytes)) = lock(&app.state::<Updates>().ready).take() else {
        return Err("no update is ready".into());
    };
    log::info!("Installing update {}", update.version);
    crate::window::save_state(&app);
    app.state::<crate::window::WinState>()
        .quitting
        .store(true, Ordering::SeqCst);
    // on Windows the installer takes over from here and this app closes
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}
