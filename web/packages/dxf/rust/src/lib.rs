//! @rodeo.build/dxf in Rust: the DXF reader (../src/read.ts) step for step, so it gives the TypeScript's results
//! exactly. Built to WebAssembly as ../dxf.wasm (`npx tsx scripts/rust.ts build dxf`). The port goes in steps; so far:
//! the group code pairs (ASCII and binary), the sections, the entries, the HEADER variables, the TABLES and the BLOCKS.
//!
//! Operations, each with [text or bytes] unless noted:
//!   0 parseDxf of [text or bytes, images] when no xref files are given (walk.rs)
//!   8 an xref file read into the module's xref cache, answering its xrefs (dxfXrefSource)
//!   1 dxfHeaderVariables           2 the tables (tablesOf with $LTSCALE)    3 the blocks (blocksOf of BLOCKS)
//!   4 $INSUNITS as a number        5 aciColor of [a number]
//!   6 dxfMlineStyles (the MLINESTYLE objects of OBJECTS by handle; numbered 6 because 2 to 5 are the steps above)
//!   10 to 19: the proxy, clip, OLE and thickness probes (leaf.rs)
//!   20 to 29: the geometry's probes (probe.rs): lwVertices, the OCS, the mesh faces, the splines, arcs and the
//!   pure maths, pushMesh, and the small functions (geom.rs, curves.rs)
//!   30 to 37: the text probes (text.rs, johab.rs): entities, textCodes, unicodeEscapes, mtextRuns, johab decode and
//!   johabChar, textOf, dxfFontFamily
//!   40 to 49: the hatch, polyline, ray and curve probes (shapes_probe.rs): hatchOf, hatch, the gradients, patternStrokes,
//!   polylineParts and pushPolyline, rays, extents, and the small shape functions (hatch.rs, shapes.rs)
//!   50 to 58: the multiline, tolerance, solid, leader and multileader probes, leaderArrows, leadersNamed, dxfPlacements
//!   and numericCode (mline.rs, leader.rs)
//!   152 to 160: the placements, the dimension layouts and the symbol-table names (layout.rs)
//!   180: fillRings, every group's filled outlines with their holes joined in one call (fill.rs; pdf's fillShapes)
//!   181: scaleNumbers, a list of numbers times a factor (scale.rs; placeDrawing's 3D surfaces into millimetres)
//!   60 to 69: dxfSource whole, each with* step alone, paperSourceOf, meshViewOf on each VIEW, materialsOf with groupDefsOf
//!   and sunOf (source.rs)

pub mod blocks;
pub mod codepage;
pub mod fill;
pub mod codepage_tables;
pub mod curves;
pub mod entry;
pub mod fast;
pub mod flat;
pub mod geom;
pub mod hatch;
pub mod jsx;
pub mod leaf;
pub mod ole;
pub mod objects;
pub mod ordered;
pub mod probe;
pub mod proxy;
pub mod source;
pub mod read;
pub mod johab;
pub mod layout;
pub mod lisp_dxf;
pub mod leader;
pub mod mline;
pub mod scale;
pub mod shapes;
pub mod shapes_probe;
pub mod tables;
pub mod text;
pub mod thick;
pub mod walk;
pub mod write_entity_probe;
pub mod write_probe;
pub mod xclip;

use read::{entries_of, header_variables, read_pairs, sections_of, Input, Pair};
use rodeo_format::Value;
use std::cell::RefCell;
use std::ops::Range;
use std::rc::Rc;

pub use read::{header_variables as dxf_header_variables, read_pairs as dxf_read_pairs, Input as DxfInput};

/// The input as text or bytes (the operation's first value).
pub(crate) fn input_of(v: &Value) -> Result<Input<'_>, String> {
    match v {
        Value::Str(s) => Ok(Input::Text(s)),
        other => match other.as_bytes() {
            Some(b) => Ok(Input::Bytes(b)),
            None => Err(rodeo_format::wasm::to_typescript("an input that is neither text nor bytes")),
        },
    }
}

/// A file's pairs and its sections (by name, as ranges of the pairs).
pub(crate) fn file_parts(input: Input) -> Result<(Vec<Pair>, Vec<(String, Range<usize>)>), String> {
    let pairs = read_pairs(input)?;
    let sections = sections_of(&pairs);
    Ok((pairs, sections))
}

/// The entries of the named section (none when it is not there).
pub(crate) fn section_entries(pairs: &[Pair], sections: &[(String, Range<usize>)], name: &str) -> Vec<read::Entry> {
    match sections.iter().find(|(n, _)| n == name) {
        Some((_, r)) => entries_of(&pairs[r.clone()]),
        None => Vec::new(),
    }
}

/// The HEADER section's pairs, when there is one.
pub(crate) fn header_pairs<'a>(pairs: &'a [Pair], sections: &[(String, Range<usize>)]) -> Option<&'a [Pair]> {
    sections.iter().find(|(n, _)| n == "HEADER").map(|(_, r)| &pairs[r.clone()])
}

/// An xref file read by an earlier call (the module keeps it while it lives): its parsed Source, keyed by its text or bytes.
struct CachedXref {
    text: bool,
    key: Vec<u8>,
    source: Rc<source::Source>,
}

thread_local! {
    static XREF_CACHE: RefCell<Vec<CachedXref>> = const { RefCell::new(Vec::new()) };
}

/// How many xref files, and how many bytes of them, the module keeps between calls (the oldest goes first).
const XREF_CACHE_FILES: usize = 2;
const XREF_CACHE_BYTES: usize = 32 << 20;

/// A "dxf" xref file as dxfSource reads it, read once: a file this module read before is the same Source (its text or
/// bytes are compared), so a call with the same xref does not read it again. dwg.wasm, which links this crate, keeps its
/// own cache of DXF xref files by it (its operation 5).
pub fn dxf_xref(data: &Value) -> Result<Rc<source::Source>, String> {
    let (text, key): (bool, &[u8]) = match data {
        Value::Str(s) => (true, s.as_bytes()),
        other => match other.as_bytes() {
            Some(b) => (false, b),
            None => return Err(rodeo_format::wasm::to_typescript("an input that is neither text nor bytes")),
        },
    };
    let hit = XREF_CACHE.with(|c| c.borrow().iter().find(|x| x.text == text && x.key.as_slice() == key).map(|x| x.source.clone()));
    if let Some(s) = hit {
        return Ok(s);
    }
    let (pairs, sections) = file_parts(input_of(data)?)?;
    let s = Rc::new(source::dxf_source(&pairs, &sections)?);
    if key.len() <= XREF_CACHE_BYTES {
        XREF_CACHE.with(|c| {
            let mut c = c.borrow_mut();
            let mut total: usize = c.iter().map(|x| x.key.len()).sum();
            while !c.is_empty() && (c.len() >= XREF_CACHE_FILES || total + key.len() > XREF_CACHE_BYTES) {
                total -= c[0].key.len();
                c.remove(0);
            }
            c.push(CachedXref { text, key: key.to_vec(), source: s.clone() });
        });
    }
    Ok(s)
}

/// The xref files parseDxf and parseDwg are given, read into sources by upper-case name: each is [name, kind, data],
/// a "dxf" one read as dxfSource reads its text or bytes, any other kind by `other` (dwg.wasm reads a "dwg" one as
/// dwgSource does). The TypeScript was given these files already read, by the same readers: one that does not read here
/// (or anything not in this shape) hands the whole read to the TypeScript, which has them. `other` gives its source shared,
/// so a reader that keeps what it read (dwg.wasm's dwg_xref) hands it over without a copy.
pub fn xref_sources(list: &Value, other: impl Fn(&str, &Value) -> Result<Rc<source::Source>, String>) -> Result<walk::Sources, String> {
    let mut out: walk::Sources = walk::Sources::default();
    let items = match list {
        Value::Undefined | Value::Null => return Ok(out),
        Value::Arr(items) => items,
        _ => return Err(rodeo_format::wasm::to_typescript("xref files that are not a list")),
    };
    for item in items {
        let (Some(name), Some(kind)) = (item.at(0).as_str(), item.at(1).as_str()) else {
            return Err(rodeo_format::wasm::to_typescript("an xref file without its name and kind"));
        };
        let read = if kind == "dxf" { dxf_xref(item.at(2)) } else { other(kind, item.at(2)) };
        match read {
            Ok(src) => out.set(name.to_string(), src),
            Err(e) if rodeo_format::wasm::is_to_typescript(&e) => return Err(e),
            Err(_) => return Err(rodeo_format::wasm::to_typescript("an xref file that does not read here")),
        }
    }
    Ok(out)
}

/// The module's operations, for @rodeo.build/format's wasm.ts (see the list at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        // parseDxf of [text or bytes, images by imageKey, xref files]: the xref files are [upper-case name, "dxf", text or
        // bytes] (each read here as dxfSource reads it); a DWG one ("dwg") is handed to the TypeScript, as this module has
        // no DWG reader (dwg.wasm's operation 1 takes them)
        0 => parse_dxf(&input, false),
        // the same drawing with its entities as flat arrays (flat.rs), which src/dxfFlat.ts makes into the DxfEntity objects
        7 => parse_dxf(&input, true),
        1 => header_variables(input_of(input.at(0))?),
        2 => {
            let (pairs, sections) = file_parts(input_of(input.at(0))?)?;
            let header = header_pairs(&pairs, &sections);
            let ltscale = blocks_header_num(header, "$LTSCALE", 40.0, 1.0);
            let tables = entries_of_section(&pairs, &sections, "TABLES");
            Ok(tables::tables_value(&tables::tables_of(&tables, ltscale)))
        }
        3 => {
            let (pairs, sections) = file_parts(input_of(input.at(0))?)?;
            let (blocks, xrefs) = blocks::blocks_of(section_entries(&pairs, &sections, "BLOCKS"));
            Ok(blocks::blocks_value(&blocks, &xrefs))
        }
        4 => {
            let (pairs, sections) = file_parts(input_of(input.at(0))?)?;
            Ok(Value::Num(blocks::ins_units(header_pairs(&pairs, &sections))))
        }
        5 => {
            // [a number] crosses as a plain number[] (tag 9), so the number is its first item
            let n = match &input {
                Value::Nums(v) => v.first().copied(),
                other => other.at(0).as_f64(),
            };
            match n {
                Some(n) => Ok(Value::Num(tables::aci_color(n))),
                None => Err(rodeo_format::wasm::to_typescript("aciColor of something that is not a number")),
            }
        }
        // dxfXrefSource (index.ts) of [text or bytes]: the file read as dxfSource reads it, kept in the xref cache for a
        // parseDxf with it as an xref file (operation 7), answering only the xrefs it defines (sourcesFor's next files)
        8 => Ok(source::xrefs_value(&dxf_xref(input.at(0))?.xrefs)),
        6 => {
            let (pairs, sections) = file_parts(input_of(input.at(0))?)?;
            let objects = objects::objects_by_handle(&section_entries(&pairs, &sections, "OBJECTS"));
            Ok(objects::mline_styles_value(&objects))
        }
        // the leaf probes of the proxy, clip, OLE and thickness slice (leaf.rs)
        10..=19 => leaf::call(op, &input),
        // the geometry slice's probes (probe.rs)
        20..=29 => probe::call(op, input),
        // the text, image, underlay and escape slice (text.rs, johab.rs)
        30..=39 => text::call(op, &input),
        // the hatch, polyline, ray and curve slice's probes (shapes_probe.rs, with hatch.rs and shapes.rs)
        40..=49 => shapes_probe::call(op, input),
        // the multiline, tolerance, leader and placement slice (mline.rs, leader.rs)
        50..=58 => leader::call(op, &input),
        // the file's objects and dxfSource (source.rs)
        60..=69 => source::call(op, &input),
        // the DXF writer's small pieces (write_probe.rs, with write_text.rs and write_geom.rs)
        100..=122 => write_probe::call(op, &input),
        // the DXF writer's entities and dimensions and lights (write_entities.rs, write_dims.rs, probed by write_entity_probe.rs)
        123..=147 => write_entity_probe::call(op, &input),
        // the whole DXF file from a DxfGather (write_file.rs): the file's parts
        148 => rodeo_vwx::dxf_write::write_file::file_op(input.at(0)),
        149 => rodeo_vwx::dxf_write::write_file::file_report_op(input.at(0)),
        // the same file and report from a DxfGather whose objects are flat blocks (dxfGatherFlat.ts; write_flat.rs reads them)
        151 => rodeo_vwx::dxf_write::write_file::file_report_op(input.at(0)),
        // operation 7's flat drawing of a file's bytes alone (no images, no xref files): the input is not wrapped in an
        // array and a Map, so a small file's call encodes and decodes less (parseDxfWasm). The same drawing as 7.
        150 => {
            let (pairs, sections) = file_parts(input_of(&input)?)?;
            let s = source::dxf_source(&pairs, &sections)?;
            walk::drawing_flat(&s, &walk::Sources::default(), &ordered::Ordered::default())
        }
        152..=160 => layout::call(op, &input),
        181 => scale::scale_numbers_op(&input),
        180 => {
            // fillRings([xy, counts, groups]): every group's fills in one call (fill.rs; the same as pdf's operation 260)
            let xy = input.at(0).nums().unwrap_or_default();
            let counts: Vec<u32> = input.at(1).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            let groups: Vec<u32> = input.at(2).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            let fills = fill::fill_groups(&xy, &counts, &groups)?;
            // a group whose loops cross is null: the TypeScript fills it (fillRingGroups)
            Ok(rodeo_format::Value::Arr(fills.iter().map(|g| g.as_ref().map_or(rodeo_format::Value::Null, |f| fill::filled_value(f))).collect()))
        }
        170..=175 => lisp_dxf::call(op, &input),
        // 70 decodeLatin1 of the bytes (format's text.rs, windows-1252): read.ts's code page scan and windows-1252 decoder,
        // and dwgProxy's proxy texts, through decodeLatin1Route.ts once they are long enough
        70 => Ok(Value::Str(rodeo_format::text::decode_latin1(input.at(0).as_bytes().unwrap_or(&[])))),
        _ => Err(format!("no operation {op}")),
    }
}

/// parseDxf of [text or bytes, images, xref files] (operation 0 as Values, operation 7 with the entities flat).
fn parse_dxf(input: &Value, flat: bool) -> Result<Value, String> {
    let (pairs, sections) = file_parts(input_of(input.at(0))?)?;
    let s = source::dxf_source(&pairs, &sections)?;
    let mut images: ordered::Ordered<Vec<u8>> = ordered::Ordered::default();
    for (k, v) in input.at(1).entries() {
        if let (Some(k), Some(v)) = (k.as_str(), v.as_bytes()) {
            images.set(k.to_string(), v.to_vec());
        }
    }
    let sources = xref_sources(input.at(2), |kind, _| Err(rodeo_format::wasm::to_typescript(&format!("an xref file read as {kind}, which dxf.wasm does not read"))))?;
    if flat {
        walk::drawing_flat(&s, &sources, &images)
    } else {
        walk::drawing_with(&s, &sources, &images)
    }
}

fn blocks_header_num(header: Option<&[Pair]>, name: &str, code: f64, fallback: f64) -> f64 {
    blocks::header_num(header, name, code, fallback)
}

fn entries_of_section(pairs: &[Pair], sections: &[(String, Range<usize>)], name: &str) -> Vec<read::Entry> {
    section_entries(pairs, sections, name)
}

rodeo_format::exports!(call);
