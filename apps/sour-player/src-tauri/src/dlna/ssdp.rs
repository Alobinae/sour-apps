//! Finding speakers: an SSDP search (M-SEARCH for MediaRenderers) sent out of every network adapter, then
//! each answering device's description, read for its name and its AVTransport / RenderingControl addresses.

use super::http;
use super::xml;
use super::Device;
use std::collections::HashSet;
use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const MEDIA_RENDERER: &str = "urn:schemas-upnp-org:device:MediaRenderer:1";
const AV_TRANSPORT: &str = "urn:schemas-upnp-org:service:AVTransport:1";
const RENDERING_CONTROL: &str = "urn:schemas-upnp-org:service:RenderingControl:1";
const SSDP_ADDR: Ipv4Addr = Ipv4Addr::new(239, 255, 255, 250);
const SSDP_PORT: u16 = 1900;
/// when the search goes out (devices answer within MX = 3 seconds of each)
const SENDS: [Duration; 3] = [
    Duration::from_millis(0),
    Duration::from_millis(500),
    Duration::from_millis(1500),
];
const DESCRIPTION_TIMEOUT: Duration = Duration::from_secs(3);

pub fn search_message() -> String {
    format!(
        "M-SEARCH * HTTP/1.1\r\nHOST: {SSDP_ADDR}:{SSDP_PORT}\r\nMAN: \"ssdp:discover\"\r\nMX: 3\r\nST: {MEDIA_RENDERER}\r\n\r\n"
    )
}

/// the LOCATION header of an SSDP answer
pub fn location_of(reply: &str) -> Option<String> {
    reply.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        if !key.trim().eq_ignore_ascii_case("location") {
            return None;
        }
        let value = value.trim();
        (!value.is_empty()).then(|| value.to_string())
    })
}

/// this computer's IPv4 addresses on its network adapters (not loopback, not adapters that are down)
pub fn local_ipv4s() -> Vec<Ipv4Addr> {
    let mut out = Vec::new();
    match if_addrs::get_if_addrs() {
        Ok(list) => {
            for iface in list {
                if iface.is_loopback()
                    || matches!(
                        iface.oper_status,
                        if_addrs::IfOperStatus::Down
                            | if_addrs::IfOperStatus::NotPresent
                            | if_addrs::IfOperStatus::LowerLayerDown
                    )
                {
                    continue;
                }
                if let if_addrs::IfAddr::V4(v4) = &iface.addr {
                    if !out.contains(&v4.ip) {
                        out.push(v4.ip);
                    }
                }
            }
        }
        Err(e) => log::warn!("[DLNA] Could not list the network adapters: {e}"),
    }
    out
}

fn open_socket(local: Ipv4Addr) -> std::io::Result<UdpSocket> {
    use socket2::{Domain, Protocol, Socket, Type};
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    let _ = socket.set_reuse_address(true);
    socket.bind(&SocketAddr::from((local, 0)).into())?;
    if !local.is_unspecified() {
        if let Err(e) = socket.set_multicast_if_v4(&local) {
            log::warn!("[DLNA] Could not send the search out of {local}: {e}");
        }
    }
    let _ = socket.set_multicast_ttl_v4(4);
    Ok(socket.into())
}

/// One adapter: send the search three times and collect the LOCATIONs that answer until `wait` is over
fn search_on(local: Ipv4Addr, wait: Duration, found: &Mutex<Vec<String>>) {
    let socket = match open_socket(local) {
        Ok(s) => s,
        Err(e) => {
            log::warn!("[DLNA] No search on {local}: {e}");
            return;
        }
    };
    let message = search_message();
    let started = Instant::now();
    let mut next_send = 0;
    let mut buf = [0u8; 4096];
    loop {
        let elapsed = started.elapsed();
        if next_send < SENDS.len() && elapsed >= SENDS[next_send] {
            if let Err(e) = socket.send_to(message.as_bytes(), (SSDP_ADDR, SSDP_PORT)) {
                log::debug!("[DLNA] Search on {local} not sent: {e}");
            }
            next_send += 1;
            continue;
        }
        if elapsed >= wait {
            break;
        }
        let until = if next_send < SENDS.len() {
            SENDS[next_send].min(wait)
        } else {
            wait
        };
        let pause = until
            .saturating_sub(elapsed)
            .max(Duration::from_millis(10));
        let _ = socket.set_read_timeout(Some(pause));
        match socket.recv_from(&mut buf) {
            Ok((n, _)) => {
                if let Some(location) = location_of(&String::from_utf8_lossy(&buf[..n])) {
                    let mut list = found.lock().unwrap_or_else(|e| e.into_inner());
                    if !list.contains(&location) {
                        list.push(location);
                    }
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            // Windows reports an earlier send's "port unreachable" here; wait a moment and listen on
            Err(_) => std::thread::sleep(Duration::from_millis(5)),
        }
    }
}

/// The addresses of the device descriptions of every MediaRenderer that answered within `wait`
pub fn search(wait: Duration) -> Vec<String> {
    let mut adapters = local_ipv4s();
    if adapters.is_empty() {
        adapters.push(Ipv4Addr::UNSPECIFIED);
    }
    let found = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for local in adapters {
            let found = &found;
            scope.spawn(move || search_on(local, wait, found));
        }
    });
    found.into_inner().unwrap_or_else(|e| e.into_inner())
}

fn absolute(base: &str, url: &str) -> String {
    let url = url.trim();
    if url.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("http://")) {
        return url.to_string();
    }
    if url.starts_with('/') {
        format!("{base}{url}")
    } else {
        format!("{base}/{url}")
    }
}

/// A MediaRenderer's description: None when it has no AVTransport
pub fn parse_device(description: &str, location: &str) -> Option<Device> {
    let base = xml::text(description, "URLBase")
        .and_then(|b| http::HttpUrl::parse(&b))
        .or_else(|| http::HttpUrl::parse(location))?
        .origin();
    let udn = xml::text(description, "UDN").filter(|u| !u.is_empty());
    // Sonos speakers carry the room in roomName and "RINCON_..." in friendlyName
    let room = xml::text(description, "roomName").filter(|s| !s.is_empty());
    let model = xml::text(description, "modelName").filter(|s| !s.is_empty());
    let friendly = xml::text(description, "friendlyName").filter(|s| !s.is_empty());
    let name = match (room, model, friendly) {
        (Some(room), Some(model), _) => format!("{room} ({model})"),
        (Some(room), None, _) => room,
        (None, _, Some(friendly)) if !friendly.starts_with("RINCON_") => friendly,
        (None, Some(model), _) => model,
        _ => "Unknown speaker".to_string(),
    };
    let mut control_url = String::new();
    let mut rendering_control_url = String::new();
    for service in xml::elements(description, "service") {
        let (Some(kind), Some(url)) = (
            xml::text(service.inner, "serviceType"),
            xml::text(service.inner, "controlURL"),
        ) else {
            continue;
        };
        let full = absolute(&base, &url);
        if kind == AV_TRANSPORT && control_url.is_empty() {
            control_url = full;
        } else if kind == RENDERING_CONTROL && rendering_control_url.is_empty() {
            rendering_control_url = full;
        }
    }
    if control_url.is_empty() {
        return None;
    }
    Some(Device {
        rendering_control_url: if rendering_control_url.is_empty() {
            control_url.clone()
        } else {
            rendering_control_url
        },
        control_url,
        id: udn.unwrap_or_else(|| location.to_string()),
        location: location.to_string(),
        name,
        ..Device::default()
    })
}

pub fn fetch_description(location: &str, timeout: Duration) -> Result<String, String> {
    let r = http::request("GET", location, &[("User-Agent", super::user_agent())], b"", timeout)?;
    if r.status != 200 {
        return Err(format!("the device answered {}", r.status));
    }
    Ok(r.text())
}

/// Every speaker that answers: the search, then all descriptions at once (each with its own time limit)
pub fn discover(wait: Duration) -> Vec<Device> {
    let locations = search(wait);
    let devices = Mutex::new(Vec::<(usize, Device)>::new());
    std::thread::scope(|scope| {
        for (i, location) in locations.iter().enumerate() {
            let devices = &devices;
            scope.spawn(move || match fetch_description(location, DESCRIPTION_TIMEOUT) {
                Ok(text) => {
                    if let Some(device) = parse_device(&text, location) {
                        devices
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .push((i, device));
                    }
                }
                Err(e) => log::info!("[DLNA] No description from {location}: {e}"),
            });
        }
    });
    let mut list = devices.into_inner().unwrap_or_else(|e| e.into_inner());
    list.sort_by_key(|(i, _)| *i);
    // one device can answer on several adapters
    let mut seen = HashSet::new();
    list.into_iter()
        .map(|(_, d)| d)
        .filter(|d| seen.insert(d.id.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_location_of_an_answer() {
        let reply = "HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nEXT:\r\nLocation: http://192.168.1.31:49152/description.xml \r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: uuid:abc::urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n";
        assert_eq!(
            location_of(reply).as_deref(),
            Some("http://192.168.1.31:49152/description.xml")
        );
        assert_eq!(location_of("HTTP/1.1 200 OK\r\nST: x\r\n\r\n"), None);
        assert!(search_message().contains("ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n"));
        assert!(search_message().ends_with("\r\n\r\n"));
    }

    #[test]
    fn reads_a_device_description() {
        let xml = r#"<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
    <friendlyName>Living Room &amp; Kitchen</friendlyName>
    <modelName>Streamer</modelName>
    <UDN>uuid:1234-abcd</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
        <controlURL>RenderingControl/ctrl</controlURL>
      </service>
      <service>
        <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
        <controlURL>/AVTransport/ctrl</controlURL>
      </service>
    </serviceList>
  </device>
</root>"#;
        let d = parse_device(xml, "http://192.168.1.31:49152/description.xml").unwrap();
        assert_eq!(d.name, "Living Room & Kitchen");
        assert_eq!(d.id, "uuid:1234-abcd");
        assert_eq!(d.control_url, "http://192.168.1.31:49152/AVTransport/ctrl");
        assert_eq!(
            d.rendering_control_url,
            "http://192.168.1.31:49152/RenderingControl/ctrl"
        );

        let sonos = r#"<root><device><roomName>Kitchen</roomName><modelName>Sonos One</modelName>
            <friendlyName>RINCON_ABC</friendlyName><UDN>uuid:RINCON_ABC01400</UDN><serviceList><service>
            <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
            <controlURL>http://10.0.0.5:1400/MediaRenderer/AVTransport/Control</controlURL></service>
            </serviceList></device></root>"#;
        let d = parse_device(sonos, "http://10.0.0.5:1400/xml/device_description.xml").unwrap();
        assert_eq!(d.name, "Kitchen (Sonos One)");
        assert_eq!(d.rendering_control_url, d.control_url);

        let no_transport = "<root><device><friendlyName>TV</friendlyName></device></root>";
        assert!(parse_device(no_transport, "http://10.0.0.9/d.xml").is_none());
    }
}
