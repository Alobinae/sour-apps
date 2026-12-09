//! Bringing over the Electron app's data on the first start (0.16 to 0.17). Not written yet: this is where it
//! goes (desktop-tauri map, step 4). Until then the Tauri app starts empty and people sign in again.
//!
//! TODO(migration) import_script, run once (a marker file in app_data_dir):
//!   - find the old data: Windows %APPDATA%\Sour Player (Citrus: Citrus Player), Linux ~/.config/Sour Player,
//!     macOS ~/Library/Application Support/Sour Player;
//!   - prefer handoff\handoff.json (written by a last 0.16.x release, if there is one); otherwise copy
//!     "Local Storage\leveldb" to a temp folder and read it (keys `_file://\0\x01<key>`, values 0x00 =
//!     UTF-16LE, 0x01 = Latin-1; skip META: keys);
//!   - config.json: bounds, maximized, fullscreen, sour_update_ring, sour_citrus_mode, disable_gpu, theme,
//!     global_media_hotkeys into settings.json; copy custom.css;
//!   - answer a script that runs before the page: `if (!localStorage.__sour_imported) { setItem(...) }`;
//!     IndexedDB pictures go through a legacy_blobs command the page writes back.
//! TODO(migration) legacy_done (the page calls it after the first good start): run the Electron uninstaller
//!   (HKCU\...\Uninstall\a17cba2e-2e4b-50ba-af42-597708bb9db0, UninstallString /S --keep-shortcuts), point
//!   the old .lnk files at the new exe (as icon.rs does), leave the old data folder for rolling back.

use tauri::AppHandle;

/// The script that puts the old app's saved data in place before the page runs (none yet).
pub fn import_script(_app: &AppHandle) -> Option<String> {
    None
}

#[tauri::command]
pub fn legacy_done() {}
