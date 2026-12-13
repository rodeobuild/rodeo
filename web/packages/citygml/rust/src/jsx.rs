//! JavaScript behaviour the reader needs and rodeo_format's js.rs does not have: text as UTF-16 (a string from a
//! file may hold an unpaired surrogate, which only a UTF-16 string keeps), and Number.prototype.toLocaleString("en").

use rodeo_format::Value;

/// A JavaScript string: its UTF-16 code units.
pub type Text = Vec<u16>;

/// A Rust string as a JavaScript string.
pub fn txt(s: &str) -> Text {
    s.encode_utf16().collect()
}

/// A JavaScript string as a Value: a string, or Str16 when it holds an unpaired surrogate.
pub fn to_value(t: &[u16]) -> Value {
    // ASCII (nearly every name and kind) is its units narrowed, with no decoding to do
    if t.iter().all(|&c| c < 0x80) {
        return Value::Str(t.iter().map(|&c| c as u8 as char).collect());
    }
    match String::from_utf16(t) {
        Ok(s) => Value::Str(s),
        Err(_) => Value::Str16(t.to_vec()),
    }
}

/// The shortest decimal digits of a finite non-negative number that read back as it, and the position of its
/// decimal point: the value is 0.d1d2... times 10 to that position.
fn shortest(a: f64) -> (Vec<u8>, i64) {
    let s = format!("{:e}", a);
    let (mant, exp) = s.split_once('e').unwrap_or((&s, "0"));
    let exp: i64 = exp.parse().unwrap_or(0);
    let digits: Vec<u8> = mant.bytes().filter(|b| b.is_ascii_digit()).map(|b| b - b'0').collect();
    (digits, exp + 1)
}

/// n.toLocaleString("en", { maximumFractionDigits: max }): grouped with commas, rounded half away from zero on the
/// shortest decimal (as ICU rounds), trailing zeros left out, "-" for a negative number (and -0), NaN and the
/// infinity sign.
pub fn to_locale_en(x: f64, max: usize) -> String {
    if x.is_nan() {
        return "NaN".to_string();
    }
    let neg = x.is_sign_negative();
    if x.is_infinite() {
        return if neg { "-∞".to_string() } else { "∞".to_string() };
    }
    let a = x.abs();
    let (mut ds, mut p) = if a == 0.0 { (vec![0u8], 1i64) } else { shortest(a) };
    // keep the digits the fraction holds (p + max of them), rounding the first one dropped
    let keep = p + max as i64;
    if keep < 0 {
        ds = vec![0];
        p = 1;
    } else if (keep as usize) < ds.len() {
        let up = ds[keep as usize] >= 5;
        ds.truncate(keep as usize);
        if up {
            let mut i = ds.len();
            let mut carry = true;
            while carry && i > 0 {
                i -= 1;
                if ds[i] == 9 {
                    ds[i] = 0;
                } else {
                    ds[i] += 1;
                    carry = false;
                }
            }
            if carry {
                ds.insert(0, 1);
                p += 1;
            }
        }
        if ds.is_empty() {
            ds = vec![0];
            p = 1;
        }
    }
    let digit = |j: i64| -> u8 {
        if j >= 0 && (j as usize) < ds.len() {
            ds[j as usize]
        } else {
            0
        }
    };
    // the integer part: the digit at 10^m is index p-1-m
    let mut int = String::new();
    if p <= 0 {
        int.push('0');
    } else {
        for m in (0..p).rev() {
            int.push((b'0' + digit(p - 1 - m)) as char);
        }
    }
    // the fraction: the digit at 10^-k is index p-1+k
    let mut frac = String::new();
    for k in 1..=max as i64 {
        frac.push((b'0' + digit(p - 1 + k)) as char);
    }
    while frac.ends_with('0') {
        frac.pop();
    }
    let mut grouped = String::new();
    let n = int.len();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (n - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(c);
    }
    let mut out = String::new();
    if neg {
        out.push('-');
    }
    out.push_str(&grouped);
    if !frac.is_empty() {
        out.push('.');
        out.push_str(&frac);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::to_locale_en;
    #[test]
    fn locale() {
        assert_eq!(to_locale_en(12345.6789, 3), "12,345.679");
        assert_eq!(to_locale_en(0.0, 3), "0");
        assert_eq!(to_locale_en(-0.0, 3), "-0");
        assert_eq!(to_locale_en(-0.0004, 3), "-0");
        assert_eq!(to_locale_en(1000.0, 3), "1,000");
        assert_eq!(to_locale_en(0.15, 1), "0.2");
        assert_eq!(to_locale_en(9.9996, 3), "10");
        assert_eq!(to_locale_en(0.0123, 3), "0.012");
        assert_eq!(to_locale_en(1e21, 3), "1,000,000,000,000,000,000,000");
        assert_eq!(to_locale_en(999.9996, 3), "1,000");
    }
}
