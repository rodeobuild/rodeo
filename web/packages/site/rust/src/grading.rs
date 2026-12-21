//! siteGrading.ts's whole-grid and whole-ring work, step for step (the same float operations in the same order as the
//! TypeScript's bodies): op 101 viewField (what the eye sees over a surface, cell by cell), 102 hiddenOutlines (the hidden
//! cells as closed outlines), 103 hiddenFaces (the hidden ground as faces lying on the surface), 104 balancedPad (the
//! level pad whose cut and fill balance, by bisection), 105 gentlestSlopeFactor (the bisection over the slopes), and
//! 106 triangleFigures (each proposed triangle's cut and fill against the existing surface). The existing surface's
//! heights come from site_model's Ground (heightLookup's grid), built once per call, as the TypeScript's closure is.
//! A height that cannot be read the way the TypeScript reads it is handed back to the TypeScript (lib.rs).

use crate::site_model::{along, floor_of, surface_of, Ground};
use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::{point_in_polygon, P};
use std::collections::HashMap;

type Pt3 = [f64; 3];

/// Math.hypot(a, b).
fn hyp2(a: f64, b: f64) -> f64 {
    js::hypot(&[a, b])
}

/// Math.hypot(a, b, c).
fn hyp3(a: f64, b: f64, c: f64) -> f64 {
    js::hypot3(a, b, c)
}

fn point_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn point_list(pts: &[P]) -> Value {
    Value::Arr(pts.iter().map(|p| point_value(*p)).collect())
}

/// siteGrading's ringArea: the signed area of a ring, half its shoelace sum.
pub(crate) fn ring_area(ring: &[P]) -> f64 {
    let mut sum = 0.0;
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[(i + 1) % ring.len()];
        sum += a.x * b.y - b.x * a.y;
    }
    sum / 2.0
}

fn turn(a: P, b: P, c: P) -> f64 {
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

/// Whether any two sides of a ring that don't share a corner cross.
pub(crate) fn ring_crosses(ring: &[P]) -> bool {
    let n = ring.len();
    for i in 0..n {
        let (a, b) = (ring[i], ring[(i + 1) % n]);
        let mut j = i + 2;
        while j < n {
            if !(i == 0 && j == n - 1) {
                let (c, d) = (ring[j], ring[(j + 1) % n]);
                if turn(a, b, c) * turn(a, b, d) < 0.0 && turn(c, d, a) * turn(c, d, b) < 0.0 {
                    return true;
                }
            }
            j += 1;
        }
    }
    false
}

/// A ring's corners without doubled points or its first repeated at the end (siteGrading's corners).
pub(crate) fn corners(ring: &[P]) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &p in ring {
        let keep = match out.last() {
            None => true,
            Some(last) => hyp2(p.x - last.x, p.y - last.y) > 0.01,
        };
        if keep {
            out.push(p);
        }
    }
    if out.len() > 1 {
        let (f, l) = (out[0], out[out.len() - 1]);
        if hyp2(f.x - l.x, f.y - l.y) <= 0.01 {
            out.pop();
        }
    }
    out
}

/// The view field (viewField): the surface at each cell corner of a grid over the box, and what each cell sees from the
/// eye: 0 off the surface, 1 seen, 2 hidden.
pub struct ViewField {
    pub x0: f64,
    pub y0: f64,
    pub cell: f64,
    pub across: usize,
    pub down: usize,
    pub heights: Vec<f64>,
    pub cells: Vec<u8>,
    pub seen: f64,
    pub hidden: f64,
}

pub fn view_field(ground: &Ground, bx: [f64; 4], eye: P, eye_height: f64, most: f64) -> Option<ViewField> {
    let [bx0, by0, bx1, by1] = bx;
    let ground_z = ground.at(eye.x, eye.y)?;
    let eye_z = ground_z + eye_height;
    let cell = js::max_of(&[bx1 - bx0, by1 - by0, 1e-6]) / most;
    let across_f = js::max(1.0, ((bx1 - bx0) / cell - 1e-9).ceil());
    let down_f = js::max(1.0, ((by1 - by0) / cell - 1e-9).ceil());
    let across = across_f as usize;
    let down = down_f as usize;
    let columns = across + 1;
    let mut heights = vec![0.0f64; columns * (down + 1)];
    for j in 0..=down {
        for i in 0..=across {
            heights[j * columns + i] = ground.at(bx0 + i as f64 * cell, by0 + j as f64 * cell).unwrap_or(f64::NAN);
        }
    }
    let at = |x: f64, y: f64| -> f64 {
        let u = (x - bx0) / cell;
        let v = (y - by0) / cell;
        let i = js::min((across_f) - 1.0, js::max(0.0, floor_of(u)));
        let j = js::min((down_f) - 1.0, js::max(0.0, floor_of(v)));
        let (s, t) = (u - i, v - j);
        let k = (j as usize) * columns + i as usize;
        (heights[k] * (1.0 - s) + heights[k + 1] * s) * (1.0 - t) + (heights[k + columns] * (1.0 - s) + heights[k + columns + 1] * s) * t
    };
    let mut cells = vec![0u8; across * down];
    let mut seen = 0.0;
    let mut hidden = 0.0;
    for j in 0..down {
        for i in 0..across {
            let x = bx0 + (i as f64 + 0.5) * cell;
            let y = by0 + (j as f64 + 0.5) * cell;
            let Some(z) = ground.at(x, y) else {
                continue;
            };
            let dist = hyp2(x - eye.x, y - eye.y);
            let steps = (dist / (cell / 2.0)).ceil();
            let mut highest = f64::NEG_INFINITY;
            let mut k = 1.0;
            while k < steps {
                let t = k / steps;
                let h = at(eye.x + (x - eye.x) * t, eye.y + (y - eye.y) * t);
                if !h.is_nan() {
                    highest = js::max(highest, (h - eye_z) / (dist * t));
                }
                k += 1.0;
            }
            let blocked = dist > 0.0 && (z - eye_z) / dist < highest - 1e-9;
            cells[j * across + i] = if blocked { 2 } else { 1 };
            if blocked {
                hidden += 1.0;
            } else {
                seen += 1.0;
            }
        }
    }
    Some(ViewField { x0: bx0, y0: by0, cell, across, down, heights, cells, seen, hidden })
}

/// An insertion-ordered map of key to list (a JavaScript Map of number[]), keys as i64 (a key may be negative here).
struct Outgoing {
    keys: Vec<i64>,
    lists: Vec<Vec<i64>>,
    index: HashMap<i64, usize>,
}

impl Outgoing {
    fn add(&mut self, a: i64, b: i64) {
        match self.index.get(&a) {
            Some(&i) => self.lists[i].push(b),
            None => {
                self.index.insert(a, self.keys.len());
                self.keys.push(a);
                self.lists.push(vec![b]);
            }
        }
    }
    fn pos(&self, a: i64) -> Option<usize> {
        self.index.get(&a).copied()
    }
}

/// The hidden cells as closed outlines (hiddenOutlines), each as its points.
pub fn hidden_outlines(f: &ViewField) -> Result<Vec<Vec<P>>, String> {
    let across = f.across as i64;
    let down = f.down as i64;
    let cells = &f.cells;
    let hidden = |i: i64, j: i64| -> bool { i >= 0 && j >= 0 && i < across && j < down && cells[(j * across + i) as usize] == 2 };
    let key = |i: i64, j: i64| -> i64 { j * (across + 1) + i };
    let mut outgoing = Outgoing { keys: Vec::new(), lists: Vec::new(), index: HashMap::new() };
    for j in 0..down {
        for i in 0..across {
            if !hidden(i, j) {
                continue;
            }
            if !hidden(i, j - 1) {
                outgoing.add(key(i, j), key(i + 1, j));
            }
            if !hidden(i + 1, j) {
                outgoing.add(key(i + 1, j), key(i + 1, j + 1));
            }
            if !hidden(i, j + 1) {
                outgoing.add(key(i + 1, j + 1), key(i, j + 1));
            }
            if !hidden(i - 1, j) {
                outgoing.add(key(i, j + 1), key(i, j));
            }
        }
    }
    let stride = across + 1;
    let at_of = |k: i64| -> (i64, i64) { (k % stride, k.div_euclid(stride)) };
    let mut rings: Vec<Vec<i64>> = Vec::new();
    for s in 0..outgoing.keys.len() {
        let start = outgoing.keys[s];
        loop {
            let pos = outgoing.pos(start);
            let Some(p) = pos else { break };
            if outgoing.lists[p].is_empty() {
                break;
            }
            let mut ring: Vec<i64> = Vec::new();
            let mut at = start;
            let mut from = start;
            loop {
                ring.push(at);
                let Some(q) = outgoing.pos(at) else {
                    return Err(to_typescript("a hidden outline with no edge out"));
                };
                let list = &mut outgoing.lists[q];
                if list.is_empty() {
                    return Err(to_typescript("a hidden outline with no edge out"));
                }
                // where two patches touch at a corner, keep to this one: the left turn
                let mut pick = 0usize;
                if list.len() > 1 && from != at {
                    let (fi, fj) = at_of(from);
                    let (ai, aj) = at_of(at);
                    pick = list
                        .iter()
                        .position(|&n| {
                            let (ni, nj) = at_of(n);
                            (ai - fi) * (nj - aj) - (aj - fj) * (ni - ai) > 0
                        })
                        .unwrap_or(0);
                }
                let next = list.remove(pick);
                from = at;
                at = next;
                if at == start {
                    break;
                }
            }
            rings.push(ring);
        }
    }
    let area_of = |ring: &[i64]| -> f64 {
        let mut sum = 0.0;
        for (n, &k) in ring.iter().enumerate() {
            let (x0, y0) = at_of(k);
            let (x1, y1) = at_of(ring[(n + 1) % ring.len()]);
            sum += (x0 as f64) * (y1 as f64) - (x1 as f64) * (y0 as f64);
        }
        sum / 2.0
    };
    let mut outer: Vec<Vec<i64>> = rings.iter().filter(|r| area_of(r) > 0.0).cloned().collect();
    let left_of = |ring: &[i64]| -> i64 {
        let mut best = ring[0];
        for &k in ring {
            let (i, j) = at_of(k);
            let (bi, bj) = at_of(best);
            if i < bi || (i == bi && j < bj) {
                best = k;
            }
        }
        best
    };
    let mut holes: Vec<(Vec<i64>, i64)> = rings.iter().filter(|r| area_of(r) < 0.0).map(|r| (r.clone(), left_of(r))).collect();
    js::sort_by(&mut holes, |a, b| {
        let (ai, aj) = at_of(a.1);
        let (bi, bj) = at_of(b.1);
        let d = (ai - bi) as f64;
        if d != 0.0 {
            d
        } else {
            (aj - bj) as f64
        }
    });
    for (ring, left) in holes {
        let (hi, hj) = at_of(left);
        let mut k = hi - 1;
        while hidden(k - 1, hj) {
            k -= 1;
        }
        // the edge up that side comes down into this corner
        let target = key(k, hj);
        let above = key(k, hj + 1);
        let mut host: Option<usize> = None;
        let mut place: i64 = -1;
        for (c, candidate) in outer.iter().enumerate() {
            let len = candidate.len();
            let found = (0..len).find(|&n| candidate[n] == target && candidate[(n + len - 1) % len] == above);
            if let Some(n) = found {
                place = n as i64;
                host = Some(c);
                break;
            }
        }
        let Some(h) = host else { continue };
        let from = ring.iter().position(|&v| v == left).unwrap_or(0);
        let mut round: Vec<i64> = Vec::new();
        round.extend_from_slice(&ring[from..]);
        round.extend_from_slice(&ring[..from]);
        round.push(left);
        let at = (place + 1) as usize;
        let host_ring = &mut outer[h];
        let mut tail = round;
        tail.push(target);
        host_ring.splice(at..at, tail);
    }
    let mut out: Vec<Vec<P>> = Vec::new();
    for ring in &outer {
        let mut pts: Vec<P> = Vec::new();
        let len = ring.len();
        for (n, &k) in ring.iter().enumerate() {
            let (i0, j0) = at_of(ring[(n + len - 1) % len]);
            let (i, j) = at_of(k);
            let (i1, j1) = at_of(ring[(n + 1) % len]);
            // only what turns stays
            if (i - i0) * (j1 - j) - (j - j0) * (i1 - i) != 0 || (i - i0) * (i1 - i) + (j - j0) * (j1 - j) < 0 {
                pts.push(P { x: f.x0 + i as f64 * f.cell, y: f.y0 + j as f64 * f.cell });
            }
        }
        out.push(pts);
    }
    Ok(out)
}

/// The hidden ground as flat x, y, z faces lying on the surface (hiddenFaces).
pub fn hidden_faces(f: &ViewField, every: usize, lift: f64) -> Vec<Vec<f64>> {
    let columns = f.across + 1;
    let mut out: Vec<Vec<f64>> = Vec::new();
    let mut j = 0;
    while j + every <= f.down {
        let mut i = 0;
        while i + every <= f.across {
            let mut count = 0usize;
            for b in 0..every {
                for a in 0..every {
                    if f.cells[(j + b) * f.across + i + a] == 2 {
                        count += 1;
                    }
                }
            }
            if count * 2 >= every * every {
                let corners = [(i, j), (i + every, j), (i + every, j + every), (i, j + every)];
                let zs: Vec<f64> = corners.iter().map(|&(u, v)| f.heights[v * columns + u] + lift).collect();
                if !zs.iter().any(|z| z.is_nan()) {
                    let mut face: Vec<f64> = Vec::with_capacity(12);
                    for (c, &(u, v)) in corners.iter().enumerate() {
                        face.push(f.x0 + u as f64 * f.cell);
                        face.push(f.y0 + v as f64 * f.cell);
                        face.push(zs[c]);
                    }
                    out.push(face);
                }
            }
            i += every;
        }
        j += every;
    }
    out
}

/// balancedPad's answer: the pad, or the reason there is none.
pub enum Balanced {
    Pad { ring: Vec<P>, elevation: f64, cut: f64, fill: f64 },
    Outside,
    TooLow,
}

/// A level pad inside grade limits at the height that balances cut and fill (balancedPad).
pub fn balanced_pad(limit: &[P], ground: &Ground, slopes: &[f64], step: f64) -> Result<Balanced, String> {
    let ring = corners(limit);
    let n = ring.len();
    if n < 3 {
        return Ok(Balanced::Outside);
    }
    let sign = if ring_area(&ring) >= 0.0 { 1.0 } else { -1.0 };
    let samples = along(&ring, step);
    let mut outline: Vec<Pt3> = Vec::with_capacity(samples.len());
    for q in &samples {
        match ground.at(q.x, q.y) {
            None => return Ok(Balanced::Outside),
            Some(z) => outline.push([q.x, q.y, z]),
        }
    }
    let mut grounds: Vec<Vec<f64>> = Vec::with_capacity(n);
    for i in 0..n {
        let (a, b) = (ring[i], ring[(i + 1) % n]);
        let parts = js::min(60.0, js::max(1.0, (hyp2(b.x - a.x, b.y - a.y) / step).ceil()));
        let mut list: Vec<f64> = Vec::new();
        let mut k = 0.0;
        while k <= parts {
            match ground.at(a.x + ((b.x - a.x) * k) / parts, a.y + ((b.y - a.y) * k) / parts) {
                None => return Ok(Balanced::Outside),
                Some(z) => list.push(z),
            }
            k += 1.0;
        }
        grounds.push(list);
    }
    struct Side {
        a: P,
        u: P,
        inward: P,
    }
    let sides: Vec<Side> = (0..n)
        .map(|i| {
            let a = ring[i];
            let b = ring[(i + 1) % n];
            let len = {
                let l = hyp2(b.x - a.x, b.y - a.y);
                if l == 0.0 || l.is_nan() {
                    1.0
                } else {
                    l
                }
            };
            let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
            Side { a, u, inward: P { x: -sign * u.y, y: sign * u.x } }
        })
        .collect();
    // the pad's outline at a height, or None when it no longer fits
    let pad_at = |elevation: f64| -> Option<Vec<P>> {
        struct Line {
            x: f64,
            y: f64,
            u: P,
        }
        let lines: Vec<Line> = sides
            .iter()
            .enumerate()
            .map(|(i, side)| {
                // always a little way in, to stay off the limit's own outline
                let mut worst = f64::NEG_INFINITY;
                let mut nan = false;
                for &z in &grounds[i] {
                    let d = (elevation - z).abs();
                    if d.is_nan() {
                        nan = true;
                    }
                    worst = js::max(worst, d);
                }
                let worst = if nan { f64::NAN } else { worst };
                let slope = slopes.get(i).copied().unwrap_or(f64::NAN);
                let slope = if slope == 0.0 || slope.is_nan() { 1e-9 } else { slope };
                let back = js::max(0.5, worst / slope);
                Line { x: side.a.x + side.inward.x * back, y: side.a.y + side.inward.y * back, u: side.u }
            })
            .collect();
        let mut out: Vec<P> = Vec::with_capacity(n);
        for i in 0..n {
            let (p, q) = (&lines[(i + n - 1) % n], &lines[i]);
            let cross = p.u.x * q.u.y - p.u.y * q.u.x;
            if cross.abs() < 1e-6 {
                out.push(P { x: q.x, y: q.y });
            } else {
                let t = ((q.x - p.x) * q.u.y - (q.y - p.y) * q.u.x) / cross;
                out.push(P { x: p.x + p.u.x * t, y: p.y + p.u.y * t });
            }
        }
        for i in 0..n {
            let (a, b) = (out[i], out[(i + 1) % n]);
            if (b.x - a.x) * sides[i].u.x + (b.y - a.y) * sides[i].u.y <= 0.0 {
                return None;
            }
        }
        if ring_crosses(&out) || ring_area(&out) * sign <= 0.0 {
            return None;
        }
        if out.iter().all(|&p| point_in_polygon(p, &ring)) {
            Some(out)
        } else {
            None
        }
    };
    // the ground inside, on a grid, to weigh the two against
    let xs: Vec<f64> = ring.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = ring.iter().map(|p| p.y).collect();
    let (x0, x1, y0, y1) = (js::min_of(&xs), js::max_of(&xs), js::min_of(&ys), js::max_of(&ys));
    let across = 96;
    let w = (x1 - x0) / across as f64;
    let h = (y1 - y0) / across as f64;
    let mut inside: Vec<(f64, f64, f64)> = Vec::new();
    for i in 0..across {
        for j in 0..across {
            let p = P { x: x0 + (i as f64 + 0.5) * w, y: y0 + (j as f64 + 0.5) * h };
            if !point_in_polygon(p, &ring) {
                continue;
            }
            if let Some(z) = ground.at(p.x, p.y) {
                inside.push((p.x, p.y, z));
            }
        }
    }
    if inside.is_empty() {
        return Ok(Balanced::Outside);
    }
    let mut total = 0.0;
    for p in &inside {
        total += p.2;
    }
    let mean = total / inside.len() as f64;
    // cut and fill of a pad at an elevation, against the ground inside
    let weigh = |elevation: f64, pad: &[P]| -> Result<(f64, f64), String> {
        let mut raw: Vec<Pt3> = Vec::new();
        for q in along(pad, step) {
            raw.push([q.x, q.y, elevation]);
        }
        raw.extend_from_slice(&outline);
        let surface = surface_of(&raw, Some(&ring));
        let at = match surface {
            Some((points, triangles)) => Ground::new(points, triangles),
            None => None,
        };
        let mut cut = 0.0;
        let mut fill = 0.0;
        for &(px, py, pz) in &inside {
            let now = match &at {
                Some(g) => g.at(px, py).unwrap_or(pz),
                None => pz,
            };
            if now > pz {
                fill += (now - pz) * w * h;
            } else {
                cut += (pz - now) * w * h;
            }
        }
        Ok((cut, fill))
    };
    let mut all: Vec<f64> = inside.iter().map(|p| p.2).collect();
    all.extend(outline.iter().map(|p| p[2]));
    let mut lo = js::min_of(&all);
    let mut hi = js::max_of(&all);
    let mut k = 0;
    while k < 40 && hi - lo > 0.5 {
        let mid = (lo + hi) / 2.0;
        let net = match pad_at(mid) {
            Some(pad) => {
                let (cut, fill) = weigh(mid, &pad)?;
                fill - cut
            }
            // beyond where it fits, the way back is towards the ground's middle
            None => mid - mean,
        };
        if net > 0.0 {
            hi = mid;
        } else {
            lo = mid;
        }
        k += 1;
    }
    let elevation = (lo + hi) / 2.0;
    let Some(pad) = pad_at(elevation) else {
        return Ok(Balanced::TooLow);
    };
    let (cut, fill) = weigh(elevation, &pad)?;
    // cornered at the edge of where it fits, it isn't balanced at all
    if (fill - cut).abs() > js::max(cut + fill, 1.0) * 0.1 {
        return Ok(Balanced::TooLow);
    }
    Ok(Balanced::Pad { ring: pad, elevation, cut, fill })
}

/// gentlestSlopeFactor: the multiple of the slopes that leaves room for a balanced pad, or None when none up to 20.
pub fn gentlest_slope_factor(limit: &[P], ground: &Ground, slopes: &[f64], step: f64) -> Result<Option<f64>, String> {
    let works = |f: f64| -> Result<bool, String> {
        let scaled: Vec<f64> = slopes.iter().map(|v| v * f).collect();
        Ok(matches!(balanced_pad(limit, ground, &scaled, step)?, Balanced::Pad { .. }))
    };
    if !works(20.0)? {
        return Ok(None);
    }
    let (mut lo, mut hi) = (1.0f64, 20.0f64);
    for _ in 0..12 {
        let mid = (lo * hi).sqrt();
        if works(mid)? {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    // a little over, so it works when typed rounded
    Ok(Some(hi * 1.1))
}

/// triangleFigures: each proposed triangle's figures against the existing surface's heights at a grid in it.
pub fn triangle_figures(proposed: (&[Pt3], &[usize]), existing: &Ground, datum: f64) -> Value {
    let (points, triangles) = proposed;
    let mut bx0 = f64::INFINITY;
    let mut by0 = f64::INFINITY;
    let mut bx1 = f64::NEG_INFINITY;
    let mut by1 = f64::NEG_INFINITY;
    for p in points {
        if p[0] < bx0 {
            bx0 = p[0];
        }
        if p[0] > bx1 {
            bx1 = p[0];
        }
        if p[1] < by0 {
            by0 = p[1];
        }
        if p[1] > by1 {
            by1 = p[1];
        }
    }
    let reach = {
        let r = js::max(bx1 - bx0, by1 - by0) / 128.0;
        if r == 0.0 || r.is_nan() {
            1.0
        } else {
            r
        }
    };
    let mut out: Vec<Value> = Vec::with_capacity(triangles.len() / 3);
    let mut t = 0;
    while t < triangles.len() {
        let (a, b, c) = (points[triangles[t]], points[triangles[t + 1]], points[triangles[t + 2]]);
        let plan = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0;
        let longest = js::max_of(&[hyp2(b[0] - a[0], b[1] - a[1]), hyp2(c[0] - b[0], c[1] - b[1]), hyp2(a[0] - c[0], a[1] - c[1])]);
        let parts = js::min(48.0, js::max(2.0, (longest / reach).ceil()));
        let np = parts as usize;
        // the grid's points, row by row: both surfaces' heights at each, (was, now)
        let mut grid: Vec<Vec<(Pt3, f64)>> = Vec::with_capacity(np + 1);
        for i in 0..=np {
            let mut row: Vec<(Pt3, f64)> = Vec::with_capacity(np - i + 1);
            for j in 0..=(np - i) {
                let (u, v) = (i as f64 / parts, j as f64 / parts);
                let w = 1.0 - u - v;
                let x = a[0] * w + b[0] * u + c[0] * v;
                let y = a[1] * w + b[1] * u + c[1] * v;
                let now = a[2] * w + b[2] * u + c[2] * v;
                let was = existing.at(x, y).unwrap_or(now);
                row.push(([x, y, was], now));
            }
            grid.push(row);
        }
        let piece = plan / (parts * parts);
        let (mut existing_area, mut existing_volume, mut cut, mut fill) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let mut take = |p: (Pt3, f64), q: (Pt3, f64), r: (Pt3, f64)| {
            existing_area += area3(p.0, q.0, r.0);
            existing_volume += (piece * (js::max(0.0, p.0[2] - datum) + js::max(0.0, q.0[2] - datum) + js::max(0.0, r.0[2] - datum))) / 3.0;
            let change = (p.1 - p.0[2] + q.1 - q.0[2] + r.1 - r.0[2]) / 3.0;
            if change > 0.0 {
                fill += change * piece;
            } else {
                cut -= change * piece;
            }
        };
        for i in 0..np {
            for j in 0..(np - i) {
                take(grid[i][j], grid[i + 1][j], grid[i][j + 1]);
                if j + 1 < np - i {
                    take(grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
                }
            }
        }
        let centre = P { x: (a[0] + b[0] + c[0]) / 3.0, y: (a[1] + b[1] + c[1]) / 3.0 };
        out.push(Value::from(
            Obj::new()
                .set("index", (t / 3 + 1) as f64)
                .set("corners", Value::Arr(vec![Value::Nums(a.to_vec()), Value::Nums(b.to_vec()), Value::Nums(c.to_vec())]))
                .set("centre", point_value(centre))
                .set("projected", plan)
                .set("existingArea", existing_area)
                .set("proposedArea", area3(a, b, c))
                .set("existingVolume", existing_volume)
                .set("proposedVolume", (plan * (js::max(0.0, a[2] - datum) + js::max(0.0, b[2] - datum) + js::max(0.0, c[2] - datum))) / 3.0)
                .set("cut", cut)
                .set("fill", fill),
        ));
        t += 3;
    }
    Value::Arr(out)
}

fn area3(a: Pt3, b: Pt3, c: Pt3) -> f64 {
    let (ux, uy, uz) = (b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let (vx, vy, vz) = (c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    hyp3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2.0
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number is expected".to_string())
}

fn box_of(v: &Value) -> Result<[f64; 4], String> {
    let n = v.nums().ok_or("the box is four numbers")?;
    if n.len() != 4 {
        return Err("the box is four numbers".into());
    }
    Ok([n[0], n[1], n[2], n[3]])
}

fn point_of(v: &Value) -> Result<P, String> {
    let n = v.nums().ok_or("a point is two numbers")?;
    if n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    Ok(P { x: n[0], y: n[1] })
}

fn ground_input(input: &Value, at: usize) -> Result<Ground, String> {
    let points = points3(input.at(at))?;
    let triangles = indices(input.at(at + 1), points.len())?;
    Ground::new(points, triangles).ok_or_else(|| to_typescript("the surface has no grid to look in"))
}

fn view_field_value(f: &ViewField) -> Value {
    Value::from(
        Obj::new()
            .set("x0", f.x0)
            .set("y0", f.y0)
            .set("cell", f.cell)
            .set("across", f.across as f64)
            .set("down", f.down as f64)
            .set("heights", Value::F64s(f.heights.clone()))
            .set("cells", Value::Bytes(f.cells.clone()))
            .set("seen", f.seen)
            .set("hidden", f.hidden),
    )
}

/// The field back from its fields (the TypeScript's ViewField, as hiddenOutlines and hiddenFaces take it).
fn view_field_of(input: &Value, at: usize) -> Result<ViewField, String> {
    let cells = match input.at(at + 5) {
        Value::Bytes(b) => b.clone(),
        _ => return Err("the cells are bytes".into()),
    };
    let heights = match input.at(at + 6) {
        Value::F64s(f) => f.clone(),
        _ => return Err("the heights are a Float64Array".into()),
    };
    let across = num(input.at(at + 3))? as usize;
    let down = num(input.at(at + 4))? as usize;
    if cells.len() != across * down {
        return Err(to_typescript("the cells are not the grid"));
    }
    Ok(ViewField {
        x0: num(input.at(at))?,
        y0: num(input.at(at + 1))?,
        cell: num(input.at(at + 2))?,
        across,
        down,
        heights,
        cells,
        seen: 0.0,
        hidden: 0.0,
    })
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let ground = ground_input(input, 0)?;
            let bx = box_of(input.at(2))?;
            let eye = point_of(input.at(3))?;
            let eye_height = num(input.at(4))?;
            let most = num(input.at(5))?;
            Ok(match view_field(&ground, bx, eye, eye_height, most) {
                None => Value::Null,
                Some(f) => view_field_value(&f),
            })
        }
        2 => {
            let f = view_field_of(input, 0)?;
            let outlines = hidden_outlines(&f)?;
            Ok(Value::Arr(outlines.iter().map(|pts| point_list(pts)).collect()))
        }
        3 => {
            let f = view_field_of(input, 0)?;
            let every = num(input.at(7))?;
            let lift = num(input.at(8))?;
            if !(every >= 1.0 && every.fract() == 0.0) {
                return Err(to_typescript("the cell count is a whole number"));
            }
            let faces = hidden_faces(&f, every as usize, lift);
            Ok(Value::Arr(faces.into_iter().map(Value::Nums).collect()))
        }
        4 | 5 => {
            let limit = points2(input.at(0))?;
            let limit: Vec<P> = limit.iter().map(|p| P { x: p[0], y: p[1] }).collect();
            let ground = ground_input(input, 1)?;
            let slopes = input.at(3).nums().ok_or("the slopes are numbers")?;
            let step = num(input.at(4))?;
            if !(step > 0.0 && step.is_finite()) {
                return Err(to_typescript("the step is not a size"));
            }
            if own == 4 {
                Ok(match balanced_pad(&limit, &ground, &slopes, step)? {
                    Balanced::Outside => Value::Str("outside".into()),
                    Balanced::TooLow => Value::Str("too low".into()),
                    Balanced::Pad { ring, elevation, cut, fill } => Value::from(
                        Obj::new().set("ring", point_list(&ring)).set("elevation", elevation).set("cut", cut).set("fill", fill),
                    ),
                })
            } else {
                Ok(match gentlest_slope_factor(&limit, &ground, &slopes, step)? {
                    None => Value::Null,
                    Some(f) => Value::Num(f),
                })
            }
        }
        6 => {
            let proposed = points3(input.at(0))?;
            let tris = indices(input.at(1), proposed.len())?;
            let existing = ground_input(input, 2)?;
            let datum = num(input.at(4))?;
            Ok(triangle_figures((&proposed, &tris), &existing, datum))
        }
        _ => Err(format!("no grading operation {own}")),
    }
}
