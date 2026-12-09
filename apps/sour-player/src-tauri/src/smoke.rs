//! The start-up check CI runs on every build (SOUR_SMOKE=1): the app waits for the page to say React is up
//! (smoke_ready, sent by the shim with a few checks of window.api), checks its native parts (the system's media
//! controls, the taskbar buttons, the mpv engine: "native" in smoke.json), writes smoke.json and quits with 0,
//! or 1 if a native check failed. If the page never says so within 90 seconds, smoke.json says why and the app
//! quits with 1.
//! SOUR_SMOKE_OUT picks where smoke.json goes (else the current folder).

use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
use tauri::AppHandle;

static DONE: AtomicBool = AtomicBool::new(false);

pub fn enabled() -> bool {
    std::env::var("SOUR_SMOKE").map(|v| v == "1").unwrap_or(false)
}

fn out_path() -> PathBuf {
    std::env::var_os("SOUR_SMOKE_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("smoke.json"))
}

fn write(app: &AppHandle, ok: bool, extra: Value) {
    let info = app.package_info();
    let window_title = crate::window::main_window(app)
        .and_then(|w| w.title().ok())
        .unwrap_or_default();
    let mut report = json!({
        "ok": ok,
        "product": info.name,
        "version": info.version.to_string(),
        "identifier": app.config().identifier,
        "windowTitle": window_title,
        "platform": std::env::consts::OS,
    });
    if let (Some(map), Value::Object(more)) = (report.as_object_mut(), extra) {
        map.extend(more);
    }
    let text = serde_json::to_string_pretty(&report).unwrap_or_default();
    if let Err(e) = std::fs::write(out_path(), text) {
        log::error!("Could not write smoke.json: {e}");
    }
}

pub fn start(app: &AppHandle) {
    if !enabled() {
        return;
    }
    log::info!("Smoke test: waiting for the page");
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(90));
        if DONE.swap(true, Ordering::SeqCst) {
            return;
        }
        write(
            &app,
            false,
            json!({ "error": "the page did not say it was ready within 90 seconds" }),
        );
        app.exit(1);
    });
}

/// Called once by the page after React has mounted. Does nothing outside the smoke test.
#[tauri::command]
pub fn smoke_ready(app: AppHandle, report: Value) {
    if !enabled() || DONE.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        let (ok, native) = native(&app);
        write(&app, ok, json!({ "page": report, "native": native }));
        // a few seconds on screen, so CI can take its screenshot, then quit
        thread::sleep(Duration::from_secs(10));
        app.exit(if ok { 0 } else { 1 });
    });
}

fn native(app: &AppHandle) -> (bool, Value) {
    let (media_ok, media) = crate::media::smoke(app);
    let thumbar = crate::thumbar::smoke(app);
    // "waiting for the taskbar button" is fine: Windows had not made it yet
    let thumbar_ok = !cfg!(windows) || !thumbar.starts_with("off") && !thumbar.contains("did not answer");
    let (mpv_ok, mpv) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(60), crate::mpv::smoke_check(app))
            .await
            .unwrap_or_else(|_| (false, json!("took over a minute")))
    });
    let ok = media_ok && thumbar_ok && mpv_ok;
    if !ok {
        log::error!("Start-up check: media {media_ok}, taskbar buttons {thumbar_ok}, mpv {mpv_ok}");
    }
    (
        ok,
        json!({
            "ok": ok,
            "media": media,
            "thumbar": thumbar,
            "mpv": mpv,
        }),
    )
}
