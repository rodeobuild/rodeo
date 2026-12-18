//! read.ts's controlPointsOf and objectShape in Rust: the pairing of a plug-in's coordinate parameters, and the shape an
//! object plug-in is placed by from its script's words. Both give what the TypeScript gives.

use rodeo_format::Value;

/// controlPointsOf (op 1 of vwplugin.wasm, on the parameters' kinds in order): the x parameters paired in order with the y
/// parameters, as [x0, y0, x1, y1, ...] indexes into the input (a parameter left over is not one). The TypeScript builds
/// the pairs from these.
pub fn control_points_of(kinds: &Value) -> Vec<f64> {
    let kinds = kinds.as_arr().unwrap_or(&[]);
    let xs: Vec<usize> = (0..kinds.len()).filter(|&i| kinds[i].as_str() == Some("x")).collect();
    let ys: Vec<usize> = (0..kinds.len()).filter(|&i| kinds[i].as_str() == Some("y")).collect();
    let n = xs.len().min(ys.len());
    let mut out = Vec::with_capacity(2 * n);
    for i in 0..n {
        out.push(xs[i] as f64);
        out.push(ys[i] as f64);
    }
    out
}

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// `/\bword\b/i` on the text: the word (its first and last characters are word characters) with no word character
/// on either side, ASCII letters folded (the TypeScript's regex has no `u` flag, so non-ASCII never folds to ASCII).
fn has_word(text: &[u8], word: &[u8]) -> bool {
    if text.len() < word.len() {
        return false;
    }
    (0..=text.len() - word.len()).any(|i| {
        text[i..i + word.len()].eq_ignore_ascii_case(word)
            && (i == 0 || !is_word(text[i - 1]))
            && (i + word.len() == text.len() || !is_word(text[i + word.len()]))
    })
}

/// objectShape (op 2, on the sources as an array of strings): "path" for GetCustomObjectPath or
/// GetCustomObjectProfileGroup, else "rect" for PBoxWidth or PBoxHeight, else "linear" for PLineLength, else "point".
/// The sources are read joined by a newline, as the TypeScript joins them.
pub fn object_shape(sources: &Value) -> &'static str {
    let mut all: Vec<u8> = Vec::new();
    for (i, s) in sources.as_arr().unwrap_or(&[]).iter().enumerate() {
        if i > 0 {
            all.push(b'\n');
        }
        if let Some(t) = s.as_str() {
            all.extend_from_slice(t.as_bytes());
        }
    }
    if has_word(&all, b"GetCustomObjectPath") || has_word(&all, b"GetCustomObjectProfileGroup") {
        "path"
    } else if has_word(&all, b"PBoxWidth") || has_word(&all, b"PBoxHeight") {
        "rect"
    } else if has_word(&all, b"PLineLength") {
        "linear"
    } else {
        "point"
    }
}
