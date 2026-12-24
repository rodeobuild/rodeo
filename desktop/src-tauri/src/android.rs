//! An Android device's files, behind the same commands as a computer's (files.rs, recent.rs), the way
//! ios.rs does it for an iPhone or iPad.
//!
//! Android has no paths for the files the user picks, only content addresses (`content://…`) with a
//! grant the system keeps for the app. So a document is copied in, and the copy is what the rest of
//! the shell sees:
//!
//! - Open, Save As and documents handed over by another app: the document is copied into the app's
//!   own cache (`rodeo-in/<random>/<name>`) through a descriptor, and the copy's path is given to the
//!   page as the file's id. The side table `Shell::documents` maps the copy to the document's address
//!   and what the document was like when it was copied (or last written).
//! - Save: the new bytes are put in the copy, then written back to the document through a descriptor
//!   ("wt"). When the document was changed by another app since, nothing is written ("changed"). When
//!   it cannot be written, the copy keeps the work and the error says why, so the page can offer Save As.
//! - Save As: the system's "Create document" makes the document; its copy is empty and written as above.
//! - Exports: staged under the cache and sent through the share sheet (FileProvider), as on iOS.
//! - Recent files: the document's address is kept beside the recent list (`documents.json`). Its copy
//!   is made again when it is gone (after a restart the cache may be cleared), and when it is opened
//!   again (recent_add), so the editor opens what the document holds now. A document that cannot be
//!   reached any more is "gone", as on the desktop.
//!
//! The page is given ids and names, never an address or a path outside the cache.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::os::fd::FromRawFd;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};
use tauri_plugin_rodeo_native::NativeExt;

use crate::files;
use crate::{Shell, ShellFile};

/// What a commit answers when the user backed out of the share sheet.
pub const CANCELLED: &str = "cancelled";
/// The page's error for a document written since it was copied in (SHELL_CHANGED).
pub const CHANGED: &str = "changed";

const DOCUMENTS: &str = "documents.json";

/// Where a staged file goes once it is written.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Staged {
    /// the share sheet: a copy sent out
    Share,
}

/// A copy's document, as it was when the copy was made (or last written).
#[derive(Clone, Debug, PartialEq)]
pub struct Held {
    pub uri: String,
    pub size: u64,
    /// ms since the epoch, as the provider gives it
    pub modified: u64,
}

fn cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    // the app's cache folder (Context.cacheDir): FileProvider shares what is under it
    app.path().cache_dir().map_err(|e| e.to_string())
}

fn in_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(cache_root(app)?.join("rodeo-in"))
}

fn out_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(cache_root(app)?.join("rodeo-out"))
}

fn writes_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(cache_root(app)?.join("rodeo-writes"))
}

/// A new folder of its own under `root`, so a file keeps its exact name.
fn fresh_dir(root: &Path) -> PathBuf {
    root.join(format!("{:016x}", rand::random::<u64>()))
}

/// A file's own name from a suggested one: no folders, never empty.
fn plain_name(suggested: &str) -> String {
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

/// The path as the shell keeps it: canonical, as Shell::id_for makes it.
fn key_of(path: &Path) -> PathBuf {
    files::plain(fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()))
}

/// Removes what an earlier run left behind: staged files never sent, writes never ended, and copies
/// that no recent entry names any more.
pub fn clean_leftovers(app: &AppHandle) {
    for dir in [out_root(app), writes_root(app)].into_iter().flatten() {
        let _ = fs::remove_dir_all(dir);
    }
    let named: Vec<PathBuf> = load_documents(app).keys().map(PathBuf::from).collect();
    if let Ok(root) = in_root(app).and_then(|r| fs::canonicalize(r).map_err(|e| e.to_string())) {
        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                let dir = entry.path();
                if !named.iter().any(|path| path.starts_with(&dir)) {
                    let _ = fs::remove_dir_all(dir);
                }
            }
        }
    }
}

/// Copies a document into the app's cache through its descriptor, and returns the copy's path.
/// Fails with "gone" when the document is no longer there or its grant was lost.
fn copy_in(app: &AppHandle, shell: &Shell, uri: &str) -> Result<PathBuf, String> {
    let info = app.native().stat_document(uri)?;
    let dir = fresh_dir(&in_root(app)?);
    fs::create_dir_all(&dir).map_err(files::io_err)?;
    let path = dir.join(plain_name(&info.name));
    let copied = (|| -> Result<(), String> {
        let fd = app.native().open_document(uri, "r")?;
        // SAFETY: the descriptor was detached by the plugin for this call alone; File owns it now
        let mut source = unsafe { File::from_raw_fd(fd) };
        let mut copy = File::create(&path).map_err(files::io_err)?;
        io::copy(&mut source, &mut copy).map_err(files::io_err)?;
        copy.flush().map_err(files::io_err)
    })();
    if let Err(e) = copied {
        let _ = fs::remove_dir_all(&dir);
        return Err(e);
    }
    let key = key_of(&path);
    shell.documents.lock().unwrap().insert(
        key.clone(),
        Held {
            uri: uri.to_string(),
            size: info.size,
            modified: info.modified,
        },
    );
    Ok(key)
}

/// The system's document picker: each document chosen is copied in. Empty when backed out of.
pub fn pick_open(app: &AppHandle, shell: &Shell, multiple: bool) -> Result<Vec<ShellFile>, String> {
    let picked = app.native().pick_documents(multiple)?;
    let mut out = Vec::new();
    for document in picked {
        let key = copy_in(app, shell, &document.uri)?;
        out.push(shell.describe_path(&key)?);
    }
    Ok(out)
}

/// Save As: "Create document" makes the new document under the name the user chose, and its copy is
/// the file the editor writes. An export is staged under the cache for the share sheet instead.
/// None when the user backed out of the picker.
pub fn pick_save(app: &AppHandle, shell: &Shell, suggested_name: &str, share: bool) -> Result<Option<ShellFile>, String> {
    if share {
        let dir = fresh_dir(&out_root(app)?);
        fs::create_dir_all(&dir).map_err(files::io_err)?;
        let path = dir.join(plain_name(suggested_name));
        fs::write(&path, []).map_err(files::io_err)?;
        let key = key_of(&path);
        shell.staged.lock().unwrap().insert(key.clone(), Staged::Share);
        return shell.describe_path(&key).map(Some);
    }
    let Some(document) = app.native().create_document(&plain_name(suggested_name))? else {
        return Ok(None);
    };
    let dir = fresh_dir(&in_root(app)?);
    fs::create_dir_all(&dir).map_err(files::io_err)?;
    let path = dir.join(plain_name(&document.name));
    fs::write(&path, []).map_err(files::io_err)?;
    let key = key_of(&path);
    let now = app.native().stat_document(&document.uri)?;
    shell.documents.lock().unwrap().insert(
        key.clone(),
        Held {
            uri: document.uri,
            size: now.size,
            modified: now.modified,
        },
    );
    shell.describe_path(&key).map(Some)
}

/// A new temp file's path for a write to one of the user's files (kept in the cache, not beside it).
pub fn write_temp(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = writes_root(app)?;
    fs::create_dir_all(&dir).map_err(files::io_err)?;
    Ok(dir.join(format!("{:032x}.tmp", rand::random::<u128>())))
}

/// Whether a write's temp file is beside its target: then the target is one of the app's own
/// kept files, and a plain rename commits it.
pub fn beside(temp: &Path, target: &Path) -> bool {
    temp.parent().is_some() && temp.parent() == target.parent()
}

/// Commits a finished write (`temp`, closed) to `target`: a copy's bytes go back to its document;
/// a staged export is sent through the share sheet. Any other file is replaced in place.
pub fn commit(app: &AppHandle, shell: &Shell, temp: &Path, target: &Path) -> Result<(), String> {
    let replace = || fs::rename(temp, target).map_err(|e| {
        let _ = fs::remove_file(temp);
        files::io_err(e)
    });
    let staged = shell.staged.lock().unwrap().get(target).copied();
    if let Some(Staged::Share) = staged {
        replace()?;
        shell.staged.lock().unwrap().remove(target);
        let shared = app.native().share_file(&target.to_string_lossy(), &files::name_of(target))?;
        return if shared { Ok(()) } else { Err(CANCELLED.to_string()) };
    }
    let held = shell.documents.lock().unwrap().get(target).cloned();
    let Some(held) = held else {
        return replace();
    };
    // the copy takes the bytes first: a failed write to the document leaves them there
    replace()?;
    let now = app.native().stat_document(&held.uri)?;
    if (now.size, now.modified) != (held.size, held.modified) {
        return Err(CHANGED.to_string());
    }
    let written = (|| -> Result<(), String> {
        let fd = app.native().open_document(&held.uri, "wt")?;
        // SAFETY: as in copy_in, the descriptor is owned by File from here
        let mut sink = unsafe { File::from_raw_fd(fd) };
        let mut source = File::open(target).map_err(files::io_err)?;
        // Read and written in pieces, not io::copy: that asks the kernel to copy from one file to
        // the other, and between two files of the shared storage the call never came back.
        let mut piece = vec![0u8; 256 * 1024];
        loop {
            let n = source.read(&mut piece).map_err(files::io_err)?;
            if n == 0 {
                break;
            }
            sink.write_all(&piece[..n]).map_err(files::io_err)?;
        }
        sink.flush().map_err(files::io_err)
    })();
    written.map_err(|e| format!("could not be written: {e}"))?;
    let after = app.native().stat_document(&held.uri)?;
    shell.documents.lock().unwrap().insert(
        target.to_path_buf(),
        Held {
            uri: held.uri,
            size: after.size,
            modified: after.modified,
        },
    );
    Ok(())
}

/// Takes up a document another app handed the app (VIEW or SEND with a content address): a copy of it.
pub fn adopt(app: &AppHandle, uri: &str) -> Option<PathBuf> {
    copy_in(app, &app.state::<Shell>(), uri).ok()
}

/// Waits for the documents the system hands the app (nextOpened) and takes each up as it comes, in
/// place of RunEvent::Opened on iOS. Stops when the plugin is gone.
pub fn start_opened(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        let Ok(uris) = app.native().next_opened() else {
            return;
        };
        let paths: Vec<PathBuf> = uris.iter().filter_map(|uri| adopt(&app, uri)).collect();
        crate::deliver(&app, paths, crate::Handed::Opened);
    });
}

/// Opens an https: or mailto: link outside the app.
pub fn open_link(app: &AppHandle, url: &str) -> Result<(), String> {
    app.native().open_link(url)
}

// ---- the document addresses kept beside the recent list ----------------------------------

fn documents_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(DOCUMENTS))
}

/// Copy path -> document address, for the recent list.
fn load_documents(app: &AppHandle) -> HashMap<String, String> {
    documents_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn store_documents(app: &AppHandle, map: &HashMap<String, String>) {
    if let (Some(path), Ok(json)) = (documents_path(app), serde_json::to_vec(map)) {
        let _ = files::write_atomic(&path, &json);
    }
}

/// Keeps the address of the recent file at `path` with the recent list, when this run holds one for it.
/// Called with the recent list's lock held.
pub fn keep_bookmark(app: &AppHandle, shell: &Shell, path: &Path) {
    let Some(held) = shell.documents.lock().unwrap().get(path).cloned() else {
        return;
    };
    let mut map = load_documents(app);
    map.insert(path.to_string_lossy().into_owned(), held.uri);
    store_documents(app, &map);
}

/// Copies a recent document in again, now, so that opening it shows what the document holds. The new
/// copy takes the old one's place for the file's id; the old copy is removed. A document that can't be
/// reached keeps the copy it has. Called with the recent list's lock held.
pub fn refresh(app: &AppHandle, shell: &Shell, path: &Path) -> Result<(), String> {
    let Some(held) = shell.documents.lock().unwrap().get(path).cloned() else {
        return Ok(());
    };
    let fresh = copy_in(app, shell, &held.uri)?;
    shell.repoint(path, &fresh);
    shell.documents.lock().unwrap().remove(path);
    if let Some(dir) = path.parent() {
        let _ = fs::remove_dir_all(dir);
    }
    let mut map = load_documents(app);
    map.remove(&path.to_string_lossy().into_owned());
    map.insert(fresh.to_string_lossy().into_owned(), held.uri);
    store_documents(app, &map);
    Ok(())
}

/// Where each listed copy is now. A copy still there is kept; one that is gone is copied in again from
/// its document, and its new path is answered (the recent list shows it as gone when that fails). Paths
/// no longer listed are forgotten. Called with the recent list's lock held.
pub fn find_again(app: &AppHandle, shell: &Shell, paths: &[String]) -> Vec<String> {
    let mut map = load_documents(app);
    let before = map.len();
    map.retain(|path, _| paths.contains(path));
    let mut changed = map.len() != before;
    let found: Vec<String> = paths
        .iter()
        .map(|path| {
            if Path::new(path).is_file() {
                return path.clone();
            }
            let Some(uri) = map.get(path).cloned() else {
                return path.clone();
            };
            match copy_in(app, shell, &uri) {
                Ok(fresh) => {
                    let now = fresh.to_string_lossy().into_owned();
                    map.remove(path);
                    map.insert(now.clone(), uri);
                    changed = true;
                    now
                }
                Err(_) => path.clone(),
            }
        })
        .collect();
    if changed {
        store_documents(app, &map);
    }
    found
}

/// Forgets every document address (the recent list was cleared). Called with the recent list's lock held.
pub fn forget_bookmarks(app: &AppHandle) {
    store_documents(app, &HashMap::new());
}

#[cfg(test)]
mod tests {
    use super::{beside, plain_name};
    use std::path::Path;

    #[test]
    fn a_suggested_name_loses_its_folders() {
        assert_eq!(plain_name("Plan.rodeo"), "Plan.rodeo");
        assert_eq!(plain_name("content://x/Plan.vwx"), "Plan.vwx");
        assert_eq!(plain_name("../../etc/passwd"), "passwd");
        assert_eq!(plain_name(".hidden"), "hidden");
        assert_eq!(plain_name(""), "Untitled");
    }

    #[test]
    fn a_temp_beside_its_target_is_the_apps_own_file() {
        assert!(beside(Path::new("/c/rodeo-in/a/.x.tmp"), Path::new("/c/rodeo-in/a/x")));
        assert!(!beside(Path::new("/c/rodeo-writes/1.tmp"), Path::new("/c/rodeo-in/a/x")));
    }
}
