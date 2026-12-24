//! Just enough XML for UPnP: device descriptions, SOAP answers and Sonos' group lists. Elements are found by
//! their local name (any namespace prefix), the way the Electron app's regular expressions found them.

/// & < > " ' written as entities
pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 16);
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

/// entities back to text (the five named ones and numeric ones); anything else is left as it is
pub fn unescape(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let after = &rest[i..];
        let decoded = after.find(';').filter(|&end| end <= 12).and_then(|end| {
            let name = &after[1..end];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ if name.starts_with("#x") || name.starts_with("#X") => {
                    u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32)
                }
                _ if name.starts_with('#') => name[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            };
            c.map(|c| (c, end + 1))
        });
        match decoded {
            Some((c, len)) => {
                out.push(c);
                rest = &after[len..];
            }
            None => {
                out.push('&');
                rest = &after[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// One element: its attribute text and what is inside it (raw, not unescaped)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Element<'a> {
    pub attrs: &'a str,
    pub inner: &'a str,
}

fn next_element<'a>(xml: &'a str, name: &str, from: usize) -> Option<(Element<'a>, usize)> {
    let mut pos = from;
    while let Some(rel) = xml.get(pos..)?.find('<') {
        let start = pos + rel;
        let after = &xml[start + 1..];
        let name_end = after
            .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
            .unwrap_or(after.len());
        let tag = &after[..name_end];
        let local = tag.rsplit(':').next().unwrap_or(tag);
        if tag.is_empty() || !local.eq_ignore_ascii_case(name) {
            pos = start + 1;
            continue;
        }
        let gt = after.find('>')?;
        let open_end = start + 1 + gt;
        let attr_text = xml[start + 1 + name_end..open_end].trim();
        if let Some(attrs) = attr_text.strip_suffix('/') {
            return Some((
                Element {
                    attrs: attrs.trim(),
                    inner: "",
                },
                open_end + 1,
            ));
        }
        let inner_start = open_end + 1;
        let close = format!("</{tag}>");
        match xml[inner_start..].find(&close) {
            Some(r) => {
                return Some((
                    Element {
                        attrs: attr_text,
                        inner: &xml[inner_start..inner_start + r],
                    },
                    inner_start + r + close.len(),
                ))
            }
            None => pos = inner_start,
        }
    }
    None
}

/// every element with this local name, in order (elements of the same name must not nest)
pub fn elements<'a>(xml: &'a str, name: &str) -> Vec<Element<'a>> {
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some((el, next)) = next_element(xml, name, pos) {
        out.push(el);
        pos = next;
    }
    out
}

/// the raw inside of the first element with this local name
pub fn first<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    next_element(xml, name, 0).map(|(el, _)| el.inner)
}

/// the text of the first element with this local name, unescaped and trimmed (CDATA is unwrapped)
pub fn text(xml: &str, name: &str) -> Option<String> {
    let inner = first(xml, name)?.trim();
    let inner = inner
        .strip_prefix("<![CDATA[")
        .and_then(|s| s.strip_suffix("]]>"))
        .map(str::to_string)
        .unwrap_or_else(|| unescape(inner));
    Some(inner.trim().to_string())
}

/// an attribute's value (unescaped); the name is matched without regard to case
pub fn attr(attrs: &str, name: &str) -> Option<String> {
    let mut rest = attrs;
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            return None;
        }
        let eq = rest.find('=')?;
        let key = rest[..eq].trim();
        let after = rest[eq + 1..].trim_start();
        let quote = after.chars().next()?;
        if quote != '"' && quote != '\'' {
            return None;
        }
        let end = after[1..].find(quote)?;
        let value = &after[1..1 + end];
        if key.eq_ignore_ascii_case(name) {
            return Some(unescape(value));
        }
        rest = &after[end + 2..];
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_both_ways() {
        let raw = r#"Tom & Jerry's "<Best>""#;
        let escaped = escape(raw);
        assert_eq!(escaped, "Tom &amp; Jerry&apos;s &quot;&lt;Best&gt;&quot;");
        assert_eq!(unescape(&escaped), raw);
        assert_eq!(unescape("a &#233; &#xE9; &unknown; & b"), "a é é &unknown; & b");
    }

    #[test]
    fn finds_elements_by_local_name() {
        let xml = r#"<root><serviceList><service><serviceType>A</serviceType></service>
            <s:service x="1"><serviceType>B &amp; C</serviceType></s:service><service/></serviceList></root>"#;
        let services = elements(xml, "service");
        assert_eq!(services.len(), 3);
        assert_eq!(text(services[0].inner, "serviceType").as_deref(), Some("A"));
        assert_eq!(text(services[1].inner, "serviceType").as_deref(), Some("B & C"));
        assert_eq!(services[1].attrs, r#"x="1""#);
        assert_eq!(services[2].inner, "");
        assert_eq!(first(xml, "serviceList").map(|s| s.starts_with("<service>")), Some(true));
        assert!(first(xml, "nothing").is_none());
    }

    #[test]
    fn reads_attributes() {
        let attrs = r#"UUID="RINCON_1" Location='http://10.0.0.5:1400/xml/device_description.xml' ZoneName="Kitchen &amp; Bar""#;
        assert_eq!(attr(attrs, "uuid").as_deref(), Some("RINCON_1"));
        assert_eq!(
            attr(attrs, "Location").as_deref(),
            Some("http://10.0.0.5:1400/xml/device_description.xml")
        );
        assert_eq!(attr(attrs, "ZoneName").as_deref(), Some("Kitchen & Bar"));
        assert_eq!(attr(attrs, "Missing"), None);
    }
}
