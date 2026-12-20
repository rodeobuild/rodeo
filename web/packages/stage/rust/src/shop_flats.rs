//! shop/flats.ts's flatParts, platformParts, legPositions, joistCount and sheetPieces, step for step (the same float
//! operations in the same order as the TypeScript bodies, which still run without stage.wasm as flatPartsTs and so on):
//! module 52, ops 5205 to 5209. flatParts and platformParts give each part's cut list in one call, with the helpers
//! they use (the sheets a panel needs, the legs' places, the joists) done here too.
//!
//! The stock's, skin's and lid's material names are words, so the TypeScript gives them in the input (its stockText and
//! "lauan N mm" / "plywood N mm"), and the parts come back as the objects the TypeScript makes, keys in order. A Set or
//! Map of numbers is a list here, a number matching an entry when it is equal to it (NaN to NaN, as a Map has it).
//!
//! Input to flatParts (5205): {hollywood (1 or 0), widthMm, heightMm, thickMm, faceMm, toggleMaxMm (resolved by the
//! TypeScript), material, skin (1 or 0), skinMaterial}. platformParts (5206): {widthMm, depthMm, standMm, joistMaxMm,
//! lidThickMm, frameThickMm, frameFaceMm, grid (1 or 0), frameMaterial, legMaterial, lidMaterial}. legPositions (5207):
//! [grid (1 or 0), depth, joists]. joistCount (5208): [depth, max]. sheetPieces (5209): [width, height]; it gives
//! [width, length] for each piece, flat.

use rodeo_format::js;
use rodeo_format::Value;

const SHEET_WIDTH: f64 = 1219.0;
const SHEET_LENGTH: f64 = 2438.0;
/** a Hollywood flat wider than this gets a centre stile */
const CENTRE_STILE_OVER: f64 = 1219.0;
/** a platform with a stand over this high has braces */
const BRACE_OVER: f64 = 600.0;
/** the legs are at most this far apart (2438 mm, 8 ft) */
const LEG_SPAN_MAX: f64 = 2438.0;

/** Two numbers the same as a Map or Set keys them: equal, or both NaN. */
fn same(a: f64, b: f64) -> bool {
    a == b || (a.is_nan() && b.is_nan())
}

/** line (flats.ts): a stock line when it has pieces and a length, its length rounded. */
fn line(out: &mut Vec<Value>, mark: &str, name: &'static str, material: &str, length: f64, qty: f64) {
    if qty > 0.0 && length > 0.0 {
        out.push(
            Value::obj()
                .set("mark", mark)
                .set("name", name)
                .set("material", material)
                .set("lengthMm", js::round(length))
                .set("qty", qty)
                .into(),
        );
    }
}

/** sheetPieces: the sheets a w x h panel needs, as [width, length] (flats.ts's sheetPieces). */
fn sheet_pieces(w: f64, h: f64) -> Vec<(f64, f64)> {
    if !(w > 0.0 && h > 0.0 && w.is_finite() && h.is_finite()) {
        return Vec::new();
    }
    let fits = |a: f64, b: f64| a <= SHEET_WIDTH && b <= SHEET_LENGTH;
    if fits(w, h) || fits(h, w) {
        return vec![(w, h)];
    }
    let mut out: Vec<(f64, f64)> = Vec::new();
    let mut x = 0.0;
    while x < w {
        let mut y = 0.0;
        while y < h {
            out.push((js::min(SHEET_WIDTH, w - x), js::min(SHEET_LENGTH, h - y)));
            y += SHEET_LENGTH;
        }
        x += SHEET_WIDTH;
    }
    out
}

/** sheetLines (flats.ts): a panel's sheets, one line per size; the marks number the sizes when there are several. */
fn sheet_lines(out: &mut Vec<Value>, mark: &str, name: &'static str, material: &str, w: f64, h: f64) {
    // (width, length, count) per size, in the order first met
    let mut sizes: Vec<(f64, f64, f64)> = Vec::new();
    for (pw, pl) in sheet_pieces(w, h) {
        let rw = js::round(pw);
        let rl = js::round(pl);
        match sizes.iter_mut().find(|s| same(s.0, rw) && same(s.1, rl)) {
            Some(s) => s.2 += 1.0,
            None => sizes.push((rw, rl, 1.0)),
        }
    }
    let many = sizes.len() > 1;
    for (n, s) in sizes.iter().enumerate() {
        let m = if many { format!("{}{}", mark, n + 1) } else { mark.to_string() };
        out.push(
            Value::obj()
                .set("mark", m)
                .set("name", name)
                .set("material", material)
                .set("lengthMm", s.1)
                .set("widthMm", s.0)
                .set("qty", s.2)
                .into(),
        );
    }
}

/** togglesIn (flats.ts): the toggles that keep the clear height's spaces at most `max` apart. */
fn toggles_in(clear: f64, max: f64) -> f64 {
    js::max(0.0, (clear / max).ceil() - 1.0)
}

/** joistCount (flats.ts): the joists between the long rails, spaced at most `max` apart along the depth. */
fn joist_count(depth: f64, max: f64) -> f64 {
    js::max(0.0, (depth / max).ceil() - 1.0)
}

/** Adds `v` to a list of numbers unless one is the same already (a Set's add). */
fn add_once(list: &mut Vec<f64>, v: f64) {
    if !list.iter().any(|&a| same(a, v)) {
        list.push(v);
    }
}

/** legPositions (flats.ts): where the legs stand along a long rail, from its front end, sorted, each place once. */
fn leg_positions(grid: bool, depth: f64, joists: f64) -> Vec<f64> {
    if !(depth > 0.0) || !depth.is_finite() {
        return Vec::new();
    }
    let joists = if joists.is_finite() { joists } else { 0.0 };
    let mut at: Vec<f64> = Vec::new();
    add_once(&mut at, 0.0);
    add_once(&mut at, depth);
    let spans = js::max(1.0, (depth / LEG_SPAN_MAX).ceil());
    let mut k = 1.0;
    while k < spans {
        add_once(&mut at, (depth * k) / spans);
        k += 1.0;
    }
    if grid {
        let mut k = 1.0;
        while k <= joists {
            add_once(&mut at, (depth * k) / (joists + 1.0));
            k += 1.0;
        }
    }
    js::sort_by(&mut at, |a, b| a - b);
    at
}

/** flatParts (flats.ts): a flat's cut list, Hollywood (stock on edge) or Broadway (stock flat). */
fn flat_parts(i: &Value) -> Vec<Value> {
    let num = |k: &str| i.get(k).as_f64().unwrap_or(f64::NAN);
    let hollywood = i.get("hollywood").as_f64() == Some(1.0);
    let skin = i.get("skin").as_f64() == Some(1.0);
    let w = num("widthMm");
    let h = num("heightMm");
    let t = num("thickMm");
    let f = num("faceMm");
    let max = num("toggleMaxMm");
    let material = i.get("material").as_str().unwrap_or("").to_string();
    let skin_material = i.get("skinMaterial").as_str().unwrap_or("").to_string();
    let mut out: Vec<Value> = Vec::new();
    if hollywood {
        let clear = h - 2.0 * t;
        let toggles = toggles_in(clear, max);
        line(&mut out, "S", "Stile", &material, h, 2.0);
        line(&mut out, "R", "Rail", &material, w - 2.0 * t, 2.0);
        line(&mut out, "T", "Toggle", &material, w - 2.0 * t, toggles);
        if w > CENTRE_STILE_OVER {
            line(&mut out, "C", "Centre stile piece", &material, (clear - toggles * t) / (toggles + 1.0), toggles + 1.0);
        }
    } else {
        let clear = h - 2.0 * f;
        line(&mut out, "R", "Rail", &material, w, 2.0);
        line(&mut out, "S", "Stile", &material, clear, 2.0);
        line(&mut out, "T", "Toggle", &material, w - 2.0 * f, toggles_in(clear, max));
        line(&mut out, "B", "Corner block", &material, f, 4.0);
    }
    if skin {
        sheet_lines(&mut out, "K", "Skin sheet", &skin_material, w, h);
    }
    out
}

/** platformParts (flats.ts): a platform's cut list, the rails and joists, the lid, the legs and the braces. */
fn platform_parts(i: &Value) -> Vec<Value> {
    let num = |k: &str| i.get(k).as_f64().unwrap_or(f64::NAN);
    let s = |k: &str| i.get(k).as_str().unwrap_or("").to_string();
    let w = num("widthMm");
    let d = num("depthMm");
    let stand = num("standMm");
    let lid = num("lidThickMm");
    let frame_t = num("frameThickMm");
    let frame_f = num("frameFaceMm");
    let grid = i.get("grid").as_f64() == Some(1.0);
    let frame = s("frameMaterial");
    let legs = s("legMaterial");
    let lid_material = s("lidMaterial");
    let leg_len = stand - lid - frame_f;
    let joists = joist_count(d, num("joistMaxMm"));
    let across = w - 2.0 * frame_t;
    let mut out: Vec<Value> = Vec::new();
    line(&mut out, "LR", "Long rail", &frame, d, 2.0);
    line(&mut out, "ER", "End rail", &frame, across, 2.0);
    line(&mut out, "J", "Joist", &frame, across, joists);
    sheet_lines(&mut out, "LID", "Lid sheet", &lid_material, w, d);
    let at = leg_positions(grid, d, joists);
    line(&mut out, "L", "Leg", &legs, leg_len, 2.0 * at.len() as f64);
    if stand > BRACE_OVER {
        // one entry per brace length, two of each, in the order first met (a Map's)
        let mut lengths: Vec<(f64, f64)> = Vec::new();
        for k in 1..at.len() {
            let len = js::round(js::hypot(&[at[k] - at[k - 1], leg_len]));
            match lengths.iter_mut().find(|l| same(l.0, len)) {
                Some(l) => l.1 += 2.0,
                None => lengths.push((len, 2.0)),
            }
        }
        for (len, qty) in lengths {
            line(&mut out, "B", "Diagonal brace", &legs, len, qty);
        }
    }
    out
}

/** The module's operations of this file: called by lib.rs for the ops 5205 to 5209. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let arg = input.at(0);
    match own {
        5 => Ok(Value::Arr(flat_parts(arg))),
        6 => Ok(Value::Arr(platform_parts(arg))),
        7 => {
            let f = arg.nums().ok_or_else(|| "the leg inputs are numbers".to_string())?;
            let grid = f.first().copied().unwrap_or(f64::NAN) == 1.0;
            let depth = f.get(1).copied().unwrap_or(f64::NAN);
            let joists = f.get(2).copied().unwrap_or(f64::NAN);
            Ok(Value::F64s(leg_positions(grid, depth, joists)))
        }
        8 => {
            let f = arg.nums().ok_or_else(|| "the joist inputs are numbers".to_string())?;
            let depth = f.first().copied().unwrap_or(f64::NAN);
            let max = f.get(1).copied().unwrap_or(f64::NAN);
            Ok(Value::Num(joist_count(depth, max)))
        }
        9 => {
            let f = arg.nums().ok_or_else(|| "the sheet inputs are numbers".to_string())?;
            let w = f.first().copied().unwrap_or(f64::NAN);
            let h = f.get(1).copied().unwrap_or(f64::NAN);
            let flat: Vec<f64> = sheet_pieces(w, h).into_iter().flat_map(|(a, b)| [a, b]).collect();
            Ok(Value::F64s(flat))
        }
        _ => Err(format!("no operation {own} in shopFlats")),
    }
}
