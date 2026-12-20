//! place.ts in Rust. Operation 1 is the colour matching of placeParts: each part's "#rrggbb" (or any css that starts with
//! one) is given the drawing's palette colour nearest it, by palette index, as colorMatcher does. The palette's first
//! entry with a readable colour is the default when nothing is nearer (none at all: index 0); a part colour that cannot
//! be read is grey (128, 128, 128). The rest of placeParts (the classes, the objects, the groups and names) edits the
//! drawing through the EditSession, so it stays in TypeScript.

use rodeo_format::Value;

/// The first six hex digits after a leading "#", as [r, g, b]; trailing text is ignored, as the TypeScript's regex is.
fn rgb(css: &str) -> Option<[f64; 3]> {
    let b = css.as_bytes();
    if b.len() < 7 || b[0] != b'#' || !b[1..7].iter().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let part = |at: usize| -> f64 { u8::from_str_radix(std::str::from_utf8(&b[at..at + 2]).unwrap_or("00"), 16).unwrap_or(0) as f64 };
    Some([part(1), part(3), part(5)])
}

/// The palette entry's index and colour: { index, css } with a readable css.
fn palette_of(input: &Value) -> Vec<(f64, [f64; 3])> {
    let entries = input.at(0).as_arr().unwrap_or(&[]);
    entries.iter().filter_map(|e| Some((e.get("index").as_f64()?, rgb(e.get("css").as_str()?)?))).collect()
}

/// colorMatcher's choice for one css: the nearest palette index, the first one on a tie.
fn nearest(palette: &[(f64, [f64; 3])], css: &str) -> f64 {
    let want = rgb(css).unwrap_or([128.0, 128.0, 128.0]);
    let mut best = palette.first().map(|p| p.0).unwrap_or(0.0);
    let mut best_d = f64::INFINITY;
    for (index, v) in palette {
        // weighted as the eye weighs the channels, so greens and browns land on greens and browns
        let dr = v[0] - want[0];
        let dg = v[1] - want[1];
        let db = v[2] - want[2];
        let d = 3.0 * (dr * dr) + 4.0 * (dg * dg) + 2.0 * (db * db);
        if d < best_d {
            best_d = d;
            best = *index;
        }
    }
    best
}

/// The operations of place.ts: 1 paletteIndices(palette, wants): the palette index for each wanted css.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let palette = palette_of(input);
            let wants = input.at(1).as_arr().ok_or("the wanted colours are a list")?;
            let mut out = Vec::with_capacity(wants.len());
            for w in wants {
                let css = w.as_str().ok_or("a colour is a string")?;
                out.push(Value::Num(nearest(&palette, css)));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {}", own + 450)),
    }
}

