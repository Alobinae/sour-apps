//! Casting to speakers on the local network (DLNA / UPnP MediaRenderers, Sonos groups): the native side of the
//! page's window.api.dlnaPlayer (src/renderer/platform/tauri-api.ts). A port of the Electron app's
//! src/main/features/core/dlna with the same commands, the same "renderer-dlna-*" messages and the same rules
//! for following a speaker: its position and state are asked for twice a second, the next song is queued on it
//! for gapless play, and song ends, skips and volume changes made on the speaker itself are passed on to the
//! page. Every request to a speaker has a time limit and none of them runs on the window's thread, so a
//! speaker that stops answering cannot hang the app.
//!
//! Left out from the Electron version: UPnP event subscriptions (they need a server on this computer that
//! speakers call back; the twice-a-second polling covers the same ground, as it did on macOS).

mod http;
mod soap;
mod sonos;
mod speed;
mod ssdp;
mod xml;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, ToSocketAddrs, UdpSocket};
use std::sync::{LazyLock, Mutex, MutexGuard, Once};
use std::thread;
use std::time::{Duration, Instant};
use tauri::AppHandle;

const POLL_EVERY: Duration = Duration::from_millis(500);
const TOPOLOGY_EVERY: Duration = Duration::from_secs(4);
/// how long connecting waits for each of the speaker's first answers
const CONNECT: Duration = Duration::from_secs(8);
const DISCOVERY_WAIT: Duration = Duration::from_millis(4500);

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Device {
    pub control_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_coordinator_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_members: Option<Vec<Device>>,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_pair: Option<bool>,
    pub location: String,
    pub name: String,
    pub rendering_control_url: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TrackMetadata {
    pub album_art_url: Option<String>,
    pub album_name: Option<String>,
    pub artist_name: Option<String>,
    pub auto_play: Option<bool>,
    pub duration: Option<f64>,
    pub mime_type: Option<String>,
    pub title: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlayUrlArgs {
    pub is_muted: Option<bool>,
    pub metadata: TrackMetadata,
    pub position_offset: Option<f64>,
    pub seek_to: Option<f64>,
    pub url: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectResult {
    current_duration: f64,
    current_position: f64,
    current_transport_state: String,
    current_uri: String,
    next_uri: String,
    success: bool,
    volume: i64,
}

impl ConnectResult {
    fn failed() -> Self {
        ConnectResult {
            volume: 50,
            ..ConnectResult::default()
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerProperties {
    bass: i64,
    crossfade: bool,
    led_state: bool,
    loudness: bool,
    touch_controls: bool,
    treble: i64,
}

pub fn user_agent() -> String {
    format!(
        "{}/1.0 UPnP/1.0 SourPlayer/{}",
        std::env::consts::OS,
        env!("CARGO_PKG_VERSION")
    )
}

// --- what the app knows about the speaker it plays to (the Electron version's module variables) ---

struct State {
    /// bumped on every connect and disconnect: pollers and commands of an older connection stand down
    session: u64,
    /// bumped on every search, so a late group list from an older search is not sent
    discovery: u64,
    device: Option<Device>,
    /// this computer's address as the speaker sees it (for songs served from this computer)
    lan_ip: Option<Ipv4Addr>,
    coordinator_id: String,
    members: Vec<Device>,
    member_volumes: HashMap<String, i64>,
    expected_members: Option<usize>,
    topology_attempt: u32,
    verify_topology_at: Option<u64>,
    last_known_position: f64,
    has_started_playing: bool,
    track_loaded_at: u64,
    last_known_transport_state: String,
    last_known_device_volume: i64,
    // the volume the app last asked for, and when: some renderers report 0 and ignore SetVolume, and their
    // reports must not win
    last_app_volume: i64,
    last_app_volume_at: u64,
    device_volume_mismatches: u32,
    device_volume_untrusted: bool,
    // a changed device volume must hold across a few polls before it is passed on (a 0 much longer: that is
    // what misbehaving renderers report for a moment while changing tracks)
    pending_device_volume: i64,
    pending_device_volume_polls: u32,
    wanted_volume: Option<i64>,
    volume_sender: bool,
    /// the newest next-song change asked for and not sent yet, and whether this connection's sender for them
    /// is running (one at a time, so they reach the speaker in the order asked and the newest one wins)
    wanted_next: Option<NextChange>,
    next_sender: bool,
    last_commanded_uri: String,
    /// seconds the current stream starts at (a transcode sent again with a start offset)
    position_offset: f64,
    /// loads and Plays being sent (next-song changes wait for them), and next-song changes being sent (a Play
    /// waits for them)
    plays_in_flight: u32,
    next_uri_in_flight: u32,
    last_queued_next_uri: String,
    last_finished_uri: String,
    last_app_seek_at: u64,
    last_stop_command_at: u64,
    last_play_command_at: u64,
    last_pause_command_at: u64,
    last_clear_next_at: u64,
    last_loaded_from_uri: String,
    pending_prev_track: bool,
    radio_mode: bool,
    paused_intentionally: bool,
    last_known_duration: f64,
    near_end_stall_count: u32,
    resume_kick_count: u32,
    last_play_url_sent_at: u64,
    last_auto_advanced_at: u64,
    last_auto_advanced_uri: String,
}

impl State {
    fn new() -> Self {
        State {
            session: 0,
            discovery: 0,
            device: None,
            lan_ip: None,
            coordinator_id: String::new(),
            members: Vec::new(),
            member_volumes: HashMap::new(),
            expected_members: None,
            topology_attempt: 0,
            verify_topology_at: None,
            last_known_position: 0.0,
            has_started_playing: false,
            track_loaded_at: 0,
            last_known_transport_state: String::new(),
            last_known_device_volume: -1,
            last_app_volume: -1,
            last_app_volume_at: 0,
            device_volume_mismatches: 0,
            device_volume_untrusted: false,
            pending_device_volume: -1,
            pending_device_volume_polls: 0,
            wanted_volume: None,
            volume_sender: false,
            wanted_next: None,
            next_sender: false,
            last_commanded_uri: String::new(),
            position_offset: 0.0,
            plays_in_flight: 0,
            next_uri_in_flight: 0,
            last_queued_next_uri: String::new(),
            last_finished_uri: String::new(),
            last_app_seek_at: 0,
            last_stop_command_at: 0,
            last_play_command_at: 0,
            last_pause_command_at: 0,
            last_clear_next_at: 0,
            last_loaded_from_uri: String::new(),
            pending_prev_track: false,
            radio_mode: false,
            paused_intentionally: false,
            last_known_duration: 0.0,
            near_end_stall_count: 0,
            resume_kick_count: 0,
            last_play_url_sent_at: 0,
            last_auto_advanced_at: 0,
            last_auto_advanced_uri: String::new(),
        }
    }

    /// everything about the last speaker forgotten (the counters stay)
    fn reset_connection(&mut self) {
        let (session, discovery) = (self.session, self.discovery);
        *self = State::new();
        self.session = session;
        self.discovery = discovery;
    }

    fn group_state(&self) -> Value {
        let connected = self.device.as_ref().map(|d| d.id.as_str());
        Value::Array(
            self.members
                .iter()
                .map(|m| {
                    json!({
                        "device": m,
                        "isCoordinator": m.id == self.coordinator_id
                            || (self.coordinator_id.is_empty() && Some(m.id.as_str()) == connected),
                        "volume": self.member_volumes.get(&m.id).copied().unwrap_or(50),
                    })
                })
                .collect(),
        )
    }

    fn member(&self, id: &str) -> Option<Device> {
        self.members.iter().find(|m| m.id == id).cloned()
    }

    fn schedule_topology_check(&mut self) {
        let delay = (5000.0 * 1.5_f64.powi(self.topology_attempt as i32)).min(30_000.0) as u64;
        self.verify_topology_at = Some(now_ms() + delay);
    }
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State::new()));
static EPOCH: LazyLock<Instant> = LazyLock::new(Instant::now);
static LEFTOVERS: Once = Once::new();

/// The state. Never held across a request to a speaker, and never taken twice in one expression.
fn st() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

/// milliseconds on a steady clock; 0 stays "never" (the clock starts far above it)
fn now_ms() -> u64 {
    EPOCH.elapsed().as_millis() as u64 + 10_000_000
}

fn since(at: u64) -> u64 {
    now_ms().saturating_sub(at)
}

fn emit(app: &AppHandle, channel: &str, args: Value) {
    crate::bus::emit(app, channel, args);
}

fn toast(app: &AppHandle, kind: &str, message: &str) {
    emit(
        app,
        "renderer-dlna-toast",
        json!([{ "message": message, "type": kind }]),
    );
}

fn send_group_state(app: &AppHandle, s: &State) {
    emit(app, "renderer-dlna-group-state", json!([s.group_state()]));
}

fn same_session(session: u64) -> bool {
    let s = st();
    s.session == session && s.device.is_some()
}

fn clean_leftovers_once() {
    LEFTOVERS.call_once(|| {
        thread::spawn(speed::remove_leftovers);
    });
}

/// this computer's address on the way to `host` (no packet is sent)
fn lan_ip_toward(host: &str) -> Option<Ipv4Addr> {
    let target = match host.parse::<IpAddr>() {
        Ok(ip) => ip,
        Err(_) => (host, 0).to_socket_addrs().ok()?.next()?.ip(),
    };
    let IpAddr::V4(target) = target else {
        return None;
    };
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((target, 1900)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_unspecified() && !ip.is_loopback() => Some(ip),
        _ => None,
    }
}

fn lan_ip_for(device: &Device) -> Option<Ipv4Addr> {
    http::HttpUrl::parse(&device.control_url)
        .and_then(|u| lan_ip_toward(&u.host))
        .or_else(|| ssdp::local_ipv4s().into_iter().next())
}

/// A song served from this computer (localhost) has to be fetched by the speaker at this computer's address
fn rewrite_for_lan(url: &str, lan: Option<Ipv4Addr>) -> String {
    let Some(lan) = lan else {
        return url.to_string();
    };
    for host in ["localhost", "127.0.0.1", "[::1]", "[::]"] {
        let prefix = format!("http://{host}:");
        let matches = url
            .get(..prefix.len())
            .is_some_and(|p| p.eq_ignore_ascii_case(&prefix));
        if matches && url[prefix.len()..].starts_with(|c: char| c.is_ascii_digit()) {
            return format!("http://{lan}:{}", &url[prefix.len()..]);
        }
    }
    url.to_string()
}

/// Jellyfin transcodes that cannot be seeked (the page's isChunkedTranscodeUrl)
fn is_chunked_transcode(uri: &str) -> bool {
    uri.contains("/universal?")
        || uri
            .split(['?', '&'])
            .skip(1)
            .any(|part| part == "static=false")
}

// --- finding speakers ---

enum Topology {
    Groups(Vec<Device>),
    Flat,
    Silent,
}

fn topology_of(devices: &[Device], sonos: &[Device], timeout: Duration) -> Topology {
    let answers: Vec<Option<String>> = thread::scope(|scope| {
        let asks: Vec<_> = sonos
            .iter()
            .map(|d| scope.spawn(move || soap::zone_group_state(d, timeout)))
            .collect();
        asks.into_iter().map(|h| h.join().ok().flatten()).collect()
    });
    let mut best: Option<(usize, Vec<Device>)> = None;
    let mut answered = false;
    for answer in answers.into_iter().flatten() {
        let Some(state) = sonos::decode_state(&answer) else {
            continue;
        };
        answered = true;
        let list = sonos::consolidate(devices, &state);
        let score = sonos::grouped_count(&list);
        if score > 0 && best.as_ref().is_none_or(|(b, _)| score > *b) {
            best = Some((score, list));
        }
    }
    match best {
        Some((_, list)) => Topology::Groups(list),
        None if answered => Topology::Flat,
        None => Topology::Silent,
    }
}

fn discover(app: &AppHandle) -> Vec<Device> {
    clean_leftovers_once();
    let generation = {
        let mut s = st();
        s.discovery += 1;
        s.discovery
    };
    log::info!("[DLNA] Looking for speakers");
    let devices = ssdp::discover(DISCOVERY_WAIT);
    log::info!("[DLNA] Found {} speaker(s)", devices.len());
    let sonos: Vec<Device> = devices.iter().filter(|d| soap::is_sonos(d)).cloned().collect();
    if sonos.is_empty() {
        return devices;
    }
    match topology_of(&devices, &sonos, Duration::from_secs(2)) {
        Topology::Groups(list) => return list,
        Topology::Flat => return devices,
        Topology::Silent => {}
    }
    // Sonos speakers can take a moment to report their groups: keep asking, and send the list again if it has
    // groups in it (the page swaps it in while nothing is picked yet)
    let app = app.clone();
    let flat = devices.clone();
    thread::spawn(move || {
        for delay in [1000, 2000, 4000] {
            thread::sleep(Duration::from_millis(delay));
            if st().discovery != generation {
                return;
            }
            match topology_of(&flat, &sonos, Duration::from_secs(5)) {
                Topology::Groups(list) => {
                    if st().discovery == generation {
                        emit(&app, "renderer-dlna-discovery-update", json!([list]));
                    }
                    return;
                }
                Topology::Flat => return,
                Topology::Silent => {}
            }
        }
    });
    devices
}

// --- connecting and leaving ---

fn connect(app: &AppHandle, device: Device) -> ConnectResult {
    clean_leftovers_once();
    let had_one = st().device.is_some();
    if had_one {
        leave(app, true);
    }
    let actual = device
        .group_members
        .as_ref()
        .and_then(|members| members.iter().find(|m| m.id == device.id))
        .cloned()
        .unwrap_or_else(|| device.clone());
    let lan_ip = lan_ip_for(&actual);
    let session = {
        let mut s = st();
        s.reset_connection();
        s.session += 1;
        s.device = Some(actual.clone());
        s.lan_ip = lan_ip;
        s.coordinator_id = actual.id.clone();
        s.members = device
            .group_members
            .clone()
            .unwrap_or_else(|| vec![actual.clone()]);
        s.track_loaded_at = now_ms();
        s.session
    };

    // what the speaker is doing now, all asked at once
    let (volume, position, transport, media) = thread::scope(|scope| {
        let volume = scope.spawn(|| soap::volume(&actual, CONNECT));
        let position = scope.spawn(|| soap::position_info(&actual, CONNECT));
        let media = scope.spawn(|| soap::media_info(&actual, CONNECT));
        let transport = soap::transport_state(&actual, CONNECT);
        (
            volume.join().ok().and_then(Result::ok),
            position.join().ok().and_then(Result::ok),
            transport,
            media.join().ok().and_then(Result::ok),
        )
    });

    let transport_state = match transport {
        Ok(state) => state,
        Err(e) if e.unreachable() => {
            log::warn!("[DLNA] {} did not answer: {e}", device.name);
            {
                let mut s = st();
                if s.session == session {
                    s.session += 1;
                    s.reset_connection();
                }
            }
            toast(
                app,
                "error",
                &format!(
                    "Couldn't reach {}. Check that it's on and on the same network.",
                    device.name
                ),
            );
            return ConnectResult::failed();
        }
        Err(e) => {
            log::info!("[DLNA] No transport state from {}: {e}", device.name);
            "STOPPED".to_string()
        }
    };

    let mut result = ConnectResult {
        current_transport_state: transport_state.clone(),
        success: true,
        volume: volume.unwrap_or(50),
        ..ConnectResult::default()
    };
    {
        let mut s = st();
        if s.session != session {
            return ConnectResult::failed();
        }
        if let Some(v) = volume {
            s.last_known_device_volume = v;
            s.member_volumes.insert(device.id.clone(), v);
        }
        s.last_known_transport_state = transport_state.clone();
        let active = matches!(
            transport_state.as_str(),
            "PLAYING" | "PAUSED_PLAYBACK" | "TRANSITIONING"
        );
        if let Some(p) = position.filter(|p| {
            active && !p.track_uri.is_empty() && p.track_uri != "NOT_IMPLEMENTED"
        }) {
            log::info!(
                "[DLNA] The speaker is already playing ({transport_state}) at {}s",
                p.position
            );
            s.last_commanded_uri = p.track_uri.clone();
            s.position_offset = 0.0;
            result.current_uri = p.track_uri;
            result.current_position = p.position;
            result.current_duration = p.duration;
            result.next_uri = media.map(|(_, next)| next).unwrap_or_default();
            if !result.next_uri.is_empty() {
                s.last_queued_next_uri = result.next_uri.clone();
            }
        }
        send_group_state(app, &s);
    }
    if !result.current_uri.is_empty() && result.current_transport_state != "STOPPED" {
        emit(
            app,
            "renderer-dlna-connect-playback",
            json!([{
                "duration": result.current_duration,
                "nextUri": result.next_uri,
                "position": result.current_position,
                "transportState": result.current_transport_state,
                "uri": result.current_uri,
            }]),
        );
    }

    let poller = app.clone();
    thread::spawn(move || poll_loop(poller, session));
    if soap::is_sonos(&actual) && actual.is_pair != Some(true) {
        let watcher = app.clone();
        thread::spawn(move || topology_loop(watcher, session));
    }
    log::info!("[DLNA] Connected to {}", device.name);
    result
}

/// Leaves the speaker (stopping it unless `stop_speaker` is false: shift+disconnect keeps it playing)
fn leave(app: &AppHandle, stop_speaker: bool) {
    let device = {
        let mut s = st();
        s.session += 1;
        let device = s.device.take();
        s.reset_connection();
        send_group_state(app, &s);
        device
    };
    if let Some(device) = device {
        if stop_speaker {
            if let Err(e) = soap::stop(&device, soap::LEAVING) {
                log::info!("[DLNA] Stop on leaving: {e}");
            }
        }
        log::info!(
            "[DLNA] Left {}{}",
            device.name,
            if stop_speaker { "" } else { " (it keeps playing)" }
        );
    }
    speed::clean_up();
}

// --- following the speaker ---

fn poll_loop(app: AppHandle, session: u64) {
    while same_session(session) {
        let started = Instant::now();
        poll_once(&app, session);
        if let Some(rest) = POLL_EVERY.checked_sub(started.elapsed()) {
            thread::sleep(rest);
        }
    }
}

fn kick(device: Device) {
    thread::spawn(move || {
        if let Err(e) = soap::play(&device) {
            log::info!("[DLNA] Play (kick) failed: {e}");
        }
    });
}

fn poll_once(app: &AppHandle, session: u64) {
    let device = {
        let s = st();
        if s.session != session {
            return;
        }
        match s.device.clone() {
            Some(d) => d,
            None => return,
        }
    };
    let issued_at = now_ms();
    let (position, transport) = thread::scope(|scope| {
        let transport = scope.spawn(|| soap::transport_state(&device, soap::POLL));
        let position = soap::position_info(&device, soap::POLL);
        (position, transport.join().ok())
    });
    // errors are expected while a speaker changes tracks
    let (Ok(mut pos), Some(Ok(raw_state))) = (position, transport) else {
        return;
    };
    // a Yamaha HTR-6067 reports NO_MEDIA_PRESENT, not STOPPED, once it has dropped or finished a stream
    let transport_state = if raw_state == "NO_MEDIA_PRESENT" {
        "STOPPED".to_string()
    } else {
        raw_state
    };

    let mut events: Vec<(&'static str, Value)> = Vec::new();
    let mut kick_speaker = false;
    {
        let mut s = st();
        if s.session != session {
            return;
        }
        let now = now_ms();
        if s.position_offset > 0.0 && pos.position >= 0.0 {
            pos.position += s.position_offset;
        }
        // an answer to a request sent before the latest command describes the state before it
        if s.last_app_seek_at > issued_at
            || s.last_stop_command_at > issued_at
            || s.last_play_command_at > issued_at
            || s.last_pause_command_at > issued_at
            || s.track_loaded_at > issued_at
        {
            return;
        }
        let real_position = match speed::speed_of(&s.last_commanded_uri) {
            Some(speed) => pos.position * speed,
            None => pos.position,
        };
        events.push(("renderer-dlna-current-time", json!([real_position])));
        if transport_state == "PLAYING" || transport_state == "TRANSITIONING" {
            s.has_started_playing = true;
        }
        let previous = s.last_known_position;
        s.last_known_position = pos.position;
        let uri_reported = !pos.track_uri.is_empty() && pos.track_uri != "NOT_IMPLEMENTED";
        let recent_app_seek = since(s.last_app_seek_at) < 3000;
        let jumped_back = previous > 1.0 && pos.position < 2.0 && pos.position < previous - 2.0;

        if !s.radio_mode {
            let same_uri_loop =
                !s.last_queued_next_uri.is_empty() && s.last_queued_next_uri == s.last_commanded_uri;
            if pos.track_uri == s.last_commanded_uri {
                s.last_loaded_from_uri.clear();
            }
            if s.has_started_playing
                && uri_reported
                && pos.track_uri != s.last_commanded_uri
                && pos.track_uri != s.last_loaded_from_uri
                && !s.last_queued_next_uri.is_empty()
                && pos.track_uri == s.last_queued_next_uri
            {
                log::info!("[DLNA] The speaker moved on to the queued song");
                s.last_commanded_uri = pos.track_uri.clone();
                s.last_auto_advanced_at = now;
                s.last_auto_advanced_uri = pos.track_uri.clone();
                s.position_offset = 0.0;
                s.last_queued_next_uri.clear();
                s.track_loaded_at = now;
                s.last_known_position = 0.0;
                events.push(("renderer-dlna-track-ended", json!([{ "gapless": true }])));
            } else if s.has_started_playing
                && same_uri_loop
                && uri_reported
                && pos.track_uri == s.last_commanded_uri
                && jumped_back
                && !recent_app_seek
            {
                log::info!("[DLNA] The speaker started the same song again (repeat one)");
                s.last_auto_advanced_at = now;
                s.last_auto_advanced_uri = pos.track_uri.clone();
                s.track_loaded_at = now;
                s.last_known_position = 0.0;
                s.pending_prev_track = false;
                events.push(("renderer-dlna-track-ended", json!([{ "gapless": true }])));
            }
            let grace = since(s.track_loaded_at) < 4000;
            if s.pending_prev_track {
                s.pending_prev_track = false;
                if !grace && transport_state != "STOPPED" {
                    log::info!("[DLNA] Previous pressed on the speaker");
                    s.track_loaded_at = now;
                    s.last_known_position = 0.0;
                    events.push(("renderer-dlna-prev-track", json!([])));
                }
            }
            if !grace
                && !s.pending_prev_track
                && s.has_started_playing
                && transport_state != "STOPPED"
                && uri_reported
                && pos.track_uri == s.last_commanded_uri
                && jumped_back
                && !recent_app_seek
            {
                s.pending_prev_track = true;
            }

            let recent_clear_next = since(s.last_clear_next_at) < 3000;
            let mut just_ended = false;
            if pos.duration > 0.0 {
                s.last_known_duration = pos.duration;
            }
            if s.has_started_playing
                && s.last_known_duration > 0.0
                && pos.position > 0.0
                && pos.position >= s.last_known_duration - 2.0
                && (pos.position - previous).abs() < 0.5
                && !recent_app_seek
            {
                s.near_end_stall_count += 1;
                if s.near_end_stall_count >= 3 {
                    log::info!("[DLNA] Stuck at the end of the song, moving on");
                    s.near_end_stall_count = 0;
                    s.has_started_playing = false;
                    s.last_known_duration = 0.0;
                    s.track_loaded_at = now;
                    events.push(("renderer-dlna-track-ended", json!([{ "gapless": false }])));
                }
            } else {
                s.near_end_stall_count = 0;
            }
            if s.has_started_playing
                && transport_state == "STOPPED"
                && !s.paused_intentionally
                && !recent_clear_next
            {
                let resume_failure =
                    previous < 15.0 || (since(s.track_loaded_at) < 12_000 && previous < 30.0);
                if resume_failure {
                    s.resume_kick_count += 1;
                    if s.resume_kick_count <= 4 {
                        log::info!(
                            "[DLNA] The stream dropped early, asking the speaker to play ({}/4)",
                            s.resume_kick_count
                        );
                        s.track_loaded_at = now;
                        s.last_play_command_at = now;
                        kick_speaker = true;
                    } else {
                        log::warn!("[DLNA] The stream did not come back after 4 tries");
                        s.has_started_playing = false;
                        s.paused_intentionally = true;
                        events.push((
                            "renderer-dlna-toast",
                            json!([{
                                "message": "The speaker stopped playing. Press play to try again.",
                                "type": "error",
                            }]),
                        ));
                    }
                } else {
                    log::info!("[DLNA] The song ended on the speaker");
                    s.pending_prev_track = false;
                    s.has_started_playing = false;
                    s.last_known_position = 0.0;
                    just_ended = true;
                    s.last_finished_uri = std::mem::take(&mut s.last_commanded_uri);
                    events.push(("renderer-dlna-track-ended", json!([{ "gapless": false }])));
                }
            }
            if !s.has_started_playing
                && !just_ended
                && transport_state == "STOPPED"
                && !s.paused_intentionally
                && !s.last_commanded_uri.is_empty()
            {
                let stuck = s.track_loaded_at > 0 && since(s.track_loaded_at) > 5000;
                if stuck
                    && s.last_commanded_uri != s.last_finished_uri
                    && s.last_known_transport_state != "TRANSITIONING"
                {
                    log::info!("[DLNA] The song is slow to start, asking the speaker to play");
                    kick_speaker = true;
                    s.track_loaded_at = now;
                }
            }
        } else if s.has_started_playing && transport_state == "STOPPED" {
            s.has_started_playing = false;
        }

        if transport_state != s.last_known_transport_state && transport_state != "TRANSITIONING" {
            s.last_known_transport_state = transport_state.clone();
            let recent_command =
                since(s.last_pause_command_at) < 2000 || since(s.last_play_command_at) < 2000;
            let new_song_since_pause = s.last_play_url_sent_at > s.last_pause_command_at;
            if !recent_command || (transport_state == "PLAYING" && new_song_since_pause) {
                events.push(("renderer-dlna-transport-state", json!([transport_state])));
            }
        }
    }
    for (channel, args) in events {
        emit(app, channel, args);
    }
    if kick_speaker {
        kick(device.clone());
    }
    poll_volumes(app, session, &device);
}

/// whether a volume the speaker reports should be passed on to the page
fn accept_device_volume(s: &mut State, volume: i64) -> bool {
    if volume == s.last_known_device_volume {
        s.pending_device_volume = -1;
        s.pending_device_volume_polls = 0;
        return false;
    }
    if volume != s.pending_device_volume {
        s.pending_device_volume = volume;
        s.pending_device_volume_polls = 1;
        return false;
    }
    s.pending_device_volume_polls += 1;
    let needed = if volume == 0 { 10 } else { 3 };
    if s.pending_device_volume_polls < needed {
        return false;
    }
    if s.last_app_volume >= 0 && volume != s.last_app_volume {
        // the speaker does not show what the app set: give it time, and if it never does, stop believing it
        if since(s.last_app_volume_at) < 5000 {
            return false;
        }
        s.device_volume_mismatches += 1;
        if s.device_volume_mismatches >= 6 {
            if !s.device_volume_untrusted {
                log::info!(
                    "[DLNA] The speaker reports volume {volume} after the app set {}; ignoring its reports",
                    s.last_app_volume
                );
            }
            s.device_volume_untrusted = true;
            return false;
        }
        // another non-zero number is most likely the speaker's own knob; a 0 is a misreport
        if volume == 0 && s.last_app_volume > 0 {
            return false;
        }
    } else if s.last_app_volume >= 0 {
        s.device_volume_mismatches = 0;
        s.device_volume_untrusted = false;
    }
    !s.device_volume_untrusted
}

fn poll_volumes(app: &AppHandle, session: u64, device: &Device) {
    if let Ok(volume) = soap::volume(device, soap::POLL) {
        let mut events = Vec::new();
        let members = {
            let mut s = st();
            if s.session != session {
                return;
            }
            if accept_device_volume(&mut s, volume) && volume != s.last_known_device_volume {
                s.last_known_device_volume = volume;
                if !s.members.is_empty() {
                    s.member_volumes.insert(device.id.clone(), volume);
                    events.push((
                        "renderer-dlna-group-member-volume",
                        json!([{ "deviceId": device.id, "volume": volume }]),
                    ));
                }
                events.push(("renderer-dlna-volume", json!([volume])));
            }
            s.members.clone()
        };
        for (channel, args) in events {
            emit(app, channel, args);
        }
        if members.len() > 1 {
            for member in members.iter().filter(|m| m.id != device.id) {
                let Ok(v) = soap::volume(member, soap::POLL) else {
                    continue;
                };
                let changed = {
                    let mut s = st();
                    if s.session != session {
                        return;
                    }
                    let changed = s.member_volumes.get(&member.id) != Some(&v);
                    if changed {
                        s.member_volumes.insert(member.id.clone(), v);
                    }
                    changed
                };
                if changed {
                    emit(
                        app,
                        "renderer-dlna-group-member-volume",
                        json!([{ "deviceId": member.id, "volume": v }]),
                    );
                }
            }
        }
    }
}

fn topology_loop(app: AppHandle, session: u64) {
    let mut last: Option<Instant> = None;
    loop {
        let check_now = {
            let mut s = st();
            if s.session != session || s.device.is_none() {
                return;
            }
            match s.verify_topology_at {
                Some(at) if now_ms() >= at => {
                    s.verify_topology_at = None;
                    s.topology_attempt += 1;
                    true
                }
                _ => false,
            }
        };
        if check_now || last.is_none_or(|l| l.elapsed() >= TOPOLOGY_EVERY) {
            refresh_topology(&app, session);
            last = Some(Instant::now());
        }
        thread::sleep(Duration::from_millis(250));
    }
}

fn refresh_topology(app: &AppHandle, session: u64) {
    let device = {
        let s = st();
        if s.session != session {
            return;
        }
        match s.device.clone() {
            Some(d) if d.is_pair != Some(true) => d,
            _ => return,
        }
    };
    if let Some(answer) = soap::zone_group_state(&device, Duration::from_secs(5)) {
        apply_topology(app, session, &answer);
    }
}

/// The Sonos group the connected speaker is in now (speakers added or removed in the Sonos app show up here)
fn apply_topology(app: &AppHandle, session: u64, answer: &str) {
    let Some(state) = sonos::decode_state(answer) else {
        return;
    };
    let groups = sonos::parse_groups(&state);
    let mut name_lookups: Vec<(String, String, String)> = Vec::new();
    {
        let mut s = st();
        if s.session != session {
            return;
        }
        let Some(device) = s.device.clone() else {
            return;
        };
        if device.is_pair == Some(true) {
            return;
        }
        let mine = soap::rincon(&device);
        let mut new_members: Vec<Device> = Vec::new();
        let mut coordinator = String::new();
        if let Some(group) = groups
            .iter()
            .find(|g| g.coordinator == mine || g.raw.contains(&mine))
        {
            coordinator = group.coordinator.clone();
            for m in &group.members {
                if m.uuid.is_empty() || m.location.is_empty() {
                    continue;
                }
                let id = format!("uuid:{}", m.uuid);
                let known = s.members.iter().find(|x| x.id == id).map(|x| x.name.clone());
                let name = known.clone().unwrap_or_else(|| {
                    if m.zone_name.is_empty() {
                        m.uuid.clone()
                    } else {
                        m.zone_name.clone()
                    }
                });
                if let Some(member) = sonos::member_device(&m.uuid, &m.location, &name) {
                    if known.is_none() {
                        name_lookups.push((id, m.zone_name.clone(), m.location.clone()));
                    }
                    new_members.push(member);
                }
            }
        }
        let incoming = new_members.len().max(1);
        if let Some(expected) = s.expected_members {
            if incoming != expected {
                // a speaker just added or removed has not shown up yet: look again a bit later
                if s.topology_attempt < 10 {
                    s.schedule_topology_check();
                } else {
                    s.expected_members = None;
                    s.topology_attempt = 0;
                }
                return;
            }
            s.expected_members = None;
            s.topology_attempt = 0;
            s.verify_topology_at = None;
        }
        if new_members.len() <= 1 {
            let solo = new_members.into_iter().next().unwrap_or_else(|| device.clone());
            let coordinator_id = device.id.clone();
            let changed = s.members.len() != 1
                || s.members[0].id != solo.id
                || s.coordinator_id != coordinator_id;
            if changed {
                s.members = vec![solo];
                s.coordinator_id = coordinator_id;
                log::info!("[DLNA] The speaker plays on its own now");
                send_group_state(app, &s);
            }
        } else {
            let coordinator_id = if coordinator.is_empty() {
                String::new()
            } else {
                format!("uuid:{coordinator}")
            };
            let changed = new_members.len() != s.members.len()
                || coordinator_id != s.coordinator_id
                || new_members.iter().zip(&s.members).any(|(a, b)| a.id != b.id);
            if changed {
                log::info!("[DLNA] The group has {} speakers now", new_members.len());
                s.members = new_members;
                s.coordinator_id = coordinator_id;
                send_group_state(app, &s);
            }
        }
    }
    for (id, zone, location) in name_lookups {
        let app = app.clone();
        thread::spawn(move || {
            let Ok(description) = ssdp::fetch_description(&location, Duration::from_secs(3)) else {
                return;
            };
            let Some(model) = xml::text(&description, "modelName").filter(|m| !m.is_empty()) else {
                return;
            };
            let name = format!("{zone} ({model})");
            let mut s = st();
            if s.session != session {
                return;
            }
            let renamed = match s.members.iter_mut().find(|m| m.id == id) {
                Some(m) if m.name != name => {
                    m.name = name;
                    true
                }
                _ => false,
            };
            if renamed {
                send_group_state(&app, &s);
            }
        });
    }
}

// --- playing ---

/// a load or Play in flight for its connection (next-song changes wait for it); raised under the state lock,
/// together with whatever made it start, so a next-song change never slips in between
struct InFlight(u64);

impl InFlight {
    fn raise(s: &mut State) -> InFlight {
        s.plays_in_flight += 1;
        InFlight(s.session)
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        let mut s = st();
        if s.session == self.0 {
            s.plays_in_flight = s.plays_in_flight.saturating_sub(1);
        }
    }
}

/// a next-song change in flight for its connection (a Play waits for it); raised under the state lock
struct NextInFlight(u64);

impl NextInFlight {
    fn raise(s: &mut State) -> NextInFlight {
        s.next_uri_in_flight += 1;
        NextInFlight(s.session)
    }
}

impl Drop for NextInFlight {
    fn drop(&mut self) {
        let mut s = st();
        if s.session == self.0 {
            s.next_uri_in_flight = s.next_uri_in_flight.saturating_sub(1);
        }
    }
}

/// a Play must not go out while a next-song change is still being answered
fn wait_next_uri_idle(session: u64) {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(20) {
        let busy = {
            let s = st();
            s.session == session && s.next_uri_in_flight > 0
        };
        if !busy {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// Right before a load job's Play goes out (the job is already counted in flight): waits for a next-song change
/// still being answered, then notes the time, so the next change counts its second from when this Play really
/// went out
fn before_play(session: u64) {
    wait_next_uri_idle(session);
    let mut s = st();
    if s.session == session {
        s.last_play_command_at = now_ms();
    }
}

/// Waits (up to 20 seconds) until no next-song change is being answered, then counts a Play in flight and
/// notes its time under the same lock (the next change counts its second from here, not from when the button
/// was pressed). None: the connection is gone.
fn begin_play(session: u64) -> Option<InFlight> {
    let started = Instant::now();
    loop {
        {
            let mut s = st();
            if s.session != session {
                return None;
            }
            if s.next_uri_in_flight == 0 || started.elapsed() >= Duration::from_secs(20) {
                s.last_play_command_at = now_ms();
                return Some(InFlight::raise(&mut s));
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// a next-song change the page asked for (dlna_set_next_url, dlna_clear_next)
enum NextChange {
    Set { url: String, meta: TrackMetadata },
    /// nothing next; `stamp`: noted as a clear the poll should know about (dlna_clear_next)
    Clear { stamp: bool },
}

/// how long a next-song change waits for loads and Plays to finish before it goes out anyway
const NEXT_WAIT_LIMIT: Duration = Duration::from_secs(30);

enum NextStep {
    /// the connection is gone, or nothing is wanted any more: the sender ends
    Stop,
    /// not yet
    Wait(Duration),
    /// send this now (None: clear the next song); the in-flight count is already raised
    Send(NextInFlight, Device, Option<(String, TrackMetadata)>),
}

/// One look at the state for the next-song sender (`waited`: since it started waiting for this change).
/// A Yamaha HTR-6067 given SetNextAVTransportURI within ~300 ms of Play switches to the queued song instead of
/// the one just loaded: a change goes out only when no load or Play is in flight and the last Play is a second
/// old. The newest change asked for by then is the one that goes; the ones it replaced never do.
fn next_step(s: &mut State, session: u64, waited: Duration) -> NextStep {
    if s.session != session {
        return NextStep::Stop;
    }
    let Some(device) = s.device.clone() else {
        s.next_sender = false;
        return NextStep::Stop;
    };
    if s.wanted_next.is_none() {
        s.next_sender = false;
        return NextStep::Stop;
    }
    let busy = s.plays_in_flight > 0 && waited < NEXT_WAIT_LIMIT;
    let settle = 1000u64.saturating_sub(since(s.last_play_command_at.max(s.last_auto_advanced_at)));
    if busy {
        return NextStep::Wait(Duration::from_millis(100));
    }
    if settle > 0 {
        return NextStep::Wait(Duration::from_millis(settle.min(100)));
    }
    let song = match s.wanted_next.take() {
        Some(NextChange::Set { url, mut meta }) => {
            let lan_url = rewrite_for_lan(&url, s.lan_ip);
            meta.album_art_url = meta.album_art_url.map(|art| rewrite_for_lan(&art, s.lan_ip));
            s.last_queued_next_uri = lan_url.clone();
            Some((lan_url, meta))
        }
        Some(NextChange::Clear { stamp }) => {
            s.last_queued_next_uri.clear();
            if stamp {
                s.last_clear_next_at = now_ms();
            }
            None
        }
        None => return NextStep::Stop,
    };
    NextStep::Send(NextInFlight::raise(s), device, song)
}

/// The connection's one sender of next-song changes: always the newest one asked for, in order, each after
/// the loads and Plays before it
fn next_sender(session: u64) {
    let mut waiting_since = Instant::now();
    loop {
        let step = next_step(&mut st(), session, waiting_since.elapsed());
        match step {
            NextStep::Stop => return,
            NextStep::Wait(pause) => thread::sleep(pause),
            NextStep::Send(_in_flight, device, Some((url, meta))) => {
                let title = meta.title.clone().unwrap_or_default();
                match soap::set_next_uri(&device, &url, &meta) {
                    Ok(()) => log::info!("[DLNA] Next up: {title}"),
                    Err(e) => log::info!("[DLNA] Could not queue {title}: {e}"),
                }
                waiting_since = Instant::now();
            }
            NextStep::Send(_in_flight, device, None) => {
                if let Err(e) = soap::clear_next_uri(&device) {
                    log::info!("[DLNA] Could not clear the next song: {e}");
                }
                waiting_since = Instant::now();
            }
        }
    }
}

/// hands a next-song change to the connection's sender (started if it is not running)
fn want_next(change: NextChange) {
    let start = {
        let mut s = st();
        if s.device.is_none() {
            return;
        }
        s.wanted_next = Some(change);
        let start = !s.next_sender;
        s.next_sender = true;
        start.then_some(s.session)
    };
    if let Some(session) = start {
        thread::spawn(move || next_sender(session));
    }
}

fn wait_for_playing(device: &Device, max: Duration) {
    let started = Instant::now();
    while started.elapsed() < max {
        thread::sleep(Duration::from_millis(150));
        let left = max.saturating_sub(started.elapsed()).max(Duration::from_millis(200));
        if soap::transport_state(device, left.min(soap::POLL)).is_ok_and(|s| s == "PLAYING") {
            return;
        }
    }
}

fn seek_with_retries(device: &Device, seconds: f64) {
    for attempt in 1..=3 {
        match soap::seek(device, seconds) {
            Ok(()) => return,
            Err(e) if e.retryable() && attempt < 3 => {
                log::info!("[DLNA] Seek refused, trying again ({attempt}/3): {e}");
                thread::sleep(Duration::from_secs(1));
            }
            Err(e) => {
                log::info!("[DLNA] Seek failed: {e}");
                return;
            }
        }
    }
}

fn set_mute_all(device: &Device, members: &[Device], muted: bool) {
    thread::scope(|scope| {
        scope.spawn(|| {
            let _ = soap::set_mute(device, muted);
        });
        for m in members.iter().filter(|m| m.id != device.id) {
            scope.spawn(move || {
                let _ = soap::set_mute(m, muted);
            });
        }
    });
}

struct PlayJob {
    session: u64,
    device: Device,
    members: Vec<Device>,
    url: String,
    meta: TrackMetadata,
    auto_play: bool,
    same_uri: bool,
    seek_given: bool,
    seek_to: f64,
    muted: bool,
    reloading: bool,
    /// counted from the moment the page asked (start_play_url), not from when the thread gets going
    _in_flight: InFlight,
}

/// the part of playUrl that must happen in order with the other commands (before any request goes out)
fn start_play_url(data: PlayUrlArgs) -> Option<PlayJob> {
    let mut s = st();
    let device = s.device.clone()?;
    let now = now_ms();
    s.has_started_playing = false;
    s.last_known_position = 0.0;
    s.resume_kick_count = 0;
    s.paused_intentionally = data.metadata.auto_play == Some(false);
    s.last_app_seek_at = now;
    s.last_known_duration = 0.0;
    s.near_end_stall_count = 0;
    let url = rewrite_for_lan(&data.url, s.lan_ip);
    s.last_play_command_at = now;
    let seek_to = data.seek_to.filter(|t| t.is_finite()).unwrap_or(0.0);
    let auto_play = data.metadata.auto_play != Some(false);
    let mut meta = data.metadata;
    let same_uri = url == s.last_commanded_uri && seek_to == 0.0 && !is_chunked_transcode(&url);
    let mut reloading = false;
    if same_uri {
        if url == s.last_auto_advanced_uri && since(s.last_auto_advanced_at) < 2000 {
            // the speaker moved on to this song by itself a moment ago
            return None;
        }
        s.last_queued_next_uri.clear();
    } else {
        s.track_loaded_at = now;
        s.last_play_url_sent_at = now;
        s.last_loaded_from_uri = std::mem::replace(&mut s.last_commanded_uri, url.clone());
        reloading = !s.last_loaded_from_uri.is_empty();
        s.position_offset = data.position_offset.filter(|o| o.is_finite()).unwrap_or(0.0);
        s.last_queued_next_uri.clear();
        meta.album_art_url = meta.album_art_url.take().map(|art| rewrite_for_lan(&art, s.lan_ip));
    }
    Some(PlayJob {
        session: s.session,
        device,
        members: s.members.clone(),
        url,
        meta,
        auto_play,
        same_uri,
        seek_given: data.seek_to.is_some(),
        seek_to,
        muted: data.is_muted.unwrap_or(false),
        reloading,
        _in_flight: InFlight::raise(&mut s),
    })
}

fn run_play_url(app: &AppHandle, job: PlayJob) {
    let device = &job.device;
    let title = job.meta.title.clone().unwrap_or_default();
    if job.same_uri {
        log::info!("[DLNA] {title} is already loaded, playing it from the start");
        if job.auto_play {
            // like any Play: not while a next-song change is being answered, and timed from here
            before_play(job.session);
            if !same_session(job.session) {
                return;
            }
            let _ = soap::seek(device, 0.0);
            // a slow seek mustn't use up the next change's second: the Play is timed from when it goes out
            {
                let mut s = st();
                if s.session != job.session {
                    return;
                }
                s.last_play_command_at = now_ms();
            }
            if let Err(e) = soap::play(device) {
                log::info!("[DLNA] Play failed: {e}");
            }
        }
        return;
    }
    // start somewhere in the song: muted until the speaker has got there
    let mute_trick = job.seek_to > 0.0;
    if mute_trick {
        set_mute_all(device, &job.members, true);
        if job.reloading {
            st().last_stop_command_at = now_ms();
            let _ = soap::stop(device, soap::COMMAND);
        }
    }
    if !same_session(job.session) {
        return;
    }
    if let Err(e) = soap::set_uri(device, &job.url, &job.meta) {
        log::warn!("[DLNA] Could not load {title}: {e}");
        if job.seek_given {
            set_mute_all(device, &job.members, job.muted);
        }
        if same_session(job.session) {
            toast(app, "error", "The speaker couldn't play this song.");
        }
        return;
    }
    thread::sleep(Duration::from_secs(1));
    if !same_session(job.session) {
        return;
    }
    let target = match speed::speed_of(&job.url) {
        Some(speed) => job.seek_to / speed,
        None => job.seek_to,
    };
    if job.auto_play {
        before_play(job.session);
        if let Err(e) = soap::play(device) {
            log::info!("[DLNA] Play failed: {e}");
        }
        log::info!("[DLNA] Playing {title}");
        if mute_trick {
            wait_for_playing(device, Duration::from_secs(4));
            thread::sleep(Duration::from_millis(1200));
            seek_with_retries(device, target);
            set_mute_all(device, &job.members, job.muted);
        }
    } else {
        log::info!("[DLNA] Loaded {title} (paused)");
        if mute_trick {
            before_play(job.session);
            let _ = soap::play(device);
            wait_for_playing(device, Duration::from_secs(4));
            thread::sleep(Duration::from_millis(1200));
            seek_with_retries(device, target);
            let _ = soap::pause(device);
            set_mute_all(device, &job.members, job.muted);
        }
    }
}

fn connected() -> Option<(u64, Device)> {
    let s = st();
    s.device.clone().map(|d| (s.session, d))
}

fn volume_sender(session: u64) {
    loop {
        let (device, volume) = {
            let mut s = st();
            if s.session != session {
                return;
            }
            let (Some(device), Some(volume)) = (s.device.clone(), s.wanted_volume.take()) else {
                s.volume_sender = false;
                return;
            };
            (device, volume)
        };
        match soap::set_volume(&device, volume) {
            Ok(()) => {
                let mut s = st();
                if s.session == session {
                    s.last_known_device_volume = volume;
                    if !s.members.is_empty() {
                        s.member_volumes.insert(device.id.clone(), volume);
                    }
                }
            }
            Err(e) => log::info!("[DLNA] Volume {volume} not set: {e}"),
        }
    }
}

fn set_speaker_property(device: &Device, property: &str, value: &Value) -> Result<(), String> {
    let number = || value.as_f64().map(|v| v.round() as i64).ok_or("not a number");
    let flag = || value.as_bool().ok_or("not on or off");
    let result = match property {
        "bass" => soap::set_bass(device, number()?),
        "treble" => soap::set_treble(device, number()?),
        "loudness" => soap::set_loudness(device, flag()?),
        "crossfade" => soap::set_crossfade(device, flag()?),
        "ledState" => soap::set_led(device, flag()?),
        "touchControls" => soap::set_touch_controls(device, flag()?),
        _ => return Err(format!("unknown setting {property}")),
    };
    result.map_err(|e| e.to_string())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    tauri::async_runtime::spawn_blocking(f).await.ok()
}

// --- the commands (src/renderer/platform/tauri-api.ts) ---
// One-way commands (play, pause, volume, ...) are plain functions: Tauri runs them one after another in the
// order the page sent them, they only note what was asked and hand the requests to a thread of their own.

#[tauri::command]
pub async fn dlna_discover(app: AppHandle) -> Vec<Device> {
    blocking(move || discover(&app)).await.unwrap_or_default()
}

#[tauri::command]
pub async fn dlna_connect(app: AppHandle, device: Device) -> ConnectResult {
    blocking(move || connect(&app, device))
        .await
        .unwrap_or_else(ConnectResult::failed)
}

#[tauri::command]
pub async fn dlna_disconnect(app: AppHandle) -> bool {
    blocking(move || leave(&app, true)).await.is_some()
}

#[tauri::command]
pub async fn dlna_disconnect_passive(app: AppHandle) -> bool {
    blocking(move || leave(&app, false)).await.is_some()
}

#[tauri::command]
pub fn dlna_play_url(app: AppHandle, data: PlayUrlArgs) {
    if let Some(job) = start_play_url(data) {
        thread::spawn(move || run_play_url(&app, job));
    }
}

#[tauri::command]
pub fn dlna_set_next_url(url: String, metadata: TrackMetadata) {
    want_next(if url.is_empty() {
        NextChange::Clear { stamp: false }
    } else {
        NextChange::Set {
            url,
            meta: metadata,
        }
    });
}

#[tauri::command]
pub fn dlna_clear_next() {
    want_next(NextChange::Clear { stamp: true });
}

#[tauri::command]
pub fn dlna_play() {
    let (session, device) = {
        let mut s = st();
        let Some(device) = s.device.clone() else {
            return;
        };
        let now = now_ms();
        s.paused_intentionally = false;
        s.track_loaded_at = now;
        // noted now so the poll doesn't pass on the state from before the press; begin_play notes it again
        // when the Play really goes out (what next-song changes wait a second after)
        s.last_play_command_at = now;
        s.last_pause_command_at = 0;
        s.last_known_transport_state = "PLAYING".into();
        (s.session, device)
    };
    thread::spawn(move || {
        let Some(_in_flight) = begin_play(session) else {
            return;
        };
        if let Err(e) = soap::play(&device) {
            log::info!("[DLNA] Play failed: {e}");
        }
    });
}

#[tauri::command]
pub fn dlna_pause() {
    let (session, device, radio) = {
        let mut s = st();
        let Some(device) = s.device.clone() else {
            return;
        };
        s.paused_intentionally = true;
        s.last_pause_command_at = now_ms();
        s.last_known_transport_state = "PAUSED_PLAYBACK".into();
        if s.radio_mode {
            s.last_commanded_uri.clear();
            s.last_queued_next_uri.clear();
        }
        (s.session, device, s.radio_mode)
    };
    thread::spawn(move || {
        if radio {
            // a radio stream cannot pause: it stops, and play starts it fresh
            if let Err(e) = soap::stop(&device, soap::COMMAND) {
                log::info!("[DLNA] Stop failed: {e}");
            }
            return;
        }
        match soap::pause(&device) {
            Ok(()) => {}
            Err(e) if e.retryable() => {
                log::info!("[DLNA] Pause refused, trying again: {e}");
                thread::sleep(Duration::from_millis(1500));
                let still = {
                    let s = st();
                    s.session == session && s.paused_intentionally
                };
                if still {
                    let _ = soap::pause(&device);
                }
            }
            Err(e) => log::info!("[DLNA] Pause failed: {e}"),
        }
    });
}

#[tauri::command]
pub fn dlna_stop() {
    let device = {
        let mut s = st();
        let Some(device) = s.device.clone() else {
            return;
        };
        s.paused_intentionally = true;
        s.last_stop_command_at = now_ms();
        s.last_commanded_uri.clear();
        s.last_queued_next_uri.clear();
        device
    };
    thread::spawn(move || {
        if let Err(e) = soap::stop(&device, soap::COMMAND) {
            log::info!("[DLNA] Stop failed: {e}");
        }
    });
}

#[tauri::command]
pub fn dlna_seek(seconds: f64) {
    let (device, target) = {
        let mut s = st();
        let Some(device) = s.device.clone() else {
            return;
        };
        // a chunked transcode cannot be seeked (a HEOS receiver hangs in TRANSITIONING); the page sends such a
        // stream again with an offset instead
        if is_chunked_transcode(&s.last_commanded_uri) || !seconds.is_finite() {
            log::info!("[DLNA] Not seeking a stream that cannot seek");
            return;
        }
        s.last_app_seek_at = now_ms();
        let target = match speed::speed_of(&s.last_commanded_uri) {
            Some(speed) => seconds / speed,
            None => seconds,
        };
        (device, target)
    };
    thread::spawn(move || {
        if let Err(e) = soap::seek(&device, target) {
            log::info!("[DLNA] Seek to {target}s failed: {e}");
        }
    });
}

#[tauri::command]
pub fn dlna_volume(value: f64) {
    if !value.is_finite() {
        return;
    }
    let volume = value.round().clamp(0.0, 100.0) as i64;
    let start = {
        let mut s = st();
        if s.device.is_none() {
            return;
        }
        s.last_app_volume = volume;
        s.last_app_volume_at = now_ms();
        s.wanted_volume = Some(volume);
        let start = !s.volume_sender;
        s.volume_sender = true;
        start.then_some(s.session)
    };
    // one sender per connection, always with the newest volume, so the last one asked for is the one that stays
    if let Some(session) = start {
        thread::spawn(move || volume_sender(session));
    }
}

#[tauri::command]
pub fn dlna_mute(muted: bool) {
    let Some((_, device)) = connected() else {
        return;
    };
    thread::spawn(move || {
        if let Err(e) = soap::set_mute(&device, muted) {
            log::info!("[DLNA] Mute failed: {e}");
        }
    });
}

#[tauri::command]
pub async fn dlna_get_position() -> f64 {
    blocking(|| {
        let (device, uri, offset, last) = {
            let s = st();
            let Some(device) = s.device.clone() else {
                return 0.0;
            };
            (
                device,
                s.last_commanded_uri.clone(),
                s.position_offset,
                s.last_known_position,
            )
        };
        match soap::position_info(&device, soap::POLL) {
            Ok(p) => p.position * speed::speed_of(&uri).unwrap_or(1.0) + offset,
            Err(_) => last,
        }
    })
    .await
    .unwrap_or(0.0)
}

#[tauri::command]
pub fn dlna_set_radio_mode(enabled: bool) {
    let mut s = st();
    s.radio_mode = enabled;
    if enabled {
        s.pending_prev_track = false;
        s.has_started_playing = false;
        s.last_known_position = 0.0;
        s.last_commanded_uri.clear();
        s.last_queued_next_uri.clear();
    }
    log::info!("[DLNA] Radio mode {}", if enabled { "on" } else { "off" });
}

fn group_add(app: &AppHandle, member: Device) -> bool {
    let (session, coordinator, already) = {
        let s = st();
        let Some(coordinator) = s.device.clone() else {
            return false;
        };
        let already = s.members.iter().any(|m| m.id == member.id);
        (s.session, coordinator, already)
    };
    if already {
        return true;
    }
    if let Err(e) = soap::join_group(&member, &coordinator) {
        log::warn!("[DLNA] {} could not join the group: {e}", member.name);
        return false;
    }
    let volume = soap::volume(&member, soap::COMMAND).unwrap_or(50);
    let mut s = st();
    if s.session != session {
        return false;
    }
    s.members.push(member.clone());
    s.expected_members = Some(s.members.len());
    s.topology_attempt = 0;
    s.schedule_topology_check();
    s.member_volumes.insert(member.id.clone(), volume);
    log::info!("[DLNA] {} joined the group", member.name);
    send_group_state(app, &s);
    true
}

fn group_remove(app: &AppHandle, device_id: &str) -> bool {
    let (session, member) = {
        let s = st();
        match &s.device {
            Some(d) if d.id != device_id => {}
            _ => return false,
        }
        let Some(member) = s.member(device_id) else {
            return false;
        };
        (s.session, member)
    };
    let _ = soap::stop(&member, soap::COMMAND);
    if let Err(e) = soap::leave_group(&member) {
        log::warn!("[DLNA] {} could not leave the group: {e}", member.name);
        return false;
    }
    let mut s = st();
    if s.session != session {
        return false;
    }
    s.members.retain(|m| m.id != device_id);
    s.expected_members = Some(s.members.len());
    s.topology_attempt = 0;
    s.schedule_topology_check();
    if s.members.len() == 1 {
        if let Some(id) = s.device.as_ref().map(|d| d.id.clone()) {
            s.coordinator_id = id;
        }
    }
    s.member_volumes.remove(device_id);
    log::info!("[DLNA] {} left the group", member.name);
    send_group_state(app, &s);
    true
}

#[tauri::command]
pub async fn dlna_group_add(app: AppHandle, device: Device) -> Value {
    let ok = blocking(move || group_add(&app, device)).await.unwrap_or(false);
    json!({ "success": ok })
}

#[tauri::command]
pub async fn dlna_group_remove(app: AppHandle, device_id: String) -> Value {
    let ok = blocking(move || group_remove(&app, &device_id))
        .await
        .unwrap_or(false);
    json!({ "success": ok })
}

#[tauri::command]
pub fn dlna_group_member_volume(device_id: String, volume: f64) {
    let Some(member) = st().member(&device_id) else {
        return;
    };
    if !volume.is_finite() {
        return;
    }
    let volume = volume.round().clamp(0.0, 100.0) as i64;
    thread::spawn(move || match soap::set_volume(&member, volume) {
        Ok(()) => {
            st().member_volumes.insert(member.id.clone(), volume);
        }
        Err(e) => log::info!("[DLNA] Volume on {} not set: {e}", member.name),
    });
}

#[tauri::command]
pub fn dlna_group_member_mute(device_id: String, muted: bool) {
    let Some(member) = st().member(&device_id) else {
        return;
    };
    thread::spawn(move || {
        if let Err(e) = soap::set_mute(&member, muted) {
            log::info!("[DLNA] Mute on {} failed: {e}", member.name);
        }
    });
}

#[tauri::command]
pub fn dlna_group_state() -> Value {
    let s = st();
    if s.device.is_none() || s.members.is_empty() {
        return json!([]);
    }
    s.group_state()
}

#[tauri::command]
pub async fn dlna_speaker_properties(device_id: String) -> Option<SpeakerProperties> {
    blocking(move || {
        let device = st().member(&device_id)?;
        let d = &device;
        let props = thread::scope(|scope| {
            let bass = scope.spawn(|| soap::bass(d).unwrap_or(0));
            let treble = scope.spawn(|| soap::treble(d).unwrap_or(0));
            let loudness = scope.spawn(|| soap::loudness(d).unwrap_or(false));
            let crossfade = scope.spawn(|| soap::crossfade(d).unwrap_or(false));
            let led = scope.spawn(|| soap::led(d).unwrap_or(true));
            let touch = scope.spawn(|| soap::touch_controls(d).unwrap_or(true));
            SpeakerProperties {
                bass: bass.join().unwrap_or(0),
                crossfade: crossfade.join().unwrap_or(false),
                led_state: led.join().unwrap_or(true),
                loudness: loudness.join().unwrap_or(false),
                touch_controls: touch.join().unwrap_or(true),
                treble: treble.join().unwrap_or(0),
            }
        });
        Some(props)
    })
    .await
    .flatten()
}

#[tauri::command]
pub fn dlna_set_speaker_property(device_id: String, property: String, value: Value) {
    let Some(member) = st().member(&device_id) else {
        return;
    };
    thread::spawn(move || match set_speaker_property(&member, &property, &value) {
        Ok(()) => log::info!("[DLNA] Set {property} on {}", member.name),
        Err(e) => log::info!("[DLNA] Could not set {property} on {}: {e}", member.name),
    });
}

#[tauri::command]
pub async fn dlna_speed_prepare(app: AppHandle, data: speed::SpeedArgs) -> Option<bool> {
    blocking(move || match speed::prepare(&data) {
        Ok(()) => Some(true),
        Err("ffmpeg") => {
            log::info!("[DLNA] FFmpeg is not installed");
            toast(
                &app,
                "error",
                "Changing the speed while casting needs FFmpeg installed on this computer.",
            );
            None
        }
        Err(why) => {
            log::warn!("[DLNA] No sped-up copy ({why})");
            None
        }
    })
    .await
    .flatten()
}

#[tauri::command]
pub async fn dlna_speed_check(data: speed::SpeedArgs) -> Option<String> {
    blocking(move || {
        let lan = st().lan_ip.or_else(|| ssdp::local_ipv4s().into_iter().next())?;
        speed::ready_url(&data, lan)
    })
    .await
    .flatten()
}

#[tauri::command]
pub fn dlna_speed_cancel() {
    thread::spawn(speed::stop_transcode);
}

#[tauri::command]
pub fn dlna_speed_stop() {
    thread::spawn(speed::stop_transcode);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_local_songs_at_the_lan_address() {
        let lan = Some(Ipv4Addr::new(192, 168, 1, 10));
        assert_eq!(
            rewrite_for_lan("http://localhost:4533/rest/stream?id=1", lan),
            "http://192.168.1.10:4533/rest/stream?id=1"
        );
        assert_eq!(
            rewrite_for_lan("http://[::1]:8096/Audio/1/stream", lan),
            "http://192.168.1.10:8096/Audio/1/stream"
        );
        assert_eq!(
            rewrite_for_lan("http://music.example.com:4533/x", lan),
            "http://music.example.com:4533/x"
        );
        assert_eq!(rewrite_for_lan("http://localhost:4533/x", None), "http://localhost:4533/x");
    }

    #[test]
    fn spots_chunked_transcodes() {
        assert!(is_chunked_transcode("http://jf/Audio/1/universal?api_key=x"));
        assert!(is_chunked_transcode("http://jf/Audio/1/stream?static=false&x=1"));
        assert!(!is_chunked_transcode("http://jf/Audio/1/stream?static=true"));
        assert!(!is_chunked_transcode("http://nd/rest/stream?id=static=false2"));
    }

    #[test]
    fn trusts_speaker_volume_only_when_it_holds() {
        let mut s = State::new();
        s.last_known_device_volume = 40;
        // a new reading must hold for three polls
        assert!(!accept_device_volume(&mut s, 55));
        assert!(!accept_device_volume(&mut s, 55));
        assert!(accept_device_volume(&mut s, 55));
        // a 0 that contradicts what the app set is never passed on
        s.last_known_device_volume = 55;
        s.last_app_volume = 55;
        s.last_app_volume_at = 0;
        for _ in 0..12 {
            assert!(!accept_device_volume(&mut s, 0));
        }
    }

    #[test]
    fn sends_the_page_its_shapes() {
        let device = Device {
            control_url: "http://10.0.0.5:1400/MediaRenderer/AVTransport/Control".into(),
            id: "uuid:RINCON_A".into(),
            name: "Kitchen".into(),
            ..Device::default()
        };
        let value = serde_json::to_value(&device).unwrap();
        assert_eq!(value["controlUrl"], "http://10.0.0.5:1400/MediaRenderer/AVTransport/Control");
        assert!(value.get("groupMembers").is_none());
        let back: Device = serde_json::from_value(json!({ "id": "x", "controlUrl": "http://a/b" })).unwrap();
        assert_eq!(back.name, "");
        let args: PlayUrlArgs = serde_json::from_value(json!({
            "url": "http://a/s",
            "metadata": { "title": "T", "autoPlay": false, "mimeType": "audio/flac" },
            "seekTo": 12.5,
            "isMuted": true,
        }))
        .unwrap();
        assert_eq!(args.seek_to, Some(12.5));
        assert_eq!(args.metadata.auto_play, Some(false));
        let mut s = State::new();
        s.device = Some(device.clone());
        s.members = vec![device];
        assert_eq!(s.group_state()[0]["isCoordinator"], json!(true));
        assert_eq!(s.group_state()[0]["volume"], json!(50));
    }

    fn connected_state(session: u64) -> State {
        let mut s = State::new();
        s.session = session;
        s.device = Some(Device {
            control_url: "http://10.0.0.5:1400/MediaRenderer/AVTransport/Control".into(),
            id: "uuid:RINCON_A".into(),
            ..Device::default()
        });
        s.lan_ip = Some(Ipv4Addr::new(192, 168, 1, 10));
        s
    }

    fn next_song(url: &str, title: &str) -> NextChange {
        NextChange::Set {
            url: url.into(),
            meta: TrackMetadata {
                title: Some(title.into()),
                ..TrackMetadata::default()
            },
        }
    }

    #[test]
    fn next_song_changes_wait_their_turn_and_the_newest_wins() {
        // a connection number of its own (the in-flight markers made here leave the app's state alone)
        let session = 9_001;
        let mut s = connected_state(session);
        s.next_sender = true;
        s.wanted_next = Some(next_song("http://localhost:4533/rest/stream?id=1", "One"));

        // a load or Play in flight: wait for it (for a while)
        s.plays_in_flight = 1;
        assert!(matches!(next_step(&mut s, session, Duration::ZERO), NextStep::Wait(_)));
        // a Play a moment ago: wait until it is a second old
        s.plays_in_flight = 0;
        s.last_play_command_at = now_ms();
        match next_step(&mut s, session, Duration::ZERO) {
            NextStep::Wait(pause) => assert!(pause <= Duration::from_millis(100)),
            _ => panic!("a next-song change went out right after a Play"),
        }

        // asked again meanwhile: only the newest goes out, at the LAN address
        s.wanted_next = Some(next_song("http://localhost:4533/rest/stream?id=2", "Two"));
        s.last_play_command_at = 0;
        match next_step(&mut s, session, Duration::ZERO) {
            NextStep::Send(_in_flight, device, Some((url, meta))) => {
                assert_eq!(url, "http://192.168.1.10:4533/rest/stream?id=2");
                assert_eq!(meta.title.as_deref(), Some("Two"));
                assert_eq!(device.id, "uuid:RINCON_A");
            }
            _ => panic!("the newest next song was not sent"),
        }
        assert_eq!(s.next_uri_in_flight, 1);
        assert_eq!(s.last_queued_next_uri, "http://192.168.1.10:4533/rest/stream?id=2");
        // nothing more wanted: the sender ends
        assert!(matches!(next_step(&mut s, session, Duration::ZERO), NextStep::Stop));
        assert!(!s.next_sender);

        // a clear from the page is noted for the poll
        s.next_sender = true;
        s.wanted_next = Some(NextChange::Clear { stamp: true });
        assert!(matches!(next_step(&mut s, session, Duration::ZERO), NextStep::Send(_, _, None)));
        assert!(s.last_queued_next_uri.is_empty());
        assert!(s.last_clear_next_at > 0);

        // stuck loads do not hold a change back for ever
        s.wanted_next = Some(next_song("http://music.example.com/3", "Three"));
        s.plays_in_flight = 1;
        assert!(matches!(next_step(&mut s, session, NEXT_WAIT_LIMIT), NextStep::Send(..)));

        // another connection: this sender ends
        s.wanted_next = Some(NextChange::Clear { stamp: false });
        assert!(matches!(next_step(&mut s, session + 1, Duration::ZERO), NextStep::Stop));
    }

    /// the tests that use the app's own state (st()) take turns
    static APP_STATE: Mutex<()> = Mutex::new(());

    fn app_state_turn() -> MutexGuard<'static, ()> {
        APP_STATE.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// a new connection in the app's own state
    fn connect_app_state() -> u64 {
        let mut s = st();
        let session = s.session + 1;
        *s = connected_state(session);
        session
    }

    /// a next-song change being answered for `answer_takes`; gives when it was answered
    fn next_change_answered_after(answer_takes: Duration) -> thread::JoinHandle<u64> {
        st().next_uri_in_flight = 1;
        thread::spawn(move || {
            thread::sleep(answer_takes);
            let mut s = st();
            s.next_uri_in_flight = 0;
            now_ms()
        })
    }

    #[test]
    fn a_play_is_timed_from_when_it_goes_out() {
        let _turn = app_state_turn();
        let session = connect_app_state();

        // Play pressed (dlna_play notes the press) while a next-song change takes over a second to be answered
        let answered = next_change_answered_after(Duration::from_millis(1200));
        st().last_play_command_at = now_ms();
        let in_flight = begin_play(session).expect("the same connection");
        let answered_at = answered.join().unwrap();
        assert_eq!(st().plays_in_flight, 1);
        assert!(st().last_play_command_at >= answered_at, "timed from the press, not from the Play");
        // the Play is answered: a next-song change waiting since before still gives it its second
        drop(in_flight);
        assert_eq!(st().plays_in_flight, 0);
        st().next_sender = true;
        st().wanted_next = Some(next_song("http://localhost:4533/rest/stream?id=9", "Nine"));
        let step = next_step(&mut st(), session, Duration::from_millis(1300));
        assert!(matches!(step, NextStep::Wait(_)), "a next-song change went out right after a Play");

        // a load job's Play (also the same song started again) waits the same way and is timed when it goes
        let answered = next_change_answered_after(Duration::from_millis(300));
        st().last_play_command_at = 0;
        before_play(session);
        let answered_at = answered.join().unwrap();
        assert_eq!(st().next_uri_in_flight, 0);
        assert!(st().last_play_command_at >= answered_at);

        // another connection by then: no Play counted or noted for it
        st().last_play_command_at = 0;
        assert!(begin_play(session + 1).is_none());
        before_play(session + 1);
        assert_eq!(st().last_play_command_at, 0);
        assert_eq!(st().plays_in_flight, 0);
        st().reset_connection();
    }

    #[test]
    fn a_load_is_in_flight_from_the_moment_it_is_asked_for() {
        let _turn = app_state_turn();
        let session = connect_app_state();
        let job = start_play_url(PlayUrlArgs {
            url: "http://localhost:4533/rest/stream?id=7".into(),
            ..PlayUrlArgs::default()
        })
        .expect("a load");
        assert_eq!(job.url, "http://192.168.1.10:4533/rest/stream?id=7");
        assert_eq!(st().plays_in_flight, 1);
        // a next-song change asked for now waits for the load
        st().wanted_next = Some(next_song("http://localhost:4533/rest/stream?id=8", "Eight"));
        let step = next_step(&mut st(), session, Duration::ZERO);
        assert!(matches!(step, NextStep::Wait(_)));
        drop(job);
        assert_eq!(st().plays_in_flight, 0);
        st().reset_connection();
    }
}
