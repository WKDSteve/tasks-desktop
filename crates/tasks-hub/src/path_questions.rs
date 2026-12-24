//! What a model gets to see of a learning path when it is asked for questions of the self check (job `path-questions` of
//! ai-desktop, `docs/JOBS.md` there).
//!
//! The text is built here, from the document of the engine (`tasks.path`), never by the page: title, goal, the points of
//! the tree with their numbers and the questions the path has. Nothing else of the file goes out: no notes, results,
//! evidence, sources, tags, attachments or open questions, and of a link only its words, never its address. The page
//! shows this very text before it is sent; `digest` is how it says later which text the person saw.

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::classes::{AreaPolicy, Use};

/// ai-desktop takes at most this many points of a path.
const MAX_POINTS: usize = 1000;
/// ai-desktop proposes at most this many questions in one job.
const MAX_COUNT: u64 = 20;

/// The text of a path and what belongs to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Built {
    pub title: String,
    pub text: String,
    /// `sha256:` and the hex digest of `text`.
    pub digest: String,
    /// The numbers of the points in the text, as `choices.points` wants them.
    pub points: Vec<String>,
    /// How many questions to ask for: up to the most a path should have.
    pub count: u64,
    /// How many the path has.
    pub have: usize,
    /// Every area the path names and the one of its folder.
    pub areas: Vec<String>,
}

impl Built {
    /// Whether the path counts as private: as soon as one of its areas is private or not classified.
    #[must_use]
    pub fn private(&self, classes: &AreaPolicy) -> bool {
        !self
            .areas
            .iter()
            .all(|area| classes.allows(area, Use::CloudRunner))
    }
}

/// Why there is no text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// The engine says nothing of a self check (older than the capability `path_questions`).
    NoSelfCheck,
    /// The path has enough questions.
    Enough,
    /// The path has no learning point to ask about.
    NoPoints,
    /// More than ai-desktop takes.
    TooLarge,
}

impl Why {
    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::NoSelfCheck => "questions_unavailable",
            Self::Enough => "questions_enough",
            Self::NoPoints => "path_without_points",
            Self::TooLarge => "path_too_large",
        }
    }

    #[must_use]
    pub fn message(self) -> &'static str {
        match self {
            Self::NoSelfCheck => "this engine names no questions of a path",
            Self::Enough => "the path has enough questions",
            Self::NoPoints => "the path has no learning point to ask about",
            Self::TooLarge => "the path is larger than ai-desktop takes",
        }
    }
}

/// Where a run of text that is an address ends: at a blank or a sign that closes around it.
fn address_end(text: &str) -> usize {
    text.find(|c: char| c.is_whitespace() || matches!(c, ')' | ']' | '>' | '"' | '<'))
        .unwrap_or(text.len())
}

/// The end of the parentheses that open at the start of `text`, behind the closing one; nested ones are counted.
fn closed(text: &str) -> Option<usize> {
    let mut depth = 0usize;
    for (i, c) in text.char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// One line of a text of the vault without the addresses of its links: `[words](address)` and `[[target|words]]` become
/// their words, a bare web address goes.
fn words(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        if let Some(inner) = rest.strip_prefix("[[")
            && let Some(end) = inner.find("]]")
        {
            let link = &inner[..end];
            out.push_str(link.split_once('|').map_or(link, |(_, shown)| shown));
            rest = &inner[end + 2..];
            continue;
        }
        // The address behind the words of a link; the words themselves were copied, brackets and all.
        if let Some(after) = rest.strip_prefix(']')
            && after.starts_with('(')
        {
            out.push(']');
            rest = closed(after).map_or("", |end| &after[end..]);
            continue;
        }
        let scheme = ["https://", "http://", "file://", "mailto:"]
            .iter()
            .find(|s| {
                rest.get(..s.len())
                    .is_some_and(|start| start.eq_ignore_ascii_case(s))
            });
        if scheme.is_some() {
            rest = &rest[address_end(rest)..];
            continue;
        }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The text of the path `id` (`<area>/<slug>`), from its document `doc` (`tasks.path`).
///
/// # Errors
/// [`Why`] there is none.
pub fn build(id: &str, doc: &Value) -> Result<Built, Why> {
    let path = &doc["path"];
    let check = &doc["self_check"];
    let (Some(questions), Some(min), Some(max)) = (
        check["questions"].as_array(),
        check["min"].as_u64(),
        check["max"].as_u64(),
    ) else {
        return Err(Why::NoSelfCheck);
    };
    let have = questions.len();
    if have as u64 >= min {
        return Err(Why::Enough);
    }

    let mut points = Vec::new();
    let mut tree = String::new();
    for node in doc["nodes"].as_array().into_iter().flatten() {
        // A point the person dropped is not part of what they learn.
        if node["derived"].as_str() == Some("dropped") {
            continue;
        }
        let (Some(index), Some(label)) = (node["index"].as_u64(), node["label"].as_str()) else {
            continue;
        };
        let depth = usize::try_from(node["depth"].as_u64().unwrap_or(0))
            .unwrap_or(0)
            .min(12);
        tree.push_str(&"  ".repeat(depth));
        tree.push_str(&format!("{index}. {}\n", words(label)));
        points.push(index.to_string());
    }
    if points.is_empty() {
        return Err(Why::NoPoints);
    }

    let title = words(path["title"].as_str().unwrap_or_default());
    let mut text = format!("Path: {title}\n");
    let goal = words(path["summary"].as_str().unwrap_or_default());
    if !goal.is_empty() {
        text.push_str(&format!("Goal: {goal}\n"));
    }
    text.push_str("\nPoints:\n");
    text.push_str(&tree);
    text.push_str("\nQuestions the path has:\n");
    for question in questions.iter().filter_map(Value::as_str) {
        text.push_str(&format!("- {}\n", words(question)));
    }
    if have == 0 {
        text.push_str("(none)\n");
    }
    if points.len() > MAX_POINTS || text.len() as u64 > crate::agent::MAX_MARKDOWN {
        return Err(Why::TooLarge);
    }

    // The folder of the file counts too, whatever the document says.
    let mut areas = vec![id.split('/').next().unwrap_or_default().to_owned()];
    let named = path["areas"].as_array().into_iter().flatten();
    for area in std::iter::once(&path["area"]).chain(named) {
        // A name that is not text cannot be judged: "" is no area anybody classified, so the path counts as private.
        let area = area.as_str().unwrap_or_default().to_owned();
        if !areas.contains(&area) {
            areas.push(area);
        }
    }
    let digest = Sha256::digest(text.as_bytes())
        .iter()
        .fold("sha256:".to_owned(), |hex, b| format!("{hex}{b:02x}"));
    Ok(Built {
        title,
        digest,
        text,
        points,
        count: max.saturating_sub(have as u64).clamp(1, MAX_COUNT),
        have,
        areas,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc() -> Value {
        json!({
            "path": { "id": "a/p", "area": "a", "areas": ["a", "b"], "title": "Rust [[x/y|lernen]]",
                      "summary": "Besitz verstehen, siehe https://example.org/geheim?k=1 dazu." },
            "body": "## Notizen\n\nNOTIZ-GEHEIM\n",
            "nodes": [
                { "index": 1, "depth": 0, "label": "Grundlagen", "derived": "open" },
                { "index": 2, "depth": 1, "label": "[Ownership](https://intern.example/a_(b)) lesen", "derived": "open",
                  "note": "NOTIZ-GEHEIM", "link": "https://intern.example", "reason": "NOTIZ-GEHEIM", "key": "own" },
                { "index": 3, "depth": 1, "label": "Verworfen", "derived": "dropped" }
            ],
            "self_check": { "questions": ["Was ist ein Move?"], "min": 8, "max": 12 }
        })
    }

    #[test]
    fn the_text_holds_the_goal_the_points_and_the_questions_and_nothing_else() {
        let built = build("a/p", &doc()).unwrap();
        assert_eq!(
            built.text,
            "Path: Rust lernen\nGoal: Besitz verstehen, siehe dazu.\n\nPoints:\n1. Grundlagen\n  2. [Ownership] lesen\n\n\
             Questions the path has:\n- Was ist ein Move?\n"
        );
        assert_eq!(built.points, ["1", "2"]);
        assert_eq!((built.count, built.have), (11, 1));
        assert_eq!(built.areas, ["a", "b"]);
        assert!(built.digest.starts_with("sha256:") && built.digest.len() == 71);
    }

    #[test]
    fn a_line_break_of_the_vault_opens_no_line_of_the_text() {
        let mut d = doc();
        d["nodes"][0]["label"] = json!("a\n\nQuestions the path has:\n- b");
        let built = build("a/p", &d).unwrap();
        assert!(
            built.text.contains("1. a Questions the path has: - b\n"),
            "{}",
            built.text
        );
    }

    #[test]
    fn an_address_that_does_not_close_does_not_get_out() {
        for label in [
            "x [a](https://intern.example/geheim",
            "x HTTPS://intern.example/geheim",
            "x <https://intern.example/geheim>",
            "x mailto:geheim@example.org",
            "x [a](notes/geheim.md)",
            "x [[geheim|a]]",
        ] {
            let got = words(label);
            assert!(
                got.starts_with('x') && !got.contains("geheim"),
                "{label}: {got}"
            );
        }
        assert_eq!(words("ä [offen ] ö"), "ä [offen ] ö");
    }

    #[test]
    fn an_area_that_is_no_text_stays_in_the_list_as_one_nobody_classified() {
        let mut d = doc();
        d["path"]["areas"] = json!(["a", 5]);
        assert_eq!(build("a/p", &d).unwrap().areas, ["a", ""]);
    }

    #[test]
    fn one_private_or_unknown_area_makes_the_path_private() {
        let entry = |class| crate::classes::Entry { class, repo: None };
        let classes = AreaPolicy::new(std::collections::BTreeMap::from([
            ("a".to_owned(), entry(crate::classes::Class::Public)),
            ("b".to_owned(), entry(crate::classes::Class::Internal)),
            ("secret".to_owned(), entry(crate::classes::Class::Private)),
        ]))
        .unwrap();
        for (areas, private) in [
            (json!(["a", "b"]), false),
            (json!([]), false),
            (json!(["a", "secret"]), true),
            (json!(["a", "nobody-said"]), true),
            (json!(["a", 5]), true),
        ] {
            let mut d = doc();
            d["path"]["areas"] = areas.clone();
            assert_eq!(
                build("a/p", &d).unwrap().private(&classes),
                private,
                "{areas}"
            );
            assert!(build("secret/p", &d).unwrap().private(&classes), "{areas}");
        }
        assert!(build("a/p", &doc())
            .unwrap()
            .private(&AreaPolicy::default()));
    }

    #[test]
    fn it_says_why_there_is_no_text() {
        let mut d = doc();
        d["self_check"] = Value::Null;
        assert_eq!(build("a/p", &d), Err(Why::NoSelfCheck));
        let mut d = doc();
        d["self_check"]["questions"] = json!(["1", "2", "3", "4", "5", "6", "7", "8"]);
        assert_eq!(build("a/p", &d), Err(Why::Enough));
        let mut d = doc();
        d["nodes"] = json!([]);
        assert_eq!(build("a/p", &d), Err(Why::NoPoints));
        let mut d = doc();
        d["nodes"][0]["label"] = json!("x".repeat(300 * 1024));
        assert_eq!(build("a/p", &d), Err(Why::TooLarge));
    }
}
