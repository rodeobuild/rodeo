//! ../src/lispDxf.ts (the colour and angle maths of the CAD plug-in LISP runtime's DXF view), step for step. Operations
//! 170 to 175 of dxf.wasm: 170 parseCss([text]) (the three channels, or an empty list for no colour), 171 cssOf([index]) (the
//! "#rrggbb" text, or undefined for an index that is not 1 to 255), 172 aciOf([lower-case text]) and 173 exactAci([lower-case
//! text]) (an index, or undefined), 174 arcAngles([start, sweep] in degrees) and 175 ellipseAxes([rx, ry, start, sweep]):
//! their numbers in radians, as the TypeScript gives them.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

const TAU: f64 = 2.0 * std::f64::consts::PI;

/// AutoCAD's index colours 10 to 249 in ten-entry blocks, one block per hue (the rows of lispDxf.ts's HUE_ROWS, 24 rows of
/// ten colours, written out as their channels).
const HUE: [[u8; 3]; 240] = [
    [255, 0, 0],
    [255, 127, 127],
    [204, 0, 0],
    [204, 102, 102],
    [153, 0, 0],
    [153, 76, 76],
    [127, 0, 0],
    [127, 63, 63],
    [76, 0, 0],
    [76, 38, 38],
    [255, 63, 0],
    [255, 159, 127],
    [204, 51, 0],
    [204, 127, 102],
    [153, 38, 0],
    [153, 95, 76],
    [127, 31, 0],
    [127, 79, 63],
    [76, 23, 0],
    [76, 47, 38],
    [255, 127, 0],
    [255, 191, 127],
    [204, 102, 0],
    [204, 153, 102],
    [153, 76, 0],
    [153, 114, 76],
    [127, 63, 0],
    [127, 95, 63],
    [76, 38, 0],
    [76, 57, 38],
    [255, 191, 0],
    [255, 223, 127],
    [204, 153, 0],
    [204, 169, 102],
    [153, 115, 0],
    [153, 128, 76],
    [127, 95, 0],
    [127, 111, 63],
    [76, 56, 0],
    [76, 66, 38],
    [255, 255, 0],
    [255, 255, 127],
    [204, 204, 0],
    [204, 204, 102],
    [153, 153, 0],
    [153, 153, 76],
    [127, 127, 0],
    [127, 127, 63],
    [76, 76, 0],
    [76, 76, 38],
    [191, 255, 0],
    [223, 255, 127],
    [153, 204, 0],
    [169, 204, 102],
    [115, 153, 0],
    [128, 153, 76],
    [95, 127, 0],
    [111, 127, 63],
    [56, 76, 0],
    [66, 76, 38],
    [127, 255, 0],
    [191, 255, 127],
    [102, 204, 0],
    [153, 204, 102],
    [76, 153, 0],
    [114, 153, 76],
    [63, 127, 0],
    [95, 127, 63],
    [38, 76, 0],
    [57, 76, 38],
    [63, 255, 0],
    [159, 255, 127],
    [51, 204, 0],
    [127, 204, 102],
    [38, 153, 0],
    [95, 153, 76],
    [31, 127, 0],
    [79, 127, 63],
    [23, 76, 0],
    [47, 76, 38],
    [0, 255, 0],
    [127, 255, 127],
    [0, 204, 0],
    [102, 204, 102],
    [0, 153, 0],
    [76, 153, 76],
    [0, 127, 0],
    [63, 127, 63],
    [0, 76, 0],
    [38, 76, 38],
    [0, 255, 63],
    [127, 255, 159],
    [0, 204, 51],
    [102, 204, 127],
    [0, 153, 38],
    [76, 153, 95],
    [0, 127, 31],
    [63, 127, 79],
    [0, 76, 23],
    [38, 76, 47],
    [0, 255, 127],
    [127, 255, 191],
    [0, 204, 102],
    [102, 204, 153],
    [0, 153, 76],
    [76, 153, 114],
    [0, 127, 63],
    [63, 127, 95],
    [0, 76, 38],
    [38, 76, 57],
    [0, 255, 191],
    [127, 255, 223],
    [0, 204, 153],
    [102, 204, 169],
    [0, 153, 115],
    [76, 153, 128],
    [0, 127, 95],
    [63, 127, 111],
    [0, 76, 56],
    [38, 76, 66],
    [0, 255, 255],
    [127, 255, 255],
    [0, 204, 204],
    [102, 204, 204],
    [0, 153, 153],
    [76, 153, 153],
    [0, 127, 127],
    [63, 127, 127],
    [0, 76, 76],
    [38, 76, 76],
    [0, 191, 255],
    [127, 223, 255],
    [0, 153, 204],
    [102, 169, 204],
    [0, 115, 153],
    [76, 128, 153],
    [0, 95, 127],
    [63, 111, 127],
    [0, 56, 76],
    [38, 66, 76],
    [0, 127, 255],
    [127, 191, 255],
    [0, 102, 204],
    [102, 153, 204],
    [0, 76, 153],
    [76, 114, 153],
    [0, 63, 127],
    [63, 95, 127],
    [0, 38, 76],
    [38, 57, 76],
    [0, 63, 255],
    [127, 159, 255],
    [0, 51, 204],
    [102, 127, 204],
    [0, 38, 153],
    [76, 95, 153],
    [0, 31, 127],
    [63, 79, 127],
    [0, 23, 76],
    [38, 47, 76],
    [0, 0, 255],
    [127, 127, 255],
    [0, 0, 204],
    [102, 102, 204],
    [0, 0, 153],
    [76, 76, 153],
    [0, 0, 127],
    [63, 63, 127],
    [0, 0, 76],
    [38, 38, 76],
    [63, 0, 255],
    [159, 127, 255],
    [51, 0, 204],
    [127, 102, 204],
    [38, 0, 153],
    [95, 76, 153],
    [31, 0, 127],
    [79, 63, 127],
    [23, 0, 76],
    [47, 38, 76],
    [127, 0, 255],
    [191, 127, 255],
    [102, 0, 204],
    [153, 102, 204],
    [76, 0, 153],
    [114, 76, 153],
    [63, 0, 127],
    [95, 63, 127],
    [38, 0, 76],
    [57, 38, 76],
    [191, 0, 255],
    [223, 127, 255],
    [153, 0, 204],
    [169, 102, 204],
    [115, 0, 153],
    [128, 76, 153],
    [95, 0, 127],
    [111, 63, 127],
    [56, 0, 76],
    [66, 38, 76],
    [255, 0, 255],
    [255, 127, 255],
    [204, 0, 204],
    [204, 102, 204],
    [153, 0, 153],
    [153, 76, 153],
    [127, 0, 127],
    [127, 63, 127],
    [76, 0, 76],
    [76, 38, 76],
    [255, 0, 191],
    [255, 127, 223],
    [204, 0, 153],
    [204, 102, 169],
    [153, 0, 115],
    [153, 76, 128],
    [127, 0, 95],
    [127, 63, 111],
    [76, 0, 56],
    [76, 38, 66],
    [255, 0, 127],
    [255, 127, 191],
    [204, 0, 102],
    [204, 102, 153],
    [153, 0, 76],
    [153, 76, 114],
    [127, 0, 63],
    [127, 63, 95],
    [76, 0, 38],
    [76, 38, 57],
    [255, 0, 63],
    [255, 127, 159],
    [204, 0, 51],
    [204, 102, 127],
    [153, 0, 38],
    [153, 76, 95],
    [127, 0, 31],
    [127, 63, 79],
    [76, 0, 23],
    [76, 38, 47],
];

/// The index table, 1 to 255 (index 0 unused), as lispDxf.ts's ACI builds it.
fn aci_table() -> [[u8; 3]; 256] {
    let mut t = [[0u8; 3]; 256];
    t[1] = [255, 0, 0];
    t[2] = [255, 255, 0];
    t[3] = [0, 255, 0];
    t[4] = [0, 255, 255];
    t[5] = [0, 0, 255];
    t[6] = [255, 0, 255];
    t[7] = [0, 0, 0];
    t[8] = [65, 65, 65];
    t[9] = [128, 128, 128];
    for (k, row) in HUE.chunks(10).enumerate() {
        for (j, c) in row.iter().enumerate() {
            t[10 + 10 * k + j] = *c;
        }
    }
    for (j, g) in [51u8, 80, 105, 130, 190, 255].iter().enumerate() {
        t[250 + j] = [*g, *g, *g];
    }
    t
}

fn hex_digit(b: u8) -> Option<u32> {
    (b as char).to_digit(16)
}

/// parseCssTs: "#rrggbb" or "#rgb" in any case; None for any other text.
fn parse_css(s: &str) -> Option<[f64; 3]> {
    let b = s.as_bytes();
    if b.first() != Some(&b'#') {
        return None;
    }
    let digits = &b[1..];
    if digits.iter().any(|&c| hex_digit(c).is_none()) {
        return None;
    }
    match digits.len() {
        6 => {
            let n = u32::from_str_radix(&s[1..], 16).ok()?;
            Some([((n >> 16) & 255) as f64, ((n >> 8) & 255) as f64, (n & 255) as f64])
        }
        3 => {
            // each digit doubled: parseInt("dd", 16) is 17 times the digit
            let v = |c: u8| (hex_digit(c).unwrap_or(0) * 17) as f64;
            Some([v(digits[0]), v(digits[1]), v(digits[2])])
        }
        _ => None,
    }
}

/// #rrggbb with each channel in two lower-case digits (the TypeScript's hex).
fn hex(c: [f64; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0] as u32, c[1] as u32, c[2] as u32)
}

/// cssOfTs: an index that is a whole number from 1 to 255, else None.
fn css_of(x: f64) -> Option<String> {
    if !x.is_finite() || x.fract() != 0.0 || x < 1.0 || x > 255.0 {
        return None;
    }
    let t = aci_table();
    let c = t[x as usize];
    Some(hex([c[0] as f64, c[1] as f64, c[2] as f64]))
}

/// aciOfTs on a lower-case colour: #ffffff is 7, else the nearest index (the first of the nearest, as TypeScript takes it).
fn aci_of(lower: &str) -> Option<f64> {
    let c = parse_css(lower)?;
    if c[0] == 255.0 && c[1] == 255.0 && c[2] == 255.0 {
        return Some(7.0);
    }
    let t = aci_table();
    let mut best = 1.0;
    let mut best_d = f64::INFINITY;
    for i in 1..=255usize {
        let k = t[i];
        let d = (k[0] as f64 - c[0]).powi(2) + (k[1] as f64 - c[1]).powi(2) + (k[2] as f64 - c[2]).powi(2);
        if d < best_d {
            best_d = d;
            best = i as f64;
        }
    }
    Some(best)
}

/// exactAciTs on a lower-case colour: the index equal to it, 7 for white, else None.
fn exact_aci(lower: &str) -> Option<f64> {
    let parsed = parse_css(lower)?;
    let want = hex(parsed);
    if want == "#ffffff" {
        return Some(7.0);
    }
    let t = aci_table();
    for i in 1..=255usize {
        let k = t[i];
        if hex([k[0] as f64, k[1] as f64, k[2] as f64]) == want {
            return Some(i as f64);
        }
    }
    None
}

fn rad_of(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

fn norm_rad(r: f64) -> f64 {
    (js::rem(r, TAU) + TAU) % TAU
}

/// arcAnglesTs: the start and end, counter-clockwise from the start, in radians.
fn arc_angles(start_deg: f64, sweep_deg: f64) -> [f64; 2] {
    let s = rad_of(start_deg);
    let sw = rad_of(sweep_deg);
    let from = if sw < 0.0 { s + sw } else { s };
    let to = if sw < 0.0 { s } else { s + sw };
    [norm_rad(from), norm_rad(to)]
}

/// ellipseAxesTs: the major axis (the longer radius), its ratio, and the parameters from the major axis.
fn ellipse_axes(rx: f64, ry: f64, start_deg: f64, sweep_deg: f64) -> [f64; 5] {
    let full = sweep_deg.abs() >= 360.0 - 1e-9;
    let wide = rx >= ry;
    let major = if wide { [rx, 0.0] } else { [0.0, ry] };
    let ratio = if wide {
        if rx == 0.0 { 1.0 } else { ry / rx }
    } else if ry == 0.0 {
        1.0
    } else {
        rx / ry
    };
    if full {
        return [major[0], major[1], ratio, 0.0, TAU];
    }
    let a = rad_of(start_deg) + if wide { 0.0 } else { -std::f64::consts::PI / 2.0 };
    let span = rad_of(sweep_deg);
    let from = if span < 0.0 { a + span } else { a };
    let to = if span < 0.0 { a } else { a + span };
    [major[0], major[1], ratio, norm_rad(from), norm_rad(to)]
}

fn text(v: &Value) -> Result<&str, String> {
    match v {
        Value::Str(s) => Ok(s.as_str()),
        _ => Err(wasm::to_typescript("a colour that is not text")),
    }
}

fn nums(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err(wasm::to_typescript("numbers that are not a Float64Array")),
    }
}

/// The module's operations 170 to 175 (dxf.wasm's dispatcher sends these here).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        170 => Ok(match parse_css(text(input.at(0))?) {
            Some(c) => Value::F64s(c.to_vec()),
            None => Value::F64s(vec![]),
        }),
        171 => {
            let x = nums(input.at(0))?.first().copied().unwrap_or(f64::NAN);
            Ok(match css_of(x) {
                Some(s) => Value::Str(s),
                None => Value::Undefined,
            })
        }
        172 => Ok(aci_of(text(input.at(0))?).map_or(Value::Undefined, Value::Num)),
        173 => Ok(exact_aci(text(input.at(0))?).map_or(Value::Undefined, Value::Num)),
        174 => {
            let n = nums(input.at(0))?;
            if n.len() != 2 {
                return Err(wasm::to_typescript("a start and a sweep"));
            }
            Ok(Value::F64s(arc_angles(n[0], n[1]).to_vec()))
        }
        175 => {
            let n = nums(input.at(0))?;
            if n.len() != 4 {
                return Err(wasm::to_typescript("two radii, a start and a sweep"));
            }
            Ok(Value::F64s(ellipse_axes(n[0], n[1], n[2], n[3]).to_vec()))
        }
        _ => Err(format!("no operation {op} in lispDxf")),
    }
}
