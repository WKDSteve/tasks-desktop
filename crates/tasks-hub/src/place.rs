//! A place of the page another app of the family asks for: `tasks-desktop open --intent` opens the page at "Paste an
//! intent" (testing-desktop hands a finding over on the clipboard), `open --task <area/slug>` at that task. The link
//! of `open` names the place after the pairing code, `#pair=<code>&intent=1` or `#pair=<code>&task=<id>`; the page
//! reads it as it reads the address of a window a task was detached into (`ui/src/lib/route.ts`). The link only
//! names a form or a view: nothing is written, and the intent itself is never in a link.

/// The longest id of a task a link names.
const MAX_ID: usize = 200;

/// Where the page opens.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    /// "Paste an intent".
    Intent,
    /// The task of this id.
    Task(String),
}

/// `<area>/<slug>`: two plain names (letters, digits, `.`, `_`, `-`), neither beginning with `.` or `-`. Whether
/// the task is there the page finds out; this keeps anything else out of a link and out of an argument list.
fn is_task_id(id: &str) -> bool {
    let plain = |part: &str| {
        !part.is_empty()
            && !part.starts_with(['.', '-'])
            && !part.contains("..")
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    };
    id.len() <= MAX_ID
        && id
            .split_once('/')
            .is_some_and(|(area, slug)| plain(area) && plain(slug))
}

impl Place {
    /// The task `id`.
    ///
    /// # Errors
    ///
    /// `id` is not the id of a task: a text for the person at the terminal.
    pub fn task(id: &str) -> Result<Self, String> {
        if is_task_id(id) {
            Ok(Self::Task(id.to_owned()))
        } else {
            Err(format!(
                "--task must be the id of a task (area/slug of letters, digits, . _ -), not {id:?}"
            ))
        }
    }

    /// The part of the fragment that names the place. An id holds only bytes a fragment carries as they are.
    #[must_use]
    pub fn fragment(&self) -> String {
        match self {
            Self::Intent => "&intent=1".to_owned(),
            Self::Task(id) => format!("&task={id}"),
        }
    }

    /// The place a fragment part names, read back the way [`Place::fragment`] writes it; `None` for anything else.
    #[must_use]
    pub fn read(tail: &str) -> Option<Self> {
        let place = match tail.strip_prefix("task=") {
            Some(id) => Self::task(id).ok()?,
            None if tail == "intent=1" => Self::Intent,
            None => return None,
        };
        (place.fragment() == format!("&{tail}")).then_some(place)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_is_read_back_as_it_was_written_and_nothing_else_is_one() {
        for place in [Place::Intent, Place::task("lib.nvim/fix-it_2").unwrap()] {
            let fragment = place.fragment();
            assert_eq!(Place::read(&fragment[1..]), Some(place));
        }
        for tail in [
            "",
            "intent",
            "intent=2",
            "intent=1&x=1",
            "task=",
            "task=a",
            "task=a/b/c",
            "task=a/b&intent=1",
            "task=../x",
            "task=a/..",
            "task=a/b c",
            "task=a/b%20c",
            "task=a/-rf",
            "task=-a/b",
            "view=list",
        ] {
            assert_eq!(Place::read(tail), None, "{tail:?}");
        }
    }

    #[test]
    fn only_the_id_of_a_task_is_a_task() {
        assert!(Place::task("hub-desktop/hub-apps-verschraenken").is_ok());
        assert!(Place::task(&format!("a/{}", "x".repeat(MAX_ID))).is_err());
        for id in [
            "", "a", "/b", "a/", "a b/c", "a/b#x", "a/b?x", "--task/x", "a/b\n",
        ] {
            assert!(Place::task(id).is_err(), "{id:?}");
        }
    }
}
