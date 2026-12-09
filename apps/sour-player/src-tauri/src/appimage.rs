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
