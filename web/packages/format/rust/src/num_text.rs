//! A number as JavaScript's String(number) writes it (js::push_num): the shortest digits that read back as the
//! number, the nearest of those where there are several, laid out with JavaScript's rules (fixed from 1e-6 up to 1e21,
//! an exponent outside, "-0" as "0"). Byte for byte String(n): format/src/floatPrint.check.ts holds it to V8's on every
//! edge, ten million doubles from random bits and ten million CAD-like decimals.
//!
//! Three ways to the digits, cheapest first:
//! - a whole number below 2^53 is its own digits;
//! - a short decimal (at most about 15 significant digits, from 1e-6 up to 2^47) is found with one multiply, one
//!   rounding and one division: `short_decimal`;
//! - anything else goes to Ryu (ryu.rs).
//!
//! The text is made in a stack buffer of fixed size and written eight digits at a time (`eight`, no table and no
//! division but one by 10^4), then appended with one fixed-size copy (wasm::push_ascii). Measured in V8 (2026-12-14),
//! a copy of a varying length is a call into the engine of about 5 ns, more than a short number's digits take.

use crate::ryu;

/// 10^0 to 10^19, and 10^19 again in the padding (only ever read below 20).
const POW10: [u64; 32] = {
    let mut t = [0u64; 32];
    let mut p = 1u64;
    let mut i = 0;
    while i < 20 {
        t[i] = p;
        if i < 19 {
            p *= 10;
        }
        i += 1;
    }
    while i < 32 {
        t[i] = p;
        i += 1;
    }
    t
};

/// 10^0 to 10^22 as doubles, each exact (5^22 < 2^53).
const POW10F: [f64; 32] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19,
    1e20, 1e21, 1e22, 1e22, 1e22, 1e22, 1e22, 1e22, 1e22, 1e22, 1e22, 1e22,
];

/// One number's text: the sign's place at 0, the rest from 1. 48 bytes: the longest text is 25 bytes and the last
/// eight-byte store of one can start at 34.
type Buf = [u8; 48];

/// Eight bytes at `at` (each store is one fixed-size copy).
#[inline(always)]
fn store(buf: &mut Buf, at: usize, word: u64) {
    let at = at & 31; // every store starts below 32; the mask lets the compiler drop the bounds check
    let bytes = word.to_le_bytes();
    buf[at..at + 8].copy_from_slice(&bytes);
}

/// v (below 10^8) as eight ASCII digits, zero-padded, in a little-endian word: the first digit in the lowest byte. Splits
/// into two four-digit halves, then each into two two-digit lanes, then each into digits, all lanes at once.
#[inline(always)]
fn eight(v: u32) -> u64 {
    let hi = v / 10_000;
    let lo = v - hi * 10_000;
    let x = hi as u64 | ((lo as u64) << 32);
    // x / 100 in each 32-bit lane (below 10^4): (x × 10486) >> 20 is exact there
    let q = (x.wrapping_mul(10486) >> 20) & 0x0000_007f_0000_007f;
    let x = q | (x.wrapping_sub(q.wrapping_mul(100)) << 16);
    // x / 10 in each 16-bit lane (below 100): (x × 103) >> 10 is exact there
    let q = (x.wrapping_mul(103) >> 10) & 0x000f_000f_000f_000f;
    let x = q | (x.wrapping_sub(q.wrapping_mul(10)) << 8);
    x | 0x3030_3030_3030_3030
}

/// How many decimal digits v (at least 1) has.
#[inline(always)]
fn decimal_len(v: u64) -> usize {
    let t = (((64 - v.leading_zeros()) * 1233) >> 12) as usize;
    t + 1 - (v < POW10[t & 31]) as usize
}

/// v written at `at` as exactly `width` digits, zero-padded (v below 10^width, width from 1 to 17). May write zeros
/// up to eight bytes past the last digit.
#[inline(always)]
fn put(buf: &mut Buf, at: usize, v: u64, width: usize) {
    let (mut at, mut v, mut width) = (at, v, width);
    if width > 16 {
        let top = v / 10_000_000_000_000_000;
        buf[at & 31] = b'0' + top as u8;
        v -= top * 10_000_000_000_000_000;
        at += 1;
        width -= 1;
    }
    if width <= 8 {
        store(buf, at, eight(v as u32) >> (8 * (8 - width)));
    } else {
        let hi = v / 100_000_000;
        let lo = (v - hi * 100_000_000) as u32;
        store(buf, at, eight(hi as u32) >> (8 * (16 - width)));
        store(buf, at + width - 8, eight(lo));
    }
}

/// "0.000000" as a word, for "0." and up to five zeros after it
const ZERO_POINT: u64 = u64::from_le_bytes(*b"0.000000");
/// "00000000"
const ZEROS: u64 = u64::from_le_bytes(*b"00000000");

/// `whole`.`frac` with `places` digits after the point (frac below 10^places, places from 1 to 16) at 1: its length.
#[inline(always)]
fn fixed(buf: &mut Buf, whole: u64, frac: u64, places: usize) -> usize {
    if whole == 0 {
        // 0.000ddd: up to five zeros after the point (from 1e-6 up), then the digits
        let k = decimal_len(frac);
        store(buf, 1, ZERO_POINT);
        put(buf, 3 + places - k, frac, k);
        return 2 + places;
    }
    let d = decimal_len(whole);
    put(buf, 1, whole, d);
    buf[(1 + d) & 31] = b'.';
    put(buf, 2 + d, frac, places);
    d + 1 + places
}

/// n's trailing decimal zeros taken off (n from 1 to below 2^51, so at most 15 of them): n / 10^z, and z. 10^k divides
/// n when 2^k does and n >> k is a multiple of 5^k, which multiplying by 5^k's inverse mod 2^64 tells without a
/// division: the product is then (n >> k) / 5^k, and otherwise above u64::MAX / 5^k.
#[inline(always)]
fn strip_zeros(n: u64) -> (u64, usize) {
    const fn inverse_of_5_pow(k: u32) -> u64 {
        // 5 × 0xcccc_cccc_cccc_cccd = 1 mod 2^64
        let mut inv = 1u64;
        let mut i = 0;
        while i < k {
            inv = inv.wrapping_mul(0xcccc_cccc_cccc_cccd);
            i += 1;
        }
        inv
    }
    const STEPS: [(u32, u64, u64); 4] = [
        (8, inverse_of_5_pow(8), u64::MAX / 390_625),
        (4, inverse_of_5_pow(4), u64::MAX / 625),
        (2, inverse_of_5_pow(2), u64::MAX / 25),
        (1, inverse_of_5_pow(1), u64::MAX / 5),
    ];
    let (mut n, mut z) = (n, 0usize);
    for (k, inv, limit) in STEPS {
        if n & ((1u64 << k) - 1) == 0 {
            let q = (n >> k).wrapping_mul(inv);
            if q <= limit {
                n = q;
                z += k as usize;
            }
        }
    }
    (n, z)
}

/// The shortest decimal that reads back as a (not whole, from 1e-6 up to 2^47) when it has at most P places, P the
/// most for which a × 10^P stays below 2^51 (about 15 significant digits): n with n / 10^P == a. Below 2^51 the
/// rounding of a × 10^P is off by at most 1/8, and a's rounding interval spans at most a quarter unit of 10^-P, so at
/// most one whole n can read back and, if one does, rounding a × 10^P gives it. n / 10^P, both exact doubles, is
/// rounded once, as reading the text "n e-P" is, so the test is exact. Any decimal of fewer places is one of P places
/// too, so n with its zeros taken off is the shortest, and alone at its length (JavaScript's pick). The places of n
/// and its digits after the zeros come off: (m, places), the decimal m × 10^-places.
#[inline(always)]
fn short_decimal(a: f64, bits: u64) -> Option<(u64, usize)> {
    let e2 = ((bits >> 52) & 0x7ff) as i32 - 1023; // a = 1.f × 2^e2, from -20 up to 46
    let most = (((50 - e2) as u32 * 78913) >> 18) as usize; // floor((50 - e2) × log10 2): 10^P ≤ 2^(50 - e2), P from 1 to 21
    let s = POW10F[most & 31];
    let n = (a * s).round_ties_even();
    if n / s != a {
        return None;
    }
    let (m, z) = strip_zeros(n as u64);
    if z >= most {
        return None; // a whole number: never here (a is not whole), but Ryu would say so
    }
    Some((m, most - z))
}

/// d × 10^e10 (d's trailing zeros off, d at least 1 and below 10^17), laid out as JavaScript does, at 1: its length.
fn layout(buf: &mut Buf, d: u64, e10: i32) -> usize {
    let k = decimal_len(d);
    let n = k as i32 + e10; // the value is 0.ddd × 10^n
    if e10 >= 0 && n <= 21 {
        // the digits, then e10 zeros
        put(buf, 1, d, k);
        let mut z = 0;
        while z < e10 as usize {
            store(buf, 1 + k + z, ZEROS);
            z += 8;
        }
        return n as usize;
    }
    if 0 < n && n <= 21 {
        let places = (-e10) as usize; // from 1 to 16
        let p = POW10[places & 31];
        let whole = d / p;
        return fixed(buf, whole, d - whole * p, places);
    }
    if -6 < n && n <= 0 {
        let zeros = (-n) as usize;
        store(buf, 1, ZERO_POINT);
        put(buf, 3 + zeros, d, k);
        return 2 + zeros + k;
    }
    // d0.ddd e±x: the digits at 2, the first moved to 1 and the point put after it
    put(buf, 2, d, k);
    buf[1] = buf[2];
    let mut at = if k > 1 {
        buf[2] = b'.';
        2 + k
    } else {
        2
    };
    let e = n - 1;
    buf[at & 31] = b'e';
    buf[(at + 1) & 31] = if e < 0 { b'-' } else { b'+' };
    at += 2;
    let e = e.unsigned_abs() as u64;
    let w = if e >= 100 { 3 } else if e >= 10 { 2 } else { 1 };
    put(buf, at, e, w);
    at + w - 1
}

/// Writes x as String(x) does into `out`.
pub fn push_num(out: &mut String, x: f64) {
    let bits = x.to_bits();
    let a = f64::from_bits(bits & !(1 << 63));
    let mut buf: Buf = [0; 48];
    let len;
    if a < 9007199254740992.0 {
        if a == a.trunc() {
            // whole (0 and -0 too): its own digits
            let v = a as u64;
            let k = decimal_len(v | (v == 0) as u64);
            put(&mut buf, 1, v, k);
            len = k;
        } else if (1e-6..1.4e14).contains(&a) {
            len = match short_decimal(a, bits) {
                Some((m, places)) => {
                    let p = POW10[places & 31];
                    // a is not whole, and no whole number lies between a and m × 10^-places (it would read back as a,
                    // and be shorter), so their whole parts agree; below 1 that is 0
                    let whole = if a < 1.0 { 0 } else { a as u64 };
                    fixed(&mut buf, whole, m - whole * p, places)
                }
                None => {
                    let (d, e10) = ryu::shortest(a);
                    layout(&mut buf, d, e10)
                }
            };
        } else {
            let (d, e10) = ryu::shortest(a);
            len = layout(&mut buf, d, e10);
        }
    } else if a.is_nan() {
        out.push_str("NaN");
        return;
    } else if a == f64::INFINITY {
        out.push_str(if x > 0.0 { "Infinity" } else { "-Infinity" });
        return;
    } else {
        let (d, e10) = ryu::shortest(a);
        len = layout(&mut buf, d, e10);
    }
    emit(out, &mut buf, len, x < 0.0); // -0 is written "0"
}

/// The text at 1 (`len` bytes, at most 31) appended to `out`, with '-' before it when `negative`.
#[inline(always)]
fn emit(out: &mut String, buf: &mut Buf, len: usize, negative: bool) {
    buf[0] = b'-';
    let text: &[u8; 32] = if negative {
        buf[..32].try_into().unwrap_or(&[0; 32])
    } else {
        buf[1..33].try_into().unwrap_or(&[0; 32])
    };
    crate::wasm::push_ascii(out, text, len + negative as usize);
}

/// n × 10^-places (places from 0 to 6, n below 10^15) appended to `out`: the whole part, then the fraction's digits with
/// its trailing zeros (and a bare point) taken off, '-' first when `negative`. As `(n / 10^places).toFixed(places)` with
/// those zeros stripped reads, made the way push_num makes its text.
pub fn push_decimal(out: &mut String, negative: bool, n: u64, places: usize) {
    let mut buf: Buf = [0; 48];
    let places = places.min(6);
    let p = POW10[places];
    let (whole, frac) = (n / p, n % p);
    let len = if frac == 0 {
        let k = decimal_len(whole | (whole == 0) as u64);
        put(&mut buf, 1, whole, k);
        k
    } else {
        let (m, z) = strip_zeros(frac);
        fixed(&mut buf, whole, m, places - z)
    };
    emit(out, &mut buf, len, negative);
}
