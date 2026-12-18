//! Rodeo's own calls into iOS and iPadOS, for the shell's Rust: the system's file picker (files
//! opened where they are, with the grant that lets the app read and write them), "Save to Files",
//! the share sheet, and links. The Swift is in ios/Sources/RodeoNativePlugin.swift.
//!
//! The page is granted none of this: the plugin has no commands. The shell's own commands
//! (web/src/platform/shell.ts) call it, and give the page ids, never paths.
//!
//! Every call here blocks until the system (and often the user) has answered, so none may be made
//! on the main thread: the shell's commands are async and run off it.

#![cfg(target_os = "ios")]

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};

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
            let handle = api.register_ios_plugin(init_plugin_rodeo_native)?;
            app.manage(Native(handle));
            Ok(())
        })
        .build()
}
