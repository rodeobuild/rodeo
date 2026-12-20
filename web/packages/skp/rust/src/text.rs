//! read.ts's two pure text helpers, step for step: readReason (why a file's data couldn't be read, in words for the
//! user) and lengthText (a length in millimetres, written in the file's units). Numbers go through JavaScript's own
//! rules (rodeo_format::js), never Rust's.

use rodeo_format::js;

/// readReason(why): the reason a SketchUp file's data couldn't be read, in the words Rodeo gives the user.
pub fn read_reason(why: &str) -> String {
    if why.contains("implausible definition count") {
        return "Rodeo can't find its list of components: the file is damaged, or it uses a layout Rodeo doesn't read yet".into();
    }
    // replace(/^legacy \.skp parse failed: /, ""): only at the start, once
    why.strip_prefix("legacy .skp parse failed: ").unwrap_or(why).to_string()
}

/// lengthText(mm, units): a length in millimetres as its file's units write it. `units` is the file's units name
/// (`units ?? ""`, lower-cased). Where the name isn't plain ASCII, JavaScript's toLowerCase may differ from Rust's,
/// so the TypeScript reads it.
pub fn length_text(mm: f64, units: Option<&str>) -> Result<String, String> {
    let units = units.unwrap_or("");
    if !units.is_ascii() {
        return Err(rodeo_format::wasm::to_typescript("the units' name is not plain ASCII"));
    }
    let u = units.to_ascii_lowercase();
    // round(v, places): String(Math.round(v * 10 ** places) / 10 ** places)
    let round = |v: f64, places: f64| -> String {
        let p = js::pow(10.0, places);
        js::num_to_string(js::round(v * p) / p)
    };
    if u.starts_with("inch") {
        return Ok(format!("{}\"", round(mm / 25.4, 2.0)));
    }
    if u.starts_with("feet") || u.starts_with("foot") {
        return Ok(format!("{}'", round(mm / 304.8, 2.0)));
    }
    if u.starts_with("yard") {
        return Ok(format!("{}yd", round(mm / 914.4, 2.0)));
    }
    if u.starts_with("centim") {
        return Ok(format!("{}cm", round(mm / 10.0, 1.0)));
    }
    if u.starts_with("met") {
        return Ok(format!("{}m", round(mm / 1000.0, 3.0)));
    }
    // millim..., an empty name, and any other name all give millimetres to one place
    Ok(round(mm, 1.0))
}
