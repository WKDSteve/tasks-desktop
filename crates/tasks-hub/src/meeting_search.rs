//! Full-text search over the meetings: title, minutes, result and recap, and the words of a text transcript.
//!
//! The engine hands over the text of the meeting files (`meeting_bodies`, capability of the same name) and names the
//! transcript of each; the transcript itself is read here, by the rules of `GET meeting/transcript`
//! ([`transcript_source`]: a file directly below the meeting's own `assets/transcripts/`, a text, at most 4 MiB). The
//! index is the kit's, asked through [`Source`], which joins the two texts.
//!
//! Unlike the index of the tasks it is brought up to date when it is asked, not in the background: only when the state
//! of the vault moved on or a transcript changed on the disk (no document of the engine follows the text of one), so a
//! change of a task costs no question to the engine while nobody searches.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use serde_json::Value;

use crate::engine::{CallFuture, Calls, Engine, EngineError, Method, Reply};
use crate::meetings::{plain_relative, read_at_most, transcript_source, MAX_TRANSCRIPT_BYTES};
use crate::search::{Outcome, Query, SearchIndex, Status};

/// The most text held of meetings and transcripts; beyond it the rest is not searched and the answer says so.
const MAX_BYTES: usize = 32 * 1024 * 1024;
/// How long a search waits for the texts; after that it answers `building`, and the reading goes on.
const PATIENCE: Duration = Duration::from_millis(1500);

/// Size and time of change of a transcript; `None`: no such file.
type Stamp = Option<(u64, Option<SystemTime>)>;

/// What a hit shows of its meeting.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Head {
    pub title: String,
    pub date: Option<String>,
}

#[derive(Default)]
struct Seen {
    heads: HashMap<String, Head>,
    /// Every place a meeting names for a transcript below its folder, also one without a file yet.
    stamps: Vec<(PathBuf, Stamp)>,
}

/// The engine with the transcripts joined to the text of the meetings.
struct Source {
    inner: Arc<dyn Engine>,
    vault: PathBuf,
    seen: Arc<Mutex<Seen>>,
}

/// The meetings that hold a query.
#[derive(Debug)]
pub struct Found {
    pub status: Status,
    pub outcome: Option<Outcome>,
    pub heads: HashMap<String, Head>,
}

pub struct MeetingSearch {
    index: Arc<SearchIndex>,
    seen: Arc<Mutex<Seen>>,
    /// The state of the vault the index was read from; held while it is read.
    read: Arc<tokio::sync::Mutex<Option<String>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn stamp(path: &Path) -> Stamp {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()))
}

/// Where a meeting says its transcript is, when that is a path below its folder: watched for a change, not read.
fn named_place(vault: &Path, item: &Value) -> Option<PathBuf> {
    let file = item["file"].as_str().filter(|f| plain_relative(f))?;
    let rel = item["transcript"].as_str().filter(|p| plain_relative(p))?;
    Some(vault.join(file).parent()?.join(rel))
}

/// The words of a transcript: of a `.vtt` or `.srt` without its header, notes, cue names, times and tags (the speaker of
/// `<v Name>` among them); another text as it is.
fn spoken(path: &Path, text: &str) -> String {
    let text = text.trim_start_matches('\u{feff}');
    let subtitles = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("vtt") || e.eq_ignore_ascii_case("srt"));
    if !subtitles {
        return text.to_owned();
    }
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let mut out = String::new();
    for block in lines.split(|l| l.is_empty()) {
        let time = block.iter().position(|l| l.contains("-->"));
        // A block without a time is the header, a note, a style or a region; what is before the time is the cue's name.
        let Some(time) = time else { continue };
        for line in &block[time + 1..] {
            out.push_str(&untagged(line));
            out.push('\n');
        }
    }
    out
}

/// A line of a cue without its tags (`<v Name>`, `</v>`, `<i>`, `<00:00:01.000>`); a `<` that opens none stays.
fn untagged(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let opens = after.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '/');
        match after.find('>') {
            Some(end) if opens => rest = &after[end + 1..],
            _ => {
                out.push('<');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

/// A page of `meeting_bodies` with the title before each text and the words of its transcript after it; what was seen
/// on the way goes to `seen`.
fn joined(vault: &Path, seen: &Mutex<Seen>, text: &str) -> Result<String, String> {
    let mut doc: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let first = doc["offset"].as_u64().unwrap_or(0) == 0;
    let mut heads = Vec::new();
    let mut stamps = Vec::new();
    for item in doc["items"].as_array_mut().into_iter().flatten() {
        let Some(id) = item["id"].as_str().map(str::to_owned) else {
            continue;
        };
        let title = item["title"].as_str().unwrap_or_default().to_owned();
        let mut body = format!("{title}\n{}", item["body"].as_str().unwrap_or_default());
        // The stamp first: a transcript that changes while it is read is read again on the next search.
        if let Some(place) = named_place(vault, item) {
            let stamp = stamp(&place);
            stamps.push((place, stamp));
        }
        let words = transcript_source(vault, item).and_then(|path| {
            let bytes = read_at_most(&path, MAX_TRANSCRIPT_BYTES)?;
            Some(spoken(&path, &String::from_utf8_lossy(&bytes)))
        });
        if let Some(words) = words {
            body.push('\n');
            body.push_str(&words);
        }
        item["body"] = Value::String(body);
        let date = item["date"].as_str().map(str::to_owned);
        heads.push((id, Head { title, date }));
    }
    let mut seen = lock(seen);
    if first {
        *seen = Seen::default();
    }
    seen.heads.extend(heads);
    seen.stamps.extend(stamps);
    drop(seen);
    Ok(doc.to_string())
}

impl Engine for Source {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            let reply = self.inner.call(method, params).await?;
            let (vault, seen) = (self.vault.clone(), Arc::clone(&self.seen));
            let text = tokio::task::spawn_blocking(move || joined(&vault, &seen, &reply.text))
                .await
                .map_err(|e| EngineError::Protocol(e.to_string()))?
                .map_err(EngineError::Protocol)?;
            Ok(Reply {
                kind: reply.kind,
                text,
            })
        })
    }
}

impl MeetingSearch {
    #[must_use]
    pub fn new(engine: Arc<dyn Engine>, vault: PathBuf) -> Arc<Self> {
        let seen = Arc::new(Mutex::new(Seen::default()));
        let source = Source {
            inner: engine,
            vault,
            seen: Arc::clone(&seen),
        };
        Arc::new(Self {
            index: SearchIndex::with_limit(Arc::new(source), Calls::MeetingBodies, MAX_BYTES),
            seen,
            read: Arc::new(tokio::sync::Mutex::new(None)),
        })
    }

    /// The transcripts are those the index was read with.
    fn unchanged(&self) -> bool {
        let stamps = lock(&self.seen).stamps.clone();
        stamps.iter().all(|(path, was)| stamp(path) == *was)
    }

    /// Read the texts again when the vault (`rev`) or a transcript is another than the index was read from.
    async fn follow(self: Arc<Self>, rev: Option<String>) {
        let mut read = self.read.lock().await;
        if rev.is_some() && *read == rev {
            let this = Arc::clone(&self);
            if tokio::task::spawn_blocking(move || this.unchanged())
                .await
                .unwrap_or(false)
            {
                return;
            }
        }
        *read = None;
        match self.index.build().await {
            Ok(()) => *read = rev,
            Err(e) => eprintln!("meeting search: {e}"),
        }
    }

    /// The meetings that hold every word of `query` in the state `rev` of the vault. The reading runs on when the caller
    /// goes away (a page drops the search of each letter typed): the kit's index is never left half read.
    pub async fn search(
        self: &Arc<Self>,
        rev: Option<String>,
        query: &Query,
        limit: usize,
    ) -> Found {
        let reading = tokio::spawn(Arc::clone(self).follow(rev));
        let late = tokio::time::timeout(PATIENCE, reading).await.is_err();
        let status = match self.index.status() {
            // An older text is no answer to this state: the page asks again.
            Status::Ready { .. } if late => Status::Building,
            status => status,
        };
        let outcome = match status {
            Status::Ready { .. } => self.index.search(query, limit),
            _ => None,
        };
        let heads = {
            let seen = lock(&self.seen);
            outcome
                .iter()
                .flat_map(|o| &o.hits)
                .filter_map(|h| Some((h.id.clone(), seen.heads.get(&h.id)?.clone())))
                .collect()
        };
        Found {
            status,
            outcome,
            heads,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn a_transcript_is_its_words_without_times_names_and_tags() {
        let vtt = "\u{feff}WEBVTT Kind: captions\n\nNOTE a remark\nof two lines\n\nintro-7\n00:00:01.000 --> 00:00:03.000 align:start\n<v Ada Byron>We ship <i>it</i> &amp; rest</v>\n\n00:00:04.000 --> 00:00:05.000\n1 < 2 stays\n";
        assert_eq!(
            spoken(Path::new("a.VTT"), vtt),
            "We ship it & rest\n1 < 2 stays\n"
        );
        let srt = "1\r\n00:00:01,000 --> 00:00:03,000\r\nHello there\r\nsecond line\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\nBye\r\n";
        assert_eq!(
            spoken(Path::new("a.srt"), srt),
            "Hello there\nsecond line\nBye\n"
        );
        assert_eq!(
            spoken(Path::new("a.txt"), "10 --> 20\n<v X>"),
            "10 --> 20\n<v X>"
        );
    }

    /// An engine that hands over one page of meetings the test sets.
    struct Fake {
        items: Mutex<Value>,
        calls: AtomicUsize,
    }

    impl Engine for Fake {
        fn call<'a>(&'a self, method: Method, _: Option<&'a Value>) -> CallFuture<'a> {
            Box::pin(async move {
                assert_eq!(method, Calls::MeetingBodies);
                self.calls.fetch_add(1, Ordering::SeqCst);
                Ok(Reply {
                    kind: "tasks.meeting_bodies".to_owned(),
                    text:
                        json!({ "rev": "rev:1", "offset": 0, "items": lock(&self.items).clone() })
                            .to_string(),
                })
            })
        }
    }

    fn vault(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("meeting-search-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("a/MEETINGS/call/assets/transcripts")).unwrap();
        std::fs::write(dir.join("a/MEETINGS/call/call.md"), "x").unwrap();
        dir
    }

    fn item(transcript: &str) -> Value {
        json!({ "id": "a/call", "etag": "sha256:1", "title": "The Call", "date": "2026-12-01",
            "file": "a/MEETINGS/call/call.md", "folder": true, "transcript": transcript, "body": "minutes" })
    }

    async fn ids(s: &Arc<MeetingSearch>, rev: &str, words: &str) -> Vec<String> {
        let query = Query::parse(words).unwrap();
        let found = s.search(Some(rev.to_owned()), &query, 20).await;
        assert!(matches!(found.status, Status::Ready { .. }), "{found:?}");
        found
            .outcome
            .unwrap()
            .hits
            .into_iter()
            .map(|h| h.id)
            .collect()
    }

    #[tokio::test]
    async fn a_meeting_is_found_by_title_text_and_transcript_and_a_changed_transcript_is_read_again(
    ) {
        let dir = vault("follow");
        let file = dir.join("a/MEETINGS/call/assets/transcripts/t.vtt");
        let engine = Arc::new(Fake {
            items: Mutex::new(json!([item("assets/transcripts/t.vtt")])),
            calls: AtomicUsize::new(0),
        });
        let s = MeetingSearch::new(Arc::clone(&engine) as Arc<dyn Engine>, dir.clone());
        assert_eq!(ids(&s, "r1", "the call minutes").await, ["a/call"]);
        assert!(ids(&s, "r1", "spokenword").await.is_empty());
        assert_eq!(
            engine.calls.load(Ordering::SeqCst),
            1,
            "one state is read once"
        );

        // The transcript comes later, then changes: the state of the vault is the same.
        std::fs::write(&file, "WEBVTT\n\n00:01.000 --> 00:02.000\nspokenword\n").unwrap();
        assert_eq!(ids(&s, "r1", "spokenword").await, ["a/call"]);
        assert!(
            ids(&s, "r1", "webvtt").await.is_empty(),
            "the header is no word"
        );
        assert_eq!(engine.calls.load(Ordering::SeqCst), 2);
        std::fs::write(
            &file,
            "WEBVTT\n\n00:01.000 --> 00:02.000\nanotherword here\n",
        )
        .unwrap();
        assert!(ids(&s, "r1", "spokenword").await.is_empty());
        assert_eq!(ids(&s, "r1", "anotherword").await, ["a/call"]);

        // Another state of the vault: read again, with the head of the hit.
        lock(&engine.items)[0]["title"] = json!("Renamed");
        let query = Query::parse("renamed").unwrap();
        let found = s.search(Some("r2".to_owned()), &query, 20).await;
        assert_eq!(
            found.heads["a/call"],
            Head {
                title: "Renamed".to_owned(),
                date: Some("2026-12-01".to_owned())
            }
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_transcript_the_page_may_not_read_is_not_searched() {
        let dir = vault("rules");
        let below = dir.join("a/MEETINGS/call/assets/transcripts");
        let words = "spokenword";
        std::fs::write(below.join("t.docx"), words).unwrap();
        std::fs::write(dir.join("a/MEETINGS/call/outside.txt"), words).unwrap();
        std::fs::write(
            below.join("large.txt"),
            format!("{words} {}", "x".repeat(4 * 1024 * 1024)),
        )
        .unwrap();
        std::fs::write(below.join("ok.txt"), words).unwrap();
        for (transcript, found) in [
            ("assets/transcripts/t.docx", false),
            ("assets/transcripts/../../outside.txt", false),
            ("outside.txt", false),
            ("https://example.invalid/t.txt", false),
            ("assets/transcripts/large.txt", false),
            ("assets/transcripts/ok.txt", true),
        ] {
            let engine = Arc::new(Fake {
                items: Mutex::new(json!([item(transcript)])),
                calls: AtomicUsize::new(0),
            });
            let s = MeetingSearch::new(engine, dir.clone());
            assert_eq!(
                !ids(&s, "r1", words).await.is_empty(),
                found,
                "{transcript}"
            );
            assert_eq!(ids(&s, "r1", "minutes").await, ["a/call"], "{transcript}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
