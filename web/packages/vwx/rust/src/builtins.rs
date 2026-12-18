//! ../../src/builtins.ts in Rust (slice 13): the record templates a blank drawing adds, and the parametrised builders
//! (wallShell, plainWall, layeredWall, edgesBody, imageTexture, colorTexture, whitePng, newPreview, writeAttrs), step for
//! step, so they give the TypeScript's bytes to the bit. Operations 1000 to 1010 (see `call`); worksheet_live.rs takes
//! 1040 to 1079.
//!
//! Records are plain byte vectors. Every number is written the way DataView and the typed arrays write it (ToUint16,
//! ToInt32, ToUint32, ToUint8, the f64 bits with NaN canonical), so NaN, Infinity, -0 and huge values give the
//! TypeScript's bytes.

use rodeo_codecs::bytes::{concat, crc32};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const TERMINATOR: u8 = 0;
const LINE: u8 = 2;
const RECT: u8 = 3;
const POLYGON: u8 = 5;
const ARC: u8 = 6;
const TEXT: u8 = 10;
const GROUP: u8 = 11;
const ROUNDED_RECT: u8 = 13;
const IMAGE: u8 = 14;
const POLYLINE: u8 = 21;
const SYMBOL_INSTANCE: u8 = 15;
const SYMBOL_DEFINITION: u8 = 16;
const SYMBOL_LIBRARY: u8 = 54;
const WORKSHEET_IMAGE: u8 = 56;
const RECORD_FORMAT: u8 = 47;
const RECORD: u8 = 48;
const PLUGIN: u8 = 86;
const POLY3D: u8 = 25;
const MESH: u8 = 40;
const MESH_FACE: u8 = 41;
const EXTRUDE: u8 = 24;
const AUX_RECORD: u8 = 76;
const VIEWPORT: u8 = 122;
const WALL: u8 = 68;
const BODY: u8 = 114;
const TEXTURE: u8 = 97;
const IMAGE_HOLDER: u8 = 93;
const HATCH: u8 = 66;
const LINE_TYPE: u8 = 96;
const LIGHT: u8 = 81;
const FILL_MAPPING: u8 = 121;
const PREVIEW_TYPE: u8 = 119;

/// JavaScript's Number.MAX_VALUE
const MAX: f64 = f64::MAX;
/// the u64 at +0x08 of a record with a sibling after it (FORMAT.md §2)
const NEXT_MARKER: u64 = 0x0579_2ca4;
const PICTURE_HEAD: usize = 0x190;
const VIEWPORT_ROTATION: usize = 0x8c;
const VIEWPORT_VIEW: usize = 0x238;
const VIEWPORT_SCALE: usize = 0x2cc;
const VIEWPORT_LIST: usize = 0x338;
const BODY_DIRECTORY: usize = 0x5a;
const BODY_BASE: usize = 0x60;
const BODY_SLOTS: usize = 16;
const BODY_POINTS: u16 = 0;
const BODY_LINES: u16 = 14;
/// wallShell's line length
pub const WALL_SHELL_LENGTH: f64 = 1000.0;
const FIELD_SIZE: usize = 136;
const ATTR_END: usize = 0x68;
const BY_CLASS: usize = 0x24;
/// the largest raster whitePng builds (its raw rows); a bigger size is the TypeScript's to allocate or refuse
const MAX_RASTER: f64 = 67_108_864.0;

const EXTRUDE_SCDT_HEX: &str = "54444d4405005343445401001300000001000c00000000000000000001000100000000000000000000";
const EXTRUDE_TTWR_HEX: &str = "54444d4405007474777208000b01000001003600000002004000000003004a00000004005400000005005b00000006006500000007009b0000000800010100000000000000000800010000000300000008000100000000000000080001000000ffffffff0100010000004d0800010000000700000006000600000000000000000000000000000000000000000000000000f03f000000000000f03f0000000000000000000000000000000006000c000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000000000000000000000000000000000000008000100000000000000000000000000";

// ---- bytes ------------------------------------------------------------------------------------------------------

/// DataView's setUint16 and the TypeScript's `v & 0xff` writes: ToUint32 then the low bits.
fn put_u16(d: &mut [u8], at: usize, v: f64) {
    d[at..at + 2].copy_from_slice(&((js::to_uint32(v) & 0xffff) as u16).to_le_bytes());
}

fn put_i32(d: &mut [u8], at: usize, v: f64) {
    d[at..at + 4].copy_from_slice(&js::to_int32(v).to_le_bytes());
}

fn put_u32(d: &mut [u8], at: usize, v: f64) {
    d[at..at + 4].copy_from_slice(&js::to_uint32(v).to_le_bytes());
}

fn put_u32be(d: &mut [u8], at: usize, v: f64) {
    d[at..at + 4].copy_from_slice(&js::to_uint32(v).to_be_bytes());
}

fn put_u64(d: &mut [u8], at: usize, v: u64) {
    d[at..at + 8].copy_from_slice(&v.to_le_bytes());
}

/// setU64 on a record the caller passed in: past its end DataView throws the TypeScript's RangeError, which is returned
fn put_u64_in(d: &mut [u8], at: usize, v: u64) -> R<()> {
    if at + 8 > d.len() {
        return Err(js::DATAVIEW_OUTSIDE.to_string());
    }
    put_u64(d, at, v);
    Ok(())
}

/// a Float64 write: the value's bits, NaN's sign as it is (V8 keeps a negated NaN's sign bit in DataView, so the bits are written as they come)
fn put_f64(d: &mut [u8], at: usize, v: f64) {
    d[at..at + 8].copy_from_slice(&v.to_bits().to_le_bytes());
}

/// a Uint8Array element write (ToUint8: NaN as 0)
fn put_u8(d: &mut [u8], at: usize, v: f64) {
    d[at] = (js::to_uint32(v) & 0xff) as u8;
}

/// builtins.ts's fromHex (the strings it is given are well formed)
fn from_hex(h: &str) -> Vec<u8> {
    let b = h.as_bytes();
    (0..b.len() / 2).map(|i| u8::from_str_radix(std::str::from_utf8(&b[2 * i..2 * i + 2]).unwrap_or("0"), 16).unwrap_or(0)).collect()
}

fn put_bytes(d: &mut [u8], at: usize, bytes: &[u8]) {
    d[at..at + bytes.len()].copy_from_slice(bytes);
}

// ---- values ------------------------------------------------------------------------------------------------------

/// a number as JavaScript reads it from a value: undefined is NaN, null 0, a string Number(s)
fn num_of(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        Value::Undefined => f64::NAN,
        Value::Null => 0.0,
        Value::Bool(b) => *b as u8 as f64,
        Value::Str(s) => js::to_number(s),
        _ => f64::NAN,
    }
}

/// a point as [x, y, z]; a missing item reads as NaN, as the TypeScript's typed writes give it
fn point3(v: &Value) -> [f64; 3] {
    let n = v.nums().unwrap_or_default();
    [0, 1, 2].map(|k| n.get(k).copied().unwrap_or(f64::NAN))
}

fn bytes_of(v: &Value) -> R<Vec<u8>> {
    v.as_bytes().map(|b| b.to_vec()).ok_or_else(|| "argument is not bytes".to_string())
}

fn byte_items(v: &Value) -> R<Vec<Vec<u8>>> {
    match v {
        Value::Arr(a) => a.iter().map(bytes_of).collect(),
        _ => Err("argument is not an array of bytes".to_string()),
    }
}

/// an edge list: each edge a pair of points
fn edges_of(v: &Value) -> Vec<[[f64; 3]; 2]> {
    match v {
        Value::Arr(a) => a.iter().map(|e| [point3(e.at(0)), point3(e.at(1))]).collect(),
        _ => Vec::new(),
    }
}

fn pt_of(v: &Value) -> (f64, f64) {
    (num_of(v.get("x")), num_of(v.get("y")))
}

// ---- records and templates ----------------------------------------------------------------------------------------

/// A subtree captured as bytes plus parent links (index into `recs`, -1 = root), as builtins.ts's Template
#[derive(Clone)]
pub struct Template {
    pub recs: Vec<Vec<u8>>,
    pub parent: Vec<f64>,
}

/// A record of the given type and length, with a placeholder GUID that instantiate replaces.
fn record(ty: u8, len: usize) -> Vec<u8> {
    let mut d = vec![0u8; len];
    put_u64(&mut d, 0, len as u64);
    d[0x19] = ty;
    d[0x1f] = 0x40;
    d[0x38] = 1;
    d
}

/// The attributes writeAttrs sets: each None when the TypeScript's key is absent or undefined
#[derive(Clone, Copy, Default)]
pub struct Attrs {
    pub line_style: Option<f64>,
    pub line_weight: Option<f64>,
    pub fill_fore: Option<f64>,
    pub fill_back: Option<f64>,
    pub pen_fore: Option<f64>,
    pub pen_back: Option<f64>,
    pub fill_opacity: Option<f64>,
    pub pen_opacity: Option<f64>,
    pub fill_pattern: Option<f64>,
}

impl Attrs {
    /// a Partial<Attributes> value: each key that is not undefined (other keys are ignored, as writeAttrs ignores them)
    pub fn from_value(v: &Value) -> Attrs {
        let f = |k: &str| match v.get(k) {
            Value::Undefined => None,
            x => Some(num_of(x)),
        };
        Attrs {
            line_style: f("lineStyle"),
            line_weight: f("lineWeight"),
            fill_fore: f("fillFore"),
            fill_back: f("fillBack"),
            pen_fore: f("penFore"),
            pen_back: f("penBack"),
            fill_opacity: f("fillOpacity"),
            pen_opacity: f("penOpacity"),
            fill_pattern: f("fillPattern"),
        }
    }
}

/// attrs.ts's writeAttrs: clears the by-class bit of each field written, then writes the clamped values. A record
/// shorter than its attribute block is the TypeScript's error ("record has no attribute block").
pub fn write_attrs(d: &mut [u8], a: &Attrs) -> R<()> {
    if d.len() < ATTR_END {
        return Err("record has no attribute block".to_string());
    }
    let mut flags = u16::from_le_bytes([d[BY_CLASS], d[BY_CLASS + 1]]) as u32;
    let clear = |k: Option<f64>, bit: u32, flags: &mut u32| {
        if k.is_some() {
            *flags &= !bit;
        }
    };
    clear(a.line_weight, 1 << 3, &mut flags);
    clear(a.pen_fore, 1 << 4, &mut flags);
    clear(a.pen_back, 1 << 4, &mut flags);
    clear(a.line_style, 1 << 5, &mut flags);
    clear(a.fill_fore, 1 << 6, &mut flags);
    clear(a.fill_back, 1 << 6, &mut flags);
    clear(a.fill_pattern, 1 << 7, &mut flags);
    clear(a.fill_opacity, 1 << 9, &mut flags);
    clear(a.pen_opacity, 1 << 9, &mut flags);
    put_u16(d, BY_CLASS, flags as f64);
    let byte = |v: f64| js::max(0.0, js::min(100.0, js::round(v)));
    let word = |v: f64| js::max(0.0, js::min(65535.0, js::round(v)));
    if let Some(v) = a.line_style {
        put_i32(d, 0x50, js::round(v));
    }
    if let Some(v) = a.line_weight {
        put_u8(d, 0x54, js::max(0.0, js::min(255.0, js::round(v))));
    }
    if let Some(v) = a.fill_fore {
        put_u16(d, 0x56, word(v));
    }
    if let Some(v) = a.fill_back {
        put_u16(d, 0x58, word(v));
    }
    if let Some(v) = a.pen_fore {
        put_u16(d, 0x5a, word(v));
    }
    if let Some(v) = a.pen_back {
        put_u16(d, 0x5c, word(v));
    }
    if let Some(v) = a.fill_opacity {
        put_u8(d, 0x5e, byte(v));
    }
    if let Some(v) = a.pen_opacity {
        put_u8(d, 0x5f, byte(v));
    }
    if let Some(v) = a.fill_pattern {
        put_u16(d, 0x64, js::max(-32768.0, js::min(32767.0, js::round(v))));
    }
    Ok(())
}

/// builtins.ts's plainAttributes: a solid black 0.254 mm pen, no fill
fn plain_attributes(d: &mut [u8]) {
    // every record it is given is longer than its attribute block, so writeAttrs does not fail
    let _ = write_attrs(
        d,
        &Attrs {
            line_style: Some(2.0),
            line_weight: Some(10.0),
            fill_fore: Some(257.0),
            fill_back: Some(256.0),
            pen_fore: Some(257.0),
            pen_back: Some(256.0),
            fill_opacity: Some(100.0),
            pen_opacity: Some(100.0),
            fill_pattern: Some(0.0),
        },
    );
}

/// a record with the plain attributes
pub(crate) fn plain(ty: u8, len: usize) -> Vec<u8> {
    let mut d = record(ty, len);
    plain_attributes(&mut d);
    d
}

/// solidRecord: the header bits 3D records have (0x11 at +0x2f)
fn solid_record(ty: u8, len: usize) -> Vec<u8> {
    let mut d = record(ty, len);
    d[0x2f] = 0x11;
    d
}

/// a solid record with the plain attributes (solidRecord, then plainAttributes)
fn plain_solid(ty: u8, len: usize) -> Vec<u8> {
    let mut d = solid_record(ty, len);
    plain_attributes(&mut d);
    d
}

fn terminator() -> Vec<u8> {
    record(TERMINATOR, 0x58)
}

fn tpl(recs: Vec<Vec<u8>>, parent: &[f64]) -> Template {
    Template { recs, parent: parent.to_vec() }
}

fn shape(ty: u8, len: usize) -> Template {
    tpl(vec![plain(ty, len)], &[-1.0])
}

fn text() -> Template {
    let mut d = plain(TEXT, 316 + 2 * 10);
    put_f64(&mut d, 0xc0, 1.0);
    d[0xe8] = 1;
    d[0xe9] = 1;
    for off in [0xea, 0xf6, 0x102, 0x104] {
        put_u16(&mut d, off, 2.0);
    }
    put_u16(&mut d, 0x100, 1.0);
    let n = d.len();
    put_bytes(&mut d, n - 4, &[0x20, 0, 0x20, 0]);
    tpl(vec![d], &[-1.0])
}

/// an empty group: its shell and the terminator that closes its objects
fn group() -> Template {
    let mut g = plain(GROUP, 0xcc);
    for (i, v) in [-MAX, MAX, MAX, -MAX].into_iter().enumerate() {
        put_f64(&mut g, 0x68 + 8 * i, v);
    }
    for (i, s) in [-1.0, -1.0, -1.0, 1.0, 1.0, 1.0].into_iter().enumerate() {
        put_f64(&mut g, 0x9c + 8 * i, s * MAX);
    }
    tpl(vec![g, terminator()], &[-1.0, 0.0])
}

fn symbol_library() -> Template {
    let mut lib = record(SYMBOL_LIBRARY, 0x9c);
    put_u64(&mut lib, 0x10, 1);
    for (i, v) in [-MAX, MAX, MAX, -MAX].into_iter().enumerate() {
        put_f64(&mut lib, 0x68 + 8 * i, v);
    }
    tpl(vec![lib, terminator()], &[-1.0, 0.0])
}

fn symbol_definition() -> Template {
    tpl(vec![plain(SYMBOL_DEFINITION, 436), terminator()], &[-1.0, 0.0])
}

fn symbol_instance() -> Template {
    tpl(vec![plain(SYMBOL_INSTANCE, 280)], &[-1.0])
}

fn worksheet_image() -> Template {
    let mut d = record(WORKSHEET_IMAGE, 192);
    d[0x2f] = 0x11;
    put_bytes(&mut d, 0x50, &[0, 0, 1, 1, 0, 1, 1, 1, 0, 1, 100, 100]);
    tpl(vec![d], &[-1.0])
}

fn picture() -> Template {
    let mut d = plain(IMAGE, PICTURE_HEAD);
    let _ = write_attrs(&mut d, &Attrs { line_style: Some(0.0), line_weight: Some(0.0), ..Default::default() });
    d[0x2f] = 0x11;
    for (i, v) in [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0].into_iter().enumerate() {
        put_f64(&mut d, 0x8c + 8 * i, v);
    }
    d[0xfc] = 1;
    d[0x106] = 1;
    d[0x123] = 1;
    put_u32(&mut d, 0x130, 32.0);
    put_u32(&mut d, 0x13a, 0x56 as f64);
    put_bytes(&mut d, 0x14a, &[1, 0, 1, 0]);
    put_bytes(&mut d, 0x14e, &[0x6c, 0x70, 0x70, 0x61]);
    put_u32(&mut d, 0x156, 0x200 as f64);
    put_u32(&mut d, 0x15e, (72u32 << 16) as f64);
    put_u32(&mut d, 0x162, (72u32 << 16) as f64);
    put_u16(&mut d, 0x16a, 1.0);
    put_u16(&mut d, 0x18c, 32.0);
    put_u16(&mut d, 0x18e, 0xffff as f64);
    tpl(vec![d], &[-1.0])
}

fn record_format() -> Template {
    let mut f = record(RECORD_FORMAT, 0x60);
    put_u64(&mut f, 0x10, 1);
    let mut r = record(RECORD, 0x56);
    put_u16(&mut r, 0x54, 1.0);
    tpl(vec![f, r], &[-1.0, 0.0])
}

fn plugin() -> Template {
    let mut d = plain(PLUGIN, 0x168);
    for (i, v) in [-MAX, MAX, MAX, -MAX].into_iter().enumerate() {
        put_f64(&mut d, 0x68 + 8 * i, v);
        put_f64(&mut d, 0xcc + 8 * i, v);
    }
    for (i, s) in [-1.0, -1.0, -1.0, 1.0, 1.0, 1.0].into_iter().enumerate() {
        put_f64(&mut d, 0x9c + 8 * i, s * MAX);
    }
    d[0xec..0xf0].fill(0xff);
    for (i, v) in [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0].into_iter().enumerate() {
        put_f64(&mut d, 0xf0 + 8 * i, v);
    }
    d[0x154] = 0x40;
    put_u16(&mut d, 0x160, 1.0);
    put_u16(&mut d, 0x162, 1.0);
    tpl(vec![d, terminator()], &[-1.0, 0.0])
}

fn poly3d_head() -> Vec<u8> {
    let mut d = plain_solid(POLY3D, 0xd2);
    d[0x8d] = 1;
    d
}

struct MeshShell {
    head: Vec<u8>,
    face: Vec<u8>,
    term: Vec<u8>,
}

fn mesh_shell() -> MeshShell {
    let mut head = plain_solid(MESH, 0xd4);
    let _ = write_attrs(&mut head, &Attrs { fill_pattern: Some(1.0), ..Default::default() });
    head[0x1f] = 0x41;
    head[0xcc..0xd0].fill(0xff);
    let mut face = plain_solid(MESH_FACE, 0xce);
    let _ = write_attrs(&mut face, &Attrs { fill_pattern: Some(1.0), ..Default::default() });
    face[0x8d] = 1;
    let mut term = solid_record(TERMINATOR, 0x58);
    term[0x1f] = 0;
    MeshShell { head, face, term }
}

fn extrude_shell() -> Template {
    let mut head = plain_solid(EXTRUDE, 0x144);
    put_u64(&mut head, 0x10, 1);
    head[0x99] = 0x60;
    for (i, v) in [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0].into_iter().enumerate() {
        put_f64(&mut head, 0xcc + 8 * i, v);
    }
    put_bytes(&mut head, 0x12c, &from_hex("000000000000000000000000666666666666094044000000"));
    let dict = |body: &[u8], last: bool| -> Vec<u8> {
        let mut a = record(AUX_RECORD, 0x50 + body.len());
        a[0x2f] = 0x12;
        if !last {
            put_u64(&mut a, 0x08, NEXT_MARKER);
        }
        put_bytes(&mut a, 0x50, body);
        a
    };
    let mut term = solid_record(TERMINATOR, 0x58);
    term[0x1f] = 0;
    let scdt = from_hex(EXTRUDE_SCDT_HEX);
    let ttwr = from_hex(EXTRUDE_TTWR_HEX);
    tpl(vec![head, dict(&scdt, false), dict(&ttwr, true), term], &[-1.0, 0.0, 0.0, 0.0])
}

/// a group a viewport holds, saying what it is for by an aux record with a reversed four-letter tag
fn tagged_group(tags: &[&str]) -> Template {
    let g = group();
    let mut root = g.recs[0].clone();
    put_u64(&mut root, 0x10, 1);
    let n = tags.len();
    let mut recs = vec![root];
    let mut parent = vec![-1.0];
    for (i, tag) in tags.iter().enumerate() {
        let mut a = record(AUX_RECORD, 84);
        let codes: Vec<u8> = tag.chars().map(|c| c as u32 as u8).collect();
        put_bytes(&mut a, 0x50, &codes);
        if i < n - 1 {
            put_u64(&mut a, 0x08, NEXT_MARKER);
        }
        recs.push(a);
        parent.push(0.0);
    }
    recs.push(g.recs[1].clone());
    parent.push(0.0);
    Template { recs, parent }
}

fn viewport_shell() -> Template {
    let mut head = plain(VIEWPORT, VIEWPORT_LIST + 6);
    put_u64(&mut head, 0x10, 1);
    for at in [VIEWPORT_ROTATION, VIEWPORT_VIEW] {
        for (i, v) in [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0].into_iter().enumerate() {
            put_f64(&mut head, at + 8 * i, v);
        }
    }
    put_f64(&mut head, VIEWPORT_SCALE, 1.0);
    let mut annotations = tagged_group(&["onna", "mnna"]);
    let mut crop = tagged_group(&["porc"]);
    for g in [&mut annotations, &mut crop] {
        put_u64(&mut g.recs[0], 0x08, NEXT_MARKER);
    }
    // a root's parent (-1) becomes 0, the head, as builtins.ts's `p < 0 ? 0 : p + by`
    let shift = |t: &Template, by: f64| -> Vec<f64> { t.parent.iter().map(|&p| if p < 0.0 { 0.0 } else { p + by }).collect() };
    let mut recs = vec![head];
    recs.extend(annotations.recs.iter().cloned());
    recs.extend(crop.recs.iter().cloned());
    recs.push(terminator());
    let mut parent = vec![-1.0];
    parent.extend(shift(&annotations, 1.0));
    parent.extend(shift(&crop, 1.0 + annotations.recs.len() as f64));
    parent.push(0.0);
    Template { recs, parent }
}

/// edgesBody: a body of straight edges, section 0 its points and section 14 its edges, two points each
fn edges_body(edges: &[[[f64; 3]; 2]]) -> Vec<u8> {
    let first = BODY_DIRECTORY + 6 * BODY_SLOTS;
    let point_bytes = 48 * edges.len();
    let length = first + point_bytes + 6 * edges.len();
    let mut d = record(BODY, length);
    put_u16(&mut d, BODY_DIRECTORY, 2.0);
    put_u32(&mut d, BODY_DIRECTORY + 2, (length - BODY_BASE) as f64);
    let slot = |d: &mut Vec<u8>, i: usize, id: u16, at: usize| {
        put_u16(d, BODY_DIRECTORY + 6 * i, id as f64);
        put_u32(d, BODY_DIRECTORY + 6 * i + 2, at as f64);
    };
    slot(&mut d, 1, BODY_POINTS, first - BODY_BASE);
    slot(&mut d, 2, BODY_LINES, first + point_bytes - BODY_BASE);
    for i in 3..BODY_SLOTS {
        slot(&mut d, i, 0xffff, 0);
    }
    for (i, [a, b]) in edges.iter().enumerate() {
        for (k, v) in a.iter().chain(b.iter()).enumerate() {
            put_f64(&mut d, first + 48 * i + 8 * k, *v);
        }
        let entry = first + point_bytes + 6 * i;
        put_u16(&mut d, entry, 2.0);
        put_u32(&mut d, entry + 2, (2 * i) as f64);
    }
    d
}

/// wallShell: a plain wall along x from the origin, WALL_SHELL_LENGTH long, from 0 up to `height`
fn wall_shell(thickness: f64, height: f64, plan: &[u8]) -> R<Template> {
    let half = thickness / 2.0;
    let corners = [(0.0, -half), (WALL_SHELL_LENGTH, -half), (WALL_SHELL_LENGTH, half), (0.0, half)];
    let at = |i: usize, z: f64| -> [f64; 3] {
        let c = corners[i % 4];
        [c.0, c.1, z]
    };
    let mut edges: Vec<[[f64; 3]; 2]> = Vec::new();
    for i in 0..4 {
        edges.push([at(i, 0.0), at(i + 1, 0.0)]);
        edges.push([at(i, height), at(i + 1, height)]);
        edges.push([at(i, 0.0), at(i, height)]);
    }
    plain_wall((0.0, 0.0), (WALL_SHELL_LENGTH, 0.0), thickness, 0.0, height, &[plan.to_vec()], &edges, None)
}

/// plainWall: a wall where it stands, its control line from `start` to `end`, with its plan drawings, and its 3D
/// body cached in a group (that group's box, when given)
#[allow(clippy::too_many_arguments)]
fn plain_wall(
    start: (f64, f64),
    end: (f64, f64),
    thickness: f64,
    bottom: f64,
    top: f64,
    plans: &[Vec<u8>],
    edges: &[[[f64; 3]; 2]],
    boxed: Option<[f64; 6]>,
) -> R<Template> {
    let mut w = plain(WALL, 0x100);
    for (i, v) in [start.1, start.0, end.1, end.0].into_iter().enumerate() {
        put_f64(&mut w, 0x9e + 8 * i, v);
    }
    put_f64(&mut w, 0xbf, thickness);
    for at in [0xc7, 0xd7, 0xe7] {
        put_f64(&mut w, at, top);
    }
    for at in [0xcf, 0xdf, 0xef] {
        put_f64(&mut w, at, bottom);
    }
    let mut body = edges_body(edges);
    let mut bodies = group().recs[0].clone();
    let group_end = group().recs[1].clone();
    if let Some(b) = boxed {
        for (i, v) in [b[3], b[4], b[5], b[0], b[1], b[2]].into_iter().enumerate() {
            put_f64(&mut bodies, 0x9c + 8 * i, v);
        }
    }
    // all objects, so none reads as an aux record: the plans, the group's root, and the body
    let mut plan_recs: Vec<Vec<u8>> = plans.to_vec();
    for p in plan_recs.iter_mut() {
        put_u64_in(p, 0x08, NEXT_MARKER)?;
    }
    put_u64(&mut bodies, 0x08, NEXT_MARKER);
    put_u64(&mut body, 0x08, NEXT_MARKER);
    let g = 1.0 + plans.len() as f64;
    let mut recs = vec![w];
    recs.extend(plan_recs);
    recs.push(bodies);
    recs.push(body);
    recs.push(group_end);
    recs.push(terminator());
    let mut parent = vec![-1.0];
    parent.extend(plans.iter().map(|_| 0.0));
    parent.extend([0.0, g, g, 0.0]);
    Ok(Template { recs, parent })
}

/// layeredWall: as plainWall, with a group for each layer in place of the one, each holding that layer's solid as a
/// body of its edges and shaded with its attributes
#[allow(clippy::too_many_arguments)]
fn layered_wall(start: (f64, f64), end: (f64, f64), thickness: f64, bottom: f64, top: f64, plans: &[Vec<u8>], solids: &[(Vec<[[f64; 3]; 2]>, Attrs)]) -> R<Template> {
    let mut w = plain(WALL, 0x100);
    for (i, v) in [start.1, start.0, end.1, end.0].into_iter().enumerate() {
        put_f64(&mut w, 0x9e + 8 * i, v);
    }
    put_f64(&mut w, 0xbf, thickness);
    for at in [0xc7, 0xd7, 0xe7] {
        put_f64(&mut w, at, top);
    }
    for at in [0xcf, 0xdf, 0xef] {
        put_f64(&mut w, at, bottom);
    }
    let mut recs: Vec<Vec<u8>> = vec![w];
    let mut parent: Vec<f64> = vec![-1.0];
    let mut plan_recs: Vec<Vec<u8>> = plans.to_vec();
    for p in plan_recs.iter_mut() {
        put_u64_in(p, 0x08, NEXT_MARKER)?;
    }
    for p in plan_recs {
        recs.push(p);
        parent.push(0.0);
    }
    for (edges, attrs) in solids {
        let mut holder = group().recs[0].clone();
        let holder_end = group().recs[1].clone();
        let _ = write_attrs(&mut holder, attrs);
        // the box of the points: a fold from +Infinity (-Infinity for the top), as Math.min and Math.max give
        let points: Vec<[f64; 3]> = edges.iter().flat_map(|[a, b]| [*a, *b]).collect();
        if !points.is_empty() {
            let lo: Vec<f64> = (0..3).map(|k| points.iter().fold(f64::INFINITY, |m, p| js::min(m, p[k]))).collect();
            let hi: Vec<f64> = (0..3).map(|k| points.iter().fold(f64::NEG_INFINITY, |m, p| js::max(m, p[k]))).collect();
            for (i, v) in hi.iter().chain(lo.iter()).enumerate() {
                put_f64(&mut holder, 0x9c + 8 * i, *v);
            }
        }
        let mut body = edges_body(edges);
        put_u64(&mut holder, 0x08, NEXT_MARKER);
        put_u64(&mut body, 0x08, NEXT_MARKER);
        let at = recs.len() as f64;
        recs.push(holder);
        recs.push(body);
        recs.push(holder_end);
        parent.push(0.0);
        parent.push(at);
        parent.push(at);
    }
    recs.push(terminator());
    parent.push(0.0);
    Ok(Template { recs, parent })
}

// ---- textures -----------------------------------------------------------------------------------------------------

/// a shader's settings format: each field's type (1 an i32, 2 a boolean, 7 a dimension, 3 a colour), its name where
/// every drawing has one (builtins.ts's SHADERS, in order)
struct ShaderDef {
    name: &'static str,
    fields: &'static [(u8, Option<&'static str>)],
}

const SHADERS: [ShaderDef; 5] = [
    ShaderDef {
        name: "NNAMaxon Image Color",
        fields: &[(1, Some("Family")), (1, Some("Prototype")), (1, Some("Version")), (1, None), (1, None), (1, None), (1, None), (1, None), (2, None)],
    },
    ShaderDef { name: "NNAPreview Object Options", fields: &[(1, Some("Family")), (1, Some("Prototype")), (1, Some("Version")), (1, None), (7, None)] },
    ShaderDef { name: "NNAShadow Options", fields: &[(1, Some("Family")), (1, Some("Prototype")), (1, Some("Version")), (2, None), (2, None)] },
    ShaderDef {
        name: "NNAMaxon Plain Color",
        fields: &[(1, Some("Family")), (1, Some("Prototype")), (1, Some("Version")), (1, None), (1, None), (1, None), (3, None)],
    },
    ShaderDef {
        name: "NNAMaxon Image Mask Transparency",
        fields: &[(1, Some("Family")), (1, Some("Prototype")), (1, Some("Version")), (1, None), (1, None), (1, None), (2, None), (1, Some("Opacity"))],
    },
];
/// the image mask's place in SHADERS
const MASK_SHADER: usize = 4;
const IMAGE_SHADERS: [usize; 3] = [0, 1, 2];
const COLOR_SHADERS: [usize; 3] = [3, 1, 2];

fn field_bytes(ty: u8) -> usize {
    match ty {
        1 => 4,
        2 => 2,
        3 | 7 => 10,
        _ => 0,
    }
}

/// the values each shader's settings start with, as the format's defaults (field by field)
const SHADER_DEFAULTS: [&[f64]; 5] = [
    &[1.0, 41.0, 1.0, 4.0, 1.0, 255.0, 255.0, 255.0, 1.0],
    &[8.0, 2.0, 1.0, 1.0, 25.4],
    &[8.0, 1.0, 1.0, 1.0, 1.0],
    &[1.0, 40.0, 1.0, 255.0, 255.0, 255.0, 1.0],
    &[3.0, 19.0, 1.0, 4.0, 0.0, 0.0, 1.0, 100.0],
];

/// a record with the header bits the demos' texture records have: 0x41 at +0x1f for a record format or record, 0x12 at +0x2f
fn texture_record(ty: u8, len: usize) -> Vec<u8> {
    let mut d = record(ty, len);
    if ty == RECORD_FORMAT || ty == RECORD {
        d[0x1f] = 0x41;
    }
    d[0x2f] = 0x12;
    d
}

/// Shader `i`'s settings with `values` (None where the TypeScript has undefined), field by field
fn shader_record(i: usize, values: &[Option<f64>]) -> Vec<u8> {
    let fields = SHADERS[i].fields;
    let mut at = 0x56;
    let mut offsets = Vec::with_capacity(fields.len());
    for (ty, _) in fields {
        offsets.push(at);
        at += field_bytes(*ty);
    }
    let mut d = texture_record(RECORD, at);
    for (k, (ty, _)) in fields.iter().enumerate() {
        let v = values.get(k).copied().flatten();
        let off = offsets[k];
        match ty {
            1 => put_i32(&mut d, off, v.unwrap_or(f64::NAN)),
            2 => {
                let truthy = matches!(v, Some(x) if x != 0.0 && !x.is_nan());
                put_u16(&mut d, off, if truthy { 1.0 } else { 0.0 });
            }
            _ => put_f64(&mut d, off, v.unwrap_or(f64::NAN)),
        }
    }
    d
}

fn all(values: &[f64]) -> Vec<Option<f64>> {
    values.iter().map(|v| Some(*v)).collect()
}

/// Shader `i`'s record format, its defaults under it
fn shader_format(i: usize) -> TexFormat {
    let fields = SHADERS[i].fields;
    let mut f = texture_record(RECORD_FORMAT, 0x60 + FIELD_SIZE * fields.len());
    put_u64(&mut f, 0x10, 1);
    put_u16(&mut f, 0x50, fields.len() as f64);
    let mut off = 0usize;
    for (k, (ty, label)) in fields.iter().enumerate() {
        let at = 0x60 + FIELD_SIZE * k;
        put_u16(&mut f, at, *ty as f64);
        put_u16(&mut f, at + 2, off as f64);
        if *ty == 7 {
            put_u16(&mut f, at + 6, 5.0);
        }
        for (j, c) in label.unwrap_or("").chars().enumerate() {
            put_u16(&mut f, at + 8 + 2 * j, c as u32 as f64);
        }
        off += field_bytes(*ty);
    }
    let settings = shader_record(i, &all(SHADER_DEFAULTS[i]));
    TexFormat { name: SHADERS[i].name, list: "76 TMFH", records: vec![(f, -1.0), (settings, 0.0)] }
}

/// a texture's record (builtins.ts's TextureData records: `format` is set on the ones that name a shader)
struct TexRec {
    data: Vec<u8>,
    parent: f64,
    format: Option<&'static str>,
}

struct TexFormat {
    name: &'static str,
    list: &'static str,
    records: Vec<(Vec<u8>, f64)>,
}

struct TexData {
    records: Vec<TexRec>,
    formats: Vec<TexFormat>,
}

fn tex_value(t: &TexData) -> Value {
    let records: Vec<Value> = t
        .records
        .iter()
        .map(|r| Obj::new().set("data", Value::Bytes(r.data.clone())).set("parent", r.parent).set_opt("format", r.format).into())
        .collect();
    let formats: Vec<Value> = t
        .formats
        .iter()
        .map(|f| {
            let recs: Vec<Value> = f.records.iter().map(|(d, p)| Obj::new().set("data", Value::Bytes(d.clone())).set("parent", *p).into()).collect();
            Obj::new().set("name", f.name).set("list", f.list).set("records", Value::Arr(recs)).into()
        })
        .collect();
    Obj::new().set("records", Value::Arr(records)).set("formats", Value::Arr(formats)).into()
}

/// each record but the last of its list gets a sibling marker when a later record shares its parent
fn mark_siblings(records: &mut [TexRec]) {
    let parents: Vec<f64> = records.iter().map(|r| r.parent).collect();
    for i in 1..records.len() {
        if parents[i + 1..].iter().any(|p| *p == parents[i]) {
            put_u64(&mut records[i].data, 0x08, NEXT_MARKER);
        }
    }
}

fn texture_base(size: f64) -> (f64, Vec<u8>) {
    let inches = size * (1.0 / 25.4);
    let mut tex = texture_record(TEXTURE, 0x62);
    tex[0x2f] = 0x11;
    put_u64(&mut tex, 0x10, 1);
    put_f64(&mut tex, 0x5a, inches);
    (inches, tex)
}

/// holderOf: an image's holder, with its size in inches
fn image_holder(w: f64, h: f64, inches: f64) -> Vec<u8> {
    let mut holder = texture_record(IMAGE_HOLDER, 0x8a);
    put_u64(&mut holder, 0x10, 1);
    put_f64(&mut holder, 0x60, h / 2.0);
    put_f64(&mut holder, 0x70, h / 2.0);
    put_f64(&mut holder, 0x78, w - 1.0);
    put_f64(&mut holder, 0x80, inches);
    holder[0x88] = 1;
    holder[0x89] = 1;
    holder
}

/// imageTexture: a texture showing one image (and a mask that cuts it out, when there is one)
fn image_texture(spec: &Value) -> R<TexData> {
    let image = bytes_of(spec.get("image"))?;
    let mime = spec.get("mime").as_str().unwrap_or("").to_string();
    let width = num_of(spec.get("width"));
    let height = num_of(spec.get("height"));
    let size = num_of(spec.get("size"));
    let color: Vec<f64> = spec.get("color").nums().unwrap_or_default();
    let large = bytes_of(spec.get("previews").get("large"))?;
    let small = bytes_of(spec.get("previews").get("small"))?;
    let mask = spec.get("mask");
    let (inches, tex) = texture_base(size);
    let mut shader_values = all(&[1.0, 41.0, 1.0, 4.0, 1.0]);
    shader_values.extend(color.iter().map(|c| Some(js::max(0.0, js::min(255.0, js::round(*c))))));
    shader_values.push(Some(1.0));
    let mut shader = shader_record(0, &shader_values);
    put_u64(&mut shader, 0x10, 1);
    let mut records = vec![
        TexRec { data: tex, parent: -1.0, format: None },
        TexRec { data: new_preview(&large, 256.0, 256.0, "image/png", 2.0)?, parent: 0.0, format: None },
        TexRec { data: new_preview(&small, 64.0, 64.0, "image/png", 1.0)?, parent: 0.0, format: None },
    ];
    let has_mask = !matches!(mask, Value::Undefined | Value::Null);
    if has_mask {
        let mut cut = shader_record(MASK_SHADER, &all(SHADER_DEFAULTS[MASK_SHADER]));
        put_u64(&mut cut, 0x10, 1);
        let at = records.len() as f64;
        let mw = num_of(mask.get("width"));
        let mh = num_of(mask.get("height"));
        records.push(TexRec { data: cut, parent: 0.0, format: Some(SHADERS[MASK_SHADER].name) });
        records.push(TexRec { data: image_holder(mw, mh, inches), parent: at, format: None });
        let mask_image = bytes_of(mask.get("image"))?;
        let mask_mime = mask.get("mime").as_str().unwrap_or("").to_string();
        records.push(TexRec { data: new_preview(&mask_image, mw, mh, &mask_mime, 0.0)?, parent: at + 1.0, format: None });
    }
    let at = records.len() as f64;
    records.push(TexRec { data: shader, parent: 0.0, format: Some(SHADERS[0].name) });
    records.push(TexRec { data: image_holder(width, height, inches), parent: at, format: None });
    records.push(TexRec { data: new_preview(&image, width, height, &mime, 0.0)?, parent: at + 1.0, format: None });
    let s1 = shader_record(1, &[Some(8.0), Some(2.0), Some(1.0), Some(1.0), Some(2.0 * inches * 25.4)]);
    records.push(TexRec { data: s1, parent: 0.0, format: Some(SHADERS[1].name) });
    records.push(TexRec { data: shader_record(2, &all(SHADER_DEFAULTS[2])), parent: 0.0, format: Some(SHADERS[2].name) });
    mark_siblings(&mut records);
    let shaders: Vec<usize> = if has_mask { vec![MASK_SHADER, 0, 1, 2] } else { IMAGE_SHADERS.to_vec() };
    Ok(TexData { records, formats: shaders.into_iter().map(shader_format).collect() })
}

/// colorTexture: a texture whose one shader is a plain colour
fn color_texture(spec: &Value) -> R<TexData> {
    let size = num_of(spec.get("size"));
    let color: Vec<f64> = spec.get("color").nums().unwrap_or_default();
    let large = bytes_of(spec.get("previews").get("large"))?;
    let small = bytes_of(spec.get("previews").get("small"))?;
    let (inches, tex) = texture_base(size);
    let mut plain_values = all(&[1.0, 40.0, 1.0]);
    plain_values.extend(color.iter().map(|c| Some(js::max(0.0, js::min(255.0, js::round(*c))))));
    plain_values.push(Some(1.0));
    let mut records = vec![
        TexRec { data: tex, parent: -1.0, format: None },
        TexRec { data: new_preview(&large, 256.0, 256.0, "image/png", 2.0)?, parent: 0.0, format: None },
        TexRec { data: new_preview(&small, 64.0, 64.0, "image/png", 1.0)?, parent: 0.0, format: None },
        TexRec { data: shader_record(3, &plain_values), parent: 0.0, format: Some(SHADERS[3].name) },
        TexRec { data: shader_record(1, &[Some(8.0), Some(2.0), Some(1.0), Some(1.0), Some(2.0 * inches * 25.4)]), parent: 0.0, format: Some(SHADERS[1].name) },
        TexRec { data: shader_record(2, &all(SHADER_DEFAULTS[2])), parent: 0.0, format: Some(SHADERS[2].name) },
    ];
    mark_siblings(&mut records);
    Ok(TexData { records, formats: COLOR_SHADERS.into_iter().map(shader_format).collect() })
}

fn shader_format_list() -> Vec<u8> {
    let mut d = texture_record(AUX_RECORD, 0x54);
    put_u64(&mut d, 0x10, 1);
    put_bytes(&mut d, 0x50, &[0x54, 0x4d, 0x46, 0x48]);
    d
}

// ---- previews and rasters -----------------------------------------------------------------------------------------

/// builtins.ts imports newPreview from resources.ts: a preview record of an image (PNG or JPEG), `role` its use
pub fn new_preview(image: &[u8], width: f64, height: f64, mime: &str, role: f64) -> R<Vec<u8>> {
    if !(width >= 1.0 && height >= 1.0 && width <= 65535.0 && height <= 65535.0) || width.fract() != 0.0 || height.fract() != 0.0 {
        return Err("a preview takes a whole size in pixels".to_string());
    }
    let png = mime == "image/png";
    // a PNG's colour type is the 26th byte: 4 and 6 carry alpha
    let depth: f64 = if png && matches!(image.get(25), Some(4) | Some(6)) { 32.0 } else { 24.0 };
    const PREVIEW_WIDTH: usize = 0x7c;
    const PREVIEW_HEIGHT: usize = 0x80;
    const PREVIEW_DESC: usize = 0x94;
    const PREVIEW_CODEC: usize = 0x98;
    const PREVIEW_LENGTH: usize = 0xc0;
    const PREVIEW_NAME: usize = 0xc6;
    const PREVIEW_DEPTH: usize = 0xe6;
    const PREVIEW_CLUT: usize = 0xe8;
    const PREVIEW_PNG: usize = 0xea;
    let len0 = PREVIEW_PNG + image.len();
    let total = len0 + len0 % 2;
    let mut d = vec![0u8; total];
    put_u64(&mut d, 0, total as u64);
    d[0x19] = PREVIEW_TYPE;
    d[0x1f] = 0x40;
    d[0x2f] = 0x12;
    d[0x38] = 1;
    d[0x52] = 1;
    d[PREVIEW_WIDTH - 1] = (js::to_uint32(role) & 0xff) as u8;
    put_u32(&mut d, PREVIEW_WIDTH, width);
    put_u32(&mut d, PREVIEW_HEIGHT, height);
    put_u32(&mut d, PREVIEW_WIDTH + 8, depth);
    put_u32(&mut d, PREVIEW_DESC, (PREVIEW_PNG - PREVIEW_DESC) as f64);
    // the codec and vendor ("appl") as QuickTime keeps four-letter codes, reversed
    put_bytes(&mut d, PREVIEW_CODEC, if png { b" gnp" } else { b"gepj" });
    put_u16(&mut d, 0xa4, 1.0);
    put_u16(&mut d, 0xa6, 1.0);
    put_bytes(&mut d, 0xa8, &[0x6c, 0x70, 0x70, 0x61]);
    put_u32(&mut d, 0xb0, 0x200 as f64);
    put_u16(&mut d, 0xb4, width);
    put_u16(&mut d, 0xb6, height);
    // 72 dpi across and up, as 16.16 fixed point
    put_u32(&mut d, 0xb8, (72u32 << 16) as f64);
    put_u32(&mut d, 0xbc, (72u32 << 16) as f64);
    put_u32(&mut d, PREVIEW_LENGTH, image.len() as f64);
    put_u16(&mut d, PREVIEW_LENGTH + 4, 1.0);
    let name = if png { "PNG" } else { "Photo - JPEG" };
    d[PREVIEW_NAME] = name.len() as u8;
    put_bytes(&mut d, PREVIEW_NAME + 1, name.as_bytes());
    put_u16(&mut d, PREVIEW_DEPTH, depth);
    put_u16(&mut d, PREVIEW_CLUT, 65535.0);
    put_bytes(&mut d, PREVIEW_PNG, image);
    Ok(d)
}

/// whitePng: a white PNG, width by height pixels, its image data stored rather than compressed. Sizes that are not whole,
/// negative, or past MAX_RASTER are the TypeScript's (its typed array throws or allocates).
pub fn white_png(width: f64, height: f64) -> R<Vec<u8>> {
    let whole = |x: f64| x.is_finite() && x >= 0.0 && x.fract() == 0.0;
    if !whole(width) || !whole(height) {
        return Err(to_typescript("a white PNG of a size that is not whole"));
    }
    let row = 1.0 + 3.0 * width;
    let n_f = row * height;
    if n_f > MAX_RASTER {
        return Err("a white PNG takes at most 64 MB of rows".to_string());
    }
    let n = n_f as usize;
    let row_len = row as usize;
    let mut raw = vec![255u8; n];
    for y in 0..height as usize {
        raw[y * row_len] = 0; // filter type 0 on each row
    }
    let blocks = n.div_ceil(0xffff);
    let mut z = vec![0u8; 2 + n + 5 * blocks + 4];
    z[0] = 0x78;
    z[1] = 0x01;
    let mut o = 2usize;
    for b in 0..blocks {
        let start = b * 0xffff;
        let len = (n - start).min(0xffff);
        let nlen = !len & 0xffff;
        z[o] = if b == blocks - 1 { 1 } else { 0 };
        z[o + 1] = (len & 0xff) as u8;
        z[o + 2] = (len >> 8) as u8;
        z[o + 3] = (nlen & 0xff) as u8;
        z[o + 4] = (nlen >> 8) as u8;
        z[o + 5..o + 5 + len].copy_from_slice(&raw[start..start + len]);
        o += 5 + len;
    }
    let (mut a, mut s) = (1u32, 0u32);
    for v in &raw {
        a = (a + *v as u32) % 65521;
        s = (s + a) % 65521;
    }
    put_u32be(&mut z, o, (s * 65536 + a) as f64);
    let chunk = |ty: &str, data: &[u8]| -> Vec<u8> {
        let mut out = vec![0u8; 12 + data.len()];
        put_u32be(&mut out, 0, data.len() as f64);
        out[4..8].copy_from_slice(ty.as_bytes());
        out[8..8 + data.len()].copy_from_slice(data);
        let c = crc32(&out[4..8 + data.len()]);
        put_u32be(&mut out, 8 + data.len(), c as f64);
        out
    };
    let mut head = [0u8; 13];
    put_u32be(&mut head, 0, width);
    put_u32be(&mut head, 4, height);
    head[8] = 8; // 8 bits a channel
    head[9] = 2; // red, green, blue
    let sig: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    let (ihdr, idat, iend) = (chunk("IHDR", &head), chunk("IDAT", &z), chunk("IEND", &[]));
    let parts: Vec<&[u8]> = vec![&sig, &ihdr, &idat, &iend];
    Ok(concat(&parts))
}

/// resourceWithPreviews: a resource record with blank previews of the given sizes as its children
fn resource_with_previews(ty: u8, len: usize, sizes: &[(f64, f64)]) -> R<Template> {
    let mut recs = vec![record(ty, len)];
    let mut parent = vec![-1.0];
    for (w, h) in sizes {
        let png = white_png(*w, *h)?;
        recs.push(new_preview(&png, *w, *h, "image/png", 0.0)?);
        parent.push(0.0);
    }
    Ok(Template { recs, parent })
}

fn hatch_template() -> R<Template> {
    let mut t = resource_with_previews(HATCH, 0x58, &[(256.0, 256.0), (64.0, 64.0)])?;
    t.recs[0][0x51] = 1;
    put_u16(&mut t.recs[0], 0x54, 256.0);
    Ok(t)
}

fn line_type_template() -> R<Template> {
    let mut t = resource_with_previews(LINE_TYPE, 0x162, &[(256.0, 256.0), (64.0, 64.0)])?;
    let d = &mut t.recs[0];
    put_f64(d, 0x58, -1.0);
    d[0x60] = 1;
    d[0x61] = 2;
    for i in 0..11 {
        put_f64(d, 0x62 + 8 * i, 0.25);
    }
    Ok(t)
}

fn light_template() -> Template {
    let mut d = plain(LIGHT, 396);
    d[0x2f] = 0x11;
    d[0xa4] = 1;
    for (i, v) in [1.0, 0.98, 0.96].into_iter().enumerate() {
        put_f64(&mut d, 0xa6 + 8 * i, v);
    }
    put_f64(&mut d, 0xbe, 1.0);
    put_f64(&mut d, 0xcc, 1000.0);
    put_f64(&mut d, 0xd4, 3000.0);
    put_u16(&mut d, 0xe2, 1.0);
    put_f64(&mut d, 0xe4 + 16, -1.0);
    put_f64(&mut d, 0xfe + 16, -1.0);
    put_f64(&mut d, 0x116, (85.0 * std::f64::consts::PI) / 180.0);
    put_f64(&mut d, 0x11e, (45.0 * std::f64::consts::PI) / 180.0);
    tpl(vec![d], &[-1.0])
}

fn fill_mapping_template() -> Template {
    let mut d = record(FILL_MAPPING, 136);
    d[0x2f] = 0x12;
    put_u16(&mut d, 0x86, 1.0);
    tpl(vec![d], &[-1.0])
}

/// builtinTemplates: the templates by record type, in the TypeScript's Map order
fn builtin_templates() -> Vec<(f64, Template)> {
    vec![
        (81.0, light_template()),
        (LINE as f64, shape(LINE, 0x8c)),
        (RECT as f64, shape(RECT, 0xbc)),
        (ROUNDED_RECT as f64, shape(ROUNDED_RECT, 0xcc)),
        (POLYGON as f64, shape(POLYGON, 0x90)),
        (POLYLINE as f64, shape(POLYLINE, 0x90)),
        (ARC as f64, shape(ARC, 0xd2)),
        (TEXT as f64, text()),
        (IMAGE as f64, picture()),
        (GROUP as f64, group()),
        (SYMBOL_INSTANCE as f64, symbol_instance()),
    ]
}

// ---- values out ---------------------------------------------------------------------------------------------------

fn template_value(t: &Template) -> Value {
    Obj::new()
        .set("recs", Value::Arr(t.recs.iter().map(|r| Value::Bytes(r.clone())).collect()))
        .set("parent", Value::Nums(t.parent.clone()))
        .into()
}

/// a named template, for the check and the editor's own calls: see `call`'s operation 1001
fn named(name: &str) -> R<Value> {
    Ok(match name {
        "symbolLibrary" => template_value(&symbol_library()),
        "symbolDefinition" => template_value(&symbol_definition()),
        "worksheetImage" => template_value(&worksheet_image()),
        "recordFormat" => template_value(&record_format()),
        "plugin" => template_value(&plugin()),
        "viewport" => template_value(&viewport_shell()),
        "extrudeShell" => template_value(&extrude_shell()),
        "light" => template_value(&light_template()),
        "fillMapping" => template_value(&fill_mapping_template()),
        "hatch" => template_value(&hatch_template()?),
        "lineType" => template_value(&line_type_template()?),
        "poly3dHead" => Value::Bytes(poly3d_head()),
        "meshShell" => {
            let m = mesh_shell();
            Obj::new().set("head", m.head).set("face", m.face).set("term", m.term).into()
        }
        "shaderFormatList" => Value::Bytes(shader_format_list()),
        "imageTexture" | "colorTexture" => return Err(to_typescript("the texture builders take a spec")),
        _ => return Err(format!("no template {name}")),
    })
}

/// The module's operations, for wasm.ts. 1000 builtinTemplates; 1001 a named template; 1002 wallShell(thickness, height,
/// plan); 1003 plainWall(start, end, thickness, bottom, top, plans, edges, box?); 1004 layeredWall(start, end, thickness,
/// bottom, top, plans, solids); 1005 edgesBody(edges); 1006 imageTexture(spec); 1007 colorTexture(spec); 1008
/// whitePng(width, height); 1009 newPreview(image, width, height, mime, role); 1010 writeAttrs(record, attrs), the
/// record it gives back.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let a = |i: usize| input.at(i);
    Ok(match op {
        1000 => Value::Map(builtin_templates().iter().map(|(k, t)| (Value::Num(*k), template_value(t))).collect()),
        1001 => match a(0).as_str() {
            Some(name) => named(name)?,
            None => return Err("a template's name is a string".to_string()),
        },
        1002 => {
            let plan = bytes_of(a(2))?;
            template_value(&wall_shell(num_of(a(0)), num_of(a(1)), &plan)?)
        }
        1003 => {
            let start = pt_of(a(0));
            let end = pt_of(a(1));
            let plans = byte_items(a(5))?;
            let edges = edges_of(a(6));
            let boxed = match a(7) {
                Value::Undefined | Value::Null => None,
                v => {
                    let n = v.nums().ok_or_else(|| "a box is a list of numbers".to_string())?;
                    let mut b = [0.0; 6];
                    for (i, x) in b.iter_mut().enumerate() {
                        *x = n.get(i).copied().unwrap_or(f64::NAN);
                    }
                    Some(b)
                }
            };
            template_value(&plain_wall(start, end, num_of(a(2)), num_of(a(3)), num_of(a(4)), &plans, &edges, boxed)?)
        }
        1004 => {
            let start = pt_of(a(0));
            let end = pt_of(a(1));
            let plans = byte_items(a(5))?;
            let solids: Vec<(Vec<[[f64; 3]; 2]>, Attrs)> = match a(6) {
                Value::Arr(s) => s.iter().map(|x| (edges_of(x.get("edges")), Attrs::from_value(x.get("attrs")))).collect(),
                _ => Vec::new(),
            };
            template_value(&layered_wall(start, end, num_of(a(2)), num_of(a(3)), num_of(a(4)), &plans, &solids)?)
        }
        1005 => Value::Bytes(edges_body(&edges_of(a(0)))),
        1006 => tex_value(&image_texture(a(0))?),
        1007 => tex_value(&color_texture(a(0))?),
        1008 => Value::Bytes(white_png(num_of(a(0)), num_of(a(1)))?),
        1009 => {
            let image = bytes_of(a(0))?;
            let mime = a(3).as_str().unwrap_or("").to_string();
            let role = match a(4) {
                Value::Undefined => 0.0,
                v => num_of(v),
            };
            Value::Bytes(new_preview(&image, num_of(a(1)), num_of(a(2)), &mime, role)?)
        }
        1010 => {
            let mut d = bytes_of(a(0))?;
            write_attrs(&mut d, &Attrs::from_value(a(1)))?;
            Value::Bytes(d)
        }
        _ => return Err(format!("no operation {op}")),
    })
}
