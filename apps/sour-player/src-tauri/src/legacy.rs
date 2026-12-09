//! Moving in from the Electron app (0.16 to 0.17), once, on the first start.
//!
//! Sour Player 0.16.3, the last Electron version, keeps a copy of everything its page stores (localStorage and
//! the IndexedDB stores, see its src/renderer/features/sour/updates/handoff.ts) in a handoff file:
//!   <config dir>/sour-apps-handoff/sour-player.json   (Citrus Player: citrus-player.json)
//! (%APPDATA% on Windows, ~/.config on Linux, ~/Library/Application Support on macOS).
//!
//! On a start that finds that file and hasn't imported it yet, the window opens legacy-import.html instead
//! of the app (src/renderer/platform/legacy-import.ts). That page reads the file through legacy_handoff and
//! puts every key and record back exactly as it was. It only writes into an empty page, so data this app
//! already has is never overwritten. Then it reports through legacy_imported and goes on to the app, which
//! starts signed in and set up as before. On the same start, before the window is made, the old settings file
//! (config.json: the window's place, theme, tray options...) and custom.css come over. That also happens only
//! while this app has no settings of its own yet. Once the page's data is in, the old app's saved server
//! passwords move into the vault on Windows (old_passwords.rs).
//!
//! legacy.json in app_data_dir remembers how it went, so all this happens once. A file that can't be read, or
//! an import page that never reports back, is given up on and the app starts as usual. Without a handoff file
//! nothing happens (and nothing is written, so a handoff file that turns up later is still taken).
//!
//! After the first good start with the old data (the page calls legacy_done), the Electron app goes on
//! Windows: the shortcuts still pointing at it (taskbar pins) are pointed here, then its own uninstaller runs
//! silently, keeping the shortcuts. Its data folder stays, so going back to 0.16 is still possible. That only
//! happens when every check in `old_install` passes; otherwise the old app is left alone.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager, WebviewUrl};

use crate::settings::Settings;

const MARKER: &str = "legacy.json";
/// the import page (src/renderer/legacy-import.html)
const PAGE: &str = "legacy-import.html";
/// the old page's storage plus pictures; a file bigger than this is not read in one piece
const MAX_HANDOFF: u64 = 512 * 1024 * 1024;
/// starts that opened the import page without hearing back, before giving up
const TRIES: u32 = 2;
/// how long the import page may take before the app starts without it
const REPORT_WITHIN: Duration = Duration::from_secs(180);

/// The Electron app's settings (config.json) that matter here before the page has loaded. The page sends
/// its own copies of the rest once it runs (use-sync-settings-to-main.ts).
const OLD_SETTINGS: &[&str] = &[
    "bounds",
    "maximized",
    "fullscreen",
    "theme",
    "disable_gpu",
    "disable_auto_updates",
    "sour_update_ring",
    "sour_citrus_mode",
    "global_media_hotkeys",
    "mediaSession",
    "playbackType",
    "ignore_cors",
    "ignore_ssl",
    "lyrics",
    "enableNeteaseTranslation",
    "window_enable_tray",
    "window_exit_to_tray",
    "window_minimize_to_tray",
    "window_start_minimized",
    "window_window_bar_style",
];

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Marker {
    /// started (the import page is open or was cut off), imported, kept (this app already had data), bad
    /// (the file couldn't be read), failed, timeout, gave-up
    state: String,
    #[serde(default)]
    tries: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    report: Option<Value>,
    /// legacy_done ran (after the first good start)
    #[serde(default)]
    done: bool,
    /// what became of the old app
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cleanup: Option<String>,
}

#[derive(Default)]
pub struct Legacy {
    /// the handoff file this start imports (the window opens the import page)
    pending: Mutex<Option<PathBuf>>,
    reported: AtomicBool,
    cleaning: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn marker_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join(MARKER))
}

fn unknown() -> Marker {
    Marker {
        state: "unknown".into(),
        ..Marker::default()
    }
}

/// None: never tried. A marker that can't be read counts as finished (nothing is ever imported twice).
fn read_marker(app: &AppHandle) -> Option<Marker> {
    let path = marker_path(app)?;
    match fs::read_to_string(&path) {
        Ok(text) => Some(serde_json::from_str(&text).unwrap_or_else(|_| unknown())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => Some(unknown()),
    }
}

fn write_marker(app: &AppHandle, marker: &Marker) {
    let Some(path) = marker_path(app) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let Ok(text) = serde_json::to_string_pretty(marker) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, text).is_ok() {
        let _ = fs::rename(&tmp, &path);
    }
}

/// one change to legacy.json at a time (the import page, the watchdog and the old app's removal can overlap)
static MARKER_LOCK: Mutex<()> = Mutex::new(());

fn update_marker(app: &AppHandle, change: impl FnOnce(&mut Marker)) {
    let _one_at_a_time = lock(&MARKER_LOCK);
    let mut marker = read_marker(app).unwrap_or_default();
    change(&mut marker);
    write_marker(app, &marker);
}

fn finish(app: &AppHandle, state: &str, report: Option<Value>) {
    update_marker(app, |marker| {
        marker.state = state.into();
        marker.at = Some(now());
        marker.report = report;
    });
}

fn handoff_path(app: &AppHandle) -> Option<PathBuf> {
    let name = if crate::citrus_build(app) {
        "citrus-player.json"
    } else {
        "sour-player.json"
    };
    app.path()
        .config_dir()
        .ok()
        .map(|dir| dir.join("sour-apps-handoff").join(name))
}

/// the Electron app's own data folder (its userData: config.json, custom.css)
fn old_data_dir(app: &AppHandle) -> Option<PathBuf> {
    let name = if crate::citrus_build(app) {
        "Citrus Player"
    } else {
        "Sour Player"
    };
    app.path().config_dir().ok().map(|dir| dir.join(name))
}

/// In setup, before the window is made: whether this start brings the old app's data over.
/// `fresh`: there was no settings.json yet (this app has never run, or never kept a setting).
pub fn prepare(app: &AppHandle, fresh: bool) {
    let tries = match read_marker(app) {
        None => 0,
        Some(m) if m.state == "started" => m.tries,
        Some(_) => return,
    };
    let Some(file) = handoff_path(app).filter(|p| p.is_file()) else {
        return;
    };
    if tries >= TRIES {
        log::warn!("The old app's data could not be brought over (the import never finished)");
        finish(app, "gave-up", None);
        return;
    }
    update_marker(app, |marker| {
        *marker = Marker {
            state: "started".into(),
            tries: tries + 1,
            at: Some(now()),
            ..Marker::default()
        }
    });
    if fresh {
        import_settings(app);
    }
    log::info!("Bringing the old app's data over (try {})", tries + 1);
    *lock(&app.state::<Legacy>().pending) = Some(file);
    watch(app.clone());
}

/// the old config.json's settings and custom.css, into a settings file that is still empty
fn import_settings(app: &AppHandle) {
    let Some(old) = old_data_dir(app) else {
        return;
    };
    let config = fs::read_to_string(old.join("config.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok());
    if let Some(Value::Object(map)) = config {
        let settings = app.state::<Settings>();
        let mut taken = 0;
        for key in OLD_SETTINGS {
            if let Some(value) = map.get(*key).filter(|v| !v.is_null()) {
                settings.set(key, Some(value.clone()));
                taken += 1;
            }
        }
        log::info!("Took {taken} settings from the old app");
    }
    let old_css = old.join("custom.css");
    if let Ok(dir) = app.path().app_config_dir() {
        let new_css = dir.join("custom.css");
        if old_css.is_file() && !new_css.exists() {
            let _ = fs::create_dir_all(&dir);
            if let Err(e) = fs::copy(&old_css, &new_css) {
                log::warn!("Could not copy the old custom.css: {e}");
            }
        }
    }
}

/// the import page never reporting back (it broke, or it hangs): the app starts without the old data
fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(REPORT_WITHIN);
        let legacy = app.state::<Legacy>();
        if legacy.reported.load(Ordering::SeqCst) || lock(&legacy.pending).take().is_none() {
            return;
        }
        log::warn!("The import page did not report back: starting without the old app's data");
        finish(&app, "timeout", None);
        if let Some(window) = crate::window::main_window(&app) {
            if let Ok(mut url) = window.url() {
                url.set_path("/index.html");
                url.set_query(None);
                url.set_fragment(None);
                let _ = window.navigate(url);
            }
        }
    });
}

/// The page the window opens with: the import page on the start that brings the old data over.
pub fn start_page(app: &AppHandle) -> Option<WebviewUrl> {
    lock(&app.state::<Legacy>().pending)
        .is_some()
        .then(|| WebviewUrl::App(PAGE.into()))
}

/// The handoff file as it is, for the import page (only on the start that imports).
#[tauri::command]
pub async fn legacy_handoff(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let file = lock(&app.state::<Legacy>().pending)
        .clone()
        .ok_or("nothing to bring over")?;
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let size = fs::metadata(&file).map_err(|e| e.to_string())?.len();
        if size > MAX_HANDOFF {
            return Err("the handoff file is too big".into());
        }
        fs::read(&file).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// What the import page did: { state: imported | kept | bad | failed, and how many keys and records }.
/// With the page's data in, the old app's saved passwords come over too (Windows, old_passwords.rs). The page
/// goes on to the app once this has answered.
#[tauri::command]
pub async fn legacy_imported(app: AppHandle, report: Value) {
    {
        let legacy = app.state::<Legacy>();
        if lock(&legacy.pending).take().is_none() {
            return;
        }
        legacy.reported.store(true, Ordering::SeqCst);
    }
    let state = report
        .get("state")
        .and_then(Value::as_str)
        .filter(|s| matches!(*s, "imported" | "kept" | "bad" | "failed"))
        .unwrap_or("failed")
        .to_string();
    // only numbers and a short reason are kept (never any of the data itself)
    let mut kept = Map::new();
    if let Value::Object(map) = &report {
        for (key, value) in map {
            match value {
                Value::Number(_) => {
                    kept.insert(key.clone(), value.clone());
                }
                Value::String(s) if key == "error" => {
                    kept.insert(key.clone(), Value::String(s.chars().take(200).collect()));
                }
                _ => {}
            }
        }
    }
    #[cfg(windows)]
    {
        if state == "imported" {
            if let Some(old) = old_data_dir(&app) {
                let (moved, saved) = tauri::async_runtime::spawn_blocking(move || {
                    crate::old_passwords::import(&old)
                })
                .await
                .unwrap_or((0, 0));
                kept.insert("passwords".into(), moved.into());
                kept.insert("savedPasswords".into(), saved.into());
            }
        }
    }
    let kept = Value::Object(kept);
    log::info!("The old app's data: {state} {kept}");
    finish(&app, &state, Some(kept));
}

/// How the move from the old app went (null: never tried). For the CI start-up check.
#[tauri::command]
pub fn legacy_state(app: AppHandle) -> Value {
    read_marker(&app)
        .and_then(|m| serde_json::to_value(m).ok())
        .unwrap_or(Value::Null)
}

/// The page calls this a while after a good start. After the first good start with the old app's data, the
/// old app goes (Windows); later calls, and starts without imported data, do nothing.
#[tauri::command]
pub fn legacy_done(app: AppHandle) {
    if crate::smoke::enabled() {
        return;
    }
    let Some(marker) = read_marker(&app) else {
        return;
    };
    if marker.state != "imported" || marker.done {
        return;
    }
    if app.state::<Legacy>().cleaning.swap(true, Ordering::SeqCst) {
        return;
    }
    update_marker(&app, |marker| marker.done = true);
    std::thread::spawn(move || {
        let outcome = cleanup(&app);
        log::info!("The old app: {outcome}");
        update_marker(&app, |marker| marker.cleanup = Some(outcome));
    });
}

#[cfg(not(windows))]
fn cleanup(_app: &AppHandle) -> String {
    // the old app's AppImage / .deb is the person's (or the system's) to remove
    "left as it is (nothing to do on this system)".into()
}

// ---- Windows: the Electron app's uninstall ----

/// electron-builder's install id: a UUID v5 of the appId (com.urmomnumber1.sourplayer / .citrusplayer)
#[cfg(windows)]
const SOUR_GUID: &str = "a17cba2e-2e4b-50ba-af42-597708bb9db0";
#[cfg(windows)]
const CITRUS_GUID: &str = "a8dee5eb-cbc2-51c9-a263-a34f18260644";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
struct OldInstall {
    exe: PathBuf,
    uninstaller: PathBuf,
    args: Vec<String>,
}

#[cfg(windows)]
fn lower(path: &std::path::Path) -> String {
    path.to_string_lossy()
        .trim_end_matches(|c: char| c == '\\' || c == '/')
        .to_lowercase()
}

/// `"C:\...\Uninstall Sour Player.exe" /currentuser` into the program and its arguments
#[cfg(windows)]
fn split_command(command: &str) -> Option<(PathBuf, Vec<String>)> {
    let rest = command.trim().strip_prefix('"')?;
    let end = rest.find('"')?;
    let args = rest[end + 1..]
        .split_whitespace()
        .map(str::to_string)
        .collect();
    Some((PathBuf::from(&rest[..end]), args))
}

/// The old uninstaller closes running copies of the old app before it removes it: by folder when PowerShell
/// answers, else by exe name. That name (sour-player.exe) is this app's too, so it may only run when
/// PowerShell answers it (the same two checks it makes itself).
#[cfg(windows)]
fn uninstaller_matches_by_folder() -> bool {
    use std::os::windows::process::CommandExt;
    let ok = |command: &str| {
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", command])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };
    ok("if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }")
        && ok("if ((Get-ExecutionPolicy -Scope Process) -eq 'Restricted') { exit 1 } else { exit 0 }")
}

/// The Electron app, when it is exactly what its installer left for this user and its uninstaller can't
/// touch anything of this app's. That uninstaller deletes its whole folder, so the folder must be its own.
#[cfg(windows)]
fn old_install(app: &AppHandle) -> Result<OldInstall, &'static str> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};

    let (guid, product, exe_name) = if crate::citrus_build(app) {
        (CITRUS_GUID, "Citrus Player", "citrus-player.exe")
    } else {
        (SOUR_GUID, "Sour Player", "sour-player.exe")
    };
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let entry = hkcu
        .open_subkey(format!(
            r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{guid}"
        ))
        .map_err(|_| "not installed for this user")?;
    let name: String = entry
        .get_value("DisplayName")
        .map_err(|_| "its uninstall entry has no name")?;
    if name != product {
        return Err("its uninstall entry is not the old app's");
    }
    let command: String = entry
        .get_value("UninstallString")
        .map_err(|_| "no uninstall command")?;
    let (uninstaller, args) = split_command(&command).ok_or("unreadable uninstall command")?;
    if args.iter().any(|a| a.eq_ignore_ascii_case("/allusers")) {
        return Err("installed for all users");
    }
    let expected = format!("Uninstall {product}.exe");
    if uninstaller.file_name().and_then(|n| n.to_str()) != Some(expected.as_str()) {
        return Err("the uninstall command is not the old app's uninstaller");
    }
    let dir = uninstaller
        .parent()
        .ok_or("the uninstaller has no folder")?
        .to_path_buf();
    let location: String = hkcu
        .open_subkey(format!(r"Software\{guid}"))
        .and_then(|k| k.get_value("InstallLocation"))
        .map_err(|_| "no install location")?;
    if lower(std::path::Path::new(&location)) != lower(&dir) {
        return Err("the uninstaller is not in the app's folder");
    }
    // electron-builder puts the app in a folder of its own, named after it
    if dir.file_name().and_then(|n| n.to_str()) != Some(product) {
        return Err("not in a folder of its own");
    }
    let exe = dir.join(exe_name);
    if !uninstaller.is_file()
        || !exe.is_file()
        || !dir.join("resources").join("app.asar").is_file()
    {
        return Err("the folder is not the Electron app's");
    }
    // the uninstaller closes every program whose path starts with its folder, then deletes the folder
    let me = std::env::current_exe().map_err(|_| "this app's own path is unknown")?;
    if lower(&me).starts_with(&lower(&dir)) {
        return Err("this app is installed inside the old app's folder");
    }
    if !uninstaller_matches_by_folder() {
        return Err("PowerShell does not answer, so its uninstaller would close this app too");
    }
    Ok(OldInstall {
        exe,
        uninstaller,
        args,
    })
}

/// shortcuts (desktop, Start menu, taskbar pins) that still start the old exe start this one instead
#[cfg(windows)]
fn retarget_shortcuts(old_exe: &std::path::Path, new_exe: &std::path::Path) {
    let quote = |p: &std::path::Path| p.to_string_lossy().replace('\'', "''");
    let new_dir = new_exe.parent().unwrap_or(new_exe);
    let script = format!(
        "$old = '{old}'; $new = '{new}'; $dir = '{dir}'; $shell = New-Object -ComObject WScript.Shell; \
         $places = @(@([Environment]::GetFolderPath('Desktop'), $false), \
         @((Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'), $true), \
         @((Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch'), $true)); \
         foreach ($p in $places) {{ if (Test-Path -LiteralPath $p[0]) {{ \
         Get-ChildItem -LiteralPath $p[0] -Filter *.lnk -Recurse:$p[1] -ErrorAction SilentlyContinue | ForEach-Object {{ \
         try {{ $l = $shell.CreateShortcut($_.FullName); \
         if ($l.TargetPath -ieq $old) {{ $l.TargetPath = $new; $l.WorkingDirectory = $dir; \
         if ($l.IconLocation.StartsWith($old, [StringComparison]::OrdinalIgnoreCase)) {{ $l.IconLocation = $new + ',0' }}; \
         $l.Save() }} \
         }} catch {{}} }} }} }}",
        old = quote(old_exe),
        new = quote(new_exe),
        dir = quote(new_dir),
    );
    crate::icon::powershell(&script);
}

#[cfg(windows)]
fn cleanup(app: &AppHandle) -> String {
    use std::os::windows::process::CommandExt;

    let old = match old_install(app) {
        Ok(old) => old,
        Err(why) => return format!("left in place: {why}"),
    };
    let Ok(me) = std::env::current_exe() else {
        return "left in place: this app's own path is unknown".into();
    };
    retarget_shortcuts(&old.exe, &me);
    // the next icon from the page also goes onto the shortcuts that now point here (icon.rs)
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = fs::remove_file(dir.join("icon-stamp.txt"));
    }
    // --keep-shortcuts: its desktop and Start menu shortcuts are where this app's installer put its own;
    // no --delete-app-data: its data folder stays for going back
    match std::process::Command::new(&old.uninstaller)
        .args(&old.args)
        .args(["/S", "--keep-shortcuts"])
        .current_dir(std::env::temp_dir())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        Ok(_) => "uninstalled (its data folder is kept)".into(),
        Err(e) => format!("left in place: its uninstaller did not start ({e})"),
    }
}
