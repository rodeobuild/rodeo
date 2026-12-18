//! The update commands of web/src/platform/shell.ts on a phone or tablet, where an app never
//! replaces itself: the App Store or Google Play does. Both answer "unsupported", the same word a
//! desktop copy that can't replace itself gives, and shell_info says `updates: false`, so the page
//! offers nothing.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::files::NoArgs;

const UNSUPPORTED: &str = "unsupported";

/// Nothing is ever downloaded here; the type exists so both builds manage the same state.
#[derive(Default)]
pub struct Updates {}

#[derive(Deserialize)]
pub struct FetchArgs {
    #[allow(dead_code)]
    version: String,
}

#[derive(Serialize)]
pub struct Fetched {
    version: String,
}

pub fn can_update(_app: &AppHandle) -> bool {
    false
}

#[tauri::command]
pub async fn update_fetch(args: FetchArgs) -> Result<Fetched, String> {
    let _ = args;
    Err(UNSUPPORTED.to_string())
}

#[tauri::command]
pub async fn update_install(args: NoArgs) -> Result<(), String> {
    let _ = args;
    Err(UNSUPPORTED.to_string())
}
