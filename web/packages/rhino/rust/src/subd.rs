//! subd.ts in Rust: Catmull-Clark subdivision of a SubD control net, step for step as the TypeScript (subdLevels,
//! subdivideOnce, subdivide). Creases stay sharp, the net's border is a crease, a corner or a point where three creases
//! meet stays put. Edges are numbered in the order the faces first make them, as the TypeScript's Map keeps them.

use crate::walk::nums;
use rodeo_format::{js, Value};
use std::collections::{HashMap, HashSet};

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

struct Edge {
    a: usize,
    b: usize,
    faces: Vec<usize>,
    sharp: bool,
    point: usize,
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

/// One level of Catmull-Clark subdivision.
pub fn subdivide_once(net: &Net) -> Net {
    let n = net.points.len();
    let nf = n as f64;
    // a Map key for the edge between two points: the TypeScript's a * n + b (or b * n + a), as a number key
    let key = |a: f64, b: f64| js::map_key(if a < b { a * nf + b } else { b * nf + a });
    // each edge once, in the order the faces first make it: its ends, the faces on it and where its new point goes
    let mut edges: Vec<Edge> = Vec::new();
    let mut index: HashMap<u64, usize> = HashMap::new();
    for (fi, f) in net.faces.iter().enumerate() {
        for i in 0..f.len() {
            let (a, b) = (f[i], f[(i + 1) % f.len()]);
            let k = key(a as f64, b as f64);
            let ei = match index.get(&k) {
                Some(&ei) => ei,
                None => {
                    edges.push(Edge { a, b, faces: Vec::new(), sharp: false, point: 0 });
                    index.insert(k, edges.len() - 1);
                    edges.len() - 1
                }
            };
            edges[ei].faces.push(fi);
        }
    }
    for c in &net.creases {
        if let Some(&ei) = index.get(&key(c[0], c[1])) {
            edges[ei].sharp = true;
        }
    }
    // an edge on the net's border is a crease too
    for e in edges.iter_mut() {
        if e.faces.len() != 2 {
            e.sharp = true;
        }
    }
    let face_pts: Vec<[f64; 3]> = net.faces.iter().map(|f| centroid(&f.iter().map(|&i| net.points[i]).collect::<Vec<_>>())).collect();
    // the new points: the old points moved (same indices), then the edges', then the faces'
    for (ei, e) in edges.iter_mut().enumerate() {
        e.point = n + ei;
    }
    let face_base = n + edges.len();

    // what meets at each point: the edges (in edge order) and the faces (each occurrence)
    let mut around: Vec<(Vec<usize>, Vec<usize>)> = vec![(Vec::new(), Vec::new()); n];
    for (ei, e) in edges.iter().enumerate() {
        around[e.a].0.push(ei);
        around[e.b].0.push(ei);
    }
    for (fi, f) in net.faces.iter().enumerate() {
        for &i in f {
            around[i].1.push(fi);
        }
    }

    let mut out: Vec<[f64; 3]> = Vec::with_capacity(n + edges.len() + net.faces.len());
    for i in 0..n {
        let p = net.points[i];
        let (es, fs) = (&around[i].0, &around[i].1);
        let sharp: Vec<usize> = es.iter().copied().filter(|&ei| edges[ei].sharp).collect();
        // a corner, a point where three creases meet, or a point on the border with no edge inside stays put
        if net.corners.contains(&js::map_key(i as f64)) || sharp.len() > 2 || es.len() <= 2 {
            out.push(p);
        } else if sharp.len() == 2 {
            // along the crease: three quarters of itself and an eighth of each neighbour on it
            let (e0, e1) = (&edges[sharp[0]], &edges[sharp[1]]);
            let q = net.points[if e0.a == i { e0.b } else { e0.a }];
            let r = net.points[if e1.a == i { e1.b } else { e1.a }];
            out.push([0, 1, 2].map(|k| (6.0 * p[k] + q[k] + r[k]) / 8.0));
        } else {
            // smooth (or a dart, one crease ending here): (F + 2R + (k − 3)P) / k
            let k = es.len() as f64;
            let f = centroid(&fs.iter().map(|&fi| face_pts[fi]).collect::<Vec<_>>());
            let r = centroid(&es.iter().map(|&ei| mid(net.points[edges[ei].a], net.points[edges[ei].b])).collect::<Vec<_>>());
            out.push([0, 1, 2].map(|c| (f[c] + 2.0 * r[c] + (k - 3.0) * p[c]) / k));
        }
    }
    for e in &edges {
        let a = net.points[e.a];
        let b = net.points[e.b];
        out.push(if e.sharp { mid(a, b) } else { centroid(&[a, b, face_pts[e.faces[0]], face_pts[e.faces[1]]]) });
    }
    out.extend(face_pts.iter().copied());

    // each face's corners become quads: corner, its next edge's point, the face's point, its last edge's point
    let mut faces: Vec<Vec<usize>> = Vec::with_capacity(net.faces.len() * 4);
    for (fi, f) in net.faces.iter().enumerate() {
        let m = f.len();
        for i in 0..m {
            let next = edges[index[&key(f[i] as f64, f[(i + 1) % m] as f64)]].point;
            let last = edges[index[&key(f[(i + m - 1) % m] as f64, f[i] as f64)]].point;
            faces.push(vec![f[i], next, face_base + fi, last]);
        }
    }
    // a crease's two halves are creases
    let mut creases: Vec<[f64; 2]> = Vec::new();
    for e in &edges {
        if !e.sharp || e.faces.len() != 2 {
            continue;
        }
        creases.push([e.a as f64, e.point as f64]);
        creases.push([e.point as f64, e.b as f64]);
    }
    Net { points: out, faces, creases, corners: net.corners.clone() }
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

fn centroid(ps: &[[f64; 3]]) -> [f64; 3] {
    let mut c = [0.0f64; 3];
    for p in ps {
        for k in 0..3 {
            c[k] += p[k];
        }
    }
    let d = js::max(1.0, ps.len() as f64);
    [c[0] / d, c[1] / d, c[2] / d]
}

fn mid(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0, (a[2] + b[2]) / 2.0]
}
