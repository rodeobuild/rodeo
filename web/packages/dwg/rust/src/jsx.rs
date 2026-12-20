//! JavaScript's String(x) for a number, without the strings js::num_to_string makes on the way: its digits are the same
//! (the shortest digits that read back, the even one where two are equally near, as the engine picks), and the output is
//! built in one String. The reader makes a DXF group of every number of an entity, so this is its hot path.

use std::fmt::Write;

use rodeo_format::js;

/// A stack buffer for the digits of Rust's exponent form, which is at most about 24 bytes for a finite double.
struct Buf {
    b: [u8; 40],
    n: usize,
}

impl Write for Buf {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        let bytes = s.as_bytes();
        if self.n + bytes.len() > self.b.len() {
            return Err(std::fmt::Error);
        }
        self.b[self.n..self.n + bytes.len()].copy_from_slice(bytes);
        self.n += bytes.len();
        Ok(())
    }
}

/// x (finite, not 0) as m × 2^e exactly, m odd (js.rs's odd_parts).
fn odd_parts(x: f64) -> (u64, i64) {
    let bits = x.to_bits();
    let exp_bits = ((bits >> 52) & 0x7ff) as i64;
    let frac = bits & ((1u64 << 52) - 1);
    let (mut m, mut e) = if exp_bits == 0 { (frac, -1074i64) } else { (frac | (1u64 << 52), exp_bits - 1075) };
    while m != 0 && m & 1 == 0 {
        m >>= 1;
        e += 1;
    }
    (m, e)
}

/// Whether x (finite, above 0) is exactly s × 10^q (js.rs's equals_decimal).
fn equals_decimal(x: f64, s: u64, q: i32) -> bool {
    if s == 0 || q.abs() > 27 {
        return false;
    }
    let (m, e) = odd_parts(x);
    let (a, i, b, j) = if q >= 0 {
        (s as u128 * 5u128.pow(q as u32), q as i64, m as u128, e)
    } else {
        (s as u128, 0, m as u128 * 5u128.pow((-q) as u32), e - q as i64)
    };
    let odd = |mut v: u128, mut k: i64| {
        while v & 1 == 0 {
            v >>= 1;
            k += 1;
        }
        (v, k)
    };
    odd(a, i) == odd(b, j)
}

/// String(x) as JavaScript gives it, bit for bit the same as js::num_to_string.
pub fn num_string(x: f64) -> String {
    // an integer below 1e15 is its own digits (and -0 is "0")
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 1e15 {
        let mut n = x.abs() as u64;
        let mut tmp = [0u8; 20];
        let mut at = tmp.len();
        loop {
            at -= 1;
            tmp[at] = b'0' + (n % 10) as u8;
            n /= 10;
            if n == 0 {
                break;
            }
        }
        let mut out = String::with_capacity(tmp.len() - at + 1);
        if x < 0.0 {
            out.push('-');
        }
        // the digits are ASCII
        out.push_str(std::str::from_utf8(&tmp[at..]).unwrap_or("0"));
        return out;
    }
    if !x.is_finite() || x == 0.0 {
        return js::num_to_string(x);
    }
    // Rust's {:e} gives the shortest digits that read back, into a stack buffer
    let ax = x.abs();
    let mut w = Buf { b: [0; 40], n: 0 };
    if write!(w, "{:e}", ax).is_err() {
        return js::num_to_string(x);
    }
    let s = &w.b[..w.n];
    let Some(epos) = s.iter().position(|&c| c == b'e') else {
        return js::num_to_string(x);
    };
    let mut exp: i32 = 0;
    let mut neg = false;
    for &c in &s[epos + 1..] {
        match c {
            b'-' => neg = true,
            b'0'..=b'9' => exp = exp * 10 + (c - b'0') as i32,
            _ => return js::num_to_string(x),
        }
    }
    if neg {
        exp = -exp;
    }
    let mut digits = [0u8; 24];
    let mut k = 0usize;
    for &c in &s[..epos] {
        if c != b'.' {
            if k == digits.len() {
                return js::num_to_string(x);
            }
            digits[k] = c;
            k += 1;
        }
    }
    let n = exp + 1;
    // Rust takes the larger of two digit strings equally near the number; JavaScript the even one
    let last = digits[k - 1];
    if (last - b'0') % 2 == 1 && k <= 18 {
        let d: u64 = digits[..k].iter().fold(0u64, |acc, &c| acc * 10 + (c - b'0') as u64);
        let pick = if equals_decimal(ax, d * 10 - 5, n - k as i32 - 1) {
            Some(d - 1)
        } else if last != b'9' && equals_decimal(ax, d * 10 + 5, n - k as i32 - 1) {
            Some(d + 1)
        } else {
            None
        };
        if let Some(v) = pick {
            let mut tmp = [0u8; 20];
            let mut at = tmp.len();
            let mut m = v;
            loop {
                at -= 1;
                tmp[at] = b'0' + (m % 10) as u8;
                m /= 10;
                if m == 0 {
                    break;
                }
            }
            k = tmp.len() - at;
            digits[..k].copy_from_slice(&tmp[at..]);
        }
    }
    let digits = &digits[..k];
    let ki = k as i32;
    let mut out = String::with_capacity(k + 8);
    if x < 0.0 {
        out.push('-');
    }
    let push = |out: &mut String, d: &[u8]| out.push_str(std::str::from_utf8(d).unwrap_or(""));
    if ki <= n && n <= 21 {
        push(&mut out, digits);
        for _ in 0..(n - ki) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        push(&mut out, &digits[..n as usize]);
        out.push('.');
        push(&mut out, &digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        push(&mut out, digits);
    } else {
        let e = n - 1;
        push(&mut out, &digits[..1]);
        if k > 1 {
            out.push('.');
            push(&mut out, &digits[1..]);
        }
        out.push('e');
        out.push(if e >= 0 { '+' } else { '-' });
        out.push_str(&e.abs().to_string());
    }
    out
}
