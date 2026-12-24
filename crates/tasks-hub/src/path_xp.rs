//! What a model gets to see of a learning path when it is asked what its points are worth and for rewards of its levels
//! (job `path-xp` of ai-desktop, `docs/JOBS.md` there).
//!
//! Built here as the text for questions is (`crate::path_questions`): title, goal, the points with their numbers, the XP
//! and planned hours they have, their notes, and the levels. How hard a point is stands in its note, so unlike there the
//! notes go out, without the results a person wrote into them and without the addresses of links. The page shows this
//! very text before it is sent.

use serde_json::{json, Value};

use crate::path_questions::{head, point_line, words, Built, Why};

/// The most characters of a note that go out: enough to judge a point by.
const MAX_NOTE: usize = 400;

/// The parts of an exercise beside its result (`LABELS` in `exercise.lua` of the engine), in lower case.
const PARTS: [&str; 3] = ["aufgabe", "fertig, wenn", "nachweis"];

/// Whether a line of a note opens a part of an exercise (`**Nachweis:** …`), and whether it is the one of the result.
/// Another bold word with a colon opens none: a person may write one into their result, and it stays part of that.
fn part(line: &str) -> Option<bool> {
    let line = line.trim_start_matches([' ', '\t', '>']);
    let (name, _) = line.strip_prefix("**")?.split_once(":**")?;
    let name = name.trim().to_ascii_lowercase();
    (name == "ergebnis" || PARTS.contains(&name.as_str())).then_some(name == "ergebnis")
}

/// A note on one line, without the result of an exercise (what the person wrote when they ticked it off).
fn note(text: &str) -> String {
    let mut result = false;
    let kept: Vec<&str> = text
        .lines()
        .filter(|line| {
            result = part(line).unwrap_or(result);
            !result
        })
        .collect();
    let line = words(&kept.join("\n"));
    if line.chars().count() <= MAX_NOTE {
        return line;
    }
    line.chars().take(MAX_NOTE).chain(['…']).collect()
}

/// A number of the document as written, without a needless fraction.
fn number(value: &Value) -> Option<String> {
    value.as_f64().map(|n| n.to_string())
}

/// What a level is reached by, as the text says it.
fn level_line(level: &Value) -> Option<String> {
    let line = match level["kind"].as_str()? {
        "done" => "done: the whole path".to_owned(),
        kind => {
            let unit = if kind == "percent" { "%" } else { "XP" };
            format!(
                "{}: {} {unit}",
                level["ref"].as_str()?,
                level["threshold"].as_u64()?
            )
        }
    };
    let text = |key: &str| words(level[key].as_str().unwrap_or_default());
    let (name, reward) = (text("name"), text("reward"));
    let mut out = line;
    if !name.is_empty() {
        out.push_str(&format!(", {name}"));
    }
    if !reward.is_empty() {
        out.push_str(&format!(" (reward now: {reward})"));
    }
    Some(out)
}

/// The text of the path `id` (`<area>/<slug>`), from its document `doc` (`tasks.path`). Values are asked for the points
/// that carry their own XP (a parent has the sum of its children, a point that became a task the XP of the task) and for
/// the levels whose reward is not granted yet; levels with a problem are left alone, the engine writes none of those.
///
/// # Errors
/// [`Why`] there is none.
pub fn build(id: &str, doc: &Value) -> Result<Built, Why> {
    let path = &doc["path"];
    let mut points = Vec::new();
    let mut tree = String::new();
    for node in doc["nodes"].as_array().into_iter().flatten() {
        let Some((index, line, indent)) = point_line(node) else {
            continue;
        };
        tree.push_str(&line);
        if let Some(xp) = node["xp"].as_u64() {
            tree.push_str(&format!(" [{xp} XP]"));
        }
        if let (Some(min), Some(max)) = (number(&node["h"]["min"]), number(&node["h"]["max"])) {
            let hours = if min == max {
                min
            } else {
                format!("{min}-{max}")
            };
            tree.push_str(&format!(" [{hours} h]"));
        }
        tree.push('\n');
        let note = note(node["note"].as_str().unwrap_or_default());
        if !note.is_empty() {
            tree.push_str(&format!("{indent}   Note: {note}\n"));
        }
        let own = node["children"].as_u64() == Some(0) && node["promoted"].is_null();
        if own {
            points.push(index.to_string());
        }
    }

    let mut levels = Vec::new();
    let mut lines = String::new();
    let sound = doc["level_problems"].as_array().is_none_or(Vec::is_empty);
    for level in doc["levels"].as_array().into_iter().flatten() {
        let Some(line) = level_line(level).filter(|_| sound) else {
            continue;
        };
        lines.push_str(&line);
        lines.push('\n');
        if level["given"].as_bool() == Some(false) {
            levels.extend(level["ref"].as_str().map(str::to_owned));
        }
    }
    if points.is_empty() && levels.is_empty() {
        return Err(Why::NoPoints);
    }

    let mut text = head(path);
    text.push_str("\nPoints:\n");
    text.push_str(&tree);
    if !lines.is_empty() {
        text.push_str("\nLevels:\n");
        text.push_str(&lines);
    }
    let facts = json!({ "points": points.len(), "levels": levels.len() });
    let count = points.len();
    let choices = json!({ "points": points, "levels": levels });
    Built::of(id, path, text, count, choices, facts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Value {
        json!({
            "path": { "id": "a/p", "area": "a", "areas": ["a", "b"], "title": "Rust", "summary": "Besitz verstehen." },
            "body": "## Notizen\n\nGEHEIM\n",
            "nodes": [
                { "index": 1, "depth": 0, "children": 4, "label": "Grundlagen", "derived": "partial" },
                { "index": 2, "depth": 1, "children": 0, "label": "[Buch](https://intern.example/GEHEIM)", "derived": "learned",
                  "xp": 30, "xp_from": "point", "h": { "min": 8, "max": 10.5 }, "reason": "GEHEIM",
                  "note": "Kapitel 4\nsiehe https://intern.example/GEHEIM dazu" },
                { "index": 3, "depth": 1, "children": 0, "label": "Aufgabe", "derived": "open", "h": { "min": 2, "max": 2 },
                  "note": "> **Aufgabe:** Baue es.\n> **Ergebnis:** GEHEIM\n> noch GEHEIM\n> **Nachweis:** Ein Link." },
                { "index": 4, "depth": 1, "children": 0, "label": "Task", "derived": "open", "promoted": "a/t", "xp": 60, "xp_from": "task" },
                { "index": 5, "depth": 1, "children": 0, "label": "GEHEIM verworfen", "derived": "dropped" }
            ],
            "levels": [
                { "ref": "1", "number": 1, "kind": "xp", "threshold": 30, "name": "Start", "reward": "Eis", "given": true },
                { "ref": "2", "number": 2, "kind": "percent", "threshold": 50, "badge": "assets/badges/GEHEIM.png", "given": false },
                { "ref": "done", "kind": "done", "reward": "Kino", "given": false }
            ]
        })
    }

    #[test]
    fn the_text_holds_what_a_point_is_judged_by_and_no_result_and_no_address() {
        let built = build("a/p", &doc()).unwrap();
        assert_eq!(
            built.text,
            "Path: Rust\nGoal: Besitz verstehen.\n\nPoints:\n\
             1. Grundlagen\n  \
             2. [Buch] [30 XP] [8-10.5 h]\n     Note: Kapitel 4 siehe dazu\n  \
             3. Aufgabe [2 h]\n     Note: > **Aufgabe:** Baue es. > **Nachweis:** Ein Link.\n  \
             4. Task [60 XP]\n\n\
             Levels:\n1: 30 XP, Start (reward now: Eis)\n2: 50 %\ndone: the whole path (reward now: Kino)\n"
        );
        assert!(!built.text.contains("GEHEIM"));
        // A parent, a point that is a task and a reward that is granted keep what they have.
        assert_eq!(
            built.choices,
            json!({ "points": ["2", "3"], "levels": ["2", "done"] })
        );
        assert_eq!(built.facts, json!({ "points": 2, "levels": 2 }));
        assert_eq!(built.areas, ["a", "b"]);
    }

    #[test]
    fn rewards_are_asked_for_only_with_levels_the_engine_can_write() {
        let mut d = doc();
        d["levels"] = Value::Null;
        let built = build("a/p", &d).unwrap();
        assert_eq!(built.choices["levels"], json!([]));
        assert!(!built.text.contains("Levels:"), "{}", built.text);

        let mut d = doc();
        d["level_problems"] = json!([{ "code": "level-order", "line": 9 }]);
        assert_eq!(build("a/p", &d).unwrap().choices["levels"], json!([]));
    }

    #[test]
    fn a_line_break_of_the_vault_opens_no_line_of_the_text() {
        let mut d = doc();
        d["nodes"][1]["note"] = json!("a\n\nLevels:\n1: 5 XP");
        d["levels"][1]["name"] = json!("b\nLevels:");
        let text = build("a/p", &d).unwrap().text;
        assert!(text.contains("Note: a Levels: 1: 5 XP\n"), "{text}");
        assert!(text.contains("2: 50 %, b Levels:\n"), "{text}");
    }

    #[test]
    fn a_long_note_is_cut_and_a_result_in_any_spelling_stays_here() {
        assert_eq!(note(&"ä".repeat(MAX_NOTE)).chars().count(), MAX_NOTE);
        let long = note(&"ä".repeat(MAX_NOTE + 1));
        assert!(long.ends_with('…') && long.chars().count() == MAX_NOTE + 1);
        for text in [
            "a\n**Ergebnis:** x",
            "a\n  > **ERGEBNIS:** x\n  > x",
            "a\r\n**Ergebnis:**\r\nx",
            "a\n**Ergebnis:** x\n**Fazit:** x",
        ] {
            assert_eq!(note(text), "a", "{text}");
        }
        assert_eq!(
            note("**Hinweis:** a\n**Ergebnis:** x\n**fertig, wenn:** b"),
            "**Hinweis:** a **fertig, wenn:** b"
        );
    }

    #[test]
    fn a_path_without_a_point_or_level_of_its_own_has_no_text() {
        let mut d = doc();
        d["nodes"] = json!([{ "index": 1, "depth": 0, "children": 0, "label": "T", "derived": "open", "promoted": "a/t" }]);
        assert!(build("a/p", &d).is_ok(), "the levels are left");
        d["levels"] = json!([]);
        assert_eq!(build("a/p", &d), Err(Why::NoPoints));
    }
}
