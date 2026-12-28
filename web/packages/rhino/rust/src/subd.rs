//! subd.ts in Rust: Catmull-Clark subdivision of a SubD control net, step for step as the TypeScript (subdLevels,
//! subdivideOnce, subdivide), on rodeo-subdiv (geom/rust/subdiv) with every crease and corner infinitely sharp.

use crate::walk::nums;
use rodeo_subdiv::Mesh;
use rodeo_format::{js, Value};
use std::collections::HashSet;

/// How many quads the subdivided net may have: past it, fewer levels.
pub const SUBD_MAX_QUADS: f64 = 200_000.0;

/// The levels a net of `faces` faces (`sides` sides in all) is subdivided: up to 3, fewer for a big net.
pub fn subd_levels(sides: f64, faces: f64) -> f64 {
    if faces == 0.0 {
        return 0.0;
    }
    let mut quads = sides;
    for level in 1..=3 {
        if quads > SUBD_MAX_QUADS {
            return (level - 1) as f64;
        }
        quads *= 4.0;
    }
    3.0
}

/// A control net. Creases are kept as the numbers the input gave them (they may name no point), and corners by the
/// Map key of their number (a corner is checked by `has(i)` for each point index i).
#[derive(Clone)]
pub struct Net {
    pub points: Vec<[f64; 3]>,
    pub faces: Vec<Vec<usize>>,
    pub creases: Vec<[f64; 2]>,
    pub corners: HashSet<u64>,
}

/// The net from the TypeScript's SubDNet. A point that is not three numbers, or a face that names a point the net has
/// not (or not a whole number), is left to the TypeScript, which throws its own error for it.
pub fn net_of(v: &Value) -> Result<Net, String> {
    let bad = || rodeo_format::wasm::to_typescript("a subd net the module does not read");
    let points: Vec<[f64; 3]> = arr(v.get("points"))
        .iter()
        .map(|p| {
            let c = nums(p);
            if c.len() == 3 {
                Ok([c[0], c[1], c[2]])
            } else {
                Err(bad())
            }
        })
        .collect::<Result<_, _>>()?;
    let n = points.len() as f64;
    let faces: Vec<Vec<usize>> = arr(v.get("faces"))
        .iter()
        .map(|f| {
            nums(f)
                .into_iter()
                .map(|i| if i.fract() == 0.0 && i >= 0.0 && i < n { Ok(i as usize) } else { Err(bad()) })
                .collect::<Result<Vec<usize>, String>>()
        })
        .collect::<Result<_, _>>()?;
    let creases: Vec<[f64; 2]> = arr(v.get("creases"))
        .iter()
        .map(|c| {
            let c = nums(c);
            if c.len() == 2 {
                Ok([c[0], c[1]])
            } else {
                Err(bad())
            }
        })
        .collect::<Result<_, _>>()?;
    let corners = nums(v.get("corners")).into_iter().map(js::map_key).collect();
    Ok(Net { points, faces, creases, corners })
}

/// The net's points, faces and creases as the TypeScript's (the corners stay the caller's Set).
pub fn net_value(net: &Net) -> Value {
    let points: Vec<Value> = net.points.iter().map(|p| Value::Nums(p.to_vec())).collect();
    let faces: Vec<Value> = net.faces.iter().map(|f| Value::Nums(f.iter().map(|&i| i as f64).collect())).collect();
    let creases: Vec<Value> = net.creases.iter().map(|c| Value::Nums(c.to_vec())).collect();
    rodeo_format::Obj::new().set("points", Value::Arr(points)).set("faces", Value::Arr(faces)).set("creases", Value::Arr(creases)).into()
}

fn arr(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}

/// One level of Catmull-Clark subdivision (rodeo-subdiv), every crease and corner infinitely sharp.
pub fn subdivide_once(net: &Net) -> Net {
    let out = rodeo_subdiv::subdivide_level(&Mesh {
        points: net.points.clone(),
        faces: net.faces.clone(),
        creases: net.creases.iter().map(|c| [c[0], c[1], f64::INFINITY]).collect(),
        // a corner is a point index, so the set's keys are the numbers
        corners: net.corners.iter().map(|&k| [f64::from_bits(k), f64::INFINITY]).collect(),
        keep_corners: true,
        uvs: None,
        from: Vec::new(),
    });
    Net { points: out.points, faces: out.faces, creases: out.creases.iter().map(|c| [c[0], c[1]]).collect(), corners: net.corners.clone() }
}

/// The net subdivided `levels` times.
pub fn subdivide(net: &Net, levels: f64) -> Net {
    let mut out = net.clone();
    let mut i = 0.0;
    while i < levels {
        out = subdivide_once(&out);
        i += 1.0;
    }
    out
}
