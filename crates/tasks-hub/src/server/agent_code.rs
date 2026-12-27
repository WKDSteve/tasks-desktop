//! Files of repositories a task names, handed to a **local** model of ai-desktop together with the task.
//!
//! - `POST /api/tasks/agent_files` `{ "id" }`: the files the task names, each with whether it may go along and why not,
//!   and the local models. Nothing is sent anywhere.
//! - `POST /api/tasks/agent_code` `{ "id", "model", "files": [{ "repo", "file", "sha256" }] }`: hand the task and the chosen
//!   files over. The hub finds, checks and reads each file anew; one that is not what the person saw (`sha256`) stops it.
//! - `POST /api/tasks/agent_code_result` `{ "job" }`: where the job stands, and the answer once it is there.
//! - `POST /api/tasks/agent_code_drop` `{ "job" }`: put the job away (the person closed the dialog).
//!
//! The rule of this route is stricter than the one of `agent`: text of a repository goes to a model on this machine or
//! nowhere. The hub names the model (one ai-desktop lists as local) and sends the job as `private`, so ai-desktop holds it
//! when the model turns out not to be local; the hub then puts the job away and says so. It never asks for a yes, and no
//! route of the hub gives one for such a job. The answer of the model was made from untrusted text: it is shown as plain
//! text and written nowhere. When it is there the job is put away, so the text of the files does not stay in ai-desktop.

use std::collections::HashSet;
use std::path::Path;

use super::*;
use crate::agent::LocalModel;
use crate::repo_text::{self, Named, Text, Why};
use crate::repos::status::{Tool, Tools};

/// The ids of the jobs `agent_code` sent and nobody put away yet.
pub(super) type CodeJobs = Arc<std::sync::Mutex<HashSet<String>>>;

/// The body of `agent_code`: twelve files with long names and their digests.
pub(super) const MAX_ASK: usize = 16 * 1024;
/// The most of an answer the page gets, in bytes.
const MAX_ANSWER: usize = 64 * 1024;
/// ai-desktop takes a request of at most 320 KiB; escaped as JSON a text grows.
const MAX_REQUEST: usize = 320 * 1024;

/// What the engine says of the task: its file, title, area, and the files it names.
struct Asked {
    title: String,
    area: String,
    file: String,
    named: Vec<Named>,
    /// The model the task recommends (`model:`), a hint.
    model: Option<String>,
}

#[allow(clippy::result_large_err)]
async fn ask_task(st: &Shared, id: &str) -> Result<Asked, Response> {
    let reply = ask(st, Calls::Task, Some(&json!({ "id": id }))).await?;
    let doc: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    let entry = &doc["task"];
    let Some(file) = entry["file"].as_str() else {
        return Err(error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine named no file for this task",
        ));
    };
    let refs: Vec<String> = entry["refs"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|r| r.as_str().map(str::to_owned))
        .collect();
    Ok(Asked {
        title: entry["title"]
            .as_str()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or(id)
            .to_owned(),
        area: entry["area"]
            .as_str()
            .or_else(|| id.split('/').next())
            .unwrap_or_default()
            .to_owned(),
        file: file.to_owned(),
        named: repo_text::named(doc["body"].as_str().unwrap_or_default(), &refs),
        model: entry["model"].as_str().map(str::to_owned),
    })
}

/// A file the task names that is there, and what came of reading it.
struct Looked {
    repo: String,
    file: String,
    text: Result<Text, Why>,
}

/// Whether the checkout in `folder` is one of the work whatever its folder is called: by the address of a remote (a
/// clone), or by the repository it belongs to (a worktree). When git cannot be asked or does not answer, the answer is
/// yes; a folder that is in no repository has neither.
async fn of_work(tools: &dyn Tools, folder: &Path) -> bool {
    for (n, args) in repo_text::WORK_QUESTIONS.into_iter().enumerate() {
        // Ok says that git ran, not that it could answer.
        let Ok(said) = tools.ask(Tool::Git, args, folder).await else {
            return true;
        };
        match said.code {
            Some(0) if repo_text::names_the_work(&said.stdout) => return true,
            Some(0) => {}
            // `config --get-regexp`: there is no remote.
            Some(1) if n == 0 => {}
            // `rev-parse` outside of any repository.
            Some(128) if n == 1 && !folder.ancestors().any(|d| d.join(".git").exists()) => {}
            _ => return true,
        }
    }
    false
}

/// Whether git tracks `real` in the repo in `folder`. Without git, or when it does not answer: no. What is not tracked
/// is ignored or was never meant to be shared; `core.fsmonitor` is off, since a repo may name a program there.
async fn tracked(tools: &dyn Tools, folder: &Path, real: &str) -> bool {
    let args = [
        "-c",
        "core.fsmonitor=false",
        "--literal-pathspecs",
        "ls-files",
        "--error-unmatch",
        "--",
        real,
    ];
    matches!(tools.ask(Tool::Git, &args, folder).await, Ok(said) if said.code == Some(0))
}

/// Read what the task names; a name nothing here is called by is left out (a ref may be a task, a commit, a word). A
/// file of the vault of this hub is none of a repository.
async fn look(st: &Shared, asked: &Asked) -> Vec<Looked> {
    let rt = st.rt();
    let Some(root) = rt.snapshot_root.clone() else {
        return Vec::new();
    };
    let area_repo = rt
        .classes
        .repo_of(&asked.area)
        .unwrap_or(&asked.area)
        .to_owned();
    let vault = rt.vault.clone();
    let tools = rt.repo_status.as_ref().map(|s| s.tools());
    // The text of the task goes along with the files: of a vault of the work nothing goes at all.
    let vault_of_work = match (&vault, &tools) {
        (Some(vault), Some(tools)) => repo_text::of_work(vault) || of_work(&**tools, vault).await,
        _ => false,
    };
    let named = asked.named.clone();
    let base = Arc::clone(&root);
    let mut found = tokio::task::spawn_blocking(move || {
        let vault = vault.and_then(|v| v.canonicalize().ok());
        let mut found: Vec<Looked> = Vec::new();
        for one in &named {
            let Some((repo, file)) = repo_text::place(&base, &area_repo, one) else {
                continue;
            };
            let folder = base.join(&repo);
            if folder.canonicalize().is_ok_and(|f| Some(f) == vault)
                || found.iter().any(|l| l.repo == repo && l.file == file)
            {
                continue;
            }
            let text = if vault_of_work {
                Err(Why::Work)
            } else {
                repo_text::read(&folder, &file)
            };
            found.push(Looked { repo, file, text });
        }
        found
    })
    .await
    .unwrap_or_default();
    for one in &mut found {
        if let Ok(text) = &one.text {
            let folder = root.join(&one.repo);
            let refused = match &tools {
                Some(tools) if of_work(&**tools, &folder).await => Some(Why::Work),
                Some(tools) if tracked(&**tools, &folder, &text.real).await => None,
                Some(_) | None => Some(Why::Untracked),
            };
            if let Some(why) = refused {
                one.text = Err(why);
            }
        }
    }
    found
}

#[allow(clippy::result_large_err)]
fn task_id(map: &serde_json::Map<String, serde_json::Value>) -> Result<String, Response> {
    let id = vault_text(map, "id", 200)?;
    if valid_task_id(&id) {
        Ok(id)
    } else {
        Err(error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        ))
    }
}

#[allow(clippy::result_large_err)]
fn intake_of(st: &Shared) -> Result<Arc<dyn crate::agent::JobIntake>, Response> {
    st.rt().agent.clone().ok_or_else(|| {
        error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        )
    })
}

/// `POST /api/tasks/agent_files`: see the module.
pub(super) async fn files(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["id"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match task_id(&map) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let intake = match intake_of(&st) {
        Ok(i) => i,
        Err(r) => return r,
    };
    let asked = match ask_task(&st, &id).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    let list: Vec<serde_json::Value> = look(&st, &asked)
        .await
        .into_iter()
        .map(|one| match one.text {
            Ok(text) => json!({
                "repo": one.repo, "file": one.file, "ok": true,
                "bytes": text.bytes, "sha256": text.sha256,
            }),
            Err(why) => {
                json!({ "repo": one.repo, "file": one.file, "ok": false, "why": why.word() })
            }
        })
        .collect();
    // Without a file that may go there is no need to ask for the models.
    let models = if list.iter().any(|f| f["ok"] == true) {
        intake.models().await
    } else {
        Ok(Vec::new())
    };
    match models {
        Ok(models) => axum::Json(json!({ "files": list, "models": models })).into_response(),
        Err(refusal) => axum::Json(json!({
            "files": list, "models": [], "models_error": refusal.message(),
        }))
        .into_response(),
    }
}

/// A file as the page chose it.
struct Chosen {
    repo: String,
    file: String,
    sha256: String,
}

fn chosen(map: &serde_json::Map<String, serde_json::Value>) -> Option<Vec<Chosen>> {
    let list = map.get("files")?.as_array()?;
    if list.is_empty() || list.len() > repo_text::MAX_FILES {
        return None;
    }
    list.iter()
        .map(|one| {
            let one = one.as_object().filter(|o| o.len() == 3)?;
            let text = |key: &str| one.get(key)?.as_str().map(str::to_owned);
            Some(Chosen {
                repo: text("repo")?,
                file: text("file")?,
                sha256: text("sha256")?,
            })
        })
        .collect()
}

/// `POST /api/tasks/agent_code`: see the module.
pub(super) async fn send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["id", "model", "files"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let (id, model) = match (task_id(&map), vault_text(&map, "model", 200)) {
        (Ok(id), Ok(model)) => (id, model),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    let Some(wanted) = chosen(&map) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_files",
            "files: 1 to 12 of { repo, file, sha256 }",
        );
    };
    let intake = match intake_of(&st) {
        Ok(i) => i,
        Err(r) => return r,
    };
    let Some(vault) = st.rt().vault.clone() else {
        return engine_unavailable(&st);
    };
    let asked = match ask_task(&st, &id).await {
        Ok(a) => a,
        Err(r) => return r,
    };
    // Found, checked and read anew; only what the task names now can be chosen.
    let mut there = look(&st, &asked).await;
    let mut texts: Vec<(String, Text)> = Vec::new();
    for one in wanted {
        let at = there
            .iter()
            .position(|l| l.repo == one.repo && l.file == one.file);
        let name = format!("{}/{}", one.repo, one.file);
        match at.map(|at| there.swap_remove(at).text) {
            Some(Ok(text)) if text.sha256 == one.sha256 => texts.push((one.repo, text)),
            Some(Ok(_)) => {
                return error_body(
                    StatusCode::CONFLICT,
                    "file_changed",
                    &format!("{name} changed since you looked; nothing was sent"),
                );
            }
            Some(Err(_)) | None => {
                return error_body(
                    StatusCode::CONFLICT,
                    "file_refused",
                    "a chosen file may not go along (any more); nothing was sent",
                );
            }
        }
    }
    match intake.models().await {
        Ok(models) if models.iter().any(|m: &LocalModel| m.id == model) => {}
        Ok(_) => return not_local(),
        Err(refusal) => return agent_refusal(&refusal),
    }
    let task = match crate::editor::file_in_vault(&vault, &asked.file) {
        Ok(file) => {
            tokio::task::spawn_blocking(move || {
                let size = std::fs::metadata(&file).ok()?.len();
                (size <= crate::agent::MAX_MARKDOWN)
                    .then(|| std::fs::read_to_string(&file).ok())
                    .flatten()
            })
            .await
        }
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "agent_refused", why),
    };
    let Ok(Some(task)) = task else {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "task_unreadable",
            "the task file cannot be read as text of at most 256 KiB",
        );
    };
    let task =
        crate::model_rule::with_note(task, asked.model.as_deref(), &crate::model_rule::current());
    let job = crate::agent::Job {
        source: crate::agent::SOURCE.to_owned(),
        task_id: id,
        title: asked.title,
        markdown: repo_text::material(&task, &texts),
        vault: vault.to_string_lossy().replace('\\', "/"),
        area: asked.area,
        mode: "run".to_owned(),
        kind: "handoff".to_owned(),
        // Whatever the class of the area: ai-desktop gives a private job to a local model only.
        private: true,
        choices: None,
        image: None,
        model: Some(model),
    };
    let weight = serde_json::to_string(&job).map_or(usize::MAX, |t| t.len());
    if job.markdown.len() as u64 > crate::agent::MAX_MARKDOWN || weight > MAX_REQUEST {
        return error_body(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_much",
            "the task and the chosen files are more than ai-desktop takes at once (256 KiB); choose fewer",
        );
    }
    let answer = match intake.send(&job).await {
        Ok(answer) => answer,
        Err(refusal) => return agent_refusal(&refusal),
    };
    if answer.status == "running" && answer.private {
        st.rt()
            .code_jobs
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(answer.job_id.clone());
        return (
            StatusCode::CREATED,
            axum::Json(json!({ "job_id": answer.job_id, "status": answer.status })),
        )
            .into_response();
    }
    // It does not run: held, since the model is not local after all, or waiting behind two others. Either way it must
    // not stand in the dashboard, where one click would send it to another model.
    if let Err(refusal) = intake.discard(&answer.job_id).await {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "job_left",
            &format!(
                "the job {} was not started, and could not be put away in ai-desktop: {}",
                answer.job_id,
                refusal.message()
            ),
        );
    }
    if answer.status == "prefilled" {
        return error_body(
            StatusCode::CONFLICT,
            "agent_busy",
            "ai-desktop runs two jobs already; nothing was sent to a model, try again later",
        );
    }
    not_local()
}

fn not_local() -> Response {
    error_body(
        StatusCode::CONFLICT,
        "model_not_local",
        "the model does not run on this machine; text of a repository goes to a local model only, nothing was sent",
    )
}

/// A text of ai-desktop as the page may show it: no control and no invisible character, at most `max` bytes, cut at a
/// character. The second value says whether something was cut.
fn shown(text: &str, max: usize) -> (String, bool) {
    let mut out = String::new();
    for c in text.chars().filter(|c| !repo_text::refused_char(*c)) {
        if out.len() + c.len_utf8() > max {
            return (out, true);
        }
        out.push(c);
    }
    (out, false)
}

/// The job the page names, if this hub sent it with text of a repository.
#[allow(clippy::result_large_err)]
fn own(st: &Shared, body: &Bytes) -> Result<String, Response> {
    let map = vault_request(body, &["job"])?;
    let job = vault_text(&map, "job", 64)?;
    let rt = st.rt();
    let jobs = rt
        .code_jobs
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if jobs.contains(&job) {
        Ok(job)
    } else {
        Err(error_body(
            StatusCode::NOT_FOUND,
            "not_own_job",
            "this hub knows no such job",
        ))
    }
}

/// Put the job away in ai-desktop and forget it; kept on the list when ai-desktop did not take it.
async fn put_away(st: &Shared, intake: &dyn crate::agent::JobIntake, job: &str) -> bool {
    let gone = intake.discard(job).await.is_ok();
    if gone {
        st.rt()
            .code_jobs
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(job);
    }
    gone
}

/// `POST /api/tasks/agent_code_result`: see the module.
pub(super) async fn result(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let (job, intake) = match (own(&st, &body), intake_of(&st)) {
        (Ok(job), Ok(intake)) => (job, intake),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    let doc = match intake.job(&job).await {
        Ok(doc) => doc,
        Err(refusal) => return agent_refusal(&refusal),
    };
    let status = doc["status"].as_str().unwrap_or_default().to_owned();
    if status == "running" {
        return axum::Json(json!({ "status": status })).into_response();
    }
    // Over, whichever way: the text of the files goes with the job. A job that waits for a yes now gets none.
    let left = !put_away(&st, &*intake, &job).await;
    if status == "done" {
        let (answer, cut) = shown(doc["output"].as_str().unwrap_or_default(), MAX_ANSWER);
        let cut = cut || doc["output_truncated"] == true;
        return axum::Json(json!({ "status": "done", "answer": answer, "cut": cut, "left": left }))
            .into_response();
    }
    let (error, _) = shown(doc["error"].as_str().unwrap_or(&status), 300);
    axum::Json(json!({ "status": "failed", "error": error, "left": left })).into_response()
}

/// `POST /api/tasks/agent_code_drop`: see the module.
pub(super) async fn drop_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let (job, intake) = match (own(&st, &body), intake_of(&st)) {
        (Ok(job), Ok(intake)) => (job, intake),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    if put_away(&st, &*intake, &job).await {
        axum::Json(json!({ "ok": true })).into_response()
    } else {
        error_body(
            StatusCode::BAD_GATEWAY,
            "job_left",
            "ai-desktop did not put the job away; look into its dashboard",
        )
    }
}

#[cfg(test)]
mod tests {
    /// Git that answers the first question with `remotes` and the second with `home`.
    struct Answers {
        remotes: Option<i32>,
        home: Option<i32>,
    }

    impl super::Tools for Answers {
        fn ask<'a>(
            &'a self,
            _tool: super::Tool,
            args: &'a [&'a str],
            _cwd: &'a std::path::Path,
        ) -> appkit_hub::BoxFuture<
            'a,
            Result<crate::repos::status::Said, crate::repos::status::Silent>,
        > {
            let code = if args[0] == "config" {
                self.remotes
            } else {
                self.home
            };
            Box::pin(async move {
                Ok(crate::repos::status::Said {
                    code,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            })
        }
    }

    #[tokio::test]
    async fn a_question_git_could_not_answer_counts_as_work() {
        let dir = std::env::temp_dir().join(format!("agent-code-work-{}", std::process::id()));
        let repo = dir.join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let plain = dir.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        let asked = async |remotes, home, folder: &std::path::Path| {
            super::of_work(&Answers { remotes, home }, folder).await
        };
        assert!(!asked(Some(0), Some(0), &repo).await);
        assert!(!asked(Some(1), Some(0), &repo).await, "no remote");
        for (remotes, home) in [
            (Some(128), Some(0)),
            (None, Some(0)),
            (Some(0), Some(128)),
            (Some(0), None),
            (Some(0), Some(1)),
        ] {
            assert!(asked(remotes, home, &repo).await, "{remotes:?} {home:?}");
        }
        // A folder in no repository has neither a remote nor a home.
        assert!(!asked(Some(1), Some(128), &plain).await);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    use super::*;

    #[test]
    fn an_answer_is_plain_text_of_a_limited_length() {
        let hidden = char::from_u32(0x202e).unwrap();
        assert_eq!(
            shown(&format!("a{hidden}b\u{7}\nc\t"), 100),
            ("ab\nc\t".to_owned(), false)
        );
        // Cut at a character, never inside one.
        let wide = "\u{e4}".repeat(4);
        assert_eq!(shown(&wide, 5), ("\u{e4}".repeat(2), true));
    }
}
