//! read.ts's parseDwg, whole, in one module call (operation 1): readDwg (the file's sections, header, classes, objects and
//! ACIS data), partsOf, assemble, and the info parseDwg spreads after the drawing (info, summary, preview, appInfo).
//! Operation 3 is the same with the entities as flat arrays (src/dwgFlat.ts makes them back into objects).
//! Input: the bytes, then the pictures as a Map by upper-case name. Only the drawing crosses back, not the parts.

use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::source::Source;
use rodeo_format::Value;

use crate::assemble::{assemble, put, source_of};
use crate::classes::crc_failures_of;
use crate::info::info_entries;
use crate::parts::{parts_of, read_dwg, release_of};

/// parseDwg's oldCodeOf: the version code of a release before R13 (a key of OLD_RELEASES), from the first six bytes.
fn old_code_of(bytes: &[u8]) -> Option<String> {
    let code: String = bytes.iter().take(6).map(|&c| c as char).collect();
    crate::old::release_name(&code).map(|_| code)
}

/// parseDwgTs: the drawing and its info, with the xref files `sources` gives by upper-case name. A release before R13 is
/// read whole by parseDwgOld (no images or xrefs are given to it, as the TypeScript does not pass them either, and
/// strictCrc does not apply). With `strict`, a file whose checksums do not match is refused, as the TypeScript refuses it.
/// With `flat`, the entities come as dxf's flat arrays (operation 3, see assemble).
pub fn parse_dwg(bytes: &[u8], images: &Ordered<Vec<u8>>, sources: &rodeo_dxf::walk::Sources, strict: bool, flat: bool) -> Result<Value, String> {
    if let Some(code) = old_code_of(bytes) {
        return crate::old_draw::parse_dwg_old_as(bytes, &code, flat);
    }
    if strict {
        let bad = crc_failures_of(bytes)?;
        if let Some(first) = bad.first() {
            return Err(format!("the DWG's checksums do not match ({}; first: {})", bad.len(), first));
        }
    }
    let (db, header, info, version) = read_dwg(bytes)?;
    let parts = parts_of(&db, header.ltscale);
    let mut drawing = assemble(&db, parts, header.insunits, &release_of(bytes), images, sources, flat)?;
    for (k, v) in info_entries(&info, version, &header.variables) {
        put(&mut drawing, k.as_str(), v);
    }
    Ok(drawing)
}

/// read.ts's dwgSource: a DWG file read as an xref's file (old_source before R13, source_of after).
pub fn dwg_source(bytes: &[u8]) -> Result<Source, String> {
    if let Some(code) = old_code_of(bytes) {
        return crate::old_draw::old_source(bytes, &code);
    }
    let (db, header, _, _) = read_dwg(bytes)?;
    Ok(source_of(parts_of(&db, header.ltscale), header.insunits))
}

/// Operation 1: parseDwg(bytes, images, xref files, strictCrc). The xref files are [upper-case name, kind, data]: a
/// "dwg" one read by dwg_source, a "dxf" one by dxf's dxfSource (rodeo_dxf::xref_sources). Operation 3 (`flat`) is the
/// same read with the entities as flat arrays.
pub fn call(input: &Value, flat: bool) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let mut images: Ordered<Vec<u8>> = Ordered::default();
    for (k, v) in input.at(1).entries() {
        if let (Some(name), Some(data)) = (k.as_str(), v.as_bytes()) {
            images.set(name.to_string(), data.to_vec());
        }
    }
    let sources = rodeo_dxf::xref_sources(input.at(2), |kind, data| match (kind, data.as_bytes()) {
        ("dwg", Some(b)) => dwg_source(b),
        _ => Err(rodeo_format::wasm::to_typescript("an xref file of a kind dwg.wasm does not read")),
    })?;
    parse_dwg(bytes, &images, &sources, matches!(input.at(3), Value::Bool(true)), flat)
}
