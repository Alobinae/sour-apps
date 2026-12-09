//! The tray icon: play / pause, next, previous, stop, open and quit. A left click shows the window (or hides
//! it to the tray when "minimise to tray" is on and it is showing). Citrus mode swaps the icon and the name.

use serde_json::json;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

use crate::{settings::Settings, window};

const ID: &str = "main";

pub fn exists(app: &AppHandle) -> bool {
    app.tray_by_id(ID).is_some()
}

fn icon(citrus: bool) -> Option<Image<'static>> {
    let bytes: &[u8] = if citrus {
        include_bytes!("../icons-citrus/32x32.png")
    } else {
        include_bytes!("../icons/32x32.png")
    };
    Image::from_bytes(bytes).ok()
}

fn name(citrus: bool) -> &'static str {
    if citrus {
        "Citrus Player"
    } else {
        "Sour Player"
    }
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let citrus = crate::citrus_mode(app);
    let play = MenuItem::with_id(app, "renderer-player-play-pause", "Play/Pause", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "renderer-player-next", "Next Track", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "renderer-player-previous", "Previous Track", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "renderer-player-stop", "Stop", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let open = MenuItem::with_id(app, "open", "Open main window", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&play, &next, &prev, &stop, &sep, &open, &quit])?;

    let mut builder = TrayIconBuilder::with_id(ID)
        .tooltip(name(citrus))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().0.as_str() {
            "open" => window::show_main(app),
            "quit" => window::quit(app),
            channel => crate::bus::emit(app, channel, json!([])),
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                let visible = window::main_window(app)
                    .and_then(|w| w.is_visible().ok())
                    .unwrap_or(false);
                if visible && app.state::<Settings>().bool("window_minimize_to_tray") {
                    if let Some(w) = window::main_window(app) {
                        window::hide_to_tray(&w);
                    }
                } else {
                    window::show_main(app);
                }
            }
        });
    if let Some(image) = icon(citrus) {
        builder = builder.icon(image);
    }
    builder.build(app)?;
    Ok(())
}

pub fn set_icon(app: &AppHandle, image: Image<'static>) {
    if let Some(tray) = app.tray_by_id(ID) {
        let _ = tray.set_icon(Some(image));
    }
}

/// window.api.ipc.send('sour-citrus-mode', on): kept for the next start (the tray, the window's first icon)
#[tauri::command]
pub fn citrus_mode_set(app: AppHandle, on: bool) {
    app.state::<Settings>()
        .set("sour_citrus_mode", Some(serde_json::Value::Bool(on)));
    if let Some(tray) = app.tray_by_id(ID) {
        if !cfg!(target_os = "macos") {
            let _ = tray.set_icon(icon(on));
        }
        let _ = tray.set_tooltip(Some(name(on)));
    }
}
