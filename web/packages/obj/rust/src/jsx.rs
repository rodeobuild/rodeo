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
