//! JavaScript behaviour that format's js.rs lacks, for the DXF reader.

/// `+x.toPrecision(p)`: x rounded to `p` significant digits, read back as a number. The digits are the exact decimal
/// expansion of x, rounded half up (the spec takes the larger of two equally near digit strings), so the result is
/// the same value JavaScript reads from its string. NaN and the infinities are themselves; 0 and -0 give 0.
///
/// The rounding needs only the digit after the p-th, which is read from the expansion rounded to p + 2 digits, so a
/// stack buffer does it with no allocation. That rounding can carry into the digit it is read from only when the
/// two digits read 50 (the exact expansion may sit just under the half), and then the exact path decides.
pub fn to_precision(x: f64, p: usize) -> f64 {
    if !x.is_finite() {
        return x;
    }
    if x == 0.0 {
        return 0.0;
    }
    if p == 0 || p > 30 {
        return to_precision_exact(x, p);
    }
    let m = x.abs();
    let mut buf = Stack::new();
    // "d.ddd…e±x" with p + 2 significant digits, correctly rounded (half to even on an exact tie of those digits)
    let _ = std::fmt::Write::write_fmt(&mut buf, format_args!("{:.*e}", p + 1, m));
    let s = buf.bytes();
    let e_at = s.iter().position(|&c| c == b'e').unwrap_or(s.len());
    let mut digits = [0u8; 40];
    let mut nd = 0;
    for &c in &s[..e_at] {
        if c.is_ascii_digit() {
            digits[nd] = c - b'0';
            nd += 1;
        }
    }
    if nd != p + 2 {
        return to_precision_exact(x, p);
    }
    if digits[p] == 5 && digits[p + 1] == 0 {
        return to_precision_exact(x, p);
    }
    let mut exp: i64 = std::str::from_utf8(&s[e_at + 1..]).ok().and_then(|t| t.parse().ok()).unwrap_or(0);
    let mut n = [0u8; 40];
    n[..p].copy_from_slice(&digits[..p]);
    let mut carry = u8::from(digits[p] >= 5);
    for d in n[..p].iter_mut().rev() {
        if carry == 0 {
            break;
        }
        let v = *d + carry;
        *d = v % 10;
        carry = v / 10;
    }
    if carry == 1 {
        // all nines rounded up: 10^p, which is 1 followed by p zeros with the exponent one more
        n[0] = 1;
        for d in n[1..p].iter_mut() {
            *d = 0;
        }
        exp += 1;
    }
    let mut text = Stack::new();
    for &d in &n[..p] {
        let _ = std::fmt::Write::write_char(&mut text, char::from(b'0' + d));
    }
    let _ = std::fmt::Write::write_fmt(&mut text, format_args!("e{}", exp - (p as i64 - 1)));
    let value: f64 = std::str::from_utf8(text.bytes()).ok().and_then(|t| t.parse().ok()).unwrap_or(f64::NAN);
    if x < 0.0 {
        -value
    } else {
        value
    }
}

/// A small fixed buffer for a number's text (no allocation).
struct Stack {
    b: [u8; 64],
    n: usize,
}

impl Stack {
    fn new() -> Stack {
        Stack { b: [0; 64], n: 0 }
    }
    fn bytes(&self) -> &[u8] {
        &self.b[..self.n]
    }
}

impl std::fmt::Write for Stack {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        let end = self.n + s.len();
        if end > self.b.len() {
            return Err(std::fmt::Error);
        }
        self.b[self.n..end].copy_from_slice(s.as_bytes());
        self.n = end;
        Ok(())
    }
}

/// to_precision by the exact expansion (the reference path, taken where the fast one cannot tell the digit).
pub fn to_precision_exact(x: f64, p: usize) -> f64 {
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
