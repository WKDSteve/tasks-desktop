//! A vault from a repository of GitHub: the account of `gh`, and a choice from the repository to its folder. What
//! asks GitHub and clones is the kit's (`appkit_hub::github`, which never holds the login); here is what makes the
//! folder a vault: the check of its content, and what follows (the first start keeps it, the dialog Vaults gets its
//! path, as from the folder dialog). A clone takes longer than a request may, so the page starts a choice and asks
//! for its end.

use std::path::{Path, PathBuf};

use appkit_hub::github::{
    Choice, Choices, Github, Problem, Progress, RepoAddress, SignInStep, SignIns, Step,
};
use serde_json::Value;

use super::*;

/// The name of a choice: 16 random bytes as hex digits.
const JOB_NAME: usize = 32;

/// GitHub as this hub asks it, and the choice that runs now.
pub(super) struct GithubVaults {
    github: Github,
    choices: Choices<Value>,
    sign_ins: SignIns,
}

impl GithubVaults {
    pub(super) fn new(github: Github) -> Self {
        Self {
            github,
            choices: Choices::default(),
            sign_ins: SignIns::default(),
        }
    }
}

/// A problem in the form the picker of the kit reads.
fn problem(problem: Problem) -> Value {
    json!({ "problem": problem.word() })
}

/// The app's own word for why a folder was not taken.
fn refused(reason: &str) -> Value {
    json!({ "state": "failed", "problem": "refused", "reason": reason })
}

fn is_a_vault(folder: &Path) -> Result<(), String> {
    if crate::newvault::is_vault(folder) {
        Ok(())
    } else {
        Err("no_vault".to_owned())
    }
}

/// `POST /api/tasks/github_account` `{}`: who is signed in to `gh` and the repositories they can open, or `problem`
/// (one word). GitHub is asked only here and by a choice, so never before the person opened the picker.
pub(super) async fn github_account(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    if let Err(r) = vault_request(&body, &[]) {
        return r;
    }
    let answer = match st.rt().github.clone() {
        None => problem(Problem::NoGh),
        Some(hub) => match hub.github.account().await {
            Ok(account) => json!(account),
            Err(why) => problem(why),
        },
    };
    axum::Json(answer).into_response()
}

/// `POST /api/tasks/github_sign_in` `{ "step": "start" }`, `{ "step": "wait", "job" }` or `{ "step": "stop", "job" }`:
/// let `gh` sign in after a click. What it runs, and that only the one-time code of it is told, is the kit's
/// ([`SignIns`]).
pub(super) async fn github_sign_in(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let Ok(step) = serde_json::from_slice::<SignInStep>(&body) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "step is start, or wait or stop with the job",
        );
    };
    let answer = match st.rt().github.clone() {
        None => problem(Problem::NoGh),
        Some(hub) => hub.sign_ins.answer(&hub.github, step).await,
    };
    axum::Json(answer).into_response()
}

/// `POST /api/tasks/github_choose` `{ "repo", "step" }`: start the way from a repository to its folder and give back
/// the name to ask for its end by (`job`). `step`: `choose`, `existing` (the clone that is there) or `clone`.
pub(super) async fn github_choose(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["repo", "step"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let text = |key: &str| map.get(key).and_then(Value::as_str);
    let (Some(address), Some(step)) = (
        text("repo").and_then(RepoAddress::parse),
        text("step").and_then(Step::parse),
    ) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "repo is <account>/<repo> on github.com, step is choose, existing or clone",
        );
    };
    let rt = st.rt();
    let Some(opener) = rt.opener.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "open_unavailable",
            "this hub cannot show a folder dialog",
        );
    };
    let Some(hub) = rt.github.clone() else {
        return axum::Json(problem(Problem::NoGh)).into_response();
    };
    // A hub without a vault keeps the folder at once; one that reads a vault hands it to the form of the page.
    let first = if rt.setup_required().is_some() {
        match rt.first_start.clone() {
            Some(first) => Some(first),
            None => return super::setup::first_start_unavailable(),
        }
    } else {
        None
    };
    let roots: Vec<PathBuf> = rt
        .snapshot_root
        .iter()
        .map(|root| root.as_ref().clone())
        .collect();
    drop(rt);
    let work = {
        let (hub, st) = (Arc::clone(&hub), Arc::clone(&st));
        async move {
            let pick = move || opener.pick_folder();
            match hub
                .github
                .choose(&address, step, roots, pick, is_a_vault)
                .await
            {
                Choice::Folder(folder) => match first {
                    // On a task of its own: a picker that is closed now ends the choice, not the change of the
                    // settings halfway.
                    Some(first) => tokio::spawn(keep_first(st, first, folder))
                        .await
                        .unwrap_or_else(|_| refused("not_opened")),
                    None => json!({ "state": "done", "path": folder.to_string_lossy() }),
                },
                other => other.answer(),
            }
        }
    };
    match hub.choices.start(work) {
        Ok(job) => axum::Json(json!({ "job": job })).into_response(),
        Err(why) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "github_not_started",
            &why,
        ),
    }
}

/// The vault of the first start. What is missing after it (Neovim) the page asks for itself when it loads again.
async fn keep_first(
    st: Arc<Shared>,
    first: Arc<dyn crate::firststart::FirstStart>,
    folder: PathBuf,
) -> Value {
    let _one_at_a_time = st.switching.lock().await;
    // Asked again under the lock: a second page may have set the vault while the clone ran.
    if st.rt().setup_required().is_none() {
        return refused("has_vault");
    }
    match first.set_vault(folder).await {
        Ok(target) => {
            st.replace_runtime((st.build)(target));
            json!({ "state": "done" })
        }
        Err(why) => {
            eprintln!("note: the repository of GitHub was not taken as the vault: {why}");
            refused("not_opened")
        }
    }
}

/// The `job` of a body, and nothing else in it.
// The error is the answer to send, as in `vault_request`.
#[allow(clippy::result_large_err)]
fn job_of(body: &Bytes) -> Result<String, Response> {
    vault_text(&vault_request(body, &["job"])?, "job", JOB_NAME)
}

/// `POST /api/tasks/github_job` `{ "job" }`: wait up to 15 s for the end of a choice. `state`: `working` (ask
/// again), `done` (with `path` where the page adds the vault itself), `existing` (with `where`), `cancelled`; else
/// `problem`.
pub(super) async fn github_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let job = match job_of(&body) {
        Ok(job) => job,
        Err(r) => return r,
    };
    let Some(hub) = st.rt().github.clone() else {
        return axum::Json(problem(Problem::NoGh)).into_response();
    };
    let answer = match hub.choices.wait(&job).await {
        Progress::Working => json!({ "state": "working" }),
        Progress::Ended(answer) => answer,
        Progress::Unknown => problem(Problem::Failed),
    };
    axum::Json(answer).into_response()
}

/// `POST /api/tasks/github_stop` `{ "job" }`: the person gave the choice up; a clone on its way goes.
pub(super) async fn github_stop(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let job = match job_of(&body) {
        Ok(job) => job,
        Err(r) => return r,
    };
    if let Some(hub) = st.rt().github.clone() {
        hub.choices.stop(&job);
    }
    axum::Json(json!({ "ok": true })).into_response()
}
