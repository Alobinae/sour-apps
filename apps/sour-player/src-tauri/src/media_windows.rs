//! Windows' system media controls (SMTC) for the main window: the media overlay (volume keys, Win+A), the
//! lock screen and the keyboard's media keys. Tied to the window handle, which stays while the window is
//! hidden to the tray, so the controls keep working from there. The web view's own media session is off
//! (window.rs), so the app shows up once, under its own name. It shows up at all only while the "Enable media
//! session" setting is on (`allow`, from media.rs): with it off, as by default, Windows shows nothing.

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use serde_json::json;
use tauri::AppHandle;
use windows::{
    core::{Ref, HSTRING},
    Foundation::{TimeSpan, TypedEventHandler, Uri},
    Media::{
        AutoRepeatModeChangeRequestedEventArgs, MediaPlaybackAutoRepeatMode, MediaPlaybackStatus,
        MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
        ShuffleEnabledChangeRequestedEventArgs, SystemMediaTransportControls,
        SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
        SystemMediaTransportControlsDisplayUpdater, SystemMediaTransportControlsTimelineProperties,
    },
    Storage::Streams::RandomAccessStreamReference,
    Win32::{Foundation::HWND, System::WinRT::ISystemMediaTransportControlsInterop},
};

use super::{lock, press, to_page, Changed, Now, Repeat, Status};

/// how often the overlay's progress is brought up to date while playing
const TIMELINE_EVERY: Duration = Duration::from_secs(5);

pub struct Controls {
    smtc: SystemMediaTransportControls,
    updater: SystemMediaTransportControlsDisplayUpdater,
    timeline: SystemMediaTransportControlsTimelineProperties,
    timeline_at: Mutex<Option<Instant>>,
    /// the last update Windows turned down (for the start-up check)
    failed: Mutex<Option<String>>,
    /// the media session setting is on: the app may show up in the overlay and on the lock screen
    allowed: AtomicBool,
}

fn span(seconds: f64) -> TimeSpan {
    TimeSpan::from(Duration::from_secs_f64(if seconds.is_finite() { seconds.max(0.0) } else { 0.0 }))
}

fn text(value: &str) -> HSTRING {
    HSTRING::from(value)
}

impl Controls {
    pub fn start(app: &AppHandle, now: Arc<Mutex<Now>>) -> Result<Self, String> {
        let window = crate::window::main_window(app).ok_or("no main window")?;
        let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
        let interop = windows::core::factory::<
            SystemMediaTransportControls,
            ISystemMediaTransportControlsInterop,
        >()
        .map_err(|e| e.to_string())?;
        let smtc: SystemMediaTransportControls =
            unsafe { interop.GetForWindow(hwnd) }.map_err(|e| e.to_string())?;
        let updater = smtc.DisplayUpdater().map_err(|e| e.to_string())?;
        let timeline =
            SystemMediaTransportControlsTimelineProperties::new().map_err(|e| e.to_string())?;

        let set_up = || -> windows::core::Result<()> {
            // shown once there is a song (media_update)
            smtc.SetIsEnabled(false)?;
            smtc.SetIsPlayEnabled(true)?;
            smtc.SetIsPauseEnabled(true)?;
            smtc.SetIsStopEnabled(true)?;
            smtc.SetIsNextEnabled(true)?;
            smtc.SetIsPreviousEnabled(true)?;
            smtc.SetIsFastForwardEnabled(false)?;
            smtc.SetIsRewindEnabled(false)?;
            smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed)?;
            updater.SetType(MediaPlaybackType::Music)?;

            let to = app.clone();
            smtc.ButtonPressed(&TypedEventHandler::<SystemMediaTransportControls, SystemMediaTransportControlsButtonPressedEventArgs>::new(
                move |_, args: Ref<'_, SystemMediaTransportControlsButtonPressedEventArgs>| {
                    let button = args.ok()?.Button()?;
                    let channel = if button == SystemMediaTransportControlsButton::Play {
                        "renderer-player-play"
                    } else if button == SystemMediaTransportControlsButton::Pause {
                        "renderer-player-pause"
                    } else if button == SystemMediaTransportControlsButton::Stop {
                        "renderer-player-stop"
                    } else if button == SystemMediaTransportControlsButton::Next {
                        "renderer-player-next"
                    } else if button == SystemMediaTransportControlsButton::Previous {
                        "renderer-player-previous"
                    } else if button == SystemMediaTransportControlsButton::FastForward {
                        "renderer-player-skip-forward"
                    } else if button == SystemMediaTransportControlsButton::Rewind {
                        "renderer-player-skip-backward"
                    } else {
                        return Ok(());
                    };
                    press(&to, channel);
                    Ok(())
                },
            ))?;

            let to = app.clone();
            smtc.PlaybackPositionChangeRequested(&TypedEventHandler::<SystemMediaTransportControls, PlaybackPositionChangeRequestedEventArgs>::new(
                move |_, args: Ref<'_, PlaybackPositionChangeRequestedEventArgs>| {
                    let position: Duration = args.ok()?.RequestedPlaybackPosition()?.into();
                    to_page(&to, "request-position", json!([{ "position": position.as_secs_f64() }]));
                    Ok(())
                },
            ))?;

            let to = app.clone();
            let shown = now.clone();
            smtc.ShuffleEnabledChangeRequested(&TypedEventHandler::<SystemMediaTransportControls, ShuffleEnabledChangeRequestedEventArgs>::new(
                move |_, args: Ref<'_, ShuffleEnabledChangeRequestedEventArgs>| {
                    let wanted = args.ok()?.RequestedShuffleEnabled()?;
                    if lock(&shown).shuffle != wanted {
                        to_page(&to, "mpris-request-toggle-shuffle", json!([{ "shuffle": wanted }]));
                    }
                    Ok(())
                },
            ))?;

            let to = app.clone();
            let shown = now.clone();
            smtc.AutoRepeatModeChangeRequested(&TypedEventHandler::<SystemMediaTransportControls, AutoRepeatModeChangeRequestedEventArgs>::new(
                move |_, args: Ref<'_, AutoRepeatModeChangeRequestedEventArgs>| {
                    let mode = args.ok()?.RequestedAutoRepeatMode()?;
                    let wanted = if mode == MediaPlaybackAutoRepeatMode::Track {
                        Repeat::One
                    } else if mode == MediaPlaybackAutoRepeatMode::List {
                        Repeat::All
                    } else {
                        Repeat::None
                    };
                    if lock(&shown).repeat != wanted {
                        to_page(
                            &to,
                            "mpris-request-toggle-repeat",
                            json!([{ "repeat": wanted.loop_status() }]),
                        );
                    }
                    Ok(())
                },
            ))?;
            Ok(())
        };
        set_up().map_err(|e| e.to_string())?;

        Ok(Self {
            smtc,
            updater,
            timeline,
            timeline_at: Mutex::new(None),
            failed: Mutex::new(None),
            allowed: AtomicBool::new(false),
        })
    }

    pub fn state(&self) -> String {
        match lock(&self.failed).as_ref() {
            Some(why) => format!("ready, but an update failed: {why}"),
            None => "ready".into(),
        }
    }

    /// shows the controls with what plays now, or hides them (the media session setting switched)
    pub fn allow(&self, now: &Now, on: bool) {
        if self.allowed.swap(on, Ordering::SeqCst) == on {
            return;
        }
        let result = if on { self.show_all(now) } else { self.hide() };
        self.note(result);
    }

    /// whether Windows shows the app's controls now
    pub fn shown(&self) -> Option<bool> {
        self.smtc.IsEnabled().ok()
    }

    pub fn changed(&self, now: &Now, what: Changed) {
        if !self.allowed.load(Ordering::SeqCst) {
            return;
        }
        let result = match what {
            Changed::Song => self.show_song(now),
            Changed::Status => self.show_status(now),
            Changed::Seeked => self.show_timeline(now),
            Changed::Position => {
                let due = lock(&self.timeline_at).map_or(true, |at| at.elapsed() >= TIMELINE_EVERY);
                if due {
                    self.show_timeline(now)
                } else {
                    Ok(())
                }
            }
            Changed::Repeat => self.show_repeat(now),
            Changed::Shuffle => self.smtc.SetShuffleEnabled(now.shuffle),
            // the overlay has no volume or lyrics
            Changed::Volume | Changed::Lyrics => Ok(()),
        };
        self.note(result);
    }

    fn note(&self, result: windows::core::Result<()>) {
        match result {
            Ok(()) => *lock(&self.failed) = None,
            Err(e) => {
                log::debug!("Media controls: {e}");
                *lock(&self.failed) = Some(e.message());
            }
        }
    }

    fn show_repeat(&self, now: &Now) -> windows::core::Result<()> {
        self.smtc.SetAutoRepeatMode(match now.repeat {
            Repeat::None => MediaPlaybackAutoRepeatMode::None,
            Repeat::All => MediaPlaybackAutoRepeatMode::List,
            Repeat::One => MediaPlaybackAutoRepeatMode::Track,
        })
    }

    /// everything about what plays now (the controls were hidden until this)
    fn show_all(&self, now: &Now) -> windows::core::Result<()> {
        self.show_repeat(now)?;
        self.smtc.SetShuffleEnabled(now.shuffle)?;
        self.show_song(now)
    }

    /// nothing in the overlay or on the lock screen
    fn hide(&self) -> windows::core::Result<()> {
        self.updater.ClearAll()?;
        self.updater.Update()?;
        self.smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed)?;
        self.smtc.SetIsEnabled(false)
    }

    fn show_song(&self, now: &Now) -> windows::core::Result<()> {
        let Some(song) = now.song.as_ref() else {
            return self.hide();
        };
        self.updater.ClearAll()?;
        self.updater.SetType(MediaPlaybackType::Music)?;
        let music = self.updater.MusicProperties()?;
        music.SetTitle(&text(&song.title))?;
        music.SetArtist(&text(&song.artist_line()))?;
        music.SetAlbumTitle(&text(&song.album))?;
        music.SetAlbumArtist(&text(&song.album_artists.join(", ")))?;
        if let Some(number) = song.track_number {
            music.SetTrackNumber(number)?;
        }
        if let Some(url) = song.art_url.as_deref().filter(|u| u.starts_with("http")) {
            // a cover the system cannot fetch leaves the overlay without one, not without the song
            let cover = Uri::CreateUri(&text(url))
                .and_then(|uri| RandomAccessStreamReference::CreateFromUri(&uri));
            if let Ok(cover) = cover {
                let _ = self.updater.SetThumbnail(&cover);
            }
        }
        self.updater.Update()?;
        self.smtc.SetIsEnabled(true)?;
        self.show_status(now)
    }

    fn show_status(&self, now: &Now) -> windows::core::Result<()> {
        if now.song.is_none() {
            return Ok(());
        }
        self.smtc.SetPlaybackStatus(match now.status {
            Status::Playing => MediaPlaybackStatus::Playing,
            Status::Paused => MediaPlaybackStatus::Paused,
            Status::Stopped => MediaPlaybackStatus::Stopped,
        })?;
        self.show_timeline(now)
    }

    fn show_timeline(&self, now: &Now) -> windows::core::Result<()> {
        *lock(&self.timeline_at) = Some(Instant::now());
        let length = now.song.as_ref().and_then(|s| s.length()).unwrap_or(0.0);
        let t = &self.timeline;
        t.SetStartTime(span(0.0))?;
        t.SetMinSeekTime(span(0.0))?;
        t.SetEndTime(span(length))?;
        t.SetMaxSeekTime(span(length))?;
        t.SetPosition(span(if length > 0.0 { now.position.min(length) } else { 0.0 }))?;
        self.smtc.UpdateTimelineProperties(t)
    }
}
