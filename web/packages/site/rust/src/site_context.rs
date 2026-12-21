//! Site Context's ground in Rust (module 52), step for step as writer.ts and ground3d.ts and shapes.ts have them, so the
//! same values to the bit: op 5201 the faces of a batch of an import's features laid on the site model's surface (the
//! groundOf closure, areaFaces, stripFaces and groundFaces, with drape's splits), op 5202 keyhole (the outline of a
//! polygon with holes, as one ring cut to each hole). The surface's height at a place is site_model.rs's Ground (the
//! heightLookup grid, cached by ground_cache.rs), and the ground's last height is carried in and out of each batch, as
//! the TypeScript closure keeps it between features.

use crate::earcut::earcut;
use crate::ground_cache::cached_ground;
use crate::ground_shapes::{dedupe, offset_line};
use crate::site_model::Ground;
use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;

/// shapes.ts's EPS: the tolerance of samePoint.
const EPS: f64 = 1e-9;
/// ground3d.ts's constants: a surface is kept this far above the ground (mm) and the least the ground may rise into its
/// lift, a triangle is split where the ground falls away under it by more than FLOAT_MM, down to SMALLEST_MM, MOST_SPLITS deep.
const CLEAR_MM: f64 = 50.0;
const LEAST_RISE_MM: f64 = 30.0;
const FLOAT_MM: f64 = 300.0;
const SMALLEST_MM: f64 = 1500.0;
const MOST_SPLITS: usize = 16;
/// offsetLine's miter limit when a strip is laid (the TypeScript's default).
const MITER: f64 = 2.0;
/// keyhole's cap on the hole corners and outline corners it tries to reach (shapes.ts).
const MOST_PAIRS: usize = 64;

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn same_point(a: P, b: P) -> bool {
    (a.x - b.x).abs() <= EPS && (a.y - b.y).abs() <= EPS
}

/// shapes.ts's polygonArea: half the signed area of a ring (positive when it turns anticlockwise).
fn polygon_area(points: &[P]) -> f64 {
    let mut a = 0.0;
    for i in 0..points.len() {
        let p = points[i];
        let q = points[(i + 1) % points.len()];
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/// ground3d.ts's openRing: the ring without its repeated points and without its closing point.
fn open_ring(points: &[P]) -> Vec<P> {
    let mut pts = dedupe(points);
    if pts.len() > 1 && same_point(pts[0], pts[pts.len() - 1]) {
        pts.pop();
    }
    pts
}

/// groundOf's closure: the surface's height at a place; a place off the surface takes the height at its nearest point
/// inside the box, and failing that the last height that was found (kept between calls, as the closure keeps it).
struct Lay<'a> {
    ground: &'a Ground,
    /// the box x0, y0, x1, y1
    bx: [f64; 4],
    last: f64,
}

impl Lay<'_> {
    fn at(&mut self, x: f64, y: f64) -> f64 {
        let mut h = self.ground.at(x, y);
        if h.is_none() {
            // just off the surface (the area's edge, a rounding away): its nearest point inside
            let [x0, y0, x1, y1] = self.bx;
            h = self.ground.at(js::min(x1 - 1.0, js::max(x0 + 1.0, x)), js::min(y1 - 1.0, js::max(y0 + 1.0, y)));
        }
        match h {
            Some(v) if v.is_finite() => {
                self.last = v;
                v
            }
            _ => self.last,
        }
    }
}

/// Twice the signed area of a triangle in plan: positive when it turns anticlockwise.
fn turn(a: P, b: P, c: P) -> f64 {
    (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
}

/// ground3d.ts's drape: a triangle laid `lift` above the ground, facing up, split along its longest side where the ground
/// under it rises into its lift or falls away from it. Faces go on `out` as nine numbers each (x, y, z of the corners).
fn drape(a: P, b: P, c: P, lay: &mut Lay, lift: f64, out: &mut Vec<f64>, depth: usize) {
    let rise = js::max(lift - CLEAR_MM, LEAST_RISE_MM);
    // whether the ground at a point is too far from the plane of the corners there (height `plane`)
    fn off(lay: &mut Lay, x: f64, y: f64, plane: f64, rise: f64) -> bool {
        let d = lay.at(x, y) - plane;
        d > rise || -d > FLOAT_MM
    }
    let za = lay.at(a.x, a.y);
    let zb = lay.at(b.x, b.y);
    let zc = lay.at(c.x, c.y);
    if depth < MOST_SPLITS {
        // the three sides: (p, q, r, height of p, height of q)
        let sides = [(a, b, c, za, zb), (b, c, a, zb, zc), (c, a, b, zc, za)];
        let mut longest = sides[0];
        let mut length = 0.0;
        let mut bends = false;
        for side in sides {
            let (p, q, _, zp, zq) = side;
            let l = js::hypot(&[q.x - p.x, q.y - p.y]);
            if l > length {
                length = l;
                longest = side;
            }
            if off(lay, (p.x + q.x) / 2.0, (p.y + q.y) / 2.0, (zp + zq) / 2.0, rise) {
                bends = true;
            }
        }
        if off(lay, (a.x + b.x + c.x) / 3.0, (a.y + b.y + c.y) / 3.0, (za + zb + zc) / 3.0, rise) {
            bends = true;
        }
        if bends && length > SMALLEST_MM {
            let (p, q, r, _, _) = longest;
            let m = P { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 };
            drape(p, m, r, lay, lift, out, depth + 1);
            drape(m, q, r, lay, lift, out, depth + 1);
            return;
        }
    }
    out.extend_from_slice(&[a.x, a.y, za + lift, b.x, b.y, zb + lift, c.x, c.y, zc + lift]);
}

/// ground3d.ts's upTriangle: a triangle laid on the ground facing up, whichever way round its corners come; none when it
/// has no area.
fn up_triangle(a: P, b: P, c: P, lay: &mut Lay, lift: f64, out: &mut Vec<f64>) {
    let t = turn(a, b, c);
    if t.abs() < 1e-6 {
        return;
    }
    if t > 0.0 {
        drape(a, b, c, lay, lift, out, 0);
    } else {
        drape(a, c, b, lay, lift, out, 0);
    }
}

/// ground3d.ts's areaFaces: an area (its outline less its holes) laid on the ground, its triangles by earcut.
fn area_faces(outer: &[P], holes: &[Vec<P>], lay: &mut Lay, lift: f64, out: &mut Vec<f64>) {
    let mut rings = vec![open_ring(outer)];
    for h in holes {
        let o = open_ring(h);
        if o.len() >= 3 {
            rings.push(o);
        }
    }
    if rings[0].len() < 3 {
        return;
    }
    let pts: Vec<P> = rings.iter().flatten().copied().collect();
    let flat: Vec<f64> = pts.iter().flat_map(|p| [p.x, p.y]).collect();
    let mut starts: Vec<usize> = Vec::new();
    let mut at = rings[0].len();
    for h in &rings[1..] {
        starts.push(at);
        at += h.len();
    }
    let tri = earcut(&flat, &starts, 2);
    let mut k = 0;
    while k + 2 < tri.len() {
        up_triangle(pts[tri[k]], pts[tri[k + 1]], pts[tri[k + 2]], lay, lift, out);
        k += 3;
    }
}

/// ground3d.ts's stripFaces: a strip `width` wide along a line, laid on the ground.
fn strip_faces(line: &[P], width: f64, lay: &mut Lay, lift: f64, out: &mut Vec<f64>) {
    let left = offset_line(line, width / 2.0, MITER);
    let right = offset_line(line, -width / 2.0, MITER);
    let n = left.len().min(right.len());
    let mut i = 0;
    while i + 1 < n {
        up_triangle(right[i], right[i + 1], left[i + 1], lay, lift, out);
        up_triangle(right[i], left[i + 1], left[i], lay, lift, out);
        i += 1;
    }
}

/// shapes.ts's crosses: whether segment ab and segment cd cross properly.
fn crosses(a: P, b: P, c: P, d: P) -> bool {
    let side = |p: P, q: P, r: P| (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    let d1 = side(c, d, a);
    let d2 = side(c, d, b);
    let d3 = side(a, b, c);
    let d4 = side(a, b, d);
    ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0))
}

fn edges_of(r: &[P]) -> Vec<(P, P)> {
    (0..r.len()).map(|i| (r[i], r[(i + 1) % r.len()])).collect()
}

/// shapes.ts's keyhole: a polygon with holes as one outline (anticlockwise), each hole (clockwise) joined to the outline by
/// a cut from its nearest corner to the nearest outline corner it reaches without crossing anything. A hole with no such
/// cut is left out (filled over).
pub fn keyhole(outer: &[P], holes: &[Vec<P>]) -> Vec<P> {
    let open = |pts: &[P]| -> Vec<P> {
        let mut out = dedupe(pts);
        if out.len() > 1 && same_point(out[0], out[out.len() - 1]) {
            out.pop();
        }
        out
    };
    let mut ring = open(outer);
    if polygon_area(&ring) < 0.0 {
        ring.reverse();
    }
    let mut pending: Vec<Vec<P>> = holes.iter().map(|h| open(h)).filter(|h| h.len() >= 3).collect();
    for h in pending.iter_mut() {
        if polygon_area(h) > 0.0 {
            h.reverse();
        }
    }
    // the holes nearest the outline first, so later ones can reach it through the holes joined before
    while !pending.is_empty() {
        let mut joined = false;
        let mut k = 0;
        while k < pending.len() && !joined {
            let hole = pending[k].clone();
            let mut walls = edges_of(&ring);
            walls.extend(edges_of(&hole));
            for (j, h) in pending.iter().enumerate() {
                if j != k {
                    walls.extend(edges_of(h));
                }
            }
            // try the hole's corners against the outline's, nearest pairs first, a bounded number of them
            let step = js::max(1.0, (hole.len() / 16) as f64) as usize;
            // (hole corner, outline corner, squared distance), kept sorted nearest first
            let mut pairs: Vec<(usize, usize, f64)> = Vec::new();
            let mut hi = 0;
            while hi < hole.len() {
                let hp = hole[hi];
                for ri in 0..ring.len() {
                    let d = js::pow(ring[ri].x - hp.x, 2.0) + js::pow(ring[ri].y - hp.y, 2.0);
                    if pairs.len() == MOST_PAIRS && d >= pairs[MOST_PAIRS - 1].2 {
                        continue;
                    }
                    let mut at = pairs.len();
                    while at > 0 && pairs[at - 1].2 > d {
                        at -= 1;
                    }
                    pairs.insert(at, (hi, ri, d));
                    if pairs.len() > MOST_PAIRS {
                        pairs.pop();
                    }
                }
                hi += step;
            }
            for &(hi, ri, _) in &pairs {
                let a = hole[hi];
                let b = ring[ri];
                if walls.iter().any(|&(p, q)| crosses(a, b, p, q)) {
                    continue;
                }
                let mut around: Vec<P> = hole[hi..].to_vec();
                around.extend_from_slice(&hole[..hi]);
                around.push(hole[hi]);
                let mut next: Vec<P> = ring[..=ri].to_vec();
                next.extend(around);
                next.extend_from_slice(&ring[ri..]);
                ring = next;
                pending.remove(k);
                joined = true;
                break;
            }
            k += 1;
        }
        // what is left can't be reached: filled over
        if !joined {
            break;
        }
    }
    ring
}

/// An x, y list (a Float64Array of pairs) as points.
fn flat_points(v: &Value) -> Result<Vec<P>, String> {
    Ok(points2(v)?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect())
}

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a number is not finite"),
    }
}

/// op 5201: input [surface points, triangles, box (x0, y0, x1, y1), the ground's last height, items]. Each item is
/// [kind (0 an area, 1 a strip), lift, width, outline or line (x, y pairs), holes (a list of x, y lists)]. The answer is
/// [one face list per item (nine numbers a face), the ground's last height after them].
fn ground_faces(input: &Value) -> Result<Value, String> {
    let points = points3(input.at(0))?;
    let triangles = indices(input.at(1), points.len())?;
    let bx = input.at(2).nums().ok_or_else(|| to_typescript("the box is a list of numbers"))?;
    if bx.len() != 4 || !bx.iter().all(|x| x.is_finite()) {
        return hand_off("the box is four finite numbers");
    }
    let last = num(input.at(3))?;
    let items = input.at(4).as_arr().ok_or_else(|| to_typescript("the items are a list"))?;
    let ground = cached_ground(points, triangles)?;
    let mut lay = Lay { ground: &ground, bx: [bx[0], bx[1], bx[2], bx[3]], last };
    let mut out: Vec<Value> = Vec::with_capacity(items.len());
    for item in items {
        let kind = num(item.at(0))?;
        let lift = num(item.at(1))?;
        let width = num(item.at(2))?;
        let pts = flat_points(item.at(3))?;
        let mut faces: Vec<f64> = Vec::new();
        if kind == 0.0 {
            let holes = match item.at(4).as_arr() {
                Some(list) => list.iter().map(flat_points).collect::<Result<Vec<_>, _>>()?,
                None => Vec::new(),
            };
            area_faces(&pts, &holes, &mut lay, lift, &mut faces);
        } else if kind == 1.0 {
            strip_faces(&pts, width, &mut lay, lift, &mut faces);
        } else {
            return hand_off("an item is an area or a strip");
        }
        out.push(Value::F64s(faces));
    }
    Ok(Value::Arr(vec![Value::Arr(out), Value::Num(lay.last)]))
}

/// op 5202: input [outline (x, y pairs), holes (a list of x, y lists)]; the answer is the keyhole ring (x, y pairs).
fn keyhole_op(input: &Value) -> Result<Value, String> {
    let outer = flat_points(input.at(0))?;
    let holes = match input.at(1).as_arr() {
        Some(list) => list.iter().map(flat_points).collect::<Result<Vec<_>, _>>()?,
        None => Vec::new(),
    };
    let ring = keyhole(&outer, &holes);
    Ok(Value::F64s(ring.iter().flat_map(|p| [p.x, p.y]).collect()))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => ground_faces(input),
        2 => keyhole_op(input),
        _ => Err(format!("no site context operation {own}")),
    }
}
