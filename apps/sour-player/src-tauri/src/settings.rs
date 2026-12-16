//! The desktop settings file (settings.json in the app's config folder). It holds what the native side needs
//! before the page has loaded (window size, tray, start-up options) and the copies of page settings the page
//! keeps in sync (use-sync-settings-to-main.ts). Same keys and defaults as the Electron app's config.json.

use serde_json::{json, Map, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
use tauri::{AppHandle, Manager, State};

pub struct Settings {
    path: PathBuf,
    data: Mutex<Map<String, Value>>,
}

fn default_frame() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn default_for(key: &str) -> Option<Value> {
    Some(match key {
        "disable_auto_updates" => json!(false),
        "enableNeteaseTranslation" => json!(false),
        "global_media_hotkeys" => json!(true),
        "lyrics" => json!(["NetEase", "lrclib.net"]),
        "mediaSession" => json!(false),
        "playbackType" => json!("web"),
        "window_enable_tray" => json!(true),
        "window_exit_to_tray" => json!(false),
        "window_minimize_to_tray" => json!(false),
        "window_start_minimized" => json!(false),
        "window_window_bar_style" => json!(default_frame()),
        _ => return None,
    })
}

impl Settings {
    pub fn load(path: PathBuf) -> Self {
        let data = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|value| match value {
                Value::Object(map) => Some(map),
                _ => None,
            })
            .unwrap_or_default();
        Self {
            path,
            data: Mutex::new(data),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Map<String, Value>> {
        self.data.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn get(&self, key: &str) -> Option<Value> {
        self.lock().get(key).cloned().or_else(|| default_for(key))
    }

    pub fn bool(&self, key: &str) -> bool {
        matches!(self.get(key), Some(Value::Bool(true)))
    }

    pub fn string(&self, key: &str) -> Option<String> {
        match self.get(key) {
            Some(Value::String(s)) => Some(s),
            _ => None,
        }
    }

    /// `None` (or JSON null) removes the key, as the Electron store did
    pub fn set(&self, key: &str, value: Option<Value>) {
        let mut data = self.lock();
        match value {
            None | Some(Value::Null) => {
                data.remove(key);
            }
            Some(v) => {
                data.insert(key.to_string(), v);
            }
        }
        self.save(&data);
    }

    fn save(&self, data: &Map<String, Value>) {
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let Ok(text) = serde_json::to_string_pretty(&Value::Object(data.clone())) else {
            return;
        };
        // write next to it, then swap: a crash mid-write never leaves half a file
        let tmp = self.path.with_extension("json.tmp");
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, &self.path);
        }
    }
}

pub fn theme_of(value: Option<String>) -> Option<tauri::Theme> {
    match value.as_deref() {
        Some("light") => Some(tauri::Theme::Light),
        Some("system") => None,
        // the Electron app's default was dark
        _ => Some(tauri::Theme::Dark),
    }
}

#[tauri::command]
pub fn settings_get(settings: State<'_, Settings>, property: String) -> Value {
    settings.get(&property).unwrap_or(Value::Null)
}

#[tauri::command]
pub fn settings_set(
    app: AppHandle,
    settings: State<'_, Settings>,
    property: String,
    value: Option<Value>,
) {
    settings.set(&property, value);
    if property == "theme" {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_theme(theme_of(settings.string("theme")));
        }
    }
    // Windows' media overlay and lock screen follow the "Enable media session" switch at once
    if property == "mediaSession" {
        crate::media::setting_changed(&app);
    }
}
