//! Sour Player's desktop shell. The page is the same React app the Electron build ran; it reaches this side
//! through `window.api` (src/renderer/platform/tauri-api.ts turns those calls into the commands below), and
//! hears back through the "sour-bus" event (bus.rs) and "hermes-update" (updater.rs).

mod appimage;
mod bus;
mod discord;
mod dlna;
mod files;
mod icon;
mod legacy;
mod media;
mod mpv;
#[cfg(windows)]
mod old_passwords;
mod power;
mod settings;
mod smoke;
mod tags;
mod thumbar;
mod tray;
mod updater;
mod vault;
mod window;

use serde_json::json;
use tauri::{webview::PageLoadEvent, AppHandle, Manager, RunEvent};

const CITRUS_IDENTIFIER: &str = "com.urmomnumber1.citrusplayer";

/// whether this is the Citrus Player installer (tauri.citrus.conf.json), not Sour Player's
pub fn citrus_build(app: &AppHandle) -> bool {
    app.config().identifier == CITRUS_IDENTIFIER
}

/// Citrus mode: picked in the app (kept by citrus_mode_set), else what this installer is
pub fn citrus_mode(app: &AppHandle) -> bool {
    app.state::<settings::Settings>()
        .get("sour_citrus_mode")
        .and_then(|v| v.as_bool())
        .unwrap_or_else(|| citrus_build(app))
}

/// this app's link scheme (sourplayer://, Citrus Player: citrusplayer://)
pub fn scheme(app: &AppHandle) -> &'static str {
    if citrus_build(app) {
        "citrusplayer"
    } else {
        "sourplayer"
    }
}

/// CI's start-up check only: whether this start of the exe was as a pretend mpv (and has done that)
pub fn fake_mpv() -> bool {
    mpv::fake_main()
}

/// a sourplayer:// link that came in on the command line (the second start of the app, or the first)
fn link_from_args(app: &AppHandle, args: &[String]) {
    let prefix = format!("{}://", scheme(app));
    if let Some(link) = args.iter().find(|a| a.starts_with(&prefix)) {
        bus::emit(app, "sour-deep-link", json!([link]));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // the AppImage: on the computer's own libraries where it has them (this start then only waits)
    #[cfg(target_os = "linux")]
    appimage::start_on_system_libraries();

    // Wayland has no "always on top" (the mini player) and no global shortcuts: run through X11 (XWayland), as
    // the Electron app did, wherever there is one
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() {
        // (on the computer's own WebKitGTK, NVIDIA through XWayland cannot make its buffers and the window stays
        // black: there the app is a Wayland window)
        let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t == "wayland");
        let backend = if wayland && appimage::on_system_libraries() { "wayland,x11" } else { "x11,*" };
        std::env::set_var("GDK_BACKEND", backend);
    }

    let app = tauri::Builder::default()
        // first: a second start of the app shows this one (and hands over its link)
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            window::show_main(app);
            link_from_args(app, &args);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let config_dir = app.path().app_config_dir()?;
            let settings_file = config_dir.join("settings.json");
            let fresh = !settings_file.exists();
            app.manage(settings::Settings::load(settings_file));
            app.manage(legacy::Legacy::default());
            // the first start after the Electron app: its data comes over (before the window is made)
            legacy::prepare(&handle, fresh);
            #[cfg(target_os = "linux")]
            window::pick_renderer(&handle);
            app.manage(window::WinState::default());
            app.manage(updater::Updates::default());
            app.manage(discord::Discord::default());
            app.manage(power::Power::start());

            window::create_main(&handle)?;
            // the system's media controls (tied to the main window on Windows) and the mpv engine
            app.manage(media::Media::default());
            media::start(&handle);
            app.manage(mpv::Mpv::default());
            if app
                .state::<settings::Settings>()
                .bool("window_enable_tray")
            {
                if let Err(e) = tray::create(&handle) {
                    log::warn!("No tray icon: {e}");
                }
            }

            // links: registered for this user (installed builds also register them in the installer)
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(e) = app.deep_link().register_all() {
                    log::warn!("Could not register the link scheme: {e}");
                }
            }

            // the window shows when the page has loaded; this is in case that never comes
            let late = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(8));
                window::first_show(&late);
            });

            smoke::start(&handle);
            log::info!(
                "{} {} started on {}",
                handle.package_info().name,
                handle.package_info().version,
                std::env::consts::OS
            );
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() == window::MAIN && matches!(payload.event(), PageLoadEvent::Finished) {
                #[cfg(target_os = "linux")]
                window::page_loaded(webview.app_handle());
                window::first_show(webview.app_handle());
            }
        })
        .on_window_event(window::on_window_event)
        .invoke_handler(tauri::generate_handler![
            settings::settings_get,
            settings::settings_set,
            window::window_minimize,
            window::window_close,
            window::window_show,
            window::window_devtools,
            window::app_quit,
            window::mini_set,
            tray::citrus_mode_set,
            icon::icon_set,
            power::power_save_start,
            power::power_save_stop,
            discord::discord_initialize,
            discord::discord_is_connected,
            discord::discord_set_activity,
            discord::discord_clear_activity,
            discord::discord_quit,
            // casting to speakers (dlna/mod.rs) and the tag editor (tags.rs)
            dlna::dlna_discover,
            dlna::dlna_connect,
            dlna::dlna_disconnect,
            dlna::dlna_disconnect_passive,
            dlna::dlna_play_url,
            dlna::dlna_set_next_url,
            dlna::dlna_clear_next,
            dlna::dlna_play,
            dlna::dlna_pause,
            dlna::dlna_stop,
            dlna::dlna_seek,
            dlna::dlna_volume,
            dlna::dlna_mute,
            dlna::dlna_get_position,
            dlna::dlna_set_radio_mode,
            dlna::dlna_group_add,
            dlna::dlna_group_remove,
            dlna::dlna_group_member_volume,
            dlna::dlna_group_member_mute,
            dlna::dlna_group_state,
            dlna::dlna_speaker_properties,
            dlna::dlna_set_speaker_property,
            dlna::dlna_speed_prepare,
            dlna::dlna_speed_check,
            dlna::dlna_speed_cancel,
            dlna::dlna_speed_stop,
            tags::tags_read_batch,
            tags::tags_cancel_read,
            tags::tags_write_batch,
            tags::tags_read_image,
            updater::update_check,
            updater::update_state,
            updater::update_install,
            files::open_app_dir,
            files::open_logs_dir,
            files::custom_css_get,
            files::custom_css_save,
            files::custom_css_open_folder,
            files::save_text_file,
            files::log_set_level,
            files::clear_http_cache,
            files::download_url,
            vault::vault_available,
            vault::vault_get,
            vault::vault_set,
            vault::vault_delete,
            vault::nd_login,
            smoke::smoke_ready,
            media::media_update,
            thumbar::thumbar_set,
            mpv::mpv_start,
            mpv::mpv_quit,
            mpv::mpv_running,
            mpv::mpv_command,
            mpv::mpv_time,
            mpv::mpv_quiet,
            legacy::legacy_handoff,
            legacy::legacy_imported,
            legacy::legacy_state,
            legacy::legacy_done,
        ])
        .build(tauri::generate_context!())
        .expect("Sour Player could not start");

    app.run(|handle, event| match event {
        RunEvent::ExitRequested { .. } => window::save_state(handle),
        // mpv goes with the app, and so does the page
        RunEvent::Exit => {
            mpv::kill_now(handle);
            #[cfg(target_os = "linux")]
            window::end_page();
        }
        _ => {}
    });
}
