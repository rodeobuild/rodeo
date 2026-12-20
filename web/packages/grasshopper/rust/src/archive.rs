//! archive.ts in Rust: the archive tree (chunks with a name and an optional index, holding typed items and child chunks)
//! that gh.rs and ghx.rs read into and definition.rs turns into the component graph, with the error type and the
//! helpers the readers share (type layouts, decimal and guid text, the raw DEFLATE body).

use crate::jsx::{eq, u, JStr};
use rodeo_format::{js, Value};

/// How deep the readers recurse (chunks in chunks, clusters in clusters) before they panic. The format sets no limit and
/// the TypeScript has none either: a file nested past what its recursion holds is a RangeError there. The module's own
/// stack runs out well before the TypeScript's: measured in wasm, .ghx chunks overflow between 1,800 and 1,900 levels,
/// .gh chunks between 3,000 and 4,000, and clusters between 600 and 1,000 (a RangeError, which the wrapper does not
/// turn into a fallback, so it must never happen). 256 keeps every level a long way under that, including a cluster
/// whose chunks are also deep. A panic is a trap, and wasm.call then has the TypeScript do the read, giving its result.
pub const MAX_NEST: usize = 256;

/// An item's value: what archive.ts's GhItemValue holds.
#[derive(Clone, Debug)]
pub enum Val {
    Bool(bool),
    Num(f64),
    Str(JStr),
    Bytes(Vec<u8>),
    /// a composite: its fields in the order the layout gives
    Rec(Vec<(&'static str, f64)>),
}

#[derive(Clone, Debug)]
pub struct Item {
    pub name: JStr,
    /// None when the item has no index
    pub index: Option<f64>,
    pub code: f64,
    pub value: Val,
}

#[derive(Clone, Debug)]
pub struct Chunk {
    pub name: JStr,
    /// None when the chunk has no index
    pub index: Option<f64>,
    pub items: Vec<Item>,
    pub chunks: Vec<Chunk>,
}

/// An error the reader throws: a GhFormatError (the file is damaged, with its message) or any other Error.
#[derive(Debug)]
pub enum GhErr {
    Format(JStr),
    Plain(JStr),
}

pub type R<T> = Result<T, GhErr>;

/// One part of an error message.
pub enum P<'a> {
    S(&'a str),
    U(&'a [u16]),
    N(f64),
}

/// The message the parts make, as JavaScript's template string would.
pub fn msg(parts: &[P]) -> JStr {
    let mut out = JStr::new();
    for p in parts {
        match p {
            P::S(s) => out.extend(s.encode_utf16()),
            P::U(s) => out.extend_from_slice(s),
            P::N(n) => out.extend(js::num_to_string(*n).encode_utf16()),
        }
    }
    out
}

/// A GhFormatError with these parts as its message.
pub fn format_err(parts: &[P]) -> GhErr {
    GhErr::Format(msg(parts))
}

/// The field names of each composite type, in the order the .gh binary stores them (archive.ts's COMPOSITE_FIELDS).
pub fn composite_fields(code: f64) -> Option<&'static [&'static str]> {
    if code.fract() != 0.0 || !code.is_finite() {
        return None;
    }
    Some(match code as i64 {
        30 | 31 => &["X", "Y"],
        32 | 33 => &["W", "H"],
        34 | 35 => &["X", "Y", "W", "H"],
        36 => &["A", "R", "G", "B"],
        50 => &["X", "Y"],
        51 => &["X", "Y", "Z"],
        52 => &["X", "Y", "Z", "W"],
        60 => &["A", "B"],
        61 => &["Au", "Bu", "Av", "Bv"],
        70 => &["Ax", "Ay", "Az", "Bx", "By", "Bz"],
        72 => &["Ox", "Oy", "Oz", "Xx", "Xy", "Xz", "Yx", "Yy", "Yz"],
        80 => &["Major", "Minor", "Revision"],
        _ => return None,
    })
}

/// The name of an item type code (archive.ts's TYPE_NAMES), for the types with a composite layout.
pub fn type_name(code: f64) -> Option<&'static str> {
    if code.fract() != 0.0 || !code.is_finite() {
        return None;
    }
    Some(match code as i64 {
        30 => "drawing_point",
        31 => "drawing_pointf",
        32 => "drawing_size",
        33 => "drawing_sizef",
        34 => "drawing_rectangle",
        35 => "drawing_rectanglef",
        36 => "drawing_color",
        50 => "point2d",
        51 => "point3d",
        52 => "point4d",
        60 => "interval1d",
        61 => "interval2d",
        70 => "line",
        72 => "plane",
        80 => "version",
        _ => return None,
    })
}

/// The first child chunk named `name` (archive.ts's childChunk).
pub fn child<'a>(c: &'a Chunk, name: &str) -> Option<&'a Chunk> {
    c.chunks.iter().find(|k| eq(&k.name, name))
}

/// All child chunks named `name`, in file order (childChunks).
pub fn children<'a>(c: &'a Chunk, name: &str) -> Vec<&'a Chunk> {
    c.chunks.iter().filter(|k| eq(&k.name, name)).collect()
}

/// The first item named `name` (itemOf).
pub fn item<'a>(c: &'a Chunk, name: &str) -> Option<&'a Item> {
    c.items.iter().find(|i| eq(&i.name, name))
}

/// A composite's field.
pub fn rec_get(v: &Val, key: &str) -> Option<f64> {
    match v {
        Val::Rec(kv) => kv.iter().find(|(k, _)| *k == key).map(|(_, n)| *n),
        _ => None,
    }
}

/// Decimal text of a 96-bit .NET decimal magnitude with its scale and sign (archive.ts's decimalText).
pub fn decimal_text(lo: i32, mid: i32, hi: i32, flags: i32) -> String {
    let mag: u128 = ((hi as u32 as u128) << 64) | ((mid as u32 as u128) << 32) | (lo as u32 as u128);
    let flags = flags as u32;
    let scale = ((flags >> 16) & 0xff) as usize;
    let negative = flags & 0x8000_0000 != 0;
    let mut digits = mag.to_string();
    if scale > 0 {
        if digits.len() < scale + 1 {
            digits = format!("{}{}", "0".repeat(scale + 1 - digits.len()), digits);
        }
        let point = digits.len() - scale;
        digits = format!("{}.{}", &digits[..point], &digits[point..]);
    }
    if negative {
        format!("-{digits}")
    } else {
        digits
    }
}

/// Lower-case 8-4-4-4-12 text of a 16-byte .NET Guid (archive.ts's guidText).
pub fn guid_text(b: &[u8]) -> String {
    // the first three fields are little-endian (their bytes read backwards), the last two as they lie
    const ORDER: [usize; 16] = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(36);
    for (k, &i) in ORDER.iter().enumerate() {
        if k == 4 || k == 6 || k == 8 || k == 10 {
            out.push('-');
        }
        out.push(HEX[(b[i] >> 4) as usize] as char);
        out.push(HEX[(b[i] & 15) as usize] as char);
    }
    out
}

/// The bytes a raw DEFLATE body inflates to (archive.ts's inflateRaw): codecs' inflate with a zlib header in front.
/// A body that does not inflate is a GhFormatError.
pub fn inflate_raw(bytes: &[u8]) -> R<Vec<u8>> {
    let mut z = Vec::with_capacity(bytes.len() + 2);
    z.extend_from_slice(&[0x78, 0x9c]);
    z.extend_from_slice(bytes);
    rodeo_codecs::flate::inflate(&z).map_err(|_| format_err(&[P::S("the .gh file is damaged: its compressed body does not inflate")]))
}

/// A JavaScript `Number(x)` for a value that may be absent (`Number(item?.value ?? 0)`).
pub fn js_number(v: Option<&Val>) -> f64 {
    match v {
        None => 0.0,
        Some(Val::Num(n)) => *n,
        Some(Val::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Some(Val::Str(s)) => crate::jsx::to_number(s),
        Some(Val::Bytes(b)) => crate::jsx::to_number(&u(&b.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(","))),
        Some(Val::Rec(_)) => f64::NAN,
    }
}

/// A JavaScript `String(x)` of an item's value.
pub fn js_string(v: &Val) -> JStr {
    match v {
        Val::Num(n) => crate::jsx::num_str(*n),
        Val::Bool(b) => u(if *b { "true" } else { "false" }),
        Val::Str(s) => s.clone(),
        Val::Bytes(b) => u(&b.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",")),
        Val::Rec(_) => u("[object Object]"),
    }
}

/// The sort order of archive.ts's `(a.index ?? 0) - (b.index ?? 0)`: a NaN difference counts as equal.
pub fn index_order(a: Option<f64>, b: Option<f64>) -> std::cmp::Ordering {
    let d = a.unwrap_or(0.0) - b.unwrap_or(0.0);
    if d < 0.0 {
        std::cmp::Ordering::Less
    } else if d > 0.0 {
        std::cmp::Ordering::Greater
    } else {
        std::cmp::Ordering::Equal
    }
}

/// `===` between two scalars of a tree (archive.ts's own comparisons of names, indexes and type codes): NaN is never
/// equal to itself, -0 is equal to 0, undefined and null only to themselves.
fn js_is(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Num(x), Value::Num(y)) => x == y,
        (Value::Str(x), Value::Str(y)) => x == y,
        _ => false,
    }
}

/// archive.ts's sameValue: a Uint8Array by its bytes; a composite (an object of numbers) by its keys (the same count, and
/// each of a's equal in b, by `===`); a number with NaN equal to NaN; anything else by `===`.
fn same_value(a: &Value, b: &Value) -> bool {
    if matches!(a, Value::Bytes(_)) || matches!(b, Value::Bytes(_)) {
        return match (a, b) {
            (Value::Bytes(x), Value::Bytes(y)) => x == y,
            _ => false,
        };
    }
    match (a, b) {
        (Value::Obj(ka), Value::Obj(kb)) => ka.len() == kb.len() && ka.iter().all(|(k, va)| js_is(va, b.get(k.as_str()))),
        (Value::Num(x), Value::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        _ => js_is(a, b),
    }
}

/// archive.ts's sameChunk (op 1 of grasshopper.wasm, on the two trees as the TypeScript sends them): names, indexes, type
/// codes, values and order, the items first and then the chunks, each tree to the end before the next is looked at.
pub fn same_chunk(a: &Value, b: &Value) -> bool {
    if !js_is(a.get("name"), b.get("name")) || !js_is(a.get("index"), b.get("index")) {
        return false;
    }
    let (ai, bi) = (a.get("items").as_arr().unwrap_or(&[]), b.get("items").as_arr().unwrap_or(&[]));
    let (ac, bc) = (a.get("chunks").as_arr().unwrap_or(&[]), b.get("chunks").as_arr().unwrap_or(&[]));
    if ai.len() != bi.len() || ac.len() != bc.len() {
        return false;
    }
    for (x, y) in ai.iter().zip(bi) {
        if !js_is(x.get("name"), y.get("name")) || !js_is(x.get("index"), y.get("index")) || !js_is(x.get("code"), y.get("code")) || !same_value(x.get("value"), y.get("value")) {
            return false;
        }
    }
    ac.iter().zip(bc).all(|(x, y)| same_chunk(x, y))
}
