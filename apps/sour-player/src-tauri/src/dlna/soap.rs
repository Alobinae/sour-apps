//! The UPnP actions the player sends (AVTransport, RenderingControl) and the Sonos ones (groups, speaker
//! settings), plus the DIDL-Lite description that goes with each song.

use super::http::{self, HttpUrl};
use super::xml;
use super::{Device, TrackMetadata};
use std::fmt;
use std::time::Duration;

pub const AVT: &str = "urn:schemas-upnp-org:service:AVTransport:1";
pub const RC: &str = "urn:schemas-upnp-org:service:RenderingControl:1";
const DP: &str = "urn:schemas-upnp-org:service:DeviceProperties:1";
const ZGT: &str = "urn:schemas-upnp-org:service:ZoneGroupTopology:1";

/// Renderers stall: a Yamaha HTR-6067 has taken 7 s to answer SetAVTransportURI and has left position queries
/// unanswered. Commands get a long limit, the twice-a-second polls a short one.
pub const COMMAND: Duration = Duration::from_secs(15);
pub const POLL: Duration = Duration::from_secs(4);
/// leaving a speaker never waits long on it (the page waits for the answer)
pub const LEAVING: Duration = Duration::from_secs(3);

#[derive(Debug, Clone)]
pub struct SoapError {
    /// the HTTP status, None when the device could not be reached at all
    pub status: Option<u16>,
    /// the UPnP error code in the answer (701 = transition not available, ...)
    pub code: Option<u32>,
    pub message: String,
}

impl SoapError {
    /// errors worth trying again a moment later (the device was busy changing tracks)
    pub fn retryable(&self) -> bool {
        self.status == Some(500) || self.code == Some(701)
    }

    pub fn unreachable(&self) -> bool {
        self.status.is_none()
    }
}

impl fmt::Display for SoapError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

pub type Soap<T> = Result<T, SoapError>;

pub fn envelope(service: &str, action: &str, args: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">\
<s:Body><u:{action} xmlns:u=\"{service}\">{args}</u:{action}></s:Body></s:Envelope>"
    )
}

pub fn call(url: &str, service: &str, action: &str, args: &str, timeout: Duration) -> Soap<String> {
    let body = envelope(service, action, args);
    let headers = [
        ("Content-Type", "text/xml; charset=\"utf-8\"".to_string()),
        ("SOAPAction", format!("\"{service}#{action}\"")),
        ("User-Agent", super::user_agent()),
    ];
    let response = http::request("POST", url, &headers, body.as_bytes(), timeout).map_err(|e| {
        SoapError {
            status: None,
            code: None,
            message: format!("{action}: {e}"),
        }
    })?;
    let text = response.text();
    if response.status == 200 {
        return Ok(text);
    }
    let code = xml::text(&text, "errorCode").and_then(|c| c.parse().ok());
    Err(SoapError {
        status: Some(response.status),
        code,
        message: match code {
            Some(code) => format!("{action}: the device answered {} (UPnP error {code})", response.status),
            None => format!("{action}: the device answered {}", response.status),
        },
    })
}

const INSTANCE: &str = "<InstanceID>0</InstanceID>";

/// seconds as H:MM:SS
pub fn hms(seconds: f64) -> String {
    let total = if seconds.is_finite() && seconds > 0.0 {
        seconds.floor() as u64
    } else {
        0
    };
    format!("{}:{:02}:{:02}", total / 3600, (total % 3600) / 60, total % 60)
}

/// H:MM:SS(.fff) as seconds (NOT_IMPLEMENTED and anything unreadable is 0)
pub fn parse_time(text: &str) -> f64 {
    let parts: Vec<&str> = text.trim().split(':').collect();
    if parts.len() != 3 {
        return 0.0;
    }
    let mut total = 0.0;
    for (part, scale) in parts.iter().zip([3600.0, 60.0, 1.0]) {
        match part.trim().parse::<f64>() {
            Ok(v) if v.is_finite() => total += v * scale,
            _ => return 0.0,
        }
    }
    total
}

/// The DIDL-Lite item for a song (escaped once here; escaped again when it goes inside a SOAP request)
pub fn didl(meta: &TrackMetadata, url: &str, mime: &str) -> String {
    let or = |value: &Option<String>, fallback: &str| {
        xml::escape(
            value
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .unwrap_or(fallback),
        )
    };
    let title = or(&meta.title, "Unknown Title");
    let artist = or(&meta.artist_name, "Unknown Artist");
    let album = or(&meta.album_name, "Unknown Album");
    let mut out = String::with_capacity(768);
    out.push_str("<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">");
    out.push_str("<item id=\"1\" parentID=\"0\" restricted=\"1\">");
    out.push_str(&format!("<dc:title>{title}</dc:title>"));
    out.push_str(&format!("<dc:creator>{artist}</dc:creator>"));
    out.push_str(&format!("<upnp:artist>{artist}</upnp:artist>"));
    out.push_str(&format!("<upnp:album>{album}</upnp:album>"));
    out.push_str("<upnp:class>object.item.audioItem.musicTrack</upnp:class>");
    if let Some(art) = meta.album_art_url.as_deref().filter(|a| !a.is_empty()) {
        out.push_str(&format!("<upnp:albumArtURI>{}</upnp:albumArtURI>", xml::escape(art)));
    }
    let duration = meta
        .duration
        .filter(|d| d.is_finite() && *d > 0.0)
        .map(|d| format!(" duration=\"{}.000\"", hms(d)))
        .unwrap_or_default();
    out.push_str(&format!(
        "<res protocolInfo=\"http-get:*:{}:*\"{duration}>{}</res>",
        xml::escape(mime),
        xml::escape(url)
    ));
    out.push_str("</item></DIDL-Lite>");
    out
}

fn mime_of(meta: &TrackMetadata) -> &str {
    meta.mime_type
        .as_deref()
        .filter(|m| !m.trim().is_empty())
        .unwrap_or("audio/mpeg")
}

pub fn play(d: &Device) -> Soap<()> {
    call(&d.control_url, AVT, "Play", &format!("{INSTANCE}<Speed>1</Speed>"), COMMAND).map(drop)
}

pub fn pause(d: &Device) -> Soap<()> {
    call(&d.control_url, AVT, "Pause", INSTANCE, COMMAND).map(drop)
}

pub fn stop(d: &Device, timeout: Duration) -> Soap<()> {
    call(&d.control_url, AVT, "Stop", INSTANCE, timeout).map(drop)
}

pub fn seek(d: &Device, seconds: f64) -> Soap<()> {
    let args = format!("{INSTANCE}<Unit>REL_TIME</Unit><Target>{}</Target>", hms(seconds));
    call(&d.control_url, AVT, "Seek", &args, COMMAND).map(drop)
}

pub fn set_uri(d: &Device, url: &str, meta: &TrackMetadata) -> Soap<()> {
    let didl = didl(meta, url, mime_of(meta));
    let args = format!(
        "{INSTANCE}<CurrentURI>{}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData>",
        xml::escape(url),
        xml::escape(&didl)
    );
    call(&d.control_url, AVT, "SetAVTransportURI", &args, COMMAND).map(drop)
}

pub fn set_next_uri(d: &Device, url: &str, meta: &TrackMetadata) -> Soap<()> {
    let didl = didl(meta, url, mime_of(meta));
    let args = format!(
        "{INSTANCE}<NextURI>{}</NextURI><NextURIMetaData>{}</NextURIMetaData>",
        xml::escape(url),
        xml::escape(&didl)
    );
    call(&d.control_url, AVT, "SetNextAVTransportURI", &args, COMMAND).map(drop)
}

pub fn clear_next_uri(d: &Device) -> Soap<()> {
    let args = format!("{INSTANCE}<NextURI></NextURI><NextURIMetaData></NextURIMetaData>");
    call(&d.control_url, AVT, "SetNextAVTransportURI", &args, COMMAND).map(drop)
}

pub struct PositionInfo {
    pub duration: f64,
    pub position: f64,
    pub track_uri: String,
}

pub fn position_info(d: &Device, timeout: Duration) -> Soap<PositionInfo> {
    let answer = call(&d.control_url, AVT, "GetPositionInfo", INSTANCE, timeout)?;
    Ok(PositionInfo {
        duration: xml::text(&answer, "TrackDuration").map_or(0.0, |t| parse_time(&t)),
        position: xml::text(&answer, "RelTime").map_or(0.0, |t| parse_time(&t)),
        track_uri: xml::text(&answer, "TrackURI").unwrap_or_default(),
    })
}

pub fn transport_state(d: &Device, timeout: Duration) -> Soap<String> {
    let answer = call(&d.control_url, AVT, "GetTransportInfo", INSTANCE, timeout)?;
    Ok(xml::text(&answer, "CurrentTransportState")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "STOPPED".to_string()))
}

/// (current URI, next URI)
pub fn media_info(d: &Device, timeout: Duration) -> Soap<(String, String)> {
    let answer = call(&d.control_url, AVT, "GetMediaInfo", INSTANCE, timeout)?;
    Ok((
        xml::text(&answer, "CurrentURI").unwrap_or_default(),
        xml::text(&answer, "NextURI").unwrap_or_default(),
    ))
}

const MASTER: &str = "<InstanceID>0</InstanceID><Channel>Master</Channel>";

pub fn volume(d: &Device, timeout: Duration) -> Soap<i64> {
    let answer = call(&d.rendering_control_url, RC, "GetVolume", MASTER, timeout)?;
    Ok(xml::text(&answer, "CurrentVolume")
        .and_then(|v| v.parse::<f64>().ok())
        .map_or(0, |v| v.round() as i64))
}

pub fn set_volume(d: &Device, value: i64) -> Soap<()> {
    let args = format!("{MASTER}<DesiredVolume>{}</DesiredVolume>", value.clamp(0, 100));
    call(&d.rendering_control_url, RC, "SetVolume", &args, COMMAND).map(drop)
}

pub fn set_mute(d: &Device, mute: bool) -> Soap<()> {
    let args = format!("{MASTER}<DesiredMute>{}</DesiredMute>", u8::from(mute));
    call(&d.rendering_control_url, RC, "SetMute", &args, COMMAND).map(drop)
}

// --- Sonos ---

/// a Sonos speaker's own id ("RINCON_...") from its UDN
pub fn rincon(d: &Device) -> String {
    let id = d.id.as_str();
    match id.get(..5) {
        Some(prefix) if prefix.eq_ignore_ascii_case("uuid:") => id[5..].to_string(),
        _ => id.to_string(),
    }
}

pub fn is_sonos(d: &Device) -> bool {
    d.id.to_ascii_uppercase().contains("RINCON")
}

/// "http://host:1400" of a Sonos speaker
fn sonos_origin(d: &Device) -> Option<String> {
    let url = HttpUrl::parse(&d.control_url).or_else(|| HttpUrl::parse(&d.location))?;
    let host = if url.host.contains(':') {
        format!("[{}]", url.host)
    } else {
        url.host
    };
    Some(format!("http://{host}:1400"))
}

fn sonos_url(d: &Device, path: &str) -> Soap<String> {
    sonos_origin(d)
        .map(|o| format!("{o}{path}"))
        .ok_or_else(|| SoapError {
            status: None,
            code: None,
            message: "no address for this speaker".into(),
        })
}

/// the raw GetZoneGroupState answer (None when the device is not a Sonos or did not answer in time)
pub fn zone_group_state(d: &Device, timeout: Duration) -> Option<String> {
    let url = sonos_url(d, "/ZoneGroupTopology/Control").ok()?;
    let answer = call(&url, ZGT, "GetZoneGroupState", "", timeout).ok()?;
    answer.contains("GetZoneGroupStateResponse").then_some(answer)
}

pub fn join_group(member: &Device, coordinator: &Device) -> Soap<()> {
    let args = format!(
        "{INSTANCE}<CurrentURI>x-rincon:{}</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>",
        xml::escape(&rincon(coordinator))
    );
    call(&member.control_url, AVT, "SetAVTransportURI", &args, COMMAND).map(drop)
}

pub fn leave_group(d: &Device) -> Soap<()> {
    call(&d.control_url, AVT, "BecomeCoordinatorOfStandaloneGroup", INSTANCE, COMMAND).map(drop)
}

fn int_of(answer: &str, tag: &str) -> i64 {
    xml::text(answer, tag)
        .and_then(|v| v.parse::<f64>().ok())
        .map_or(0, |v| v.round() as i64)
}

fn bool_of(answer: &str, tag: &str) -> bool {
    xml::text(answer, tag).is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

pub fn bass(d: &Device) -> Soap<i64> {
    let answer = call(&d.rendering_control_url, RC, "GetBass", INSTANCE, COMMAND)?;
    Ok(int_of(&answer, "CurrentBass"))
}

pub fn treble(d: &Device) -> Soap<i64> {
    let answer = call(&d.rendering_control_url, RC, "GetTreble", INSTANCE, COMMAND)?;
    Ok(int_of(&answer, "CurrentTreble"))
}

pub fn loudness(d: &Device) -> Soap<bool> {
    let answer = call(&d.rendering_control_url, RC, "GetLoudness", MASTER, COMMAND)?;
    Ok(bool_of(&answer, "CurrentLoudness"))
}

pub fn crossfade(d: &Device) -> Soap<bool> {
    let answer = call(&d.control_url, AVT, "GetCrossfadeMode", INSTANCE, COMMAND)?;
    Ok(bool_of(&answer, "CrossfadeMode"))
}

pub fn led(d: &Device) -> Soap<bool> {
    let answer = call(&sonos_url(d, "/DeviceProperties/Control")?, DP, "GetLEDState", "", COMMAND)?;
    Ok(xml::text(&answer, "CurrentLEDState").is_some_and(|v| v.eq_ignore_ascii_case("on")))
}

/// whether the speaker's own buttons work (the lock is off)
pub fn touch_controls(d: &Device) -> Soap<bool> {
    let url = sonos_url(d, "/DeviceProperties/Control")?;
    let answer = call(&url, DP, "GetButtonLockState", "", COMMAND)?;
    Ok(xml::text(&answer, "CurrentButtonLockState").is_none_or(|v| v.eq_ignore_ascii_case("off")))
}

pub fn set_bass(d: &Device, value: i64) -> Soap<()> {
    let args = format!("{INSTANCE}<DesiredBass>{}</DesiredBass>", value.clamp(-10, 10));
    call(&d.rendering_control_url, RC, "SetBass", &args, COMMAND).map(drop)
}

pub fn set_treble(d: &Device, value: i64) -> Soap<()> {
    let args = format!("{INSTANCE}<DesiredTreble>{}</DesiredTreble>", value.clamp(-10, 10));
    call(&d.rendering_control_url, RC, "SetTreble", &args, COMMAND).map(drop)
}

pub fn set_loudness(d: &Device, on: bool) -> Soap<()> {
    let args = format!("{MASTER}<DesiredLoudness>{}</DesiredLoudness>", u8::from(on));
    call(&d.rendering_control_url, RC, "SetLoudness", &args, COMMAND).map(drop)
}

pub fn set_crossfade(d: &Device, on: bool) -> Soap<()> {
    let args = format!("{INSTANCE}<CrossfadeMode>{}</CrossfadeMode>", u8::from(on));
    call(&d.control_url, AVT, "SetCrossfadeMode", &args, COMMAND).map(drop)
}

pub fn set_led(d: &Device, on: bool) -> Soap<()> {
    let args = format!("<DesiredLEDState>{}</DesiredLEDState>", if on { "On" } else { "Off" });
    call(&sonos_url(d, "/DeviceProperties/Control")?, DP, "SetLEDState", &args, COMMAND).map(drop)
}

pub fn set_touch_controls(d: &Device, enabled: bool) -> Soap<()> {
    let args = format!(
        "<DesiredButtonLockState>{}</DesiredButtonLockState>",
        if enabled { "Off" } else { "On" }
    );
    let url = sonos_url(d, "/DeviceProperties/Control")?;
    call(&url, DP, "SetButtonLockState", &args, COMMAND).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_didl_lite() {
        let meta = TrackMetadata {
            album_art_url: Some("http://10.0.0.2:4533/rest/getCoverArt?id=1&size=600".into()),
            album_name: Some("Rock & Roll <Live>".into()),
            artist_name: None,
            duration: Some(225.6),
            title: Some("Song \"One\"".into()),
            ..TrackMetadata::default()
        };
        let didl = didl(&meta, "http://10.0.0.2:4533/rest/stream?id=1&format=raw", "audio/flac");
        assert!(didl.starts_with("<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\""));
        assert!(didl.contains("<dc:title>Song &quot;One&quot;</dc:title>"));
        assert!(didl.contains("<dc:creator>Unknown Artist</dc:creator>"));
        assert!(didl.contains("<upnp:album>Rock &amp; Roll &lt;Live&gt;</upnp:album>"));
        assert!(didl.contains("<upnp:albumArtURI>http://10.0.0.2:4533/rest/getCoverArt?id=1&amp;size=600</upnp:albumArtURI>"));
        assert!(didl.contains(
            "<res protocolInfo=\"http-get:*:audio/flac:*\" duration=\"0:03:45.000\">http://10.0.0.2:4533/rest/stream?id=1&amp;format=raw</res>"
        ));
        assert!(didl.ends_with("</item></DIDL-Lite>"));
        // the whole item stays well formed after the second escaping
        let wrapped = xml::escape(&didl);
        assert!(!wrapped.contains('<'));
        assert_eq!(xml::unescape(&wrapped), didl);
    }

    #[test]
    fn reads_and_writes_times() {
        assert_eq!(hms(3725.9), "1:02:05");
        assert_eq!(hms(-3.0), "0:00:00");
        assert_eq!(parse_time("0:03:25.500"), 205.5);
        assert_eq!(parse_time("NOT_IMPLEMENTED"), 0.0);
        assert_eq!(parse_time("1:00"), 0.0);
    }

    #[test]
    fn builds_soap_envelopes() {
        let e = envelope(AVT, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
        assert!(e.contains("<u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>"));
        let d = Device {
            id: "uuid:RINCON_000E58A0123401400".into(),
            control_url: "http://10.0.0.5:1400/MediaRenderer/AVTransport/Control".into(),
            ..Device::default()
        };
        assert_eq!(rincon(&d), "RINCON_000E58A0123401400");
        assert!(is_sonos(&d));
        assert_eq!(
            sonos_url(&d, "/ZoneGroupTopology/Control").unwrap(),
            "http://10.0.0.5:1400/ZoneGroupTopology/Control"
        );
    }
}
