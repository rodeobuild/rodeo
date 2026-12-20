//! paint.ts for the reader: a layer's fill (a solid colour SoCo, a gradient GdFl, a pattern PtFl, or a shape's fill in
//! 'vscg') and a shape's stroke ('vstk'), each as the TypeScript returns it.

use crate::descriptor::{block_of, get, is_true, number_of, trim_nuls, Desc, DV};
use crate::reader::{info_get, Info};
use rodeo_format::{js, Obj, Value};

fn clamp(x: f64) -> f64 {
    js::min(255.0, js::max(0.0, x))
}

/// rgbOf: an RGB colour's Rd, Grn and Bl, or a grey's Gry, each clamped to 0 to 255.
fn rgb_of(v: Option<&DV>) -> Option<[f64; 3]> {
    let m = match v {
        Some(DV::Map(m)) => m,
        _ => return None,
    };
    if let Some(g) = number_of(get(m, "Gry ")) {
        let c = clamp(g);
        return Some([c, c, c]);
    }
    match (number_of(get(m, "Rd  ")), number_of(get(m, "Grn ")), number_of(get(m, "Bl  "))) {
        (Some(r), Some(g), Some(b)) => Some([clamp(r), clamp(g), clamp(b)]),
        _ => None,
    }
}

fn rgb_value(c: [f64; 3]) -> Value {
    Value::Nums(c.to_vec())
}

/// interpolate: the value at x of points sorted by position, linear between the two around it (the end values outside).
fn interpolate(points: &[(f64, f64)], x: f64) -> f64 {
    if points.is_empty() {
        return 0.0;
    }
    if x <= points[0].0 {
        return points[0].1;
    }
    for i in 1..points.len() {
        let a = points[i - 1];
        let b = points[i];
        if x <= b.0 {
            return if b.0 == a.0 { b.1 } else { a.1 + ((b.1 - a.1) * (x - a.0)) / (b.0 - a.0) };
        }
    }
    points[points.len() - 1].1
}

struct Stop {
    at: f64,
    rgb: [f64; 3],
    opacity: f64,
    midpoint: f64,
}

/// stopsOf: each colour stop with the opacity at its place, and each opacity stop with the colour there, in order.
fn stops_of(clrs: &[DV], trns: &[DV]) -> Vec<Stop> {
    // (at, rgb, midpoint)
    let mut colours: Vec<(f64, [f64; 3], f64)> = Vec::new();
    for c in clrs {
        let m = match c {
            DV::Map(m) => m,
            _ => continue,
        };
        let rgb = rgb_of(get(m, "Clr "));
        let at = number_of(get(m, "Lctn"));
        if let (Some(rgb), Some(at)) = (rgb, at) {
            colours.push((at / 4096.0, rgb, number_of(get(m, "Mdpn")).unwrap_or(50.0) / 100.0));
        }
    }
    let mut opacities: Vec<(f64, f64)> = Vec::new();
    for t in trns {
        let m = match t {
            DV::Map(m) => m,
            _ => continue,
        };
        let at = number_of(get(m, "Lctn"));
        let opct = number_of(get(m, "Opct"));
        if let (Some(at), Some(opct)) = (at, opct) {
            opacities.push((at / 4096.0, js::min(1.0, js::max(0.0, opct / 100.0))));
        }
    }
    js::sort_by(&mut colours, |a, b| a.0 - b.0);
    js::sort_by(&mut opacities, |a, b| a.0 - b.0);
    if colours.is_empty() {
        return Vec::new();
    }
    // the positions, each once (a Set in order of first appearance), then in order
    let mut positions: Vec<f64> = Vec::new();
    for at in colours.iter().map(|c| c.0).chain(opacities.iter().map(|o| o.0)) {
        if !positions.iter().any(|p| *p == at) {
            positions.push(at);
        }
    }
    js::sort_by(&mut positions, |a, b| a - b);
    let reds: Vec<(f64, f64)> = colours.iter().map(|c| (c.0, c.1[0])).collect();
    let greens: Vec<(f64, f64)> = colours.iter().map(|c| (c.0, c.1[1])).collect();
    let blues: Vec<(f64, f64)> = colours.iter().map(|c| (c.0, c.1[2])).collect();
    let ops: Vec<(f64, f64)> = opacities.clone();
    positions
        .into_iter()
        .map(|at| {
            let own = colours.iter().find(|c| c.0 == at);
            Stop {
                at,
                rgb: [interpolate(&reds, at), interpolate(&greens, at), interpolate(&blues, at)],
                opacity: if ops.is_empty() { 1.0 } else { interpolate(&ops, at) },
                midpoint: own.map_or(0.5, |c| c.2),
            }
        })
        .collect()
}

fn stop_value(s: &Stop) -> Value {
    Obj::new().set("at", s.at).set("rgb", rgb_value(s.rgb)).set("opacity", s.opacity).set("midpoint", s.midpoint).into()
}

/// gradientOf: a gradient fill's settings from its GdFl block, or None when they cannot be read.
fn gradient_of(d: &Desc) -> Option<Value> {
    let grad = match get(d, "Grad") {
        Some(DV::Map(g)) => g,
        _ => return None,
    };
    let empty: Vec<DV> = Vec::new();
    let clrs: &[DV] = match get(grad, "Clrs") {
        Some(DV::List(l)) => l,
        _ => &empty,
    };
    let trns: &[DV] = match get(grad, "Trns") {
        Some(DV::List(l)) => l,
        _ => &empty,
    };
    let stops = stops_of(clrs, trns);
    if stops.is_empty() {
        return None;
    }
    let (mut ox, mut oy) = (None, None);
    if let Some(DV::Map(o)) = get(d, "Ofst") {
        ox = number_of(get(o, "Hrzn"));
        oy = number_of(get(o, "Vrtc"));
    }
    let name = match get(grad, "Nm  ") {
        Some(DV::Str(s)) => trim_nuls(s).to_string(),
        _ => "Gradient".to_string(),
    };
    let radial = matches!(get(d, "Type"), Some(DV::Str(s)) if s == "Rdl ");
    let angle = number_of(get(d, "Angl")).unwrap_or(90.0);
    let scale = number_of(get(d, "Scl ")).unwrap_or(100.0);
    let reverse = is_true(get(d, "Rvrs"));
    Some(
        Obj::new()
            .set("name", name)
            .set("radial", radial)
            .set("angle", angle)
            .set("scale", scale)
            .set("offset", Obj::new().set("x", ox.unwrap_or(0.0)).set("y", oy.unwrap_or(0.0)))
            .set("reverse", reverse)
            .set("stops", Value::Arr(stops.iter().map(stop_value).collect()))
            .into(),
    )
}

fn solid(rgb: [f64; 3]) -> Value {
    Obj::new().set("kind", "solid").set("rgb", rgb_value(rgb)).into()
}

fn gradient(g: Value) -> Value {
    Obj::new().set("kind", "gradient").set("gradient", g).into()
}

fn pattern() -> Value {
    Obj::new().set("kind", "pattern").into()
}

fn paint_inner(info: &Info) -> Result<Option<Value>, String> {
    if let Some(solid_block) = info_get(info, "SoCo") {
        let d = block_of(solid_block)?;
        return Ok(rgb_of(get(&d, "Clr ")).map(solid));
    }
    if let Some(grad) = info_get(info, "GdFl") {
        let d = block_of(grad)?;
        return Ok(gradient_of(&d).map(gradient));
    }
    if info_get(info, "PtFl").is_some() {
        return Ok(Some(pattern()));
    }
    // a shape's fill is its vector content (vscg): the content's key (SoCo, GdFl or PtFl) then its block
    if let Some(content) = info_get(info, "vscg") {
        if content.len() > 4 {
            let key: String = content[..4].iter().map(|&b| b as char).collect();
            let body = &content[4..];
            if key == "SoCo" {
                let d = block_of(body)?;
                return Ok(rgb_of(get(&d, "Clr ")).map(solid));
            }
            if key == "GdFl" {
                let d = block_of(body)?;
                return Ok(gradient_of(&d).map(gradient));
            }
            if key == "PtFl" {
                return Ok(Some(pattern()));
            }
        }
    }
    Ok(None)
}

/// paintOf: a layer's fill from its SoCo, GdFl or PtFl block, by which it has; None when it has none or it cannot be read.
pub fn paint_of(info: &Info) -> Option<Value> {
    paint_inner(info).unwrap_or(None)
}

/// strokeOf: a shape's stroke from its vstk block, or None when it has none or it cannot be read.
pub fn stroke_of(data: Option<&[u8]>) -> Option<Value> {
    let d = block_of(data?).ok()?;
    let width = number_of(get(&d, "strokeStyleLineWidth")).unwrap_or(1.0);
    let rgb = match get(&d, "strokeStyleContent") {
        Some(DV::Map(c)) => rgb_of(get(c, "Clr ")),
        _ => None,
    };
    let opacity = js::min(1.0, js::max(0.0, number_of(get(&d, "strokeStyleOpacity")).unwrap_or(100.0) / 100.0));
    let mut o = Obj::new().set("enabled", is_true(get(&d, "strokeEnabled"))).set("width", width);
    if let Some(c) = rgb {
        o = o.set("rgb", rgb_value(c));
    }
    Some(o.set("opacity", opacity).into())
}

/// fillEnabledOf: whether a shape's vstk block says it is filled (fillEnabled; filled when there is no such key or no block).
pub fn fill_enabled_of(data: Option<&[u8]>) -> bool {
    match data {
        None => true,
        Some(b) => match block_of(b) {
            Ok(d) => !matches!(get(&d, "fillEnabled"), Some(DV::Bool(false))),
            Err(_) => true,
        },
    }
}
