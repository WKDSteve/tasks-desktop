//! What a job for an agent says about the model: the recommendation of the task (`model:`, a hint) and the general
//! rule of this machine, the plain words a person wrote ("prefer Opus, no Fable"). The rule lives in the file every
//! tool of the family reads (`lib.nvim.model_rule`): `AI_MODEL_RULE_FILE`, or
//! `<home>/.local/share/ai-family/model-rule.json`. It is only read here, and only its text is passed on.

use std::ffi::OsString;
use std::path::PathBuf;

/// The longest text of a rule, in bytes (as in `lib.nvim.model_rule`).
const MAX_TEXT: usize = 2000;
/// A file longer than this is no rule file.
const MAX_FILE: u64 = 16 * 1024;

/// The general rule as it is now.
#[derive(Debug, PartialEq)]
pub enum Rule {
    None,
    Text(String),
    /// A file is there and cannot be read: not the same as "no rule".
    Unreadable,
}

/// The file of the rule, or `None` when neither the variable nor a home folder names one.
fn path(named: Option<OsString>, home: Option<PathBuf>) -> Option<PathBuf> {
    match named.filter(|n| !n.to_string_lossy().trim().is_empty()) {
        Some(n) => Some(PathBuf::from(n.to_string_lossy().trim())),
        None => home.map(|h| h.join(".local/share/ai-family/model-rule.json")),
    }
}

/// The rule in the file `file`.
pub fn read(file: &std::path::Path) -> Rule {
    let meta = match std::fs::metadata(file) {
        Ok(m) => m,
        Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound) => return Rule::None,
        Err(_) => return Rule::Unreadable,
    };
    if !meta.is_file() || meta.len() > MAX_FILE {
        return Rule::Unreadable;
    }
    let Ok(raw) = std::fs::read_to_string(file) else {
        return Rule::Unreadable;
    };
    let Ok(doc) = serde_json::from_str::<serde_json::Value>(raw.trim_start_matches('\u{feff}'))
    else {
        return Rule::Unreadable;
    };
    match (doc["schema"].as_u64(), doc["text"].as_str()) {
        (Some(1), Some(text)) if text.len() <= MAX_TEXT => match text.trim() {
            "" => Rule::None,
            t => Rule::Text(t.to_owned()),
        },
        _ => Rule::Unreadable,
    }
}

/// The rule of this machine.
pub fn current() -> Rule {
    #[allow(deprecated)]
    let home = std::env::home_dir();
    match path(std::env::var_os("AI_MODEL_RULE_FILE"), home) {
        Some(file) => read(&file),
        None => Rule::None,
    }
}

/// `markdown` with the words about the model at its end; unchanged when there is nothing to say.
pub fn with_note(markdown: String, recommended: Option<&str>, rule: &Rule) -> String {
    let recommended = recommended.map(str::trim).filter(|m| !m.is_empty());
    if recommended.is_none() && *rule == Rule::None {
        return markdown;
    }
    let mut out = markdown.trim_end().to_owned();
    out.push_str("\n\n---\n\n# Which model\n");
    if let Some(model) = recommended {
        let model = model.replace(['\r', '\n'], " ");
        out.push_str(&format!(
            "\nRecommended for this task: {model} (a hint, not a must).\n"
        ));
    }
    match rule {
        Rule::None => {}
        Rule::Text(text) => {
            out.push_str("\nThe general rule of this machine, in the person's own words; apply it:\n\n");
            for line in text.lines() {
                out.push_str("> ");
                out.push_str(line);
                out.push('\n');
            }
        }
        Rule::Unreadable => out.push_str(
            "\nA general rule about models is set on this machine and cannot be read: ask before using a model in the cloud.\n",
        ),
    }
    out
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    #[test]
    fn says_the_recommendation_and_the_rule_and_nothing_without_them() {
        let task = "---\ntitle: T\n---\nBody\n".to_owned();
        assert_eq!(with_note(task.clone(), None, &Rule::None), task);
        assert_eq!(with_note(task.clone(), Some(" "), &Rule::None), task);
        let out = with_note(
            task.clone(),
            Some("opus"),
            &Rule::Text("no Fable\neverything on Sonnet".into()),
        );
        assert!(
            out.starts_with("---\ntitle: T\n---\nBody\n\n---\n\n# Which model\n"),
            "{out}"
        );
        assert!(
            out.contains("Recommended for this task: opus (a hint"),
            "{out}"
        );
        assert!(
            out.contains("> no Fable\n> everything on Sonnet\n"),
            "{out}"
        );
        let broken = with_note(task, None, &Rule::Unreadable);
        assert!(
            broken.contains("cannot be read") && !broken.contains("Recommended"),
            "{broken}"
        );
    }

    #[test]
    fn reads_the_file_of_the_family_and_calls_a_broken_one_unreadable() {
        let dir = Scratch::new("model-rule");
        let file = dir.path().join("model-rule.json");
        assert_eq!(read(&file), Rule::None);
        let put = |text: &str| std::fs::write(&file, text).unwrap();
        put("\u{feff}{\"schema\":1,\"text\":\" prefer Opus \"}");
        assert_eq!(read(&file), Rule::Text("prefer Opus".into()));
        put("{\"schema\":1,\"text\":\"  \"}");
        assert_eq!(read(&file), Rule::None);
        for broken in ["{", "{\"schema\":2,\"text\":\"x\"}", "{\"schema\":1}"] {
            put(broken);
            assert_eq!(read(&file), Rule::Unreadable, "{broken}");
        }
        assert_eq!(read(dir.path()), Rule::Unreadable);
    }

    #[test]
    fn the_variable_names_the_file_and_the_home_folder_is_the_fallback() {
        let home = Some(PathBuf::from("h"));
        assert_eq!(
            path(Some("x.json".into()), home.clone()),
            Some("x.json".into())
        );
        assert_eq!(
            path(Some("  ".into()), home.clone()),
            Some(PathBuf::from("h").join(".local/share/ai-family/model-rule.json"))
        );
        assert_eq!(path(None, None), None);
    }
}
