//! read.ts's parseDwg, whole, in one module call (operation 1): readDwg (the file's sections, header, classes, objects and
//! ACIS data), partsOf, assemble, and the info parseDwg spreads after the drawing (info, summary, preview, appInfo).
//! Input: the bytes, then the pictures as a Map by upper-case name. Only the drawing crosses back, not the parts.

use rodeo_dxf::ordered::Ordered;
use rodeo_format::Value;

use crate::assemble::{assemble, put};
use crate::info::info_entries;
use crate::parts::{parts_of, read_dwg, release_of};

/// parseDwg's oldCodeOf: the version code of a release before R13 (a key of OLD_RELEASES), from the first six bytes.
fn old_code_of(bytes: &[u8]) -> Option<String> {
    let code: String = bytes.iter().take(6).map(|&c| c as char).collect();
    crate::old::release_name(&code).map(|_| code)
}

/// parseDwg of a file with no xref files given: the drawing and its info. A release before R13 is read whole by parseDwgOld
/// (no images are given to it, as the TypeScript does not pass them either).
pub fn parse_dwg(bytes: &[u8], images: &Ordered<Vec<u8>>) -> Result<Value, String> {
    if let Some(code) = old_code_of(bytes) {
        return crate::old_draw::parse_dwg_old(bytes, &code);
    }
    let (db, header, info, version) = read_dwg(bytes)?;
    let parts = parts_of(&db, header.ltscale);
    let mut drawing = assemble(&db, &parts, header.insunits, &release_of(bytes), images)?;
    for (k, v) in info_entries(&info, version, &header.variables) {
        put(&mut drawing, k.as_str(), v);
    }
    Ok(drawing)
}

/// Operation 1: parseDwg(bytes, no xrefs, images).
pub fn call(input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let mut images: Ordered<Vec<u8>> = Ordered::default();
    for (k, v) in input.at(1).entries() {
        if let (Some(name), Some(data)) = (k.as_str(), v.as_bytes()) {
            images.set(name.to_string(), data.to_vec());
        }
    }
    parse_dwg(bytes, &images)
}
