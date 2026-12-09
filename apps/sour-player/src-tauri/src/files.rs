//! Files and folders: the app's own folder, the logs, custom CSS, saving the diagnostics file, downloads.

use serde::Serialize;
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

fn open_folder(dir: PathBuf) -> Result<(), String> {
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    tauri_plugin_opener::open_path(dir, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_app_dir(app: AppHandle) -> Result<(), String> {
    open_folder(app.path().app_data_dir().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn open_logs_dir(app: AppHandle) -> Result<(), String> {
    open_folder(app.path().app_log_dir().map_err(|e| e.to_string())?)
}

// ---- custom CSS (Settings > Styles), kept in a file next to the settings ----

fn css_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("custom.css"))
}

#[derive(Serialize)]
pub struct CustomCss {
    content: String,
    exists: bool,
    path: String,
}

#[tauri::command]
pub fn custom_css_get(app: AppHandle) -> Result<CustomCss, String> {
    let path = css_path(&app)?;
    let content = fs::read_to_string(&path).ok();
    Ok(CustomCss {
        exists: content.is_some(),
        content: content.unwrap_or_default(),
        path: path.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub fn custom_css_save(app: AppHandle, content: String) -> Result<bool, String> {
    let path = css_path(&app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn custom_css_open_folder(app: AppHandle) -> Result<bool, String> {
    open_folder(app.path().app_config_dir().map_err(|e| e.to_string())?)?;
    Ok(true)
}

/// Saves a text file where the person picked in the save dialog (the diagnostics export). Only text-like
/// files, so this can't be used to drop programs anywhere.
#[tauri::command]
pub fn save_text_file(path: String, content: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "json" | "txt" | "log") {
        return Err("only .json, .txt or .log files".into());
    }
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn log_set_level(level: String) {
    let filter = match level.to_ascii_lowercase().as_str() {
        "debug" => log::LevelFilter::Debug,
        "warn" | "warning" => log::LevelFilter::Warn,
        "error" => log::LevelFilter::Error,
        _ => log::LevelFilter::Info,
    };
    log::set_max_level(filter);
}

/// Electron cleared only the web page's HTTP cache here. Tauri's clear_all_browsing_data would also wipe the
/// page's saved data (a sign-out), so it is never used. TODO: clear WebView2's disk cache only
/// (ICoreWebView2Profile2::ClearBrowsingData with COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE).
#[tauri::command]
pub fn clear_http_cache() -> bool {
    true
}

// ---- downloads (window.api.utils.download) ----

fn file_name(url: &str, disposition: Option<&str>) -> String {
    let from_header = disposition.and_then(|d| {
        d.split(';').find_map(|part| {
            let part = part.trim();
            let value = part.strip_prefix("filename=")?;
            Some(value.trim_matches('"').to_string())
        })
    });
    let from_url = url
        .split(['?', '#'])
        .next()
        .and_then(|u| u.rsplit('/').next())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let name = from_header
        .or(from_url)
        .unwrap_or_else(|| "download".to_string());
    // nothing that could leave the Downloads folder or upset Windows
    let clean: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let clean = clean.trim_matches(['.', ' ']).to_string();
    if clean.is_empty() {
        "download".to_string()
    } else {
        clean
    }
}

fn free_path(dir: &std::path::Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (1..1000)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|p| !p.exists())
        .unwrap_or(first)
}

async fn download(app: &AppHandle, url: &str) -> Result<PathBuf, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let response = tauri_plugin_http::reqwest::get(url)
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("the server answered {}", response.status().as_u16()));
    }
    let disposition = response
        .headers()
        .get("content-disposition")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    let path = free_path(&dir, &file_name(url, disposition.as_deref()));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

#[tauri::command]
pub async fn download_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("not a web address".into());
    }
    match download(&app, &url).await {
        Ok(path) => {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            crate::bus::toast(&app, "success", &format!("Saved {name} to Downloads"));
            Ok(())
        }
        Err(e) => {
            log::warn!("Download failed: {e}");
            crate::bus::toast(&app, "error", "The download didn't work");
            Err(e)
        }
    }
}
