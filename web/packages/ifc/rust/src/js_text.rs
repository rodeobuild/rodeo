//! The JavaScript text and number rules the IFC converter uses: ifcText.ts's stepString, realText and integerText, a key
//! order for objects, and JSON.stringify of a string.

use rodeo_format::js;

pub type Res<T> = Result<T, String>;

/// The array index a key names (JavaScript's integer-like key: "0", "17", never "017" or "4294967295").
fn array_index(k: &str) -> Option<u32> {
    if k.is_empty() || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if k.len() > 1 && k.starts_with('0') {
        return None;
    }
    let n: u64 = k.parse().ok()?;
    if n < 4_294_967_295 {
        Some(n as u32)
    } else {
        None
    }
}

/// The positions of an object's keys in JavaScript's enumeration order: integer-like keys first, ascending, then the rest as set.
pub fn js_key_order(keys: &[String]) -> Vec<usize> {
    // the common case, no key an array index (one starts with a digit): the keys as set
    if !keys.iter().any(|k| k.as_bytes().first().is_some_and(|b| b.is_ascii_digit())) {
        return (0..keys.len()).collect();
    }
    let mut indexed: Vec<(u32, usize)> = Vec::new();
    let mut rest: Vec<usize> = Vec::new();
    for (i, k) in keys.iter().enumerate() {
        match array_index(k) {
            Some(n) => indexed.push((n, i)),
            None => rest.push(i),
        }
    }
    indexed.sort();
    indexed.into_iter().map(|(_, i)| i).chain(rest).collect()
}

/// A string of UTF-16 units as text, or None where it has a lone surrogate (which text cannot hold).
pub fn utf16_to_string(units: &[u16]) -> Option<String> {
    String::from_utf16(units).ok()
}

/// stepString: the STEP form of a string (a quote doubled, a backslash doubled, other characters in \X2\ groups).
pub fn step_string(text: &str) -> String {
    let mut out = String::new();
    let mut wide = String::new();
    let flush = |out: &mut String, wide: &mut String| {
        if !wide.is_empty() {
            out.push_str(&format!("\\X2\\{wide}\\X0\\"));
            wide.clear();
        }
    };
    for ch in text.chars() {
        let code = ch as u32;
        if (0x20..=0x7e).contains(&code) {
            flush(&mut out, &mut wide);
            match ch {
                '\'' => out.push_str("''"),
                '\\' => out.push_str("\\\\"),
                _ => out.push(ch),
            }
        } else {
            // UCS-2 units, four hex digits each, as \X2\ takes them
            let units: Vec<u32> = if code > 0xffff {
                vec![0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)]
            } else {
                vec![code]
            };
            for v in units {
                wide.push_str(&format!("{v:04X}"));
            }
        }
    }
    flush(&mut out, &mut wide);
    format!("'{out}'")
}

/// realText: a STEP REAL, always with a decimal point, as the writer keeps them.
pub fn real_text(x: f64) -> Res<String> {
    if !x.is_finite() {
        return Err("a real value is not a finite number".into());
    }
    let mut s = js::num_to_string(x);
    if let Some(p) = s.find('e') {
        let mut mantissa = s[..p].to_string();
        let exponent = &s[p + 1..];
        if !mantissa.contains('.') {
            mantissa.push('.');
        }
        s = format!("{mantissa}E{exponent}");
    } else if !s.contains('.') {
        s.push('.');
    }
    Ok(s)
}

/// integerText: a STEP INTEGER (a whole number, written in full).
pub fn integer_text(x: f64) -> Res<String> {
    if !(x.is_finite() && x.fract() == 0.0) {
        return Err(format!("{} is not a whole number, where an INTEGER is wanted", js::num_to_string(x)));
    }
    if x == 0.0 {
        return Ok("0".into());
    }
    if x.abs() < 9_007_199_254_740_992.0 {
        return Ok(format!("{}", x as i64));
    }
    // a whole double's exact decimal digits (precision given: exact in Rust)
    Ok(format!("{x:.0}"))
}

/// `s.replace(/^\.|\.$/g, "")`: a leading and a trailing full stop, each once.
pub fn strip_dots(s: &str) -> &str {
    let s = s.strip_prefix('.').unwrap_or(s);
    s.strip_suffix('.').unwrap_or(s)
}

/// JSON.stringify of a string.
pub fn json_string(s: &str) -> String {
    let mut o = String::from("\"");
    for ch in s.chars() {
        match ch {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\u{8}' => o.push_str("\\b"),
            '\u{c}' => o.push_str("\\f"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

/// JSON.stringify of a number: its text, or null where JSON has no number for it.
pub fn json_number(x: f64) -> String {
    if x.is_finite() {
        js::num_to_string(x)
    } else {
        "null".into()
    }
}
