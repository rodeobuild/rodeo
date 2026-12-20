//! JavaScript behaviour the worksheet modules need and js.rs does not have: Number.prototype.toExponential, and the
//! typed-array rules the TypeScript leans on (an element past the end is ignored on a write, a slice clamps, a
//! DataView write past the end throws the RangeError, and a number is stored as its ToUint32 bits).

use rodeo_format::js;
use rodeo_format::js::DATAVIEW_OUTSIDE;

/// `x.toExponential(f)` for a finite x and f from 0 up: the exact value of x rounded to f + 1 significant digits, a tie
/// going to the larger magnitude (ECMA-262's rule for Number.prototype.toExponential), with the sign of x if x < 0.
pub fn to_exponential(x: f64, f: u32) -> String {
    let neg = x < 0.0;
    let ax = x.abs();
    let (mut digits, mut exp): (Vec<u8>, i64) = if ax == 0.0 {
        (vec![b'0'], 0)
    } else {
        // 800 significant digits hold every f64 exactly (at most 767 are needed), so the rounding below sees the exact value
        let s = format!("{:.800e}", ax);
        let (mant, e) = s.split_once('e').unwrap_or((&s, "0"));
        (mant.bytes().filter(|b| *b != b'.').collect(), e.parse::<i64>().unwrap_or(0))
    };
    let keep = f as usize + 1;
    while digits.len() < keep + 1 {
        digits.push(b'0');
    }
    let up = digits[keep] >= b'5';
    digits.truncate(keep);
    if up {
        let mut i = keep;
        loop {
            if i == 0 {
                digits.insert(0, b'1');
                digits.pop();
                exp += 1;
                break;
            }
            i -= 1;
            if digits[i] == b'9' {
                digits[i] = b'0';
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let mut out = String::new();
    if neg {
        out.push('-');
    }
    out.push(digits[0] as char);
    if f > 0 {
        out.push('.');
        for &d in &digits[1..] {
            out.push(d as char);
        }
    }
    out.push('e');
    out.push(if exp < 0 { '-' } else { '+' });
    out.push_str(&exp.abs().to_string());
    out
}

/// `b[i] = v` on a typed array: ignored past its end; the byte is ToUint8 of v.
pub fn put8(b: &mut [u8], i: usize, v: f64) {
    if let Some(x) = b.get_mut(i) {
        *x = js::to_uint32(v) as u8;
    }
}

/// `b[i] = v` for an element the TypeScript writes past the end (ignored), with an explicit byte.
pub fn put_byte(b: &mut [u8], i: usize, v: u8) {
    if let Some(x) = b.get_mut(i) {
        *x = v;
    }
}

/// A DataView's setUint16 or setUint32 (`n` = 2 or 4 bytes, the low bits of ToUint32(v), little-endian): RangeError past the end.
pub fn set_num(b: &mut [u8], off: usize, n: usize, v: f64) -> Result<(), String> {
    match off.checked_add(n) {
        Some(end) if end <= b.len() => {
            let x = js::to_uint32(v);
            for k in 0..n {
                b[off + k] = (x >> (8 * k)) as u8;
            }
            Ok(())
        }
        _ => Err(DATAVIEW_OUTSIDE.into()),
    }
}

/// `b.slice(a, e)`: a copy of the bytes from a to e, both clamped to the array.
pub fn slice_clamped(b: &[u8], a: usize, e: usize) -> Vec<u8> {
    let a = a.min(b.len());
    let e = e.min(b.len());
    if e <= a {
        Vec::new()
    } else {
        b[a..e].to_vec()
    }
}

/// `b.fill(0, a, e)` with the bytes past the end left out.
pub fn fill_zero(b: &mut [u8], a: usize, e: usize) {
    let e = e.min(b.len());
    for x in b.iter_mut().take(e).skip(a) {
        *x = 0;
    }
}

/// `dst.set(src, at)` where the TypeScript would throw past the end: the error is refused to the TypeScript, which
/// throws its own RangeError. Copies otherwise.
pub fn set_bytes(dst: &mut [u8], at: usize, src: &[u8]) -> Result<(), String> {
    match at.checked_add(src.len()) {
        Some(end) if end <= dst.len() => {
            dst[at..end].copy_from_slice(src);
            Ok(())
        }
        _ => Err(rodeo_format::wasm::to_typescript("a typed array's set past its end is the TypeScript's to throw")),
    }
}

/// Math.min(a, b) as V8 gives it, NaN included: the first NaN argument is the result, its bits kept (js::min makes a new
/// NaN, a different payload, which a byte comparison of a written record sees). Otherwise js::min.
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() {
        a
    } else if b.is_nan() {
        b
    } else {
        js::min(a, b)
    }
}

/// Math.max(a, b) as V8 gives it: see min.
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() {
        a
    } else if b.is_nan() {
        b
    } else {
        js::max(a, b)
    }
}
