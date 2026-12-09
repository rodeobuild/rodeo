//! CSS colours of read.ts (parseColor, hslToRgb), step for step: names, #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(),
//! hsl(), hsla(), transparent and currentColor.

use crate::colour_names::NAMED;
use crate::units::fraction;
use rodeo_format::js;

/// A colour as 0xRRGGBB and an alpha in 0..1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgba {
    pub rgb: u32,
    pub alpha: f64,
}

/// What a colour value reads as: a colour, or `currentColor` (the element's own colour, looked up by the caller).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Colour {
    Rgba(Rgba),
    Current,
}

/// JavaScript's line terminators, which `.` does not match.
fn is_line_terminator(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// s.split(/[\s,/]+/).filter(Boolean): the non-empty pieces between whitespace, commas and slashes.
fn split_colour_args(s: &str) -> Vec<&str> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        let n = js::space_at(b, i);
        if n > 0 || b[i] == b',' || b[i] == b'/' {
            if i > start {
                out.push(&s[start..i]);
            }
            i += n.max(1);
            start = i;
        } else {
            i += 1;
        }
    }
    if start < b.len() {
        out.push(&s[start..]);
    }
    out
}

/// hslToRgb(h, s, l): an HSL colour as 0xRRGGBB.
pub fn hsl_to_rgb(h: f64, s: f64, l: f64) -> u32 {
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let hp = js::rem(js::rem(h, 360.0) + 360.0, 360.0) / 60.0;
    let x = c * (1.0 - ((hp % 2.0) - 1.0).abs());
    let m = l - c / 2.0;
    let sector = hp.floor();
    let (r, g, b) = if sector == 0.0 {
        (c, x, 0.0)
    } else if sector == 1.0 {
        (x, c, 0.0)
    } else if sector == 2.0 {
        (0.0, c, x)
    } else if sector == 3.0 {
        (0.0, x, c)
    } else if sector == 4.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };
    let to = |v: f64| js::round((v + m) * 255.0);
    let v = (js::to_int32(to(r)) << 16) | (js::to_int32(to(g)) << 8) | js::to_int32(to(b));
    v as u32
}

/// A CSS colour (parseColor). None when it is none of the forms read.
pub fn parse_color(raw: &str) -> Option<Colour> {
    let s = js::trim(raw).to_lowercase();
    if s == "currentcolor" {
        return Some(Colour::Current);
    }
    if s == "transparent" {
        return Some(Colour::Rgba(Rgba { rgb: 0, alpha: 0.0 }));
    }
    if let Some(hex) = s.strip_prefix('#') {
        if hex.is_empty() || !hex.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
            return None;
        }
        let hb = hex.as_bytes();
        let d = |i: usize| -> u32 {
            let c = hb[i] as char;
            c.to_digit(16).unwrap_or(0) * 16 + c.to_digit(16).unwrap_or(0)
        };
        if hb.len() == 3 || hb.len() == 4 {
            let rgb = (d(0) << 16) | (d(1) << 8) | d(2);
            return Some(Colour::Rgba(Rgba { rgb, alpha: if hb.len() == 4 { d(3) as f64 / 255.0 } else { 1.0 } }));
        }
        if hb.len() == 6 || hb.len() == 8 {
            let rgb = u32::from_str_radix(&hex[..6], 16).ok()?;
            let alpha = if hb.len() == 8 { u32::from_str_radix(&hex[6..8], 16).ok()? as f64 / 255.0 } else { 1.0 };
            return Some(Colour::Rgba(Rgba { rgb, alpha }));
        }
        return None;
    }
    // /^(rgba?|hsla?)\((.*)\)$/: the name, then the body up to the last `)`, which the body may not hold a line break in
    let name = ["rgba", "rgb", "hsla", "hsl"].into_iter().find(|n| s.len() > n.len() && s.starts_with(n) && s.as_bytes()[n.len()] == b'(');
    if let Some(name) = name {
        if s.ends_with(')') && s.len() > name.len() + 1 {
            let body = &s[name.len() + 1..s.len() - 1];
            if !body.chars().any(is_line_terminator) {
                let a = split_colour_args(body);
                if a.len() != 3 && a.len() != 4 {
                    return None;
                }
                let alpha = if a.len() == 4 { fraction(Some(a[3])).unwrap_or(1.0) } else { 1.0 };
                if name.starts_with("rgb") {
                    let mut ch = [0.0f64; 3];
                    for (k, t) in a.iter().take(3).enumerate() {
                        let v = if t.ends_with('%') { (js::parse_float(t) * 255.0) / 100.0 } else { js::parse_float(t) };
                        ch[k] = js::min(255.0, js::max(0.0, js::round(v)));
                    }
                    if ch.iter().any(|v| v.is_nan()) {
                        return None;
                    }
                    let rgb = ((ch[0] as u32) << 16) | ((ch[1] as u32) << 8) | (ch[2] as u32);
                    return Some(Colour::Rgba(Rgba { rgb, alpha }));
                }
                let h = js::parse_float(a[0]);
                let sat = js::min(1.0, js::max(0.0, js::parse_float(a[1]) / 100.0));
                let light = js::min(1.0, js::max(0.0, js::parse_float(a[2]) / 100.0));
                if h.is_nan() || sat.is_nan() || light.is_nan() {
                    return None;
                }
                return Some(Colour::Rgba(Rgba { rgb: hsl_to_rgb(h, sat, light), alpha }));
            }
        }
    }
    NAMED.iter().find(|(n, _)| *n == s).map(|(_, rgb)| Colour::Rgba(Rgba { rgb: *rgb, alpha: 1.0 }))
}
