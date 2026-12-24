//! Rodeo's native shell: a native window that serves the web editor and answers the
//! commands defined in web/src/platform/shell.ts. The same crate is the desktop app (macOS,
//! Windows, Linux) and the iPhone and iPad app; what only one of them has is marked `desktop`
//! or `mobile`.

mod auth;
mod files;
// an iPhone's or iPad's files: picked and saved through the system, never by path alone
#[cfg(target_os = "ios")]
mod ios;
// an Android device's files: documents copied in and written back through their content addresses
#[cfg(target_os = "android")]
mod android;
mod kept;
mod recent;
#[cfg(desktop)]
mod update;
// the two update commands answer "unsupported": the App Store replaces the app
#[cfg(mobile)]
#[path = "update_mobile.rs"]
mod update;
mod window;
#[cfg(feature = "testhook")]
mod testhook;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
#[cfg(desktop)]
use tauri::{DragDropEvent, WindowEvent};

const INIT_JS: &str = include_str!("init.js");

#[cfg(feature = "testhook")]
const TEST_JS: &str = "\nwindow.__rodeoTest = true;";
#[cfg(not(feature = "testhook"))]
const TEST_JS: &str = "";

/// A file as the page sees it (ShellFile in shell.ts). Never a path.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShellFile {
    pub id: String,
    pub name: String,
    pub size: u64,
    /// mtime in ms since the epoch
    pub modified: u64,
    /// display only
    pub folder: String,
}

/// A write started by file_write_begin or kept_write_begin, not yet committed or dropped.
pub struct WriteInProgress {
    pub temp: PathBuf,
    pub target: PathBuf,
    pub file: std::fs::File,
    /// where the next appended chunk goes
    pub append_at: u64,
}

pub struct Shell {
    /// id -> path, for every id issued this run
    pub files: Mutex<HashMap<String, PathBuf>>,
    /// path -> id, so one path always has one id this run
    pub ids: Mutex<HashMap<PathBuf, String>>,
    /// files handed over before the page asked for them
    pub pending: Mutex<Vec<PathBuf>>,
    /// write token -> write
    pub writes: Mutex<HashMap<String, WriteInProgress>>,
    /// set by pending_take: from then on files are emitted, not queued
    pub ready: AtomicBool,
    /// set by window_close: the page has dealt with unsaved changes, the window closes
    pub closing: AtomicBool,
    /// when the page was last asked to close (or quit) and has not yet answered
    pub close_asked: Mutex<Option<Instant>>,
    /// the window's size and place was last saved
    pub window_saved: Mutex<Option<Instant>>,
    /// serialises the read-modify-write of the recent list
    pub recent_lock: Mutex<()>,
    /// set when the system ended the page and the shell loaded it again; page_stopped tells it once
    pub page_stopped: AtomicBool,
    /// iOS: for each file the system granted this run, the bookmark that finds it again in a later run
    #[cfg(target_os = "ios")]
    pub bookmarks: Mutex<HashMap<PathBuf, String>>,
    /// iOS: the files file_pick_save made up in the app's own folder, and where each goes once written
    #[cfg(target_os = "ios")]
    pub staged: Mutex<HashMap<PathBuf, ios::Staged>>,
    /// Android: each document's copy in the app's cache, with the document it is a copy of
    #[cfg(target_os = "android")]
    pub documents: Mutex<HashMap<PathBuf, android::Held>>,
    /// Android: the files staged for the share sheet, and where each goes once written
    #[cfg(target_os = "android")]
    pub staged: Mutex<HashMap<PathBuf, android::Staged>>,
}

impl Shell {
    fn new() -> Self {
        Shell {
            files: Mutex::new(HashMap::new()),
            ids: Mutex::new(HashMap::new()),
            pending: Mutex::new(Vec::new()),
            writes: Mutex::new(HashMap::new()),
            ready: AtomicBool::new(false),
            closing: AtomicBool::new(false),
            close_asked: Mutex::new(None),
            window_saved: Mutex::new(None),
            recent_lock: Mutex::new(()),
            page_stopped: AtomicBool::new(false),
            #[cfg(target_os = "ios")]
            bookmarks: Mutex::new(HashMap::new()),
            #[cfg(target_os = "ios")]
            staged: Mutex::new(HashMap::new()),
            #[cfg(target_os = "android")]
            documents: Mutex::new(HashMap::new()),
            #[cfg(target_os = "android")]
            staged: Mutex::new(HashMap::new()),
        }
    }

    /// The id for a path, the same one for the whole run.
    pub fn id_for(&self, path: &Path) -> String {
        let key = files::plain(std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()));
        let mut ids = self.ids.lock().unwrap();
        if let Some(id) = ids.get(&key) {
            return id.clone();
        }
        let id = format!("{:032x}", rand::random::<u128>());
        ids.insert(key.clone(), id.clone());
        self.files.lock().unwrap().insert(id.clone(), key);
        id
    }

    /// The file at `path`, described from the key the shell keeps for it (never the raw input).
    pub fn describe_path(&self, path: &Path) -> Result<ShellFile, String> {
        let id = self.id_for(path);
        let key = self.path_of(&id)?;
        files::describe(&id, &key)
    }

    /// Makes the id that named `old` name `new` from now on: a file that was written in the app's own
    /// folder and then put where the user said ("Save to Files") keeps the id the page has for it; an
    /// Android document's copy made again keeps its id the same way.
    #[cfg(mobile)]
    pub fn repoint(&self, old: &Path, new: &Path) {
        let mut ids = self.ids.lock().unwrap();
        if let Some(id) = ids.remove(old) {
            ids.insert(new.to_path_buf(), id.clone());
            self.files.lock().unwrap().insert(id, new.to_path_buf());
        }
    }

    /// The path behind an id the shell issued.
    pub fn path_of(&self, id: &str) -> Result<PathBuf, String> {
        self.files
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| "unknown file".to_string())
    }
}

/// Only the editor's own pages and about:blank may load in the window.
fn allowed(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        "about" => url.as_str() == "about:blank",
        _ => false,
    }
}

/// `tauri dev` and `tauri ios dev` serve the editor from a server on this machine in place of the
/// files built into the app: its pages may load too. Never in a build people use (`dev` is unset).
#[cfg(dev)]
fn allowed_in_dev(url: &tauri::Url, dev_url: Option<&tauri::Url>) -> bool {
    dev_url.is_some_and(|dev| url.scheme() == dev.scheme() && url.host_str() == dev.host_str() && url.port() == dev.port())
}

/// Calls window.__rodeoShell._emit(event, payload) in the main window.
pub fn emit(app: &AppHandle, event: &str, payload: Value) {
    if let Some(window) = app.get_webview_window("main") {
        let js = format!("window.__rodeoShell && window.__rodeoShell._emit({}, {});", json!(event), payload);
        let _ = window.eval(js);
    }
}

/// How files came to the app. The page opens each file it is handed as a drawing of its own; one dropped on the
/// window over a drawing is brought into that drawing instead, so a drop is marked.
#[derive(Clone, Copy, PartialEq)]
pub enum Handed {
    /// a double click, Open With, a drop on the app's icon, the command line, another app
    Opened,
    /// let go over the window
    Dropped,
}

/// A file as the page hears of it in an "open" event: marked `dropped` when it was, and otherwise as pending_take gives it.
fn as_handed(file: &ShellFile, how: Handed) -> Value {
    let mut file = json!(file);
    if how == Handed::Dropped {
        file["dropped"] = json!(true);
    }
    file
}

/// Hands files to the page: emitted as "open" when the page is ready, queued until then (no drawing is
/// open yet, so how they came no longer matters).
pub fn deliver(app: &AppHandle, paths: Vec<PathBuf>, how: Handed) {
    let shell = app.state::<Shell>();
    let paths: Vec<PathBuf> = paths.into_iter().filter(|p| p.is_file()).collect();
    if paths.is_empty() {
        return;
    }
    {
        // checked under the same lock pending_take holds while it sets `ready`
        let mut pending = shell.pending.lock().unwrap();
        if !shell.ready.load(Ordering::SeqCst) {
            pending.extend(paths);
            return;
        }
    }
    let files = paths.iter().filter_map(|p| shell.describe_path(p).ok()).map(|file| as_handed(&file, how)).collect::<Vec<_>>();
    emit(app, "open", json!(files));
}

/// Throws away every write not yet ended, removing its temp file (best effort): at exit, and when the
/// page that started them is gone.
fn drop_writes(shell: &Shell) {
    let writes: Vec<WriteInProgress> = shell.writes.lock().unwrap().drain().map(|(_, w)| w).collect();
    for write in writes {
        drop(write.file);
        let _ = std::fs::remove_file(&write.temp);
    }
}

/// The system ended the page (macOS: WebKit ends a page that takes more memory than it allows, which a
/// big import can, or its process crashed). Loads it again, as Tauri would by itself, but first notes it,
/// so the new page can say why it is back at the start (window::page_stopped); and files handed over until it
/// is ready wait for it (pending_take), as at start, instead of going to the page that is gone; its
/// unfinished saves are thrown away.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn page_ended(webview: &tauri::Webview) {
    let shell = webview.app_handle().state::<Shell>();
    {
        let _pending = shell.pending.lock().unwrap();
        shell.ready.store(false, Ordering::SeqCst);
    }
    // its saves will never be ended: the files stay as they were
    drop_writes(&shell);
    shell.page_stopped.store(true, Ordering::SeqCst);
    if let Err(e) = webview.reload() {
        eprintln!("rodeo: the page could not be loaded again: {e}");
    }
}

/// The one path a request to close or quit takes: the window's close button, ⌘Q from the menu,
/// and the app's own quit. When the page is ready and has not been asked in the last 4 s, it is
/// asked (the "close" event; it answers with window_close) and this returns true: the caller must
/// then prevent the close or exit. Otherwise (page not ready, or a second request) it returns false
/// and the caller lets it go.
#[cfg(desktop)]
pub fn request_quit(app: &AppHandle) -> bool {
    if window::ask_page_first(&app.state::<Shell>()) {
        emit(app, "close", json!(null));
        true
    } else {
        false
    }
}

/// The Quit item of the app menu, and the test bridge's /menu?id=quit: the same as closing the window.
#[cfg(desktop)]
pub fn menu_quit(app: &AppHandle) {
    if !request_quit(app) {
        app.exit(0);
    }
}

/// The Mac's menu bar: the app menu (with a custom Quit that asks about unsaved changes), Edit and
/// Window. No File, View or Help: the editor draws its own menu bar inside the window. There is no
/// ⌘W (the page uses it) and no Undo or Redo (the page handles ⌘Z itself).
#[cfg(target_os = "macos")]
fn build_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder};

    let about = AboutMetadata {
        name: Some("Rodeo".to_string()),
        version: Some(env!("CARGO_PKG_VERSION").to_string()),
        ..Default::default()
    };
    // a custom item, not the predefined quit, which would terminate without asking
    let quit = MenuItemBuilder::with_id("quit", "Quit Rodeo")
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;
    let app_menu = SubmenuBuilder::new(app, "Rodeo")
        .about(Some(about))
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;
    // the text fields need these for ⌘X ⌘C ⌘V ⌘A
    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window_menu = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &window_menu])
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // macOS only: Windows and Linux get no menu (Tauri sets none there)
    #[cfg(target_os = "macos")]
    let builder = builder.menu(build_menu);
    // in place of Tauri's own reload of a page the system ended, which says nothing to the page
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let builder = builder.on_web_content_process_terminate(page_ended);
    #[cfg(desktop)]
    let builder = builder
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "quit" {
                menu_quit(app);
            }
        })
        // first, as its docs require: a second launch hands its files here and exits
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let base = PathBuf::from(cwd);
            let paths: Vec<PathBuf> = args
                .iter()
                .skip(1)
                .map(|arg| {
                    let path = PathBuf::from(arg);
                    if path.is_absolute() {
                        path
                    } else {
                        base.join(path)
                    }
                })
                .filter_map(|path| std::fs::canonicalize(path).ok())
                .collect();
            deliver(app, paths, Handed::Opened);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        // used from Rust only (update.rs): the page is granted none of the plugin's commands
        .plugin(tauri_plugin_updater::Builder::new().build());
    // Rodeo's own calls into iOS and Android (native/): the system's file picker, Save to Files, the share sheet
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_rodeo_native::init());
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Shell::new())
        .manage(auth::Auth::default())
        .manage(update::Updates::default())
        .setup(|app| {
            let handle = app.handle().clone();

            // temp files of writes that a crash cut short
            if let Ok(dir) = handle.path().app_data_dir() {
                kept::clean_leftovers(&dir.join("recovery"));
            }

            // files written for "Save to Files" or the share sheet in an earlier run, and left behind
            #[cfg(target_os = "ios")]
            ios::clean_leftovers(&handle);
            #[cfg(target_os = "android")]
            android::clean_leftovers(&handle);

            // documents other apps hand the app, taken up as they come
            #[cfg(target_os = "android")]
            android::start_opened(&handle);

            let mut init = INIT_JS
                .replace("%RODEO_OS%", std::env::consts::OS)
                .replace("%RODEO_SERVER%", &auth::server());
            init.push_str(TEST_JS);

            #[cfg(dev)]
            let dev_url = app.config().build.dev_url.clone();
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .initialization_script(&init)
                .on_navigation(move |url| {
                    #[cfg(dev)]
                    if allowed_in_dev(url, dev_url.as_ref()) {
                        return true;
                    }
                    allowed(url)
                })
                // no windows of its own, and no downloads: the page saves through the shell's dialog
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false);
            // A desktop window has a title, a smallest size and a place: where it was last, when that
            // still fits a connected screen. A phone's or tablet's window is the screen (or the part
            // of it the system gives the app), and the system sizes it.
            #[cfg(desktop)]
            let builder = {
                let monitors = window::monitor_rects(&handle);
                let saved = window::load_saved(&handle).filter(|g| window::fits(g, &monitors));
                let builder = builder.title("Rodeo").min_inner_size(900.0, 600.0);
                match saved {
                    Some(g) => builder
                        .inner_size(g.width, g.height)
                        .position(g.x, g.y)
                        .maximized(g.maximized),
                    None => builder.inner_size(1440.0, 900.0).center(),
                }
            };
            // A test run must draw whether or not its window is in front, so its numbers don't
            // depend on what else is on the screen. The app people use keeps the system's saving.
            #[cfg(all(feature = "testhook", desktop))]
            let builder = builder
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                // above other windows, and never taking the keyboard: a covered WebKit view counts
                // as hidden and draws nothing, and a test must not type into someone's work
                .always_on_top(true)
                .focused(false);
            #[cfg(all(feature = "testhook", target_os = "macos"))]
            let builder = builder.visible(false);
            let window = builder.build()?;
            // After an update the app is started again in the background (Tauri's restart opens
            // it with `open -g`), which would leave its window behind the others. A launch from
            // the Dock or the Finder is in front already, and this changes nothing.
            #[cfg(all(target_os = "macos", not(feature = "testhook")))]
            let _ = window.set_focus();
            // WebKit also stops a covered window's frames altogether; a private switch turns that
            // off. Test builds only: nothing private is called in the app people use.
            #[cfg(all(feature = "testhook", target_os = "macos"))]
            {
                // The window is built hidden and shown only once the switch is set: WebKit reads
                // it when the view's visibility next changes, so setting it on a window already
                // covered would change nothing.
                let shown = window.clone();
                let _ = window.with_webview(move |webview| unsafe {
                    use objc2::{msg_send, runtime::AnyObject};
                    let view = webview.inner() as *mut AnyObject;
                    let _: () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
                    let _ = shown.show();
                });
            }

            // Native drag and drop stays on (the default): files dropped on the window open here.
            // The window's close asks the page first (see window.rs). A phone or tablet has no
            // close button, and its window is not moved or sized by hand.
            #[cfg(mobile)]
            let _ = &window;
            #[cfg(desktop)]
            let events_app = handle.clone();
            #[cfg(desktop)]
            let events_window = window.clone();
            #[cfg(desktop)]
            window.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    window::remember(&events_app, &events_window, true);
                    if request_quit(&events_app) {
                        api.prevent_close();
                    }
                }
                WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                    window::remember(&events_app, &events_window, false);
                }
                WindowEvent::DragDrop(drag) => match drag {
                    DragDropEvent::Enter { .. } => emit(&events_app, "drag", json!(true)),
                    DragDropEvent::Leave => emit(&events_app, "drag", json!(false)),
                    DragDropEvent::Drop { paths, .. } => {
                        emit(&events_app, "drag", json!(false));
                        deliver(&events_app, paths.clone(), Handed::Dropped);
                    }
                    _ => {}
                },
                _ => {}
            });

            // Files named on the command line (a double click on Windows and Linux).
            #[cfg(desktop)]
            {
                let startup: Vec<PathBuf> = std::env::args_os()
                    .skip(1)
                    .filter_map(|arg| std::fs::canonicalize(PathBuf::from(arg)).ok())
                    .collect();
                deliver(&handle, startup, Handed::Opened);
            }

            #[cfg(feature = "testhook")]
            testhook::start(&handle);

            Ok(())
        });

    // The test bridge's one extra command exists only in a testhook build.
    #[cfg(not(feature = "testhook"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        files::shell_info,
        files::file_pick_open,
        files::file_pick_save,
        files::file_stat,
        files::file_read,
        files::file_write_begin,
        files::write_chunk,
        files::write_end,
        files::file_reveal,
        files::pending_take,
        recent::recent_list,
        recent::recent_add,
        recent::recent_remove,
        recent::recent_clear,
        kept::kept_list,
        kept::kept_read,
        kept::kept_write_begin,
        kept::kept_remove,
        window::window_state,
        window::window_close,
        window::page_stopped,
        files::open_external,
        update::update_fetch,
        update::update_install,
        auth::auth_state,
        auth::auth_sign_in,
        auth::auth_cancel,
        auth::auth_token,
        auth::auth_sign_out,
    ]);
    #[cfg(feature = "testhook")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        files::shell_info,
        files::file_pick_open,
        files::file_pick_save,
        files::file_stat,
        files::file_read,
        files::file_write_begin,
        files::write_chunk,
        files::write_end,
        files::file_reveal,
        files::pending_take,
        recent::recent_list,
        recent::recent_add,
        recent::recent_remove,
        recent::recent_clear,
        kept::kept_list,
        kept::kept_read,
        kept::kept_write_begin,
        kept::kept_remove,
        window::window_state,
        window::window_close,
        window::page_stopped,
        files::open_external,
        update::update_fetch,
        update::update_install,
        auth::auth_state,
        auth::auth_sign_in,
        auth::auth_cancel,
        auth::auth_token,
        auth::auth_sign_out,
        testhook::test_result,
    ]);

    builder
        .build(tauri::generate_context!())
        .expect("error while building the Rodeo desktop app")
        .run(|app, event| match event {
            // macOS: "open with" and double clicks in the file manager
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let paths: Vec<PathBuf> = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
                deliver(app, paths, Handed::Opened);
            }
            // iOS: a file opened from Files or handed over by another app. It comes with a grant
            // that must be taken up before the file can be read; that asks the system and waits,
            // which must not happen on this (the main) thread.
            #[cfg(target_os = "ios")]
            RunEvent::Opened { urls } => {
                let app = app.clone();
                std::thread::spawn(move || {
                    // an address of the app's own scheme is a sign-in coming back from Safari
                    let paths: Vec<PathBuf> = urls
                        .iter()
                        .filter(|u| !auth::arrived(&app, u))
                        .filter_map(|u| ios::adopt(&app, u))
                        .collect();
                    deliver(&app, paths, Handed::Opened);
                });
            }
            // Quit the system asks for (the Dock, a log-out, an AppleScript quit where the window
            // is closed for it). An exit with a code is our own (window_close, the test bridge's
            // /quit) and goes through.
            #[cfg(desktop)]
            RunEvent::ExitRequested { code, api, .. } => {
                if code.is_none() && request_quit(app) {
                    api.prevent_exit();
                }
            }
            RunEvent::Exit => {
                // temp files of writes never ended are removed (best effort)
                drop_writes(&app.state::<Shell>());
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::{allowed, as_handed, Handed, ShellFile};
    use tauri::Url;

    fn allowed_url(text: &str) -> bool {
        allowed(&Url::parse(text).expect("a test address"))
    }

    #[test]
    fn only_the_editor_and_about_blank_may_load() {
        assert!(allowed_url("tauri://localhost/x"));
        assert!(allowed_url("https://tauri.localhost/x"));
        assert!(allowed_url("about:blank"));
        assert!(!allowed_url("https://example.com"));
        assert!(!allowed_url("tauri://evil"));
        assert!(!allowed_url("file:///etc/passwd"));
        assert!(!allowed_url("javascript:alert(1)"));
    }

    #[test]
    fn only_a_file_let_go_over_the_window_is_marked_dropped() {
        let file = ShellFile { id: "f1".into(), name: "a.dwg".into(), size: 3, modified: 1, folder: "Desktop".into() };
        assert_eq!(as_handed(&file, Handed::Opened), serde_json::json!(file));
        let dropped = as_handed(&file, Handed::Dropped);
        assert_eq!(dropped["dropped"], true);
        assert_eq!(dropped["name"], "a.dwg");
    }
}
