//! Small TypeScript functions in Rust (ops 1415 to 1417, 1430):
//!
//!   1415 isRodeoName(name) -> boolean          (rodeoFile.ts): the name ends in ".rodeo", in any capitals
//!   1416 growBoxFaces(box, part) -> box|null   (edit.ts): `box` grown to take in a part's faces' points
//!   1417 withFont(d, name) -> Uint8Array       (fonts.ts): the font list with `name` added at the end
//!   1430 growBoxParts(box, xyz, starts, xyzAt, startsAt) -> box|null  (edit.ts): 1416 for every part of a node in
//!        turn, one call for the lot; part k is xyz[xyzAt[k]..xyzAt[k+1]] with starts[startsAt[k]..startsAt[k+1]]
//!        (its own starts, relative to its own points), so each part is grown exactly as 1416 grows it
//!
//! Each follows its TypeScript step for step. Where a value would reach JavaScript's string or number formatting in a way
//! the module doesn't give to the bit (a name that is not ASCII, a point index past the array's end, a font list shorter
//! than its entries), the function hands over to the TypeScript.

use rodeo_format::{js, Value};

type R<T> = Result<T, String>;

fn hand_over(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

/// isRodeoName in rodeoFile.ts: `\.rodeo$` with the i flag. ASCII only: JavaScript's case folding of other letters is
/// left to the TypeScript.
fn is_rodeo_name(name: &str) -> R<bool> {
    if !name.is_ascii() {
        return Err(hand_over("a name that is not ASCII"));
    }
    Ok(name.to_ascii_lowercase().ends_with(".rodeo"))
}

/// The numbers of an optional box or array (a plain number[] or a Float64Array); None for an absent one.
fn numbers_or_none(v: &Value) -> R<Option<Vec<f64>>> {
    match v {
        Value::Nums(n) => Ok(Some(n.clone())),
        Value::F64s(n) => Ok(Some(n.clone())),
        Value::Null | Value::Undefined => Ok(None),
        _ => Err(hand_over("a box or array that is not numbers")),
    }
}

/// growBoxFaces in edit.ts: the box (six numbers, min then max, or null) grown to take in every point of `starts`' faces.
fn grow_box_faces(box_: Option<Vec<f64>>, xyz: &[f64], starts: &[u32]) -> R<Option<Vec<f64>>> {
    let mut b = box_;
    for fi in 0..starts.len().saturating_sub(1) {
        let end = starts[fi + 1] as usize;
        let mut i = starts[fi] as usize;
        while i + 2 < end {
            if i + 2 >= xyz.len() {
                return Err(hand_over("a face index past the end of its points"));
            }
            let bb = b.get_or_insert_with(|| vec![f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY]);
            if bb.len() < 6 {
                return Err(hand_over("a box that is not six numbers"));
            }
            for k in 0..3 {
                bb[k] = js::min(bb[k], xyz[i + k]);
                bb[k + 3] = js::max(bb[k + 3], xyz[i + k]);
            }
            i += 3;
        }
    }
    Ok(b)
}

// the font list (fonts.ts): a count, then entries of ENTRY bytes each from FIRST
const COUNT: usize = 0x50;
const FIRST: usize = 0x52;
const ENTRY: usize = 518;
const ID: usize = 2;
const NAME: usize = 4;
const NAME_BYTES: usize = 510;
const FLAG: usize = 516;

fn u16_at(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

fn set_u16(d: &mut [u8], at: usize, v: u16) {
    d[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

/// withFont in fonts.ts: the font list with `name` added at the end, under an id no entry has yet.
fn with_font(d: &[u8], name: &str) -> R<Vec<u8>> {
    if !name.is_ascii() {
        return Err(hand_over("a font name that is not ASCII"));
    }
    if name.is_empty() || 2 * name.len() >= NAME_BYTES {
        return Err("font names are 1 to 254 characters".to_string());
    }
    if d.len() < FIRST {
        return Err(hand_over("a font list shorter than its header"));
    }
    let n = u16_at(d, COUNT) as usize;
    if d.len() < FIRST + ENTRY * n {
        return Err(hand_over("a font list shorter than its count"));
    }
    let mut id: u32 = 0;
    for i in 0..n {
        id = id.max(u16_at(d, FIRST + ENTRY * i + ID) as u32);
    }
    let len = FIRST + ENTRY * (n + 1);
    let mut out = vec![0u8; len];
    out[..FIRST + ENTRY * n].copy_from_slice(&d[..FIRST + ENTRY * n]);
    out[0..8].copy_from_slice(&(len as u64).to_le_bytes());
    // setU16 takes the value modulo 2^16, as the TypeScript's DataView does
    set_u16(&mut out, COUNT, (n + 1) as u16);
    let at = FIRST + ENTRY * n;
    set_u16(&mut out, at + ID, (id + 1) as u16);
    for (k, b) in name.bytes().enumerate() {
        set_u16(&mut out, at + NAME + 2 * k, b as u16);
    }
    out[at + FLAG] = 1;
    Ok(out)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1415 => {
            let name = match input.at(0) {
                Value::Str(s) => s.as_str(),
                _ => return Err(hand_over("a name that is not a string")),
            };
            Ok(Value::Bool(is_rodeo_name(name)?))
        }
        1416 => {
            let box_ = numbers_or_none(input.at(0))?;
            let part = input.at(1);
            let xyz = match part.get("xyz") {
                Value::F64s(v) => v.clone(),
                _ => return Err(hand_over("a part whose xyz is not a Float64Array")),
            };
            let starts = match part.get("starts") {
                Value::U32s(v) => v.clone(),
                _ => return Err(hand_over("a part whose starts is not a Uint32Array")),
            };
            Ok(match grow_box_faces(box_, &xyz, &starts)? {
                Some(b) => Value::Nums(b),
                None => Value::Null,
            })
        }
        1417 => {
            let name = match input.at(1) {
                Value::Str(s) => s.as_str(),
                _ => return Err(hand_over("a name that is not a string")),
            };
            let d = match input.at(0) {
                Value::Bytes(b) => b,
                _ => return Err(hand_over("a font list that is not bytes")),
            };
            Ok(Value::Bytes(with_font(d, name)?))
        }
        1430 => {
            let mut box_ = numbers_or_none(input.at(0))?;
            let xyz = match input.at(1) {
                Value::F64s(v) => v,
                _ => return Err(hand_over("the points of the parts are not a Float64Array")),
            };
            let starts = match input.at(2) {
                Value::U32s(v) => v,
                _ => return Err(hand_over("the face starts of the parts are not a Uint32Array")),
            };
            let xyz_at = match input.at(3) {
                Value::U32s(v) => v,
                _ => return Err(hand_over("the points' part offsets are not a Uint32Array")),
            };
            let starts_at = match input.at(4) {
                Value::U32s(v) => v,
                _ => return Err(hand_over("the starts' part offsets are not a Uint32Array")),
            };
            if xyz_at.is_empty() || xyz_at.len() != starts_at.len() {
                return Err(hand_over("the part offsets do not match"));
            }
            for k in 0..xyz_at.len() - 1 {
                let (x0, x1) = (xyz_at[k] as usize, xyz_at[k + 1] as usize);
                let (s0, s1) = (starts_at[k] as usize, starts_at[k + 1] as usize);
                if x0 > x1 || x1 > xyz.len() || s0 > s1 || s1 > starts.len() {
                    return Err(hand_over("a part's offsets run past the arrays"));
                }
                box_ = grow_box_faces(box_, &xyz[x0..x1], &starts[s0..s1])?;
            }
            Ok(match box_ {
                Some(b) => Value::Nums(b),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
