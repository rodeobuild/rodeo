//! Signing in to a Rodeo account from the app, and the tokens that prove it: the commands
//! auth_state, auth_sign_in, auth_cancel, auth_token and auth_sign_out of
//! web/src/platform/shell.ts.
//!
//! The page is served from the app, not from the Rodeo server, so the server's sign-in cookie
//! never reaches it. The app signs in through Rodeo's own OAuth server as its first-party client
//! "rodeo-app" (server/src/oauth): the system's browser shows Rodeo's sign-in and consent pages
//! and sends the person back with a one-time code, which the shell trades for a pair of tokens.
//! PKCE ties the code to the shell that began the sign-in: nothing else can trade it.
//!
//! Where the person comes back to: on a computer, a listener on this machine the shell opens for
//! the one sign-in (http://127.0.0.1:<free port>/signed-in); on an iPhone or iPad, the app's own
//! scheme (build.rodeo.app:/signed-in), caught by the system's sign-in sheet, or by the app
//! itself when the sign-in was finished in Safari (an emailed link opens there). On an Android device the same
//! scheme: the browser sends the person back to the app's intent filter, which answers the kept webSignIn call.
//!
//! What is kept where: the refresh token (60 days, replaced at each use) stays in the shell, in
//! the Keychain on an iPhone or iPad and elsewhere in a file only this user can read, and is
//! never given to the page. The page is given the access token (one hour), which it sends to the
//! server's /api itself (web/src/platform/shellNet.ts): a page that leaked it would leak an hour.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::files::NoArgs;

/// The Rodeo server the app signs in to.
const SERVER: &str = "https://rodeo.build";
/// The app's client id at the server's OAuth endpoints (server/src/oauth/shared.ts).
const CLIENT_ID: &str = "rodeo-app";
/// Where a phone's or tablet's sign-in comes back to: the app's own scheme.
#[cfg(mobile)]
const APP_SCHEME: &str = "build.rodeo.app";
/// How long a sign-in may take in the browser before the shell stops waiting.
const SIGN_IN_WAIT: Duration = Duration::from_secs(10 * 60);
/// How long the server may take to answer.
const HTTP_WAIT: Duration = Duration::from_secs(20);
/// An access token this close to its end is replaced before it is handed out.
const FRESH_MARGIN_MS: u64 = 120_000;

/// Error texts the page tells apart (web/src/platform/shell.ts).
const CANCELLED: &str = "cancelled";
const OFFLINE: &str = "offline";
#[cfg(not(any(desktop, mobile)))]
const UNSUPPORTED: &str = "unsupported";

#[derive(Default)]
pub struct Auth {
    inner: Mutex<Inner>,
    /// one refresh at a time: a refresh token works once
    refreshing: Mutex<()>,
    next_sign_in: AtomicU64,
}

#[derive(Default)]
struct Inner {
    /// whether the kept refresh token has been read this run
    loaded: bool,
    refresh: Option<String>,
    access: Option<Access>,
    /// the sign-in under way, if any
    pending: Option<Pending>,
}

#[derive(Clone)]
struct Access {
    token: String,
    /// ms since the epoch
    expires: u64,
}

struct Pending {
    id: u64,
    /// the address the browser came back to, or why it never will
    arrived: Sender<Result<String, String>>,
    /// set when the sign-in is over, so what waits for the browser stops
    over: Arc<AtomicBool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthState {
    /// the server's origin: where the page's /api calls go
    server: String,
    signed_in: bool,
}

#[derive(Deserialize)]
pub struct TokenArgs {
    /// the page was refused with the token it had: get a new one whatever its time says
    #[serde(default)]
    fresh: bool,
}

#[derive(Serialize)]
pub struct TokenOut {
    token: String,
    /// ms since the epoch
    expires: u64,
}

#[derive(Deserialize)]
struct Pair {
    access_token: String,
    expires_in: u64,
    refresh_token: String,
}

/// What a refusal from the token endpoint says (RFC 6749 §5.2).
#[derive(Deserialize)]
struct Refusal {
    #[serde(default)]
    error: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The Rodeo server's origin. A test build may be pointed at a server on this machine with
/// RODEO_SERVER (http://127.0.0.1:<port>, or an https address); the app people use never reads it.
pub fn server() -> String {
    #[cfg(feature = "testhook")]
    if let Some(origin) = test_server_from_env() {
        return origin;
    }
    SERVER.to_string()
}

/// The test server named by RODEO_SERVER. An Android app has no environment, so a test build of it
/// talks to the server on this machine (adb reverse tcp:8091 tcp:8091 makes it reachable there).
#[cfg(feature = "testhook")]
fn test_server_from_env() -> Option<String> {
    if cfg!(target_os = "android") {
        return Some("http://127.0.0.1:8091".to_string());
    }
    let given = std::env::var("RODEO_SERVER").ok()?;
    test_server(&given)
}

/// A test server's origin as RODEO_SERVER may give it: https anywhere, http on this machine only.
#[cfg_attr(not(feature = "testhook"), allow(dead_code))]
pub fn test_server(given: &str) -> Option<String> {
    let url = tauri::Url::parse(given.trim()).ok()?;
    let local = matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"));
    match url.scheme() {
        "https" => {}
        "http" if local => {}
        _ => return None,
    }
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() || !url.username().is_empty() {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

/// 32 random bytes as 43 base64url characters: a PKCE verifier, or a state.
fn random_token() -> String {
    base64url(&rand::random::<[u8; 32]>())
}

/// Base64url without padding (RFC 4648 §5).
pub fn base64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (chunk.get(1).copied().unwrap_or(0) as u32) << 8 | chunk.get(2).copied().unwrap_or(0) as u32;
        out.push(ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(ALPHABET[(n >> 12) as usize & 63] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[(n >> 6) as usize & 63] as char);
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[n as usize & 63] as char);
        }
    }
    out
}

/// The S256 challenge of a PKCE verifier (RFC 7636 §4.2).
pub fn challenge_of(verifier: &str) -> String {
    base64url(&Sha256::digest(verifier.as_bytes()))
}

/// Name and value pairs as a form body or a query string.
fn form(pairs: &[(&str, &str)]) -> String {
    let mut url = tauri::Url::parse("http://form.invalid/").expect("a fixed address");
    url.query_pairs_mut().extend_pairs(pairs.iter().copied());
    url.query().unwrap_or("").to_string()
}

/// The address of Rodeo's sign-in for this sign-in.
fn authorize_url(server: &str, redirect: &str, challenge: &str, state: &str) -> String {
    let mut pairs = vec![
        ("response_type", "code"),
        ("client_id", CLIENT_ID),
        ("redirect_uri", redirect),
        ("code_challenge", challenge),
        ("code_challenge_method", "S256"),
        ("state", state),
    ];
    // An iPhone or iPad app that offers Google's or another company's sign-in must offer Apple's
    // too (App Store rule 4.8). Until Rodeo has that, the app's sign-in page offers the emailed
    // link alone; an account made with Google signs in by its email address just the same.
    if cfg!(target_os = "ios") {
        pairs.push(("signin", "email"));
    }
    format!("{server}/oauth/authorize?{}", form(&pairs))
}

/// The code in the address the browser came back to: its state must be this sign-in's, and a
/// refusal ("access_denied": the person pressed Cancel) is a sign-in called off.
pub fn code_from(arrived: &str, state: &str) -> Result<String, String> {
    let url = tauri::Url::parse(arrived).map_err(|_| "the sign-in came back to an address that can't be read".to_string())?;
    let value = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
    if value("state").as_deref() != Some(state) {
        return Err("the sign-in that came back is not the one this app began".to_string());
    }
    if let Some(error) = value("error") {
        return Err(if error == "access_denied" { CANCELLED.to_string() } else { format!("the sign-in was refused ({error})") });
    }
    value("code").filter(|c| !c.is_empty()).ok_or_else(|| "the sign-in came back without a code".to_string())
}

/// Posts a form to one of the server's OAuth endpoints: the status and the answer's text.
/// "offline" when the server could not be reached.
fn post_form(url: &str, pairs: &[(&str, &str)]) -> Result<(u16, String), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(HTTP_WAIT))
        .http_status_as_error(false)
        .build()
        .into();
    let mut answer = agent
        .post(url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Accept", "application/json")
        .send(form(pairs))
        .map_err(|_| OFFLINE.to_string())?;
    let status = answer.status().as_u16();
    let text = answer.body_mut().read_to_string().map_err(|_| OFFLINE.to_string())?;
    Ok((status, text))
}

/// What the token endpoint answered: a pair, a refusal that ends the sign-in, or no answer.
enum Traded {
    Pair(Pair),
    Refused(String),
    Offline,
}

fn trade(server: &str, pairs: &[(&str, &str)]) -> Traded {
    match post_form(&format!("{server}/oauth/token"), pairs) {
        Err(_) => Traded::Offline,
        Ok((200, text)) => match serde_json::from_str::<Pair>(&text) {
            Ok(pair) => Traded::Pair(pair),
            Err(_) => Traded::Refused("the server's answer can't be read".to_string()),
        },
        // the server itself failing (a restart, a proxy's own page) says nothing about the tokens
        Ok((status, _)) if status >= 500 || status == 429 => Traded::Offline,
        Ok((_, text)) => Traded::Refused(serde_json::from_str::<Refusal>(&text).map(|r| r.error).unwrap_or_default()),
    }
}

// ---- where the refresh token is kept -------------------------------------------------

#[cfg(target_os = "ios")]
mod kept {
    use tauri::AppHandle;
    use tauri_plugin_rodeo_native::NativeExt;

    const KEY: &str = "refresh";

    pub fn load(app: &AppHandle) -> Option<String> {
        app.native().secret_get(KEY).ok().flatten().filter(|t| !t.is_empty())
    }

    pub fn save(app: &AppHandle, token: &str) -> Result<(), String> {
        app.native().secret_set(KEY, token)
    }

    pub fn forget(app: &AppHandle) {
        let _ = app.native().secret_delete(KEY);
    }
}

/// A file in the app's own folder that only this user can read. A computer's keychain would ask
/// the user again after every update of an app that is not signed, which the desktop app is not.
#[cfg(not(target_os = "ios"))]
mod kept {
    use std::fs;
    use std::path::PathBuf;

    use tauri::{AppHandle, Manager};

    const FILE: &str = "account.json";

    fn path(app: &AppHandle) -> Option<PathBuf> {
        app.path().app_data_dir().ok().map(|dir| dir.join(FILE))
    }

    pub fn load(app: &AppHandle) -> Option<String> {
        let text = fs::read_to_string(path(app)?).ok()?;
        let value: serde_json::Value = serde_json::from_str(&text).ok()?;
        value.get("refresh")?.as_str().filter(|t| !t.is_empty()).map(str::to_string)
    }

    pub fn save(app: &AppHandle, token: &str) -> Result<(), String> {
        let path = path(app).ok_or_else(|| "the app has no folder of its own".to_string())?;
        let json = serde_json::to_vec(&serde_json::json!({ "refresh": token })).map_err(|e| e.to_string())?;
        crate::files::write_atomic(&path, &json)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    pub fn forget(app: &AppHandle) {
        if let Some(path) = path(app) {
            let _ = fs::remove_file(path);
        }
    }
}

impl Auth {
    /// The refresh token, read from where it is kept the first time it is asked for.
    fn refresh_token(&self, app: &AppHandle) -> Option<String> {
        let mut inner = self.inner.lock().unwrap();
        if !inner.loaded {
            inner.refresh = kept::load(app);
            inner.loaded = true;
        }
        inner.refresh.clone()
    }

    /// Takes a new pair: the access token for the page, the refresh token kept for next time.
    fn take(&self, app: &AppHandle, pair: Pair) -> Access {
        let access = Access {
            token: pair.access_token,
            expires: now_ms() + pair.expires_in.saturating_mul(1000),
        };
        // kept first: the token it replaces is spent, so losing this one would sign the app out
        if let Err(e) = kept::save(app, &pair.refresh_token) {
            eprintln!("rodeo: the sign-in could not be kept for the next start: {e}");
        }
        let mut inner = self.inner.lock().unwrap();
        inner.loaded = true;
        inner.refresh = Some(pair.refresh_token);
        inner.access = Some(access.clone());
        access
    }

    fn forget(&self, app: &AppHandle) {
        kept::forget(app);
        let mut inner = self.inner.lock().unwrap();
        inner.loaded = true;
        inner.refresh = None;
        inner.access = None;
    }

    /// Ends the sign-in under way, if there is one, with `why`.
    fn end_pending(&self, why: &str) -> bool {
        let pending = self.inner.lock().unwrap().pending.take();
        match pending {
            Some(p) => {
                p.over.store(true, Ordering::SeqCst);
                let _ = p.arrived.send(Err(why.to_string()));
                true
            }
            None => false,
        }
    }
}

// ---- the sign-in --------------------------------------------------------------------

/// A computer: a listener on this machine for the one request the browser makes when the sign-in
/// is done. Answers that request with a line telling the person to go back to Rodeo, and any
/// other with 404. Stops when the sign-in is over.
#[cfg(desktop)]
fn listen(listener: std::net::TcpListener, redirect: String, arrived: Sender<Result<String, String>>, over: Arc<AtomicBool>) {
    use std::io::{BufRead, BufReader, Write};

    const DONE: &str = "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Rodeo</title><body style=\"font:16px system-ui,sans-serif;margin:22vh 24px;text-align:center\">Signed in. Go back to Rodeo.";

    let _ = listener.set_nonblocking(true);
    std::thread::spawn(move || {
        while !over.load(Ordering::SeqCst) {
            let (mut stream, peer) = match listener.accept() {
                Ok(pair) => pair,
                Err(_) => {
                    std::thread::sleep(Duration::from_millis(120));
                    continue;
                }
            };
            if !peer.ip().is_loopback() {
                continue;
            }
            let _ = stream.set_nonblocking(false);
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let mut line = String::new();
            if BufReader::new(&stream).read_line(&mut line).is_err() {
                continue;
            }
            // "GET /signed-in?code=…&state=… HTTP/1.1"
            let target = line.split_whitespace().nth(1).unwrap_or("");
            let query = target.strip_prefix("/signed-in?").filter(|_| line.starts_with("GET "));
            let (status, body) = match query {
                Some(_) => ("200 OK", DONE),
                None => ("404 Not Found", ""),
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.flush();
            if let Some(query) = query {
                let _ = arrived.send(Ok(format!("{redirect}?{query}")));
                return;
            }
        }
    });
}

/// A computer: shows Rodeo's sign-in page in the system's browser. A test build with
/// RODEO_SIGN_IN_FILE set writes the address to that file in place of opening anything, so a test
/// plays the browser's part and nobody's browser is taken over.
#[cfg(desktop)]
fn show_sign_in(url: &str) -> Result<(), String> {
    #[cfg(feature = "testhook")]
    if let Some(file) = std::env::var_os("RODEO_SIGN_IN_FILE") {
        return std::fs::write(file, url).map_err(|e| e.to_string());
    }
    crate::files::open_browser(url)
}

/// Runs one sign-in to its end: the browser, the code, the pair. Blocks until then.
fn sign_in(app: &AppHandle) -> Result<(), String> {
    let auth = app.state::<Auth>();
    let server = server();
    let verifier = random_token();
    let state = random_token();
    let (tx, rx) = channel::<Result<String, String>>();
    let over = Arc::new(AtomicBool::new(false));
    let id = auth.next_sign_in.fetch_add(1, Ordering::SeqCst) + 1;

    // a sign-in begun again takes the place of one still waiting on the browser
    auth.end_pending(CANCELLED);
    auth.inner.lock().unwrap().pending = Some(Pending {
        id,
        arrived: tx.clone(),
        over: over.clone(),
    });
    let finish = |result: Result<(), String>| -> Result<(), String> {
        over.store(true, Ordering::SeqCst);
        let mut inner = auth.inner.lock().unwrap();
        if inner.pending.as_ref().is_some_and(|p| p.id == id) {
            inner.pending = None;
        }
        result
    };

    #[cfg(desktop)]
    let redirect = {
        let listener = match std::net::TcpListener::bind(("127.0.0.1", 0)) {
            Ok(l) => l,
            Err(e) => return finish(Err(format!("the sign-in could not listen on this computer: {e}"))),
        };
        let port = match listener.local_addr() {
            Ok(addr) => addr.port(),
            Err(e) => return finish(Err(e.to_string())),
        };
        let redirect = format!("http://127.0.0.1:{port}/signed-in");
        listen(listener, redirect.clone(), tx.clone(), over.clone());
        let url = authorize_url(&server, &redirect, &challenge_of(&verifier), &state);
        if let Err(e) = show_sign_in(&url) {
            return finish(Err(e));
        }
        redirect
    };

    // a phone or tablet: the system's sign-in sheet (iOS) or the browser with the app's intent filter (Android)
    #[cfg(mobile)]
    let redirect = {
        use tauri_plugin_rodeo_native::NativeExt;
        let redirect = format!("{APP_SCHEME}:/signed-in");
        let url = authorize_url(&server, &redirect, &challenge_of(&verifier), &state);
        let (sheet_app, sheet_tx) = (app.clone(), tx.clone());
        // the sheet answers when the person is sent back, or puts it away
        std::thread::spawn(move || {
            let _ = sheet_tx.send(sheet_app.native().web_sign_in(&url, APP_SCHEME));
        });
        redirect
    };

    #[cfg(not(any(desktop, mobile)))]
    let redirect: String = {
        let _ = (&server, &verifier, &state, &tx);
        return finish(Err(UNSUPPORTED.to_string()));
    };

    let arrived = match rx.recv_timeout(SIGN_IN_WAIT) {
        Ok(Ok(url)) => url,
        Ok(Err(why)) => return finish(Err(why)),
        Err(_) => return finish(Err(CANCELLED.to_string())),
    };
    let code = match code_from(&arrived, &state) {
        Ok(code) => code,
        Err(why) => return finish(Err(why)),
    };
    let traded = trade(
        &server,
        &[
            ("grant_type", "authorization_code"),
            ("client_id", CLIENT_ID),
            ("code", &code),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
        ],
    );
    finish(match traded {
        Traded::Pair(pair) => {
            auth.take(app, pair);
            Ok(())
        }
        Traded::Offline => Err(OFFLINE.to_string()),
        Traded::Refused(error) => Err(format!("the server refused the sign-in ({error})")),
    })
}

/// A phone or tablet was opened with an address of the app's own scheme: the sign-in page, in
/// Safari, sending the person back. Hands it to the sign-in under way and puts the sheet away.
/// True when the address was a sign-in's (whether or not one was waiting). iOS only: on Android the
/// kept webSignIn call itself receives the address (native/android).
#[cfg(target_os = "ios")]
pub fn arrived(app: &AppHandle, url: &tauri::Url) -> bool {
    if url.scheme() != APP_SCHEME {
        return false;
    }
    let auth = app.state::<Auth>();
    let sender = auth.inner.lock().unwrap().pending.as_ref().map(|p| p.arrived.clone());
    if let Some(sender) = sender {
        let _ = sender.send(Ok(url.to_string()));
        #[cfg(target_os = "ios")]
        {
            use tauri_plugin_rodeo_native::NativeExt;
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = app.native().web_sign_in_cancel();
            });
        }
    }
    true
}

// ---- the commands -------------------------------------------------------------------

#[tauri::command]
pub async fn auth_state(app: AppHandle, args: NoArgs) -> Result<AuthState, String> {
    let _ = args;
    tauri::async_runtime::spawn_blocking(move || {
        let signed_in = app.state::<Auth>().refresh_token(&app).is_some();
        AuthState { server: server(), signed_in }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Signs in through the system's browser; answers once the app holds its tokens. Fails with
/// "cancelled" when the person called it off (or never finished), "offline" when the server
/// could not be reached, or with what went wrong.
#[tauri::command]
pub async fn auth_sign_in(app: AppHandle, args: NoArgs) -> Result<(), String> {
    let _ = args;
    tauri::async_runtime::spawn_blocking(move || sign_in(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// Calls off the sign-in under way, if there is one.
#[tauri::command]
pub async fn auth_cancel(app: AppHandle, args: NoArgs) -> Result<(), String> {
    let _ = args;
    let ended = app.state::<Auth>().end_pending(CANCELLED);
    #[cfg(mobile)]
    if ended {
        use tauri_plugin_rodeo_native::NativeExt;
        let _ = tauri::async_runtime::spawn_blocking(move || app.native().web_sign_in_cancel()).await;
    }
    let _ = ended;
    Ok(())
}

/// The access token for the page's calls to the server, replaced first when it is near its end
/// (or `fresh` is asked). None when the app is not signed in, or its sign-in has ended (60 days
/// unused, signed out elsewhere, the account closed). Fails with "offline" when a new token was
/// needed and the server could not be reached.
#[tauri::command]
pub async fn auth_token(app: AppHandle, args: TokenArgs) -> Result<Option<TokenOut>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let auth = app.state::<Auth>();
        let out = |a: Access| Some(TokenOut { token: a.token, expires: a.expires });
        let good = |auth: &Auth| {
            let access = auth.inner.lock().unwrap().access.clone();
            access.filter(|a| a.expires > now_ms() + FRESH_MARGIN_MS)
        };
        if !args.fresh {
            if let Some(access) = good(&auth) {
                return Ok(out(access));
            }
        }
        let _one = auth.refreshing.lock().unwrap();
        // another call may have got a new one while this one waited
        if !args.fresh {
            if let Some(access) = good(&auth) {
                return Ok(out(access));
            }
        }
        let Some(refresh) = auth.refresh_token(&app) else {
            return Ok(None);
        };
        let traded = trade(
            &server(),
            &[("grant_type", "refresh_token"), ("client_id", CLIENT_ID), ("refresh_token", &refresh)],
        );
        match traded {
            Traded::Pair(pair) => Ok(out(auth.take(&app, pair))),
            Traded::Offline => Err(OFFLINE.to_string()),
            Traded::Refused(_) => {
                auth.forget(&app);
                Ok(None)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Signs the app out: the server is told to end the connection (best effort: with no network the
/// tokens are forgotten here all the same, and the server's copy runs out by itself).
#[tauri::command]
pub async fn auth_sign_out(app: AppHandle, args: NoArgs) -> Result<(), String> {
    let _ = args;
    tauri::async_runtime::spawn_blocking(move || {
        let auth = app.state::<Auth>();
        auth.end_pending(CANCELLED);
        if let Some(refresh) = auth.refresh_token(&app) {
            let _ = post_form(&format!("{}/oauth/revoke", server()), &[("token", &refresh)]);
        }
        auth.forget(&app);
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{base64url, challenge_of, code_from, test_server};

    #[test]
    fn base64url_is_unpadded_and_url_safe() {
        assert_eq!(base64url(b""), "");
        assert_eq!(base64url(b"f"), "Zg");
        assert_eq!(base64url(b"fo"), "Zm8");
        assert_eq!(base64url(b"foo"), "Zm9v");
        assert_eq!(base64url(&[0xfb, 0xff, 0xfe]), "-__-");
        assert_eq!(base64url(&[0u8; 32]).len(), 43);
    }

    #[test]
    fn the_challenge_is_the_one_rfc_7636_gives() {
        // RFC 7636 appendix B
        assert_eq!(challenge_of("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn a_code_is_taken_only_from_this_sign_in() {
        assert_eq!(code_from("http://127.0.0.1:5000/signed-in?code=abc&state=s1&iss=x", "s1").as_deref(), Ok("abc"));
        assert_eq!(code_from("build.rodeo.app:/signed-in?code=abc&state=s1", "s1").as_deref(), Ok("abc"));
        assert!(code_from("http://127.0.0.1:5000/signed-in?code=abc&state=other", "s1").is_err());
        assert!(code_from("http://127.0.0.1:5000/signed-in?code=abc", "s1").is_err());
        assert!(code_from("http://127.0.0.1:5000/signed-in?state=s1", "s1").is_err());
        assert_eq!(code_from("http://127.0.0.1:5000/signed-in?error=access_denied&state=s1", "s1").unwrap_err(), "cancelled");
    }

    #[test]
    fn a_test_server_is_https_or_this_machine() {
        assert_eq!(test_server("http://127.0.0.1:8080").as_deref(), Some("http://127.0.0.1:8080"));
        assert_eq!(test_server("http://localhost:8080/").as_deref(), Some("http://localhost:8080"));
        assert_eq!(test_server("https://staging.example.com").as_deref(), Some("https://staging.example.com"));
        assert_eq!(test_server("http://example.com"), None);
        assert_eq!(test_server("https://example.com/path"), None);
        assert_eq!(test_server("file:///etc/passwd"), None);
    }
}
