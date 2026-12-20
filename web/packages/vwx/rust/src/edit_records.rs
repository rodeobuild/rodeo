//! edit.ts's record helpers on bytes, step for step: headersOverlap, setOwner, setNext, translation, blankLocus, hasGuid,
//! sameBox, textUnit, holdsText, contentHash and sameContent. The records come in as bytes; where the TypeScript walks a
//! record's tree (contentHash, sameContent), the walk comes in as a list of [type, bytes] in the walk's order.
//! Probe operations 851 to 861 (src/vwxEditWasm.check.ts compares each with edit.ts to the bit).

use crate::dview::set_u64;
use crate::types::{field, num, Affine, BBox};
use rodeo_format::js;
use rodeo_format::Value;

/// records.ts's NEXT_MARK
pub(crate) const NEXT_MARK: u64 = 0x0579_2ca4;
/// encode.ts's LOCUS and LOCUS_LENGTH
const LOCUS: u8 = 17;
const LOCUS_LENGTH: usize = 0x78;

/// Header bytes that say what an object is and how it draws (edit.ts's CONTENT_HEAD).
const CONTENT_HEAD: [usize; 7] = [0x1f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25];

/// A byte of a record, or None where the record is shorter (a JavaScript undefined).
fn byte_at(d: &[u8], i: usize) -> Option<u8> {
    d.get(i).copied()
}

fn bytes(v: &Value) -> Result<&[u8], String> {
    v.as_bytes().ok_or_else(|| "argument is not bytes".to_string())
}

/// headersOverlap({at, bytes}, {at, after}): the two spans of the file share a byte.
pub fn headers_overlap(a_at: f64, a_len: f64, b_at: f64, b_len: f64) -> bool {
    a_at < b_at + b_len && b_at < a_at + a_len
}

/// setOwner(d, v): the record with its owner (u64 at 0x26) set; past the record's end, the DataView's error.
pub fn set_owner(d: &[u8], v: u64) -> Result<Vec<u8>, String> {
    let mut out = d.to_vec();
    set_u64(&mut out, 0x26, v)?;
    Ok(out)
}

/// setNext(d, v): the record with its next marker set (u64 at 0x08) or cleared.
pub fn set_next(d: &[u8], v: bool) -> Result<Vec<u8>, String> {
    let mut out = d.to_vec();
    set_u64(&mut out, 0x08, if v { NEXT_MARK } else { 0 })?;
    Ok(out)
}

/// translation(dx, dy): the affine that only moves.
pub fn translation(dx: f64, dy: f64) -> Affine {
    Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: dx, f: dy }
}

/// blankLocus(): the bytes of a locus record for a file that has none to copy (edit.ts).
pub fn blank_locus() -> Vec<u8> {
    let mut d = vec![0u8; LOCUS_LENGTH];
    d[0..8].copy_from_slice(&(LOCUS_LENGTH as u64).to_le_bytes());
    d[0x19] = LOCUS;
    d[0x1f] = 0x40;
    d[0x38] = 1;
    d[0x50..0x50 + 16].copy_from_slice(&[2, 0, 0, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 0x64, 0x64]);
    d
}

/// hasGuid(d): a non-zero byte in the GUID's 16 bytes (0x38 to 0x47). A byte the record does not have is not
/// a non-zero byte: the TypeScript read `undefined !== 0` as true, so a record shorter than its GUID had one by accident.
pub fn has_guid(d: &[u8]) -> bool {
    (0x38..0x48).any(|i| byte_at(d, i).is_some_and(|b| b != 0))
}

/// sameBox(a, b): two boxes the same to within a millionth of their size (false where either is missing).
pub fn same_box(a: Option<BBox>, b: Option<BBox>) -> bool {
    let (Some(a), Some(b)) = (a, b) else { return false };
    let tol = 1e-6 * js::max_of(&[1.0, a.x1 - a.x0, a.y1 - a.y0, b.x1 - b.x0, b.y1 - b.y0]);
    (a.x0 - b.x0).abs() <= tol && (a.y0 - b.y0).abs() <= tol && (a.x1 - b.x1).abs() <= tol && (a.y1 - b.y1).abs() <= tol
}

/// textUnit(d, at): a UTF-16 unit that may run on from a name's end: printable ASCII or Latin letters.
pub fn text_unit(d: &[u8], at: f64) -> bool {
    // JavaScript's `at < 0 || at + 1 >= d.length`; a fraction or NaN indexes no byte, so the unit reads as 0
    if at < 0.0 || at + 1.0 >= d.len() as f64 || !(at.fract() == 0.0) {
        return false;
    }
    let i = at as usize;
    let c = (d[i] as u32) | ((d[i + 1] as u32) << 8);
    (0x20..0x7f).contains(&c) || (0xc0..0x250).contains(&c)
}

/// holdsText(d, text): `text` (UTF-16 bytes) lies in d as a whole string, not inside a longer one.
pub fn holds_text(d: &[u8], text: &[u8]) -> bool {
    if text.is_empty() {
        return false;
    }
    let mut at = 0usize;
    while at + text.len() <= d.len() {
        match d[at..].iter().position(|&b| b == text[0]) {
            None => break,
            Some(p) => {
                let start = at + p;
                if start + text.len() > d.len() {
                    break;
                }
                let mut k = 1;
                while k < text.len() && d[start + k] == text[k] {
                    k += 1;
                }
                if k == text.len() && !text_unit(d, start as f64 - 2.0) && !text_unit(d, (start + text.len()) as f64) {
                    return true;
                }
                at = start + 1;
            }
        }
    }
    false
}

/// The 32-bit FNV-1a mix edit.ts's contentHash uses (Math.imul over `h ^ v`).
fn mix(h: &mut i32, v: i32) {
    *h = (*h ^ v).wrapping_mul(0x0100_0193);
}

/// contentHash over a walk (each record's [type, bytes], in walk order).
pub fn content_hash(walk: &[(u32, &[u8])]) -> u32 {
    let mut h: i32 = 0x811c_9dc5u32 as i32;
    for &(ty, d) in walk {
        mix(&mut h, ty as i32);
        mix(&mut h, d.len() as i32);
        for o in CONTENT_HEAD {
            mix(&mut h, byte_at(d, o).map_or(0, |b| b as i32));
        }
        for &b in d.iter().skip(0x50) {
            mix(&mut h, b as i32);
        }
    }
    h as u32
}

/// sameContent over two walks: the same types, lengths, content-head bytes and bytes from 0x50 on.
pub fn same_content(a: &[(u32, &[u8])], b: &[(u32, &[u8])]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).all(|(&(ta, d), &(tb, e))| {
        if ta != tb || d.len() != e.len() {
            return false;
        }
        if CONTENT_HEAD.iter().any(|&o| byte_at(d, o) != byte_at(e, o)) {
            return false;
        }
        d.iter().zip(e).skip(0x50).all(|(x, y)| x == y)
    })
}

/// Reads a walk given as Value::Arr of [type, bytes] pairs.
fn walk_of(v: &Value) -> Result<Vec<(u32, &[u8])>, String> {
    let items = v.as_arr().ok_or_else(|| "the walk is not an array".to_string())?;
    items
        .iter()
        .map(|p| Ok((num(p.at(0)) as u32, bytes(p.at(1))?)))
        .collect()
}

fn bbox_opt(v: &Value) -> Option<BBox> {
    match v {
        Value::Undefined | Value::Null => None,
        v => Some(BBox { x0: num(field(v, "x0")), y0: num(field(v, "y0")), x1: num(field(v, "x1")), y1: num(field(v, "y1")) }),
    }
}

/// The probe operations 851 to 861, one input array whose items are the helper's arguments in order.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let out = match op {
        851 => Value::Bool(headers_overlap(num(arg(0)), num(arg(1)), num(arg(2)), num(arg(3)))),
        852 => {
            let owner = match arg(1) {
                Value::Str(s) => s.parse::<u64>().map_err(|_| "owner is not a u64".to_string())?,
                _ => return Err("owner is not a string".into()),
            };
            Value::Bytes(set_owner(bytes(arg(0))?, owner)?)
        }
        853 => Value::Bytes(set_next(bytes(arg(0))?, matches!(arg(1), Value::Bool(true)))?),
        854 => translation(num(arg(0)), num(arg(1))).to_value(),
        855 => Value::Bytes(blank_locus()),
        856 => Value::Bool(has_guid(bytes(arg(0))?)),
        857 => Value::Bool(same_box(bbox_opt(arg(0)), bbox_opt(arg(1)))),
        858 => Value::Bool(text_unit(bytes(arg(0))?, num(arg(1)))),
        859 => Value::Bool(holds_text(bytes(arg(0))?, bytes(arg(1))?)),
        860 => Value::Num(content_hash(&walk_of(arg(0))?) as f64),
        861 => Value::Bool(same_content(&walk_of(arg(0))?, &walk_of(arg(1))?)),
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}
