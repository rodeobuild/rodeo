//! attrs.ts in Rust, step for step (ops 1240 to 1246): whether a shape draws its outline, the bitmap fill patterns, the
//! colour a pattern averages to, the fill a shape is seen in, the solid fill patch, and the by-class groups of the flags.
//! The functions that read or write byte buffers (readAttrs, readClassAttrs, writeAttrs, writeClassAttrs, resolveAttrs,
//! readLineTypes and the rest) stay in TypeScript for now.
//!
//!   1240 drawsPen(a)            -> boolean
//!   1241 fillPatternBits(p)     -> number[] | null
//!   1242 mixByBits(fore, back, bits) -> string
//!   1243 shownFillColor(a)      -> any (fillFore or fillBack)
//!   1244 solidFillPatch(color)  -> {fillPattern, fillBack}
//!   1245 byClassGroups(flags)   -> string[]
//!   1246 byClassGroup(key)      -> string | undefined
//!   1247 penFlags(rows)         -> Uint8Array (one byte per object: 1 drawsPen of the shape, 2 drawsPen of its own pen,
//!                                  4 fillPatternBits known; rows are 7 numbers per object, see attrs.ts writePenRow)
//!
//! Anything the module cannot read exactly (a value that is not the kind of number or object the TypeScript expects,
//! a string the TypeScript treats as Unicode text) is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// The first colour of JavaScript's `BY_CLASS` groups, in insertion order (attrs.ts's GROUPS).
const GROUPS: [(&str, i32); 5] = [("lineWeight", 1 << 3), ("penColor", 1 << 4), ("lineStyle", 1 << 5), ("fill", (1 << 6) | (1 << 7)), ("opacity", 1 << 9)];

/// The keys each by-class group holds (attrs.ts's BY_CLASS_KEYS), in its order.
const GROUP_KEYS: [(&str, &[&str]); 5] = [
    ("lineWeight", &["lineWeight"]),
    ("penColor", &["penFore", "penBack"]),
    ("lineStyle", &["lineStyle"]),
    ("fill", &["fillPattern", "fillFore", "fillBack"]),
    ("opacity", &["fillOpacity", "penOpacity"]),
];

/// The rows of the one known bitmap pattern (attrs.ts's FILL_PATTERN_BITS).
const PATTERN_35: [i64; 8] = [0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50];

fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a field that is not a number")),
    }
}

fn str_of(v: &Value) -> R<&str> {
    match v {
        Value::Str(s) => Ok(s.as_str()),
        _ => Err(to_typescript("a value that is not a string")),
    }
}

/// drawsPen(a): true for no attributes; else the pen is not None (lineStyle 0) and the weight is above 0.
fn draws_pen(a: &Value) -> R<bool> {
    match a {
        Value::Null | Value::Undefined => Ok(true),
        Value::Obj(_) => {
            let ls = num(a.get("lineStyle"))?;
            let lw = num(a.get("lineWeight"))?;
            Ok(ls != 0.0 && lw > 0.0)
        }
        _ => Err(to_typescript("attributes that are not an object")),
    }
}

/// fillPatternBits(pattern): the rows of pattern 35, else null.
fn fill_pattern_bits(p: &Value) -> R<Value> {
    let n = num(p)?;
    if n == 35.0 {
        Ok(Value::Nums(PATTERN_35.iter().map(|&r| r as f64).collect()))
    } else {
        Ok(Value::Null)
    }
}

/// The #rrggbb test of attrs.ts's mixByBits: `#` and six hex digits, ASCII only.
fn hex6(s: &str) -> Option<u32> {
    let b = s.as_bytes();
    if b.len() != 7 || b[0] != b'#' {
        return None;
    }
    let mut v: u32 = 0;
    for &c in &b[1..] {
        let d = match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            b'A'..=b'F' => c - b'A' + 10,
            _ => return None,
        };
        v = (v << 4) | d as u32;
    }
    Some(v)
}

/// mixByBits(fore, back, bits): the colour a bitmap averages to, by the share of set bits in its eight rows.
fn mix_by_bits(fore: &str, back: &str, bits: &[f64]) -> R<String> {
    let (f, b) = match (hex6(fore), hex6(back)) {
        (Some(f), Some(b)) => (f, b),
        _ => return Ok(back.to_string()),
    };
    let mut set: u64 = 0;
    for &row in bits {
        // toString(2) of a whole number is its binary digits; anything else (a fraction, a sign, past 2^53) is not
        // reproduced here.
        if !(row >= 0.0 && row < 9007199254740992.0 && row.fract() == 0.0) {
            return Err(to_typescript("a bitmap row that is not a whole number"));
        }
        set += (row as u64).count_ones() as u64;
    }
    let share = set as f64 / 64.0;
    let channel = |shift: u32| -> u32 {
        let fv = ((f >> shift) & 255) as f64;
        let bv = ((b >> shift) & 255) as f64;
        js::round(fv * share + bv * (1.0 - share)) as u32
    };
    let v = (channel(16) << 16) | (channel(8) << 8) | channel(0);
    Ok(format!("#{:06x}", v))
}

/// shownFillColor(a): fillFore when the pattern is 2 (Solid Foreground), else fillBack.
fn shown_fill_color(a: &Value) -> R<Value> {
    match a {
        Value::Obj(_) => {
            let pattern_is_2 = matches!(a.get("fillPattern"), Value::Num(n) if *n == 2.0);
            Ok(if pattern_is_2 { a.get("fillFore").clone() } else { a.get("fillBack").clone() })
        }
        _ => Err(to_typescript("attributes that are not an object")),
    }
}

/// byClassGroups(flags): the groups whose bits are all set, in GROUPS order.
fn by_class_groups(flags: &Value) -> R<Value> {
    let f: i32 = match flags {
        Value::Num(n) => js::to_int32(*n),
        Value::Undefined | Value::Null => 0,
        _ => return Err(to_typescript("flags that are not a number")),
    };
    let out = GROUPS.iter().filter(|(_, bit)| (f & bit) == *bit).map(|(name, _)| Value::Str(name.to_string())).collect();
    Ok(Value::Arr(out))
}

/// byClassGroup(key): the group that holds the key, or undefined.
fn by_class_group(key: &Value) -> R<Value> {
    let k = match key {
        Value::Str(s) => s.as_str(),
        _ => return Ok(Value::Undefined),
    };
    for (group, keys) in GROUP_KEYS.iter() {
        if keys.contains(&k) {
            return Ok(Value::Str(group.to_string()));
        }
    }
    Ok(Value::Undefined)
}

/// penFlags: one byte per object of a layer pass, from its 7-number row (attrs.ts PEN_ROW): hasEff, lineStyle and
/// lineWeight of the attributes the shape draws with, the pattern they fill with, then hasRaw and the object's own
/// lineStyle and lineWeight. Bit 1: drawsPen of the shape (no attributes: draws); bit 2: drawsPen of the object's own
/// attributes (no attributes: draws); bit 4: fillPatternBits knows the pattern (pattern 35 only, as in attrs.ts).
fn pen_flags(rows: &[f64]) -> Vec<u8> {
    let draws = |ls: f64, lw: f64| ls != 0.0 && lw > 0.0;
    rows.chunks_exact(7)
        .map(|r| {
            let mut f = 0u8;
            if r[0] != 0.0 {
                if draws(r[1], r[2]) {
                    f |= 1;
                }
                if r[3] == 35.0 {
                    f |= 4;
                }
            } else {
                f |= 1;
            }
            if r[4] != 0.0 {
                if draws(r[5], r[6]) {
                    f |= 2;
                }
            } else {
                f |= 2;
            }
            f
        })
        .collect()
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1240 => Ok(Value::Bool(draws_pen(input.at(0))?)),
        1241 => fill_pattern_bits(input.at(0)),
        1242 => {
            let fore = str_of(input.at(0))?;
            let back = str_of(input.at(1))?;
            let bits: Vec<f64> = match input.at(2) {
                Value::Nums(v) => v.clone(),
                Value::Arr(items) => items.iter().map(num).collect::<R<Vec<f64>>>()?,
                _ => return Err(to_typescript("bits that are not a list of numbers")),
            };
            Ok(Value::Str(mix_by_bits(fore, back, &bits)?))
        }
        1243 => shown_fill_color(input.at(0)),
        1244 => Ok(Obj::new().set("fillPattern", 1.0).set("fillBack", input.at(0).clone()).into()),
        1245 => by_class_groups(input.at(0)),
        1246 => by_class_group(input.at(0)),
        1247 => match input.at(0) {
            Value::F64s(rows) => Ok(Value::Bytes(pen_flags(rows))),
            Value::Nums(rows) => Ok(Value::Bytes(pen_flags(rows))),
            _ => Err(to_typescript("rows that are not a number array")),
        },
        _ => Err(format!("no operation {op}")),
    }
}
