//! Updating the app from inside it: the commands update_fetch and update_install of
//! web/src/platform/shell.ts, on Tauri's updater plugin.
//!
//! The page finds out that a newer release exists (it asks GitHub's releases list) and names it by
//! its version alone. From that the shell makes the address of the release's manifest
//! (`latest.json`, written by the release workflow), reads from it which file is this system's, and
//! downloads it. The file is installed only when its signature was made with the key whose public
//! half is in tauri.conf.json, for the same version the manifest names, and only when that version
//! is newer than this one. The page never passes an address, and sees no path.
//!
//! The page cannot reach the plugin's own commands: capabilities/default.json grants none of them.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::files::NoArgs;
use crate::{window, Shell};

/// Where a release's files are; `desktop-v<version>/latest.json` under it is its manifest.
const RELEASES: &str = "https://github.com/rodeobuild/rodeo/releases/download";
/// How long the manifest may take to answer. The download itself has no limit.
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(20);
/// The page hears of a download's progress at most this often.
const PROGRESS_EVERY: Duration = Duration::from_millis(200);

/// Error texts the page tells apart (web/src/features/desktop).
const UNSUPPORTED: &str = "unsupported";
const BUSY: &str = "busy";
const NOT_NEWER: &str = "none";

#[derive(Default)]
pub struct Updates {
    /// an update that was downloaded and verified, waiting for update_install
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// one fetch or install at a time
    busy: AtomicBool,
}

/// Holds `Updates::busy` until dropped.
struct Busy<'a>(&'a AtomicBool);

impl<'a> Busy<'a> {
    fn take(flag: &'a AtomicBool) -> Result<Self, String> {
        if flag.swap(true, Ordering::SeqCst) {
            Err(BUSY.to_string())
        } else {
            Ok(Busy(flag))
        }
    }
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Deserialize)]
pub struct FetchArgs {
    version: String,
}

#[derive(Serialize)]
pub struct Fetched {
    version: String,
}

/// A release's version as the page may name it: three numbers of one to six digits, "0.10.2".
/// Anything else is refused, so nothing but digits and dots ever reaches the manifest's address.
pub fn release_version(text: &str) -> Option<String> {
    let parts: Vec<&str> = text.split('.').collect();
    let number = |p: &&str| !p.is_empty() && p.len() <= 6 && p.bytes().all(|b| b.is_ascii_digit());
    if parts.len() == 3 && parts.iter().all(number) {
        Some(text.to_string())
    } else {
        None
    }
}

/// The address of a release's manifest.
fn manifest_url(version: &str) -> Result<tauri::Url, String> {
    #[cfg(feature = "testhook")]
    let base = std::env::var("RODEO_UPDATE_BASE").unwrap_or_else(|_| RELEASES.to_string());
    #[cfg(not(feature = "testhook"))]
    let base = RELEASES.to_string();
    manifest_url_under(&base, version)
}

fn manifest_url_under(base: &str, version: &str) -> Result<tauri::Url, String> {
    format!("{}/desktop-v{version}/latest.json", base.trim_end_matches('/'))
        .parse::<tauri::Url>()
        .map_err(|e| e.to_string())
}

/// Whether this copy of the app can replace itself. Where it can't (run from the disk image it
/// came on, a build that is not one of the installers), the page offers the download page instead.
pub fn can_update(app: &AppHandle) -> bool {
    can_update_here(app)
}

/// macOS: the app must be a bundle on a volume that can be written. That rules out a copy run
/// straight from its disk image, and one macOS runs from a read-only copy of its own because it
/// was never moved out of the Downloads folder (app translocation).
#[cfg(target_os = "macos")]
fn can_update_here(_app: &AppHandle) -> bool {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    // <bundle>.app/Contents/MacOS/<binary>
    let Some(bundle) = exe.ancestors().nth(3) else {
        return false;
    };
    let in_macos_dir = exe.parent().is_some_and(|dir| dir.ends_with("Contents/MacOS"));
    if bundle.extension().and_then(|e| e.to_str()) != Some("app") || !in_macos_dir {
        return false;
    }
    let Ok(path) = CString::new(bundle.as_os_str().as_bytes()) else {
        return false;
    };
    let mut stat: libc::statfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statfs(path.as_ptr(), &mut stat) } != 0 {
        return false;
    }
    stat.f_flags & (libc::MNT_RDONLY as u32) == 0
}

/// Windows: only a copy the setup program installed. Its update is that setup program, run again.
#[cfg(target_os = "windows")]
fn can_update_here(_app: &AppHandle) -> bool {
    use tauri::utils::config::BundleType;
    matches!(tauri::utils::platform::bundle_type(), Some(BundleType::Nsis))
}

/// Linux: an AppImage that knows its own file (it is replaced in place), or a copy installed from
/// the .deb (the new package is installed over it, which asks for the administrator's password).
#[cfg(all(unix, not(target_os = "macos")))]
fn can_update_here(app: &AppHandle) -> bool {
    use tauri::utils::config::BundleType;
    match tauri::utils::platform::bundle_type() {
        Some(BundleType::AppImage) => app.env().appimage.is_some(),
        Some(BundleType::Deb) => true,
        _ => false,
    }
}

/// Downloads the release `version` and checks it; update_install then installs it. Fails with
/// "unsupported" when this copy cannot replace itself, "none" when the release is not newer than
/// this one, "busy" while another fetch or install runs, or with what went wrong.
#[tauri::command]
pub async fn update_fetch(app: AppHandle, updates: State<'_, Updates>, args: FetchArgs) -> Result<Fetched, String> {
    let version = release_version(&args.version).ok_or_else(|| "not a version".to_string())?;
    if !can_update(&app) {
        return Err(UNSUPPORTED.to_string());
    }
    let _busy = Busy::take(&updates.busy)?;
    // fetched already: nothing to download again
    if let Some((update, _)) = updates.ready.lock().unwrap().as_ref() {
        if update.version == version {
            return Ok(Fetched { version });
        }
    }

    let updater = app
        .updater_builder()
        .endpoints(vec![manifest_url(&version)?])
        .map_err(|e| e.to_string())?
        .timeout(MANIFEST_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| NOT_NEWER.to_string())?;
    // the manifest of the release asked for must be for that release
    if update.version != version {
        return Err(format!("the release {version} announces version {}", update.version));
    }

    let mut received: u64 = 0;
    let mut told = Instant::now();
    crate::emit(&app, "update", json!({ "received": 0, "total": null }));
    let progress_app = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                received += chunk as u64;
                if told.elapsed() >= PROGRESS_EVERY {
                    told = Instant::now();
                    crate::emit(&progress_app, "update", json!({ "received": received, "total": total }));
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;

    *updates.ready.lock().unwrap() = Some((update, bytes));
    Ok(Fetched { version })
}

/// Installs what update_fetch downloaded and starts the app again as the new version. The page
/// calls it once it has dealt with unsaved changes, as it does before window_close.
#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    shell: State<'_, Shell>,
    updates: State<'_, Updates>,
    args: NoArgs,
) -> Result<(), String> {
    let _ = args;
    let _busy = Busy::take(&updates.busy)?;
    let (update, bytes) = updates
        .ready
        .lock()
        .unwrap()
        .take()
        .ok_or_else(|| "nothing to install".to_string())?;

    // Windows: install() ends this process itself once the setup program has started, so the
    // window's place is saved before it, not after.
    if let Some(window) = app.get_webview_window("main") {
        window::remember(&app, &window, true);
    }
    // It checks the signature again, and may wait on the system's password prompt: off the
    // async threads. A failure leaves the app as it was, and nothing kept: the page offers the
    // download page.
    tauri::async_runtime::spawn_blocking(move || update.install(&bytes).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())??;

    // macOS and Linux: the new version is in place; this process is still the old one.
    shell.closing.store(true, Ordering::SeqCst);
    app.request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{manifest_url_under, release_version, RELEASES};

    #[test]
    fn only_three_plain_numbers_are_a_release_version() {
        assert_eq!(release_version("0.3.0").as_deref(), Some("0.3.0"));
        assert_eq!(release_version("12.0.345").as_deref(), Some("12.0.345"));
        for bad in [
            "",
            "1.2",
            "1.2.3.4",
            "v1.2.3",
            "1.2.x",
            "1..3",
            "1.2.3-beta",
            "1.2.3/../../x",
            "1.2.3?x=1",
            "1.2.3#x",
            " 1.2.3",
            "1.2.3 ",
            "1.2.+3",
            "1.2.３",
            "1234567.0.0",
        ] {
            assert!(release_version(bad).is_none(), "{bad:?} must be refused");
        }
    }

    #[test]
    fn the_manifest_is_the_named_release_s_latest_json() {
        assert_eq!(
            manifest_url_under(RELEASES, "0.3.0").unwrap().as_str(),
            "https://github.com/rodeobuild/rodeo/releases/download/desktop-v0.3.0/latest.json"
        );
        // a base with a slash at its end gives the same address
        assert_eq!(
            manifest_url_under("http://127.0.0.1:9/", "9.9.9").unwrap().as_str(),
            "http://127.0.0.1:9/desktop-v9.9.9/latest.json"
        );
    }
}
