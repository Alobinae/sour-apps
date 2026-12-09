//! The mpv engine (Settings > Playback > Audio player: MPV), a port of the Electron app's
//! src/main/features/core/player. mpv runs as a child process and is driven over its JSON IPC: a named pipe on
//! Windows, a unix socket elsewhere. Which mpv: the file picked in Settings > Playback (mpv_path), else the
//! PATH, else the usual install folders. When there is none, mpv_start says so and the page falls back to its
//! built-in player (src/renderer/platform/tauri-api.ts).
//!
//! The page builds its two-song queue out of mpv_command calls (tauri-api.ts sends them one at a time, in
//! order). What mpv does by itself comes back on the page's old channels: renderer-player-current-time,
//! renderer-player-auto-next (mpv went on to the next song), renderer-player-track-ended (the queue ran out),
//! renderer-player-error, and renderer-mpv-reconnect after the computer wakes from sleep (its streams are
//! likely dead by then). mpv ends with the app, even when the app does not end cleanly (a Windows job, Linux's
//! parent-death signal).

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, VecDeque},
    io::{BufRead, BufReader as StdBufReader, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::SeqCst},
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant, SystemTime},
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader},
    sync::oneshot,
};

use crate::settings::Settings;

type Reader = Box<dyn AsyncRead + Send + Unpin>;
type Writer = Box<dyn AsyncWrite + Send + Unpin>;
type Reply = Result<Value, String>;

const NOT_RUNNING: &str = "mpv is not running";
/// what the page may ask of mpv (nothing that runs programs or loads scripts)
const ALLOWED: &[&str] = &[
    "get_property",
    "loadfile",
    "playlist-clear",
    "playlist-next",
    "playlist-prev",
    "playlist-remove",
    "seek",
    "set_property",
    "stop",
];
/// watched for the page (observe_property ids are their place here + 1)
const OBSERVED: &[&str] = &["time-pos", "pause", "idle-active", "playlist-pos"];
/// CI's start-up check starts this app's own exe as a pretend mpv (fake_main)
const FAKE_FLAG: &str = "--sour-smoke-fake-mpv";

#[cfg(windows)]
const EXE: &str = "mpv.exe";
#[cfg(not(windows))]
const EXE: &str = "mpv";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn command(parts: &[Value]) -> Vec<Value> {
    parts.to_vec()
}

#[derive(Default)]
pub struct Mpv {
    current: Mutex<Option<Arc<Instance>>>,
    /// starting and quitting, one at a time
    turn: tokio::sync::Mutex<()>,
    /// bumped by every start and quit: messages from an older mpv are dropped
    generation: AtomicU64,
    /// while the page loads a queue it wants paused, mpv's own start-up moves stay quiet (as in Electron)
    quiet: AtomicBool,
    watching_sleep: AtomicBool,
}

impl Mpv {
    fn current(&self) -> Option<Arc<Instance>> {
        lock(&self.current)
            .clone()
            .filter(|i| i.alive.load(SeqCst))
    }

    fn take(&self) -> Option<Arc<Instance>> {
        lock(&self.current).take()
    }

    /// clears `current` if it is still this instance; whether it was
    fn forget(&self, instance: &Arc<Instance>) -> bool {
        let mut current = lock(&self.current);
        if current.as_ref().is_some_and(|c| Arc::ptr_eq(c, instance)) {
            *current = None;
            true
        } else {
            false
        }
    }
}

#[derive(Default)]
struct Seen {
    time: Option<f64>,
    idle: bool,
    paused: bool,
    playlist_pos: Option<i64>,
    time_sent: Option<Instant>,
}

struct Instance {
    generation: u64,
    child: Mutex<Option<Child>>,
    writer: tokio::sync::Mutex<Writer>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    next_id: AtomicU64,
    alive: AtomicBool,
    closing: AtomicBool,
    seen: Mutex<Seen>,
    /// the unix socket file, removed when mpv goes (a named pipe goes by itself)
    #[cfg_attr(windows, allow(dead_code))]
    socket: String,
}

impl Instance {
    async fn request(&self, command: Vec<Value>) -> Reply {
        if !self.alive.load(SeqCst) {
            return Err(NOT_RUNNING.into());
        }
        let id = self.next_id.fetch_add(1, SeqCst);
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).insert(id, tx);
        let mut line = json!({ "command": command, "request_id": id }).to_string();
        line.push('\n');
        let sent = {
            let mut writer = self.writer.lock().await;
            match writer.write_all(line.as_bytes()).await {
                Ok(()) => writer.flush().await,
                Err(e) => Err(e),
            }
        };
        if let Err(e) = sent {
            lock(&self.pending).remove(&id);
            return Err(format!("mpv did not take the command: {e}"));
        }
        match tokio::time::timeout(Duration::from_secs(10), rx).await {
            Ok(Ok(reply)) => reply,
            Ok(Err(_)) => Err(NOT_RUNNING.into()),
            Err(_) => {
                lock(&self.pending).remove(&id);
                Err("mpv did not answer".into())
            }
        }
    }

    fn exited(&self) -> bool {
        lock(&self.child)
            .as_mut()
            .is_none_or(|c| matches!(c.try_wait(), Ok(Some(_))))
    }

    fn kill(&self) {
        let child = lock(&self.child).take();
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
        #[cfg(unix)]
        let _ = std::fs::remove_file(&self.socket);
    }

    /// ask mpv to quit, wait a little, then make sure
    async fn shutdown(self: Arc<Self>) {
        self.closing.store(true, SeqCst);
        if self.alive.load(SeqCst) {
            let quit = self.request(command(&[json!("quit")]));
            let _ = tokio::time::timeout(Duration::from_secs(3), quit).await;
        }
        for _ in 0..30 {
            if self.exited() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        self.kill();
    }

    fn on_message(self: &Arc<Self>, app: &AppHandle, message: Value) {
        if let Some(id) = message.get("request_id").and_then(Value::as_u64) {
            let waiting = lock(&self.pending).remove(&id);
            if let Some(tx) = waiting {
                let reply = match message.get("error").and_then(Value::as_str) {
                    Some("success") => Ok(message.get("data").cloned().unwrap_or(Value::Null)),
                    Some(error) => Err(error.to_string()),
                    None => Err("mpv gave no answer".to_string()),
                };
                let _ = tx.send(reply);
            }
            return;
        }
        let mpv = app.state::<Mpv>();
        let live = !self.closing.load(SeqCst) && mpv.generation.load(SeqCst) == self.generation;
        let loud = live && !mpv.quiet.load(SeqCst);
        match message.get("event").and_then(Value::as_str) {
            Some("property-change") => {
                let data = message.get("data").unwrap_or(&Value::Null);
                match message.get("name").and_then(Value::as_str) {
                    Some("time-pos") => self.on_time(app, data.as_f64(), live),
                    Some("pause") => lock(&self.seen).paused = data.as_bool().unwrap_or(false),
                    Some("idle-active") => lock(&self.seen).idle = data.as_bool().unwrap_or(false),
                    Some("playlist-pos") => {
                        let pos = data.as_i64().unwrap_or(-1);
                        let before = lock(&self.seen).playlist_pos.replace(pos);
                        if !live {
                            return;
                        }
                        if pos < 0 {
                            // the queue ran out (mpv is idle): the page decides what comes next
                            if before == Some(0) && loud {
                                crate::bus::emit(app, "renderer-player-track-ended", json!([]));
                            }
                            let me = self.clone();
                            tauri::async_runtime::spawn(async move {
                                let pause = command(&[json!("set_property"), json!("pause"), json!(true)]);
                                let _ = me.request(pause).await;
                            });
                        } else if pos > 0 && before != Some(pos) && loud {
                            // the page keeps the playing song first in mpv's list (autoNext)
                            crate::bus::emit(app, "renderer-player-auto-next", json!([]));
                        }
                    }
                    _ => {}
                }
            }
            Some("end-file") => {
                if loud && message.get("reason").and_then(Value::as_str) == Some("error") {
                    let why = message
                        .get("file_error")
                        .and_then(Value::as_str)
                        .unwrap_or("it could not be loaded");
                    crate::bus::emit(
                        app,
                        "renderer-player-error",
                        json!([format!("mpv couldn't play this song ({why}).")]),
                    );
                }
            }
            _ => {}
        }
    }

    /// the page asks for the time itself (mpv_time); this is the old once-a-second message
    fn on_time(&self, app: &AppHandle, time: Option<f64>, live: bool) {
        let send = {
            let mut seen = lock(&self.seen);
            seen.time = time;
            let due = seen
                .time_sent
                .is_none_or(|at| at.elapsed() >= Duration::from_secs(1));
            match time {
                Some(t) if live && due && !seen.paused => {
                    seen.time_sent = Some(Instant::now());
                    Some(t)
                }
                _ => None,
            }
        };
        if let Some(t) = send {
            crate::bus::emit(app, "renderer-player-current-time", json!([t]));
        }
    }
}

async fn read_loop(app: AppHandle, instance: Arc<Instance>, reader: Reader) {
    let mut reader = BufReader::new(reader);
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                // song titles are not always valid UTF-8
                let text = String::from_utf8_lossy(&line);
                if let Ok(message) = serde_json::from_str::<Value>(text.trim()) {
                    instance.on_message(&app, message);
                }
            }
        }
    }
    instance.alive.store(false, SeqCst);
    let waiting: Vec<_> = lock(&instance.pending).drain().collect();
    for (_, tx) in waiting {
        let _ = tx.send(Err(NOT_RUNNING.into()));
    }
    let mpv = app.state::<Mpv>();
    if mpv.forget(&instance) && !instance.closing.load(SeqCst) {
        instance.kill();
        crate::bus::emit(
            &app,
            "renderer-player-error",
            json!(["mpv closed unexpectedly. Reload it in Settings > Playback."]),
        );
    }
}

// ---- finding and starting mpv ----

fn usual_places() -> Vec<PathBuf> {
    let mut places = Vec::new();
    #[cfg(windows)]
    {
        let env = |name: &str| std::env::var_os(name).map(PathBuf::from);
        for base in [env("ProgramFiles"), env("ProgramW6432"), env("ProgramFiles(x86)")]
            .into_iter()
            .flatten()
        {
            places.push(base.join("mpv").join(EXE));
            places.push(base.join("MPV Player").join(EXE));
        }
        if let Some(local) = env("LOCALAPPDATA") {
            places.push(local.join("Programs").join("mpv").join(EXE));
            places.push(local.join("Microsoft").join("WinGet").join("Links").join(EXE));
        }
        if let Some(home) = env("USERPROFILE") {
            places.push(home.join("scoop").join("apps").join("mpv").join("current").join(EXE));
            places.push(home.join("scoop").join("shims").join(EXE));
        }
        if let Some(choco) = env("ChocolateyInstall") {
            places.push(choco.join("bin").join(EXE));
        }
        if let Some(data) = env("ProgramData") {
            places.push(data.join("chocolatey").join("bin").join(EXE));
        }
    }
    #[cfg(not(windows))]
    {
        for dir in ["/usr/bin", "/usr/local/bin", "/snap/bin", "/opt/homebrew/bin"] {
            places.push(Path::new(dir).join(EXE));
        }
    }
    places
}

/// the picked file (or its folder), else the PATH, else the usual places
fn find(configured: Option<&str>) -> Option<PathBuf> {
    let picked = configured.map(|p| PathBuf::from(p.trim())).and_then(|path| {
        if path.is_dir() {
            Some(path.join(EXE)).filter(|p| p.is_file())
        } else {
            Some(path).filter(|p| p.is_file())
        }
    });
    if picked.is_some() {
        return picked;
    }
    let on_path: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).map(|dir| dir.join(EXE)).collect())
        .unwrap_or_default();
    on_path.into_iter().chain(usual_places()).find(|p| p.is_file())
}

fn socket_path(generation: u64) -> String {
    let name = format!("sour-player-mpv-{}-{generation}", std::process::id());
    #[cfg(windows)]
    {
        format!(r"\\.\pipe\{name}")
    }
    #[cfg(not(windows))]
    {
        let dir = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .filter(|d| d.is_dir())
            .unwrap_or_else(std::env::temp_dir);
        dir.join(format!("{name}.sock")).to_string_lossy().into_owned()
    }
}

/// the Electron app's defaults (node-mpv's and its own), then the user's, then the control pipe
fn arguments(extra: &[String], socket: &str) -> Vec<String> {
    let extra: Vec<String> = extra
        .iter()
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty() && !a.starts_with("--input-ipc-server"))
        .collect();
    let has = |prefix: &str| extra.iter().any(|a| a.starts_with(prefix));
    let mut args: Vec<String> = [
        "--idle=yes",
        "--no-config",
        "--load-scripts=no",
        "--no-video",
        "--audio-display=no",
        "--msg-level=all=error",
    ]
    .iter()
    .map(|a| a.to_string())
    .collect();
    if !has("--prefetch-playlist") {
        args.push("--prefetch-playlist=yes".into());
    }
    // without these mpv waits forever on a connection that died (after sleep, a network change)
    if !has("--network-timeout") {
        args.push("--network-timeout=10".into());
    }
    if !has("--stream-lavf-o") {
        args.push(
            "--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_at_eof=1,reconnect_delay_max=5"
                .into(),
        );
    }
    for a in extra {
        if !args.contains(&a) {
            args.push(a);
        }
    }
    args.push(format!("--input-ipc-server={socket}"));
    args
}

/// mpv goes when the app goes: a job that kills what it holds when the app's handle to it closes
#[cfg(windows)]
fn tie_to_app(child: &Child) {
    use std::{os::windows::io::AsRawHandle, sync::OnceLock};
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::HANDLE,
            System::JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
                SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
        },
    };
    static JOB: OnceLock<Option<usize>> = OnceLock::new();
    let job = JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .ok()?;
        Some(job.0 as usize)
    });
    if let Some(job) = *job {
        unsafe {
            let _ = AssignProcessToJobObject(
                HANDLE(job as *mut core::ffi::c_void),
                HANDLE(child.as_raw_handle()),
            );
        }
    }
}

/// Linux: mpv gets a signal when its parent thread ends, so it is started from one that lives as long as the app
#[cfg(target_os = "linux")]
fn spawn_tied(mut command: Command) -> std::io::Result<Child> {
    use std::{
        os::unix::process::CommandExt,
        sync::{mpsc, OnceLock},
    };
    type Ask = (Command, mpsc::Sender<std::io::Result<Child>>);
    static SPAWNER: OnceLock<Mutex<Option<mpsc::Sender<Ask>>>> = OnceLock::new();
    unsafe {
        command.pre_exec(|| {
            libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
            Ok(())
        });
    }
    let spawner = SPAWNER.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Ask>();
        let started = std::thread::Builder::new()
            .name("mpv-starter".into())
            .spawn(move || {
                for (mut command, reply) in rx {
                    let _ = reply.send(command.spawn());
                }
            });
        Mutex::new(started.ok().map(|_| tx))
    });
    let (reply_tx, reply_rx) = mpsc::channel();
    let sent = lock(spawner)
        .as_ref()
        .map(|tx| tx.send((command, reply_tx)).is_ok())
        .unwrap_or(false);
    if !sent {
        return Err(std::io::Error::other("mpv could not be started"));
    }
    reply_rx
        .recv()
        .map_err(|_| std::io::Error::other("mpv could not be started"))?
}

/// The Linux AppImage starts the app with its own folders first: LD_LIBRARY_PATH (the libraries WebKitGTK
/// came with, built on an older system), PATH, and GTK's, GIO's and GStreamer's module paths, all inside the
/// AppImage's mount ($APPDIR). The system's mpv must not see them: it would load those copies instead of its
/// own libraries and could stop as it starts ("version ... not found", "symbol lookup error"). This gives, for
/// every variable that points into `appdir`, its value without those entries (None: nothing is left, so it
/// goes).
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

fn spawn(path: &Path, args: &[String]) -> std::io::Result<Child> {
    let mut command = Command::new(path);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        if let Ok(appdir) = std::env::var("APPDIR") {
            let vars = std::env::vars_os().filter_map(|(name, value)| {
                Some((name.into_string().ok()?, value.into_string().ok()?))
            });
            for (name, value) in without_appdir(vars, &appdir) {
                match value {
                    Some(value) => command.env(name, value),
                    None => command.env_remove(name),
                };
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no console flashing up
        command.creation_flags(0x0800_0000);
        let child = command.spawn()?;
        tie_to_app(&child);
        Ok(child)
    }
    #[cfg(target_os = "linux")]
    {
        spawn_tied(command)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        command.spawn()
    }
}

/// mpv's own words (stdout / stderr): the last few, for when it will not start
fn capture(child: &mut Child) -> Arc<Mutex<VecDeque<String>>> {
    let said = Arc::new(Mutex::new(VecDeque::new()));
    let mut pipes: Vec<Box<dyn Read + Send>> = Vec::new();
    if let Some(out) = child.stdout.take() {
        pipes.push(Box::new(out));
    }
    if let Some(err) = child.stderr.take() {
        pipes.push(Box::new(err));
    }
    for pipe in pipes {
        let said = said.clone();
        let _ = std::thread::Builder::new()
            .name("mpv-output".into())
            .spawn(move || {
                for line in StdBufReader::new(pipe).split(b'\n') {
                    let Ok(line) = line else {
                        break;
                    };
                    let line = String::from_utf8_lossy(&line).trim().to_string();
                    if line.is_empty() {
                        continue;
                    }
                    log::debug!("mpv: {line}");
                    let mut said = lock(&said);
                    said.push_back(line);
                    while said.len() > 20 {
                        said.pop_front();
                    }
                }
            });
    }
    said
}

#[cfg(windows)]
async fn open(socket: &str) -> std::io::Result<(Reader, Writer)> {
    let pipe = tokio::net::windows::named_pipe::ClientOptions::new().open(socket)?;
    let (r, w) = tokio::io::split(pipe);
    Ok((Box::new(r), Box::new(w)))
}

#[cfg(unix)]
async fn open(socket: &str) -> std::io::Result<(Reader, Writer)> {
    let stream = tokio::net::UnixStream::connect(socket).await?;
    let (r, w) = stream.into_split();
    Ok((Box::new(r), Box::new(w)))
}

/// mpv makes its pipe a moment after it starts
async fn connect(
    socket: &str,
    child: &mut Child,
    said: &Mutex<VecDeque<String>>,
) -> Result<(Reader, Writer), String> {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match open(socket).await {
            Ok(halves) => return Ok(halves),
            Err(e) => {
                if let Ok(Some(status)) = child.try_wait() {
                    // give its last words a moment to arrive
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    let words = lock(said).iter().cloned().collect::<Vec<_>>().join(" ");
                    return Err(if words.is_empty() {
                        format!("mpv stopped as it started ({status})")
                    } else {
                        format!("mpv stopped as it started: {words}")
                    });
                }
                if Instant::now() > deadline {
                    return Err(format!("mpv did not open its control pipe ({e})"));
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
    }
}

pub enum StartError {
    /// no mpv found (the path that was picked, if one was)
    Missing(Option<String>),
    Failed(String),
}

async fn start(
    app: &AppHandle,
    binary: Option<String>,
    extra: Vec<String>,
    properties: Map<String, Value>,
) -> Result<PathBuf, StartError> {
    let mpv = app.state::<Mpv>();
    let _turn = mpv.turn.lock().await;
    let old = mpv.take();
    if let Some(old) = old {
        old.shutdown().await;
    }
    let configured = binary
        .filter(|b| !b.trim().is_empty())
        .or_else(|| app.state::<Settings>().string("mpv_path"))
        .filter(|b| !b.trim().is_empty());
    let path = find(configured.as_deref()).ok_or_else(|| StartError::Missing(configured.clone()))?;

    let generation = mpv.generation.fetch_add(1, SeqCst) + 1;
    let socket = socket_path(generation);
    #[cfg(unix)]
    let _ = std::fs::remove_file(&socket);
    let mut child = spawn(&path, &arguments(&extra, &socket))
        .map_err(|e| StartError::Failed(format!("mpv could not start ({e})")))?;
    let said = capture(&mut child);
    let (reader, writer) = match connect(&socket, &mut child, &said).await {
        Ok(halves) => halves,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(StartError::Failed(e));
        }
    };

    let instance = Arc::new(Instance {
        generation,
        child: Mutex::new(Some(child)),
        writer: tokio::sync::Mutex::new(writer),
        pending: Mutex::new(HashMap::new()),
        next_id: AtomicU64::new(1),
        alive: AtomicBool::new(true),
        closing: AtomicBool::new(false),
        seen: Mutex::new(Seen::default()),
        socket,
    });
    tauri::async_runtime::spawn(read_loop(app.clone(), instance.clone(), reader));
    for (i, name) in OBSERVED.iter().enumerate() {
        let observe = command(&[json!("observe_property"), json!(i + 1), json!(name)]);
        if let Err(e) = instance.request(observe).await {
            instance.clone().shutdown().await;
            return Err(StartError::Failed(format!("mpv did not answer ({e})")));
        }
    }
    for (name, value) in properties {
        if value.is_null() {
            continue;
        }
        let set = command(&[json!("set_property"), json!(name), value]);
        if let Err(e) = instance.request(set).await {
            log::warn!("mpv: could not set {name} ({e})");
        }
    }
    mpv.quiet.store(false, SeqCst);
    *lock(&mpv.current) = Some(instance);
    watch_sleep(app);
    Ok(path)
}

async fn quit(app: &AppHandle) {
    let mpv = app.state::<Mpv>();
    let _turn = mpv.turn.lock().await;
    // what the old mpv still says is about a queue that is gone
    mpv.quiet.store(true, SeqCst);
    mpv.generation.fetch_add(1, SeqCst);
    let old = mpv.take();
    if let Some(old) = old {
        let _ = old.request(command(&[json!("stop")])).await;
        old.shutdown().await;
    }
}

/// After the computer sleeps, mpv's network streams are usually dead: the page reloads mpv. Sleep shows as
/// the wall clock jumping ahead of a thread that only slept a few seconds.
fn watch_sleep(app: &AppHandle) {
    let mpv = app.state::<Mpv>();
    if mpv.watching_sleep.swap(true, SeqCst) {
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("mpv-wake".into())
        .spawn(move || {
            let mut last = SystemTime::now();
            loop {
                std::thread::sleep(Duration::from_secs(5));
                let now = SystemTime::now();
                let gap = now.duration_since(last).unwrap_or_default();
                last = now;
                if gap > Duration::from_secs(30) && app.state::<Mpv>().current().is_some() {
                    log::info!("Woke from sleep: mpv reconnects");
                    crate::bus::emit(&app, "renderer-mpv-reconnect", json!([]));
                }
            }
        });
}

/// the app is closing: mpv goes now
pub fn kill_now(app: &AppHandle) {
    if let Some(mpv) = app.try_state::<Mpv>() {
        mpv.generation.fetch_add(1, SeqCst);
        if let Some(instance) = mpv.take() {
            instance.closing.store(true, SeqCst);
            instance.kill();
        }
    }
}

// ---- commands (window.api.mpvPlayer, through tauri-api.ts) ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    ok: bool,
    /// no mpv was found (the page falls back to its built-in player)
    missing: bool,
    /// the mpv that started, or the picked path that has none
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub async fn mpv_start(
    app: AppHandle,
    binary_path: Option<String>,
    extra_parameters: Option<Vec<String>>,
    properties: Option<Map<String, Value>>,
) -> Started {
    let started = start(
        &app,
        binary_path,
        extra_parameters.unwrap_or_default(),
        properties.unwrap_or_default(),
    )
    .await;
    match started {
        Ok(path) => {
            log::info!("mpv started: {}", path.display());
            Started {
                ok: true,
                missing: false,
                path: Some(path.display().to_string()),
                error: None,
            }
        }
        Err(StartError::Missing(picked)) => Started {
            ok: false,
            missing: true,
            path: picked,
            error: None,
        },
        Err(StartError::Failed(e)) => {
            log::warn!("{e}");
            Started {
                ok: false,
                missing: false,
                path: None,
                error: Some(e),
            }
        }
    }
}

#[tauri::command]
pub async fn mpv_quit(app: AppHandle) {
    quit(&app).await;
}

#[tauri::command]
pub fn mpv_running(app: AppHandle) -> bool {
    app.state::<Mpv>().current().is_some()
}

/// one mpv command, e.g. ["loadfile", url, "append"]; only the ones the page needs (ALLOWED)
#[tauri::command]
pub async fn mpv_command(app: AppHandle, args: Vec<Value>) -> Result<Value, String> {
    let name = args.first().and_then(Value::as_str).unwrap_or_default();
    if !ALLOWED.contains(&name) {
        return Err(format!("mpv: \"{name}\" is not one of the page's commands"));
    }
    if name == "loadfile" {
        let url = args.get(1).and_then(Value::as_str).unwrap_or_default();
        let lower = url.to_ascii_lowercase();
        if args.len() > 3 || !(lower.starts_with("http://") || lower.starts_with("https://")) {
            return Err("mpv only plays songs from a server".into());
        }
    }
    let instance = app
        .state::<Mpv>()
        .current()
        .ok_or_else(|| NOT_RUNNING.to_string())?;
    instance.request(args).await
}

/// where mpv is in the song, in seconds (none while idle); kept from mpv's own messages, so no round trip
#[tauri::command]
pub fn mpv_time(app: AppHandle) -> Option<f64> {
    let instance = app.state::<Mpv>().current()?;
    let seen = lock(&instance.seen);
    if seen.idle {
        None
    } else {
        seen.time
    }
}

/// the page loads a queue it wants paused: mpv's start-up moves are not news (as in the Electron app)
#[tauri::command]
pub fn mpv_quiet(app: AppHandle, on: bool) {
    app.state::<Mpv>().quiet.store(on, SeqCst);
}

// ---- CI's start-up check ----

/// `main` calls this first: in CI's start-up check only, this exe can stand in for mpv (see smoke_check)
pub fn fake_main() -> bool {
    if !crate::smoke::enabled() || !std::env::args().any(|a| a == FAKE_FLAG) {
        return false;
    }
    let socket = std::env::args().find_map(|a| a.strip_prefix("--input-ipc-server=").map(String::from));
    if let Some(socket) = socket {
        if let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            runtime.block_on(fake_serve(socket));
        }
    }
    true
}

#[cfg(windows)]
async fn fake_listen(socket: &str) -> std::io::Result<(Reader, Writer)> {
    let server = tokio::net::windows::named_pipe::ServerOptions::new()
        .first_pipe_instance(true)
        .create(socket)?;
    server.connect().await?;
    let (r, w) = tokio::io::split(server);
    Ok((Box::new(r), Box::new(w)))
}

#[cfg(unix)]
async fn fake_listen(socket: &str) -> std::io::Result<(Reader, Writer)> {
    let listener = tokio::net::UnixListener::bind(socket)?;
    let (stream, _) = listener.accept().await?;
    let (r, w) = stream.into_split();
    Ok((Box::new(r), Box::new(w)))
}

/// answers like mpv: success to everything, a few properties, and the playlist moves the page listens for
async fn fake_serve(socket: String) {
    let Ok((reader, mut writer)) = fake_listen(&socket).await else {
        return;
    };
    let mut reader = BufReader::new(reader);
    let mut line = Vec::new();
    let pos = |p: i64| json!({ "event": "property-change", "id": 4, "name": "playlist-pos", "data": p });
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line).await {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        let Ok(message) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        let parts = message
            .get("command")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let name = parts.first().and_then(Value::as_str).unwrap_or_default().to_string();
        let data = match (name.as_str(), parts.get(1).and_then(Value::as_str)) {
            ("get_property", Some("time-pos")) => json!(12.5),
            ("get_property", Some("playlist-count")) => json!(2),
            ("get_property", Some("idle-active")) => json!(false),
            _ => Value::Null,
        };
        let mut out = vec![json!({ "request_id": message.get("request_id"), "error": "success", "data": data })];
        match name.as_str() {
            "loadfile" => {
                out.push(pos(0));
                out.push(json!({ "event": "property-change", "id": 2, "name": "pause", "data": false }));
                out.push(json!({ "event": "property-change", "id": 3, "name": "idle-active", "data": false }));
                out.push(json!({ "event": "property-change", "id": 1, "name": "time-pos", "data": 1.5 }));
            }
            "playlist-next" => out.push(pos(1)),
            "playlist-remove" => out.push(pos(0)),
            "stop" => {
                out.push(pos(-1));
                out.push(json!({ "event": "end-file", "reason": "error", "file_error": "pretend" }));
            }
            _ => {}
        }
        for m in out {
            let mut text = m.to_string();
            text.push('\n');
            if writer.write_all(text.as_bytes()).await.is_err() {
                return;
            }
        }
        let _ = writer.flush().await;
        if name == "quit" {
            return;
        }
    }
}

/// CI: a missing mpv is reported as missing (the page then falls back), and with the pretend mpv the whole
/// way works: start, commands, the messages the page listens for, quit. Whether it all passed, and what was seen.
pub async fn smoke_check(app: &AppHandle) -> (bool, Value) {
    use tauri::Listener;

    let heard = Arc::new(Mutex::new(Vec::<String>::new()));
    let ear = heard.clone();
    let listener = app.listen_any("sour-bus", move |event| {
        if let Ok(message) = serde_json::from_str::<Value>(event.payload()) {
            if let Some(channel) = message.get("channel").and_then(Value::as_str) {
                if channel.starts_with("renderer-player-") {
                    lock(&ear).push(channel.to_string());
                }
            }
        }
    });

    // 1. a picked mpv that is not there, and none on this machine
    let nowhere = std::env::temp_dir().join("sour-no-mpv-here").join(EXE);
    let missing = match start(app, Some(nowhere.display().to_string()), vec![], Map::new()).await {
        Err(StartError::Missing(_)) => "reported as missing".to_string(),
        Ok(path) => {
            quit(app).await;
            format!("found one anyway at {}", path.display())
        }
        Err(StartError::Failed(e)) => format!("failed: {e}"),
    };
    let missing_ok = missing == "reported as missing" || find(None).is_some();

    // 2. the pretend mpv
    let mut steps: Vec<String> = Vec::new();
    let fake_ok = match std::env::current_exe() {
        Err(e) => {
            steps.push(format!("no exe: {e}"));
            false
        }
        Ok(exe) => {
            let mut properties = Map::new();
            properties.insert("volume".into(), json!(50));
            let started = start(app, Some(exe.display().to_string()), vec![FAKE_FLAG.into()], properties).await;
            match started {
                Err(StartError::Missing(_)) => {
                    steps.push("start: missing".into());
                    false
                }
                Err(StartError::Failed(e)) => {
                    steps.push(format!("start: {e}"));
                    false
                }
                Ok(_) => {
                    let ask = |parts: Vec<Value>| mpv_command(app.clone(), parts);
                    let mut ok = true;
                    let mut check = |what: &str, good: bool| {
                        steps.push(format!("{what}: {}", if good { "ok" } else { "FAILED" }));
                        ok &= good;
                    };
                    check("running", mpv_running(app.clone()));
                    let time = ask(vec![json!("get_property"), json!("time-pos")]).await;
                    check("get_property", time == Ok(json!(12.5)));
                    let load = ask(vec![json!("loadfile"), json!("https://example.invalid/a.mp3"), json!("replace")]).await;
                    check("loadfile", load.is_ok());
                    let refused = ask(vec![json!("run"), json!("calc.exe")]).await;
                    check("refuses other commands", refused.is_err());
                    let local = ask(vec![json!("loadfile"), json!("C:/song.mp3")]).await;
                    check("refuses files", local.is_err());
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    check("time from mpv's messages", mpv_time(app.clone()) == Some(1.5));
                    let next = ask(vec![json!("playlist-next"), json!("weak")]).await;
                    check("playlist-next", next.is_ok());
                    let removed = ask(vec![json!("playlist-remove"), json!(0)]).await;
                    check("playlist-remove", removed.is_ok());
                    let stopped = ask(vec![json!("stop")]).await;
                    check("stop", stopped.is_ok());
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    let heard_now = lock(&heard).clone();
                    let has = |c: &str| heard_now.iter().any(|h| h == c);
                    check("auto-next message", has("renderer-player-auto-next"));
                    check("track-ended message", has("renderer-player-track-ended"));
                    check("error message", has("renderer-player-error"));
                    let at = Instant::now();
                    quit(app).await;
                    check("quit", !mpv_running(app.clone()));
                    // the pretend mpv leaves on "quit": no need to kill it after the 3 seconds
                    check("left by itself", at.elapsed() < Duration::from_secs(3));
                    ok
                }
            }
        }
    };
    app.unlisten(listener);
    let heard = lock(&heard).clone();
    (
        missing_ok && fake_ok,
        json!({ "missing": missing, "pretend": steps, "heard": heard }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn keeps_the_appimage_folders_from_mpv() {
        let appdir = "/tmp/.mount_SourPlX1y2Z3";
        let env = vars(&[
            ("LD_LIBRARY_PATH", "/tmp/.mount_SourPlX1y2Z3/usr/lib/:/tmp/.mount_SourPlX1y2Z3/usr/lib/x86_64-linux-gnu/:/opt/mine/lib"),
            ("PATH", "/tmp/.mount_SourPlX1y2Z3/usr/bin/:/usr/local/bin:/usr/bin"),
            ("GIO_MODULE_DIR", "/tmp/.mount_SourPlX1y2Z3/usr/lib/x86_64-linux-gnu/gio/modules"),
            ("APPDIR", "/tmp/.mount_SourPlX1y2Z3"),
            ("XDG_DATA_DIRS", "/tmp/.mount_SourPlX1y2Z3/usr/share/::/usr/local/share/:/usr/share/"),
            ("HOME", "/home/someone"),
            ("APPIMAGE", "/home/someone/Apps/Sour Player.AppImage"),
            // a folder whose name only starts the same is not inside
            ("OTHER", "/tmp/.mount_SourPlX1y2Z3-other/lib"),
            ("SOMETHING", "text that mentions /tmp/.mount_SourPlX1y2Z3 in passing"),
        ]);
        let changes = without_appdir(env.clone(), appdir);
        let expected = vec![
            ("APPDIR".to_string(), None),
            ("GIO_MODULE_DIR".to_string(), None),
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
}
