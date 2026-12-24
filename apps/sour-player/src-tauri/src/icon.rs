//! Icon packs and holiday icons (window.api.ipc.send('sour-icon', dataUrl)): the page draws the icon, the
//! window and the tray show it, and it is also put where the system looks for it once the app is closed: the
//! Windows shortcuts (desktop, Start menu, taskbar pins) and the Linux launcher icon. A port of sour-icon.ts.

use base64::Engine;
#[cfg(windows)]
use std::path::Path;
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
};
use tauri::{image::Image, AppHandle, Manager};

#[tauri::command]
pub fn icon_set(app: AppHandle, data: String) -> Result<(), String> {
    let encoded = data
        .strip_prefix("data:image/png;base64,")
        .ok_or("not a PNG data address")?;
    if encoded.len() > 2_000_000 {
        return Err("icon too big".into());
    }
    let png = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|e| e.to_string())?;
    let image = Image::from_bytes(&png).map_err(|e| e.to_string())?;
    if let Some(window) = crate::window::main_window(&app) {
        let _ = window.set_icon(image.clone());
    }
    crate::tray::set_icon(&app, image);
    std::thread::spawn(move || keep_icon(&app, &png));
    Ok(())
}

fn keep_icon(app: &AppHandle, png: &[u8]) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let mut hasher = DefaultHasher::new();
    png.hash(&mut hasher);
    let id = format!("{:016x}", hasher.finish());
    // remembers which icon was last put in place, so a restart doesn't rewrite the shortcuts again
    let stamp = dir.join("icon-stamp.txt");
    if fs::read_to_string(&stamp).ok().as_deref() == Some(id.as_str()) {
        return;
    }
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(&stamp, &id);
    #[cfg(windows)]
    windows_shortcuts(app, &dir, png);
    #[cfg(target_os = "linux")]
    linux_icon(app, png);
    #[cfg(target_os = "macos")]
    let _ = (app, png);
}

/// a .ico file holding one PNG (Windows Vista and later read these)
#[cfg_attr(not(windows), allow(dead_code))]
fn to_ico(png: &[u8]) -> Vec<u8> {
    let dim = |at: usize| -> u8 {
        let v = png
            .get(at..at + 4)
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
            .unwrap_or(256);
        if v >= 256 {
            0
        } else {
            v as u8
        }
    };
    let mut ico = Vec::with_capacity(22 + png.len());
    ico.extend_from_slice(&0u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    // the PNG header's width and height (0 means 256 or more)
    ico.push(dim(16));
    ico.push(dim(20));
    ico.push(0);
    ico.push(0);
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&32u16.to_le_bytes());
    ico.extend_from_slice(&(png.len() as u32).to_le_bytes());
    ico.extend_from_slice(&22u32.to_le_bytes());
    ico.extend_from_slice(png);
    ico
}

#[cfg(windows)]
fn windows_shortcuts(app: &AppHandle, data_dir: &Path, png: &[u8]) {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let icon_dir = data_dir.join("icon");
    let _ = fs::create_dir_all(&icon_dir);
    if let Ok(old) = fs::read_dir(&icon_dir) {
        for entry in old.flatten() {
            let _ = fs::remove_file(entry.path());
        }
    }
    // a new file name each time, so Explorer's icon cache shows the change straight away
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let base = if crate::citrus_build(app) {
        "citrus"
    } else {
        "sour"
    };
    let ico = icon_dir.join(format!("{base}-player-{stamp}.ico"));
    if fs::write(&ico, to_ico(png)).is_err() {
        return;
    }
    let quote = |p: &Path| p.to_string_lossy().replace('\'', "''");
    // the shortcuts whose target is this app get the new icon (WScript.Shell reads and writes .lnk files)
    let script = format!(
        "$exe = '{exe}'; $ico = '{ico}'; $shell = New-Object -ComObject WScript.Shell; \
         $places = @(@([Environment]::GetFolderPath('Desktop'), $false), \
         @((Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'), $true), \
         @((Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar'), $false), \
         @((Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch'), $false)); \
         foreach ($p in $places) {{ if (Test-Path -LiteralPath $p[0]) {{ \
         Get-ChildItem -LiteralPath $p[0] -Filter *.lnk -Recurse:$p[1] -ErrorAction SilentlyContinue | ForEach-Object {{ \
         try {{ $l = $shell.CreateShortcut($_.FullName); \
         if ($l.TargetPath -ieq $exe -and $l.IconLocation -ine ($ico + ',0')) {{ $l.IconLocation = $ico + ',0'; $l.Save() }} \
         }} catch {{}} }} }} }}",
        exe = quote(&exe),
        ico = quote(&ico),
    );
    powershell(&script);
}

/// Runs a PowerShell script without a window and waits for it; true when it ended with exit code 0.
/// (Also used by legacy.rs.)
#[cfg(windows)]
pub fn powershell(script: &str) -> bool {
    use std::os::windows::process::CommandExt;
    let utf16: Vec<u8> = script
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            &encoded,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "linux")]
fn linux_icon(app: &AppHandle, png: &[u8]) {
    let data_home = std::env::var_os("XDG_DATA_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| app.path().home_dir().ok().map(|h| h.join(".local").join("share")));
    let Some(data_home) = data_home else {
        return;
    };
    let hicolor = data_home.join("icons").join("hicolor");
    let name = if crate::citrus_build(app) {
        "citrus-player.png"
    } else {
        "sour-player.png"
    };
    for size in ["256x256", "512x512"] {
        let dir = hicolor.join(size).join("apps");
        let _ = fs::create_dir_all(&dir);
        let _ = fs::write(dir.join(name), png);
    }
    // tells the desktop the icon theme changed
    if let Ok(file) = fs::File::open(&hicolor) {
        let _ = file.set_modified(std::time::SystemTime::now());
    }
}
