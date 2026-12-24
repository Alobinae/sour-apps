//! The tag editor ("Edit metadata"): reads and writes the tags and cover pictures inside song files, the native
//! side of window.api.utils.readSongMetadataBatch / writeSongTagsBatch / readLocalImage
//! (src/renderer/platform/tauri-api.ts). The Electron app did this with TagLib (taglib-wasm); this uses lofty and
//! gives the page the same shapes: tag names are taglib-wasm's property keys ("title", "albumArtist",
//! "musicbrainzReleaseId", ...) and any other tag goes by its name in capitals, the way TagLib names it.
//!
//! Only the files the page names are written, only when something is to change, and never in place: the new
//! file is written next to the old one (under a short name of its own, so long song names still fit) and then
//! takes its place, so a crash or a full disk mid-way leaves the song as it was. A song named twice in one
//! batch is written once.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use lofty::ape::{ApeItem, ApeTag};
use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::flac::FlacFile;
use lofty::id3::v1::Id3v1Tag;
use lofty::id3::v2::{Frame, Id3v2Tag};
use lofty::iff::aiff::AiffTextChunks;
use lofty::iff::wav::RiffInfoList;
use lofty::mp4::{Atom, AtomData, AtomIdent, Ilst};
use lofty::ogg::tag::VorbisComments;
use lofty::ogg::{OpusFile, SpeexFile, VorbisFile};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{ItemKey, ItemValue, Tag, TagExt, TagItem, TagType};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::fmt::Display;
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, Cursor, ErrorKind, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::AppHandle;

/// taglib-wasm's PROPERTIES: the page's key for a tag, and TagLib's name for it
const PROPERTIES: [(&str, &str); 61] = [
    ("title", "TITLE"),
    ("artist", "ARTIST"),
    ("album", "ALBUM"),
    ("date", "DATE"),
    ("trackNumber", "TRACKNUMBER"),
    ("genre", "GENRE"),
    ("comment", "COMMENT"),
    ("albumArtist", "ALBUMARTIST"),
    ("composer", "COMPOSER"),
    ("copyright", "COPYRIGHT"),
    ("encodedBy", "ENCODEDBY"),
    ("discNumber", "DISCNUMBER"),
    ("bpm", "BPM"),
    ("totalTracks", "TRACKTOTAL"),
    ("totalDiscs", "DISCTOTAL"),
    ("compilation", "COMPILATION"),
    ("titleSort", "TITLESORT"),
    ("artistSort", "ARTISTSORT"),
    ("albumSort", "ALBUMSORT"),
    ("lyricist", "LYRICIST"),
    ("conductor", "CONDUCTOR"),
    ("remixedBy", "REMIXER"),
    ("language", "LANGUAGE"),
    ("publisher", "PUBLISHER"),
    ("mood", "MOOD"),
    ("media", "MEDIA"),
    ("grouping", "GROUPING"),
    ("work", "WORK"),
    ("lyrics", "LYRICS"),
    ("isrc", "ISRC"),
    ("catalogNumber", "CATALOGNUMBER"),
    ("barcode", "BARCODE"),
    ("musicbrainzArtistId", "MUSICBRAINZ_ARTISTID"),
    ("musicbrainzReleaseId", "MUSICBRAINZ_ALBUMID"),
    ("musicbrainzTrackId", "MUSICBRAINZ_TRACKID"),
    ("musicbrainzReleaseGroupId", "MUSICBRAINZ_RELEASEGROUPID"),
    ("replayGainTrackGain", "REPLAYGAIN_TRACK_GAIN"),
    ("replayGainTrackPeak", "REPLAYGAIN_TRACK_PEAK"),
    ("replayGainAlbumGain", "REPLAYGAIN_ALBUM_GAIN"),
    ("replayGainAlbumPeak", "REPLAYGAIN_ALBUM_PEAK"),
    ("acoustidFingerprint", "ACOUSTID_FINGERPRINT"),
    ("acoustidId", "ACOUSTID_ID"),
    ("appleSoundCheck", "ITUNNORM"),
    ("albumArtistSort", "ALBUMARTISTSORT"),
    ("composerSort", "COMPOSERSORT"),
    ("subtitle", "SUBTITLE"),
    ("label", "LABEL"),
    ("producer", "PRODUCER"),
    ("radioStationOwner", "RADIOSTATIONOWNER"),
    ("asin", "ASIN"),
    ("musicbrainzReleaseArtistId", "MUSICBRAINZ_ALBUMARTISTID"),
    ("musicbrainzWorkId", "MUSICBRAINZ_WORKID"),
    ("musicbrainzReleaseTrackId", "MUSICBRAINZ_RELEASETRACKID"),
    ("podcastId", "PODCASTID"),
    ("podcastUrl", "PODCASTURL"),
    ("originalArtist", "ORIGINALARTIST"),
    ("originalAlbum", "ORIGINALALBUM"),
    ("originalDate", "ORIGINALDATE"),
    ("script", "SCRIPT"),
    ("involvedPeople", "INVOLVEDPEOPLE"),
    ("encoding", "ENCODING"),
];

/// TagLib names for fields lofty knows but has no Vorbis comment name for
const EXTRA_NAMES: [(ItemKey, &str); 8] = [
    (ItemKey::OriginalArtist, "ORIGINALARTIST"),
    (ItemKey::OriginalAlbumTitle, "ORIGINALALBUM"),
    (ItemKey::OriginalLyricist, "ORIGINALLYRICIST"),
    (ItemKey::InternetRadioStationOwner, "RADIOSTATIONOWNER"),
    (ItemKey::InternetRadioStationName, "RADIOSTATION"),
    (ItemKey::PodcastUrl, "PODCASTURL"),
    (ItemKey::PodcastGlobalUniqueId, "PODCASTID"),
    (ItemKey::ComposerSortOrder, "COMPOSERSORT"),
];

const ITUNES: &str = "com.apple.iTunes";
const READ_WORKERS: usize = 4;
const WRITE_WORKERS: usize = 2;

/// bumped by every new read and by "cancel": a read whose number is no longer current stops
static READ_GENERATION: AtomicU64 = AtomicU64::new(0);
/// numbers the temp files, so no two writes (in this batch or another) ever share one
static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

/// The page's key for a tag name (taglib-wasm's camelCase key when it has one)
pub fn page_key(name: &str) -> String {
    PROPERTIES
        .iter()
        .find(|(_, n)| *n == name)
        .map_or_else(|| name.to_string(), |(k, _)| (*k).to_string())
}

/// A tag name for one of the page's keys
pub fn tag_name(key: &str) -> String {
    PROPERTIES
        .iter()
        .find(|(k, _)| *k == key)
        .map_or_else(|| key.trim().to_ascii_uppercase(), |(_, n)| (*n).to_string())
}

/// TagLib's name for one of lofty's fields
fn name_of(tag_type: TagType, key: ItemKey) -> String {
    match key {
        ItemKey::Lyrics | ItemKey::UnsyncLyrics => return "LYRICS".into(),
        ItemKey::Bpm | ItemKey::IntegerBpm => return "BPM".into(),
        // ID3v2 keeps the lyricist in TEXT, which lofty also reads as the writer
        ItemKey::Writer if tag_type == TagType::Id3v2 => return "LYRICIST".into(),
        _ => {}
    }
    if let Some((_, name)) = EXTRA_NAMES.iter().find(|(k, _)| *k == key) {
        return (*name).to_string();
    }
    if let Some(name) = key.map_key(TagType::VorbisComments) {
        return name.to_ascii_uppercase();
    }
    format!("{key:?}").to_ascii_uppercase()
}

/// lofty's fields that go by this name (empty for names only the file format itself can hold)
fn keys_named(tag_type: TagType, name: &str) -> Vec<ItemKey> {
    ItemKey::VARIANTS
        .iter()
        .copied()
        .filter(|k| *k != ItemKey::Popularimeter && name_of(tag_type, *k) == name)
        .collect()
}

fn supports(tag_type: TagType, key: ItemKey) -> bool {
    Tag::new(tag_type).push(TagItem::new(key, ItemValue::Text(String::new())))
}

/// the field a new value goes into
fn target_key(tag_type: TagType, name: &str, keys: &[ItemKey], values: &[String]) -> Option<ItemKey> {
    let supported: Vec<ItemKey> = keys
        .iter()
        .copied()
        .filter(|k| supports(tag_type, *k))
        .collect();
    let prefer = |key: ItemKey| supported.contains(&key).then_some(key);
    match name {
        "BPM" if values.iter().all(|v| v.trim().parse::<u32>().is_ok()) => {
            prefer(ItemKey::IntegerBpm).or_else(|| prefer(ItemKey::Bpm))
        }
        "BPM" => prefer(ItemKey::Bpm).or_else(|| prefer(ItemKey::IntegerBpm)),
        "LYRICS" => prefer(ItemKey::Lyrics).or_else(|| prefer(ItemKey::UnsyncLyrics)),
        _ => supported.first().copied(),
    }
}

fn split_values(text: &str, into: &mut Vec<String>) {
    for part in text.split('\0') {
        if !part.is_empty() {
            into.push(part.to_string());
        }
    }
}

/// Tags lofty keeps only in the file's own format: Vorbis comments and APE items with names it does not know,
/// ID3v2 TXXX frames and MP4 "----:com.apple.iTunes:" atoms
fn format_items(tag: &Tag) -> Vec<(String, String)> {
    let mut out = Vec::new();
    match tag.tag_type() {
        TagType::VorbisComments => {
            let native = VorbisComments::from(tag.clone());
            for (key, value) in native.items() {
                let upper = key.to_ascii_uppercase();
                if ItemKey::from_key(TagType::VorbisComments, key).is_none()
                    && !upper.starts_with("RATING")
                {
                    out.push((upper, value.to_string()));
                }
            }
        }
        TagType::Ape => {
            let native = ApeTag::from(tag.clone());
            for item in &native {
                if ItemKey::from_key(TagType::Ape, item.key()).is_some() {
                    continue;
                }
                if let ItemValue::Text(text) | ItemValue::Locator(text) = item.value() {
                    out.push((item.key().to_ascii_uppercase(), text.clone()));
                }
            }
        }
        TagType::Id3v2 => {
            let native = Id3v2Tag::from(tag.clone());
            for frame in native.iter() {
                if let Frame::UserText(text) = frame {
                    if !text.description.is_empty()
                        && ItemKey::from_key(TagType::Id3v2, &text.description).is_none()
                    {
                        out.push((text.description.to_uppercase(), text.content.to_string()));
                    }
                }
            }
        }
        TagType::Mp4Ilst => {
            let native = Ilst::from(tag.clone());
            for atom in &native {
                let AtomIdent::Freeform { mean, name } = atom.ident() else {
                    continue;
                };
                if ItemKey::from_key(TagType::Mp4Ilst, &format!("----:{mean}:{name}")).is_some() {
                    continue;
                }
                for data in atom.data() {
                    if let AtomData::UTF8(text) | AtomData::UTF16(text) = data {
                        out.push((name.to_uppercase(), text.clone()));
                    }
                }
            }
        }
        _ => {}
    }
    out
}

/// Every tag in a file as (page key, values), in the file's order (`encoders`: the file's real ENCODER
/// comments, for Vorbis comments; see VorbisFacts)
fn page_tags(tag: &Tag, encoders: Option<&[String]>) -> Vec<(String, Vec<String>)> {
    let tag_type = tag.tag_type();
    let mut named: Vec<(String, Vec<String>)> = Vec::new();
    let mut add = |name: String, text: &str| {
        let i = match named.iter().position(|(n, _)| *n == name) {
            Some(i) => i,
            None => {
                named.push((name, Vec::new()));
                named.len() - 1
            }
        };
        split_values(text, &mut named[i].1);
    };
    for item in tag.items() {
        let key = item.key();
        // ratings are not text, and comments with a description are other programs' data (iTunNORM, ...)
        if key == ItemKey::Popularimeter || (key == ItemKey::Comment && !item.description().is_empty()) {
            continue;
        }
        if key == ItemKey::EncoderSoftware && encoders.is_some() {
            continue;
        }
        if let ItemValue::Text(text) | ItemValue::Locator(text) = item.value() {
            add(name_of(tag_type, key), text.as_str());
        }
    }
    for encoder in encoders.unwrap_or_default() {
        add(name_of(tag_type, ItemKey::EncoderSoftware), encoder.as_str());
    }
    for (name, text) in format_items(tag) {
        add(name, text.as_str());
    }
    named
        .into_iter()
        .filter(|(_, values)| !values.is_empty())
        .map(|(name, values)| {
            let values = if name == "LYRICS" && values.len() > 1 {
                vec![values.join("\n\n")]
            } else {
                values
            };
            (page_key(&name), values)
        })
        .collect()
}

fn tag_value(values: &[String]) -> Value {
    match values {
        [one] => Value::String(one.clone()),
        many => Value::Array(many.iter().cloned().map(Value::String).collect()),
    }
}

/// a picture's type from its first bytes (for pictures saved without one)
fn sniff_mime(data: &[u8]) -> &'static str {
    if data.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if data.starts_with(b"GIF8") {
        "image/gif"
    } else if data.len() > 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        "image/webp"
    } else if data.starts_with(b"BM") {
        "image/bmp"
    } else {
        "image/jpeg"
    }
}

struct Cover {
    data: String,
    mime: String,
    size: usize,
}

fn front_cover(tag: &Tag) -> Option<Cover> {
    let pictures = tag.pictures();
    let picture = pictures
        .iter()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or_else(|| pictures.first())?;
    let data = picture.data();
    if data.is_empty() {
        return None;
    }
    let mime = picture
        .mime_type()
        .map(|m| m.as_str().to_string())
        .filter(|m| m.starts_with("image/"))
        .unwrap_or_else(|| sniff_mime(data).to_string());
    Some(Cover {
        data: B64.encode(data),
        mime,
        size: data.len(),
    })
}

/// What lofty's tag leaves out about Vorbis comments (FLAC, Ogg): the vendor string and the real ENCODER
/// comments. lofty gives the vendor string (the program that made the file, "reference libFLAC 1.4.3") as the
/// encoder when there is no ENCODER comment; TagLib, and so the page, never showed it, and saving must not turn
/// it into an ENCODER comment.
struct VorbisFacts {
    vendor: String,
    encoders: Vec<String>,
}

fn vorbis_facts<R: Read + Seek>(reader: &mut R, file_type: FileType) -> Option<VorbisFacts> {
    let options = parse_options().read_cover_art(false);
    let facts = |comments: &VorbisComments| VorbisFacts {
        vendor: comments.vendor().to_string(),
        encoders: comments.get_all("ENCODER").map(str::to_string).collect(),
    };
    match file_type {
        FileType::Flac => FlacFile::read_from(reader, options).ok()?.vorbis_comments().map(facts),
        FileType::Vorbis => Some(facts(VorbisFile::read_from(reader, options).ok()?.vorbis_comments())),
        FileType::Opus => Some(facts(OpusFile::read_from(reader, options).ok()?.vorbis_comments())),
        FileType::Speex => Some(facts(SpeexFile::read_from(reader, options).ok()?.vorbis_comments())),
        _ => None,
    }
}

/// why a file could not be read or written (code is Node's name for the error, as the page expects)
#[derive(Clone)]
struct Failure {
    code: Option<&'static str>,
    error: String,
}

impl Failure {
    fn io(e: std::io::Error) -> Self {
        let code = match e.kind() {
            ErrorKind::NotFound => Some("ENOENT"),
            ErrorKind::PermissionDenied => Some("EACCES"),
            ErrorKind::ReadOnlyFilesystem => Some("EROFS"),
            _ => None,
        };
        Failure {
            code,
            error: e.to_string(),
        }
    }

    fn other(e: impl Display) -> Self {
        Failure {
            code: None,
            error: e.to_string(),
        }
    }

    fn to_json(&self, path: &str) -> Value {
        let mut entry = Map::new();
        if let Some(code) = self.code {
            entry.insert("code".into(), code.into());
        }
        entry.insert("error".into(), self.error.clone().into());
        entry.insert("path".into(), path.into());
        Value::Object(entry)
    }
}

struct FileRead {
    tags: Vec<(String, Vec<String>)>,
    cover: Option<Cover>,
}

fn parse_options() -> ParseOptions {
    ParseOptions::new().read_properties(false)
}

fn read_one(path: &str) -> Result<FileRead, Failure> {
    fs::metadata(path).map_err(Failure::io)?;
    let tagged = Probe::open(path)
        .map_err(Failure::other)?
        .options(parse_options())
        .guess_file_type()
        .map_err(Failure::io)?
        .read()
        .map_err(Failure::other)?;
    Ok(match tagged.primary_tag().or_else(|| tagged.first_tag()) {
        Some(tag) => {
            let encoders = (tag.tag_type() == TagType::VorbisComments)
                .then(|| File::open(path).ok())
                .flatten()
                .and_then(|file| vorbis_facts(&mut BufReader::new(file), tagged.file_type()))
                .map(|facts| facts.encoders);
            FileRead {
                tags: page_tags(tag, encoders.as_deref()),
                cover: front_cover(tag),
            }
        }
        None => FileRead {
            tags: Vec::new(),
            cover: None,
        },
    })
}

/// Runs `work` for every index on a few threads; None for the ones skipped because `keep_going` said stop
fn run_batch<T: Send>(
    total: usize,
    workers: usize,
    keep_going: &(dyn Fn() -> bool + Sync),
    work: &(dyn Fn(usize) -> T + Sync),
    progress: &(dyn Fn(usize, usize) + Sync),
) -> Vec<Option<T>> {
    let next = AtomicUsize::new(0);
    let results: Mutex<(Vec<Option<T>>, usize)> = Mutex::new(((0..total).map(|_| None).collect(), 0));
    thread::scope(|scope| {
        for _ in 0..workers.clamp(1, total.max(1)) {
            scope.spawn(|| loop {
                if !keep_going() {
                    return;
                }
                let i = next.fetch_add(1, Ordering::SeqCst);
                if i >= total {
                    return;
                }
                let result = work(i);
                let mut done = results.lock().unwrap_or_else(|e| e.into_inner());
                done.0[i] = Some(result);
                done.1 += 1;
                progress(done.1, total);
            });
        }
    });
    results.into_inner().unwrap_or_else(|e| e.into_inner()).0
}

/// What readSongMetadataBatch answers (ReadSongMetadataBatchResult); `current` turns false once the read is
/// cancelled or a newer one has started
fn read_batch(
    paths: &[String],
    current: &(dyn Fn() -> bool + Sync),
    progress: &(dyn Fn(usize, usize) + Sync),
) -> Value {
    let total = paths.len();
    let results = run_batch(total, READ_WORKERS, current, &|i| read_one(&paths[i]), progress);
    if !current() {
        return json!({ "artworkKind": "none", "success": false });
    }

    let mut failed: Vec<Value> = Vec::new();
    let mut file_tags = Map::new();
    let mut file_artwork = Map::new();
    let mut summary = Map::new();
    let mut multi: Vec<String> = Vec::new();
    let mut read_count = 0usize;
    let mut artwork_kind = "none";
    let mut artwork_size: Option<usize> = None;
    let mut artwork: Option<(String, String)> = None;

    for (path, result) in paths.iter().zip(results) {
        let file = match result {
            Some(Ok(file)) => file,
            Some(Err(failure)) => {
                failed.push(failure.to_json(path));
                continue;
            }
            None => continue,
        };
        let mut tags = Map::new();
        for (key, values) in &file.tags {
            if values.len() > 1 && !multi.contains(key) {
                multi.push(key.clone());
            }
            tags.insert(key.clone(), tag_value(values));
        }
        let size = file.cover.as_ref().map(|c| c.size);
        if let Some(cover) = &file.cover {
            file_artwork.insert(
                path.clone(),
                json!({ "data": cover.data, "mimeType": cover.mime }),
            );
        }
        if read_count == 0 {
            summary = tags.clone();
            artwork_kind = if size.is_some() { "common" } else { "none" };
            artwork_size = size;
            artwork = file.cover.map(|c| (c.data, c.mime));
        } else {
            for (key, value) in summary.iter_mut() {
                if !value.is_null() && tags.get(key) != Some(&*value) {
                    *value = Value::Null;
                }
            }
            for key in tags.keys() {
                if !summary.contains_key(key) {
                    summary.insert(key.clone(), Value::Null);
                }
            }
            if artwork_kind != "mixed"
                && (size.is_some() != (artwork_kind == "common") || size != artwork_size)
            {
                artwork_kind = "mixed";
            }
        }
        file_tags.insert(path.clone(), Value::Object(tags));
        read_count += 1;
    }

    if read_count == 0 {
        let error = failed
            .first()
            .and_then(|f| f["error"].as_str())
            .unwrap_or("No readable audio files in selection")
            .to_string();
        return json!({
            "artworkKind": "none",
            "error": error,
            "failedFiles": failed,
            "readCount": 0,
            "success": false,
            "totalCount": total,
        });
    }
    let mut answer = json!({
        "artworkKind": artwork_kind,
        "fileArtwork": file_artwork,
        "fileTags": file_tags,
        "multiValueKeys": multi,
        "readCount": read_count,
        "success": true,
        "tagSummary": summary,
        "totalCount": total,
    });
    if !failed.is_empty() {
        answer["failedFiles"] = Value::Array(failed);
    }
    if let Some((data, mime)) = artwork {
        answer["artworkData"] = data.into();
        answer["artworkMimeType"] = mime.into();
    }
    answer
}

// --- writing ---

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ArtworkArg {
    Set {
        /// base64 (the page's Uint8Array, made text for the trip over)
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
    },
    Clear,
}

enum Artwork {
    Set { bytes: Vec<u8>, mime: String },
    Clear,
}

/// (tag name, values); no values = remove the tag
type Edits = Vec<(String, Vec<String>)>;

/// The page's edits and removals as tag names with their values (empty values dropped, "" alone = remove)
fn edit_list(edits: &Map<String, Value>, removed: &[String]) -> Edits {
    let mut out: Edits = Vec::new();
    for (key, value) in edits {
        let name = tag_name(key);
        if name.is_empty() {
            continue;
        }
        let mut values: Vec<String> = match value {
            Value::String(s) => vec![s.clone()],
            Value::Array(list) => list
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect(),
            Value::Null => Vec::new(),
            other => vec![other.to_string()],
        };
        values.retain(|v| !v.is_empty());
        if name == "LYRICS" && values.len() > 1 {
            values = vec![values.join("\n\n")];
        }
        out.retain(|(n, _)| *n != name);
        out.push((name, values));
    }
    for key in removed {
        let name = tag_name(key);
        if !name.is_empty() && !out.iter().any(|(n, _)| *n == name) {
            out.push((name, Vec::new()));
        }
    }
    out
}

/// "3/12" as a track number becomes track 3 of 12 where the format keeps the two apart
fn split_number_pairs(tag_type: TagType, edits: &Edits) -> Edits {
    let mut out = edits.clone();
    if tag_type == TagType::VorbisComments {
        return out;
    }
    for (number, total) in [("TRACKNUMBER", "TRACKTOTAL"), ("DISCNUMBER", "DISCTOTAL")] {
        let Some(i) = out.iter().position(|(n, _)| n == number) else {
            continue;
        };
        let Some((a, b)) = out[i]
            .1
            .first()
            .and_then(|v| v.split_once('/'))
            .map(|(a, b)| (a.trim().to_string(), b.trim().to_string()))
        else {
            continue;
        };
        out[i].1 = if a.is_empty() { Vec::new() } else { vec![a] };
        if !b.is_empty() && !edits.iter().any(|(n, _)| n == total) {
            out.push((total.to_string(), vec![b]));
        }
    }
    out
}

fn remove_field(tag: &mut Tag, key: ItemKey) {
    if key == ItemKey::Comment {
        // only the plain comment: described ones belong to other programs
        tag.retain(|i| !(i.key() == ItemKey::Comment && i.description().is_empty()));
    } else {
        tag.remove_key(key);
    }
}

/// values the way the format keeps several of them
fn shaped(tag_type: TagType, values: &[String]) -> Vec<String> {
    if values.is_empty() {
        return Vec::new();
    }
    match tag_type {
        TagType::VorbisComments | TagType::Mp4Ilst => values.to_vec(),
        TagType::Id3v2 | TagType::Ape => vec![values.join("\0")],
        _ => vec![values.join("; ")],
    }
}

/// Applies the edits lofty has fields for; returns the rest, for the format's own tag
fn apply_edits(tag: &mut Tag, edits: &Edits) -> Edits {
    let tag_type = tag.tag_type();
    let mut rest = Vec::new();
    for (name, values) in split_number_pairs(tag_type, edits) {
        let keys = keys_named(tag_type, &name);
        for key in &keys {
            remove_field(tag, *key);
        }
        match target_key(tag_type, &name, &keys, &values) {
            Some(key) => {
                for value in shaped(tag_type, &values) {
                    tag.push(TagItem::new(key, ItemValue::Text(value)));
                }
            }
            None => rest.push((name, values)),
        }
    }
    rest
}

fn clear_pictures(tag: &mut Tag) {
    while tag.picture_count() > 0 {
        let _ = tag.remove_picture(0);
    }
}

/// a name a tag can be saved under (Vorbis comment rules, which are the strictest)
fn check_name(name: &str) -> Result<(), String> {
    if !name.is_empty() && name.bytes().all(|b| (0x20..=0x7D).contains(&b) && b != b'=') {
        Ok(())
    } else {
        Err(format!("The tag name \"{name}\" can't be saved in this file"))
    }
}

/// Writes `tag` (plus the format-only edits) into the file in `out` (`vendor`: the Vorbis vendor string to keep)
fn save_tag(tag: Tag, rest: &Edits, vendor: Option<&str>, out: &mut Cursor<Vec<u8>>) -> Result<(), String> {
    let options = WriteOptions::default();
    out.set_position(0);
    let saved = match tag.tag_type() {
        TagType::VorbisComments => {
            let mut tag = tag;
            // lofty would make an ENCODER comment the file's vendor string: keep it a comment
            let encoders: Vec<String> = tag.take_strings(ItemKey::EncoderSoftware).collect();
            let mut native = VorbisComments::from(tag);
            if let Some(vendor) = vendor {
                native.set_vendor(vendor.to_string());
            }
            for encoder in encoders {
                native.push("ENCODER".into(), encoder);
            }
            for (name, values) in rest {
                check_name(name)?;
                native.remove(name).for_each(drop);
                for value in values {
                    native.push(name.clone(), value.clone());
                }
            }
            native.save_to(out, options)
        }
        TagType::Ape => {
            let mut native = ApeTag::from(tag);
            for (name, values) in rest {
                check_name(name)?;
                native.remove(name);
                if !values.is_empty() {
                    let item = ApeItem::new(name.clone(), ItemValue::Text(values.join("\0")))
                        .map_err(|e| e.to_string())?;
                    native.insert(item);
                }
            }
            native.save_to(out, options)
        }
        TagType::Id3v2 => {
            let mut native = Id3v2Tag::from(tag);
            for (name, values) in rest {
                check_name(name)?;
                let existing: Vec<String> = native
                    .iter()
                    .filter_map(|frame| match frame {
                        Frame::UserText(text) if text.description.eq_ignore_ascii_case(name) => {
                            Some(text.description.to_string())
                        }
                        _ => None,
                    })
                    .collect();
                for description in existing {
                    let _ = native.remove_user_text(&description);
                }
                if !values.is_empty() {
                    let _ = native.insert_user_text(name.clone(), values.join("\0"));
                }
            }
            native.save_to(out, options)
        }
        TagType::Mp4Ilst => {
            let mut native = Ilst::from(tag);
            for (name, values) in rest {
                check_name(name)?;
                native.retain(|atom| {
                    !matches!(atom.ident(), AtomIdent::Freeform { mean, name: n }
                        if &**mean == ITUNES && n.eq_ignore_ascii_case(name))
                });
                let data = values.iter().map(|v| AtomData::UTF8(v.clone())).collect();
                let ident = AtomIdent::Freeform {
                    mean: Cow::Borrowed(ITUNES),
                    name: Cow::Owned(name.clone()),
                };
                if let Some(atom) = Atom::from_collection(ident, data) {
                    native.insert(atom);
                }
            }
            native.save_to(out, options)
        }
        other => {
            if let Some((name, _)) = rest.iter().find(|(_, values)| !values.is_empty()) {
                return Err(format!("This kind of file can't hold the tag \"{name}\""));
            }
            match other {
                TagType::RiffInfo => RiffInfoList::from(tag).save_to(out, options),
                TagType::AiffText => AiffTextChunks::from(tag).save_to(out, options),
                TagType::Id3v1 => Id3v1Tag::from(tag).save_to(out, options),
                _ => return Err("This kind of file can't be tagged".into()),
            }
        }
    };
    saved.map_err(|e| e.to_string())
}

/// the real file behind a path (a link is followed, so the song it points at is the one updated)
fn real_path(path: &str) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path))
}

/// A new, empty file of this app's own in `dir`: a short name (the song's own name may already be close to the
/// longest a name can be) that no other write has, made with create_new so nothing there is ever overwritten
fn new_temp_file(dir: &Path) -> std::io::Result<(PathBuf, File)> {
    let mut attempt = 0;
    loop {
        let n = NEXT_TEMP.fetch_add(1, Ordering::SeqCst);
        let temp = dir.join(format!(".sour-tag-{}-{n}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => return Ok((temp, file)),
            // left by a crashed run of an older copy with the same process number: not ours to remove
            Err(e) if e.kind() == ErrorKind::AlreadyExists && attempt < 16 => attempt += 1,
            Err(e) => return Err(e),
        }
    }
}

fn folder_of(path: &Path) -> &Path {
    path.parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

/// Unix: the new file gets the old one's owner and group where this user may give them (only root may give a
/// file away; a group of this user's own is allowed), so a media server's group keeps reading the song
#[cfg(unix)]
fn keep_owner(temp: &Path, meta: &fs::Metadata) {
    use std::os::unix::fs::MetadataExt;
    if std::os::unix::fs::chown(temp, Some(meta.uid()), Some(meta.gid())).is_err() {
        // EPERM for the owner: keep at least the group
        let _ = std::os::unix::fs::chown(temp, None, Some(meta.gid()));
    }
}

#[cfg(not(unix))]
fn keep_owner(_temp: &Path, _meta: &fs::Metadata) {}

/// Puts `bytes` in place of the file: written to a new file next to it first, then swapped in
fn replace_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let (temp, file) = new_temp_file(folder_of(path))?;
    let result = fill_and_swap(file, &temp, path, bytes);
    if result.is_err() {
        // the temp file is this write's own
        let _ = fs::remove_file(&temp);
    }
    result
}

fn fill_and_swap(mut file: File, temp: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    file.write_all(bytes)?;
    file.sync_all()?;
    // closed before the swap (Windows cannot rename a file that is open)
    drop(file);
    if let Ok(meta) = fs::metadata(path) {
        // the owner first: changing it can clear the permission bits that are set next
        keep_owner(temp, &meta);
        let _ = fs::set_permissions(temp, meta.permissions());
    }
    // another program reading the song (a scanner, an indexer) can hold it for a moment
    let mut attempt = 0;
    loop {
        match fs::rename(temp, path) {
            Ok(()) => return Ok(()),
            Err(_) if attempt < 4 => {
                attempt += 1;
                thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(e),
        }
    }
}

fn write_one(path: &str, edits: &Edits, artwork: Option<&Artwork>) -> Result<(), Failure> {
    let target = real_path(path);
    let original = fs::read(&target).map_err(Failure::io)?;
    let tagged = Probe::new(Cursor::new(original.as_slice()))
        .options(parse_options())
        .guess_file_type()
        .map_err(Failure::io)?
        .read()
        .map_err(Failure::other)?;

    let primary_type = tagged.primary_tag_type();
    let mut primary = match tagged.primary_tag() {
        Some(tag) => tag.clone(),
        None => {
            // no tag of the file's main kind yet: start it from what the page showed (another tag, if any)
            let mut tag = Tag::new(primary_type);
            if let Some(other) = tagged.first_tag() {
                for item in other.items() {
                    tag.push(item.clone());
                }
                for picture in other.pictures() {
                    tag.push_picture(picture.clone());
                }
            }
            tag
        }
    };
    // the encoder the page saw is the file's ENCODER comment, not its vendor string (see VorbisFacts)
    let mut vendor = None;
    if primary.tag_type() == TagType::VorbisComments {
        if let Some(facts) = vorbis_facts(&mut Cursor::new(original.as_slice()), tagged.file_type()) {
            primary.remove_key(ItemKey::EncoderSoftware);
            for encoder in facts.encoders {
                primary.push(TagItem::new(ItemKey::EncoderSoftware, ItemValue::Text(encoder)));
            }
            vendor = Some(facts.vendor);
        }
    }
    let rest = apply_edits(&mut primary, edits);
    match artwork {
        Some(Artwork::Clear) => clear_pictures(&mut primary),
        Some(Artwork::Set { bytes, mime }) => {
            clear_pictures(&mut primary);
            primary.push_picture(
                Picture::unchecked(bytes.clone())
                    .pic_type(PictureType::CoverFront)
                    .mime_type(MimeType::from_str(mime))
                    .build(),
            );
        }
        None => {}
    }

    let mut out = Cursor::new(original.clone());
    save_tag(primary, &rest, vendor.as_deref(), &mut out).map_err(Failure::other)?;
    // the file's other plain-text tags get the same changes, so programs that read them agree (as TagLib did):
    // an old ID3v1 tag at the end of an MP3, a WAV's RIFF INFO list, an AIFF's text chunks. What they have no
    // field for (custom tags, pictures) stays in the main tag only.
    for other in [TagType::Id3v1, TagType::RiffInfo, TagType::AiffText] {
        if other == primary_type {
            continue;
        }
        if let Some(tag) = tagged.tag(other) {
            let mut tag = tag.clone();
            apply_edits(&mut tag, edits);
            save_tag(tag, &Vec::new(), None, &mut out).map_err(Failure::other)?;
        }
    }
    let bytes = out.into_inner();
    if bytes == original {
        return Ok(());
    }
    // the new file must still read as the same kind of song before it takes the old one's place
    let check = Probe::new(Cursor::new(bytes.as_slice()))
        .options(parse_options())
        .guess_file_type()
        .map_err(Failure::io)?;
    if check.file_type() != Some(tagged.file_type()) || check.read().is_err() {
        return Err(Failure::other(
            "Saving would have damaged this file, so it was left as it was",
        ));
    }
    replace_file(&target, &bytes).map_err(Failure::io)
}

/// A file the app may change: there, and not read-only or held shut by another program
fn check_writable(path: &str) -> Result<(), Failure> {
    OpenOptions::new()
        .write(true)
        .open(path)
        .map(drop)
        .map_err(Failure::io)
}

/// A folder a new copy of a song can be made in (writing never changes a song in place): tried with a file of
/// this app's own, removed again at once
fn check_folder_writable(dir: &Path) -> Result<(), Failure> {
    let (temp, file) = new_temp_file(dir).map_err(Failure::io)?;
    drop(file);
    let _ = fs::remove_file(&temp);
    Ok(())
}

/// the same failure for every path that named the song
fn fail_all(failed: &mut Vec<Value>, names: &[String], failure: &Failure) {
    for path in names {
        failed.push(failure.to_json(path));
    }
}

/// What writeSongTagsBatch answers (WriteSongTagsBatchResult)
fn write_batch(
    paths: &[String],
    edits: &Map<String, Value>,
    removed: &[String],
    artwork: Option<ArtworkArg>,
    progress: &(dyn Fn(usize, usize) + Sync),
) -> Value {
    let artwork = match artwork {
        Some(ArtworkArg::Set { data, mime_type }) => match B64.decode(data.as_bytes()) {
            Ok(bytes) if !bytes.is_empty() => Some(Artwork::Set {
                bytes,
                mime: mime_type,
            }),
            _ => return json!({ "error": "The picture could not be read", "success": false }),
        },
        Some(ArtworkArg::Clear) => Some(Artwork::Clear),
        None => None,
    };
    let edits = edit_list(edits, removed);

    // one write per file: a song named twice (a playlist or queue can hold it twice, or two paths lead to it)
    // gets the first naming's result for every naming, and is never written by two workers at once
    let mut songs: Vec<(PathBuf, Vec<String>)> = Vec::new();
    let mut song_of: HashMap<PathBuf, usize> = HashMap::new();
    for path in paths {
        let real = real_path(path);
        match song_of.get(&real) {
            Some(&i) => songs[i].1.push(path.clone()),
            None => {
                song_of.insert(real.clone(), songs.len());
                songs.push((real, vec![path.clone()]));
            }
        }
    }

    let mut failed: Vec<Value> = Vec::new();
    // each folder is tried once
    let mut folders: HashMap<PathBuf, Result<(), Failure>> = HashMap::new();
    let mut writable: Vec<(String, Vec<String>)> = Vec::new();
    for (real, names) in songs {
        let checked = check_writable(&names[0]).and_then(|()| {
            folders
                .entry(folder_of(&real).to_path_buf())
                .or_insert_with_key(|dir| check_folder_writable(dir))
                .clone()
        });
        match checked {
            Ok(()) => writable.push((names[0].clone(), names)),
            Err(failure) => fail_all(&mut failed, &names, &failure),
        }
    }
    let finish = |failed: Vec<Value>| {
        if failed.is_empty() {
            json!({ "success": true })
        } else {
            json!({
                "error": failed[0]["error"].clone(),
                "failedFiles": failed,
                "success": false,
            })
        }
    };
    if writable.is_empty() {
        return json!({
            "error": failed.first().map(|f| f["error"].clone()).unwrap_or(Value::Null),
            "failedFiles": failed,
            "success": false,
        });
    }
    // nothing to change: no file is touched
    if edits.is_empty() && artwork.is_none() {
        return finish(failed);
    }

    let results = run_batch(
        writable.len(),
        WRITE_WORKERS,
        &|| true,
        &|i| write_one(&writable[i].0, &edits, artwork.as_ref()),
        progress,
    );
    for ((path, names), result) in writable.iter().zip(results) {
        if let Some(Err(failure)) = result {
            log::warn!("[Tags] Could not save {path}: {}", failure.error);
            fail_all(&mut failed, names, &failure);
        }
    }
    finish(failed)
}

fn image_mime_from_path(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

fn progress_to(app: &AppHandle) -> impl Fn(usize, usize) + Sync + '_ {
    move |processed, total| {
        crate::bus::emit(
            app,
            "batch-progress",
            json!([{ "processed": processed, "total": total }]),
        );
    }
}

// --- the commands (src/renderer/platform/tauri-api.ts) ---

#[tauri::command]
pub async fn tags_read_batch(app: AppHandle, paths: Vec<String>) -> Value {
    let generation = READ_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let current = move || READ_GENERATION.load(Ordering::SeqCst) == generation;
    tauri::async_runtime::spawn_blocking(move || read_batch(&paths, &current, &progress_to(&app)))
        .await
        .unwrap_or_else(|e| json!({ "artworkKind": "none", "error": e.to_string(), "success": false }))
}

#[tauri::command]
pub fn tags_cancel_read() {
    READ_GENERATION.fetch_add(1, Ordering::SeqCst);
}

#[tauri::command]
pub async fn tags_write_batch(
    app: AppHandle,
    paths: Vec<String>,
    edits: Map<String, Value>,
    removed: Vec<String>,
    artwork: Option<ArtworkArg>,
) -> Value {
    tauri::async_runtime::spawn_blocking(move || {
        write_batch(&paths, &edits, &removed, artwork, &progress_to(&app))
    })
    .await
    .unwrap_or_else(|e| json!({ "error": e.to_string(), "success": false }))
}

#[tauri::command]
pub async fn tags_read_image(path: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || match fs::read(&path) {
        Ok(bytes) => json!({
            "data": B64.encode(bytes),
            "mimeType": image_mime_from_path(&path),
            "success": true,
        }),
        Err(e) => json!({ "error": e.to_string(), "success": false }),
    })
    .await
    .unwrap_or_else(|e| json!({ "error": e.to_string(), "success": false }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;

    static NEXT_DIR: AtomicU32 = AtomicU32::new(0);

    /// a fresh folder for one test, removed when it is dropped
    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let n = NEXT_DIR.fetch_add(1, Ordering::SeqCst);
            let dir = std::env::temp_dir().join(format!("sour-tags-test-{}-{n}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            TestDir(dir)
        }

        fn file(&self, name: &str, bytes: &[u8]) -> String {
            let path = self.0.join(name);
            fs::write(&path, bytes).unwrap();
            path.to_string_lossy().into_owned()
        }

        fn names(&self) -> Vec<String> {
            let mut names: Vec<String> = fs::read_dir(&self.0)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// the FLAC marker and STREAMINFO block (44.1 kHz, stereo, 16 bit)
    fn flac_head(last_block: bool) -> Vec<u8> {
        let mut out = b"fLaC".to_vec();
        out.extend_from_slice(&[if last_block { 0x80 } else { 0x00 }, 0x00, 0x00, 34]);
        out.extend_from_slice(&4096u16.to_be_bytes());
        out.extend_from_slice(&4096u16.to_be_bytes());
        out.extend_from_slice(&[0; 6]);
        let packed: u64 = (44_100u64 << 44) | (1u64 << 41) | (15u64 << 36);
        out.extend_from_slice(&packed.to_be_bytes());
        out.extend_from_slice(&[0; 16]);
        out
    }

    /// bytes standing in for the audio after a FLAC's tags (a real song always has some)
    fn flac_frames() -> Vec<u8> {
        let mut out = vec![0xFF, 0xF8, 0x69, 0x08];
        out.extend_from_slice(&[0; 60]);
        out
    }

    /// a FLAC file with no tags
    fn flac() -> Vec<u8> {
        let mut out = flac_head(true);
        out.extend(flac_frames());
        out
    }

    /// a FLAC file tagged by another program: a vendor string and a title, no ENCODER comment
    fn flac_from_elsewhere() -> Vec<u8> {
        let vendor = b"reference libFLAC 1.4.3 20230623";
        let comment = b"TITLE=Old";
        let mut block = Vec::new();
        block.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
        block.extend_from_slice(vendor);
        block.extend_from_slice(&1u32.to_le_bytes());
        block.extend_from_slice(&(comment.len() as u32).to_le_bytes());
        block.extend_from_slice(comment);
        let mut out = flac_head(false);
        out.push(0x84);
        out.extend_from_slice(&(block.len() as u32).to_be_bytes()[1..]);
        out.extend_from_slice(&block);
        out.extend(flac_frames());
        out
    }

    /// an MP3 of a few silent frames (MPEG-1 layer III, 128 kbit/s, 44.1 kHz)
    fn mp3() -> Vec<u8> {
        let mut out = Vec::new();
        for _ in 0..6 {
            out.extend_from_slice(&[0xFF, 0xFB, 0x90, 0x00]);
            out.extend_from_slice(&[0; 413]);
        }
        out
    }

    /// a WAV with a moment of silence (8 kHz mono 16 bit)
    fn wav() -> Vec<u8> {
        let data = [0u8; 64];
        let mut out = b"RIFF".to_vec();
        out.extend_from_slice(&(4 + 24 + 8 + data.len() as u32).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&8000u32.to_le_bytes());
        out.extend_from_slice(&16000u32.to_le_bytes());
        out.extend_from_slice(&2u16.to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&data);
        out
    }

    /// a WAV tagged the old way only: a RIFF INFO list (title and artist), after the audio
    fn wav_with_info() -> Vec<u8> {
        let mut out = wav();
        let mut list = b"INFO".to_vec();
        for (id, text) in [(b"INAM", &b"Old\0"[..]), (b"IART", &b"Someone\0"[..])] {
            list.extend_from_slice(id);
            list.extend_from_slice(&(text.len() as u32).to_le_bytes());
            list.extend_from_slice(text);
        }
        out.extend_from_slice(b"LIST");
        out.extend_from_slice(&(list.len() as u32).to_le_bytes());
        out.extend_from_slice(&list);
        let riff_size = (out.len() - 8) as u32;
        out[4..8].copy_from_slice(&riff_size.to_le_bytes());
        out
    }

    /// an AIFF with a NAME text chunk (8 kHz mono 16 bit, a moment of silence)
    fn aiff_with_name() -> Vec<u8> {
        fn chunk(chunks: &mut Vec<u8>, id: &[u8; 4], body: &[u8]) {
            chunks.extend_from_slice(id);
            chunks.extend_from_slice(&(body.len() as u32).to_be_bytes());
            chunks.extend_from_slice(body);
        }
        let mut chunks = Vec::new();
        let mut comm = Vec::new();
        comm.extend_from_slice(&1u16.to_be_bytes());
        comm.extend_from_slice(&8u32.to_be_bytes());
        comm.extend_from_slice(&16u16.to_be_bytes());
        // 8000 as an 80-bit float
        comm.extend_from_slice(&[0x40, 0x0B, 0xFA, 0, 0, 0, 0, 0, 0, 0]);
        chunk(&mut chunks, b"COMM", &comm);
        chunk(&mut chunks, b"NAME", b"Old title!");
        chunk(&mut chunks, b"SSND", &[0; 24]);
        let mut out = b"FORM".to_vec();
        out.extend_from_slice(&(4 + chunks.len() as u32).to_be_bytes());
        out.extend_from_slice(b"AIFF");
        out.extend_from_slice(&chunks);
        out
    }

    /// the file's tags of one kind, as lofty reads them
    fn tag_of(path: &str, tag_type: TagType) -> Option<Tag> {
        Probe::open(path)
            .unwrap()
            .options(parse_options())
            .guess_file_type()
            .unwrap()
            .read()
            .unwrap()
            .tag(tag_type)
            .cloned()
    }

    fn text_of(tag: &Option<Tag>, key: ItemKey) -> Option<String> {
        tag.as_ref().and_then(|t| t.get_string(key)).map(str::to_string)
    }

    /// a "picture" with a PNG signature (enough for the tag formats, which do not decode it)
    fn png() -> Vec<u8> {
        let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        out.extend_from_slice(&[7; 40]);
        out
    }

    fn edits(value: Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap()
    }

    fn write(path: &str, change: Value, removed: &[&str], artwork: Option<ArtworkArg>) -> Value {
        let removed: Vec<String> = removed.iter().map(|s| s.to_string()).collect();
        write_batch(&[path.to_string()], &edits(change), &removed, artwork, &|_, _| {})
    }

    // (the tests run side by side, so they do not use the app's one "latest read" number)
    fn read(path: &str) -> Value {
        read_batch(&[path.to_string()], &|| true, &|_, _| {})
    }

    fn set_png() -> Option<ArtworkArg> {
        Some(ArtworkArg::Set {
            data: B64.encode(png()),
            mime_type: "image/png".into(),
        })
    }

    #[test]
    fn names_tags_like_taglib() {
        assert_eq!(tag_name("trackNumber"), "TRACKNUMBER");
        assert_eq!(tag_name("musicbrainzReleaseId"), "MUSICBRAINZ_ALBUMID");
        assert_eq!(tag_name("myTag"), "MYTAG");
        assert_eq!(page_key("MUSICBRAINZ_TRACKID"), "musicbrainzTrackId");
        assert_eq!(page_key("ALBUMARTIST"), "albumArtist");
        assert_eq!(page_key("RELEASETYPE"), "RELEASETYPE");
        assert_eq!(name_of(TagType::Id3v2, ItemKey::UnsyncLyrics), "LYRICS");
        assert_eq!(name_of(TagType::Mp4Ilst, ItemKey::IntegerBpm), "BPM");
        assert_eq!(name_of(TagType::VorbisComments, ItemKey::TrackTotal), "TRACKTOTAL");
        assert_eq!(name_of(TagType::Id3v2, ItemKey::OriginalArtist), "ORIGINALARTIST");
        assert_eq!(keys_named(TagType::VorbisComments, "ORIGINALARTIST"), [ItemKey::OriginalArtist]);
        assert!(keys_named(TagType::Id3v2, "ASIN").is_empty());
        assert_eq!(
            target_key(TagType::Id3v2, "LYRICS", &keys_named(TagType::Id3v2, "LYRICS"), &[]),
            Some(ItemKey::UnsyncLyrics)
        );
        // every name the page knows comes back to the same key
        for (key, name) in PROPERTIES {
            assert_eq!(page_key(name), key);
            assert_eq!(tag_name(key), name);
        }
    }

    #[test]
    fn edits_and_reads_a_flac_file() {
        let dir = TestDir::new();
        let path = dir.file("song.flac", &flac());

        let answer = write(
            &path,
            json!({
                "title": "Hello & Goodbye",
                "artist": ["Ann", "Bo"],
                "trackNumber": "3",
                "lyrics": "la la",
                "MYTAG": "custom",
                "originalArtist": "Someone",
            }),
            &[],
            set_png(),
        );
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        assert_eq!(dir.names(), ["song.flac"], "no temp file left behind");

        let read_back = read(&path);
        assert_eq!(read_back["success"], json!(true), "{read_back}");
        let tags = &read_back["fileTags"][&path];
        assert_eq!(tags["title"], json!("Hello & Goodbye"));
        assert_eq!(tags["artist"], json!(["Ann", "Bo"]));
        assert_eq!(tags["trackNumber"], json!("3"));
        assert_eq!(tags["lyrics"], json!("la la"));
        assert_eq!(tags["MYTAG"], json!("custom"));
        assert_eq!(tags["originalArtist"], json!("Someone"));
        assert_eq!(read_back["multiValueKeys"], json!(["artist"]));
        assert_eq!(read_back["artworkKind"], json!("common"));
        assert_eq!(read_back["artworkMimeType"], json!("image/png"));
        assert_eq!(read_back["artworkData"], json!(B64.encode(png())));
        assert_eq!(read_back["tagSummary"]["title"], json!("Hello & Goodbye"));

        // removing one tag leaves the rest (and the picture) alone
        let answer = write(&path, json!({}), &["MYTAG", "lyrics"], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let tags = read(&path)["fileTags"][&path].clone();
        assert!(tags.get("MYTAG").is_none() && tags.get("lyrics").is_none(), "{tags}");
        assert_eq!(tags["title"], json!("Hello & Goodbye"));
        assert_eq!(read(&path)["artworkKind"], json!("common"));

        // nothing asked for: the file is not touched
        let before = fs::read(&path).unwrap();
        let answer = write(&path, json!({}), &[], None);
        assert_eq!(answer, json!({ "success": true }));
        assert_eq!(fs::read(&path).unwrap(), before);

        let answer = write(&path, json!({}), &[], Some(ArtworkArg::Clear));
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let read_back = read(&path);
        assert_eq!(read_back["artworkKind"], json!("none"));
        assert!(read_back.get("artworkData").is_none());
        assert_eq!(dir.names(), ["song.flac"]);
    }

    #[test]
    fn keeps_the_vorbis_vendor_string_out_of_the_tags() {
        let dir = TestDir::new();
        let path = dir.file("other.flac", &flac_from_elsewhere());
        let tags = read(&path)["fileTags"][&path].clone();
        assert_eq!(tags["title"], json!("Old"), "{tags}");
        assert!(tags.get("ENCODER").is_none(), "{tags}");

        let answer = write(&path, json!({ "title": "New" }), &[], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let mut file = BufReader::new(File::open(&path).unwrap());
        let native = FlacFile::read_from(&mut file, parse_options()).unwrap();
        let comments = native.vorbis_comments().unwrap();
        assert_eq!(comments.vendor(), "reference libFLAC 1.4.3 20230623");
        assert_eq!(comments.get("TITLE"), Some("New"));
        assert_eq!(comments.get("ENCODER"), None);
    }

    #[test]
    fn edits_and_reads_an_mp3_file() {
        let dir = TestDir::new();
        let path = dir.file("song.mp3", &mp3());
        let answer = write(
            &path,
            json!({
                "title": "Tïtle",
                "albumArtist": "Band",
                "trackNumber": "3/12",
                "comment": "nice",
                "asin": "B000TEST",
                "lyrics": "words",
                "bpm": "120",
            }),
            &[],
            set_png(),
        );
        assert_eq!(answer, json!({ "success": true }), "{answer}");

        let read_back = read(&path);
        let tags = &read_back["fileTags"][&path];
        assert_eq!(tags["title"], json!("Tïtle"), "{read_back}");
        assert_eq!(tags["albumArtist"], json!("Band"));
        assert_eq!(tags["trackNumber"], json!("3"));
        assert_eq!(tags["totalTracks"], json!("12"));
        assert_eq!(tags["comment"], json!("nice"));
        assert_eq!(tags["asin"], json!("B000TEST"));
        assert_eq!(tags["lyrics"], json!("words"));
        assert_eq!(tags["bpm"], json!("120"));
        assert_eq!(read_back["artworkKind"], json!("common"));

        let answer = write(&path, json!({ "title": "Again" }), &["asin"], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let tags = read(&path)["fileTags"][&path].clone();
        assert_eq!(tags["title"], json!("Again"));
        assert!(tags.get("asin").is_none(), "{tags}");
        assert_eq!(tags["albumArtist"], json!("Band"));
        assert_eq!(dir.names(), ["song.mp3"]);
    }

    #[test]
    fn edits_a_wav_file_and_compares_files() {
        let dir = TestDir::new();
        let a = dir.file("a.wav", &wav());
        let b = dir.file("b.wav", &wav());
        let answer = write_batch(
            &[a.clone(), b.clone()],
            &edits(json!({ "album": "Same", "title": "A" })),
            &[],
            set_png(),
            &|_, _| {},
        );
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let answer = write(&b, json!({ "title": "B" }), &[], Some(ArtworkArg::Clear));
        assert_eq!(answer, json!({ "success": true }), "{answer}");

        let both = read_batch(&[a.clone(), b.clone()], &|| true, &|_, _| {});
        assert_eq!(both["readCount"], json!(2), "{both}");
        assert_eq!(both["tagSummary"]["album"], json!("Same"));
        assert_eq!(both["tagSummary"]["title"], Value::Null);
        assert_eq!(both["artworkKind"], json!("mixed"));
        assert!(both["fileArtwork"].get(&a).is_some() && both["fileArtwork"].get(&b).is_none());
    }

    #[test]
    fn reports_missing_files() {
        let dir = TestDir::new();
        let missing = dir.0.join("gone.flac").to_string_lossy().into_owned();
        let answer = read(&missing);
        assert_eq!(answer["success"], json!(false));
        assert_eq!(answer["failedFiles"][0]["code"], json!("ENOENT"), "{answer}");
        assert_eq!(answer["failedFiles"][0]["path"], json!(missing));

        let answer = write(&missing, json!({ "title": "x" }), &[], None);
        assert_eq!(answer["success"], json!(false));
        assert_eq!(answer["failedFiles"][0]["code"], json!("ENOENT"), "{answer}");

        let not_audio = dir.file("notes.flac", b"just some text, not a song");
        let answer = write(&not_audio, json!({ "title": "x" }), &[], None);
        assert_eq!(answer["success"], json!(false), "{answer}");
        assert_eq!(fs::read(&not_audio).unwrap(), b"just some text, not a song");
        assert_eq!(dir.names(), ["notes.flac"]);
    }

    #[test]
    fn writes_a_song_named_twice_once() {
        let dir = TestDir::new();
        let path = dir.file("twice.flac", &flac());
        // the same song by another path
        let other = dir.0.join(".").join("twice.flac").to_string_lossy().into_owned();
        let answer = write_batch(
            &[path.clone(), path.clone(), other],
            &edits(json!({ "title": "Once", "artist": ["Ann", "Bo"] })),
            &[],
            set_png(),
            &|_, _| {},
        );
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let tags = read(&path)["fileTags"][&path].clone();
        assert_eq!(tags["title"], json!("Once"), "{tags}");
        assert_eq!(tags["artist"], json!(["Ann", "Bo"]));
        assert_eq!(dir.names(), ["twice.flac"], "no temp file left behind");

        // a song that cannot be written fails under every name it was given
        let missing = dir.0.join("gone.flac").to_string_lossy().into_owned();
        let answer = write_batch(
            &[missing.clone(), missing.clone()],
            &edits(json!({ "title": "x" })),
            &[],
            None,
            &|_, _| {},
        );
        assert_eq!(answer["failedFiles"].as_array().map(Vec::len), Some(2), "{answer}");
        assert_eq!(answer["failedFiles"][1]["code"], json!("ENOENT"));
    }

    #[test]
    fn never_touches_a_file_it_did_not_make() {
        let dir = TestDir::new();
        let path = dir.file("song.flac", &flac());
        // what an older build named its temp file: now someone else's
        let old_temp = format!(".song.flac.sour-tag-{}.tmp", std::process::id());
        dir.file(&old_temp, b"not ours");
        let answer = write(&path, json!({ "title": "Mine" }), &[], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        assert_eq!(fs::read(dir.0.join(&old_temp)).unwrap(), b"not ours");
        let mut expected = vec![old_temp, "song.flac".to_string()];
        expected.sort();
        assert_eq!(dir.names(), expected);
    }

    #[test]
    fn saves_songs_with_long_names() {
        let dir = TestDir::new();
        // 245 bytes: a temp name built from it would pass the 255 most systems allow
        let name = format!("{}.flac", "a".repeat(240));
        let path = dir.file(&name, &flac());
        let answer = write(&path, json!({ "title": "Long" }), &[], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        assert_eq!(read(&path)["fileTags"][&path]["title"], json!("Long"));
        assert_eq!(dir.names(), [name]);
    }

    #[test]
    fn tags_can_shrink_at_the_very_end_of_a_file() {
        // no audio after the tags: lofty before 0.26 cut such a file short when its tags got smaller
        let dir = TestDir::new();
        let path = dir.file("bare.flac", &flac_head(true));
        let long = "x".repeat(3000);
        let answer = write(&path, json!({ "title": long, "comment": long }), &[], set_png());
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let answer = write(&path, json!({ "title": "Short" }), &["comment"], Some(ArtworkArg::Clear));
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let read_back = read(&path);
        assert_eq!(read_back["fileTags"][&path]["title"], json!("Short"), "{read_back}");
        assert!(read_back["fileTags"][&path].get("comment").is_none(), "{read_back}");
        assert_eq!(read_back["artworkKind"], json!("none"));
        let mut file = BufReader::new(File::open(&path).unwrap());
        let native = FlacFile::read_from(&mut file, parse_options()).unwrap();
        assert_eq!(native.vorbis_comments().and_then(|c| c.get("TITLE")), Some("Short"));
    }

    #[test]
    fn updates_a_wavs_riff_info_too() {
        let dir = TestDir::new();
        let path = dir.file("old.wav", &wav_with_info());
        let tags = read(&path)["fileTags"][&path].clone();
        assert_eq!(tags["title"], json!("Old"), "{tags}");

        let answer = write(&path, json!({ "title": "New", "MYTAG": "custom" }), &[], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let info = tag_of(&path, TagType::RiffInfo);
        assert_eq!(text_of(&info, ItemKey::TrackTitle).as_deref(), Some("New"));
        assert_eq!(text_of(&info, ItemKey::TrackArtist).as_deref(), Some("Someone"));
        let id3 = tag_of(&path, TagType::Id3v2);
        assert_eq!(text_of(&id3, ItemKey::TrackTitle).as_deref(), Some("New"));
        let tags = read(&path)["fileTags"][&path].clone();
        assert_eq!(tags["title"], json!("New"), "{tags}");
        assert_eq!(tags["artist"], json!("Someone"));
        assert_eq!(tags["MYTAG"], json!("custom"));
        assert_eq!(dir.names(), ["old.wav"]);
    }

    #[test]
    fn updates_an_aiffs_text_chunks_too() {
        let dir = TestDir::new();
        let path = dir.file("old.aiff", &aiff_with_name());
        assert_eq!(read(&path)["fileTags"][&path]["title"], json!("Old title!"));

        let answer = write(&path, json!({ "title": "New title" }), &[], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let text = tag_of(&path, TagType::AiffText);
        assert_eq!(text_of(&text, ItemKey::TrackTitle).as_deref(), Some("New title"));
        let id3 = tag_of(&path, TagType::Id3v2);
        assert_eq!(text_of(&id3, ItemKey::TrackTitle).as_deref(), Some("New title"));
        assert_eq!(read(&path)["fileTags"][&path]["title"], json!("New title"));
        assert_eq!(dir.names(), ["old.aiff"]);
    }

    #[cfg(unix)]
    #[test]
    fn keeps_the_mode_and_group_and_checks_the_folder() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let dir = TestDir::new();
        let path = dir.file("shared.flac", &flac());
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        let before = fs::metadata(&path).unwrap();
        let answer = write(&path, json!({ "title": "Kept" }), &[], None);
        assert_eq!(answer, json!({ "success": true }), "{answer}");
        let after = fs::metadata(&path).unwrap();
        assert_eq!(after.mode() & 0o7777, 0o640);
        assert_eq!((after.uid(), after.gid()), (before.uid(), before.gid()));

        // a writable song in a folder that is not: a clear "no access" before anything is tried
        fs::set_permissions(&dir.0, fs::Permissions::from_mode(0o555)).unwrap();
        let root = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.0.join("probe"))
            .is_ok();
        if !root {
            let content = fs::read(&path).unwrap();
            let answer = write(&path, json!({ "title": "Nope" }), &[], None);
            assert_eq!(answer["failedFiles"][0]["code"], json!("EACCES"), "{answer}");
            assert_eq!(fs::read(&path).unwrap(), content);
        }
        fs::set_permissions(&dir.0, fs::Permissions::from_mode(0o755)).unwrap();
    }
}
