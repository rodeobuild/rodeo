//! rhinoLinetype.ts in Rust (readLinetypes, componentAttributes, uuidAt): every linetype of a .3dm file's table, in the
//! table's order, read from its two chunk layouts (version 1 before archive 60, version 2 after, with its optional items).
//! A record that does not read is left out alone; a damaged walk of the table gives no linetypes at all.

use crate::walk::{f64_at, i32_at, u8_at, uuid_at, Chunk, Walk, R};
use rodeo_format::{js, Obj, Value};

const CRC: u32 = 0x8000;
const END_OF_TABLE: u32 = 0xffff_ffff;
/// TCODE_LINETYPE_TABLE, the linetype table; each of its records is a table record that holds a class record
const LINETYPE_TABLE: u32 = 0x10000023;
const OPENNURBS_CLASS: u32 = 0x00027ffa;
const CLASS_DATA: u32 = 0x0002fffc;
/// the anonymous chunk the linetype is written in, and the model attributes chunk inside it
const ANONYMOUS_CHUNK: u32 = 0x40008000;
const MODEL_ATTRIBUTES: u32 = 0x40008002;
/// a segment's type as openNURBS writes it: 0 a line, 1 a space, and this for an unset one
const SEGMENT_SPACE: u32 = 1;
const SEGMENT_UNSET: u32 = 0xffff_ffff;
/// the optional items after the segments in a chunk version 2 linetype (ON_LinetypeTypeCodes)
const ITEM_CAP: u8 = 1;
const ITEM_JOIN: u8 = 2;
const ITEM_WIDTH: u8 = 3;
const ITEM_WIDTH_UNITS: u8 = 4;
const ITEM_TAPER: u8 = 5;
const ITEM_ALWAYS_MODEL: u8 = 6;
const ITEM_SHAPES: u8 = 7;
const ITEM_SHAPE_OFFSET: u8 = 8;
/// a name is at most this many characters, and a segment list at most this many segments
const MAX_NAME: i32 = 4096;
const MAX_SEGMENTS: i32 = 10000;

fn same(code: u32, want: u32) -> bool {
    (code | CRC) == (want | CRC)
}

fn collect(it: impl Iterator<Item = R<Chunk>>) -> R<Vec<Chunk>> {
    it.collect()
}

/// Every linetype of a .3dm file in the table's order, as the TypeScript's RhinoLinetype list. Empty when the file has no
/// linetype table or its bytes don't read as a .3dm file.
pub fn read_linetypes(b: &[u8]) -> Value {
    Value::Arr(read(b).unwrap_or_default())
}

fn read(b: &[u8]) -> R<Vec<Value>> {
    if b.len() < 40 || &b[..24] != b"3D Geometry File Format " {
        return Ok(Vec::new());
    }
    let version = js::parse_int(js::trim(&js::latin1(&b[24..32])), 10);
    if !version.is_finite() {
        return Ok(Vec::new());
    }
    let w = Walk::new(b, version >= 50.0);
    let mut out: Vec<Value> = Vec::new();
    for table in w.kids(32.0, w.len(), true) {
        let table = table?;
        if !same(table.code, LINETYPE_TABLE) {
            continue;
        }
        for entry in w.kids(table.start, table.body, true) {
            let entry = entry?;
            if entry.code == END_OF_TABLE {
                break;
            }
            // a record that doesn't read is left out; the rest of the table still comes in
            if let Ok(Some(lt)) = record(b, &w, entry) {
                out.push(lt);
            }
        }
    }
    Ok(out)
}

/// One table record: a class wrapper whose data is the linetype's chunk. None when it has none.
fn record(b: &[u8], w: &Walk, entry: Chunk) -> R<Option<Value>> {
    let cls = collect(w.kids(entry.start, entry.body, true))?.into_iter().find(|x| same(x.code, OPENNURBS_CLASS));
    let Some(cls) = cls else {
        return Ok(None);
    };
    let data = collect(w.kids(cls.start, cls.body, true))?.into_iter().find(|x| same(x.code, CLASS_DATA));
    let Some(data) = data else {
        return Ok(None);
    };
    let chunk = w.chunk(data.start, true)?;
    if !same(chunk.code, ANONYMOUS_CHUNK) {
        return Ok(None);
    }
    // the chunk's version: two ints, the major (1 or 2) and the minor
    let major = i32_at(b, chunk.start)?;
    let minor = i32_at(b, chunk.start + 4.0)?;
    let mut at = chunk.start + 8.0;
    if major == 1 {
        // chunk version 1 (archives below 60): the index, the name, the segments, and from minor 1 the id
        let index = i32_at(b, at)? as f64;
        at += 4.0;
        let (name, name_end) = w_string(b, at)?;
        let (segs, seg_at) = segments(b, name_end)?;
        at = seg_at;
        let mut id = String::new();
        if minor >= 1 {
            id = uuid_at(b, at)?;
        }
        return Ok(Some(lt_value(index, name, id, segs, false, 1.0, 0.0)));
    }
    if major != 2 {
        return Ok(None);
    }
    // chunk version 2: the model attributes chunk (name, index and id, each with a status byte), then the segments
    let attrs = w.chunk(at, true)?;
    if !same(attrs.code, MODEL_ATTRIBUTES) {
        return Ok(None);
    }
    let (index, name, id) = component_attributes(b, attrs.start + 8.0)?;
    let (segs, seg_at) = segments(b, attrs.end)?;
    let mut at = seg_at;
    let mut width = 1.0;
    let mut width_units = 0.0;
    let mut always = false;
    if minor >= 1 {
        // the optional items, each a code byte and its value, ended by a zero byte
        let mut item = u8_at(b, at)?;
        at += 1.0;
        while item != 0 {
            if item == ITEM_CAP || item == ITEM_JOIN || item == ITEM_WIDTH_UNITS {
                let v = u8_at(b, at)?;
                at += 1.0;
                if item == ITEM_WIDTH_UNITS {
                    width_units = v as f64;
                }
            } else if item == ITEM_WIDTH {
                width = f64_at(b, at)?;
                at += 8.0;
            } else if item == ITEM_TAPER {
                let n = i32_at(b, at)?;
                if n < 0 || n > MAX_SEGMENTS {
                    return Err("a taper of the wrong size".into());
                }
                at += 4.0 + 16.0 * n as f64;
            } else if item == ITEM_ALWAYS_MODEL {
                always = u8_at(b, at)? == 1;
                at += 1.0;
            } else if item == ITEM_SHAPES {
                // the shapes chunk (a linetype's repeated symbols) is not read; it is passed over by its length
                at = w.chunk(at, true)?.end;
            } else if item == ITEM_SHAPE_OFFSET {
                at += 16.0;
            } else {
                break;
            }
            item = u8_at(b, at)?;
            at += 1.0;
        }
    }
    Ok(Some(lt_value(index, name, id, segs, always, width, width_units)))
}

fn lt_value(index: f64, name: Value, id: String, segs: Vec<Value>, always: bool, width: f64, width_units: f64) -> Value {
    Obj::new()
        .set("index", index)
        .set("name", name)
        .set("id", id)
        .set("segments", Value::Arr(segs))
        .set("alwaysModelDistances", always)
        .set("width", width)
        .set("widthUnits", width_units)
        .into()
}

/// The model attributes' fields from `at` (the body of a 1.0 chunk after its version): the serial numbers, the id, the
/// component type, the index and the name, each with a status byte (1 set, 2 cleared, 0 not written). Returns the index
/// (-1 when not set), the name ("" when not set) and the id ("" when not set).
pub fn component_attributes(b: &[u8], at: f64) -> R<(f64, Value, String)> {
    let mut at = at;
    let mut index = -1.0;
    let mut name = Value::Str(String::new());
    let mut id = String::new();
    // serial numbers: three ints when set
    let f = u8_at(b, at)?;
    at += 1.0;
    if f == 1 {
        at += 12.0;
    }
    // id: a UUID when set
    let f = u8_at(b, at)?;
    at += 1.0;
    if f == 1 {
        id = uuid_at(b, at)?;
        at += 16.0;
    }
    // component type: an int when set
    let f = u8_at(b, at)?;
    at += 1.0;
    if f == 1 {
        at += 4.0;
    }
    // index: an int when set
    let f = u8_at(b, at)?;
    at += 1.0;
    if f == 1 {
        index = i32_at(b, at)? as f64;
        at += 4.0;
    }
    // name: an ON_wString when set
    let f = u8_at(b, at)?;
    at += 1.0;
    if f == 1 {
        name = w_string(b, at)?.0;
    }
    Ok((index, name, id))
}

/// The segment list at `at` (an int count, then a double length and an int type each): the segments, and `at` after them.
fn segments(b: &[u8], at: f64) -> R<(Vec<Value>, f64)> {
    let n = i32_at(b, at)?;
    let mut at = at + 4.0;
    if n < 0 || n > MAX_SEGMENTS {
        return Err("a linetype with too many segments".into());
    }
    let mut out: Vec<Value> = Vec::with_capacity(n as usize);
    for _ in 0..n {
        let length = f64_at(b, at)?;
        let kind = js::dataview_u32(b, at + 8.0)?;
        at += 12.0;
        if kind != 0 && kind != SEGMENT_SPACE && kind != SEGMENT_UNSET {
            return Err("a segment of an unknown type".into());
        }
        out.push(Obj::new().set("length", length).set("line", kind != SEGMENT_SPACE).into());
    }
    Ok((out, at))
}

/// An ON_wString at `at`: its length in UTF-16 units (the zero included), then the units; its text keeps every unit
/// but the closing one. Returns the text and the position after it.
fn w_string(b: &[u8], at: f64) -> R<(Value, f64)> {
    let n = i32_at(b, at)?;
    if n < 0 || n > MAX_NAME {
        return Err("a string of the wrong length".into());
    }
    let mut units: Vec<u16> = Vec::with_capacity((n - 1).max(0) as usize);
    for i in 0..(n - 1).max(0) {
        units.push(js::dataview_u16(b, at + 4.0 + 2.0 * i as f64)?);
    }
    Ok((js::string_from_utf16(&units), at + 4.0 + 2.0 * n as f64))
}
