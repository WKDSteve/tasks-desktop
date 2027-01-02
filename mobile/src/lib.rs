//! The shell of tasks mobile: the Android app around the phone page of tasks-mobile (its build `--mode shell`). The
//! page asks over the bridge; the shell holds what the page must not: the way to the hub, the device keys (Android
//! Keystore, through appkit's plugin) and the session (in memory). Every request of the page is a route of the app
//! (`/api/tasks/...`); the shell adds the address, the origin, the session and the limits. No answer is kept on the
//! phone: the page does not show a kept copy, so none is written.
//!
//! | command | what |
//! |---|---|
//! | `phone_state` | paired or not, whether this phone can confirm a start, the id of the hub (no secret) |
//! | `clipboard_text` | the text of the clipboard, to paste a pairing link |
//! | `phone_scan` | the text of a QR code (`null` when the person went back) |
//! | `phone_pair` | pair with the hub of a link of `tasks-hub open --phone` |
//! | `phone_forget` | remove the pairing and both keys from the phone |
//! | `link_fetch` | one `GET` or `POST` of a route of the app |
//! | `link_trigger` | a start the phone confirms behind its lock |
//! | `github_token`, `github_token_save`, `github_token_forget` | the token the page loads a vault from GitHub with (sealed) |
//! | `update_state`, `update_opened`, `update_auto`, `update_told` | the installed version; looking by itself (off at first) |
//! | `update_look`, `update_load`, `update_stop`, `update_allow`, `update_install` | the steps of an update, each by a tap |
//!
//! The one request the page makes by itself goes to `api.github.com`, for a vault out of a repository (the vault part,
//! `ui/src/web/phone.ts`); the policy of `tauri.conf.json` names no other address.

mod token;
mod update;

use std::path::Path;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use appkit_mobile::link::{
    self, AppRoutes, BoxFuture, Limits, Link, LinkError, Method, NetError, SignError, Signer,
};
use appkit_mobile::state::{Paired, StateFile};
use appkit_mobile::update::Package;
use appkit_mobile::way::{self, PairLink};
use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder as PluginBuilder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_appkit::{PackageFacts, Platform};
use tokio::sync::Mutex;

use token::Tokens;
use update::{Phone, UpdateState, Updater};

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// The app the link is for: its hub says `tasks-desktop` in `hello`, its routes are below `/api/tasks/`.
fn routes() -> AppRoutes {
    AppRoutes::new("tasks-desktop", "tasks")
}

/// The aliases of the two device keys in the Keystore.
const LOGIN_KEY: &str = "tasks-mobile-login";
const TRIGGER_KEY: &str = "tasks-mobile-trigger";

/// The link of `tasks-hub open --phone` (`https://<pc>/m/#pair=<code>`, the one the browser's page takes) or the link
/// of the kit (`https://<pc>/#appkit-pair=1&app=tasks&code=<code>`). Both are judged by the kit's parser: a tailnet
/// name or a loopback port, a code of 32 hex digits, nothing else.
fn pair_link(text: &str) -> Option<PairLink> {
    let text = text.trim();
    if let Some(found) = way::parse_pair_link(text) {
        return Some(found);
    }
    if text.len() > way::MAX_PAIR_LINK {
        return None;
    }
    let (base, code) = text.split_once("/m/#pair=")?;
    way::parse_pair_link(&format!("{base}/#appkit-pair=1&app=tasks&code={code}"))
}

/// A failure as the page reads it: one word (`appkit-ui/mobile`, `LinkFailure`).
#[derive(Debug, Serialize)]
pub struct Failure {
    kind: &'static str,
}

fn failure(kind: &'static str) -> Failure {
    Failure { kind }
}

impl From<LinkError> for Failure {
    fn from(e: LinkError) -> Self {
        failure(match e {
            LinkError::Net(NetError::Unreachable(_)) => "unreachable",
            LinkError::Net(NetError::AnswerLost) => "answer_lost",
            LinkError::Net(NetError::TooLarge) => "too_large",
            LinkError::Unpaired => "unpaired",
            LinkError::OtherHub => "other_hub",
            LinkError::NotAllowed => "not_allowed",
            LinkError::Sign(SignError::Cancelled) => "cancelled",
            LinkError::Sign(SignError::Gone) => "no_confirm",
            LinkError::OtherApp => "other_app",
            LinkError::Refused { .. } => "refused",
            // which side needs an update: the app ("update needed") or the hub on the PC
            LinkError::AppTooOld => "app_too_old",
            LinkError::HubTooOld => "hub_too_old",
            _ => "failed",
        })
    }
}

// ── the keys ────────────────────────────────────────────────────────────────

/// A device key of the platform: the Android Keystore through appkit's plugin; on a desktop (the preview of a
/// developer) a key in memory that ends with the app.
struct DeviceKey<R: Runtime> {
    app: AppHandle<R>,
    alias: &'static str,
    /// Signs only after the biometrics or the device lock (the trigger key).
    user_auth: bool,
    #[cfg(not(target_os = "android"))]
    soft: Arc<link::SoftwareSigner>,
}

impl<R: Runtime> DeviceKey<R> {
    fn new(app: &AppHandle<R>, alias: &'static str, user_auth: bool) -> Self {
        Self {
            app: app.clone(),
            alias,
            user_auth,
            #[cfg(not(target_os = "android"))]
            soft: Arc::new(link::SoftwareSigner::random()),
        }
    }
}

#[cfg(target_os = "android")]
fn sign_error(word: &str) -> SignError {
    match word {
        "cancelled" => SignError::Cancelled,
        "gone" => SignError::Gone,
        "no_lock" => SignError::Failed("no_lock"),
        _ => SignError::Failed("failed"),
    }
}

impl<R: Runtime> Signer for DeviceKey<R> {
    fn public_key(&self) -> BoxFuture<'_, Result<String, SignError>> {
        #[cfg(not(target_os = "android"))]
        {
            self.soft.public_key()
        }
        #[cfg(target_os = "android")]
        {
            let app = self.app.clone();
            let (alias, auth) = (self.alias, self.user_auth);
            Box::pin(async move {
                tauri::async_runtime::spawn_blocking(move || {
                    let platform = app.state::<tauri_plugin_appkit::Platform<R>>();
                    platform
                        .public_key(alias, auth)
                        .map_err(|r| sign_error(&r.0))
                })
                .await
                .unwrap_or(Err(SignError::Failed("failed")))
            })
        }
    }

    fn sign<'a>(&'a self, message: &'a [u8]) -> BoxFuture<'a, Result<String, SignError>> {
        #[cfg(not(target_os = "android"))]
        {
            let _ = (&self.app, self.user_auth, self.alias);
            self.soft.sign(message)
        }
        #[cfg(target_os = "android")]
        {
            let app = self.app.clone();
            let (alias, auth) = (self.alias, self.user_auth);
            let message = message.to_vec();
            Box::pin(async move {
                tauri::async_runtime::spawn_blocking(move || {
                    let platform = app.state::<tauri_plugin_appkit::Platform<R>>();
                    platform
                        .sign(alias, &message, auth, "tasks", "Start the test sheets")
                        .map_err(|r| sign_error(&r.0))
                })
                .await
                .unwrap_or(Err(SignError::Failed("failed")))
            })
        }
    }
}

/// What the page may know of the pairing; never a key, a token or the code. The id of the hub is what the page keeps
/// its data apart by.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PhoneState {
    paired: bool,
    confirm: bool,
    hub: Option<String>,
}

struct Shell {
    state_file: StateFile,
    transport: Arc<dyn link::Transport>,
    link: Mutex<Option<Arc<Link>>>,
    /// There when this phone could make the key that confirms a start (it has a screen lock).
    confirm_file: std::path::PathBuf,
}

fn state_of(hub: Option<String>, confirm: bool) -> PhoneState {
    PhoneState {
        paired: hub.is_some(),
        confirm: hub.is_some() && confirm,
        hub,
    }
}

/// The word of a failed `link_fetch`. The page sends a write again only when the request never left. A login that did
/// not come about sent nothing: an update or a refusal keeps its own word (the page says it), the rest is
/// `not_allowed`, where it would else read `failed`, which counts as sent.
fn fetch_failure(e: LinkError) -> Failure {
    match e {
        LinkError::OtherApp | LinkError::BadReply => failure("not_allowed"),
        LinkError::Sign(SignError::Gone | SignError::Failed(_)) => failure("not_allowed"),
        other => Failure::from(other),
    }
}

/// The word of a failed `link_trigger`. What ends before the start is sent is never "unknown whether it started": the
/// kit gives these errors only for the login and the signature. A network error stays what it is.
fn trigger_failure(e: LinkError) -> Failure {
    match e {
        LinkError::OtherApp | LinkError::BadReply | LinkError::Sign(SignError::Failed(_)) => {
            failure("refused")
        }
        other => Failure::from(other),
    }
}

/// The link of the kept pairing, made once.
async fn link_of<R: Runtime>(app: &AppHandle<R>, shell: &Shell) -> Result<Arc<Link>, Failure> {
    let mut slot = shell.link.lock().await;
    if let Some(link) = slot.as_ref() {
        return Ok(Arc::clone(link));
    }
    let paired = shell
        .state_file
        .load()
        .map_err(|_| failure("failed"))?
        .ok_or_else(|| failure("unpaired"))?;
    let made = Arc::new(
        Link::new(
            Arc::clone(&shell.transport),
            Arc::new(DeviceKey::new(app, LOGIN_KEY, false)),
            routes(),
            paired,
            Limits::default(),
        )
        .with_confirm(Some(Arc::new(DeviceKey::new(app, TRIGGER_KEY, true)))),
    );
    *slot = Some(Arc::clone(&made));
    Ok(made)
}

#[tauri::command]
async fn phone_state(shell: State<'_, Shell>) -> Result<PhoneState, Failure> {
    let paired: Option<Paired> = shell.state_file.load().map_err(|_| failure("failed"))?;
    Ok(state_of(
        paired.map(|p| p.hub),
        shell.confirm_file.is_file(),
    ))
}

#[tauri::command]
async fn phone_scan<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, Failure> {
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<tauri_plugin_appkit::Platform<R>>()
                .scan_qr()
                .map_err(|_| failure("failed"))
        })
        .await
        .unwrap_or(Err(failure("failed")))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(failure("unsupported"))
    }
}

#[derive(Deserialize)]
struct PairRequest {
    link: String,
    name: String,
}

#[tauri::command]
async fn phone_pair<R: Runtime>(
    app: AppHandle<R>,
    shell: State<'_, Shell>,
    request: PairRequest,
) -> Result<PhoneState, Failure> {
    let parsed = pair_link(&request.link).ok_or_else(|| failure("bad_link"))?;
    let login: Arc<dyn Signer> = Arc::new(DeviceKey::new(&app, LOGIN_KEY, false));
    // Held to the end: a late refusal of the pairing before must not wipe what is made here.
    let mut slot = shell.link.lock().await;
    // The trigger key needs a screen lock; without one the phone pairs all the same and starts nothing.
    let trigger = DeviceKey::new(&app, TRIGGER_KEY, true);
    let confirm: Option<Arc<dyn Signer>> = match trigger.public_key().await {
        Ok(_) => Some(Arc::new(trigger)),
        Err(_) => None,
    };
    let can_confirm = confirm.is_some();
    let (paired, link) = link::pair(
        Arc::clone(&shell.transport),
        login,
        confirm,
        &routes(),
        &parsed,
        request.name.trim(),
        Limits::default(),
    )
    .await?;
    shell
        .state_file
        .save(&paired)
        .map_err(|_| failure("failed"))?;
    *slot = Some(Arc::new(link));
    let confirm = mark_confirm(&shell.confirm_file, can_confirm);
    Ok(state_of(Some(paired.hub.clone()), confirm))
}

/// Keep that this phone can confirm a start. The pairing is stored by now: a mark that cannot be written costs the
/// confirmation, it does not make the pairing fail.
fn mark_confirm(file: &std::path::Path, can: bool) -> bool {
    if can {
        std::fs::write(file, b"1").is_ok()
    } else {
        let _ = std::fs::remove_file(file);
        false
    }
}

/// Remove everything of the pairing from the phone (`MSEC-12`): the link, the pairing and both keys. What could not be
/// removed is named.
async fn wipe<R: Runtime>(
    app: &AppHandle<R>,
    shell: &Shell,
    slot: &mut Option<Arc<Link>>,
) -> Vec<&'static str> {
    *slot = None;
    let mut left = Vec::new();
    if shell.state_file.forget().is_err() {
        left.push("pairing");
    }
    let _ = std::fs::remove_file(&shell.confirm_file);
    #[cfg(target_os = "android")]
    {
        let app = app.clone();
        let removed = tauri::async_runtime::spawn_blocking(move || {
            let platform = app.state::<tauri_plugin_appkit::Platform<R>>();
            delete_both(|alias| platform.delete_key(alias).is_ok())
        })
        .await
        .unwrap_or(false);
        if !removed {
            left.push("keys");
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;
    left
}

/// Both keys, the second also when the first could not be deleted.
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
fn delete_both(delete: impl Fn(&'static str) -> bool) -> bool {
    let mut all = true;
    for alias in [LOGIN_KEY, TRIGGER_KEY] {
        all &= delete(alias);
    }
    all
}

#[tauri::command]
async fn phone_forget<R: Runtime>(
    app: AppHandle<R>,
    shell: State<'_, Shell>,
) -> Result<(), Failure> {
    let mut slot = shell.link.lock().await;
    let left = wipe(&app, &shell, &mut slot).await;
    // Only here, not in `wipe`: a hub that lets the phone go says nothing about the vault out of a repository.
    let token_gone = with_tokens(&app, Tokens::forget).await.is_ok();
    if left.is_empty() && token_gone {
        Ok(())
    } else {
        Err(failure("failed"))
    }
}

// ── the token of GitHub ─────────────────────────────────────────────────────

/// Ask the kept token something, off the async runtime: the Keystore blocks.
async fn with_tokens<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    ask: impl FnOnce(&Tokens) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, Failure> {
    let tokens = Arc::clone(&app.state::<Arc<Tokens>>());
    tauri::async_runtime::spawn_blocking(move || ask(&tokens))
        .await
        .unwrap_or(Err("failed"))
        .map_err(failure)
}

#[tauri::command]
async fn github_token<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, Failure> {
    with_tokens(&app, Tokens::load).await
}

#[tauri::command]
async fn github_token_save<R: Runtime>(app: AppHandle<R>, token: String) -> Result<(), Failure> {
    with_tokens(&app, move |tokens| tokens.save(&token)).await
}

#[tauri::command]
async fn github_token_forget<R: Runtime>(app: AppHandle<R>) -> Result<(), Failure> {
    with_tokens(&app, Tokens::forget).await
}

/// The hub does not take this phone any more (revoked, or another hub answers): the phone forgets all of it and pairs
/// again (`MSEC-12`). Only the pairing the request went by: an answer that comes late, after the phone was paired anew,
/// takes nothing from the new one. The failure is passed on for the page to say.
async fn refused<R: Runtime>(
    app: &AppHandle<R>,
    shell: &Shell,
    used: &Arc<Link>,
    e: LinkError,
    word: fn(LinkError) -> Failure,
) -> Failure {
    if matches!(e, LinkError::Unpaired | LinkError::OtherHub) {
        let mut slot = shell.link.lock().await;
        if still_current(slot.as_ref(), used) {
            let _ = wipe(app, shell, &mut slot).await;
        }
    }
    word(e)
}

fn still_current<T>(slot: Option<&Arc<T>>, used: &Arc<T>) -> bool {
    slot.is_some_and(|now| Arc::ptr_eq(now, used))
}

/// A request of the page (`appkit-ui/mobile`, `BridgeRequest`). `ifNoneMatch` is not passed on: nothing is kept here,
/// so there is nothing a 304 could stand for.
#[derive(Deserialize)]
struct BridgeRequest {
    method: String,
    path: String,
    body: Option<String>,
}

/// The answer (`BridgeResponse`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeResponse {
    status: u16,
    content_type: Option<String>,
    etag: Option<String>,
    body: String,
    kept_at: Option<u64>,
}

fn answer(
    status: u16,
    content_type: Option<String>,
    etag: Option<String>,
    body: Vec<u8>,
) -> Result<BridgeResponse, Failure> {
    Ok(BridgeResponse {
        status,
        content_type,
        etag,
        body: String::from_utf8(body).map_err(|_| failure("failed"))?,
        kept_at: None,
    })
}

#[tauri::command]
async fn link_fetch<R: Runtime>(
    app: AppHandle<R>,
    shell: State<'_, Shell>,
    request: BridgeRequest,
) -> Result<BridgeResponse, Failure> {
    let (method, body) = match request.method.as_str() {
        "GET" => (Method::Get, String::new()),
        "POST" => (
            Method::Post,
            request.body.unwrap_or_else(|| "{}".to_owned()),
        ),
        _ => return Err(failure("not_allowed")),
    };
    let link = link_of(&app, &shell).await?;
    let r = match link
        .fetch(method, &request.path, body.as_bytes(), None)
        .await
    {
        Ok(r) => r,
        Err(e) => return Err(refused(&app, &shell, &link, e, fetch_failure).await),
    };
    answer(r.status, r.content_type, r.etag, r.body)
}

#[derive(Deserialize)]
struct TriggerRequest {
    path: String,
    body: String,
}

#[tauri::command]
async fn link_trigger<R: Runtime>(
    app: AppHandle<R>,
    shell: State<'_, Shell>,
    request: TriggerRequest,
) -> Result<BridgeResponse, Failure> {
    let link = link_of(&app, &shell).await?;
    let r = match link.trigger(&request.path, request.body.as_bytes()).await {
        Ok(r) => r,
        Err(e) => return Err(refused(&app, &shell, &link, e, trigger_failure).await),
    };
    answer(r.status, r.content_type, None, r.body)
}

/// The clipboard is read by the Android side of this app (`ClipboardPlugin.kt`): the WebView gives the page none.
struct Clipboard<R: Runtime>(#[cfg_attr(not(mobile), allow(dead_code))] Option<PluginHandle<R>>);

fn clipboard<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("clipboard")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle =
                Some(api.register_android_plugin("io.github.wkdsteve.tasks", "ClipboardPlugin")?);
            #[cfg(not(target_os = "android"))]
            let handle = {
                let _ = api;
                None
            };
            app.manage(Clipboard::<R>(handle));
            Ok(())
        })
        .build()
}

/// What the Android side answers.
#[cfg(mobile)]
#[derive(Deserialize)]
struct ClipboardText {
    text: Option<String>,
}

#[tauri::command]
async fn clipboard_text<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, Failure> {
    #[cfg(mobile)]
    {
        let handle = app
            .state::<Clipboard<R>>()
            .0
            .clone()
            .ok_or_else(|| failure("unsupported"))?;
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin::<ClipboardText>("text", ())
                .map(|c| c.text)
                .map_err(|_| failure("failed"))
        })
        .await
        .unwrap_or(Err(failure("failed")))
    }
    #[cfg(not(mobile))]
    {
        let _ = app;
        Err(failure("unsupported"))
    }
}

// ── the update ──────────────────────────────────────────────────────────────

/// The Android side of an update, through appkit's plugin; on a desktop (the preview of a developer) there is none, and
/// no package to update.
struct AppPhone<R: Runtime>(AppHandle<R>);

impl<R: Runtime> AppPhone<R> {
    fn ask<T>(
        &self,
        question: impl FnOnce(&Platform<R>) -> Result<T, tauri_plugin_appkit::Refused>,
    ) -> Result<T, &'static str> {
        let platform = self.0.try_state::<Platform<R>>().ok_or("unsupported")?;
        question(&platform).map_err(|r| update::word(&r.0))
    }
}

fn package_of(facts: PackageFacts) -> Package {
    Package {
        id: facts.id,
        version_code: facts.version_code,
        certificates: facts.certificates,
    }
}

impl<R: Runtime> Phone for AppPhone<R> {
    fn installed(&self) -> Result<Package, &'static str> {
        self.ask(|p| p.installed().map(package_of))
    }
    fn package_at(&self, path: &Path) -> Result<Package, &'static str> {
        self.ask(|p| p.package_at(path).map(package_of))
    }
    fn may_install(&self) -> Result<bool, &'static str> {
        self.ask(Platform::may_install)
    }
    fn ask_to_install(&self) -> Result<bool, &'static str> {
        self.ask(Platform::ask_to_install)
    }
    fn install(&self, path: &Path) -> Result<(), &'static str> {
        self.ask(|p| p.install(path))
    }
}

/// Where the update stands after a step, or why the step was not done.
async fn after(updater: &Updater, step: Result<(), &'static str>) -> Result<UpdateState, Failure> {
    step.map_err(failure)?;
    Ok(updater.state().await)
}

#[tauri::command]
async fn update_state(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    Ok(updater.state().await)
}

/// The page is there: look by itself, when that is switched on.
#[tauri::command]
async fn update_opened(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    updater.opened(now()).await;
    Ok(updater.state().await)
}

#[tauri::command]
async fn update_auto(updater: State<'_, Arc<Updater>>, on: bool) -> Result<UpdateState, Failure> {
    after(&updater, updater.set_auto(on)).await
}

#[tauri::command]
async fn update_told(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    after(&updater, updater.told()).await
}

#[tauri::command]
async fn update_look(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    let step = updater.look().await;
    after(&updater, step).await
}

#[tauri::command]
async fn update_load(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    let step = updater.load().await;
    after(&updater, step).await
}

#[tauri::command]
async fn update_stop(updater: State<'_, Arc<Updater>>) -> Result<(), Failure> {
    updater.stop();
    Ok(())
}

#[tauri::command]
async fn update_allow(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    let step = updater.allow().await;
    after(&updater, step).await
}

#[tauri::command]
async fn update_install(updater: State<'_, Arc<Updater>>) -> Result<UpdateState, Failure> {
    let step = updater.install().await;
    after(&updater, step).await
}

/// The app.
///
/// # Panics
///
/// When Tauri cannot start (no WebView, a broken build).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_appkit::init())
        .plugin(clipboard())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(Updater::open(
                Arc::new(AppPhone(app.handle().clone())),
                Arc::new(appkit_mobile::net::NetWeb::new().map_err(std::io::Error::other)?),
                app.package_info().version.to_string(),
                app.path().app_cache_dir()?.join("update"),
                dir.join("update.json"),
            ));
            #[cfg(target_os = "android")]
            let sealer = Arc::new(token::Keystore(app.handle().clone()));
            // The preview of a developer: a key in memory, so the token is gone with the program.
            #[cfg(not(target_os = "android"))]
            let sealer = Arc::new(appkit_mobile::secret::SoftwareSealer::default());
            app.manage(Arc::new(Tokens::new(&dir, sealer)));
            app.manage(Shell {
                state_file: StateFile::new(dir.join("pairing.json")),
                transport: Arc::new(
                    appkit_mobile::net::NetTransport::new().map_err(std::io::Error::other)?,
                ),
                link: Mutex::new(None),
                confirm_file: dir.join("confirm.flag"),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            phone_state,
            phone_scan,
            phone_pair,
            phone_forget,
            link_fetch,
            link_trigger,
            clipboard_text,
            github_token,
            github_token_save,
            github_token_forget,
            update_state,
            update_opened,
            update_auto,
            update_told,
            update_look,
            update_load,
            update_stop,
            update_allow,
            update_install,
        ])
        .run(tauri::generate_context!())
        .expect("tasks mobile starts");
}

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn the_link_of_the_hub_pairs_and_so_does_the_link_of_the_kit() {
        for text in [
            format!("https://pc.example.ts.net/m/#pair={CODE}"),
            format!("  https://pc.example.ts.net/#appkit-pair=1&app=tasks&code={CODE}\n"),
        ] {
            let link = pair_link(&text).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(link.address.base(), "https://pc.example.ts.net");
            assert_eq!(link.app, "tasks");
            assert_eq!(link.code, CODE);
        }
    }

    #[test]
    fn anything_else_is_no_link() {
        for bad in [
            CODE.to_owned(),
            format!("http://pc.example.ts.net/m/#pair={CODE}"),
            format!("https://10.0.0.1/m/#pair={CODE}"),
            format!("https://user@pc.example.ts.net/m/#pair={CODE}"),
            format!("https://pc.example.ts.net/x/m/#pair={CODE}"),
            format!("https://pc.example.ts.net/m/#pair={CODE}&app=other"),
            format!("https://pc.example.ts.net/m/#pair={}", &CODE[1..]),
            format!("https://pc.example.ts.net/m/#other={CODE}"),
            // Plain http is taken for the loopback of a tunnel and nothing else.
            format!("http://192.168.0.2:17615/m/#pair={CODE}"),
            format!("http://pc.example.ts.net:17615/#appkit-pair=1&app=tasks&code={CODE}"),
            format!("http://127.0.0.1.example.ts.net/m/#pair={CODE}"),
            String::new(),
        ] {
            assert!(pair_link(&bad).is_none(), "{bad:?}");
        }
    }

    #[test]
    fn the_routes_are_those_of_the_tasks_app() {
        let routes = routes();
        assert!(routes.allows("/api/tasks/next?actor=me"));
        assert!(routes.allows("/api/tasks/work_order?area=garden&variant=default"));
        assert!(routes.allows("/api/tasks/decisions"));
        assert!(!routes.allows("/api/control/pair"));
        assert!(!routes.allows("/api/testing/fleet"));
    }

    #[test]
    fn a_state_without_a_pairing_confirms_nothing() {
        assert_eq!(state_of(None, true), state_of(None, false));
        assert!(state_of(Some("ab".repeat(16)), true).confirm);
    }

    #[test]
    fn a_late_refusal_is_only_for_the_pairing_it_asked_with() {
        let used = Arc::new(1);
        assert!(still_current(Some(&used), &used));
        // Paired anew (also with the same PC) or forgotten since.
        assert!(!still_current(Some(&Arc::new(1)), &used));
        assert!(!still_current(None, &used));
    }

    #[test]
    fn the_second_key_is_deleted_also_when_the_first_is_not() {
        let asked = std::cell::RefCell::new(Vec::new());
        let all = delete_both(|alias| {
            asked.borrow_mut().push(alias);
            alias != LOGIN_KEY
        });
        assert!(!all);
        assert_eq!(*asked.borrow(), [LOGIN_KEY, TRIGGER_KEY]);
    }

    #[test]
    fn a_confirm_mark_that_cannot_be_written_costs_the_confirmation_only() {
        let here = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        // A folder cannot be written as a file.
        assert!(!mark_confirm(here, true));
    }

    #[test]
    fn a_start_that_was_never_sent_is_not_unknown() {
        for e in [
            LinkError::BadReply,
            LinkError::OtherApp,
            LinkError::Sign(SignError::Failed("failed")),
        ] {
            assert_eq!(trigger_failure(e.clone()).kind, "refused", "{e:?}");
        }
        assert_eq!(trigger_failure(LinkError::AppTooOld).kind, "app_too_old");
        assert_eq!(
            trigger_failure(LinkError::Net(NetError::AnswerLost)).kind,
            "answer_lost"
        );
    }

    #[test]
    fn the_manifest_asks_for_what_an_update_needs_and_nothing_else() {
        // Without it Android shows no setting to allow, and every update ends there.
        let manifest = include_str!("../gen/android/app/src/main/AndroidManifest.xml");
        let asked: Vec<&str> = manifest
            .split("<uses-permission android:name=\"")
            .skip(1)
            .filter_map(|rest| rest.split('"').next())
            .collect();
        assert_eq!(
            asked,
            [
                "android.permission.INTERNET",
                "android.permission.REQUEST_INSTALL_PACKAGES"
            ]
        );
    }

    #[test]
    fn the_signing_script_publishes_what_the_app_looks_for() {
        let script = include_str!("../../scripts/android-sign-and-upload.ps1");
        let source = update::SOURCE;
        for said in [
            format!("[string]$Repo = '{}'", source.repository),
            format!("[string]$Tag = '{}'", source.tag),
            format!("schema = '{}'", source.schema),
            format!("'{}'", source.record),
            format!("'{}'", source.sums),
        ] {
            assert!(script.contains(&said), "{said}");
        }
    }

    #[test]
    fn the_android_side_reads_text_only_and_hands_out_no_files() {
        let clipboard = include_str!(
            "../gen/android/app/src/main/java/io/github/wkdsteve/tasks/ClipboardPlugin.kt"
        );
        // Turning a clip into text would open the file a content address points at.
        assert!(!clipboard.contains("coerceToText"));
        // Nothing in the app shares a file, so no other app gets a way to one.
        let manifest = include_str!("../gen/android/app/src/main/AndroidManifest.xml");
        assert!(!manifest.contains("<provider"));
    }

    #[test]
    fn a_login_that_did_not_come_about_tells_the_page_that_nothing_was_sent() {
        for (e, word) in [
            (
                LinkError::Refused {
                    status: 429,
                    code: "busy".into(),
                },
                "refused",
            ),
            (LinkError::AppTooOld, "app_too_old"),
            (LinkError::HubTooOld, "hub_too_old"),
            (LinkError::Sign(SignError::Gone), "not_allowed"),
        ] {
            assert_eq!(fetch_failure(e.clone()).kind, word, "{e:?}");
        }
        assert_eq!(
            fetch_failure(LinkError::Net(NetError::AnswerLost)).kind,
            "answer_lost"
        );
        assert_eq!(
            fetch_failure(LinkError::Net(NetError::TooLarge)).kind,
            "too_large"
        );
    }

    #[test]
    fn a_failure_of_the_link_is_one_word_of_the_page() {
        assert_eq!(Failure::from(LinkError::Unpaired).kind, "unpaired");
        assert_eq!(
            Failure::from(LinkError::Net(NetError::Unreachable("connect"))).kind,
            "unreachable"
        );
        assert_eq!(
            Failure::from(LinkError::Sign(SignError::Cancelled)).kind,
            "cancelled"
        );
        assert_eq!(Failure::from(LinkError::OtherHub).kind, "other_hub");
    }
}
