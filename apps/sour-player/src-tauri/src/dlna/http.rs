//! A small blocking HTTP/1.1 client for speakers on the local network. UPnP devices speak plain http, some of
//! them are picky about header spelling (they want "SOAPAction" written just so) and some stall for seconds,
//! so every request here has one hard deadline that covers connecting, sending and reading the answer.

use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

/// the most of an answer kept (device descriptions and SOAP answers are a few kB)
const MAX_BODY: usize = 8 * 1024 * 1024;
const MAX_HEAD: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpUrl {
    /// without the brackets of an IPv6 address
    pub host: String,
    pub port: u16,
    /// starts with "/" and keeps the query
    pub path: String,
}

impl HttpUrl {
    /// An http:// address (https and anything else is None: UPnP devices only speak http)
    pub fn parse(url: &str) -> Option<HttpUrl> {
        let url = url.trim();
        let scheme = url.get(..7)?;
        if !scheme.eq_ignore_ascii_case("http://") {
            return None;
        }
        let rest = &url[7..];
        let (authority, path) = match rest.find(['/', '?', '#']) {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, "/"),
        };
        let authority = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
        let (host, port) = if let Some(inside) = authority.strip_prefix('[') {
            let (host, after) = inside.split_once(']')?;
            let port = match after.strip_prefix(':') {
                Some(p) => p.parse().ok()?,
                None if after.is_empty() => 80,
                None => return None,
            };
            (host.to_string(), port)
        } else {
            match authority.rsplit_once(':') {
                Some((host, p)) => (host.to_string(), p.parse().ok()?),
                None => (authority.to_string(), 80),
            }
        };
        if host.is_empty() {
            return None;
        }
        let mut path = path.split('#').next().unwrap_or("").to_string();
        if !path.starts_with('/') {
            path.insert(0, '/');
        }
        Some(HttpUrl { host, port, path })
    }

    fn bracketed_host(&self) -> String {
        if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        }
    }

    /// the Host header (no port for 80, the way browsers and Node send it)
    pub fn host_header(&self) -> String {
        if self.port == 80 {
            self.bracketed_host()
        } else {
            format!("{}:{}", self.bracketed_host(), self.port)
        }
    }

    /// "http://host:port" without a path
    pub fn origin(&self) -> String {
        format!("http://{}:{}", self.bracketed_host(), self.port)
    }
}

pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

fn left(deadline: Instant) -> Result<Duration, String> {
    let now = Instant::now();
    if now >= deadline {
        return Err("no answer in time".into());
    }
    Ok((deadline - now).max(Duration::from_millis(1)))
}

fn read_some(stream: &mut TcpStream, buf: &mut [u8], deadline: Instant) -> Result<usize, String> {
    loop {
        stream
            .set_read_timeout(Some(left(deadline)?))
            .map_err(|e| e.to_string())?;
        match stream.read(buf) {
            Ok(n) => return Ok(n),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                return Err("no answer in time".into())
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// A chunked body: what could be decoded, and whether the last (empty) chunk was reached
pub fn decode_chunked(data: &[u8]) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut pos = 0;
    loop {
        let Some(line_len) = find(&data[pos..], b"\r\n") else {
            return (out, false);
        };
        let line = String::from_utf8_lossy(&data[pos..pos + line_len]);
        let size_text = line.split(';').next().unwrap_or("").trim();
        let Ok(size) = usize::from_str_radix(size_text, 16) else {
            return (out, false);
        };
        pos += line_len + 2;
        if size == 0 {
            return (out, true);
        }
        // (a size no answer could have must not wrap around)
        let Some(end) = pos.checked_add(size).filter(|&end| end <= data.len()) else {
            out.extend_from_slice(&data[pos..]);
            return (out, false);
        };
        out.extend_from_slice(&data[pos..end]);
        pos = end;
        // the CRLF after the chunk
        if data.len() < pos + 2 {
            return (out, false);
        }
        pos += 2;
    }
}

fn connect(url: &HttpUrl, deadline: Instant) -> Result<TcpStream, String> {
    let addrs: Vec<SocketAddr> = (url.host.as_str(), url.port)
        .to_socket_addrs()
        .map_err(|e| e.to_string())?
        .collect();
    let mut last = format!("{} has no address", url.host);
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, left(deadline)?) {
            Ok(stream) => return Ok(stream),
            Err(e) => last = e.to_string(),
        }
    }
    Err(last)
}

/// One request. `headers` are sent exactly as written (plus Host, Content-Length and Connection: close).
pub fn request(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: &[u8],
    timeout: Duration,
) -> Result<Response, String> {
    let deadline = Instant::now() + timeout;
    let parsed = HttpUrl::parse(url).ok_or_else(|| format!("not an http address: {url}"))?;
    let mut stream = connect(&parsed, deadline)?;
    let _ = stream.set_nodelay(true);

    let mut head = format!(
        "{method} {} HTTP/1.1\r\nHost: {}\r\n",
        parsed.path,
        parsed.host_header()
    );
    for (name, value) in headers {
        head.push_str(name);
        head.push_str(": ");
        head.push_str(value);
        head.push_str("\r\n");
    }
    if !body.is_empty() || method == "POST" {
        head.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    head.push_str("Connection: close\r\n\r\n");
    stream
        .set_write_timeout(Some(left(deadline)?))
        .map_err(|e| e.to_string())?;
    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(body))
        .and_then(|_| stream.flush())
        .map_err(|e| e.to_string())?;

    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    let mut chunk = [0u8; 16 * 1024];
    let head_end = loop {
        if let Some(i) = find(&buf, b"\r\n\r\n") {
            break i + 4;
        }
        if buf.len() > MAX_HEAD {
            return Err("the answer's headers are too long".into());
        }
        let n = read_some(&mut stream, &mut chunk, deadline)?;
        if n == 0 {
            return Err("the device closed the connection".into());
        }
        buf.extend_from_slice(&chunk[..n]);
    };

    let head_text = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let mut lines = head_text.split("\r\n");
    let status_line = lines.next().unwrap_or("");
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| format!("not an http answer: {status_line}"))?;
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect();
    let mut response = Response {
        status,
        headers,
        body: buf[head_end..].to_vec(),
    };

    if method == "HEAD" || status == 204 || status == 304 || (100..200).contains(&status) {
        response.body.clear();
        return Ok(response);
    }

    let chunked = response
        .header("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let length: Option<usize> = response
        .header("content-length")
        .and_then(|v| v.trim().parse().ok());

    let mut raw = std::mem::take(&mut response.body);
    loop {
        if chunked {
            let (_, done) = decode_chunked(&raw);
            if done {
                break;
            }
        } else if let Some(len) = length {
            if raw.len() >= len {
                raw.truncate(len);
                break;
            }
        }
        if raw.len() > MAX_BODY {
            return Err("the answer is too long".into());
        }
        let n = match read_some(&mut stream, &mut chunk, deadline) {
            Ok(n) => n,
            // what came before a stall still counts when the length was never promised
            Err(e) if !chunked && length.is_none() && !raw.is_empty() => {
                log::debug!("[DLNA] answer cut short: {e}");
                0
            }
            Err(e) => return Err(e),
        };
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&chunk[..n]);
    }
    response.body = if chunked { decode_chunked(&raw).0 } else { raw };
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_device_addresses() {
        let u = HttpUrl::parse("http://192.168.1.20:1400/xml/device_description.xml").unwrap();
        assert_eq!(u.host, "192.168.1.20");
        assert_eq!(u.port, 1400);
        assert_eq!(u.path, "/xml/device_description.xml");
        assert_eq!(u.host_header(), "192.168.1.20:1400");
        assert_eq!(u.origin(), "http://192.168.1.20:1400");

        let u = HttpUrl::parse("HTTP://example.local?x=1#frag").unwrap();
        assert_eq!((u.host.as_str(), u.port, u.path.as_str()), ("example.local", 80, "/?x=1"));
        assert_eq!(u.host_header(), "example.local");

        let u = HttpUrl::parse("http://[fe80::1]:8080/a").unwrap();
        assert_eq!((u.host.as_str(), u.port), ("fe80::1", 8080));
        assert_eq!(u.host_header(), "[fe80::1]:8080");

        assert!(HttpUrl::parse("https://192.168.1.2/").is_none());
        assert!(HttpUrl::parse("http://:80/").is_none());
        assert!(HttpUrl::parse("http://host:notaport/").is_none());
    }

    #[test]
    fn decodes_chunked_answers() {
        let body = b"5\r\nhello\r\n7;ext=1\r\n, world\r\n0\r\n\r\n";
        assert_eq!(decode_chunked(body), (b"hello, world".to_vec(), true));
        let (part, done) = decode_chunked(b"5\r\nhel");
        assert_eq!((part.as_slice(), done), (&b"hel"[..], false));
    }

    #[test]
    fn talks_to_a_local_server() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut got = Vec::new();
            let mut b = [0u8; 4096];
            while find(&got, b"</s:Envelope>").is_none() {
                let n = s.read(&mut b).unwrap();
                if n == 0 {
                    break;
                }
                got.extend_from_slice(&b[..n]);
            }
            let text = String::from_utf8_lossy(&got).into_owned();
            s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n<ok>\r\n5\r\n</ok>\r\n0\r\n\r\n")
                .unwrap();
            text
        });
        let r = request(
            "POST",
            &format!("http://127.0.0.1:{port}/ctl"),
            &[("SOAPAction", "\"urn:x#Play\"".to_string())],
            b"<s:Envelope></s:Envelope>",
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(r.status, 200);
        assert_eq!(r.text(), "<ok></ok>");
        let sent = server.join().unwrap();
        assert!(sent.starts_with("POST /ctl HTTP/1.1\r\n"));
        assert!(sent.contains("\r\nSOAPAction: \"urn:x#Play\"\r\n"));
        assert!(sent.contains("\r\nContent-Length: 25\r\n"));
    }

    #[test]
    fn gives_up_on_a_silent_device() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let held = std::thread::spawn(move || {
            let conn = listener.accept();
            std::thread::sleep(Duration::from_millis(1500));
            drop(conn);
        });
        let started = Instant::now();
        let r = request(
            "GET",
            &format!("http://127.0.0.1:{port}/"),
            &[],
            b"",
            Duration::from_millis(400),
        );
        assert!(r.is_err());
        assert!(started.elapsed() < Duration::from_millis(1400));
        held.join().unwrap();
    }
}
