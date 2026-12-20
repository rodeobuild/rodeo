//! JavaScript behaviour that format's js.rs lacks, for the DXF reader.

/// `+x.toPrecision(p)`: x rounded to `p` significant digits, read back as a number. The digits are the exact decimal
/// expansion of x, rounded half up (the spec takes the larger of two equally near digit strings), so the result is
/// the same value JavaScript reads from its string. NaN and the infinities are themselves; 0 and -0 give 0.
pub fn to_precision(x: f64, p: usize) -> f64 {
    if !x.is_finite() {
        return x;
    }
    if x == 0.0 {
        return 0.0;
    }
    let m = x.abs();
    // 800 digits after the point: a double's exact expansion has at most 767 significant digits
    let s = format!("{:.800e}", m);
    let (mant, exp) = s.split_once('e').unwrap_or((s.as_str(), "0"));
    let mut exp: i64 = exp.parse().unwrap_or(0);
    let digits: Vec<u8> = mant.bytes().filter(|c| c.is_ascii_digit()).map(|c| c - b'0').collect();
    let mut n: Vec<u8> = digits[..p].to_vec();
    let mut carry = u8::from(digits[p] >= 5);
    for d in n.iter_mut().rev() {
        if carry == 0 {
            break;
        }
        let v = *d + carry;
        *d = v % 10;
        carry = v / 10;
    }
    if carry == 1 {
        n.insert(0, 1);
        n.pop();
        exp += 1;
    }
    let text: String = n.iter().map(|d| char::from(b'0' + d)).collect();
    let value: f64 = format!("{}e{}", text, exp - (p as i64 - 1)).parse().unwrap_or(f64::NAN);
    if x < 0.0 {
        -value
    } else {
        value
    }
}
