//! ../src/sniff.ts's sniffOf in Rust, step for step: the reason a file's bytes are not the format's, or None when they may
//! be. A compound file (Solid Edge, IronCAD, Alibre) must hold the stream names its format writes, read from the directory
//! alone; CATIA's V5 container opens with its magic; a ZIP package (eDrawings, Creo View) must hold its structure member;
//! a Shapr3D file is a ZIP with its workspace database or that database alone; a Plasticity file opens with its name.
//! A damaged file (a directory or ZIP the reader can't open) is handed to the TypeScript, which gives the reason.

use rodeo_codecs::cfb::{is_compound_file, read_compound_file};
use rodeo_codecs::unzip::unzip;
use rodeo_format::wasm::to_typescript;
use std::collections::HashSet;

type R<T> = Result<T, String>;

const CATIA_MAGIC: [u8; 8] = [0x56, 0x35, 0x5f, 0x43, 0x46, 0x56, 0x32, 0x00];

/// The reason the file is not the format's, or None when it may be (the sniff before the format's module is loaded).
pub fn sniff_of(format: &str, bytes: &[u8]) -> R<Option<String>> {
    Ok(match format {
        "solidedge" | "ironcad" | "alibre" => {
            if !is_compound_file(bytes) {
                return Ok(Some("it is not a compound file".to_string()));
            }
            let compound = read_compound_file(bytes).map_err(|_| to_typescript("its compound file directory is damaged"))?;
            let mut names: HashSet<String> = HashSet::new();
            for path in compound.names() {
                for part in path.split('/') {
                    names.insert(part.to_lowercase());
                }
            }
            let has = |parts: &[&str]| parts.iter().all(|p| names.contains(*p));
            let found = match format {
                "solidedge" => has(&["jsiteslist", "psmroots"]) || has(&["familyinfo", "fopublishdata"]),
                "ironcad" => has(&["brep data", "shape data", "document data"]),
                _ => has(&["step_data"]) && (has(&["sab_data"]) || has(&["constituents"])),
            };
            if found {
                None
            } else {
                Some(
                    match format {
                        "solidedge" => "no Solid Edge streams (JSitesList and PSMroots) are in it",
                        "ironcad" => "no IronCAD scene streams (Brep Data, Shape Data, Document Data) are in it",
                        _ => "no Alibre streams (STEP_DATA with SAB_DATA or CONSTITUENTS) are in it",
                    }
                    .to_string(),
                )
            }
        }
        "catia" => {
            if CATIA_MAGIC.iter().enumerate().all(|(i, b)| bytes.get(i) == Some(b)) {
                None
            } else {
                Some("it does not open with the V5_CFV2 container magic".to_string())
            }
        }
        "edrawings" | "pvz" => {
            let zip = unzip(bytes).map_err(|_| to_typescript("it is not a ZIP package"))?;
            let names = zip.names();
            let ok = if format == "edrawings" {
                names.iter().any(|n| *n == "eModel")
            } else {
                names.iter().any(|n| {
                    let b = n.as_bytes();
                    b.len() >= 4 && b[b.len() - 4..].eq_ignore_ascii_case(b".pvs")
                })
            };
            if ok {
                None
            } else if format == "edrawings" {
                Some("it has no eModel member".to_string())
            } else {
                Some("it has no .pvs structure member".to_string())
            }
        }
        "shapr3d" => {
            if bytes.starts_with(b"SQLite format 3\0") {
                return Ok(None);
            }
            let zip = unzip(bytes).map_err(|_| to_typescript("it is neither a ZIP package nor a workspace database"))?;
            if zip.names().iter().any(|n| *n == "workspace") {
                None
            } else {
                Some("it has no workspace member".to_string())
            }
        }
        "plasticity" => {
            if bytes.starts_with(b"plasticity") {
                None
            } else {
                Some("it does not open with Plasticity's signature".to_string())
            }
        }
        _ => None,
    })
}
