//! build.ts's other elements in Rust, one operation each (from 605): slabs and floors (5). Each takes [where, spec, name,
//! base] (the element's name or null, and the name the output gives it when it has none) and gives { used, events }: the
//! fields read, and the events the TypeScript replays onto its output (walls.rs has the events).

use crate::build::{ccw_loop, circle, is_num, is_simple, nums_n, signed_area, tidy, P};
use crate::solids::{fmt, loft, mesh_of, polygon_of, prism_of, rect_around, Rd, Shape, Unit};
use crate::walls::{clamp, door_in, fbox, fprofile, lit, meet, padd, part, path_of, path_rules, pdist, pdot, pleft, pmul, pp, psub, punit, run_piece, tx, wall_runs, window_in, Cur, Em, FlatFields, Fields, Frame, Hole, Pc, Txt};
use rodeo_format::js;
use rodeo_format::Value;

type V3 = [f64; 3];

/// out.own(base): the element's own name, or the next of base.
fn own(em: &mut Em, name: Option<&str>, base: &str) -> Txt {
    match name {
        Some(n) => lit(n),
        None => em.next(base.to_string()),
    }
}

/// The reply: the fields read, and the events.
fn finish(mut em: Em, rd: &Rd) -> Value {
    let used: Vec<&'static str> = rd.used.iter().skip(1).copied().collect();
    em.reply(&used)
}

/// The inputs every element here takes: where, spec, the element's name (or null), and the base name.
fn inputs<'a>(input: &'a Value) -> Result<(&'a str, &'a Value, Option<&'a str>, &'a str), String> {
    let wh = input.at(0).as_str().ok_or("the element's name is a string")?;
    let spec = input.at(1);
    let name = input.at(2).as_str();
    let base = input.at(3).as_str().ok_or("the base name is a string")?;
    Ok((wh, spec, name, base))
}

/// buildSlab: a slab (or a floor) of a polygon, its top and thickness.
fn slab(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let outline = polygon_of(&mut rd, "outline")?;
    let top = rd.num("top", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let thickness = rd.num("thickness", Some(200.0), 1.0, 10_000.0, Unit::Mm)?;
    let color = rd.color("color", "#cfc8bb")?;
    let shape = prism_of(&outline, top - thickness, top);
    let n = own(&mut em, name, base);
    em.add("Floors", n, &color, shape, None, None);
    Ok(finish(em, &rd))
}

/// The slab on the fast lane (op 605 with flat input; build.ts's slabFlat writes it): the name (text, 0 for none), the
/// outline (its point count, then each point's x and y), top and thickness (NaN absent), the colour (text, 0 for none),
/// then floor (1 for a floor, 0 for a slab). The same rules as slab() on the numbers; false where the input is not as
/// written or a value would fail (the TypeScript then runs the general call, which makes the message).
pub(crate) fn slab_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    let Some(&total) = input.first() else { return false };
    let Some(body) = input.get(1..).and_then(|b| b.get(..total as usize)) else { return false };
    let mut c = Cur::new(body);
    let Some(name) = c.text() else { return false };
    let Some(n) = c.count() else { return false };
    let mut raw: Vec<P> = Vec::with_capacity(n);
    for _ in 0..n {
        let (Some(x), Some(y)) = (c.num(), c.num()) else { return false };
        raw.push(P { x, y });
    }
    let (Some(top_in), Some(thick_in)) = (c.num(), c.num()) else { return false };
    let Some(color_in) = c.text() else { return false };
    let Some(floor) = c.num() else { return false };
    if !c.done() {
        return false;
    }
    // Rd::num's defaults and ranges (top 0 within ±100000, thickness 200 within 1 to 10000)
    let top = if top_in.is_nan() { 0.0 } else { top_in };
    let thickness = if thick_in.is_nan() { 200.0 } else { thick_in };
    if !(-100_000.0..=100_000.0).contains(&top) || !(1.0..=10_000.0).contains(&thickness) {
        return false;
    }
    let Some(color) = color_text(color_in, "#cfc8bb") else { return false };
    // polygon_of: at least three distinct corners, not crossing itself, counter-clockwise
    let poly = tidy(&raw, 0.5);
    if poly.len() < 3 || !is_simple(&poly) {
        return false;
    }
    let outline = ccw_loop(&poly);
    let mut em = Em::new();
    let label = match name {
        Some(s) => lit(&s),
        None => em.next(if floor == 1.0 { "Floor" } else { "Slab" }),
    };
    em.add("Floors", label, &color, prism_of(&outline, top - thickness, top), None, None);
    let used = ["outline", "top", "thickness", "color"];
    out.extend(em.flat(&used));
    true
}


/// build.ts's toward(deg): the unit direction a compass angle points to (degrees, as the TypeScript reads them).
fn toward(deg: f64) -> P {
    let r = (deg * std::f64::consts::PI) / 180.0;
    pp(js::cos(r), js::sin(r))
}

/// buildOpening: a standalone window or door, placed by at and facing (or angle), or by a and b.
fn opening(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    opening_core(&mut rd, &mut em, name, base_name)?;
    Ok(finish(em, &rd))
}

/// The opening's reads and build, over its fields (Rd, or the flat spec of the fast lane).
fn opening_core<Q: Fields>(rd: &mut Q, em: &mut Em, name: Option<&str>, base_name: &str) -> Result<(), String> {
    let door = base_name == "Door";
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let t = rd.num("wallThickness", Some(300.0), 20.0, 3000.0, Unit::Mm)?;
    let line = rd.pick("line", &["outer", "centre", "center"], "outer")?;
    let h = rd.num("height", Some(if door { 2100.0 } else { 1200.0 }), 100.0, 50_000.0, Unit::Mm)?;
    let sill = rd.num("sill", Some(if door { 0.0 } else { 900.0 }), 0.0, 50_000.0, Unit::Mm)?;
    let mut mid: P;
    let n_out: P;
    let w: f64;
    if rd.has("a") || rd.has("b") {
        let a = rd.pt("a")?;
        let b = rd.pt("b")?;
        if pdist(a, b) < 100.0 {
            return Err(rd.fail("a and b must be at least 100 apart"));
        }
        let d = punit(psub(b, a));
        let mut no = pp(d.y, -d.x);
        if rd.has("facing") && pdot(toward(rd.num("facing", Some(0.0), -360.0, 360.0, Unit::Deg)?), no) < 0.0 {
            no = pmul(no, -1.0);
        }
        n_out = no;
        mid = pmul(padd(a, b), 0.5);
        w = rd.num("width", Some(pdist(a, b)), 100.0, 50_000.0, Unit::Mm)?;
    } else if rd.has("at") {
        mid = rd.pt("at")?;
        n_out = if rd.has("facing") {
            toward(rd.num("facing", Some(0.0), -360.0, 360.0, Unit::Deg)?)
        } else if rd.has("angle") {
            let d = toward(rd.num("angle", Some(0.0), -360.0, 360.0, Unit::Deg)?);
            pp(d.y, -d.x)
        } else {
            return Err(rd.fail("needs facing (the direction it faces out) with at"));
        };
        w = rd.num("width", Some(if door { 900.0 } else { 1000.0 }), 100.0, 50_000.0, Unit::Mm)?;
    } else {
        return Err(rd.fail("needs at and facing, or a and b, to place it"));
    }
    if line != "outer" {
        mid = padd(mid, pmul(n_out, t / 2.0));
    }
    let label = own(em, name, base_name);
    let hole = Hole { f: Frame { o: mid, s: pleft(n_out), n: n_out, z: base + sill }, w, h, t, horn: 150.0, above: 150.0, label };
    if door {
        door_in(rd, &hole, em)
    } else {
        window_in(rd, &hole, em)
    }
}

/// The opening on the fast lane (op 606 with flat input; build.ts's openingFlat writes it): the name (text, 0 for none), the
/// door flag (1 for a door), then the fields in OPENING_KEYS order, each a value and a second number (NaN absent; a flag
/// -1 for false, else its option's index; a point's y), then the text tail: the count of colours, then each as its key's
/// index, its length and its UTF-16 units. Same answer as opening() on the numbers; false where a read would fail (the
/// TypeScript then runs the general call, which makes the message).
pub(crate) fn opening_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    let Some(&total) = input.first() else { return false };
    let Some(body) = input.get(1..).and_then(|b| b.get(..total as usize)) else { return false };
    let mut c = Cur::new(body);
    let Some(name) = c.text() else { return false };
    let Some(door) = c.num() else { return false };
    let mut vals = [[f64::NAN; 2]; 31];
    for v in vals.iter_mut() {
        let (Some(x), Some(y)) = (c.num(), c.num()) else { return false };
        *v = [x, y];
    }
    let Some(ntext) = c.count() else { return false };
    let mut texts: Vec<(usize, String)> = Vec::with_capacity(ntext);
    for _ in 0..ntext {
        let Some(k) = c.count() else { return false };
        let Some(Some(s)) = c.text() else { return false };
        texts.push((k, s));
    }
    if !c.done() {
        return false;
    }
    let mut q = FlatFields { vals, texts, door: door == 1.0, used: Vec::with_capacity(32) };
    let mut em = Em::new();
    let base_name = if q.door { "Door" } else { "Window" };
    if opening_core(&mut q, &mut em, name.as_deref(), base_name).is_err() {
        return false;
    }
    let used = std::mem::take(&mut q.used);
    out.extend(em.flat(&used));
    true
}

/// buildSteps: a flight of steps (boxes one above another), from a point, turning by an angle.
fn steps(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let at = rd.pt("at")?;
    let angle = rd.num("angle", Some(90.0), -360.0, 360.0, Unit::Deg)?;
    let width = rd.num("width", Some(1000.0), 100.0, 50_000.0, Unit::Mm)?;
    let count = rd.int("count", 3.0, 1.0, 60.0)? as usize;
    let rise = rd.num("rise", Some(170.0), 10.0, 1000.0, Unit::Mm)?;
    let going = rd.num("going", Some(280.0), 50.0, 3000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let landing = rd.num("landing", Some(0.0), 0.0, 20_000.0, Unit::Mm)?;
    let color = rd.color("color", "#bdb5a6")?;
    let label = own(&mut em, name, base_name);
    let s = StepsSpec { at, angle, width, count, rise, going, base, landing, color };
    steps_boxes(&mut em, &label, &s);
    Ok(finish(em, &rd))
}

/// The fields buildSteps reads, once read.
struct StepsSpec {
    at: P,
    angle: f64,
    width: f64,
    count: usize,
    rise: f64,
    going: f64,
    base: f64,
    landing: f64,
    color: String,
}

/// The steps' box name, " step n" (n up to 60), without the formatting machinery.
fn step_text(n: usize) -> String {
    let mut digits = [0u8; 20];
    let mut k = digits.len();
    let mut v = n;
    loop {
        k -= 1;
        digits[k] = b'0' + (v % 10) as u8;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    let mut s = String::with_capacity(24);
    s.push_str(" step ");
    s.push_str(std::str::from_utf8(&digits[k..]).unwrap_or(""));
    s
}

/// buildSteps' boxes, one above another, under the label (shared by steps() and steps_fast).
fn steps_boxes(em: &mut Em, label: &Txt, s: &StepsSpec) {
    let g = em.group(label);
    let d = toward(s.angle);
    let f = Frame { o: s.at, s: pp(d.y, -d.x), n: d, z: s.base };
    for i in 0..s.count {
        let fi = i as f64;
        let deep = if i == s.count - 1 && s.landing > 0.0 { s.landing } else { s.going };
        let shape = fbox(&f, -s.width / 2.0, s.width / 2.0, fi * s.going, fi * s.going + deep, 0.0, (fi + 1.0) * s.rise);
        let mut name = label.clone();
        name.push(Pc::S(step_text(i + 1)));
        em.add("Steps", name, &s.color, shape, Some(&g), None);
    }
}

/// The steps on the fast lane (op 607 with flat input; build.ts's stepsFlat writes it): the element's name (text, 0 for
/// none), its colour (text, 0 for none), the point (x and y), then angle, width, count, rise, going, base and landing
/// (NaN absent). The same rules as steps() on the numbers; false where the input is not as written, or a value would
/// fail (the TypeScript then runs the general call, which makes the message).
pub(crate) fn steps_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    let Some(&total) = input.first() else { return false };
    let Some(body) = input.get(1..).and_then(|b| b.get(..total as usize)) else { return false };
    let mut c = Cur::new(body);
    let Some(name) = c.text() else { return false };
    let Some(color_in) = c.text() else { return false };
    let (Some(ax), Some(ay)) = (c.num(), c.num()) else { return false };
    let mut nums = [0.0f64; 7];
    for v in nums.iter_mut() {
        let Some(x) = c.num() else { return false };
        *v = x;
    }
    if !c.done() || ax.is_nan() || ay.is_nan() {
        return false;
    }
    // Rd::num / Rd::int's defaults and ranges, as steps() reads them (a NaN is absent)
    let dflt = |x: f64, def: f64, lo: f64, hi: f64| -> Option<f64> {
        if x.is_nan() {
            Some(def)
        } else if x < lo || x > hi {
            None
        } else {
            Some(x)
        }
    };
    let Some(angle) = dflt(nums[0], 90.0, -360.0, 360.0) else { return false };
    let Some(width) = dflt(nums[1], 1000.0, 100.0, 50_000.0) else { return false };
    let count = if nums[2].is_nan() { 3.0 } else { nums[2] };
    if count.fract() != 0.0 || !(1.0..=60.0).contains(&count) {
        return false;
    }
    let Some(rise) = dflt(nums[3], 170.0, 10.0, 1000.0) else { return false };
    let Some(going) = dflt(nums[4], 280.0, 50.0, 3000.0) else { return false };
    let Some(base) = dflt(nums[5], 0.0, -100_000.0, 100_000.0) else { return false };
    let Some(landing) = dflt(nums[6], 0.0, 0.0, 20_000.0) else { return false };
    let Some(color) = color_text(color_in, "#bdb5a6") else { return false };
    let mut em = Em::new();
    let label = match name {
        Some(s) => lit(&s),
        None => em.next("Steps"),
    };
    let s = StepsSpec { at: P { x: ax, y: ay }, angle, width, count: count as usize, rise, going, base, landing, color };
    steps_boxes(&mut em, &label, &s);
    let used = ["at", "angle", "width", "count", "rise", "going", "base", "landing", "color"];
    out.extend(em.flat(&used));
    true
}

/// Rd::color on flat text: a "#rgb" or "#rrggbb" colour (any case) as lower-case "#rrggbb", `def` for none; None where it
/// is not a colour (the general call then says so).
pub(crate) fn color_text(v: Option<String>, def: &str) -> Option<String> {
    let Some(s) = v else { return Some(def.to_string()) };
    let body = s.strip_prefix('#').filter(|b| (b.len() == 3 || b.len() == 6) && b.chars().all(|c| c.is_ascii_hexdigit()))?;
    let h = body.to_ascii_lowercase();
    Some(if h.len() == 3 {
        let c: Vec<char> = h.chars().collect();
        format!("#{}{}{}{}{}{}", c[0], c[0], c[1], c[1], c[2], c[2])
    } else {
        format!("#{h}")
    })
}

/// build.ts's size for two numbers (a width and depth): one number for both, or a list of two; `def` when absent.
fn size2(rd: &mut Rd, key: &'static str, def: [f64; 2], lo: f64, hi: f64) -> Result<[f64; 2], String> {
    let v = rd.raw(key);
    if Rd::absent(v) {
        return Ok(def);
    }
    let list: Option<Vec<f64>> = match is_num(v) {
        Some(x) => Some(vec![x, x]),
        None => nums_n(v, 2),
    };
    let Some(list) = list else {
        return Err(rd.fail(&format!("{key} must be a number or a list of 2 numbers")));
    };
    if list.iter().any(|&x| x < lo || x > hi) {
        return Err(rd.fail(&format!("{key} must be between {} and {} mm", fmt(lo), fmt(hi))));
    }
    Ok([list[0], list[1]])
}

/// offsetLoop: a counter-clockwise loop with edge i moved out by dists[i] (in by a negative one), mitred; None if that folds it.
pub(crate) fn offset_loop(poly: &[P], dists: &[f64]) -> Option<Vec<P>> {
    let n = poly.len();
    let lines: Vec<(P, P)> = poly
        .iter()
        .enumerate()
        .map(|(i, &p)| {
            let d = punit(psub(poly[(i + 1) % n], p));
            (padd(p, pmul(pp(d.y, -d.x), dists[i])), d)
        })
        .collect();
    let out: Vec<P> = (0..n)
        .map(|k| {
            let a = lines[(k + n - 1) % n];
            let b = lines[k];
            meet(a.0, a.1, b.0, b.1).unwrap_or(b.0)
        })
        .collect();
    for i in 0..n {
        if pdot(psub(out[(i + 1) % n], out[i]), lines[i].1) <= 0.0 {
            return None;
        }
    }
    if is_simple(&out) && signed_area(&out) > 0.0 {
        Some(out)
    } else {
        None
    }
}

fn max_of(v: &[f64]) -> f64 {
    v.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
}

fn min_of(v: &[f64]) -> f64 {
    v.iter().cloned().fold(f64::INFINITY, f64::min)
}

/// buildChimney: a stack (from a polygon, or a rectangle at a point), its cap and the pots on it.
fn chimney(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let outline: Vec<P> = if rd.has("outline") {
        polygon_of(&mut rd, "outline")?
    } else {
        let at = rd.pt("at")?;
        let [w, d] = size2(&mut rd, "size", [600.0, 450.0], 100.0, 10_000.0)?;
        let angle = rd.num("angle", Some(0.0), -360.0, 360.0, Unit::Deg)?;
        rect_around(at, w, d, angle)
    };
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let top = rd.num("top", None, -100_000.0, 100_000.0, Unit::Mm)?;
    if top < base + 200.0 {
        return Err(rd.fail("top must be at least 200 above base"));
    }
    let color = rd.color("color", "#9a5a42")?;
    let cap = rd.boolean("cap", true)?;
    let mut pots = rd.int("pots", 1.0, 0.0, 4.0)?;
    let pot_color = rd.color("potColor", "#b0643c")?;
    let label = own(&mut em, name, base_name);
    let g = em.group(&label);
    let n = outline.len();
    em.add("Chimneys", tx(&[label.clone(), lit(" stack")]), &color, prism_of(&outline, base, top), Some(&g), None);
    if cap {
        if let Some(band) = offset_loop(&outline, &vec![50.0; n]) {
            em.add("Chimneys", tx(&[label.clone(), lit(" cap")]), &color, prism_of(&band, top - 150.0, top), Some(&g), None);
        }
    }
    if pots != 0.0 {
        // along the stack's longest side
        let mut longest = 0usize;
        for i in 0..n {
            if pdist(outline[i], outline[(i + 1) % n]) > pdist(outline[longest], outline[(longest + 1) % n]) {
                longest = i;
            }
        }
        let u = punit(psub(outline[(longest + 1) % n], outline[longest]));
        let v = pleft(u);
        let su: Vec<f64> = outline.iter().map(|&p| pdot(p, u)).collect();
        let sv: Vec<f64> = outline.iter().map(|&p| pdot(p, v)).collect();
        let lu = max_of(&su) - min_of(&su);
        let fit = 1.0_f64.max((lu / 280.0).floor());
        if pots > fit {
            let s = if fit == 1.0 { "" } else { "s" };
            em.note(lit(&format!("only {} pot{s} fit on the stack", fit as i64)));
            pots = fit;
        }
        let mu = (max_of(&su) + min_of(&su)) / 2.0;
        let mv = (max_of(&sv) + min_of(&sv)) / 2.0;
        let step = (lu / pots).min(330.0);
        let mut i = 0.0;
        while i < pots {
            let c = padd(pmul(u, mu + (i - (pots - 1.0) / 2.0) * step), pmul(v, mv));
            em.add("Chimneys", tx(&[label.clone(), lit(" pot")]), &pot_color, prism_of(&circle(c, 105.0, 12), top, top + 450.0), Some(&g), None);
            em.add("Chimneys", tx(&[label.clone(), lit(" pot")]), &pot_color, prism_of(&circle(c, 125.0, 12), top + 400.0, top + 470.0), Some(&g), None);
            i += 1.0;
        }
    }
    Ok(finish(em, &rd))
}

/// build.ts's offsetLine: a polyline moved d to its left (right when negative), mitred at its corners.
fn offset_line(path: &[P], d: f64) -> Vec<P> {
    let n = path.len();
    let dirs: Vec<P> = (0..n - 1).map(|i| punit(psub(path[i + 1], path[i]))).collect();
    (0..n)
        .map(|i| {
            let p = path[i];
            if i == 0 {
                return padd(p, pmul(pleft(dirs[0]), d));
            }
            if i == n - 1 {
                return padd(p, pmul(pleft(dirs[n - 2]), d));
            }
            let a = dirs[i - 1];
            let b = dirs[i];
            let m = if pdot(a, b) > -0.95 { meet(padd(p, pmul(pleft(a), d)), a, padd(p, pmul(pleft(b), d)), b) } else { None };
            m.unwrap_or(padd(p, pmul(pleft(b), d)))
        })
        .collect()
}

/// A surface kind's defaults (build.ts's SURFACES): colour, top, thickness, category, label and opacity.
struct Surf {
    color: &'static str,
    top: f64,
    thickness: f64,
    category: &'static str,
    label: &'static str,
    opacity: Option<f64>,
}

fn surface_def(kind: &str) -> Option<Surf> {
    let s = |color, top, thickness, category, label, opacity| Some(Surf { color, top, thickness, category, label, opacity });
    match kind {
        "ground" => s("#8c9a64", -30.0, 200.0, "Garden", "Ground", None),
        "lawn" => s("#6f9a3c", -10.0, 30.0, "Garden", "Lawn", None),
        "planting" => s("#5b4633", 5.0, 30.0, "Planting", "Planting bed", None),
        "water" => s("#4f7f99", 10.0, 30.0, "Garden", "Water", Some(70.0)),
        "gravel" => s("#c9bfa6", 10.0, 50.0, "Paving", "Gravel", None),
        "path" => s("#b9ab92", 15.0, 50.0, "Paving", "Path", None),
        "paving" => s("#a8957d", 20.0, 60.0, "Paving", "Paving", None),
        "patio" => s("#bdb5a6", 20.0, 60.0, "Paving", "Patio", None),
        "driveway" => s("#3d3d3f", 20.0, 100.0, "Paving", "Driveway", None),
        "decking" => s("#8a6a48", 150.0, 150.0, "Paving", "Decking", None),
        _ => None,
    }
}

/// The edging a surface asks for: its width, height and colour.
struct Edging {
    width: f64,
    height: f64,
    color: String,
}

/// buildSurface's boxes, once its outline (and the sides of a path) and edging are read: the surface's prism, and the
/// edging's runs when there is one (shared by surface() and surface_fast).
fn surface_emit(em: &mut Em, def: &Surf, label: &Txt, top: f64, thickness: f64, color: &str, outline: &[P], sides: &[Vec<P>], edging: Option<&Edging>) {
    let Some(e) = edging else {
        em.add(def.category, label.clone(), color, prism_of(outline, top - thickness, top), None, def.opacity);
        return;
    };
    let g = em.group(label);
    em.add(def.category, label.clone(), color, prism_of(outline, top - thickness, top), Some(&g), def.opacity);
    let lines: Vec<(Vec<P>, bool)> = if sides.is_empty() { vec![(outline.to_vec(), true)] } else { sides.iter().map(|s| (s.clone(), false)).collect() };
    for (path, closed) in lines {
        let (runs, _) = wall_runs(&path, closed, e.width);
        for run in &runs {
            em.add(def.category, tx(&[label.clone(), lit(" edging")]), &e.color, prism_of(&run_piece(run, e.width, f64::NEG_INFINITY, f64::INFINITY), top - thickness, top + e.height), Some(&g), None);
        }
    }
}

/// buildSurface: a ground, lawn, bed, water, gravel, path, paving, patio, driveway or decking, from an outline or a path
/// and a width, with optional edging (its base kind comes in as the last input).
fn surface(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, kind) = inputs(input)?;
    let def = surface_def(kind).ok_or_else(|| format!("no surface kind {kind}"))?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let top = rd.num("top", Some(def.top), -100_000.0, 100_000.0, Unit::Mm)?;
    let thickness = rd.num("thickness", Some(def.thickness), 1.0, 10_000.0, Unit::Mm)?;
    let color = rd.color("color", def.color)?;
    let (outline, sides): (Vec<P>, Vec<Vec<P>>) = if rd.has("outline") {
        (polygon_of(&mut rd, "outline")?, Vec::new())
    } else if rd.has("path") {
        let (path, _) = path_of(&mut rd, "path", false)?;
        let width = rd.num("width", Some(if kind == "driveway" { 3000.0 } else { 1000.0 }), 100.0, 100_000.0, Unit::Mm)?;
        let lft = offset_line(&path, width / 2.0);
        let rgt = offset_line(&path, -width / 2.0);
        let mut both: Vec<P> = rgt.clone();
        both.extend(lft.iter().rev().cloned());
        if !is_simple(&both) {
            return Err(rd.fail("path turns too tightly for its width, or crosses itself"));
        }
        (ccw_loop(&both), vec![lft, rgt])
    } else {
        return Err(rd.fail("needs an outline, or a path and a width"));
    };
    let edging_raw = rd.raw("edging");
    let label = own(&mut em, name, def.label);
    let edging = if Rd::absent(edging_raw) || matches!(edging_raw, Value::Bool(false)) {
        None
    } else {
        Some(match edging_raw {
            Value::Obj(_) => {
                let mut e = Rd::new(&format!("{wh}, edging"), edging_raw);
                let width = e.num("width", Some(100.0), 20.0, 2000.0, Unit::Mm)?;
                let height = e.num("height", Some(50.0), 0.0, 2000.0, Unit::Mm)?;
                let color = e.color("color", "#9a948a")?;
                Edging { width, height, color }
            }
            Value::Bool(true) => Edging { width: 100.0, height: 50.0, color: "#9a948a".to_string() },
            _ => return Err(rd.fail("edging must be true, false or {width, height, color}")),
        })
    };
    surface_emit(&mut em, &def, &label, top, thickness, color.as_str(), &outline, &sides, edging.as_ref());
    Ok(finish(em, &rd))
}

/// The surface on the fast lane (op 609 with flat input; build.ts's surfaceFlat writes it): the kind (text), the name
/// (text, 0 for none), top and thickness (NaN absent), the colour (text, 0 for none), the shape: 1 and an outline, or 2
/// and a path with its closed flag (NaN absent, else 0 or 1) and width (NaN absent); each shape as its point count, then
/// each point's x and y. Then the edging: 0 for none, 1 for true, 2 and its width, height (NaN absent) and colour (text,
/// 0 for none). The same rules as surface() on the numbers; false where the input is not as written or a value would
/// fail (the TypeScript then runs the general call, which makes the message).
pub(crate) fn surface_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    let Some(&total) = input.first() else { return false };
    let Some(body) = input.get(1..).and_then(|b| b.get(..total as usize)) else { return false };
    let mut c = Cur::new(body);
    let Some(Some(kind)) = c.text() else { return false };
    let Some(def) = surface_def(&kind) else { return false };
    let Some(name) = c.text() else { return false };
    let (Some(top_in), Some(thick_in)) = (c.num(), c.num()) else { return false };
    let Some(color_in) = c.text() else { return false };
    let Some(shape) = c.num() else { return false };
    let Some(n) = c.count() else { return false };
    let mut raw: Vec<P> = Vec::with_capacity(n);
    for _ in 0..n {
        let (Some(x), Some(y)) = (c.num(), c.num()) else { return false };
        raw.push(P { x, y });
    }
    let (closed_in, width_in) = if shape == 2.0 { (c.num(), c.num()) } else { (Some(f64::NAN), Some(f64::NAN)) };
    let (Some(closed_in), Some(width_in)) = (closed_in, width_in) else { return false };
    let Some(edge_kind) = c.num() else { return false };
    let edging = match edge_kind {
        0.0 => None,
        1.0 => Some(Edging { width: 100.0, height: 50.0, color: "#9a948a".to_string() }),
        2.0 => {
            let (Some(w), Some(h), Some(col)) = (c.num(), c.num(), c.text()) else { return false };
            let Some(col) = color_text(col, "#9a948a") else { return false };
            let width = if w.is_nan() { 100.0 } else { w };
            let height = if h.is_nan() { 50.0 } else { h };
            if !(20.0..=2000.0).contains(&width) || !(0.0..=2000.0).contains(&height) {
                return false;
            }
            Some(Edging { width, height, color: col })
        }
        _ => return false,
    };
    if !c.done() {
        return false;
    }
    // Rd::num's defaults and ranges for top and thickness
    let top = if top_in.is_nan() { def.top } else { top_in };
    let thickness = if thick_in.is_nan() { def.thickness } else { thick_in };
    if !(-100_000.0..=100_000.0).contains(&top) || !(1.0..=10_000.0).contains(&thickness) {
        return false;
    }
    let Some(color) = color_text(color_in, def.color) else { return false };
    let (outline, sides): (Vec<P>, Vec<Vec<P>>) = if shape == 1.0 {
        // polygon_of: at least three distinct corners, not crossing itself, counter-clockwise
        let poly = tidy(&raw, 0.5);
        if poly.len() < 3 || !is_simple(&poly) {
            return false;
        }
        (ccw_loop(&poly), Vec::new())
    } else if shape == 2.0 {
        // path_of: the path's points as path_rules leaves them, enough of them, and whether it is closed
        let closed0 = !closed_in.is_nan() && closed_in != 0.0;
        let (path, _, enough) = path_rules(&raw, closed0);
        if !enough {
            return false;
        }
        // width: a number from 100 to 100000, 3000 for a driveway and 1000 else, when absent
        let width = if width_in.is_nan() { if kind == "driveway" { 3000.0 } else { 1000.0 } } else { width_in };
        if !(100.0..=100_000.0).contains(&width) {
            return false;
        }
        let lft = offset_line(&path, width / 2.0);
        let rgt = offset_line(&path, -width / 2.0);
        let mut both: Vec<P> = rgt.clone();
        both.extend(lft.iter().rev().cloned());
        if !is_simple(&both) {
            return false;
        }
        (ccw_loop(&both), vec![lft, rgt])
    } else {
        return false;
    };
    let mut em = Em::new();
    let label = match name {
        Some(s) => lit(&s),
        None => em.next(def.label),
    };
    surface_emit(&mut em, &def, &label, top, thickness, color.as_str(), &outline, &sides, edging.as_ref());
    // the fields read, in the order surface() reads them
    let mut used: Vec<&'static str> = vec!["top", "thickness", "color"];
    if shape == 1.0 {
        used.push("outline");
    } else {
        used.extend(["path", "closed", "width"]);
    }
    used.push("edging");
    out.extend(em.flat(&used));
    true
}

/// buildHedge: a hedge along a path, one box a run (grouped when there are several).
fn hedge(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let (path, closed) = path_of(&mut rd, "path", false)?;
    let width = rd.num("width", Some(600.0), 50.0, 10_000.0, Unit::Mm)?;
    let height = rd.num("height", Some(1500.0), 50.0, 20_000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", "#3f6b2e")?;
    let label = own(&mut em, name, base_name);
    let (runs, _) = wall_runs(&path, closed, width);
    let g = if runs.len() > 1 { Some(em.group(&label)) } else { None };
    for run in &runs {
        em.add("Planting", label.clone(), color.as_str(), prism_of(&run_piece(run, width, f64::NEG_INFINITY, f64::INFINITY), base, base + height), g.as_ref(), None);
    }
    Ok(finish(em, &rd))
}

/// The hedge on the fast lane (op 610 with flat input; build.ts's hedgeFlat writes the input): the element's name (text,
/// 0 length for none), its colour (text, 0 for none), closed (NaN absent, 0 or 1), width, height and base (NaN absent),
/// then the path: its point count and each point's x and y. The same rules as hedge() (the same runs, the same parts,
/// read in the same order), on the numbers; None where the input is not as written, or a value would fail (the
/// TypeScript then runs the general call, which makes the message).
pub(crate) fn hedge_fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    // input[0] is how many numbers follow it (the TypeScript's buffer may be longer than what it wrote)
    let Some(&total) = input.first() else { return false };
    let Some(body) = input.get(1..).and_then(|b| b.get(..total as usize)) else { return false };
    let mut c = Cur::new(body);
    let Some(name) = c.text() else { return false };
    let Some(color_in) = c.text() else { return false };
    let Some(closed_in) = c.num() else { return false };
    let (Some(width_in), Some(height_in), Some(base_in)) = (c.num(), c.num(), c.num()) else { return false };
    let Some(n) = c.count() else { return false };
    let mut raw: Vec<P> = Vec::with_capacity(n);
    for _ in 0..n {
        let (Some(x), Some(y)) = (c.num(), c.num()) else { return false };
        raw.push(P { x, y });
    }
    if !c.done() {
        return false;
    }
    // Rd::num's ranges (width 50 to 10000, height 50 to 20000, base -100000 to 100000), the defaults when absent
    let width = if width_in.is_nan() { 600.0 } else { width_in };
    let height = if height_in.is_nan() { 1500.0 } else { height_in };
    let base = if base_in.is_nan() { 0.0 } else { base_in };
    if !(50.0..=10_000.0).contains(&width) || !(50.0..=20_000.0).contains(&height) || !(-100_000.0..=100_000.0).contains(&base) {
        return false;
    }
    // Rd::color: a "#rgb" or "#rrggbb" colour, lower case, the short form expanded
    let color = match color_in {
        None => "#3f6b2e".to_string(),
        Some(s) => {
            let body = s.strip_prefix('#').filter(|b| (b.len() == 3 || b.len() == 6) && b.chars().all(|c| c.is_ascii_hexdigit()));
            let Some(body) = body else { return false };
            let h = body.to_ascii_lowercase();
            if h.len() == 3 {
                let cs: Vec<char> = h.chars().collect();
                format!("#{}{}{}{}{}{}", cs[0], cs[0], cs[1], cs[1], cs[2], cs[2])
            } else {
                format!("#{h}")
            }
        }
    };
    let (path, closed, enough) = path_rules(&raw, !closed_in.is_nan() && closed_in != 0.0);
    if !enough {
        return false;
    }
    let mut em = Em::new();
    let label = match name {
        Some(s) => lit(&s),
        None => em.next("Hedge"),
    };
    let (runs, _) = wall_runs(&path, closed, width);
    let g = if runs.len() > 1 { Some(em.group(&label)) } else { None };
    for run in &runs {
        em.add("Planting", label.clone(), color.as_str(), prism_of(&run_piece(run, width, f64::NEG_INFINITY, f64::INFINITY), base, base + height), g.as_ref(), None);
    }
    let used = ["path", "closed", "width", "height", "base", "color"];
    out.extend(em.flat(&used));
    true
}

/// buildFence: posts and panels (or pickets, or rails) along a path, with the posts at the ends.
fn fence(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let (path, closed) = path_of(&mut rd, "path", false)?;
    let style = rd.pick("style", &["panel", "picket", "post-and-rail", "close-board"], "panel")?;
    let height = rd.num("height", Some(if style == "picket" { 1000.0 } else if style == "post-and-rail" { 1200.0 } else { 1800.0 }), 300.0, 5000.0, Unit::Mm)?;
    let spacing = rd.num("postSpacing", Some(1800.0), 300.0, 10_000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", if style == "picket" { "#ecebe6" } else { "#7d5f40" })?;
    let label = own(&mut em, name, base_name);
    let g = em.group(&label);
    let col = color.as_str();
    let m = path.len();
    let n = if closed { m } else { m - 1 };
    let post_top = height + if style == "post-and-rail" { 0.0 } else { 75.0 };
    for i in 0..n {
        let a = path[i];
        let b = path[(i + 1) % m];
        let l = pdist(a, b);
        let u = punit(psub(b, a));
        let f = Frame { o: a, s: u, n: pleft(u), z: base };
        let bays = 1.0_f64.max((l / spacing - 1e-9).ceil());
        let bays_n = bays as usize;
        let posts: Vec<f64> = (0..=bays_n).map(|k| (l * k as f64) / bays).collect();
        for (k, &s) in posts.iter().enumerate() {
            // each corner's post comes once, with the run leaving it
            if k == bays_n && (closed || i < n - 1) {
                continue;
            }
            part(&mut em, &label, &g, "post", col, fbox(&f, s - 50.0, s + 50.0, -50.0, 50.0, 0.0, post_top), "Fences", None);
        }
        for k in 0..bays_n {
            let s0 = posts[k] + 50.0;
            let s1 = posts[k + 1] - 50.0;
            if s1 - s0 < 50.0 {
                continue;
            }
            if style == "panel" || style == "close-board" {
                part(&mut em, &label, &g, "gravel board", col, fbox(&f, s0, s1, -12.0, 12.0, 0.0, 150.0), "Fences", None);
                let panel_name = if style == "panel" { "panel" } else { "boards" };
                part(&mut em, &label, &g, panel_name, col, fbox(&f, s0, s1, -15.0, 15.0, 150.0, height - if style == "close-board" { 30.0 } else { 0.0 }), "Fences", None);
                if style == "close-board" {
                    part(&mut em, &label, &g, "capping", col, fbox(&f, s0 - 50.0, s1 + 50.0, -35.0, 35.0, height - 30.0, height), "Fences", None);
                    for z in [350.0, height - 420.0] {
                        part(&mut em, &label, &g, "arris rail", col, fbox(&f, s0, s1, -60.0, -15.0, z, z + 70.0), "Fences", None);
                    }
                }
            } else if style == "picket" {
                for z in [250.0, height - 300.0] {
                    part(&mut em, &label, &g, "rail", col, fbox(&f, s0 - 50.0, s1 + 50.0, -40.0, -15.0, z, z + 70.0), "Fences", None);
                }
                let pw = 75.0;
                let gap = 55.0;
                let count = 1.0_f64.max(((s1 - s0 + gap) / (pw + gap)).floor());
                let start = (s0 + s1) / 2.0 - (count * pw + (count - 1.0) * gap) / 2.0;
                let mut j = 0.0;
                while j < count {
                    let p0 = start + j * (pw + gap);
                    let p1 = p0 + pw;
                    let prof = [(p0, 40.0), (p1, 40.0), (p1, height - 60.0), ((p0 + p1) / 2.0, height), (p0, height - 60.0)];
                    part(&mut em, &label, &g, "picket", col, fprofile(&f, &prof, -15.0, 5.0), "Fences", None);
                    j += 1.0;
                }
            } else {
                for t in [0.3, 0.6, 0.9] {
                    let z = height * t;
                    part(&mut em, &label, &g, "rail", col, fbox(&f, s0 - 50.0, s1 + 50.0, 50.0, 90.0, z - 45.0, z + 45.0), "Fences", None);
                }
            }
        }
    }
    if !closed {
        let a = path[m - 2];
        let b = path[m - 1];
        let u = punit(psub(b, a));
        let end = Frame { o: b, s: u, n: pleft(u), z: base };
        part(&mut em, &label, &g, "post", col, fbox(&end, -50.0, 50.0, -50.0, 50.0, 0.0, post_top), "Fences", None);
    }
    Ok(finish(em, &rd))
}

/// build.ts's seeded(x, y, salt): a repeatable random sequence in [0, 1) for a place (xorshift on 32 bits).
struct Seeded {
    s: u32,
}

/// ToInt32 of a number (JavaScript's |0).
fn to_int32(v: f64) -> i32 {
    if !v.is_finite() {
        return 0;
    }
    let m = v.trunc().rem_euclid(4_294_967_296.0);
    (m as u64 as u32) as i32
}

impl Seeded {
    fn new(x: f64, y: f64, salt: i32) -> Seeded {
        let a = to_int32(js::round(x)).wrapping_mul(73_856_093);
        let b = to_int32(js::round(y)).wrapping_mul(19_349_663);
        let c = (salt + 1).wrapping_mul(83_492_791);
        let s = (a ^ b ^ c) as u32;
        Seeded { s: if s == 0 { 1 } else { s } }
    }

    fn next(&mut self) -> f64 {
        let mut s = self.s;
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        self.s = s;
        s as f64 / 4_294_967_296.0
    }
}

/// build.ts's shade: a colour (#rrggbb) scaled by k, each channel rounded and kept to 0 to 255.
pub(crate) fn shade(hex: &str, k: f64) -> String {
    let mut out = String::from("#");
    for i in [1usize, 3, 5] {
        let v = u32::from_str_radix(hex.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0) as f64;
        let c = clamp(js::round(v * k), 0.0, 255.0);
        out.push_str(&format!("{:02x}", c as i64));
    }
    out
}

/// build.ts's circle with a phase (the first corner's angle).
fn circle_ph(c: P, r: f64, n: usize, phase: f64) -> Vec<P> {
    (0..n)
        .map(|i| {
            let a = phase + (2.0 * std::f64::consts::PI * i as f64) / n as f64;
            pp(c.x + r * js::cos(a), c.y + r * js::sin(a))
        })
        .collect()
}

/// build.ts's cone (a frustum when r1 > 0), with the phase of its ring.
fn cone_ph(c: P, r0: f64, r1: f64, z0: f64, z1: f64, n: usize, phase: f64) -> Option<Shape> {
    let ring = |r: f64, z: f64| -> Vec<V3> { circle_ph(c, r, n, phase).iter().map(|p| [p.x, p.y, z]).collect() };
    let bottom = ring(r0, z0);
    if r1 > 0.0 {
        return mesh_of(&loft(&bottom, &ring(r1, z1)));
    }
    let apex: V3 = [c.x, c.y, z1];
    let mut faces: Vec<Vec<V3>> = vec![bottom.iter().rev().cloned().collect()];
    for (i, p) in bottom.iter().enumerate() {
        faces.push(vec![*p, bottom[(i + 1) % n], apex]);
    }
    mesh_of(&faces)
}

/// build.ts's blob: an icosahedron with radii r, each corner pushed in or out by up to `rough` (one random number a corner).
fn blob(c: V3, r: V3, rand: &mut Seeded, rough: f64) -> Option<Shape> {
    let verts: Vec<V3> = crate::solids::ico_v()
        .iter()
        .map(|v| {
            let k = 1.0 + (rand.next() * 2.0 - 1.0) * rough;
            [c[0] + v[0] * r[0] * k, c[1] + v[1] * r[1] * k, c[2] + v[2] * r[2] * k]
        })
        .collect();
    let faces: Vec<Vec<V3>> = crate::solids::ICO_F.iter().map(|f| f.iter().map(|&i| verts[i]).collect()).collect();
    mesh_of(&faces)
}

/// build.ts's octahedron: a small diamond at c.
fn octahedron(c: V3, r: f64) -> Option<Shape> {
    let p = [[r, 0.0, 0.0], [0.0, r, 0.0], [-r, 0.0, 0.0], [0.0, -r, 0.0]];
    let v: Vec<V3> = p.iter().map(|q| [c[0] + q[0], c[1] + q[1], c[2]]).collect();
    let up: V3 = [c[0], c[1], c[2] + r];
    let down: V3 = [c[0], c[1], c[2] - r];
    let mut faces: Vec<Vec<V3>> = Vec::new();
    for i in 0..4 {
        let a = v[i];
        let b = v[(i + 1) % 4];
        faces.push(vec![a, b, up]);
        faces.push(vec![b, a, down]);
    }
    mesh_of(&faces)
}

/// buildTree: a deciduous tree, a conifer or a fruit tree, its trunk and canopy (or cones, or the fruit).
fn tree(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let at = rd.pt("at")?;
    let ty = rd.pick("type", &["deciduous", "conifer", "fruit"], "deciduous")?;
    let fruit = ty == "fruit";
    let conifer = ty == "conifer";
    let h = rd.num("height", Some(if fruit { 3500.0 } else if conifer { 8000.0 } else { 6000.0 }), 500.0, 60_000.0, Unit::Mm)?;
    let spread = rd.num("spread", Some(if fruit { 3000.0 } else if conifer { 3500.0 } else { 4000.0 }), 300.0, 60_000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", if conifer { "#2f5a3a" } else if fruit { "#5f8a3a" } else { "#4f7a3a" })?;
    let trunk_color = rd.color("trunkColor", "#6b4f3a")?;
    let label = own(&mut em, name, base_name);
    let g = em.group(&label);
    let mut rand = Seeded::new(at.x, at.y, 0);
    let trunk_r = clamp(h / 45.0, 50.0, 500.0);
    let rh = spread / 2.0;
    if conifer {
        let trunk = prism_of(&circle_ph(at, trunk_r, 8, 0.0), base, base + h * 0.3);
        em.add("Planting", tx(&[label.clone(), lit(" trunk")]), &trunk_color, trunk, Some(&g), None);
        for k in 0..3 {
            let kf = k as f64;
            let z0 = base + h * (0.15 + 0.22 * kf);
            let z1 = if k == 2 { base + h } else { base + h * (0.55 + 0.2 * kf) };
            let fc = shade(&color, 1.0 + 0.06 * kf);
            let phase = rand.next() * std::f64::consts::PI;
            em.add("Planting", tx(&[label.clone(), lit(" foliage")]), &fc, cone_ph(at, rh * (1.0 - 0.27 * kf), 0.0, z0, z1, 8, phase), Some(&g), None);
        }
        return Ok(finish(em, &rd));
    }
    let trunk = prism_of(&circle_ph(at, trunk_r, 8, 0.0), base, base + h * (if fruit { 0.5 } else { 0.58 }));
    em.add("Planting", tx(&[label.clone(), lit(" trunk")]), &trunk_color, trunk, Some(&g), None);
    let rv = h * (if fruit { 0.3 } else { 0.31 });
    let cz = base + h - rv;
    let turn = rand.next() * std::f64::consts::PI * 2.0;
    let (ct, st) = (js::cos(turn), js::sin(turn));
    let off = |dx: f64, dy: f64| -> (f64, f64) { (at.x + dx * ct - dy * st, at.y + dx * st + dy * ct) };
    let blobs: Vec<[f64; 4]> = if fruit {
        vec![[0.0, 0.0, 0.0, 0.92], [0.3, -0.2, 0.12, 0.6]]
    } else {
        vec![[0.0, 0.0, 0.0, 0.82], [0.32, 0.12, -0.12, 0.62], [-0.28, -0.22, 0.14, 0.6], [-0.1, 0.34, 0.05, 0.55]]
    };
    for (i, b) in blobs.iter().enumerate() {
        let (x, y) = off(b[0] * rh, b[1] * rh);
        let bc = shade(&color, 1.0 + if i % 2 == 1 { 0.08 } else { -0.02 });
        let shape = blob([x, y, cz + b[2] * rv], [rh * b[3], rh * b[3], rv * b[3]], &mut rand, 0.14);
        em.add("Planting", tx(&[label.clone(), lit(" canopy")]), &bc, shape, Some(&g), None);
    }
    if fruit {
        for i in 0..6 {
            let a = turn + (i as f64 * std::f64::consts::PI * 2.0) / 6.0 + rand.next() * 0.4;
            let (x, y) = off(js::cos(a) * rh * 0.82, js::sin(a) * rh * 0.82);
            let z = cz - rv * 0.25 + rand.next() * rv * 0.3;
            em.add("Planting", tx(&[label.clone(), lit(" fruit")]), "#c0392b", octahedron([x, y, z], 60.0), Some(&g), None);
        }
    }
    Ok(finish(em, &rd))
}

/// buildShrub: a lumpy ball of planting at a point, from a size (a width, or a width and depth).
fn shrub(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let at = rd.pt("at")?;
    let raw = rd.raw("size");
    let (d, h) = match is_num(raw) {
        Some(x) => (x, x * 0.8),
        None => {
            let [d, h] = size2(&mut rd, "size", [1200.0, 960.0], 100.0, 20_000.0)?;
            (d, h)
        }
    };
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", "#557a3a")?;
    let label = own(&mut em, name, base_name);
    let shape = blob([at.x, at.y, base + h * 0.47], [d / 2.0, d / 2.0, h / 2.0], &mut Seeded::new(at.x, at.y, 7), 0.12);
    em.add("Planting", label, color.as_str(), shape, None, None);
    Ok(finish(em, &rd))
}

/// The operations of this module: 5 slab(where, spec, name, base), 6 opening(where, spec, name, "Door" or "Window"),
/// 7 steps(where, spec, name, "Steps"), 8 chimney(where, spec, name, "Chimney"), 9 surface(where, spec, name, kind),
/// 10 hedge(where, spec, name, "Hedge"), 11 fence(where, spec, name, "Fence"), 12 tree(where, spec, name, "Tree"),
/// 13 shrub(where, spec, name, "Shrub").
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        12 => tree(input),
        13 => shrub(input),
        5 => slab(input),
        6 => opening(input),
        7 => steps(input),
        8 => chimney(input),
        9 => surface(input),
        10 => hedge(input),
        11 => fence(input),
        _ => Err(format!("no operation {}", own + 600)),
    }
}
