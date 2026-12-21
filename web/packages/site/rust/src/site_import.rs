//! The geometry of an OpenStreetMap import in Rust (module 54), step for step as shapes.ts has it, so the same values to the
//! bit: op 5401 polygonCentroid (the centre of mass of a polygon, or the mean of its corners when it has no area), op 5402
//! stitchRings (the open ways of a multipolygon joined into closed rings: the pool popped last first, each ring grown at
//! either end by the first piece that fits), op 5403 ringsWithHoles (each inner ring given to the first outer ring that
//! holds its first corner). The walk over the OpenStreetMap elements and their tags (osm.ts) stays in TypeScript.

use crate::points2;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;

/// shapes.ts's EPS, the tolerance of samePoint and of the degenerate-area test of polygonCentroid.
const EPS: f64 = 1e-9;

fn same_point(a: P, b: P) -> bool {
    (a.x - b.x).abs() <= EPS && (a.y - b.y).abs() <= EPS
}

/// shapes.ts's polygonArea: half the signed area of a ring.
fn polygon_area(points: &[P]) -> f64 {
    let mut a = 0.0;
    for i in 0..points.len() {
        let p = points[i];
        let q = points[(i + 1) % points.len()];
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/// polygonCentroid: the centre of mass of a polygon's area; the mean of its corners when it has no area (or none).
pub fn polygon_centroid(points: &[P]) -> P {
    let area = polygon_area(points);
    if area.abs() < EPS {
        let n = js::max(points.len() as f64, 1.0);
        let sx = points.iter().fold(0.0, |s, p| s + p.x);
        let sy = points.iter().fold(0.0, |s, p| s + p.y);
        return P { x: sx / n, y: sy / n };
    }
    let (mut cx, mut cy) = (0.0, 0.0);
    for i in 0..points.len() {
        let p = points[i];
        let q = points[(i + 1) % points.len()];
        let f = p.x * q.y - q.x * p.y;
        cx += (p.x + q.x) * f;
        cy += (p.y + q.y) * f;
    }
    P { x: cx / (6.0 * area), y: cy / (6.0 * area) }
}

/// stitchRings: the open lines joined end to end into closed rings. The last piece of the pool is taken first and grown
/// at its tail, then at its head, by the first piece in the pool that fits either end; a ring is kept when it closes.
pub fn stitch_rings(lines: &[Vec<P>]) -> Vec<Vec<P>> {
    let mut pool: Vec<Vec<P>> = lines.iter().filter(|l| l.len() >= 2).cloned().collect();
    let mut rings: Vec<Vec<P>> = Vec::new();
    let is_closed = |r: &[P]| r.len() >= 4 && same_point(r[0], r[r.len() - 1]);
    while let Some(mut ring) = pool.pop() {
        let mut joined = true;
        while !is_closed(&ring) && joined {
            joined = false;
            for i in 0..pool.len() {
                let piece = &pool[i];
                let head = ring[0];
                let tail = ring[ring.len() - 1];
                let last = piece.len() - 1;
                if same_point(tail, piece[0]) {
                    ring.extend_from_slice(&piece[1..]);
                } else if same_point(tail, piece[last]) {
                    ring.extend(piece[..last].iter().rev());
                } else if same_point(head, piece[last]) {
                    let mut next: Vec<P> = piece[..last].to_vec();
                    next.extend_from_slice(&ring);
                    ring = next;
                } else if same_point(head, piece[0]) {
                    let mut next: Vec<P> = piece[1..].iter().rev().copied().collect();
                    next.extend_from_slice(&ring);
                    ring = next;
                } else {
                    continue;
                }
                pool.remove(i);
                joined = true;
                break;
            }
        }
        if is_closed(&ring) {
            rings.push(ring);
        }
    }
    rings
}

/// shapes.ts's pointInRing: even-odd, whether a point is inside a ring (a closing point repeated or not).
pub fn point_in_ring(p: P, ring: &[P]) -> bool {
    let mut inside = false;
    let mut j = ring.len().wrapping_sub(1);
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// ringsWithHoles: each outer ring with the inner rings it holds, an inner ring going to the first outer ring whose box
/// and outline hold its first corner. An inner ring with no corners is handed back (the TypeScript throws on it).
pub fn rings_with_holes(outers: &[Vec<P>], inners: &[Vec<P>]) -> Result<Vec<Vec<Vec<P>>>, String> {
    let boxes: Vec<[f64; 4]> = outers
        .iter()
        .map(|r| {
            let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            for p in r {
                x0 = js::min(x0, p.x);
                y0 = js::min(y0, p.y);
                x1 = js::max(x1, p.x);
                y1 = js::max(y1, p.y);
            }
            [x0, y0, x1, y1]
        })
        .collect();
    let mut holes: Vec<Vec<Vec<P>>> = vec![Vec::new(); outers.len()];
    for inner in inners {
        let Some(&p) = inner.first() else {
            return Err(to_typescript("an inner ring has no corner"));
        };
        let found = (0..outers.len()).find(|&i| {
            let b = boxes[i];
            p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3] && point_in_ring(p, &outers[i])
        });
        if let Some(k) = found {
            holes[k].push(inner.clone());
        }
    }
    Ok(outers
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let mut one = vec![o.clone()];
            one.extend(holes[i].iter().cloned());
            one
        })
        .collect())
}

fn ring_value(pts: &[P]) -> Value {
    Value::F64s(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn rings_of(v: &Value) -> Result<Vec<Vec<P>>, String> {
    let list = v.as_arr().ok_or_else(|| to_typescript("the rings are a list"))?;
    list.iter()
        .map(|r| Ok(points2(r)?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect()))
        .collect()
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let pts: Vec<P> = points2(input.at(0))?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect();
            let c = polygon_centroid(&pts);
            Ok(Value::F64s(vec![c.x, c.y]))
        }
        2 => {
            let lines = rings_of(input.at(0))?;
            Ok(Value::Arr(stitch_rings(&lines).iter().map(|r| ring_value(r)).collect()))
        }
        3 => {
            let outers = rings_of(input.at(0))?;
            let inners = rings_of(input.at(1))?;
            let out = rings_with_holes(&outers, &inners)?;
            Ok(Value::Arr(
                out.iter()
                    .map(|one| {
                        let holes: Vec<Value> = one[1..].iter().map(|h| ring_value(h)).collect();
                        Value::Arr(vec![ring_value(&one[0]), Value::Arr(holes)])
                    })
                    .collect(),
            ))
        }
        _ => Err(format!("no site import operation {own}")),
    }
}
