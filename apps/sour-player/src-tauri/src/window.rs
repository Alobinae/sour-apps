//! The main window: created here (not from the config alone) so the start-up options can shape it; where it
//! was left last time; the tray options for closing and minimising; and the mini player (a port of the
//! Electron app's sour-window.ts).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use crate::settings::{theme_of, Settings};

pub const MAIN: &str = "main";
const MIN_WIDTH: f64 = 480.0;
const MIN_HEIGHT: f64 = 120.0;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy)]
struct MiniSaved {
    bounds: Option<Bounds>,
    fullscreen: bool,
    maximized: bool,
}

#[derive(Default)]
pub struct WinState {
    /// the last size and place of the window while it was neither maximised, full screen, minimised nor
    /// the mini player: what is saved for the next start
    normal: Mutex<Option<Bounds>>,
    mini: Mutex<Option<MiniSaved>>,
    mini_bounds: Mutex<Option<Bounds>>,
    widget: AtomicBool,
    shown: AtomicBool,
    /// quitting for real (tray Quit, the app's own Quit, an update): closing must not hide to the tray
    pub quitting: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

pub fn started_hidden() -> bool {
    std::env::args().any(|a| a == "--hidden")
}

fn bounds_of(window: &WebviewWindow) -> Option<Bounds> {
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    if size.width < 1.0 || size.height < 1.0 {
        return None;
    }
    Some(Bounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

fn apply_bounds(window: &WebviewWindow, b: Bounds) {
    let _ = window.set_size(LogicalSize::new(b.width, b.height));
    let _ = window.set_position(LogicalPosition::new(b.x, b.y));
}

fn saved_bounds(settings: &Settings) -> Option<Bounds> {
    let b: Bounds = serde_json::from_value(settings.get("bounds")?).ok()?;
    if !(b.x.is_finite() && b.y.is_finite() && b.width >= MIN_WIDTH && b.height >= MIN_HEIGHT) {
        return None;
    }
    Some(Bounds {
        width: b.width.min(10000.0),
        height: b.height.min(10000.0),
        ..b
    })
}

/// whether a good part of the window's top edge is on one of the screens (else it opens centred)
fn on_a_screen(window: &WebviewWindow, b: Bounds) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return true;
    };
    monitors.iter().any(|m| {
        let scale = m.scale_factor();
        let pos = m.position().to_logical::<f64>(scale);
        let size = m.size().to_logical::<f64>(scale);
        let (cx, cy) = (b.x + b.width.min(200.0) / 2.0, b.y + 10.0);
        cx >= pos.x && cx <= pos.x + size.width && cy >= pos.y && cy <= pos.y + size.height
    })
}

fn browser_args(settings: &Settings) -> String {
    // Tauri's own defaults are replaced by this list, so they come first
    // The web view's own media session is off: the app shows itself in Windows' media controls (media.rs,
    // whichever player plays) and the media keys reach it through those, or through its global shortcuts.
    // With both on, the app would show up twice.
    let disabled = [
        "msWebOOUI",
        "msPdfOOUI",
        "msSmartScreenProtection",
        "HardwareMediaKeyHandling",
        "MediaSessionService",
    ];
    let mut args = format!(
        "--disable-features={} --autoplay-policy=no-user-gesture-required \
         --disable-background-timer-throttling --disable-renderer-backgrounding \
         --disable-backgrounding-occluded-windows",
        disabled.join(",")
    );
    if settings.bool("disable_gpu") {
        args.push_str(" --disable-gpu");
    }
    // the server form's "Ignore CORS" / "Ignore SSL" switches (from the next start, as in Electron)
    if settings.bool("ignore_cors") {
        args.push_str(" --disable-web-security");
    }
    if settings.bool("ignore_ssl") {
        args.push_str(" --ignore-certificate-errors");
    }
    args
}

/// what the page can read synchronously before its own code runs (window.__SOUR_DESKTOP__)
fn init_script(app: &AppHandle, settings: &Settings) -> String {
    let info = app.package_info();
    let payload = json!({
        "appName": info.name,
        "citrusBuild": crate::citrus_build(app),
        "fullscreen": settings.bool("fullscreen"),
        "identifier": app.config().identifier,
        "maximized": settings.bool("maximized"),
        "platform": std::env::consts::OS,
        "scheme": crate::scheme(app),
        "smoke": crate::smoke::enabled(),
        "version": info.version.to_string(),
    });
    format!("window.__SOUR_DESKTOP__ = {payload};")
}

/// How WebKitGTK draws the page (read when the window is made). Its normal way, sharing the graphics card's
/// memory (DMA-BUF), shows a blank window on NVIDIA and some Wayland set-ups. With that off it draws everything
/// on the processor, in the page's own thread, which can freeze the app; so the graphics card draws and the
/// picture is handed over through plain memory, except with NVIDIA's driver or "Graphics acceleration" off.
/// On the computer's own libraries (appimage.rs) those match its driver: the normal way, NVIDIA too.
#[cfg(target_os = "linux")]
pub fn pick_renderer(app: &AppHandle) {
    const OFF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    const PLAIN: &str = "WEBKIT_DMABUF_RENDERER_FORCE_SHM";
    // this app's own choice, from before it restarted itself (0.17.6 and older marked it by setting both)
    const OURS: &str = "SOUR_PICKED_RENDERER";
    // set by hand: kept
    if std::env::var_os(OFF).is_some()
        && std::env::var_os(OURS).is_none()
        && std::env::var_os(PLAIN).is_none()
    {
        return;
    }
    let system = crate::appimage::on_system_libraries();
    let settings = app.state::<Settings>();
    // two starts in a row whose page never came up (the graphics driver ends it): off by itself
    let starts = settings.get(GPU_STARTS).and_then(|v| v.as_u64()).unwrap_or(0);
    if starts >= 2 {
        log::warn!("The page did not load twice: graphics acceleration is turned off");
        settings.set("disable_gpu", Some(Value::Bool(true)));
        settings.set(GPU_STARTS, None);
    }
    let processor = settings.bool("disable_gpu")
        || (!system && std::path::Path::new("/proc/driver/nvidia/version").exists());
    if !processor {
        settings.set(GPU_STARTS, Some(json!(starts + 1)));
    }
    std::env::set_var(OURS, "1");
    if system {
        // the computer's own WebKitGTK keeps its own renderer: with it switched off the window stayed black
        // (NVIDIA on Wayland, 0.17.7). "Graphics card off" only makes it draw into plain memory.
        std::env::set_var(OFF, "0");
        if processor {
            std::env::set_var(PLAIN, "1");
        } else {
            std::env::remove_var(PLAIN);
        }
    } else {
        std::env::set_var(OFF, if processor { "1" } else { "0" });
        std::env::set_var(PLAIN, "1");
    }
}

/// starts with the graphics card since the page last loaded (pick_renderer)
#[cfg(target_os = "linux")]
const GPU_STARTS: &str = "gpu_starts";

#[cfg(target_os = "linux")]
pub fn page_loaded(app: &AppHandle) {
    let settings = app.state::<Settings>();
    if settings.get(GPU_STARTS).is_some() {
        settings.set(GPU_STARTS, None);
    }
}

/// WebKitGTK's page process only ends by itself when it isn't busy: a frozen page kept playing its song after
/// the app was closed
#[cfg(target_os = "linux")]
pub fn end_page() {
    let mut command = std::process::Command::new("pkill");
    // (process names are cut to 15 letters)
    command.args(["-KILL", "-P", &std::process::id().to_string(), "WebKitWebProces"]);
    let _ = crate::appimage::without_appimage_env(&mut command).status();
}

pub fn create_main(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let settings = app.state::<Settings>();
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN)
        .cloned();
    // the first start after the Electron app opens the page that brings its data over (legacy.rs)
    let start = crate::legacy::start_page(app);
    let mut builder = match config {
        Some(mut c) => {
            if let Some(url) = start {
                c.url = url;
            }
            WebviewWindowBuilder::from_config(app, &c)?
        }
        None => WebviewWindowBuilder::new(app, MAIN, start.unwrap_or_default())
            .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
            .visible(false)
            .disable_drag_drop_handler(),
    };
    // the app draws its own title bar unless the "Linux" (system) window bar is picked
    let native_frame = settings.string("window_window_bar_style").as_deref() == Some("linux");
    builder = builder
        .title(app.package_info().name.clone())
        .decorations(native_frame)
        .theme(theme_of(settings.string("theme")))
        .initialization_script(&init_script(app, &settings));
    let saved = saved_bounds(&settings);
    if let Some(b) = saved {
        builder = builder
            .inner_size(b.width, b.height)
            .position(b.x, b.y);
    }
    #[cfg(windows)]
    {
        builder = builder.additional_browser_args(&browser_args(&settings));
    }
    #[cfg(not(windows))]
    let _ = browser_args(&settings);

    let window = builder.build()?;
    if let Some(b) = saved {
        *lock(&app.state::<WinState>().normal) = Some(b);
        if !on_a_screen(&window, b) {
            let _ = window.center();
        }
    }
    if settings.bool("maximized") {
        let _ = window.maximize();
    }
    if settings.bool("fullscreen") {
        let _ = window.set_fullscreen(true);
    }
    Ok(window)
}

/// first time the page has loaded: show the window, unless it starts in the tray
pub fn first_show(app: &AppHandle) {
    let state = app.state::<WinState>();
    if state.shown.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(window) = main_window(app) else {
        return;
    };
    let settings = app.state::<Settings>();
    let hidden = !crate::smoke::enabled()
        && (started_hidden() || settings.bool("window_start_minimized"));
    if !hidden {
        let _ = window.show();
        let _ = window.set_focus();
    } else if crate::tray::exists(app) {
        let _ = window.set_skip_taskbar(true);
    } else {
        // no tray to come back from: start minimised instead
        let _ = window.show();
        let _ = window.minimize();
    }
}

pub fn show_main(app: &AppHandle) {
    let Some(window) = main_window(app) else {
        return;
    };
    app.state::<WinState>().shown.store(true, Ordering::SeqCst);
    let _ = window.unminimize();
    let _ = window.set_skip_taskbar(false);
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn hide_to_tray(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.set_skip_taskbar(true);
    let _ = window.hide();
}

fn is_normal(window: &WebviewWindow) -> bool {
    !window.is_maximized().unwrap_or(false)
        && !window.is_fullscreen().unwrap_or(false)
        && !window.is_minimized().unwrap_or(false)
        && window.is_visible().unwrap_or(false)
}

/// the window's place for the next start (with the mini player on: the full window it came from)
pub fn save_state(app: &AppHandle) {
    let Some(window) = main_window(app) else {
        return;
    };
    let state = app.state::<WinState>();
    let settings = app.state::<Settings>();
    let mini = *lock(&state.mini);
    let (maximized, fullscreen) = match mini {
        Some(m) => (m.maximized, m.fullscreen),
        None => (
            window.is_maximized().unwrap_or(false),
            window.is_fullscreen().unwrap_or(false),
        ),
    };
    if mini.is_none() && is_normal(&window) {
        if let Some(b) = bounds_of(&window) {
            *lock(&state.normal) = Some(b);
        }
    }
    let normal = mini.and_then(|m| m.bounds).or(*lock(&state.normal));
    if let Some(b) = normal {
        settings.set("bounds", serde_json::to_value(b).ok());
    }
    settings.set("maximized", Some(Value::Bool(maximized)));
    settings.set("fullscreen", Some(Value::Bool(fullscreen)));
}

pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    let app = window.app_handle().clone();
    let Some(main) = main_window(&app) else {
        return;
    };
    let state = app.state::<WinState>();
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if main.is_minimized().unwrap_or(false) {
                let settings = app.state::<Settings>();
                if settings.bool("window_minimize_to_tray") && crate::tray::exists(&app) {
                    hide_to_tray(&main);
                }
                return;
            }
            if lock(&state.mini).is_none() && is_normal(&main) {
                if let Some(b) = bounds_of(&main) {
                    *lock(&state.normal) = Some(b);
                }
            }
        }
        WindowEvent::CloseRequested { api, .. } => {
            save_state(&app);
            let settings = app.state::<Settings>();
            if !state.quitting.load(Ordering::SeqCst)
                && settings.bool("window_exit_to_tray")
                && crate::tray::exists(&app)
            {
                api.prevent_close();
                hide_to_tray(&main);
            }
        }
        _ => {}
    }
}

pub fn quit(app: &AppHandle) {
    save_state(app);
    app.state::<WinState>().quitting.store(true, Ordering::SeqCst);
    app.exit(0);
}

// ---- commands (window.api.browser) ----

#[tauri::command]
pub fn window_minimize(app: AppHandle) {
    let Some(window) = main_window(&app) else {
        return;
    };
    if app.state::<Settings>().bool("window_minimize_to_tray") && crate::tray::exists(&app) {
        hide_to_tray(&window);
    } else {
        let _ = window.minimize();
    }
}

#[tauri::command]
pub fn window_close(app: AppHandle) {
    if let Some(window) = main_window(&app) {
        // a close request: the tray option above decides
        let _ = window.close();
    }
}

#[tauri::command]
pub fn app_quit(app: AppHandle) {
    quit(&app);
}

#[tauri::command]
pub fn window_show(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
pub fn window_devtools(app: AppHandle) {
    if let Some(window) = main_window(&app) {
        window.open_devtools();
    }
}

// ---- the mini player ----

const MINI_WIDTH: f64 = 400.0;
const MINI_HEIGHT: f64 = 160.0;

fn mini_size(state: &WinState) -> Option<Bounds> {
    let remembered = *lock(&state.mini_bounds);
    remembered.filter(|b| b.width <= 700.0 && b.height <= 320.0)
}

fn apply_mini(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<WinState>();
    if lock(&state.mini).is_none() {
        return;
    }
    if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    match mini_size(&state) {
        Some(b) => apply_bounds(window, b),
        None => {
            let _ = window.set_size(LogicalSize::new(MINI_WIDTH, MINI_HEIGHT));
        }
    }
}

fn keep_on_top(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<WinState>();
    if state.widget.load(Ordering::SeqCst) {
        // the desktop widget sits on the desktop, not over everything
        let _ = window.set_always_on_top(false);
        return;
    }
    let _ = window.set_always_on_top(true);
    #[cfg(target_os = "linux")]
    {
        // most Linux desktops only honour plain on-top plus "on every workspace"
        let _ = window.set_visible_on_all_workspaces(true);
    }
}

fn shrink(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<WinState>();
    let maximized = window.is_maximized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    let bounds = if is_normal(window) {
        bounds_of(window)
    } else {
        *lock(&state.normal)
    };
    *lock(&state.mini) = Some(MiniSaved {
        bounds,
        fullscreen,
        maximized,
    });
    let _ = window.set_min_size(Some(LogicalSize::new(300.0, 120.0)));
    let _ = window.set_resizable(true);
    if fullscreen {
        let _ = window.set_fullscreen(false);
    }
    if maximized {
        let _ = window.unmaximize();
    }
    apply_mini(app, window);
    keep_on_top(app, window);
    // window managers leave full screen / maximised a moment later and may put the old size back:
    // size it again once they're done, and put "on top" back for the ones that drop it
    let app = app.clone();
    let window = window.clone();
    thread::spawn(move || {
        let mut waited = 0;
        for wait in [150u64, 500, 1200] {
            thread::sleep(Duration::from_millis(wait - waited));
            waited = wait;
            if lock(&app.state::<WinState>().mini).is_none() {
                return;
            }
            let too_big = bounds_of(&window)
                .map(|b| b.width > 720.0 || b.height > 340.0)
                .unwrap_or(false);
            if too_big {
                apply_mini(&app, &window);
            }
            keep_on_top(&app, &window);
        }
    });
}

fn restore(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<WinState>();
    let Some(saved) = lock(&state.mini).take() else {
        return;
    };
    let _ = window.set_always_on_top(false);
    #[cfg(target_os = "linux")]
    {
        let _ = window.set_visible_on_all_workspaces(false);
    }
    let _ = window.set_min_size(Some(LogicalSize::new(MIN_WIDTH, MIN_HEIGHT)));
    if let Some(b) = saved.bounds {
        apply_bounds(window, b);
    }
    if saved.maximized {
        let _ = window.maximize();
    }
    if saved.fullscreen {
        let _ = window.set_fullscreen(true);
    }
}

/// window.api.ipc.send('sour-mini', on, { widget })
#[tauri::command]
pub fn mini_set(app: AppHandle, on: bool, widget: bool) {
    let Some(window) = main_window(&app) else {
        return;
    };
    let state = app.state::<WinState>();
    let active = lock(&state.mini).is_some();
    if on {
        state.widget.store(widget, Ordering::SeqCst);
        if active {
            keep_on_top(&app, &window);
        } else {
            shrink(&app, &window);
        }
    } else if active {
        if let Some(b) = bounds_of(&window) {
            if b.width <= 700.0 && b.height <= 320.0 {
                *lock(&state.mini_bounds) = Some(b);
            }
        }
        restore(&app, &window);
    }
}
