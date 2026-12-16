//! MPRIS (org.mpris.MediaPlayer2.sourplayer, Citrus Player: .citrusplayer) on the session D-Bus: what desktop
//! shells, playerctl and media key daemons talk to. A port of the Electron app's linux/mpris.ts (mpris-service).
//! No session bus (a bare window manager, a container) means no MPRIS, quietly.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use serde_json::json;
use tauri::AppHandle;
use tokio::sync::mpsc;
use zbus::{
    interface,
    object_server::SignalEmitter,
    zvariant::{ObjectPath, OwnedObjectPath, Value},
};

use super::{lock, press, to_page, Changed, Now, Status};

const PATH: &str = "/org/mpris/MediaPlayer2";
const NO_TRACK: &str = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

pub struct Controls {
    tx: mpsc::UnboundedSender<Changed>,
    state: Arc<Mutex<String>>,
}

impl Controls {
    pub fn start(app: &AppHandle, now: Arc<Mutex<Now>>) -> Result<Self, String> {
        let (tx, rx) = mpsc::unbounded_channel();
        let state = Arc::new(Mutex::new("starting".to_string()));
        let app = app.clone();
        let told = state.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = serve(app, now, rx, told.clone()).await {
                log::debug!("No MPRIS: {e}");
                *lock(&told) = format!("off: {e}");
            }
        });
        Ok(Self { tx, state })
    }

    pub fn changed(&self, _now: &Now, what: Changed) {
        // where Position is read, not signalled (the MPRIS rule)
        if what != Changed::Position {
            let _ = self.tx.send(what);
        }
    }

    /// MPRIS is always on (the media session setting is for Windows, as in the Electron app)
    pub fn allow(&self, _now: &Now, _on: bool) {}

    pub fn shown(&self) -> Option<bool> {
        None
    }

    pub fn state(&self) -> String {
        lock(&self.state).clone()
    }
}

fn micros(seconds: f64) -> i64 {
    if seconds.is_finite() {
        (seconds.max(0.0) * 1e6) as i64
    } else {
        0
    }
}

/// a D-Bus object path for the song (the Electron app's track/<id>, only with the characters D-Bus takes)
fn track_id(id: &str, radio: bool) -> ObjectPath<'static> {
    let clean: String = id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let path = if radio {
        "/org/sourplayer/track/radio".to_string()
    } else if clean.is_empty() {
        NO_TRACK.to_string()
    } else {
        format!("/org/sourplayer/track/t{clean}")
    };
    ObjectPath::try_from(path).unwrap_or_else(|_| ObjectPath::from_static_str_unchecked(NO_TRACK))
}

async fn serve(
    app: AppHandle,
    now: Arc<Mutex<Now>>,
    mut rx: mpsc::UnboundedReceiver<Changed>,
    state: Arc<Mutex<String>>,
) -> zbus::Result<()> {
    let desktop = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "sour-player".into());
    let root = Root {
        app: app.clone(),
        identity: app.package_info().name.clone(),
        desktop,
    };
    let player = Player {
        app: app.clone(),
        now: now.clone(),
    };
    let connection = zbus::connection::Builder::session()?
        .serve_at(PATH, root)?
        .serve_at(PATH, player)?
        .build()
        .await?;
    // a second copy of the app (or the old Electron one still running) keeps the plain name
    let base = format!("org.mpris.MediaPlayer2.{}", crate::scheme(&app));
    let taken = connection.request_name(base.as_str()).await;
    let name = match taken {
        Ok(()) => base,
        Err(_) => {
            let other = format!("{base}.instance{}", std::process::id());
            connection.request_name(other.as_str()).await?;
            other
        }
    };
    *lock(&state) = format!("ready ({name})");

    let player = connection
        .object_server()
        .interface::<_, Player>(PATH)
        .await?;
    while let Some(what) = rx.recv().await {
        let emitter = player.signal_emitter();
        let iface = player.get().await;
        let sent = match what {
            Changed::Song => {
                let metadata = iface.metadata_changed(emitter).await;
                // CanSeek goes with the song (none, or a radio station: no seeking); shells that only update
                // from PropertiesChanged would otherwise keep the start-up "no" for every song
                let seek = iface.can_seek_changed(emitter).await;
                metadata.and(seek)
            }
            Changed::Lyrics => iface.metadata_changed(emitter).await,
            Changed::Status => iface.playback_status_changed(emitter).await,
            Changed::Volume => iface.volume_changed(emitter).await,
            Changed::Repeat => iface.loop_status_changed(emitter).await,
            Changed::Shuffle => iface.shuffle_changed(emitter).await,
            Changed::Seeked => {
                let position = micros(lock(&now).position);
                Player::seeked(emitter, position).await
            }
            Changed::Position => Ok(()),
        };
        drop(iface);
        if let Err(e) = sent {
            log::debug!("MPRIS: {e}");
        }
    }
    Ok(())
}

struct Root {
    app: AppHandle,
    identity: String,
    desktop: String,
}

#[interface(name = "org.mpris.MediaPlayer2")]
impl Root {
    fn raise(&self) {
        crate::window::show_main(&self.app);
    }

    fn quit(&self) {
        crate::window::quit(&self.app);
    }

    #[zbus(property)]
    fn can_quit(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_raise(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn has_track_list(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn identity(&self) -> String {
        self.identity.clone()
    }

    #[zbus(property)]
    fn desktop_entry(&self) -> String {
        self.desktop.clone()
    }

    #[zbus(property)]
    fn supported_uri_schemes(&self) -> Vec<String> {
        Vec::new()
    }

    #[zbus(property)]
    fn supported_mime_types(&self) -> Vec<String> {
        Vec::new()
    }
}

struct Player {
    app: AppHandle,
    now: Arc<Mutex<Now>>,
}

impl Player {
    fn has_song(&self) -> bool {
        lock(&self.now).song.is_some()
    }

    /// as the Electron app: the play buttons do nothing with nothing loaded
    fn press_if_song(&self, channel: &str) {
        if self.has_song() {
            press(&self.app, channel);
        }
    }
}

#[interface(name = "org.mpris.MediaPlayer2.Player")]
impl Player {
    fn next(&self) {
        self.press_if_song("renderer-player-next");
    }

    fn previous(&self) {
        self.press_if_song("renderer-player-previous");
    }

    fn pause(&self) {
        self.press_if_song("renderer-player-pause");
    }

    fn play_pause(&self) {
        self.press_if_song("renderer-player-play-pause");
    }

    fn stop(&self) {
        press(&self.app, "renderer-player-stop");
    }

    fn play(&self) {
        self.press_if_song("renderer-player-play");
    }

    /// microseconds, forward or back
    fn seek(&self, offset: i64) {
        if self.has_song() {
            to_page(&self.app, "request-seek", json!([{ "offset": offset as f64 / 1e6 }]));
        }
    }

    fn set_position(&self, track: OwnedObjectPath, position: i64) {
        // only for the song that is playing (a request for an old one is stale)
        let length = {
            let now = lock(&self.now);
            match now.song.as_ref() {
                Some(song) if track.as_str() == track_id(&song.id, song.radio).as_str() => song.length(),
                _ => return,
            }
        };
        let seconds = position as f64 / 1e6;
        if position < 0 || length.is_some_and(|l| seconds > l) {
            return;
        }
        to_page(&self.app, "request-position", json!([{ "position": seconds }]));
    }

    fn open_uri(&self, _uri: String) -> zbus::fdo::Result<()> {
        Err(zbus::fdo::Error::NotSupported("Sour Player opens songs from its servers only".into()))
    }

    #[zbus(property)]
    fn playback_status(&self) -> String {
        match lock(&self.now).status {
            Status::Playing => "Playing",
            Status::Paused => "Paused",
            Status::Stopped => "Stopped",
        }
        .into()
    }

    #[zbus(property)]
    fn loop_status(&self) -> String {
        lock(&self.now).repeat.loop_status().into()
    }

    #[zbus(property)]
    fn set_loop_status(&mut self, value: String) {
        // the page moves on to its next repeat mode and reports back (loop_status_changed)
        let current = lock(&self.now).repeat;
        if current.loop_status() != value && matches!(value.as_str(), "None" | "Track" | "Playlist") {
            to_page(&self.app, "mpris-request-toggle-repeat", json!([{ "repeat": value }]));
        }
    }

    #[zbus(property)]
    fn shuffle(&self) -> bool {
        lock(&self.now).shuffle
    }

    #[zbus(property)]
    fn set_shuffle(&mut self, value: bool) {
        if lock(&self.now).shuffle != value {
            to_page(&self.app, "mpris-request-toggle-shuffle", json!([{ "shuffle": value }]));
        }
    }

    #[zbus(property)]
    fn rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn minimum_rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn maximum_rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn volume(&self) -> f64 {
        lock(&self.now).volume
    }

    #[zbus(property)]
    fn set_volume(&mut self, value: f64) {
        if value.is_finite() {
            let volume = (value.clamp(0.0, 1.0) * 100.0).round();
            to_page(&self.app, "request-volume", json!([{ "volume": volume }]));
        }
    }

    #[zbus(property(emits_changed_signal = "false"))]
    fn position(&self) -> i64 {
        micros(lock(&self.now).position)
    }

    #[zbus(property)]
    fn metadata(&self) -> HashMap<String, Value<'static>> {
        let now = lock(&self.now);
        let mut map: HashMap<String, Value<'static>> = HashMap::new();
        let Some(song) = now.song.as_ref() else {
            map.insert(
                "mpris:trackid".into(),
                Value::new(ObjectPath::from_static_str_unchecked(NO_TRACK)),
            );
            return map;
        };
        map.insert("mpris:trackid".into(), Value::new(track_id(&song.id, song.radio)));
        map.insert("xesam:title".into(), Value::new(song.title.clone()));
        if !song.artists.is_empty() {
            map.insert("xesam:artist".into(), Value::new(song.artists.clone()));
        }
        if !song.album.is_empty() {
            map.insert("xesam:album".into(), Value::new(song.album.clone()));
        }
        if song.radio {
            return map;
        }
        if !song.album_artists.is_empty() {
            map.insert("xesam:albumArtist".into(), Value::new(song.album_artists.clone()));
        }
        if !song.genres.is_empty() {
            map.insert("xesam:genre".into(), Value::new(song.genres.clone()));
        }
        if let Some(length) = song.length() {
            map.insert("mpris:length".into(), Value::new(micros(length)));
        }
        if let Some(url) = song.art_url.clone() {
            map.insert("mpris:artUrl".into(), Value::new(url));
        }
        if let Some(number) = song.track_number {
            map.insert("xesam:trackNumber".into(), Value::new(number as i32));
        }
        if let Some(number) = song.disc_number {
            map.insert("xesam:discNumber".into(), Value::new(number as i32));
        }
        if !now.lyrics.is_empty() {
            map.insert("xesam:asText".into(), Value::new(now.lyrics.clone()));
        }
        map
    }

    #[zbus(property)]
    fn can_go_next(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_go_previous(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_play(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_pause(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_seek(&self) -> bool {
        lock(&self.now)
            .song
            .as_ref()
            .is_some_and(|s| s.length().is_some())
    }

    #[zbus(property)]
    fn can_control(&self) -> bool {
        true
    }

    #[zbus(signal)]
    async fn seeked(emitter: &SignalEmitter<'_>, position: i64) -> zbus::Result<()>;
}
