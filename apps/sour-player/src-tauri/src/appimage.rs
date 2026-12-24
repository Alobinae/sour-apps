//! The Linux AppImage starts the app with its own folders first: LD_LIBRARY_PATH (the libraries WebKitGTK
//! came with, built on an older system), PATH, and GTK's, GIO's and GStreamer's module paths, all inside the
//! AppImage's mount ($APPDIR). The system programs the app starts (mpv for the mpv engine, ffmpeg for casting
//! at another speed) must not see them: they would load those copies instead of their own libraries and could
//! stop as they start ("version ... not found", "symbol lookup error").

use std::process::Command;

/// Gives `command` (a system program: mpv, ffmpeg) the app's environment without the AppImage's folders.
/// Outside an AppImage (and off Linux) it changes nothing.
pub(crate) fn without_appimage_env(command: &mut Command) -> &mut Command {
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("APPIMAGE").is_some() {
            if let Ok(appdir) = std::env::var("APPDIR") {
                let vars = std::env::vars_os().filter_map(|(name, value)| {
                    Some((name.into_string().ok()?, value.into_string().ok()?))
                });
                apply(command, without_appdir(vars, &appdir));
            }
        }
    }
    command
}

/// What the second start carries (start_on_system_libraries): the AppImage mount it runs from. "0", set by
/// hand, keeps the AppImage's own libraries; "1" uses the system's whatever its PulseAudio library.
#[cfg(target_os = "linux")]
const SYSTEM_LIBS: &str = "SOUR_SYSTEM_LIBS";

/// Is this the start that runs on the computer's own libraries?
#[cfg(target_os = "linux")]
pub(crate) fn on_system_libraries() -> bool {
    match (std::env::var(SYSTEM_LIBS), std::env::var("APPDIR")) {
        (Ok(mark), Ok(appdir)) => mark == appdir,
        _ => false,
    }
}

/// The AppImage's own WebKitGTK, GTK and graphics libraries come from an older system and don't match the
/// computer's graphics driver: pages stutter and freeze. Where the computer has WebKitGTK and GStreamer's
/// plugins itself, the app starts once more on those and this start only waits for it. (The app's file looks
/// for libraries inside the AppImage; only LD_LIBRARY_PATH comes before that.) A start that fails right away
/// goes on with the AppImage's own, as before.
#[cfg(target_os = "linux")]
pub(crate) fn wayland_session() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t == "wayland")
}

#[cfg(target_os = "linux")]
pub(crate) fn start_on_system_libraries() {
    let (Some(_), Ok(appdir)) = (std::env::var_os("APPIMAGE"), std::env::var("APPDIR")) else {
        return;
    };
    if on_system_libraries() {
        // the programs the app starts (mpv, ffmpeg, the browser) get the user's own search path back: this
        // start has read it already
        let rest = std::env::var("LD_LIBRARY_PATH").unwrap_or_default();
        match rest.split_once(':') {
            Some((_, rest)) => std::env::set_var("LD_LIBRARY_PATH", rest),
            None => std::env::remove_var("LD_LIBRARY_PATH"),
        }
        return;
    }
    let asked = std::env::var(SYSTEM_LIBS).ok();
    if asked.as_deref() == Some("0") {
        return;
    }
    let force = asked.as_deref() == Some("1");
    // by itself only in a Wayland session, where the AppImage's own WebKitGTK draws slowly: the app is then a
    // Wayland window (lib.rs). Through X11 the computer's WebKitGTK left the window black on NVIDIA (0.17.7).
    if !force && !wayland_session() {
        return;
    }
    let (Some(dir), Ok(exe)) = (system_libraries(force), std::env::current_exe()) else {
        return;
    };
    let mut command = Command::new(exe);
    command.args(std::env::args_os().skip(1));
    let vars = std::env::vars_os()
        .filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)));
    apply(&mut command, without_appdir(vars, &appdir));
    let mut path = vec![dir.to_string()];
    if let Ok(old) = std::env::var("LD_LIBRARY_PATH") {
        let mount = appdir.trim_end_matches('/');
        path.extend(
            old.split(':')
                .filter(|e| !e.is_empty() && *e != dir && !e.starts_with(mount))
                .map(String::from),
        );
    }
    command
        .env("LD_LIBRARY_PATH", path.join(":"))
        // (Tauri finds the app's own files through it)
        .env("APPDIR", &appdir)
        .env(SYSTEM_LIBS, &appdir);
    // NVIDIA's driver: without this the page stops being drawn after a while
    if std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        command.env("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
    let started = std::time::Instant::now();
    match command.status() {
        Ok(status) if status.success() || started.elapsed().as_secs() >= 10 => {
            std::process::exit(status.code().unwrap_or(1))
        }
        Ok(status) => {
            // ended from outside (closed by force, logging out): not a start that failed
            use std::os::unix::process::ExitStatusExt;
            if let Some(signal @ (libc::SIGHUP | libc::SIGINT | libc::SIGKILL | libc::SIGTERM)) = status.signal() {
                std::process::exit(128 + signal);
            }
            eprintln!("Sour Player did not start on the system's libraries ({status}): using its own")
        }
        Err(e) => eprintln!("Sour Player could not start on the system's libraries ({e}): using its own"),
    }
}

/// The folder of the computer's libraries, when it has all the app needs to draw the page and play a song.
/// Not with a PulseAudio library older than 17 (Ubuntu 22.04 and 24.04, Debian 12): it lacks the fix the
/// AppImage's copy has (the next songs stay silent after one that waited paused), unless `force`.
#[cfg(target_os = "linux")]
fn system_libraries(force: bool) -> Option<&'static str> {
    const NEEDED: [&str; 4] = [
        "gstreamer-1.0/libgstplayback.so",
        "gstreamer-1.0/libgstautodetect.so",
        "gstreamer-1.0/libgstlibav.so",
        // (fakevideosink: WebKitGTK's videos)
        "gstreamer-1.0/libgstdebugutilsbad.so",
    ];
    ["/usr/lib/x86_64-linux-gnu", "/usr/lib64", "/usr/lib"].into_iter().find(|dir| {
        let dir = std::path::Path::new(dir);
        if !dir.join("libwebkit2gtk-4.1.so.0").exists() {
            return false;
        }
        // pulseaudio/libpulsecommon-<version>.so
        let old_pulse = std::fs::read_dir(dir.join("pulseaudio")).is_ok_and(|files| {
            files.flatten().any(|file| {
                let name = file.file_name();
                let version = name.to_str().and_then(|n| n.strip_prefix("libpulsecommon-"));
                let major = version.and_then(|v| v.split('.').next()?.parse::<u32>().ok());
                major.is_some_and(|major| major < 17)
            })
        });
        if old_pulse && !force {
            eprintln!("Sour Player uses its own libraries: the system's PulseAudio library is older than 17");
            return false;
        }
        NEEDED.iter().all(|file| {
            let has = dir.join(file).exists();
            if !has {
                eprintln!("Sour Player uses its own libraries: the system has no {file} (GStreamer plugins: base, good, bad and libav)");
            }
            has
        })
    })
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn apply(command: &mut Command, changes: Vec<(String, Option<String>)>) {
    for (name, value) in changes {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
}

/// For every variable that points into `appdir`, its value without those entries (None: nothing is left, so
/// it goes).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn without_appdir(
    vars: impl IntoIterator<Item = (String, String)>,
    appdir: &str,
) -> Vec<(String, Option<String>)> {
    let appdir = appdir.trim_end_matches('/');
    // "/" (or a relative path) is not an AppImage mount: everything would be "inside" it
    if !appdir.starts_with('/') || appdir.len() < 2 {
        return Vec::new();
    }
    let inside = |entry: &str| {
        entry
            .strip_prefix(appdir)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    let mut changes = Vec::new();
    for (name, value) in vars {
        if !value.split(':').any(inside) {
            continue;
        }
        let kept: Vec<&str> = value
            .split(':')
            .filter(|&entry| !entry.is_empty() && !inside(entry))
            .collect();
        changes.push((name, (!kept.is_empty()).then(|| kept.join(":"))));
    }
    changes.sort();
    changes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn appimage_env() -> Vec<(String, String)> {
        vars(&[
            ("LD_LIBRARY_PATH", "/tmp/.mount_SourPlX1y2Z3/usr/lib/:/tmp/.mount_SourPlX1y2Z3/usr/lib/x86_64-linux-gnu/:/opt/mine/lib"),
            ("PATH", "/tmp/.mount_SourPlX1y2Z3/usr/bin/:/usr/local/bin:/usr/bin"),
            ("GIO_MODULE_DIR", "/tmp/.mount_SourPlX1y2Z3/usr/lib/x86_64-linux-gnu/gio/modules"),
            ("APPDIR", "/tmp/.mount_SourPlX1y2Z3"),
            ("XDG_DATA_DIRS", "/tmp/.mount_SourPlX1y2Z3/usr/share/::/usr/local/share/:/usr/share/"),
            // the GTK hook's form, with a doubled slash
            ("GTK_PATH", "/tmp/.mount_SourPlX1y2Z3//usr/lib/gtk-3.0"),
            ("HOME", "/home/someone"),
            ("APPIMAGE", "/home/someone/Apps/Sour Player.AppImage"),
            // a folder whose name only starts the same is not inside
            ("OTHER", "/tmp/.mount_SourPlX1y2Z3-other/lib"),
            ("SOMETHING", "text that mentions /tmp/.mount_SourPlX1y2Z3 in passing"),
        ])
    }

    #[test]
    fn keeps_the_appimage_folders_from_mpv() {
        let appdir = "/tmp/.mount_SourPlX1y2Z3";
        let env = appimage_env();
        let changes = without_appdir(env.clone(), appdir);
        let expected = vec![
            ("APPDIR".to_string(), None),
            ("GIO_MODULE_DIR".to_string(), None),
            ("GTK_PATH".to_string(), None),
            ("LD_LIBRARY_PATH".to_string(), Some("/opt/mine/lib".to_string())),
            ("PATH".to_string(), Some("/usr/local/bin:/usr/bin".to_string())),
            ("XDG_DATA_DIRS".to_string(), Some("/usr/local/share/:/usr/share/".to_string())),
        ];
        assert_eq!(changes, expected);
        // the same with a trailing slash on APPDIR
        assert_eq!(without_appdir(env.clone(), "/tmp/.mount_SourPlX1y2Z3/"), expected);
        // never everything: "/" or a relative path is no AppImage mount
        assert!(without_appdir(env.clone(), "/").is_empty());
        assert!(without_appdir(env, "usr").is_empty());
    }

    #[test]
    fn the_programs_command_gets_the_cleaned_environment() {
        // what ffmpeg's and mpv's Command end up with: kept parts set, emptied variables removed, the rest
        // (HOME, OTHER) inherited untouched
        let mut command = Command::new("ffmpeg");
        apply(&mut command, without_appdir(appimage_env(), "/tmp/.mount_SourPlX1y2Z3"));
        let mut set: Vec<(String, Option<String>)> = command
            .get_envs()
            .map(|(name, value)| {
                (
                    name.to_string_lossy().into_owned(),
                    value.map(|v| v.to_string_lossy().into_owned()),
                )
            })
            .collect();
        set.sort();
        assert_eq!(
            set,
            vec![
                ("APPDIR".to_string(), None),
                ("GIO_MODULE_DIR".to_string(), None),
                ("GTK_PATH".to_string(), None),
                ("LD_LIBRARY_PATH".to_string(), Some("/opt/mine/lib".to_string())),
                ("PATH".to_string(), Some("/usr/local/bin:/usr/bin".to_string())),
                ("XDG_DATA_DIRS".to_string(), Some("/usr/local/share/:/usr/share/".to_string())),
            ]
        );
        // outside an AppImage nothing is touched
        let mut plain = Command::new("ffmpeg");
        without_appimage_env(&mut plain);
        if std::env::var_os("APPIMAGE").is_none() {
            assert_eq!(plain.get_envs().count(), 0);
        }
    }
}
