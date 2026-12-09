//! The JavaScript regular expressions and string rules dwf's readers use that js.rs does not hold, written where they are
//! used. Each follows the expression it stands for, match for match: the same first match, the same end.

use rodeo_format::js;

/// /[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/ at `i`: the index past its match, or None. The same language and the
/// same greedy match as /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/ (the XPS number), so one scanner serves both.
pub fn number_end(s: &[char], i: usize) -> Option<usize> {
    let n = s.len();
    let digit = |j: usize| j < n && s[j].is_ascii_digit();
    let mut j = i;
    if j < n && (s[j] == '+' || s[j] == '-') {
        j += 1;
    }
    if digit(j) {
        while digit(j) {
            j += 1;
        }
        if j < n && s[j] == '.' {
            j += 1;
            while digit(j) {
                j += 1;
            }
        }
    } else if j < n && s[j] == '.' && digit(j + 1) {
        j += 1;
        while digit(j) {
            j += 1;
        }
    } else {
        return None;
    }
    if j < n && (s[j] == 'e' || s[j] == 'E') {
        let mut k = j + 1;
        if k < n && (s[k] == '+' || s[k] == '-') {
            k += 1;
        }
        if digit(k) {
            while digit(k) {
                k += 1;
            }
            j = k;
        }
    }
    Some(j)
}

/// The text of chars `a..b`.
pub fn text_of(s: &[char], a: usize, b: usize) -> String {
    s[a..b].iter().collect()
}

/// s.match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/g).map(Number).filter(Number.isFinite)
pub fn numbers_chars(s: &[char]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        match number_end(s, i) {
            Some(e) => {
                let v = js::to_number(&text_of(s, i, e));
                if v.is_finite() {
                    out.push(v);
                }
                i = e;
            }
            None => i += 1,
        }
    }
    out
}

/// numbersIn over a Rust string (the same matches: only ASCII can be one).
pub fn numbers_str(s: &str) -> Vec<f64> {
    let chars: Vec<char> = s.chars().collect();
    numbers_chars(&chars)
}

/// The characters of a Latin-1 byte string (String.fromCharCode of each byte), as a JavaScript string holds them.
pub fn latin1_chars(bytes: &[u8]) -> Vec<char> {
    bytes.iter().map(|&b| b as char).collect()
}

/// Whether `s` ends with `suffix` ignoring ASCII case (the /i flag on an ASCII pattern).
pub fn ends_ci(s: &str, suffix: &str) -> bool {
    s.len() >= suffix.len() && s.as_bytes()[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix.as_bytes())
}

/// Whether `s` contains `needle` ignoring ASCII case.
pub fn contains_ci(s: &str, needle: &str) -> bool {
    let b = s.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() {
        return true;
    }
    if b.len() < n.len() {
        return false;
    }
    (0..=b.len() - n.len()).any(|i| b[i..i + n.len()].eq_ignore_ascii_case(n))
}

/// /(^|\/)NAME$/i: the whole path is NAME, or the path ends with "/" and NAME, ignoring ASCII case.
pub fn is_package_file(path: &str, name: &str) -> bool {
    path.eq_ignore_ascii_case(name) || (path.len() > name.len() && path.as_bytes()[path.len() - name.len() - 1] == b'/' && ends_ci(path, name))
}
