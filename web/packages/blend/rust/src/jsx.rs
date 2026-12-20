//! JavaScript behaviour that rodeo_format::js does not have yet, for this crate: `Number(x.toPrecision(p))`.

/// `Number(x.toPrecision(p))` for a finite x and 1 <= p <= 100. toPrecision picks the n with p digits that is closest to
/// x, and of two such the larger (a tie rounds up, where Rust's own formatting rounds it to even); the digits are read
/// from x's exact decimal expansion, so the choice is exact.
pub fn to_precision_number(x: f64, p: usize) -> f64 {
    if !x.is_finite() {
        return x;
    }
    if x == 0.0 {
        return 0.0;
    }
    let neg = x < 0.0;
    // the exact decimal expansion of |x| in scientific form, with enough digits to see every rounding
    let s = format!("{:.800e}", x.abs());
    let (mant, exp) = s.split_once('e').unwrap_or((&s, "0"));
    let mut exp: i64 = exp.parse().unwrap_or(0);
    let digits: Vec<u8> = mant.bytes().filter(|c| c.is_ascii_digit()).collect();
    // round half up at p significant digits
    let mut kept: Vec<u8> = digits[..p.min(digits.len())].to_vec();
    while kept.len() < p {
        kept.push(b'0');
    }
    let round_up = digits.get(p).is_some_and(|&d| d >= b'5');
    if round_up {
        let mut i = p;
        loop {
            if i == 0 {
                kept.insert(0, b'1');
                kept.pop();
                exp += 1;
                break;
            }
            i -= 1;
            if kept[i] == b'9' {
                kept[i] = b'0';
            } else {
                kept[i] += 1;
                break;
            }
        }
    }
    let mut text = String::new();
    if neg {
        text.push('-');
    }
    text.push(kept[0] as char);
    if p > 1 {
        text.push('.');
        for &d in &kept[1..] {
            text.push(d as char);
        }
    }
    text.push('e');
    text.push_str(&exp.to_string());
    text.parse::<f64>().unwrap_or(f64::NAN)
}
