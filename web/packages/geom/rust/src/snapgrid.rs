//! The snap grid's build (snapGrid.ts, module 60): snapsOf over flat shapes (op 6000) and the cell layout of packed
//! boxes (op 6001). Each gives the TypeScript body's answer element for element, with the same arithmetic: degToRad as
//! (deg * PI) / 180, the arc points through js::cos and js::sin, Math.min and Math.max through js::min and js::max, and
//! the cell keys through js::to_int32 (the key is (ix << 16) | (iy & 0xffff) on 32-bit ints, as JavaScript computes it).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The module's operations, by own op (op 6000 + own).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => snaps_of(&input),
        1 => grid_layout(&input),
        _ => Err(format!("no operation {}", 6000 + own)),
    }
}

/// degToRad: (deg * Math.PI) / 180, the same two roundings as the TypeScript.
fn deg_to_rad(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

/// The output being built: points (x, y, kind, owner) and edges (ends, arc, box, owner), in the order snapsOf makes them.
#[derive(Default)]
struct Out {
    points: Vec<f64>,
    edges: Vec<f64>,
}

impl Out {
    /// addPoint: points that are not finite are left out.
    fn point(&mut self, x: f64, y: f64, kind: f64, owner: f64) {
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        self.points.extend_from_slice(&[x, y, kind, owner]);
    }

    /// addStraight: an edge with a non-finite end is left out. Its arc slots and box are zero.
    fn straight(&mut self, ax: f64, ay: f64, bx: f64, by: f64, owner: f64) {
        if ![ax, ay, bx, by].iter().all(|v| v.is_finite()) {
            return;
        }
        // layout per edge (16): ends (4), arc flag (1), arc span (6), box (4), owner (1)
        let zeros = [0.0; 6];
        let box4 = [0.0; 4];
        self.edges.extend_from_slice(&[ax, ay, bx, by, 0.0]);
        self.edges.extend_from_slice(&zeros);
        self.edges.extend_from_slice(&box4);
        self.edges.push(owner);
    }

    /// An arc's edge: its box and its span (centre, radii, start and sweep in radians); its ends are zero.
    fn arc_edge(&mut self, box4: [f64; 4], span: [f64; 6], owner: f64) {
        self.edges.extend_from_slice(&[0.0, 0.0, 0.0, 0.0, 1.0]);
        self.edges.extend_from_slice(&span);
        self.edges.extend_from_slice(&box4);
        self.edges.push(owner);
    }
}

/// snapsOf: input [kinds, counts, flags, xy, arcs], one entry per object. kinds: 0 nothing, 1 a poly (points as
/// x, y pairs in xy, counts[i] of them), 2 an arc (arcs[6i..6i+6] = cx, cy, rx, ry, start degrees, sweep degrees).
/// flags bit 0 closes a poly, bit 1 marks a rect (its centre), bit 2 a full arc.
/// Answer: [points (x, y, kind per point), point owners, pointAt, edge ends (ax, ay, bx, by), edge arc flags and
/// spans (7 per edge: flag, cx, cy, rx, ry, a0, sweep), edge boxes (4 per edge), edge owners, edgeAt].
fn snaps_of(input: &Value) -> Result<Value, String> {
    let kinds = input.at(0).nums().ok_or("the shape kinds are numbers")?;
    let counts = input.at(1).nums().ok_or("the point counts are numbers")?;
    let flags = input.at(2).nums().ok_or("the shape flags are numbers")?;
    let xy = input.at(3).nums().ok_or("the points are numbers")?;
    let arcs = input.at(4).nums().ok_or("the arcs are numbers")?;
    let n = kinds.len();
    if counts.len() != n || flags.len() != n || arcs.len() != 6 * n {
        return Err(to_typescript("the flat shapes do not line up"));
    }
    let mut out = Out::default();
    let mut point_at: Vec<f64> = Vec::with_capacity(n + 1);
    let mut edge_at: Vec<f64> = Vec::with_capacity(n + 1);
    point_at.push(0.0);
    edge_at.push(0.0);
    let mut start = 0usize;
    for i in 0..n {
        let owner = i as f64;
        let fl = flags[i] as i64;
        let count = counts[i] as usize;
        if kinds[i] == 2.0 {
            let a = &arcs[6 * i..6 * i + 6];
            let (cx, cy, rx, ry) = (a[0], a[1], a[2], a[3]);
            out.point(cx, cy, 2.0, owner);
            let a0 = deg_to_rad(a[4]);
            let sweep = deg_to_rad(a[5]);
            if fl & 4 == 0 {
                out.point(cx + rx * js::cos(a0), cy + ry * js::sin(a0), 0.0, owner);
                let a1 = a0 + sweep;
                out.point(cx + rx * js::cos(a1), cy + ry * js::sin(a1), 0.0, owner);
            }
            let big = js::max(rx, ry);
            if !(big > 0.0) || !big.is_finite() {
                // no edge for this arc; its points stay
            } else {
                out.arc_edge([cx - big, cy - big, cx + big, cy + big], [cx, cy, rx, ry, a0, sweep], owner);
            }
        } else if kinds[i] == 1.0 && count > 0 {
            let p = |j: usize| (xy[2 * (start + j)], xy[2 * (start + j) + 1]);
            for j in 0..count {
                let (x, y) = p(j);
                out.point(x, y, 0.0, owner);
            }
            if fl & 2 != 0 && count == 4 {
                let (x0, y0) = p(0);
                let (x2, y2) = p(2);
                out.point((x0 + x2) / 2.0, (y0 + y2) / 2.0, 2.0, owner);
            }
            let closed = fl & 1 != 0;
            let segs = if closed { count } else { count - 1 };
            for j in 0..segs {
                let (ax, ay) = p(j);
                let (bx, by) = p((j + 1) % count);
                if ax == bx && ay == by {
                    continue;
                }
                out.point((ax + bx) / 2.0, (ay + by) / 2.0, 1.0, owner);
                out.straight(ax, ay, bx, by, owner);
            }
        }
        start += count;
        point_at.push((out.points.len() / 4) as f64);
        edge_at.push((out.edges.len() / 16) as f64);
    }
    let np = out.points.len() / 4;
    let ne = out.edges.len() / 16;
    let mut px = Vec::with_capacity(3 * np);
    let mut po = Vec::with_capacity(np);
    for p in out.points.chunks_exact(4) {
        px.extend_from_slice(&p[0..3]);
        po.push(p[3]);
    }
    let mut ends = Vec::with_capacity(4 * ne);
    let mut arc = Vec::with_capacity(7 * ne);
    let mut boxes = Vec::with_capacity(4 * ne);
    let mut eo = Vec::with_capacity(ne);
    for e in out.edges.chunks_exact(16) {
        ends.extend_from_slice(&e[0..4]);
        arc.extend_from_slice(&e[4..11]);
        boxes.extend_from_slice(&e[11..15]);
        eo.push(e[15]);
    }
    Ok(Value::Arr(vec![
        Value::Nums(px),
        Value::Nums(po),
        Value::Nums(point_at),
        Value::Nums(ends),
        Value::Nums(arc),
        Value::Nums(boxes),
        Value::Nums(eo),
        Value::Nums(edge_at),
    ]))
}

/// The key of a cell: (ix << 16) | (iy & 0xffff) on JavaScript's 32-bit ints.
fn key_of(ix: f64, iy: f64) -> f64 {
    (((js::to_int32(ix)) << 16) | (js::to_int32(iy) & 0xffff)) as f64
}

/// gridLayout: input [boxes] (four numbers per box: x0, y0, x1, y1). Answer [head, spanning, keys, items]: the head is
/// x0, y0, x1, y1 (the box round them all), origin x, origin y and the cell size; spanning lists the boxes too big
/// for the cells; keys and items are the (key, box) pairs in the order the TypeScript puts them in the cells.
fn grid_layout(input: &Value) -> Result<Value, String> {
    let b = input.at(0).nums().ok_or("the boxes are numbers")?;
    if b.len() % 4 != 0 {
        return Err(to_typescript("the boxes do not line up"));
    }
    let n = b.len() / 4;
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for i in 0..n {
        x0 = js::min(x0, b[4 * i]);
        y0 = js::min(y0, b[4 * i + 1]);
        x1 = js::max(x1, b[4 * i + 2]);
        y1 = js::max(y1, b[4 * i + 3]);
    }
    let span = js::max(js::max(x1 - x0, y1 - y0), 1e-9);
    let (ox, oy) = (x0, y0);
    let cell = span / js::max(8.0, (n as f64).sqrt());
    let mut spanning: Vec<f64> = Vec::new();
    let mut keys: Vec<f64> = Vec::new();
    let mut items: Vec<f64> = Vec::new();
    for i in 0..n {
        let c0 = ((b[4 * i] - ox) / cell).floor();
        let c1 = ((b[4 * i + 2] - ox) / cell).floor();
        let r0 = ((b[4 * i + 1] - oy) / cell).floor();
        let r1 = ((b[4 * i + 3] - oy) / cell).floor();
        if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > 64.0 {
            spanning.push(i as f64);
            continue;
        }
        let mut ix = c0;
        while ix <= c1 {
            let mut iy = r0;
            while iy <= r1 {
                keys.push(key_of(ix, iy));
                items.push(i as f64);
                iy += 1.0;
            }
            ix += 1.0;
        }
    }
    Ok(Value::Arr(vec![
        Value::Nums(vec![x0, y0, x1, y1, ox, oy, cell]),
        Value::Nums(spanning),
        Value::Nums(keys),
        Value::Nums(items),
    ]))
}
