//! meshPick.ts in Rust (geom module 40, ops 4001 to 4003): the 3D view's picking loops. 4001 gathers the selection's
//! picked faces and edge segments (gatherSelectionTs), 4002 writes an object's triangles in the world
//! (objectCornersTs), and 4003 finds the first triangle whose world corners match a pick (cornersMatchTs). Each op runs
//! the TypeScript's arithmetic in the same order (THREE's Vector3.applyMatrix4 for the corners), so its values are the
//! same to the bit. A list that is not the shape the TypeScript sends goes back to the TypeScript (to_typescript).

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type Res<T> = Result<T, String>;

/// Faces are 9 numbers a triangle, edge segments 6 a segment.
const FACE_WIDTH: usize = 9;
const EDGE_WIDTH: usize = 6;

/// A list of typed arrays of one kind (an empty list crosses as an array or as numbers).
fn i32_lists<'a>(v: &'a Value, what: &str) -> Res<Vec<&'a [i32]>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::I32s(a) => Ok(a.as_slice()),
                _ => Err(to_typescript(what)),
            })
            .collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript(what)),
    }
}

fn f32_lists<'a>(v: &'a Value, what: &str) -> Res<Vec<&'a [f32]>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::F32s(a) => Ok(a.as_slice()),
                _ => Err(to_typescript(what)),
            })
            .collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript(what)),
    }
}

/// Matrices: a list of 16-number Float64Arrays (THREE's Matrix4.elements).
fn matrix_lists<'a>(v: &'a Value, what: &str) -> Res<Vec<&'a [f64]>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::F64s(a) if a.len() == 16 => Ok(a.as_slice()),
                _ => Err(to_typescript(what)),
            })
            .collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript(what)),
    }
}

fn bytes_of<'a>(v: &'a Value, what: &str) -> Res<&'a [u8]> {
    v.as_bytes().ok_or_else(|| to_typescript(what))
}

fn num_of(v: &Value, what: &str) -> Res<f64> {
    v.as_f64().ok_or_else(|| to_typescript(what))
}

/// The pick state: per object visible (1) and chosen (1), per top-level part chosen (1).
struct Pick<'a> {
    visible: &'a [u8],
    chosen: &'a [u8],
    parts: &'a [u8],
}

/// A byte at an index the way a Uint8Array reads one: past its end (or negative) it is undefined, never 1.
fn at8(v: &[u8], i: i32) -> u8 {
    if i < 0 {
        0
    } else {
        v.get(i as usize).copied().unwrap_or(0)
    }
}

/// Whether a run ([object, part, start, end]) is picked: its object visible, and the object chosen or its part chosen.
fn picked(p: &Pick, run: &[i32]) -> bool {
    let obj = run[0];
    if at8(p.visible, obj) != 1 {
        return false;
    }
    at8(p.chosen, obj) == 1 || (run[1] >= 0 && at8(p.parts, run[1]) == 1)
}

/// The picked items of one kind, in set and run order; none when there are none or past the cap.
fn gather(runs: &[&[i32]], xyz: &[&[f32]], width: usize, p: &Pick, cap: f64) -> Vec<f32> {
    let mut count: i64 = 0;
    for set in runs {
        for run in set.chunks_exact(4) {
            if picked(p, run) {
                count += (run[3] - run[2]) as i64;
            }
        }
    }
    if count == 0 || count as f64 > cap {
        return Vec::new();
    }
    let mut out = vec![0f32; count as usize * width];
    let mut at = 0usize;
    for (set, data) in runs.iter().zip(xyz) {
        for run in set.chunks_exact(4) {
            if !picked(p, run) {
                continue;
            }
            // subarray clamps its ends to the array: copy what is there, and leave the rest zero as the TypeScript does
            let len = data.len() as i64;
            let a = (run[2] as i64 * width as i64).clamp(0, len);
            let b = (run[3] as i64 * width as i64).clamp(0, len);
            if b > a {
                out[at..at + (b - a) as usize].copy_from_slice(&data[a as usize..b as usize]);
            }
            at += ((run[3] - run[2]) as usize) * width;
        }
    }
    out
}

/// Triangle t's three world corners (9 numbers, rounded to Float32 as the TypeScript stores them). With no matrix the
/// components are the positions as they are; with one, THREE's applyMatrix4: one divisor, then the rows over the original
/// components.
fn corners(xyz: &[f32], matrix: Option<&[f64]>, t: usize) -> [f32; 9] {
    // a position past the array's end is undefined in the TypeScript, which makes NaN: read it as NaN, not a panic
    let at = |i: usize| xyz.get(i).map_or(f64::NAN, |&v| v as f64);
    let mut out = [0f32; 9];
    for k in 0..3 {
        let i = 3 * (3 * t + k);
        let (x, y, z) = (at(i), at(i + 1), at(i + 2));
        let (rx, ry, rz) = match matrix {
            None => (x, y, z),
            Some(e) => {
                let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
                (
                    (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
                    (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
                    (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
                )
            }
        };
        out[3 * k] = rx as f32;
        out[3 * k + 1] = ry as f32;
        out[3 * k + 2] = rz as f32;
    }
    out
}

/// The sets of a world op: runs, positions, matrices, and whether each matrix is the identity.
struct World<'a> {
    runs: Vec<&'a [i32]>,
    xyz: Vec<&'a [f32]>,
    mats: Vec<&'a [f64]>,
    identity: &'a [u8],
}

impl<'a> World<'a> {
    fn read(input: &'a Value) -> Res<World<'a>> {
        let runs = i32_lists(input.at(0), "the runs are a list of Int32Arrays")?;
        let xyz = f32_lists(input.at(1), "the positions are a list of Float32Arrays")?;
        let mats = matrix_lists(input.at(2), "the matrices are a list of 16 numbers")?;
        let identity = bytes_of(input.at(3), "the identity flags are bytes")?;
        if runs.len() != xyz.len() || runs.len() != mats.len() || runs.len() != identity.len() {
            return Err(to_typescript("the sets do not line up"));
        }
        Ok(World { runs, xyz, mats, identity })
    }

    fn matrix(&self, k: usize) -> Option<&'a [f64]> {
        if self.identity[k] == 1 {
            None
        } else {
            Some(self.mats[k])
        }
    }
}

/// Every triangle of object obj's runs, as world corners, in set and run order (4002).
fn object_corners(w: &World, obj: i32) -> Vec<f32> {
    let mut count: i64 = 0;
    for set in &w.runs {
        for run in set.chunks_exact(4) {
            if run[0] == obj {
                count += (run[3] - run[2]) as i64;
            }
        }
    }
    let mut out = vec![0f32; count as usize * 9];
    let mut at = 0usize;
    for (k, set) in w.runs.iter().enumerate() {
        for run in set.chunks_exact(4) {
            if run[0] != obj {
                continue;
            }
            for t in (run[2] as usize)..(run[3] as usize) {
                out[at..at + 9].copy_from_slice(&corners(w.xyz[k], w.matrix(k), t));
                at += 9;
            }
        }
    }
    out
}

/// The first triangle of object obj whose world corners are within 1e-3 of c (9 numbers; NaN never matches), in set
/// and run order, as (set, triangle, corners); none when no triangle matches (4003).
fn first_match(w: &World, obj: i32, c: &[f64]) -> Option<(usize, usize, [f32; 9])> {
    for (k, set) in w.runs.iter().enumerate() {
        for run in set.chunks_exact(4) {
            if run[0] != obj {
                continue;
            }
            for t in (run[2] as usize)..(run[3] as usize) {
                let world = corners(w.xyz[k], w.matrix(k), t);
                let mut same = true;
                for i in 0..9 {
                    if !same {
                        break;
                    }
                    same = ((world[i] as f64) - c[i]).abs() <= 1e-3;
                }
                if same {
                    return Some((k, t, world));
                }
            }
        }
    }
    None
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        1 => {
            // 4001 gatherSelection(face runs, face positions, edge runs, edge positions, visible, chosen, parts, cap):
            // [faces, edges], the picked triangles (9 numbers) and edge segments (6) of the selection
            let face_runs = i32_lists(input.at(0), "the face runs are a list of Int32Arrays")?;
            let face_xyz = f32_lists(input.at(1), "the face positions are a list of Float32Arrays")?;
            let edge_runs = i32_lists(input.at(2), "the edge runs are a list of Int32Arrays")?;
            let edge_xyz = f32_lists(input.at(3), "the edge positions are a list of Float32Arrays")?;
            if face_runs.len() != face_xyz.len() || edge_runs.len() != edge_xyz.len() {
                return Err(to_typescript("the sets do not line up"));
            }
            let pick = Pick {
                visible: bytes_of(input.at(4), "the visible flags are bytes")?,
                chosen: bytes_of(input.at(5), "the chosen flags are bytes")?,
                parts: bytes_of(input.at(6), "the part flags are bytes")?,
            };
            let cap = num_of(input.at(7), "the cap is a number")?;
            Ok(Value::Arr(vec![
                Value::F32s(gather(&face_runs, &face_xyz, FACE_WIDTH, &pick, cap)),
                Value::F32s(gather(&edge_runs, &edge_xyz, EDGE_WIDTH, &pick, cap)),
            ]))
        }
        2 => {
            // 4002 objectCorners(runs, positions, matrices, identity, obj): the object's triangles in the world (9 a triangle)
            let w = World::read(&input)?;
            let obj = num_of(input.at(4), "the object is a number")? as i32;
            Ok(Value::F32s(object_corners(&w, obj)))
        }
        3 => {
            // 4003 cornersMatch(runs, positions, matrices, identity, obj, corners): [set, triangle, the 9 world corners],
            // or nothing when no triangle matches
            let w = World::read(&input)?;
            let obj = num_of(input.at(4), "the object is a number")? as i32;
            let c = match input.at(5) {
                Value::F64s(c) if c.len() == 9 => c.as_slice(),
                _ => return Err(to_typescript("the corners are 9 numbers")),
            };
            Ok(Value::Nums(match first_match(&w, obj, c) {
                None => Vec::new(),
                Some((k, t, world)) => {
                    let mut out = vec![k as f64, t as f64];
                    out.extend(world.iter().map(|&v| v as f64));
                    out
                }
            }))
        }
        _ => Err(format!("no operation {own} in module 40")),
    }
}
