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
        _ => Err(format!("no operation {own} in chain")),
    }
}
