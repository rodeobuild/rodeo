//! writeValues for a batch of records (op 1120), called from params.ts's WriteBatch (edit.ts's attachRecords): one call for
//! every record an import writes, where op 1119 was one call per record.
//!
//! Input (a list of typed arrays, each a run of little-endian numbers):
//!   0 recs    Bytes: every record's bytes, one after another
//!   1 jobs    F64s: per record sent, three numbers: its length, the format it is written with (an index into the formats),
//!             and how many fields it sets
//!   2 vals    F64s: per value set, in order, three numbers: the field it sets (an index into the record's format's fields),
//!             its kind (KIND_*), and its number (a boolean as 0 or 1)
//!   3 text    Bytes: the text values as UTF-8, in order, each one followed by a NUL byte except the last (the TypeScript
//!             sends no NUL in a text, and every text is well-formed: a lone surrogate is refused there)
//!   4 fdesc   I32s: each format's fields as (class, value offset) pairs, the formats one after another
//!   5 fstart  I32s: where each format's pairs start, in pairs (one more entry than there are formats)
//! Output (a list): [the written records' bytes in one run (Bytes), each record's length (I32s, -1 where it is refused)].
//! A refused record is written by the TypeScript (writeValues), which throws its own error. A malformed batch as a whole is
//! to_typescript, and the TypeScript writes every record.
//!
//! Each record is written straight into the one output buffer: its bytes are copied there and its fields set in place, and
//! a text field that is set is laid in the pool from the text run, with no per-record allocation. The bytes are those of
//! params_flat.rs's write_values_at (the same checks in the same order, the pool rebuilt the same way).

use crate::dview::{set_f64, set_i32, set_u16, set_u32, set_u64, u16, u32};
use crate::params::{RECORD_COUNT, RECORD_FLAGS};
use crate::params_flat::{class_of, Class};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// A value's kind in the batch: text, a number, a boolean, undefined or null, or any other value.
const KIND_TEXT: u8 = 0;
const KIND_NUM: u8 = 1;
const KIND_BOOL: u8 = 2;
const KIND_FALSE: u8 = 3;
const KIND_TRUE: u8 = 4;

/// The bytes a field of class `c` takes among a record's values (params_flat.rs's class_size).
fn class_size(c: Class) -> usize {
    match c {
        Class::Text => 8,
        Class::Real => 10,
        Class::Boolean | Class::Color => 2,
        Class::Unset | Class::Whole => 4,
    }
}

/// The formats of a batch: each field's class and offset, the formats one after another, with where each starts.
struct Formats {
    cls: Vec<Class>,
    off: Vec<usize>,
    /// format f's fields are cls/off[start[f]..start[f + 1]]
    start: Vec<usize>,
    /// the fixed part's size (writeValues' layout.fixed) and whether every field has a kind, per format
    fixed: Vec<usize>,
    all_kinds: Vec<bool>,
    /// the most fields any format has (the size of the per-record scratch)
    most: usize,
}

fn formats_of(fdesc: &[i32], fstart: &[i32]) -> Result<Formats, String> {
    let refuse = || to_typescript("the batch's formats are not (class, offset) pairs");
    if fdesc.len() % 2 != 0 || fstart.is_empty() || fstart[0] != 0 {
        return Err(refuse());
    }
    let pairs = fdesc.len() / 2;
    if fstart[fstart.len() - 1] as usize != pairs {
        return Err(refuse());
    }
    let mut cls = Vec::with_capacity(pairs);
    let mut off = Vec::with_capacity(pairs);
    for p in 0..pairs {
        if fdesc[2 * p + 1] < 0 {
            return Err(refuse());
        }
        cls.push(class_of(fdesc[2 * p] as f64)?);
        off.push(fdesc[2 * p + 1] as usize);
    }
    let start: Vec<usize> = fstart.iter().map(|&s| s as usize).collect();
    let mut fixed = Vec::with_capacity(start.len() - 1);
    let mut all_kinds = Vec::with_capacity(start.len() - 1);
    let mut most = 0;
    for w in start.windows(2) {
        if w[1] < w[0] {
            return Err(refuse());
        }
        let (c, o) = (&cls[w[0]..w[1]], &off[w[0]..w[1]]);
        fixed.push(c.iter().zip(o).map(|(&c, &o)| o + class_size(c)).max().unwrap_or(0));
        all_kinds.push(c.iter().all(|&c| c != Class::Unset));
        most = most.max(c.len());
    }
    Ok(Formats { cls, off, start, fixed, all_kinds, most })
}

fn i32s(v: &Value) -> Option<&[i32]> {
    match v {
        Value::I32s(x) => Some(x),
        _ => None,
    }
}

fn f64s(v: &Value) -> Option<&[f64]> {
    match v {
        Value::F64s(x) => Some(x),
        _ => None,
    }
}

/// One record's values: the field each sets, its kind and number, and where its text lies in the text run (start, bytes).
struct Sets<'a> {
    idx: &'a [i32],
    kind: &'a [u8],
    num: &'a [f64],
    tseg: &'a [(usize, usize)],
    text: &'a [u8],
}

/// Whether a text field's UTF-16LE bytes come back from writeValues' decode and encode unchanged. writeValues reads the
/// text it keeps with TextDecoder, which drops a leading byte order mark and turns each unpaired surrogate into U+FFFD, so
/// a text with either is the TypeScript's to write (the record is refused here).
fn plain_utf16(b: &[u8]) -> bool {
    if b.len() >= 2 && b[0] == 0xff && b[1] == 0xfe {
        return false;
    }
    let unit = |k: usize| u16::from_le_bytes([b[2 * k], b[2 * k + 1]]);
    let n = b.len() / 2;
    let mut k = 0;
    while k < n {
        let u = unit(k);
        if (0xd800..=0xdbff).contains(&u) {
            if k + 1 < n && (0xdc00..=0xdfff).contains(&unit(k + 1)) {
                k += 2;
                continue;
            }
            return false;
        }
        if (0xdc00..=0xdfff).contains(&u) {
            return false;
        }
        k += 1;
    }
    true
}

/// Whether `len` bytes from `at` lie inside `total` bytes (without overflow).
fn within(at: usize, len: usize, total: usize) -> bool {
    at.checked_add(len).is_some_and(|end| end <= total)
}

/// Writes one record: `d` with the values set, its text fields in a pool after the fixed part. Returns false where
/// writeValues would throw or the record doesn't fit its format; then `out` has the record's bytes to undo.
fn write_record(out: &mut Vec<u8>, d: &[u8], f: &Formats, format: usize, sets: &Sets, stamp: &mut [u32], pool: &mut [(usize, usize)], job: u32) -> bool {
    let cls = &f.cls[f.start[format]..f.start[format + 1]];
    let off = &f.off[f.start[format]..f.start[format + 1]];
    if d.len() < RECORD_FLAGS {
        return false;
    }
    let n = match u16(d, RECORD_COUNT) {
        Ok(n) => n as usize,
        Err(_) => return false,
    };
    if n != 0 && n != cls.len() {
        return false;
    }
    let at = RECORD_FLAGS + n;
    // fitsFormat: every field with a kind lies inside the record, and a text field's pool entry too
    for (&c, &o0) in cls.iter().zip(off) {
        if c == Class::Unset {
            continue;
        }
        let o = at + o0;
        if !within(o, class_size(c), d.len()) {
            return false;
        }
        if c == Class::Text {
            let (len, from) = match (u32(d, o), u32(d, o + 4)) {
                (Ok(len), Ok(from)) => (len as usize, at + from as usize),
                _ => return false,
            };
            if len % 2 != 0 || !within(from, len, d.len()) {
                return false;
            }
        }
    }
    let all_kinds = f.all_kinds[format];
    let start = out.len();
    out.extend_from_slice(d);
    let mut any_text = false;
    for p in 0..sets.idx.len() {
        let i = sets.idx[p];
        if i < 0 || i as usize >= cls.len() {
            return false;
        }
        let i = i as usize;
        let o = at + off[i];
        let (kind, x) = (sets.kind[p], sets.num[p]);
        let rec = &mut out[start..];
        match cls[i] {
            Class::Unset => return false,
            Class::Text => {
                if kind != KIND_TEXT || !all_kinds {
                    return false;
                }
                stamp[i] = job;
                pool[i] = sets.tseg[p];
                any_text = true;
            }
            Class::Real => {
                if kind != KIND_NUM || !x.is_finite() || set_f64(rec, o, x).is_err() {
                    return false;
                }
            }
            Class::Boolean => {
                let on = match kind {
                    KIND_TEXT => sets.tseg[p].1 > 0,
                    KIND_NUM => x != 0.0 && !x.is_nan(),
                    KIND_BOOL => x != 0.0,
                    KIND_FALSE => false,
                    _ => true,
                };
                if set_u16(rec, o, if on { 1 } else { 0 }).is_err() {
                    return false;
                }
            }
            Class::Color | Class::Whole => {
                if kind != KIND_NUM || !x.is_finite() || x.trunc() != x {
                    return false;
                }
                let done = if cls[i] == Class::Color { set_u16(rec, o, js::to_uint32(x) as u16) } else { set_i32(rec, o, js::to_int32(x)) };
                if done.is_err() {
                    return false;
                }
            }
        }
    }
    if !any_text {
        return true;
    }
    // the fixed part (the record cut or zero-filled to it), then the pool of every text field in field order
    let fixed = f.fixed[format];
    out.resize(start + at + fixed, 0);
    let mut next = fixed;
    for (k, (&c, &o0)) in cls.iter().zip(off).enumerate() {
        if c != Class::Text {
            continue;
        }
        let o = at + o0;
        let len = if stamp[k] == job {
            let (ts, tl) = pool[k];
            // the text's UTF-8 as UTF-16LE units (a well-formed text: the TypeScript refuses a lone surrogate)
            let s = match std::str::from_utf8(&sets.text[ts..ts + tl]) {
                Ok(s) => s,
                Err(_) => return false,
            };
            let mut units = 0usize;
            for unit in s.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
                units += 1;
            }
            2 * units
        } else {
            let (len, from) = match (u32(d, o), u32(d, o + 4)) {
                (Ok(len), Ok(from)) => (len as usize, at + from as usize),
                _ => return false,
            };
            if !within(from, len, d.len()) || !plain_utf16(&d[from..from + len]) {
                return false;
            }
            out.extend_from_slice(&d[from..from + len]);
            len
        };
        let rec = &mut out[start..];
        if set_u32(rec, o, len as u32).is_err() || set_u32(rec, o + 4, next as u32).is_err() {
            return false;
        }
        next += len;
    }
    let total = out.len() - start;
    set_u64(&mut out[start..], 0, total as u64).is_ok()
}

/// A whole number from a number the batch sends (a count, an index, a length), or None where it isn't one.
fn whole(x: f64) -> Option<i64> {
    if x.is_finite() && x.trunc() == x && x.abs() <= 2147483647.0 {
        Some(x as i64)
    } else {
        None
    }
}

pub fn call_batch(input: &Value) -> Result<Value, String> {
    let refuse = || to_typescript("the batch goes to the TypeScript");
    let recs = input.at(0).as_bytes().ok_or_else(refuse)?;
    let jobs = f64s(input.at(1)).ok_or_else(refuse)?;
    let vals = f64s(input.at(2)).ok_or_else(refuse)?;
    let text = input.at(3).as_bytes().ok_or_else(refuse)?;
    let f = formats_of(i32s(input.at(4)).ok_or_else(refuse)?, i32s(input.at(5)).ok_or_else(refuse)?)?;
    if jobs.len() % 3 != 0 || vals.len() % 3 != 0 {
        return Err(refuse());
    }
    // per job: its length, format and field count; per value set: its field, kind and number
    let n = jobs.len() / 3;
    let sets_n = vals.len() / 3;
    let mut lens = Vec::with_capacity(n);
    let mut which = Vec::with_capacity(n);
    let mut counts = Vec::with_capacity(n);
    for j in 0..n {
        match (whole(jobs[3 * j]), whole(jobs[3 * j + 1]), whole(jobs[3 * j + 2])) {
            (Some(l), Some(w), Some(c)) if l >= 0 && w >= 0 && c >= 0 => {
                lens.push(l as usize);
                which.push(w as usize);
                counts.push(c as usize);
            }
            _ => return Err(refuse()),
        }
    }
    let mut idx = Vec::with_capacity(sets_n);
    let mut kind: Vec<u8> = Vec::with_capacity(sets_n);
    let mut num = Vec::with_capacity(sets_n);
    for x in 0..sets_n {
        match (whole(vals[3 * x]), whole(vals[3 * x + 1])) {
            (Some(i), Some(k)) if (0..=KIND_TRUE as i64).contains(&k) => {
                idx.push(i as i32);
                kind.push(k as u8);
                num.push(vals[3 * x + 2]);
            }
            _ => return Err(refuse()),
        }
    }
    // the pieces must add up: the records fill the bytes, the counts the sets
    let (mut rec_total, mut set_total) = (0usize, 0usize);
    for j in 0..n {
        if which[j] + 1 >= f.start.len() {
            return Err(refuse());
        }
        rec_total += lens[j];
        set_total += counts[j];
    }
    if rec_total != recs.len() || set_total != sets_n {
        return Err(refuse());
    }
    // the texts: the text values in order, separated by NUL bytes (the TypeScript never sends a NUL in a text), so each
    // text's bytes are the run up to the next NUL, and the last one runs to the end
    let texts_n = kind.iter().filter(|&&k| k == KIND_TEXT).count();
    let mut tseg = Vec::with_capacity(sets_n);
    let mut seen = 0usize;
    let mut at_text = 0usize;
    for x in 0..sets_n {
        if kind[x] != KIND_TEXT {
            tseg.push((0, 0));
            continue;
        }
        seen += 1;
        if at_text > text.len() {
            return Err(refuse());
        }
        let end = if seen < texts_n {
            match text[at_text..].iter().position(|&b| b == 0) {
                Some(p) => at_text + p,
                None => return Err(refuse()),
            }
        } else {
            text.len()
        };
        tseg.push((at_text, end - at_text));
        at_text = end + 1;
    }
    let text_ok = if texts_n == 0 { text.is_empty() } else { at_text == text.len() + 1 };
    if !text_ok {
        return Err(refuse());
    }
    let mut stamp = vec![0u32; f.most];
    let mut pool = vec![(0usize, 0usize); f.most];
    let mut out: Vec<u8> = Vec::with_capacity(recs.len() + recs.len() / 4);
    let mut out_lens: Vec<i32> = Vec::with_capacity(n);
    let (mut at, mut q) = (0usize, 0usize);
    for j in 0..n {
        let len = lens[j];
        let d = &recs[at..at + len];
        at += len;
        let k = counts[j];
        let sets = Sets {
            idx: &idx[q..q + k],
            kind: &kind[q..q + k],
            num: &num[q..q + k],
            tseg: &tseg[q..q + k],
            text,
        };
        q += k;
        let start = out.len();
        if write_record(&mut out, d, &f, which[j], &sets, &mut stamp, &mut pool, j as u32 + 1) {
            out_lens.push((out.len() - start) as i32);
        } else {
            out.truncate(start);
            out_lens.push(-1);
        }
    }
    Ok(Value::Arr(vec![Value::Bytes(out), Value::I32s(out_lens)]))
}
