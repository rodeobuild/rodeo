//! model.ts's paletteTable (op 504) step for step: the drawing's colours as archicad.wasm takes them, [index, r, g, b] for each
//! colour whose CSS text starts with `#` and six hex digits (`/^#([0-9a-f]{6})/i`), in the order given. The input is the colours
//! as {index, css}, as the TypeScript's doc.colors() gives them.

use rodeo_format::Value;

fn hex(b: u8) -> f64 {
    match b {
        b'0'..=b'9' => (b - b'0') as f64,
        b'a'..=b'f' => (b - b'a' + 10) as f64,
        _ => (b - b'A' + 10) as f64,
    }
}

pub fn palette_table(colours: &Value) -> Result<Value, String> {
    let mut out: Vec<f64> = Vec::new();
    for c in colours.as_arr().unwrap_or(&[]) {
        let index = match c.get("index") {
            Value::Num(n) => *n,
            _ => return Err(rodeo_format::wasm::to_typescript("a colour whose index is not a number")),
        };
        let css = match c.get("css") {
            Value::Str(s) => s.as_bytes(),
            _ => return Err(rodeo_format::wasm::to_typescript("a colour whose CSS text is not plain text")),
        };
        if css.len() >= 7 && css[0] == b'#' && css[1..7].iter().all(|b| b.is_ascii_hexdigit()) {
            let channel = |i: usize| hex(css[1 + 2 * i]) * 16.0 + hex(css[2 + 2 * i]);
            out.extend([index, channel(0), channel(1), channel(2)]);
        }
    }
    Ok(Value::Nums(out))
}
