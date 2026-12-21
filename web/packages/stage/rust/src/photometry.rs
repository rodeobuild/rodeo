//! photometry.ts's sums, step for step (the same float operations in the same order as the TypeScript's bodies, which run
//! without stage.wasm as poolRingTs and statsOfTs): module 3, ops 301 to 399. Op 301 poolRing, the rays of a pool's outline
//! from a lens along the axes the TypeScript sets up (the set-up stays in TS); op 302 statsOf, the min, average, max and
//! uniformity of a grid of lux. A vector is [x, y, z]; a point is [x, y]. A number that is not finite is handed to the
//! TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::detail::{finite, num_arg, pts_value, P};

#[derive(Clone, Copy)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

fn v3_arg(v: &Value) -> Result<V3, String> {
    let n = v.nums().ok_or("a vector is three numbers")?;
    if n.len() != 3 {
        return Err("a vector is three numbers".into());
    }
    finite(&n)?;
    Ok(V3 { x: n[0], y: n[1], z: n[2] })
}

/// poolRingTs's loop: `steps` rays about `axis`, each opening by `alpha` (radians) round the axes e1 and e2; a ray that
/// reaches the plane `z_plane` (downward, within `steep_cos` of straight down) ends there, the others at `far` mm.
pub fn pool_ring(lens: V3, axis: V3, e1: V3, e2: V3, alpha: f64, steep_cos: f64, z_plane: f64, steps: f64, far: f64) -> Vec<P> {
    let ca = js::cos(alpha);
    let sa = js::sin(alpha);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < steps {
        let psi = (2.0 * PI * i) / steps;
        let c = js::cos(psi);
        let sn = js::sin(psi);
        let dx = ca * axis.x + sa * (c * e1.x + sn * e2.x);
        let dy = ca * axis.y + sa * (c * e1.y + sn * e2.y);
        let dz = ca * axis.z + sa * (c * e1.z + sn * e2.z);
        let reaches = dz < 0.0 && -dz >= steep_cos;
        let t = if reaches { (z_plane - lens.z) / dz } else { 0.0 };
        if reaches && t > 0.0 {
            out.push(P { x: lens.x + t * dx, y: lens.y + t * dy });
        } else {
            out.push(P { x: lens.x + far * dx, y: lens.y + far * dy });
        }
        i += 1.0;
    }
    out
}

/// Op 308, poolExtent (coverageMap.ts): the extent of every instrument's pool outline on the plane `z_plane`, the rays of
/// op 301 reduced where they are made, so no outline point crosses. Input: z_plane, steps, far, steep_cos, then for each
/// instrument its lens, axis, e1 and e2 (three numbers each) and alpha (thirteen numbers). Output: a0, a1, u0, u1, or none
/// (the TypeScript's poolExtentOf reduction, coverage_image.rs). None when the input is not that shape (the TypeScript answers).
pub fn pool_extent_outlines(input: &[f64]) -> Option<Vec<f64>> {
    if input.len() < 4 || (input.len() - 4) % 13 != 0 {
        return None;
    }
    let (z_plane, steps, far, steep_cos) = (input[0], input[1], input[2], input[3]);
    let mut flat = Vec::with_capacity(2 * 64 * ((input.len() - 4) / 13));
    for f in input[4..].chunks_exact(13) {
        let v = |i: usize| V3 { x: f[i], y: f[i + 1], z: f[i + 2] };
        for p in pool_ring(v(0), v(3), v(6), v(9), f[12], steep_cos, z_plane, steps, far) {
            flat.push(p.x);
            flat.push(p.y);
        }
    }
    Some(crate::coverage_image::pool_extent_of(&flat))
}

/// statsOfTs: min, average, max and min over average of a grid of lux, summed in order; all zero for an empty grid.
pub fn stats_of(lux: &[f64]) -> Value {
    let n = lux.len();
    if n == 0 {
        return Value::from(Obj::new().set("min", 0.0).set("avg", 0.0).set("max", 0.0).set("uniformity", 0.0));
    }
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    let mut sum = 0.0;
    for &v in lux {
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
        sum += v;
    }
    let avg = sum / (n as f64);
    let uniformity = if avg > 0.0 { min / avg } else { 0.0 };
    Value::from(Obj::new().set("min", min).set("avg", avg).set("max", max).set("uniformity", uniformity))
}

/// photometry.ts's constants: the cut for negligible light, the field rule, the integral's steps.
const LN2: f64 = std::f64::consts::LN_2;
const NEGLIGIBLE: f64 = 1e-6;
const FIELD_OVER_BEAM: f64 = 1.05;
const FLUX_STEPS: u32 = 2000;
const DOWN: V3 = V3 { x: 0.0, y: 0.0, z: -1.0 };

/// One instrument as the light model reads it: k is its level times its gel's brightness, at its lens (x, y) at height
/// `height`, its focus when it has one, its beam and field angles (degrees) and its lumens.
#[derive(Clone, Copy)]
pub struct Lamp {
    pub k: f64,
    pub at: P,
    pub height: f64,
    pub focus: Option<V3>,
    pub beam: f64,
    pub field: f64,
    pub lumens: f64,
}

/// Lamps from their eleven numbers (k, at x, at y, height, has focus, focus x, focus y, focus z, beam, field, lumens).
fn lamp_arg(v: &Value) -> Result<Lamp, String> {
    let n = v.nums().ok_or("a lamp is eleven numbers")?;
    if n.len() != 11 {
        return Err("a lamp is eleven numbers".into());
    }
    finite(&n)?;
    Ok(Lamp {
        k: n[0],
        at: P { x: n[1], y: n[2] },
        height: n[3],
        focus: if n[4] != 0.0 { Some(V3 { x: n[5], y: n[6], z: n[7] }) } else { None },
        beam: n[8],
        field: n[9],
        lumens: n[10],
    })
}

fn lamps_arg(v: &Value) -> Result<Vec<Lamp>, String> {
    match v {
        Value::Arr(items) => items.iter().map(lamp_arg).collect(),
        _ => Err("the lamps are a list".into()),
    }
}

/// A count of cells: a whole number from 1 up, handed to the TypeScript otherwise.
fn count_arg(v: &Value, what: &str) -> Result<usize, String> {
    let n = num_arg(v, what)?;
    if !(n >= 1.0) || n.fract() != 0.0 || n > 1e6 {
        return Err(format!("{what} is a whole number from 1"));
    }
    Ok(n as usize)
}

/// photometry.ts's unit: the vector scaled to length one, or straight down when it has no length.
pub fn unit(v: V3) -> V3 {
    let n = js::hypot3(v.x, v.y, v.z);
    if n > 0.0 {
        V3 { x: v.x / n, y: v.y / n, z: v.z / n }
    } else {
        DOWN
    }
}

/// axisOf: the beam's axis, from the lens to its focus; straight down with no focus, or at the lens.
fn axis_of(l: &Lamp) -> V3 {
    match l.focus {
        None => DOWN,
        Some(fp) => {
            let v = V3 { x: fp.x - l.at.x, y: fp.y - l.at.y, z: fp.z - l.height };
            if js::hypot3(v.x, v.y, v.z) > 1.0 {
                unit(v)
            } else {
                DOWN
            }
        }
    }
}

fn radians(deg: f64) -> f64 {
    (js::min(js::max(deg, 0.5), 170.0) * PI) / 180.0
}

/// curveOf: (p, a) of I/I0 = exp(-a·θ^p), through the beam angle and the field angle, both full angles in degrees.
fn curve_of(beam_deg: f64, field_deg: f64) -> (f64, f64) {
    let beam = radians(beam_deg);
    let mut field = radians(field_deg);
    if field <= beam {
        field = beam * FIELD_OVER_BEAM;
    }
    let p = js::log(js::log(10.0) / LN2) / js::log(field / beam);
    let a = LN2 / js::pow(beam / 2.0, p);
    (p, a)
}

/// Most entries the peak candela cache keeps before it is emptied (CACHE_MAX in photometry.ts).
const CACHE_MAX: usize = 500;

thread_local! {
    /// peakCandela's answers by the exact bits of (lumens, beam, field). The integral is 2,001 steps of exp, pow and
    /// sin; luxOn and coverage ask for it once per instrument per call, so without this every call paid it again.
    static PEAK_CACHE: std::cell::RefCell<std::collections::HashMap<(u64, u64, u64), f64>> =
        std::cell::RefCell::new(std::collections::HashMap::new());
}

/// peakCandela: the candela on the axis for the lumens, remembered by its inputs' bits (the cache only saves work; a
/// hit gives the same bits as working it out again).
fn peak_candela(lumens: f64, beam_deg: f64, field_deg: f64) -> f64 {
    if !(lumens > 0.0) {
        return 0.0;
    }
    let key = (lumens.to_bits(), beam_deg.to_bits(), field_deg.to_bits());
    if let Some(hit) = PEAK_CACHE.with(|c| c.borrow().get(&key).copied()) {
        return hit;
    }
    let i0 = peak_candela_worked(lumens, beam_deg, field_deg);
    PEAK_CACHE.with(|c| {
        let mut c = c.borrow_mut();
        if c.len() >= CACHE_MAX {
            c.clear();
        }
        c.insert(key, i0);
    });
    i0
}

/// peakCandela's integral, worked out (lumens > 0).
fn peak_candela_worked(lumens: f64, beam_deg: f64, field_deg: f64) -> f64 {
    let (p, a) = curve_of(beam_deg, field_deg);
    let h = PI / (FLUX_STEPS as f64);
    let mut sum = 0.0;
    for i in 0..=FLUX_STEPS {
        let t = (i as f64) * h;
        let w = if i == 0 || i == FLUX_STEPS {
            1.0
        } else if i % 2 == 1 {
            4.0
        } else {
            2.0
        };
        sum += w * js::exp(-a * js::pow(t, p)) * js::sin(t);
    }
    let flux = 2.0 * PI * ((sum * h) / 3.0);
    lumens / flux
}

/// sourceOf's worked-out light of one instrument.
struct Source {
    lens: V3,
    axis: V3,
    a: f64,
    p: f64,
    i0: f64,
    cos_cut: f64,
}

fn source_of(l: &Lamp) -> Source {
    let (p, a) = curve_of(l.beam, l.field);
    let i0 = peak_candela(l.lumens, l.beam, l.field);
    let theta_cut = js::pow(js::log(1.0 / NEGLIGIBLE) / a, 1.0 / p);
    Source {
        lens: V3 { x: l.at.x, y: l.at.y, z: l.height },
        axis: axis_of(l),
        a,
        p,
        i0,
        cos_cut: if theta_cut < PI { js::cos(theta_cut) } else { -2.0 },
    }
}

/// luxFrom: the lux one source gives a point on a plane (0 above the lens, where the light doesn't fall).
fn lux_from(s: &Source, x: f64, y: f64, z: f64) -> f64 {
    let down = s.lens.z - z;
    if down <= 0.0 || s.i0 <= 0.0 {
        return 0.0;
    }
    let vx = x - s.lens.x;
    let vy = y - s.lens.y;
    let dist = (vx * vx + vy * vy + down * down).sqrt();
    if dist < 1.0 {
        return 0.0;
    }
    let cos_t = (s.axis.x * vx + s.axis.y * vy - s.axis.z * down) / dist;
    if cos_t < s.cos_cut {
        return 0.0;
    }
    let theta = js::acos(js::min(1.0, js::max(-1.0, cos_t)));
    let candela = s.i0 * js::exp(-s.a * js::pow(theta, s.p));
    let metres = dist / 1000.0;
    (candela * (down / dist)) / (metres * metres)
}

/// luxOn: the lux at a point on a surface facing `normal`, from every instrument (k already holds its level and gel).
pub fn lux_on(lamps: &[Lamp], point: V3, normal: V3) -> f64 {
    let mut sum = 0.0;
    for l in lamps {
        let k = l.k;
        if !(k > 0.0) {
            continue;
        }
        let s = source_of(l);
        if !(s.i0 > 0.0) {
            continue;
        }
        let vx = point.x - s.lens.x;
        let vy = point.y - s.lens.y;
        let vz = point.z - s.lens.z;
        let dist = (vx * vx + vy * vy + vz * vz).sqrt();
        if dist < 1.0 {
            continue;
        }
        let cos_t = (s.axis.x * vx + s.axis.y * vy + s.axis.z * vz) / dist;
        if cos_t < s.cos_cut {
            continue;
        }
        let facing = -(normal.x * vx + normal.y * vy + normal.z * vz) / dist;
        if facing <= 0.0 {
            continue;
        }
        let theta = js::acos(js::min(1.0, js::max(-1.0, cos_t)));
        let metres = dist / 1000.0;
        sum += (k * s.i0 * js::exp(-s.a * js::pow(theta, s.p)) * facing) / (metres * metres);
    }
    sum
}

/// coverage's cells: the lux at each cell centre of a cols by rows grid over (x0, y0) to (x1, y1) at the plane, each
/// cell rounded to f32 as the Float32Array holds it. Row 0 at y0, each row from x0 across.
pub fn coverage_lux(lamps: &[Lamp], x0: f64, y0: f64, x1: f64, y1: f64, cols: usize, rows: usize, z_plane: f64) -> Vec<f64> {
    let mut parts: Vec<(Source, f64)> = Vec::new();
    for l in lamps {
        if !(l.k > 0.0) {
            continue;
        }
        let s = source_of(l);
        if s.i0 > 0.0 {
            parts.push((s, l.k));
        }
    }
    let dx = (x1 - x0) / (cols as f64);
    let dy = (y1 - y0) / (rows as f64);
    let mut out = Vec::with_capacity(cols * rows);
    for r in 0..rows {
        let y = y0 + ((r as f64) + 0.5) * dy;
        for c in 0..cols {
            let x = x0 + ((c as f64) + 0.5) * dx;
            let mut e = 0.0;
            for (s, k) in &parts {
                e += k * lux_from(s, x, y, z_plane);
            }
            out.push((e as f32) as f64);
        }
    }
    out
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // poolRing(lens, axis, e1, e2, alpha, steepCos, zPlane, steps, far)
        1 => {
            let lens = v3_arg(input.at(0))?;
            let axis = v3_arg(input.at(1))?;
            let e1 = v3_arg(input.at(2))?;
            let e2 = v3_arg(input.at(3))?;
            let alpha = num_arg(input.at(4), "the alpha")?;
            let steep_cos = num_arg(input.at(5), "the steep cosine")?;
            let z_plane = num_arg(input.at(6), "the plane")?;
            let steps = num_arg(input.at(7), "the steps")?;
            let far = num_arg(input.at(8), "the far distance")?;
            Ok(pts_value(&pool_ring(lens, axis, e1, e2, alpha, steep_cos, z_plane, steps, far)))
        }
        // statsOf(lux)
        2 => {
            let lux = input.at(0).nums().ok_or("the lux is a list of numbers")?;
            Ok(stats_of(&lux))
        }
        // luxOn(lamps, point, normal): lamps are [k, at x, at y, height, has focus, focus x, focus y, focus z, beam, field, lumens]
        3 => {
            let lamps = lamps_arg(input.at(0))?;
            let point = v3_arg(input.at(1))?;
            let normal = v3_arg(input.at(2))?;
            Ok(Value::from(lux_on(&lamps, point, normal)))
        }
        // coverage(lamps, rect [x0, y0, x1, y1], cols, rows, zPlane): the lux grid (f32 cells, as Float32Array holds them) and its stats
        4 => {
            let lamps = lamps_arg(input.at(0))?;
            let rect = input.at(1).nums().ok_or("the rectangle is four numbers")?;
            if rect.len() != 4 {
                return Err("the rectangle is four numbers".into());
            }
            finite(&rect)?;
            let cols = count_arg(input.at(2), "the columns")?;
            let rows = count_arg(input.at(3), "the rows")?;
            let z_plane = num_arg(input.at(4), "the plane")?;
            let lux = coverage_lux(&lamps, rect[0], rect[1], rect[2], rect[3], cols, rows, z_plane);
            let stats = stats_of(&lux);
            Ok(Value::from(
                Obj::new()
                    .set("cols", cols as f64)
                    .set("rows", rows as f64)
                    .set("lux", Value::from(lux))
                    .set("stats", stats),
            ))
        }
        // planWash, washPlan.ts, in wash_plan.rs
        5 => crate::wash_plan::plan_wash(input),
        // coverageMap's paint (coverageImage.ts), in coverage_image.rs
        6 => crate::coverage_image::call(input),
        // poolExtent's reduction over the pools' outline points (coverageMap.ts, in coverage_image.rs)
        7 => crate::coverage_image::pool_extent(input),
        _ => Err(format!("no operation {own}")),
    }
}
