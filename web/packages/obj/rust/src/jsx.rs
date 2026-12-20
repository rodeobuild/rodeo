//! JavaScript's regular-expression rules that js.rs does not cover, for the OBJ reader's text: `line.replace(/#.*$/, "")`
//! (`.` stops at U+2028 and U+2029, so a `#` counts only after the last of them), the line breaks of `split(/\r?\n|\r/)`,
//! and toLocaleString("en") for a count.

/// `line.replace(/#.*$/, "")`: the first `#` that has no line terminator after it (its rest is the comment).
pub fn strip_comment(line: &str) -> &str {
    let b = line.as_bytes();
    let Some(first) = b.iter().position(|&c| c == b'#') else {
        return line;
    };
    // U+2028 and U+2029 are E2 80 A8 and E2 80 A9
    let from = b.windows(3).rposition(|w| w[0] == 0xe2 && w[1] == 0x80 && (w[2] == 0xa8 || w[2] == 0xa9)).map_or(0, |i| i + 3);
    if from <= first {
        return &line[..first];
    }
    match b[from..].iter().position(|&c| c == b'#') {
        Some(p) => &line[..from + p],
        None => line,
    }
}

/// text.split(/\r?\n|\r/), one line at a time (a line break is \r\n, \n or \r).
pub struct Lines<'a> {
    s: &'a str,
    at: usize,
    done: bool,
}

pub fn lines(s: &str) -> Lines<'_> {
    Lines { s, at: 0, done: false }
}

impl<'a> Iterator for Lines<'a> {
    type Item = &'a str;
    fn next(&mut self) -> Option<&'a str> {
        if self.done {
            return None;
        }
        let b = self.s.as_bytes();
        let start = self.at;
        let mut i = start;
        while i < b.len() && b[i] != b'\r' && b[i] != b'\n' {
            i += 1;
        }
        let line = &self.s[start..i];
        if i >= b.len() {
            self.done = true;
        } else if b[i] == b'\r' && i + 1 < b.len() && b[i + 1] == b'\n' {
            self.at = i + 2;
        } else {
            self.at = i + 1;
        }
        Some(line)
    }
}

/// A count as toLocaleString("en") gives it: thousands with commas.
pub fn en(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// write.ts's `num`: `Math.abs(v) < 5e-10 ? "0" : String(Math.round(v * 1e6) / 1e6)`, appended without an allocation
/// where the value is a decimal of at most six places and 15 digits (k / 1e6 for an integer k below 1e15): its text is
/// k's digits with the point six places in from the right and the trailing zeros gone, as its double reads back only as
/// that decimal. Anything else goes through js::num_to_string.
pub fn push_num6(out: &mut String, v: f64) {
    if v.abs() < 5e-10 {
        out.push('0');
        return;
    }
    let k = rodeo_format::js::round(v * 1e6);
    if k.is_finite() && k != 0.0 && k.abs() < 1e15 {
        let m = k.abs() as u64;
        if k < 0.0 {
            out.push('-');
        }
        let (int, frac) = (m / 1_000_000, m % 1_000_000);
        push_digits(out, int);
        if frac != 0 {
            out.push('.');
            let mut f = frac;
            let mut width: u32 = 6;
            while f % 10 == 0 {
                f /= 10;
                width -= 1;
            }
            for j in 0..width {
                out.push((b'0' + ((frac / 10u64.pow(5 - j)) % 10) as u8) as char);
            }
        }
    } else if k == 0.0 {
        out.push('0');
    } else {
        out.push_str(&rodeo_format::js::num_to_string(k / 1e6));
    }
}

/// The digits of a whole number, with no allocation.
fn push_digits(out: &mut String, n: u64) {
    let mut buf = [0u8; 20];
    let mut at = buf.len();
    let mut n = n;
    loop {
        at -= 1;
        buf[at] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for b in &buf[at..] {
        out.push(*b as char);
    }
}

/// The key a number's text is compared by (write.ts keys a vertex by its text): two numbers have the same text exactly
/// when their keys are equal. Zero and -0 are the text "0", and every NaN is "NaN".
pub fn text_key6(v: f64) -> u64 {
    if v.abs() < 5e-10 {
        return 0;
    }
    let k = rodeo_format::js::round(v * 1e6) / 1e6;
    if k == 0.0 {
        0
    } else if k.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        k.to_bits()
    }
}
