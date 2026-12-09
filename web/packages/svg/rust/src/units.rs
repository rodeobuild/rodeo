//! Lengths, plain numbers and fractions of read.ts (LENGTH_RE, lengthPx, len, fraction), step for step. The em size
//! is the element's font size, which read.ts keeps in a module variable (emPx); here it is passed in.

use rodeo_format::js;

/// Millimetres per CSS pixel is 25.4 / 96 in read.ts; the CAP height is 0.72 of the em.
pub const CAP_HEIGHT: f64 = 0.72;

/// The end of a number as NUM_RE and LENGTH_RE both read it: [+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)? from byte `i`, or None
/// when no number starts there. The exponent is taken only when it has digits.
pub fn number_end(b: &[u8], mut i: usize) -> Option<usize> {
    let n = b.len();
    if i < n && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let digits_from = i;
    while i < n && b[i].is_ascii_digit() {
        i += 1;
    }
    if i > digits_from {
        if i < n && b[i] == b'.' {
            i += 1;
            while i < n && b[i].is_ascii_digit() {
                i += 1;
            }
        }
    } else if i < n && b[i] == b'.' {
        let frac_from = i + 1;
        let mut j = frac_from;
        while j < n && b[j].is_ascii_digit() {
            j += 1;
        }
        if j == frac_from {
            return None;
        }
        i = j;
    } else {
        return None;
    }
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < n && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_from = j;
        while j < n && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_from {
            i = j;
        }
    }
    Some(i)
}

/// LENGTH_RE: ^\s*(number)\s*(px|mm|cm|in|pt|pc|em|ex|cap|ch|ic|%)?\s*$. Returns the number's text and the unit's
/// text ("" for none), or None when the text is not a length.
fn length_parts(raw: &str) -> Option<(&str, &str)> {
    let b = raw.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let n = js::space_at(b, i);
        if n == 0 {
            break;
        }
        i += n;
    }
    let start = i;
    let end = number_end(b, i)?;
    let rest = js::trim(&raw[end..]);
    let unit = match rest {
        "" | "px" | "mm" | "cm" | "in" | "pt" | "pc" | "em" | "ex" | "cap" | "ch" | "ic" | "%" => rest,
        _ => return None,
    };
    Some((&raw[start..end], unit))
}

/// A length in user units (px) read in an element whose em is `em` px; a percentage is of `reference`. None when it
/// is not a length (lengthPx).
pub fn length_px(raw: Option<&str>, reference: f64, em: f64) -> Option<f64> {
    let raw = raw?;
    let (num, unit) = length_parts(raw)?;
    let v = js::parse_float(num);
    Some(match unit {
        "mm" => v * (96.0 / 25.4),
        "cm" => v * (96.0 / 2.54),
        "in" => v * 96.0,
        "pt" => v * (4.0 / 3.0),
        "pc" => v * 16.0,
        "em" => v * em,
        "ex" => v * (em / 2.0),
        "cap" => v * CAP_HEIGHT * em,
        "ch" => v * (em / 2.0),
        "ic" => v * em,
        "%" => (v * reference) / 100.0,
        _ => v,
    })
}

/// A length attribute, or `def` when absent or not a length (len).
pub fn len(raw: Option<&str>, reference: f64, em: f64, def: f64) -> f64 {
    length_px(raw, reference, em).unwrap_or(def)
}

/// A plain number, or a percentage read as a fraction, clamped to 0..1. None when it is not one (fraction).
pub fn fraction(raw: Option<&str>) -> Option<f64> {
    let raw = raw?;
    let t = js::trim(raw);
    let v = match t.strip_suffix('%') {
        Some(head) => js::to_number(head) / 100.0,
        None => js::to_number(t),
    };
    if t.is_empty() || !v.is_finite() {
        return None;
    }
    Some(js::min(1.0, js::max(0.0, v)))
}
