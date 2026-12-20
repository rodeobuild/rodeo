//! The number-to-text functions as they were before the push variants (js.rs at 651902d7), kept for the probe to
//! compare with the new ones and time both. Not shipped.

/// Number.prototype.toString(): the shortest digits that read back as the number, laid out as JavaScript does
/// (1e21 and up and below 1e-6 with an exponent, "-0" as "0").
pub fn old_num_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    // Rust's {:e} gives the shortest digits that read back, as JavaScript's own does
    let e = format!("{:e}", x.abs());
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let mut digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp + 1;
    // Rust takes the larger of two digit strings equally near the number; JavaScript the even one
    let last = digits.as_bytes()[k as usize - 1];
    if last % 2 == 1 && k <= 18 {
        let d: u64 = digits.parse().unwrap_or(0);
        if equals_decimal(x.abs(), d * 10 - 5, n - k - 1) {
            digits = (d - 1).to_string();
        } else if last != b'9' && equals_decimal(x.abs(), d * 10 + 5, n - k - 1) {
            digits = (d + 1).to_string();
        }
    }
    let mut out = String::with_capacity(k as usize + 8);
    if x < 0.0 {
        out.push('-');
    }
    if k <= n && n <= 21 {
        out.push_str(&digits);
        for _ in 0..(n - k) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        out.push_str(&digits[..n as usize]);
        out.push('.');
        out.push_str(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        out.push_str(&digits);
    } else {
        let e = n - 1;
        out.push_str(&digits[..1]);
        if k > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        out.push('e');
        out.push(if e >= 0 { '+' } else { '-' });
        out.push_str(&e.abs().to_string());
    }
    out
}

/// x (finite, not 0) as m × 2^e exactly, m odd.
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

/// Whether x (finite, above 0) is exactly s × 10^q. Only s × 10^q with 5^|q| within s (q < 0) or within x's 53
/// bits (q > 0) can be a double, so |q| ≤ 27 is enough.
fn equals_decimal(x: f64, s: u64, q: i32) -> bool {
    if s == 0 || q.abs() > 27 {
        return false;
    }
    let (m, e) = odd_parts(x);
    // s × 2^q × 5^q against m × 2^e: both sides as an odd number times a power of two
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

/// Whether x × 10^digits lies exactly halfway between two whole numbers: then toFixed rounds up where Rust's
/// formatting rounds to even. x = m × 2^e with m odd is such a half exactly when e = -(digits + 1).
fn is_tie(x: f64, digits: u32) -> bool {
    let (m, e) = odd_parts(x);
    m != 0 && e == -(digits as i64 + 1)
}

/// Number.prototype.toFixed(digits): the number with that many digits after the point, rounded half up on its
/// exact value; from 1e21 up, as toString.
pub fn old_to_fixed(x: f64, digits: u32) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.abs() >= 1e21 || x.is_infinite() {
        return old_num_to_string(x);
    }
    let neg = x < 0.0;
    let a = x.abs();
    let mut s = if is_tie(a, digits) {
        // exact at digits + 1, ending in 5: drop the 5 and carry one into the last digit kept
        let mut t: Vec<u8> = format!("{:.*}", digits as usize + 1, a).into_bytes();
        t.pop();
        if t.last() == Some(&b'.') {
            t.pop();
        }
        let mut i = t.len();
        loop {
            if i == 0 {
                t.insert(0, b'1');
                break;
            }
            i -= 1;
            match t[i] {
                b'.' => continue,
                b'9' => t[i] = b'0',
                d => {
                    t[i] = d + 1;
                    break;
                }
            }
        }
        String::from_utf8(t).unwrap_or_default()
    } else {
        format!("{:.*}", digits as usize, a)
    };
    // -0.0001.toFixed(2) is "-0.00": JavaScript keeps the sign of any number below 0
    if neg {
        s.insert(0, '-');
    }
    s
}
