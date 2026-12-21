//! chainExtrudeShapes.ts in Rust (module 9, op 901): the whole Chain Extrude solid, the continuous profile run along
//! the path with mitred corners and the repeating sections set as ribs along it. Each function runs the TypeScript's
//! operations in the same order, so its values are the same to the bit. Input and output are flat (see `call`).

use crate::loft::cap_triangles;
use crate::solid::{js_max, outward};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};

type P2 = [f64; 2];
type V3 = [f64; 3];

struct Frame {
    at: P2,
    miter: P2,
}

struct Side {
    from: P2,
    along: P2,
    out: P2,
    length: f64,
}

struct Path {
    frames: Vec<Frame>,
    sides: Vec<Side>,
    closed: bool,
}

struct Options {
    center_ribs: bool,
    corner_ribs: bool,
    thickness: f64,
    spacing: f64,
    elevation: f64,
}

struct Rib {
    at: P2,
    out: P2,
    across: P2,
}

/// Triangles from a closed run of rings, or an open one with its ends capped, facing out (skinned).
fn skinned(rings: &[Vec<V3>], joined: bool) -> Result<Vec<f64>, String> {
    if rings.is_empty() && !joined {
        // the TypeScript reads rings[0] of nothing, and throws
        return Err(to_typescript("an open run of no rings"));
    }
    let mut out: Vec<f64> = Vec::new();
    let steps = if joined { rings.len() } else { rings.len() - 1 };
    for i in 0..steps {
        let p = &rings[i];
        let q = &rings[(i + 1) % rings.len()];
        for j in 0..p.len() {
            let k = (j + 1) % p.len();
            out.extend_from_slice(&p[j]);
            out.extend_from_slice(&p[k]);
            out.extend_from_slice(&q[k]);
            out.extend_from_slice(&p[j]);
            out.extend_from_slice(&q[k]);
            out.extend_from_slice(&q[j]);
        }
    }
    if !joined {
        for ring in [&rings[0], &rings[rings.len() - 1]] {
            for [a, b, c] in cap_triangles(ring) {
                out.extend_from_slice(&ring[a]);
                out.extend_from_slice(&ring[b]);
                out.extend_from_slice(&ring[c]);
            }
        }
    }
    Ok(outward(&out, 1e-4))
}

/// The continuous part: the section along the path, mitred at its corners (chainContinuous).
fn continuous(path: &Path, section: &[P2], elevation: f64) -> Result<Vec<f64>, String> {
    let rings: Vec<Vec<V3>> = path
        .frames
        .iter()
        .map(|f| section.iter().map(|p| [f.at[0] + f.miter[0] * p[0], f.at[1] + f.miter[1] * p[0], elevation + p[1]]).collect())
        .collect();
    skinned(&rings, path.closed)
}

/// How far ribs stay from a corner along each side, for ribs reaching `reach` out (miterZone).
fn miter_zone(f: &Frame, reach: f64) -> f64 {
    reach * js_max(0.0, f.miter[0] * f.miter[0] + f.miter[1] * f.miter[1] - 1.0).sqrt()
}

/// Where the ribs stand (chainRibs).
fn ribs_of(path: &Path, reach: f64, o: &Options) -> Vec<Rib> {
    let mut ribs: Vec<Rib> = Vec::new();
    let n = path.frames.len();
    if o.center_ribs {
        for (i, side) in path.sides.iter().enumerate() {
            let start = if path.closed || i > 0 { miter_zone(&path.frames[i], reach) } else { 0.0 };
            let end = if path.closed || i < path.sides.len() - 1 { miter_zone(&path.frames[(i + 1) % n], reach) } else { 0.0 };
            let room = side.length - start - end;
            if room < o.thickness {
                continue;
            }
            let count = ((room - o.thickness) / o.spacing + 1e-9).floor() + 1.0;
            let first = start + room / 2.0 - ((count - 1.0) * o.spacing) / 2.0;
            let mut k = 0usize;
            while (k as f64) < count {
                let s = first + (k as f64) * o.spacing;
                ribs.push(Rib { at: [side.from[0] + side.along[0] * s, side.from[1] + side.along[1] * s], out: side.out, across: side.along });
                k += 1;
            }
        }
    }
    if o.corner_ribs {
        for (i, f) in path.frames.iter().enumerate() {
            if !path.closed && (i == 0 || i == n - 1) {
                continue;
            }
            let size = js::hypot(&[f.miter[0], f.miter[1]]);
            ribs.push(Rib { at: f.at, out: f.miter, across: [-f.miter[1] / size, f.miter[0] / size] });
        }
    }
    ribs
}

/// One rib's solid: the section given its thickness (ribTriangles).
fn rib_triangles(rib: &Rib, section: &[P2], o: &Options) -> Result<Vec<f64>, String> {
    let ring = |side: f64| -> Vec<V3> {
        section
            .iter()
            .map(|p| {
                [
                    rib.at[0] + rib.out[0] * p[0] + (rib.across[0] * side * o.thickness) / 2.0,
                    rib.at[1] + rib.out[1] * p[0] + (rib.across[1] * side * o.thickness) / 2.0,
                    o.elevation + p[1],
                ]
            })
            .collect()
    };
    skinned(&[ring(-1.0), ring(1.0)], false)
}

/// chainSolids(path, sections, options): the continuous part's triangles and the ribs' together, or the reason not.
/// The outer Result is a hand-off or throw from the module; the inner one is the TypeScript's own reason string.
fn chain_solids(path: &Path, continuous_section: &[P2], repeating: &[Vec<P2>], o: &Options) -> Result<Result<(Vec<f64>, Vec<f64>), String>, String> {
    if !repeating.is_empty() && (o.center_ribs || o.corner_ribs) && !(o.thickness > 0.0) {
        return Ok(Err("The thickness must be more than 0.".into()));
    }
    if !repeating.is_empty() && o.center_ribs && !(o.spacing > 0.0) {
        return Ok(Err("The spacing must be more than 0.".into()));
    }
    let cont = continuous(path, continuous_section, o.elevation)?;
    let mut reach = 0.0f64;
    for section in repeating {
        for p in section {
            reach = js_max(reach, p[0].abs());
        }
    }
    let standing = if repeating.is_empty() { Vec::new() } else { ribs_of(path, reach, o) };
    let mut ribs: Vec<f64> = Vec::new();
    for section in repeating {
        for rib in &standing {
            ribs.extend(rib_triangles(rib, section, o)?);
        }
    }
    Ok(Ok((cont, ribs)))
}

fn read_f64s(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err("the chain's numbers must be a Float64Array".into()),
    }
}

fn read_num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a chain option must be a number".to_string())
}

/// The module's operations of this file: 901 chainSolids. Input: [frames (4 numbers each: at, miter), sides (7 each:
/// from, along, out, length), closed, continuous section (x, y pairs), repeating sections (x, y pairs, all in one run),
/// the points in each repeating section, elevation, thickness, spacing, centerRibs, cornerRibs]. Output: the reason as a
/// string, or { continuous, ribs } as number lists.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let fr = read_f64s(input.at(0))?;
            let sd = read_f64s(input.at(1))?;
            let closed = matches!(input.at(2), Value::Bool(true));
            let cont = read_f64s(input.at(3))?;
            let rep = read_f64s(input.at(4))?;
            let counts = read_f64s(input.at(5))?;
            let o = Options {
                elevation: read_num(input.at(6))?,
                thickness: read_num(input.at(7))?,
                spacing: read_num(input.at(8))?,
                center_ribs: matches!(input.at(9), Value::Bool(true)),
                corner_ribs: matches!(input.at(10), Value::Bool(true)),
            };
            let path = Path {
                frames: fr.chunks_exact(4).map(|c| Frame { at: [c[0], c[1]], miter: [c[2], c[3]] }).collect(),
                sides: sd.chunks_exact(7).map(|c| Side { from: [c[0], c[1]], along: [c[2], c[3]], out: [c[4], c[5]], length: c[6] }).collect(),
                closed,
            };
            let continuous_section: Vec<P2> = cont.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
            let pts: Vec<P2> = rep.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
            let mut repeating: Vec<Vec<P2>> = Vec::new();
            let mut at = 0usize;
            for n in counts {
                let n = n as usize;
                repeating.push(pts[at..at + n].to_vec());
                at += n;
            }
            match chain_solids(&path, &continuous_section, &repeating, &o)? {
                Err(why) => Ok(Value::Str(why)),
                Ok((cont, ribs)) => Ok(Value::Obj(vec![(Key::from("continuous"), Value::Nums(cont)), (Key::from("ribs"), Value::Nums(ribs))])),
            }
        }
        2 => {
            let (path, continuous_section, repeating, o) = read_plan_input(&input)?;
            Ok(plan_value(&path, &continuous_section, &repeating, &o))
        }
        3 => {
            let pts = read_f64s(input.at(0))?;
            let closed = matches!(input.at(1), Value::Bool(true));
            let flip = matches!(input.at(2), Value::Bool(true));
            Ok(path_value(&pts, closed, flip))
        }
        4 => {
            // chainSections(profile, datum): [continuous (x, y), repeating (x, y, all in one run), counts, locus (x, y, or
            // none), top]. Output { continuous (x, y), repeating (x, y, all in one run), counts }.
            let cont = read_f64s(input.at(0))?;
            let rep = read_f64s(input.at(1))?;
            let counts = read_f64s(input.at(2))?;
            let locus = read_f64s(input.at(3))?;
            let top = matches!(input.at(4), Value::Bool(true));
            let xs: Vec<f64> = cont.chunks_exact(2).map(|c| c[0]).collect();
            let ys: Vec<f64> = cont.chunks_exact(2).map(|c| c[1]).collect();
            let (rx, ry) = if locus.len() == 2 {
                (locus[0], locus[1])
            } else {
                (js::max_of(&xs), if top { js::max_of(&ys) } else { js::min_of(&ys) })
            };
            let section = |src: &[f64]| -> Vec<f64> { src.chunks_exact(2).flat_map(|c| [rx - c[0], c[1] - ry]).collect() };
            let continuous = section(&cont);
            let mut repeating: Vec<f64> = Vec::with_capacity(rep.len());
            let mut at = 0usize;
            for n in &counts {
                let n = *n as usize;
                repeating.extend(section(&rep[2 * at..2 * (at + n)]));
                at += n;
            }
            Ok(Value::Obj(vec![
                (Key::from("continuous"), Value::Nums(continuous)),
                (Key::from("repeating"), Value::Nums(repeating)),
            ]))
        }
        5 => {
            // ribTriangles(rib, section, options): [rib (at x, y, out x, y, across x, y), section (x, y), thickness, elevation].
            let r = read_f64s(input.at(0))?;
            let sec: Vec<P2> = read_f64s(input.at(1))?.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
            let o = Options { center_ribs: false, corner_ribs: false, thickness: read_num(input.at(2))?, spacing: 0.0, elevation: read_num(input.at(3))? };
            let rib = Rib { at: [r[0], r[1]], out: [r[2], r[3]], across: [r[4], r[5]] };
            Ok(Value::Nums(rib_triangles(&rib, &sec, &o)?))
        }
        6 => {
            // liftedFaces(triangles, base): each whole triangle's z less base, as nine numbers each.
            let tris = read_f64s(input.at(0))?;
            let base = read_num(input.at(1))?;
            let mut out: Vec<f64> = Vec::with_capacity(tris.len());
            let mut i = 0usize;
            while i + 8 < tris.len() {
                for k in 0..9 {
                    let v = tris[i + k];
                    out.push(if k % 3 == 2 { v - base } else { v });
                }
                i += 9;
            }
            Ok(Value::Nums(out))
        }
        _ => Err(format!("no operation {own} in chain")),
    }
}

/// The plan's input: the same as chainSolids' (op 901, read the same way), elevation included and unused.
fn read_plan_input(input: &Value) -> Result<(Path, Vec<P2>, Vec<Vec<P2>>, Options), String> {
    let fr = read_f64s(input.at(0))?;
    let sd = read_f64s(input.at(1))?;
    let closed = matches!(input.at(2), Value::Bool(true));
    let cont = read_f64s(input.at(3))?;
    let rep = read_f64s(input.at(4))?;
    let counts = read_f64s(input.at(5))?;
    let o = Options {
        elevation: read_num(input.at(6))?,
        thickness: read_num(input.at(7))?,
        spacing: read_num(input.at(8))?,
        center_ribs: matches!(input.at(9), Value::Bool(true)),
        corner_ribs: matches!(input.at(10), Value::Bool(true)),
    };
    let path = Path {
        frames: fr.chunks_exact(4).map(|c| Frame { at: [c[0], c[1]], miter: [c[2], c[3]] }).collect(),
        sides: sd.chunks_exact(7).map(|c| Side { from: [c[0], c[1]], along: [c[2], c[3]], out: [c[4], c[5]], length: c[6] }).collect(),
        closed,
    };
    let continuous_section: Vec<P2> = cont.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
    let pts: Vec<P2> = rep.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
    let mut repeating: Vec<Vec<P2>> = Vec::new();
    let mut at = 0usize;
    for n in counts {
        let n = n as usize;
        repeating.push(pts[at..at + n].to_vec());
        at += n;
    }
    Ok((path, continuous_section, repeating, o))
}

/// spanOf: the least and greatest x of a section (Infinity and -Infinity for none).
fn span_of(section: &[P2]) -> (f64, f64) {
    let xs: Vec<f64> = section.iter().map(|p| p[0]).collect();
    (js::min_of(&xs), js::max_of(&xs))
}

/// chainPlan (op 902): the Top/Plan drawing, { lines, ribs }. Each line is its points as x, y pairs; each rib's outline is
/// five points (the corners, its first repeated last), as ten numbers.
fn plan_value(path: &Path, continuous_section: &[P2], repeating: &[Vec<P2>], o: &Options) -> Value {
    let (lo, hi) = span_of(continuous_section);
    let offset = |u: f64| -> Vec<P2> { path.frames.iter().map(|f| [f.at[0] + f.miter[0] * u, f.at[1] + f.miter[1] * u]).collect() };
    let inner = offset(lo);
    let outer = offset(hi);
    let flat = |pts: &[P2]| -> Vec<f64> { pts.iter().flat_map(|p| [p[0], p[1]]).collect() };
    let mut lines: Vec<Vec<f64>> = Vec::new();
    if path.closed {
        let mut a = inner.clone();
        a.push(inner[0]);
        lines.push(flat(&a));
        let mut b = outer.clone();
        b.push(outer[0]);
        lines.push(flat(&b));
    } else {
        lines.push(flat(&inner));
        lines.push(flat(&outer));
        lines.push(flat(&[inner[0], outer[0]]));
        lines.push(flat(&[inner[inner.len() - 1], outer[outer.len() - 1]]));
    }
    let reach = {
        let mut r = 0.0f64;
        for section in repeating {
            for p in section {
                r = js_max(r, p[0].abs());
            }
        }
        r
    };
    let mut ribs: Vec<Vec<f64>> = Vec::new();
    if !repeating.is_empty() {
        let standing = ribs_of(path, reach, o);
        for section in repeating {
            let (a, b) = span_of(section);
            for rib in &standing {
                let corner = |u: f64, side: f64| -> P2 {
                    [
                        rib.at[0] + rib.out[0] * u + (rib.across[0] * side * o.thickness) / 2.0,
                        rib.at[1] + rib.out[1] * u + (rib.across[1] * side * o.thickness) / 2.0,
                    ]
                };
                ribs.push(flat(&[corner(a, -1.0), corner(b, -1.0), corner(b, 1.0), corner(a, 1.0), corner(a, -1.0)]));
            }
        }
    }
    Value::Obj(vec![
        (Key::from("lines"), Value::Arr(lines.into_iter().map(Value::Nums).collect())),
        (Key::from("ribs"), Value::Arr(ribs.into_iter().map(Value::Nums).collect())),
    ])
}

/// chainPath (op 903): the corners' frames and the sides, as flat numbers (frames: at, miter; sides: from, along, out,
/// length), or the reason the path won't do (a string).
fn path_value(points: &[f64], closed: bool, flip: bool) -> Value {
    const TOL: f64 = 1e-6;
    let raw: Vec<P2> = points.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
    let mut clean: Vec<P2> = Vec::new();
    for p in raw {
        let keep = match clean.last() {
            None => true,
            Some(last) => js::hypot(&[last[0] - p[0], last[1] - p[1]]) > TOL,
        };
        if keep {
            clean.push(p);
        }
    }
    if closed && clean.len() > 1 {
        let (first, last) = (clean[0], clean[clean.len() - 1]);
        if js::hypot(&[first[0] - last[0], first[1] - last[1]]) <= TOL {
            clean.pop();
        }
    }
    if clean.len() < (if closed { 3 } else { 2 }) {
        return Value::Str("The path needs at least two corners.".into());
    }
    let n = clean.len();
    let count = if closed { n } else { n - 1 };
    let sign = if flip { -1.0 } else { 1.0 };
    let mut sides: Vec<Side> = Vec::with_capacity(count);
    for i in 0..count {
        let (a, b) = (clean[i], clean[(i + 1) % n]);
        let length = js::hypot(&[b[0] - a[0], b[1] - a[1]]);
        let along = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
        sides.push(Side { from: a, along, out: [-along[1] * sign, along[0] * sign], length });
    }
    let mut frames: Vec<Frame> = Vec::with_capacity(n);
    for i in 0..n {
        let before = &sides[if closed { (i + n - 1) % n } else { i.saturating_sub(1) }];
        let after = &sides[if closed { i } else { i.min(count - 1) }];
        let meet = 1.0 + before.out[0] * after.out[0] + before.out[1] * after.out[1];
        if meet < 1e-4 {
            return Value::Str("The path doubles back on itself, so it can't turn that corner.".into());
        }
        frames.push(Frame { at: clean[i], miter: [(before.out[0] + after.out[0]) / meet, (before.out[1] + after.out[1]) / meet] });
    }
    // the numbers written by index into arrays made full size (a push per number costs the module several ns a number)
    let mut frame_nums = vec![0.0f64; 4 * frames.len()];
    for (k, f) in frames.iter().enumerate() {
        frame_nums[4 * k..4 * k + 4].copy_from_slice(&[f.at[0], f.at[1], f.miter[0], f.miter[1]]);
    }
    let mut side_nums = vec![0.0f64; 7 * sides.len()];
    for (k, s) in sides.iter().enumerate() {
        side_nums[7 * k..7 * k + 7].copy_from_slice(&[s.from[0], s.from[1], s.along[0], s.along[1], s.out[0], s.out[1], s.length]);
    }
    Value::Obj(vec![
        (Key::from("frames"), Value::F64s(frame_nums)),
        (Key::from("sides"), Value::F64s(side_nums)),
        (Key::from("closed"), Value::Bool(closed)),
    ])
}
