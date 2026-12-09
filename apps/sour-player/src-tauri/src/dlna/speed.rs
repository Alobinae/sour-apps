//! Playback speed while casting: speakers cannot play faster or slower, so FFmpeg (when it is installed) makes
//! a sped-up copy of the song in the temp folder and a small file server on this computer hands it to the
//! speaker. The server only starts the first time a sped-up copy is needed (that is when Windows may ask once
//! whether Sour Player may use the network) and only serves the copies made here.

use std::collections::HashSet;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use serde::Deserialize;

const PREFIX: &str = "dlna-speed-";

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpeedArgs {
    pub preserve_pitch: bool,
    pub speed: f64,
    pub url: String,
}

#[derive(Default)]
struct Speed {
    child: Option<Child>,
    /// bumped for every new or stopped transcode, so an old one's watcher stands down
    job: u64,
    current: Option<PathBuf>,
    /// file names that are complete and may be served
    served: HashSet<String>,
    server: Option<(u16, Arc<AtomicBool>)>,
}

static SPEED: LazyLock<Mutex<Speed>> = LazyLock::new(|| Mutex::new(Speed::default()));

fn speed_state() -> MutexGuard<'static, Speed> {
    SPEED.lock().unwrap_or_else(|e| e.into_inner())
}

/// a speed the way the page writes numbers (1, 1.25, 0.5)
fn speed_text(speed: f64) -> String {
    format!("{speed}")
}

fn url_hash(url: &str) -> String {
    // FNV-1a: stable, and only has to tell this session's songs apart
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in url.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

pub fn file_name(args: &SpeedArgs) -> String {
    format!(
        "{PREFIX}{}-s{}-p{}.mp3",
        url_hash(&args.url),
        speed_text(args.speed),
        u8::from(args.preserve_pitch)
    )
}

/// the speed a sped-up copy's address plays at (None for normal songs)
pub fn speed_of(uri: &str) -> Option<f64> {
    let start = uri.find(PREFIX)? + PREFIX.len();
    let rest = &uri[start..];
    let rest = &rest[rest.find('-')? + 1..];
    let rest = rest.strip_prefix('s')?;
    let end = rest.find("-p")?;
    let tail = &rest[end + 2..];
    if !(tail.starts_with("0.mp3") || tail.starts_with("1.mp3")) {
        return None;
    }
    rest[..end].parse::<f64>().ok().filter(|s| *s > 0.0)
}

fn path_of(name: &str) -> PathBuf {
    std::env::temp_dir().join(name)
}

/// FFmpeg's audio filter for a speed (pitch kept with atempo, or changed with the sample rate)
pub fn audio_filter(speed: f64, preserve_pitch: bool) -> String {
    if (speed - 1.0).abs() < f64::EPSILON || !speed.is_finite() || speed <= 0.0 {
        return "anull".into();
    }
    if !preserve_pitch {
        let rate = (44100.0 * speed).round() as u64;
        return format!("aresample=44100,asetrate={rate},aresample=44100");
    }
    let mut parts = Vec::new();
    let mut remaining = speed;
    while remaining > 2.0 {
        parts.push("atempo=2.0".to_string());
        remaining /= 2.0;
    }
    while remaining < 0.5 {
        parts.push("atempo=0.5".to_string());
        remaining /= 0.5;
    }
    parts.push(format!("atempo={remaining:.6}"));
    parts.join(",")
}

/// how FFmpeg is started: no console window on Windows, and not with the AppImage's own libraries on Linux
/// (appimage.rs: a system FFmpeg would load them and fail, and casting at speed would act as if it were missing)
fn hidden(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // no console window flashing up
        command.creation_flags(0x0800_0000);
    }
    crate::appimage::without_appimage_env(command)
}

fn has_ffmpeg() -> bool {
    hidden(
        Command::new("ffmpeg")
            .arg("-version")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null()),
    )
    .status()
    .is_ok_and(|s| s.success())
}

/// Stops a transcode that is still running and deletes its unfinished file
pub fn stop_transcode() {
    let (child, current) = {
        let mut s = speed_state();
        s.job += 1;
        (s.child.take(), s.current.take())
    };
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
        if let Some(path) = current {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Removes every sped-up copy and stops the file server (leaving the speaker)
pub fn clean_up() {
    stop_transcode();
    let (served, server) = {
        let mut s = speed_state();
        (std::mem::take(&mut s.served), s.server.take())
    };
    for name in served {
        let _ = std::fs::remove_file(path_of(&name));
    }
    if let Some((_, stop)) = server {
        stop.store(true, Ordering::SeqCst);
    }
    remove_leftovers();
}

/// copies an earlier run left in the temp folder
pub fn remove_leftovers() {
    let keep: HashSet<String> = speed_state().served.clone();
    let Ok(dir) = std::fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    for entry in dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(PREFIX) && name.ends_with(".mp3") && !keep.contains(&name) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Starts making the sped-up copy (Ok when it is under way or already made; Err says why it cannot be made)
pub fn prepare(args: &SpeedArgs) -> Result<(), &'static str> {
    stop_transcode();
    if !args.speed.is_finite() || args.speed <= 0.0 || args.url.is_empty() {
        return Err("bad request");
    }
    if !has_ffmpeg() {
        return Err("ffmpeg");
    }
    ensure_server().map_err(|_| "server")?;
    let name = file_name(args);
    let path = path_of(&name);
    {
        let s = speed_state();
        if s.served.contains(&name) && path.exists() {
            return Ok(());
        }
    }
    let child = hidden(
        Command::new("ffmpeg")
            .args(["-nostdin", "-y", "-loglevel", "error", "-i"])
            .arg(&args.url)
            .args(["-vn", "-af"])
            .arg(audio_filter(args.speed, args.preserve_pitch))
            .args(["-map_metadata", "0", "-f", "mp3"])
            .arg(&path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null()),
    )
    .spawn()
    .map_err(|e| {
        log::warn!("[DLNA] FFmpeg did not start: {e}");
        "spawn"
    })?;
    log::info!("[DLNA] Making a copy at speed {}", args.speed);
    let job = {
        let mut s = speed_state();
        s.job += 1;
        s.child = Some(child);
        s.current = Some(path.clone());
        s.job
    };
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(200));
        let mut s = speed_state();
        if s.job != job {
            return;
        }
        let finished = match s.child.as_mut().map(|c| c.try_wait()) {
            Some(Ok(Some(status))) => Some(status.success()),
            Some(Ok(None)) => None,
            _ => Some(false),
        };
        if let Some(ok) = finished {
            s.child = None;
            s.current = None;
            if ok {
                s.served.insert(name.clone());
                log::info!("[DLNA] The sped-up copy is ready");
            } else {
                s.served.remove(&name);
                drop(s);
                log::warn!("[DLNA] FFmpeg could not make the sped-up copy");
                let _ = std::fs::remove_file(&path);
            }
            return;
        }
    });
    Ok(())
}

/// The address of a finished copy for the speaker, through the file server on `lan`
pub fn ready_url(args: &SpeedArgs, lan: Ipv4Addr) -> Option<String> {
    let name = file_name(args);
    let s = speed_state();
    let port = s.server.as_ref()?.0;
    (s.served.contains(&name) && path_of(&name).exists())
        .then(|| format!("http://{lan}:{port}/speed/{name}"))
}

fn ensure_server() -> std::io::Result<u16> {
    if let Some((port, _)) = speed_state().server.as_ref() {
        return Ok(*port);
    }
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let stop = Arc::new(AtomicBool::new(false));
    speed_state().server = Some((port, stop.clone()));
    log::info!("[DLNA] Serving sped-up copies on port {port}");
    std::thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    std::thread::spawn(move || {
                        if let Err(e) = serve(stream) {
                            log::debug!("[DLNA] Serving a copy stopped: {e}");
                        }
                    });
                }
                Err(_) => std::thread::sleep(Duration::from_millis(100)),
            }
        }
    });
    Ok(port)
}

/// "bytes=start-end" against a file size: (start, end) inclusive
pub fn byte_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if size == 0 {
        return None;
    }
    let (start, end) = if a.is_empty() {
        let tail: u64 = b.parse().ok()?;
        (size.saturating_sub(tail), size - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() { size - 1 } else { b.parse::<u64>().ok()?.min(size - 1) };
        (start, end)
    };
    (start <= end && start < size).then_some((start, end))
}

fn serve(stream: TcpStream) -> std::io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    let mut range = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            }
        }
    }
    let mut out = stream;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let name = target.strip_prefix("/speed/").unwrap_or("");
    let allowed = !name.is_empty()
        && !name.contains(['/', '\\'])
        && !name.contains("..")
        && speed_state().served.contains(name);
    if method != "GET" && method != "HEAD" {
        return out.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    if !allowed {
        return out.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    let path: &Path = &path_of(name);
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let (status, start, end) = match range.as_deref().and_then(|r| byte_range(r, size)) {
        Some((start, end)) => ("206 Partial Content", start, end),
        None if size == 0 => ("200 OK", 0, 0),
        None => ("200 OK", 0, size - 1),
    };
    let length = if size == 0 { 0 } else { end - start + 1 };
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: audio/mpeg\r\nAccept-Ranges: bytes\r\nContent-Length: {length}\r\nConnection: close\r\n"
    );
    if status.starts_with("206") {
        head.push_str(&format!("Content-Range: bytes {start}-{end}/{size}\r\n"));
    }
    head.push_str("\r\n");
    out.write_all(head.as_bytes())?;
    if method == "HEAD" || length == 0 {
        return Ok(());
    }
    file.seek(SeekFrom::Start(start))?;
    std::io::copy(&mut file.take(length), &mut out)?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_reads_back_speeds() {
        let args = SpeedArgs {
            preserve_pitch: true,
            speed: 1.25,
            url: "http://10.0.0.2/rest/stream?id=7".into(),
        };
        let name = file_name(&args);
        assert!(name.starts_with("dlna-speed-") && name.ends_with("-s1.25-p1.mp3"));
        assert_eq!(speed_of(&format!("http://10.0.0.3:5000/speed/{name}")), Some(1.25));
        let whole = SpeedArgs { speed: 2.0, preserve_pitch: false, ..args };
        assert!(file_name(&whole).ends_with("-s2-p0.mp3"));
        assert_eq!(speed_of("http://10.0.0.2/rest/stream?id=7"), None);
    }

    #[test]
    fn builds_ffmpeg_filters() {
        assert_eq!(audio_filter(1.0, true), "anull");
        assert_eq!(audio_filter(1.5, false), "aresample=44100,asetrate=66150,aresample=44100");
        assert_eq!(audio_filter(3.0, true), "atempo=2.0,atempo=1.500000");
        assert_eq!(audio_filter(0.25, true), "atempo=0.5,atempo=0.500000");
    }

    #[test]
    fn reads_byte_ranges() {
        assert_eq!(byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(byte_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(byte_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(byte_range("bytes=990-5000", 1000), Some((990, 999)));
        assert_eq!(byte_range("bytes=1000-", 1000), None);
        assert_eq!(byte_range("items=0-1", 1000), None);
    }
}
