//! Rodeo's own calls into iOS and iPadOS, for the shell's Rust: the system's file picker (files
//! opened where they are, with the grant that lets the app read and write them), "Save to Files",
//! the share sheet, and links. The Swift is in ios/Sources/RodeoNativePlugin.swift.
//!
//! The page is granted none of this: the plugin has no commands. The shell's own commands
//! (web/src/platform/shell.ts) call it, and give the page ids, never paths.
//!
//! Every call here blocks until the system (and often the user) has answered, so none may be made
//! on the main thread: the shell's commands are async and run off it.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_rodeo_native);

/// A file this run may read and write: where it is, and a bookmark that finds it again (with the
/// grant) in a later run. The bookmark is base64, and empty when the system would not make one.
#[derive(Debug, Clone, Deserialize)]
pub struct Granted {
    pub path: String,
    pub bookmark: String,
}

#[derive(Deserialize)]
struct GrantedList {
    files: Vec<Granted>,
}

#[derive(Deserialize)]
struct GrantedOne {
    file: Option<Granted>,
}

#[derive(Deserialize)]
struct Shared {
    completed: bool,
}

#[derive(Serialize)]
struct PickArgs {
    multiple: bool,
}

#[derive(Serialize)]
struct PathArgs<'a> {
    path: &'a str,
}

#[derive(Serialize)]
struct BookmarkArgs<'a> {
    bookmark: &'a str,
}

#[derive(Serialize)]
struct ReplaceArgs<'a> {
    target: &'a str,
    source: &'a str,
}

#[derive(Serialize)]
struct LinkArgs<'a> {
    url: &'a str,
}

#[derive(Serialize)]
struct SignInArgs<'a> {
    url: &'a str,
    scheme: &'a str,
}

#[derive(Serialize)]
struct SecretArgs<'a> {
    key: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<&'a str>,
}

#[derive(Deserialize)]
struct Arrived {
    url: String,
}

#[derive(Deserialize)]
struct Secret {
    value: Option<String>,
}

/// The native side, kept in the app's state (see NativeExt).
pub struct Native<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Native<R> {
    /// Calls the Swift method `name`; a refusal comes back as the plain text it gave ("gone").
    fn call<T: DeserializeOwned>(&self, name: &str, args: impl Serialize) -> Result<T, String> {
        use tauri::plugin::mobile::PluginInvokeError;
        self.0.run_mobile_plugin::<T>(name, args).map_err(|e| match e {
            PluginInvokeError::InvokeRejected(refused) => refused.message.unwrap_or_else(|| "refused".to_string()),
            other => other.to_string(),
        })
    }

    /// The system's file picker; empty when cancelled.
    pub fn pick_open(&self, multiple: bool) -> Result<Vec<Granted>, String> {
        self.call::<GrantedList>("pickOpen", PickArgs { multiple }).map(|out| out.files)
    }

    /// "Save to Files" for a file in the app's own folder: the file where the user put it, or
    /// None when cancelled (the file stays where it was).
    pub fn export_file(&self, path: &str) -> Result<Option<Granted>, String> {
        self.call::<GrantedOne>("exportFile", PathArgs { path }).map(|out| out.file)
    }

    /// Takes up a file the system handed the app (a `file:` URL: opened from Files, shared to the app).
    pub fn adopt_file(&self, url: &str) -> Result<Granted, String> {
        self.call::<GrantedOne>("adoptFile", LinkArgs { url })?
            .file
            .ok_or_else(|| "gone".to_string())
    }

    /// The file a bookmark names, with its grant; "gone" when it is no longer there.
    pub fn resolve_bookmark(&self, bookmark: &str) -> Result<Granted, String> {
        self.call::<GrantedOne>("resolveBookmark", BookmarkArgs { bookmark })?
            .file
            .ok_or_else(|| "gone".to_string())
    }

    /// Puts the finished file `source` (in the app's own folder) in `target`'s place.
    pub fn replace_file(&self, target: &str, source: &str) -> Result<(), String> {
        self.call::<Option<serde::de::IgnoredAny>>("replaceFile", ReplaceArgs { target, source })
            .map(|_| ())
    }

    /// The share sheet for a finished file; false when it was put away without sending the file.
    pub fn share(&self, path: &str) -> Result<bool, String> {
        self.call::<Shared>("share", PathArgs { path }).map(|out| out.completed)
    }

    /// Opens a link outside the app.
    pub fn open_link(&self, url: &str) -> Result<(), String> {
        self.call::<Option<serde::de::IgnoredAny>>("openLink", LinkArgs { url }).map(|_| ())
    }

    /// The system's sign-in sheet on `url`, until its page sends the person back to an address of
    /// `scheme`: that address. "cancelled" when the sheet was put away.
    pub fn web_sign_in(&self, url: &str, scheme: &str) -> Result<String, String> {
        self.call::<Arrived>("webSignIn", SignInArgs { url, scheme }).map(|out| out.url)
    }

    /// Puts the sign-in sheet away, if it is showing.
    pub fn web_sign_in_cancel(&self) -> Result<(), String> {
        self.call::<Option<serde::de::IgnoredAny>>("webSignInCancel", ()).map(|_| ())
    }

    /// Keeps a small secret in the Keychain under `key`, replacing what was there.
    pub fn secret_set(&self, key: &str, value: &str) -> Result<(), String> {
        self.call::<Option<serde::de::IgnoredAny>>("secretSet", SecretArgs { key, value: Some(value) })
            .map(|_| ())
    }

    /// The secret kept under `key`, or None.
    pub fn secret_get(&self, key: &str) -> Result<Option<String>, String> {
        self.call::<Secret>("secretGet", SecretArgs { key, value: None }).map(|out| out.value)
    }

    /// Forgets the secret kept under `key`.
    pub fn secret_delete(&self, key: &str) -> Result<(), String> {
        self.call::<Option<serde::de::IgnoredAny>>("secretDelete", SecretArgs { key, value: None })
            .map(|_| ())
    }
}

/// `app.native()`, for anything that reaches the app's state.
pub trait NativeExt<R: Runtime> {
    fn native(&self) -> &Native<R>;
}

impl<R: Runtime, T: Manager<R>> NativeExt<R> for T {
    fn native(&self) -> &Native<R> {
        self.state::<Native<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("rodeo-native")
        .setup(|app, api| {
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_rodeo_native)?;
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin("build.rodeo.nativeplugin", "RodeoNativePlugin")?;
            app.manage(Native(handle));
            Ok(())
        })
        .build()
}

// ---- Android (android/src/main/java/build/rodeo/nativeplugin/RodeoNativePlugin.kt) -------------
//
// Android has no paths for the files the user picks, only content addresses (`content://…`), so
// these calls return addresses and descriptors. The shell copies a document in (openFd "r") and
// writes it back the same way ("wt"); see src/android.rs.

/// A document the picker or Save As gave: its address, and what the provider says of it.
#[cfg(target_os = "android")]
#[derive(Debug, Clone, Deserialize)]
pub struct Document {
    pub uri: String,
    pub name: String,
    pub size: u64,
    pub modified: u64,
}

/// What `stat` says of a document now.
#[cfg(target_os = "android")]
#[derive(Debug, Clone, Deserialize)]
pub struct Stat {
    pub name: String,
    pub size: u64,
    pub modified: u64,
    /// the provider says the document can be written
    pub writable: bool,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct DocumentList {
    files: Vec<Document>,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct DocumentOne {
    file: Option<Document>,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct Fd {
    fd: i32,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct Opened {
    uris: Vec<String>,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct NameArgs<'a> {
    name: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct UriArgs<'a> {
    uri: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct OpenFdArgs<'a> {
    uri: &'a str,
    mode: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct ShareArgs<'a> {
    path: &'a str,
    name: &'a str,
}

#[cfg(target_os = "android")]
impl<R: Runtime> Native<R> {
    /// The system's document picker; empty when backed out of. Each document is one the app may
    /// read and write after a restart too (the grant is kept).
    pub fn pick_documents(&self, multiple: bool) -> Result<Vec<Document>, String> {
        self.call::<DocumentList>("pickOpen", PickArgs { multiple }).map(|out| out.files)
    }

    /// "Create document" with a name: the new empty document, or None when cancelled.
    pub fn create_document(&self, name: &str) -> Result<Option<Document>, String> {
        self.call::<DocumentOne>("createDocument", NameArgs { name }).map(|out| out.file)
    }

    /// The document as it is now; "gone" when it is no longer there or its grant was lost.
    pub fn stat_document(&self, uri: &str) -> Result<Stat, String> {
        self.call::<Stat>("stat", UriArgs { uri })
    }

    /// A descriptor on the document, for reading ("r") or writing from the start ("wt"). The
    /// caller owns it and must close it (File::from_raw_fd does).
    pub fn open_document(&self, uri: &str, mode: &str) -> Result<i32, String> {
        self.call::<Fd>("openFd", OpenFdArgs { uri, mode }).map(|out| out.fd)
    }

    /// The share sheet for a file under the app's cache folder.
    pub fn share_file(&self, path: &str, name: &str) -> Result<bool, String> {
        self.call::<Shared>("share", ShareArgs { path, name }).map(|out| out.completed)
    }

    /// The addresses the system handed the app (VIEW or SEND intents, the launch one included)
    /// since the last call; waits for the next one when there are none.
    pub fn next_opened(&self) -> Result<Vec<String>, String> {
        self.call::<Opened>("nextOpened", ()).map(|out| out.uris)
    }
}
