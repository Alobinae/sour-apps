//! Discord Rich Presence over Discord's local IPC (a named pipe on Windows, a socket elsewhere). The page
//! builds the activity (the shim turns @xhayper/discord-rpc's SetActivity into Discord's own JSON) and this
//! sends it. Every command Discord answers with one frame, which is read straight after.

use serde_json::{json, Value};
use std::{
    io::{self, Read, Write},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::State;

#[cfg(windows)]
type Stream = std::fs::File;
#[cfg(unix)]
type Stream = std::os::unix::net::UnixStream;

struct Conn {
    stream: Stream,
    client_id: String,
}

#[derive(Default, Clone)]
pub struct Discord(Arc<Mutex<Option<Conn>>>);

static NONCE: AtomicU64 = AtomicU64::new(1);

fn nonce() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("{now}-{}", NONCE.fetch_add(1, Ordering::SeqCst))
}

#[cfg(windows)]
fn open() -> Option<Stream> {
    (0..10).find_map(|i| {
        std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(format!(r"\\?\pipe\discord-ipc-{i}"))
            .ok()
    })
}

#[cfg(unix)]
fn open() -> Option<Stream> {
    let mut dirs: Vec<std::path::PathBuf> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
        .iter()
        .filter_map(std::env::var_os)
        .map(std::path::PathBuf::from)
        .collect();
    dirs.push("/tmp".into());
    // Discord from Flatpak or Snap keeps its socket a folder deeper
    let subs = ["", "app/com.discordapp.Discord", "snap.discord", ".flatpak/dev.vencord.Vesktop/xdg-run"];
    for dir in &dirs {
        for sub in subs {
            for i in 0..10 {
                let path = dir.join(sub).join(format!("discord-ipc-{i}"));
                if let Ok(stream) = std::os::unix::net::UnixStream::connect(&path) {
                    let timeout = Some(std::time::Duration::from_secs(5));
                    let _ = stream.set_read_timeout(timeout);
                    let _ = stream.set_write_timeout(timeout);
                    return Some(stream);
                }
            }
        }
    }
    None
}

fn write_frame(stream: &mut Stream, op: u32, payload: &Value) -> io::Result<()> {
    let data = serde_json::to_vec(payload)?;
    let mut frame = Vec::with_capacity(8 + data.len());
    frame.extend_from_slice(&op.to_le_bytes());
    frame.extend_from_slice(&(data.len() as u32).to_le_bytes());
    frame.extend_from_slice(&data);
    stream.write_all(&frame)?;
    stream.flush()
}

fn read_frame(stream: &mut Stream) -> io::Result<(u32, Value)> {
    let mut head = [0u8; 8];
    stream.read_exact(&mut head)?;
    let op = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    if len > 1 << 20 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too big"));
    }
    let mut body = vec![0u8; len];
    stream.read_exact(&mut body)?;
    Ok((op, serde_json::from_slice(&body).unwrap_or(Value::Null)))
}

fn connect(client_id: &str) -> Option<Conn> {
    let mut stream = open()?;
    write_frame(&mut stream, 0, &json!({ "v": 1, "client_id": client_id })).ok()?;
    let (op, answer) = read_frame(&mut stream).ok()?;
    if op != 1 || answer.get("evt").and_then(Value::as_str) != Some("READY") {
        log::warn!("Discord did not accept the connection: {answer}");
        return None;
    }
    Some(Conn {
        stream,
        client_id: client_id.to_string(),
    })
}

fn command(slot: &mut Option<Conn>, cmd: &str, args: Value) -> bool {
    let Some(conn) = slot.as_mut() else {
        return false;
    };
    let payload = json!({ "cmd": cmd, "args": args, "nonce": nonce() });
    let ok = write_frame(&mut conn.stream, 1, &payload).is_ok() && read_frame(&mut conn.stream).is_ok();
    if !ok {
        // Discord closed or went away: connect again next time
        *slot = None;
    }
    ok
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

fn lock(d: &Discord) -> std::sync::MutexGuard<'_, Option<Conn>> {
    d.0.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub async fn discord_initialize(state: State<'_, Discord>, client_id: String) -> Result<bool, String> {
    let d = state.inner().clone();
    blocking(move || {
        let mut slot = lock(&d);
        if slot.as_ref().map(|c| c.client_id == client_id).unwrap_or(false) {
            return true;
        }
        *slot = connect(&client_id);
        let ok = slot.is_some();
        ok
    })
    .await
}

#[tauri::command]
pub fn discord_is_connected(state: State<'_, Discord>) -> bool {
    match state.0.try_lock() {
        Ok(slot) => slot.is_some(),
        // busy talking to Discord, so connected
        Err(_) => true,
    }
}

#[tauri::command]
pub async fn discord_set_activity(state: State<'_, Discord>, activity: Value) -> Result<bool, String> {
    let d = state.inner().clone();
    blocking(move || {
        let args = json!({ "pid": std::process::id(), "activity": activity });
        let mut slot = lock(&d);
        let ok = command(&mut slot, "SET_ACTIVITY", args);
        ok
    })
    .await
}

#[tauri::command]
pub async fn discord_clear_activity(state: State<'_, Discord>) -> Result<bool, String> {
    let d = state.inner().clone();
    blocking(move || {
        let args = json!({ "pid": std::process::id(), "activity": Value::Null });
        let mut slot = lock(&d);
        let ok = command(&mut slot, "SET_ACTIVITY", args);
        ok
    })
    .await
}

#[tauri::command]
pub async fn discord_quit(state: State<'_, Discord>) -> Result<(), String> {
    let d = state.inner().clone();
    blocking(move || {
        let mut slot = lock(&d);
        if let Some(mut conn) = slot.take() {
            let _ = write_frame(&mut conn.stream, 2, &json!({}));
        }
    })
    .await
}
