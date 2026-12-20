//! The 3D solid tools' pure maths (web/packages/geom/src/solidTools.ts), as geom module 30: op 3003 ringLines, op 3004
//! ringSlabsOf (each shape's outer ring and holes as slabs, through solid.rs's ring_slab and nested_rings, the same
//! steps as solidOps' ops 523 and 525), op 3005 aboveLayer (a solid's faces with z lowered by the layer's elevation).
//! Each TypeScript step is kept in the same order, so the numbers are the same to the bit.

use rodeo_format::Value;

use crate::extract::pieces;
use crate::power::thickened_surface;
use crate::solid::{healed, nested_rings, picked_edges, ring_slab};

type V3 = [f64; 3];

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// Argument 0 is the rings' points (flat, 3 numbers each), argument 1 their lengths: the rings, in order.
fn rings_arg(input: &Value) -> Result<Vec<Vec<V3>>, String> {
    let flat = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    let lens = match input.at(1) {
        Value::F64s(f) => f,
        _ => return Err("the ring lengths must be a Float64Array".into()),
    };
    let mut rings = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for &l in lens.iter() {
        let n = l as usize;
        let ring: Vec<V3> = (0..n).map(|k| [flat[(at + k) * 3], flat[(at + k) * 3 + 1], flat[(at + k) * 3 + 2]]).collect();
        at += n;
        rings.push(ring);
    }
    Ok(rings)
}

/// Argument 2 is the normal (3 numbers).
fn normal_arg(input: &Value) -> Result<V3, String> {
    match input.at(2) {
        Value::F64s(f) if f.len() == 3 => Ok([f[0], f[1], f[2]]),
        _ => Err("the normal must be a Float64Array of 3".into()),
    }
}

/// ringLines: each ring's sides and the copy `distance` along the normal (a line up from every corner of a ring of
/// eight or fewer, and from one corner in about every eighth of a larger one).
pub fn ring_lines(rings: &[Vec<V3>], normal: V3, distance: f64) -> Vec<f64> {
    let off = |p: V3| [p[0] + normal[0] * distance, p[1] + normal[1] * distance, p[2] + normal[2] * distance];
    let mut out: Vec<f64> = Vec::new();
    for ring in rings {
        let n = ring.len();
        // Math.ceil(n / 8) for a ring with corners
        let step = (n + 7) / 8;
        for i in 0..n {
            let p = ring[i];
            let q = ring[(i + 1) % n];
            let (op, oq) = (off(p), off(q));
            out.extend_from_slice(&p);
            out.extend_from_slice(&q);
            out.extend_from_slice(&op);
            out.extend_from_slice(&oq);
            if n <= 8 || i % step == 0 {
                out.extend_from_slice(&p);
                out.extend_from_slice(&op);
            }
        }
    }
    out
}

/// ringSlabsOf: for each shape nestedRings finds, [outer slab, [hole slabs]], each slab a [0, triangles] or [1, message].
pub fn ring_slabs_of(rings: &[Vec<V3>], normal: V3, distance: f64) -> Value {
    Value::Arr(
        nested_rings(rings, normal)
            .into_iter()
            .map(|(outer, holes)| {
                Value::Arr(vec![
                    ring_slab(&rings[outer], normal, distance),
                    Value::Arr(holes.into_iter().map(|h| ring_slab(&rings[h], normal, distance)).collect()),
                ])
            })
            .collect(),
    )
}

/// aboveLayer: every whole face (9 numbers) of the flat triangles, its z lowered by `base`.
pub fn above_layer(tris: &[f64], base: f64) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let mut i = 0usize;
    while i + 8 < tris.len() {
        for k in 0..9 {
            out.push(tris[i + k] - if k % 3 == 2 { base } else { 0.0 });
        }
        i += 9;
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        // ringLines(points, lengths, normal, distance)
        3 => {
            let rings = rings_arg(&input)?;
            let normal = normal_arg(&input)?;
            Ok(Value::F64s(ring_lines(&rings, normal, num(input.at(3)))))
        }
        // ringSlabsOf(points, lengths, normal, distance)
        4 => {
            let rings = rings_arg(&input)?;
            let normal = normal_arg(&input)?;
            Ok(ring_slabs_of(&rings, normal, num(input.at(3))))
        }
        // aboveLayer(triangles, base)
        5 => {
            let tris = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            Ok(Value::F64s(above_layer(tris, num(input.at(1)))))
        }
        // pickedEdges(flat edges, mode, point, normal): the indices (solid.rs picked_edges)
        6 => {
            let flat = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the edges must be a Float64Array".into()),
            };
            let point = match input.at(2) {
                Value::F64s(f) if f.len() == 3 => [f[0], f[1], f[2]],
                _ => return Err("the point must be a Float64Array of 3".into()),
            };
            let normal = normal_arg_at(&input, 3)?;
            let mode = num(input.at(1)) as u32;
            Ok(Value::Nums(picked_edges(flat, mode, point, normal)?.into_iter().map(|i| i as f64).collect()))
        }
        // sheetLines(triangles, thickness, inside): the edges of the shell a surface would make, 6 numbers each
        7 => {
            let tris = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            Ok(Value::F64s(sheet_lines(tris, num(input.at(1)), num(input.at(2)) != 0.0)?))
        }
        _ => Err(format!("no operation {own}")),
    }
}

fn normal_arg_at(input: &Value, i: usize) -> Result<V3, String> {
    match input.at(i) {
        Value::F64s(f) if f.len() == 3 => Ok([f[0], f[1], f[2]]),
        _ => Err("the normal must be a Float64Array of 3".into()),
    }
}

/// sheetLines: the edges of the shell a surface would make (or of the surface itself when it can't be thickened), 6
/// numbers an edge; nothing when the shell can't be read. A thickening that errs passes its error on, as the TypeScript does.
pub fn sheet_lines(tris: &[f64], thickness: f64, inside: bool) -> Result<Vec<f64>, String> {
    let thick = thickened_surface(tris, thickness, inside)?;
    let source = match thick {
        Ok(shell) => match healed(&shell) {
            Ok(h) => h,
            Err(_) => return Ok(Vec::new()),
        },
        Err(_) => tris.to_vec(),
    };
    Ok(match pieces(&source) {
        Ok(edges) => edges.iter().flat_map(|e| e.a.iter().chain(e.b.iter()).copied().collect::<Vec<f64>>()).collect(),
        Err(_) => Vec::new(),
    })
}
