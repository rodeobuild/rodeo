//! JavaScript behaviour the vrml reader needs that rodeo_format's js.rs does not give: `Number.prototype.toString(16)` for a
//! whole number (the colour classes of a line or point are named with it).

/// `x.toString(16)` as V8 writes it for a whole number (a Math.round result): the exact hexadecimal of the double, with a
/// minus sign for a negative one; NaN, Infinity and -Infinity as their names.
pub fn hex_of(x: f64) -> String {
    if x.is_nan() {
        return "NaN".to_string();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity" } else { "-Infinity" }.to_string();
    }
    if x == 0.0 {
        return "0".to_string();
    }
    let neg = x < 0.0;
    let bits = x.abs().to_bits();
    let biased = ((bits >> 52) & 0x7ff) as i64;
    let frac = bits & ((1u64 << 52) - 1);
    // x = m · 2^e with m a 53-bit integer; the trailing zero bits of m go into e, so a whole number's m stays small
    let (mut m, mut e) = if biased == 0 { (frac, -1074i64) } else { (frac | (1u64 << 52), biased - 1075) };
    while e < 0 && m % 2 == 0 {
        m >>= 1;
        e += 1;
    }
    let body = if e >= 0 {
        // m · 2^e = (m · 2^(e mod 4)) · 16^(e div 4): the hexadecimal of the first factor, then zeros
        format!("{:x}{}", m << (e % 4), "0".repeat((e / 4) as usize))
    } else {
        // a whole number has no bits below the point left once its trailing zeros are gone, so only m is written
        format!("{:x}", m)
    };
    if neg {
        format!("-{body}")
    } else {
        body
    }
}

