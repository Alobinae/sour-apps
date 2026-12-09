//! System media controls: what is playing, shown by the system, and the system's buttons sent back to the
//! page. Windows: SMTC (the media overlay, the lock screen, the keyboard's media keys through Windows),
//! media_windows.rs. Linux: MPRIS over D-Bus (desktop shells, playerctl, media key daemons), media_linux.rs,
//! a port of the Electron app's src/main/features/linux/mpris.ts.
//!
//! The page says what is playing through media_update (src/renderer/platform/tauri-api.ts: on Linux from the
//! page's own MPRIS hook, on Windows from the player store). The system's requests come back on the page's
//! old channels: renderer-player-play / pause / play-pause / next / previous / stop, request-position,
//! request-seek, request-volume, mpris-request-toggle-repeat and mpris-request-toggle-shuffle.
//! None of this is required: where the system has no media controls (no D-Bus session, no SMTC), the app
//! runs without them and says nothing about it.

use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Manager};

#[cfg(windows)]
#[path = "media_windows.rs"]
mod system;

#[cfg(target_os = "linux")]
#[path = "media_linux.rs"]
mod system;

#[cfg(not(any(windows, target_os = "linux")))]
mod system {
    use super::{Changed, Now};
    use std::sync::{Arc, Mutex};
    use tauri::AppHandle;

    pub struct Controls;

    impl Controls {
        pub fn start(_app: &AppHandle, _now: Arc<Mutex<Now>>) -> Result<Self, String> {
            Err("not on this system".into())
        }

        pub fn changed(&self, _now: &Now, _what: Changed) {}

        pub fn state(&self) -> String {
            "off".into()
        }
    }
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// the song as the page describes it (tauri-api.ts toMediaSong); not every system shows every part
#[allow(dead_code)]
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Song {
    pub id: String,
    pub title: String,
    pub artists: Vec<String>,
    pub album: String,
    pub album_artists: Vec<String>,
    pub genres: Vec<String>,
    /// http(s) only: the system fetches it itself
    pub art_url: Option<String>,
    /// seconds
    pub duration: Option<f64>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    /// a radio station: no length, no cover, no seeking
    pub radio: bool,
}

#[allow(dead_code)]
impl Song {
    pub fn artist_line(&self) -> String {
        self.artists.join(", ")
    }

    pub fn length(&self) -> Option<f64> {
        self.duration.filter(|d| !self.radio && d.is_finite() && *d > 0.0)
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Playing,
    Paused,
    #[default]
    Stopped,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Repeat {
    #[default]
    None,
    All,
    One,
}

impl Repeat {
    /// MPRIS LoopStatus
    pub fn loop_status(self) -> &'static str {
        match self {
            Repeat::None => "None",
            Repeat::All => "Playlist",
            Repeat::One => "Track",
        }
    }
}

/// what the system is shown now
#[derive(Clone, Debug)]
pub struct Now {
    pub song: Option<Song>,
    pub status: Status,
    /// seconds
    pub position: f64,
    /// 0 to 1
    pub volume: f64,
    pub repeat: Repeat,
    pub shuffle: bool,
    pub lyrics: String,
}

impl Default for Now {
    fn default() -> Self {
        Self {
            song: None,
            status: Status::Stopped,
            position: 0.0,
            volume: 1.0,
            repeat: Repeat::None,
            shuffle: false,
            lyrics: String::new(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Update {
    Song { song: Option<Song> },
    Status { status: Status },
    Position { seconds: f64 },
    Seeked { seconds: f64 },
    /// 0 to 100, as the page keeps it
    Volume { volume: f64 },
    Repeat { repeat: Repeat },
    Shuffle { on: bool },
    Lyrics { text: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Changed {
    Song,
    Status,
    Position,
    Seeked,
    Volume,
    Repeat,
    Shuffle,
    Lyrics,
}

#[derive(Default)]
pub struct Media {
    now: Arc<Mutex<Now>>,
    controls: Mutex<Option<system::Controls>>,
    /// why there are none (for the start-up check)
    off: Mutex<Option<String>>,
}

fn finite(value: f64) -> f64 {
    if value.is_finite() {
        value.max(0.0)
    } else {
        0.0
    }
}

/// what changed, if anything did
fn apply(now: &mut Now, update: Update) -> Option<Changed> {
    match update {
        Update::Song { song } => {
            if now.song == song {
                return None;
            }
            now.song = song;
            now.lyrics.clear();
            Some(Changed::Song)
        }
        Update::Status { status } => {
            if now.status == status {
                return None;
            }
            now.status = status;
            Some(Changed::Status)
        }
        Update::Position { seconds } => {
            now.position = finite(seconds);
            Some(Changed::Position)
        }
        Update::Seeked { seconds } => {
            now.position = finite(seconds);
            Some(Changed::Seeked)
        }
        Update::Volume { volume } => {
            let volume = (finite(volume) / 100.0).min(1.0);
            if (now.volume - volume).abs() < f64::EPSILON {
                return None;
            }
            now.volume = volume;
            Some(Changed::Volume)
        }
        Update::Repeat { repeat } => {
            if now.repeat == repeat {
                return None;
            }
            now.repeat = repeat;
            Some(Changed::Repeat)
        }
        Update::Shuffle { on } => {
            if now.shuffle == on {
                return None;
            }
            now.shuffle = on;
            Some(Changed::Shuffle)
        }
        Update::Lyrics { text } => {
            if now.lyrics == text {
                return None;
            }
            now.lyrics = text;
            Some(Changed::Lyrics)
        }
    }
}

/// on the main thread, once the main window exists (Windows ties the controls to it)
pub fn start(app: &AppHandle) {
    let media = app.state::<Media>();
    match system::Controls::start(app, media.now.clone()) {
        Ok(controls) => *lock(&media.controls) = Some(controls),
        Err(why) => {
            // a system without media controls: nothing to tell anyone
            log::debug!("No system media controls: {why}");
            *lock(&media.off) = Some(why);
        }
    };
}

/// a message from the system's controls to the page
#[allow(dead_code)]
pub fn to_page(app: &AppHandle, channel: &str, args: Value) {
    crate::bus::emit(app, channel, args);
}

/// a button press from the system: the page's own message for it
#[allow(dead_code)]
pub fn press(app: &AppHandle, channel: &str) {
    to_page(app, channel, json!([]));
}

fn state(app: &AppHandle) -> Option<String> {
    let media = app.state::<Media>();
    let state = lock(&media.controls).as_ref().map(|c| c.state());
    state
}

/// CI's start-up check: the controls started, and take a song the way the page sends one. On Windows they must
/// (every Windows the app supports has them); elsewhere the check only reports what it found.
pub fn smoke(app: &AppHandle) -> (bool, Value) {
    let started = state(app);
    let song = Song {
        id: "smoke".into(),
        title: "Start-up check".into(),
        artists: vec!["Sour Player".into()],
        album: "CI".into(),
        duration: Some(180.0),
        ..Default::default()
    };
    for update in [
        Update::Song { song: Some(song) },
        Update::Status { status: Status::Playing },
        Update::Seeked { seconds: 10.0 },
        Update::Repeat { repeat: Repeat::All },
        Update::Shuffle { on: true },
    ] {
        media_update(app.clone(), update);
    }
    let shown = state(app);
    for update in [
        Update::Repeat { repeat: Repeat::None },
        Update::Shuffle { on: false },
        Update::Status { status: Status::Stopped },
        Update::Song { song: None },
    ] {
        media_update(app.clone(), update);
    }
    let ok = !cfg!(windows) || (started.as_deref() == Some("ready") && shown.as_deref() == Some("ready"));
    let why = lock(&app.state::<Media>().off).clone();
    (ok, json!({ "started": started, "afterSong": shown, "off": why }))
}

/// window.api.mpris.update* (and on Windows the player store): what the system shows
#[tauri::command]
pub fn media_update(app: AppHandle, update: Update) {
    let media = app.state::<Media>();
    let (changed, now) = {
        let mut now = lock(&media.now);
        match apply(&mut now, update) {
            Some(changed) => (changed, now.clone()),
            None => return,
        }
    };
    if let Some(controls) = lock(&media.controls).as_ref() {
        controls.changed(&now, changed);
    };
}
