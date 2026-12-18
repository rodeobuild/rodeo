//! An iPhone's or iPad's files, behind the same commands as a computer's (files.rs, recent.rs).
//!
//! A computer's app reads and writes any path its user can. Here a file outside the app's own
//! folder can be reached only through a grant the system makes when the user picks it, and there
//! is no dialog that asks where a new file should go before it exists. So:
//!
//! - Open: the system's picker (native/), the file opened where it is, with its grant. The grant
//!   lasts for the run; a bookmark finds the file again, with a new grant, in a later run.
//! - Save over a file the user picked: the bytes are written in the app's own temp folder, then
//!   put in the file's place through the system (so iCloud Drive and other storage hear of it).
//! - Save As, and exports: file_pick_save makes the file up under its name in the app's own temp
//!   folder (it is "staged"). When its write is committed the system asks where it goes: "Save to
//!   Files" for a drawing, after which the file's id names it there and Save goes back to it; the
//!   share sheet for an export.
//!
//! The page is given ids and names as on a computer, never a path.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};
use tauri_plugin_rodeo_native::{Granted, NativeExt};

use crate::files;
use crate::{Shell, ShellFile};

/// What write_end answers when the user put away the sheet that asks where a file goes.
pub const CANCELLED: &str = "cancelled";

/// Where a staged file goes once it is written.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Staged {
    /// "Save to Files": the user says where, and the editor goes on saving to the file there
    Save,
    /// the share sheet: a copy sent out
    Share,
}

/// A commit's result: where the file now is, and whether the commit gave it that place.
pub struct Committed {
    pub path: PathBuf,
    pub placed: bool,
}

const BOOKMARKS: &str = "bookmarks.json";

fn temp_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().temp_dir().map_err(|e| e.to_string())
}

/// The folder staged files are made in, each in a folder of its own so it keeps its exact name.
fn staging_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(temp_root(app)?.join("rodeo-out"))
}

/// The folder a write to one of the user's files is put together in.
fn writes_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(temp_root(app)?.join("rodeo-writes"))
}

/// Removes what an earlier run left in the app's temp folders: staged files never placed, and
/// writes never ended.
pub fn clean_leftovers(app: &AppHandle) {
    for dir in [staging_root(app), writes_root(app)].into_iter().flatten() {
        let _ = fs::remove_dir_all(dir);
    }
}

/// Notes a granted file's bookmark, and answers with the key the shell names the file by.
fn remember(shell: &Shell, granted: Granted) -> PathBuf {
    let path = PathBuf::from(&granted.path);
    let key = fs::canonicalize(&path).unwrap_or(path);
    if !granted.bookmark.is_empty() {
        shell.bookmarks.lock().unwrap().insert(key.clone(), granted.bookmark);
    }
    key
}

/// The system's file picker. Any file may be picked: the system knows few CAD formats by type, and
/// the editor says what it cannot open.
pub fn pick_open(app: &AppHandle, shell: &Shell, multiple: bool) -> Result<Vec<ShellFile>, String> {
    let granted = app.native().pick_open(multiple)?;
    Ok(granted
        .into_iter()
        .filter_map(|g| {
            let key = remember(shell, g);
            shell.describe_path(&key).ok()
        })
        .collect())
}

/// A file's own name from a suggested one: no folders, never empty.
pub fn plain_name(suggested: &str) -> String {
    let name = Path::new(suggested)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let name = name.trim().trim_start_matches('.').to_string();
    if name.is_empty() {
        "Untitled".to_string()
    } else {
        name
    }
}

/// Makes up a file under `suggested_name` in the app's own temp folder; the system asks where it
/// goes when its write is committed (see `commit`). Never cancelled here: there is nothing to ask yet.
pub fn pick_save(app: &AppHandle, shell: &Shell, suggested_name: &str, share: bool) -> Result<ShellFile, String> {
    let dir = staging_root(app)?.join(format!("{:016x}", rand::random::<u64>()));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = plain_name(suggested_name);
    let path = dir.join(&name);
    // it exists (empty) from now on, so its id names a real file
    fs::write(&path, []).map_err(|e| e.to_string())?;
    let id = shell.id_for(&path);
    let key = shell.path_of(&id)?;
    shell
        .staged
        .lock()
        .unwrap()
        .insert(key, if share { Staged::Share } else { Staged::Save });
    Ok(ShellFile {
        id,
        name,
        size: 0,
        modified: 0,
        folder: String::new(),
    })
}

/// A new temp file's path for a write to one of the user's files.
pub fn write_temp(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = writes_root(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{:032x}.tmp", rand::random::<u128>())))
}

/// Whether a write's temp file is beside its target, as a computer's is: then the target is in
/// the app's own folder (a kept copy), and a plain rename commits it.
pub fn beside(temp: &Path, target: &Path) -> bool {
    temp.parent().is_some() && temp.parent() == target.parent()
}

/// Commits a finished write (`temp`, closed) to `target`.
///
/// A staged file takes the bytes and is then handed to the system: placed where the user says,
/// or shared. `CANCELLED` when the sheet was put away; a staged drawing then stays staged, so the
/// next save of it asks again. Any other file is replaced through the system.
pub fn commit(app: &AppHandle, shell: &Shell, temp: &Path, target: &Path) -> Result<Committed, String> {
    let staged = shell.staged.lock().unwrap().get(target).copied();
    let Some(kind) = staged else {
        let (to, from) = (target.to_string_lossy(), temp.to_string_lossy());
        if let Err(e) = app.native().replace_file(&to, &from) {
            let _ = fs::remove_file(temp);
            return Err(e);
        }
        return Ok(Committed {
            path: target.to_path_buf(),
            placed: false,
        });
    };
    // both are in the app's own temp folder
    if let Err(e) = fs::rename(temp, target) {
        let _ = fs::remove_file(temp);
        return Err(files::io_err(e));
    }
    let at = target.to_string_lossy();
    match kind {
        Staged::Share => {
            if !app.native().share(&at)? {
                return Err(CANCELLED.to_string());
            }
            Ok(Committed {
                path: target.to_path_buf(),
                placed: false,
            })
        }
        Staged::Save => {
            let Some(granted) = app.native().export_file(&at)? else {
                return Err(CANCELLED.to_string());
            };
            let placed = remember(shell, granted);
            shell.staged.lock().unwrap().remove(target);
            shell.repoint(target, &placed);
            Ok(Committed { path: placed, placed: true })
        }
    }
}

/// Takes up a file the system handed the app (opened from Files, or shared to it): its path, once
/// its grant is held. None when it is not a file or can't be reached.
pub fn adopt(app: &AppHandle, url: &tauri::Url) -> Option<PathBuf> {
    if url.scheme() != "file" {
        return None;
    }
    let granted = app.native().adopt_file(url.as_str()).ok()?;
    Some(remember(&app.state::<Shell>(), granted))
}

/// Opens an https: or mailto: link outside the app.
pub fn open_link(app: &AppHandle, url: &str) -> Result<(), String> {
    app.native().open_link(url)
}

// ---- where a file is, in words ------------------------------------------------

/// "iPad" or "iPhone", for "On My iPad".
fn device() -> &'static str {
    // a simulator says which device it plays; a real one is asked its model
    let model = std::env::var("SIMULATOR_MODEL_IDENTIFIER").unwrap_or_else(|_| {
        let mut buf = [0u8; 64];
        let mut len = buf.len();
        let ok = unsafe {
            libc::sysctlbyname(
                c"hw.machine".as_ptr(),
                buf.as_mut_ptr().cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        } == 0;
        if ok {
            String::from_utf8_lossy(&buf[..len.min(buf.len())]).trim_end_matches('\0').to_string()
        } else {
            String::new()
        }
    });
    if model.starts_with("iPad") {
        "iPad"
    } else {
        "iPhone"
    }
}

/// The folder a file is in as the Files app would say it ("iCloud Drive › Projects", "On My iPad"),
/// to show beside its name. A long path into the system's storage would tell the user nothing.
pub fn folder_label(folder: &Path) -> String {
    folder_label_for(&folder.to_string_lossy(), device())
}

/// `folder_label` for a device named `device`: the part that needs no device to test.
pub fn folder_label_for(folder: &str, device: &str) -> String {
    let join = |place: String, rest: &str| -> String {
        let rest: Vec<&str> = rest.split('/').filter(|part| !part.is_empty()).collect();
        if rest.is_empty() {
            place
        } else {
            format!("{place} › {}", rest.join(" › "))
        }
    };
    if folder.contains("/tmp/rodeo-out/") || folder.contains("/tmp/rodeo-writes") {
        // a staged file has no place yet
        return String::new();
    }
    if let Some((_, rest)) = folder.split_once("/Mobile Documents/com~apple~CloudDocs") {
        return join("iCloud Drive".to_string(), rest);
    }
    if let Some((_, rest)) = folder.split_once("/File Provider Storage") {
        return join(format!("On My {device}"), rest);
    }
    // the app's own Documents folder, which Files shows as "On My iPad › Rodeo"
    if let Some((before, rest)) = folder.split_once("/Documents") {
        if before.contains("/Containers/Data/Application/") && (rest.is_empty() || rest.starts_with('/')) {
            return join(format!("On My {device} › Rodeo"), rest);
        }
    }
    // some other app's storage: its last folder is the most the path can say
    folder.rsplit('/').find(|part| !part.is_empty()).unwrap_or("").to_string()
}

// ---- bookmarks, for the recent list ---------------------------------------------

fn bookmarks_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(BOOKMARKS))
}

fn load_bookmarks(app: &AppHandle) -> HashMap<String, String> {
    bookmarks_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn store_bookmarks(app: &AppHandle, map: &HashMap<String, String>) {
    if let (Some(path), Ok(json)) = (bookmarks_path(app), serde_json::to_vec(map)) {
        let _ = files::write_atomic(&path, &json);
    }
}

/// Keeps `path`'s bookmark with the recent list, when this run has one for it. Called with the
/// recent list's lock held.
pub fn keep_bookmark(app: &AppHandle, shell: &Shell, path: &Path) {
    let Some(bookmark) = shell.bookmarks.lock().unwrap().get(path).cloned() else {
        return;
    };
    let mut map = load_bookmarks(app);
    map.insert(path.to_string_lossy().into_owned(), bookmark);
    store_bookmarks(app, &map);
}

/// Where each listed path is now, with its grant taken up: a file is found again through its
/// bookmark (it may have moved, and the app's own folder moves with every update), and one this
/// run already holds is left as it is. Bookmarks of paths no longer listed are forgotten. Answers
/// with the paths in the order given; a file that can't be found keeps its old path (the list
/// shows it as gone). Called with the recent list's lock held.
pub fn find_again(app: &AppHandle, shell: &Shell, paths: &[String]) -> Vec<String> {
    let mut map = load_bookmarks(app);
    let before = map.len();
    map.retain(|path, _| paths.contains(path));
    let mut changed = map.len() != before;
    let found: Vec<String> = paths
        .iter()
        .map(|path| {
            let held = shell.bookmarks.lock().unwrap().contains_key(Path::new(path));
            if held {
                return path.clone();
            }
            let Some(bookmark) = map.get(path).cloned() else {
                return path.clone();
            };
            match app.native().resolve_bookmark(&bookmark) {
                Ok(granted) => {
                    let fresh = granted.bookmark.clone();
                    let now = remember(shell, granted).to_string_lossy().into_owned();
                    if now != *path || (!fresh.is_empty() && fresh != bookmark) {
                        map.remove(path);
                        map.insert(now.clone(), if fresh.is_empty() { bookmark } else { fresh });
                        changed = true;
                    }
                    now
                }
                Err(_) => path.clone(),
            }
        })
        .collect();
    if changed {
        store_bookmarks(app, &map);
    }
    found
}

/// Forgets every bookmark (the recent list was cleared). Called with the recent list's lock held.
pub fn forget_bookmarks(app: &AppHandle) {
    store_bookmarks(app, &HashMap::new());
}

#[cfg(test)]
mod tests {
    use super::{beside, folder_label_for, plain_name};
    use std::path::Path;

    #[test]
    fn a_folder_reads_as_files_would_say_it() {
        let icloud = "/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs";
        assert_eq!(folder_label_for(icloud, "iPad"), "iCloud Drive");
        assert_eq!(folder_label_for(&format!("{icloud}/Projects/House"), "iPad"), "iCloud Drive › Projects › House");
        let local = "/private/var/mobile/Containers/Shared/AppGroup/1234/File Provider Storage";
        assert_eq!(folder_label_for(local, "iPhone"), "On My iPhone");
        assert_eq!(folder_label_for(&format!("{local}/Drawings"), "iPad"), "On My iPad › Drawings");
        let own = "/private/var/mobile/Containers/Data/Application/ABCD/Documents";
        assert_eq!(folder_label_for(own, "iPad"), "On My iPad › Rodeo");
        assert_eq!(folder_label_for(&format!("{own}/Site"), "iPad"), "On My iPad › Rodeo › Site");
        // a staged file has no place yet
        assert_eq!(folder_label_for("/private/var/mobile/Containers/Data/Application/ABCD/tmp/rodeo-out/00ff", "iPad"), "");
        // another app's storage: the last folder
        assert_eq!(folder_label_for("/private/var/mobile/Containers/Shared/AppGroup/99/Box/Jobs", "iPad"), "Jobs");
    }

    #[test]
    fn a_suggested_name_loses_its_folders() {
        assert_eq!(plain_name("Plan.rodeo"), "Plan.rodeo");
        assert_eq!(plain_name("a/b/Plan.vwx"), "Plan.vwx");
        assert_eq!(plain_name("../../etc/passwd"), "passwd");
        assert_eq!(plain_name(".hidden"), "hidden");
        assert_eq!(plain_name(""), "Untitled");
        assert_eq!(plain_name("  "), "Untitled");
    }

    #[test]
    fn a_temp_beside_its_target_is_the_apps_own_file() {
        assert!(beside(Path::new("/a/b/.x.tmp"), Path::new("/a/b/x")));
        assert!(!beside(Path::new("/tmp/w/1.tmp"), Path::new("/a/b/x")));
    }
}
