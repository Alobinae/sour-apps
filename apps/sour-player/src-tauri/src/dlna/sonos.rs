//! Sonos groups: the ZoneGroupState a Sonos speaker reports, turned into the page's speaker list (a group of
//! speakers becomes one "Group (n)" entry, a stereo pair one "(Stereo Pair)" entry) and into the members of
//! the group being played to.

use super::http::HttpUrl;
use super::xml;
use super::Device;
use std::collections::{HashMap, HashSet};

pub struct Member {
    pub uuid: String,
    pub location: String,
    pub zone_name: String,
}

pub struct ZoneGroup {
    /// "RINCON_..." of the group's coordinator
    pub coordinator: String,
    pub members: Vec<Member>,
    /// the group's XML, for the stereo pair test
    pub raw: String,
}

/// The decoded ZoneGroupState (the inside of the <ZoneGroupState> answer, unescaped)
pub fn decode_state(answer: &str) -> Option<String> {
    xml::first(answer, "ZoneGroupState").map(xml::unescape)
}

pub fn parse_groups(state: &str) -> Vec<ZoneGroup> {
    xml::elements(state, "ZoneGroup")
        .into_iter()
        .map(|group| {
            let members = xml::elements(group.inner, "ZoneGroupMember")
                .into_iter()
                .map(|m| Member {
                    uuid: xml::attr(m.attrs, "UUID").unwrap_or_default(),
                    location: xml::attr(m.attrs, "Location").unwrap_or_default(),
                    zone_name: xml::attr(m.attrs, "ZoneName").unwrap_or_default(),
                })
                .collect();
            ZoneGroup {
                coordinator: xml::attr(group.attrs, "Coordinator").unwrap_or_default(),
                members,
                raw: group.inner.to_string(),
            }
        })
        .collect()
}

/// A member of a group that discovery did not list: its addresses follow from its description's host
pub fn member_device(uuid: &str, location: &str, name: &str) -> Option<Device> {
    let url = HttpUrl::parse(location)?;
    let host = if url.host.contains(':') {
        format!("[{}]", url.host)
    } else {
        url.host
    };
    let base = format!("http://{host}:1400");
    Some(Device {
        control_url: format!("{base}/MediaRenderer/AVTransport/Control"),
        id: format!("uuid:{uuid}"),
        location: location.to_string(),
        name: if name.is_empty() { uuid.to_string() } else { name.to_string() },
        rendering_control_url: format!("{base}/MediaRenderer/RenderingControl/Control"),
        ..Device::default()
    })
}

fn is_stereo_pair(group: &ZoneGroup) -> bool {
    group.raw.contains("ChannelMapSet=") && !group.raw.contains("HTSatChanMapSet=")
}

/// The discovered speakers with every Sonos group of two or more folded into one entry
pub fn consolidate(devices: &[Device], state: &str) -> Vec<Device> {
    let groups = parse_groups(state);
    if groups.is_empty() {
        return devices.to_vec();
    }
    let by_id: HashMap<&str, &Device> = devices.iter().map(|d| (d.id.as_str(), d)).collect();
    let mut grouped: HashSet<String> = HashSet::new();
    let mut entries: Vec<Device> = Vec::new();
    for group in &groups {
        if group.coordinator.is_empty() {
            continue;
        }
        let coordinator_id = format!("uuid:{}", group.coordinator);
        let members: Vec<Device> = group
            .members
            .iter()
            .filter(|m| !m.uuid.is_empty() && !m.location.is_empty())
            .filter_map(|m| {
                let id = format!("uuid:{}", m.uuid);
                match by_id.get(id.as_str()) {
                    Some(found) => Some((*found).clone()),
                    None => member_device(&m.uuid, &m.location, &m.zone_name),
                }
            })
            .collect();
        if members.len() < 2 {
            continue;
        }
        for m in &members {
            grouped.insert(m.id.clone());
        }
        let Some(coordinator) = by_id
            .get(coordinator_id.as_str())
            .map(|d| (*d).clone())
            .or_else(|| members.iter().find(|m| m.id == coordinator_id).cloned())
        else {
            continue;
        };
        if is_stereo_pair(group) {
            let pair_name = group
                .members
                .first()
                .map(|m| m.zone_name.clone())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| coordinator.name.clone());
            entries.push(Device {
                is_pair: Some(true),
                name: format!("{pair_name} (Stereo Pair)"),
                ..coordinator
            });
            continue;
        }
        let mut sorted = vec![coordinator.clone()];
        sorted.extend(members.into_iter().filter(|m| m.id != coordinator_id));
        entries.push(Device {
            group_coordinator_id: Some(coordinator_id.clone()),
            name: format!("Group ({})", sorted.len()),
            group_members: Some(sorted),
            ..coordinator
        });
    }
    let mut out: Vec<Device> = devices
        .iter()
        .filter(|d| !grouped.contains(&d.id))
        .cloned()
        .collect();
    out.extend(entries);
    out
}

/// how many entries are groups or pairs (the better of several answers has more)
pub fn grouped_count(devices: &[Device]) -> usize {
    devices
        .iter()
        .filter(|d| d.group_members.is_some() || d.is_pair == Some(true))
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATE: &str = r#"<ZoneGroupState><ZoneGroups>
<ZoneGroup Coordinator="RINCON_A" ID="RINCON_A:1"><ZoneGroupMember UUID="RINCON_A" Location="http://10.0.0.5:1400/xml/device_description.xml" ZoneName="Kitchen"/><ZoneGroupMember UUID="RINCON_B" Location="http://10.0.0.6:1400/xml/device_description.xml" ZoneName="Hall"/></ZoneGroup>
<ZoneGroup Coordinator="RINCON_C" ID="RINCON_C:2"><ZoneGroupMember UUID="RINCON_C" Location="http://10.0.0.7:1400/xml/device_description.xml" ZoneName="Den" ChannelMapSet="RINCON_C:LF,LF;RINCON_D:RF,RF"/><ZoneGroupMember UUID="RINCON_D" Location="http://10.0.0.8:1400/xml/device_description.xml" ZoneName="Den" ChannelMapSet="RINCON_C:LF,LF;RINCON_D:RF,RF"/></ZoneGroup>
<ZoneGroup Coordinator="RINCON_E" ID="RINCON_E:3"><ZoneGroupMember UUID="RINCON_E" Location="http://10.0.0.9:1400/xml/device_description.xml" ZoneName="Office"/></ZoneGroup>
</ZoneGroups></ZoneGroupState>"#;

    fn speaker(uuid: &str, host: &str, name: &str) -> Device {
        member_device(uuid, &format!("http://{host}:1400/xml/device_description.xml"), name).unwrap()
    }

    #[test]
    fn folds_groups_and_pairs() {
        let found = vec![
            speaker("RINCON_A", "10.0.0.5", "Kitchen (One)"),
            speaker("RINCON_C", "10.0.0.7", "Den (Five)"),
            speaker("RINCON_E", "10.0.0.9", "Office (Era)"),
            speaker("UUID-TV", "10.0.0.20", "TV"),
        ];
        let answer = format!(
            "<s:Envelope><s:Body><u:GetZoneGroupStateResponse><ZoneGroupState>{}</ZoneGroupState></u:GetZoneGroupStateResponse></s:Body></s:Envelope>",
            xml::escape(STATE)
        );
        let state = decode_state(&answer).unwrap();
        let list = consolidate(&found, &state);
        let names: Vec<&str> = list.iter().map(|d| d.name.as_str()).collect();
        assert_eq!(names, ["Office (Era)", "TV", "Group (2)", "Den (Stereo Pair)"]);
        let group = &list[2];
        assert_eq!(group.group_coordinator_id.as_deref(), Some("uuid:RINCON_A"));
        let members = group.group_members.as_ref().unwrap();
        assert_eq!(members[0].name, "Kitchen (One)");
        assert_eq!(members[1].name, "Hall");
        assert_eq!(members[1].control_url, "http://10.0.0.6:1400/MediaRenderer/AVTransport/Control");
        assert_eq!(list[3].is_pair, Some(true));
        assert_eq!(grouped_count(&list), 2);
    }
}
