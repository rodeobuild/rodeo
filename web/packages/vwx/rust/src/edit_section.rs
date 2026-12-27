//! contours.ts's contourAt (where a plane square to an axis cuts triangles: the cut segments joined into chains, closed
//! where they meet) and edit.ts's keptPart (the part of triangles on the kept side of a section plane, its cut closed by
//! earcut). Step for step: the string keys the TypeScript uses for crossings are the rounded coordinates' bits (two numbers
//! give the same key exactly when their String forms are equal: -0 and 0 alike, NaN alike), and each Map keeps its
//! insertion order. Operations 917 (keptPart) and 918 (contourAt).

use crate::edit_solids::inside_loop;
use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// contours.ts's WELD, SAME and STRAIGHT
const WELD: f64 = 1e-5;
const SAME: f64 = 1e-6;
const STRAIGHT: f64 = 1e-9;
/// edit.ts's ON_PLANE
const ON_PLANE: f64 = 1e-7;

/// A contour: its points as x, y, z triples, and whether it closes.
pub struct Contour {
    pub points: Vec<f64>,
    pub closed: bool,
}

/// A Map key for a crossing name: the three rounded coordinates' bits, -0 as 0 and NaN as one.
type Name = [u64; 3];

fn name_bit(v: f64) -> u64 {
    let r = js::round(v / WELD);
    if r == 0.0 {
        0.0f64.to_bits()
    } else if r.is_nan() {
        f64::NAN.to_bits()
    } else {
        r.to_bits()
    }
}

fn name_of(p: &[f64; 3]) -> Name {
    [name_bit(p[0]), name_bit(p[1]), name_bit(p[2])]
}

/// A Map with its keys in insertion order.
struct OrderedMap<K: std::hash::Hash + Eq + Clone, V> {
    keys: Vec<K>,
    vals: Vec<V>,
    at: HashMap<K, usize>,
}

impl<K: std::hash::Hash + Eq + Clone, V> OrderedMap<K, V> {
    fn new() -> Self {
        OrderedMap { keys: Vec::new(), vals: Vec::new(), at: HashMap::new() }
    }
    fn get(&self, k: &K) -> Option<&V> {
        self.at.get(k).map(|&i| &self.vals[i])
    }
    fn get_mut(&mut self, k: &K) -> Option<&mut V> {
        match self.at.get(k) {
            Some(&i) => Some(&mut self.vals[i]),
            None => None,
        }
    }
    fn has(&self, k: &K) -> bool {
        self.at.contains_key(k)
    }
    fn set(&mut self, k: K, v: V) {
        match self.at.get(&k) {
            Some(&i) => self.vals[i] = v,
            None => {
                self.at.insert(k.clone(), self.keys.len());
                self.keys.push(k);
                self.vals.push(v);
            }
        }
    }
}

/// straight(a, b, c): whether b lies on the way from a to c.
fn straight(a: &[f64; 3], b: &[f64; 3], c: &[f64; 3]) -> bool {
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    let lu = js::hypot3(u[0], u[1], u[2]);
    let lv = js::hypot3(v[0], v[1], v[2]);
    if !(lu > 0.0 && lv > 0.0) {
        return true;
    }
    let cross = js::hypot3(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    cross <= STRAIGHT * lu * lv && u[0] * v[0] + u[1] * v[1] + u[2] * v[2] > 0.0
}

fn dist(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    js::hypot3(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/// tidy(pts, closed): a chain's points without repeats or points where it runs straight on.
fn tidy(pts: &[[f64; 3]], closed: bool) -> Vec<[f64; 3]> {
    let mut out: Vec<[f64; 3]> = Vec::new();
    for p in pts {
        if out.is_empty() || dist(out.last().unwrap(), p) > SAME {
            out.push(*p);
        }
    }
    if closed && out.len() > 1 && dist(&out[0], out.last().unwrap()) <= SAME {
        out.pop();
    }
    if out.len() < 3 {
        return out;
    }
    // one pass, each point against the last one kept and the next
    let mut kept = vec![out[0]];
    for i in 1..out.len() - 1 {
        if !straight(kept.last().unwrap(), &out[i], &out[i + 1]) {
            kept.push(out[i]);
        }
    }
    kept.push(*out.last().unwrap());
    if closed {
        // round the join: the last point, then the first
        if kept.len() > 3 && straight(&kept[kept.len() - 2], kept.last().unwrap(), &kept[0]) {
            kept.pop();
        }
        if kept.len() > 3 && straight(kept.last().unwrap(), &kept[0], &kept[1]) {
            kept.remove(0);
        }
    }
    kept
}

/// The chains where the plane `axis` = `at` cuts `tris` (9 numbers a triangle), contourAt step for step.
pub fn contour_at(tris: &[f64], axis: usize, at: f64) -> Vec<Contour> {
    // no corner of the body lies strictly past the plane: the body only touches it (a face on it, or its top), so no cut
    if !(tris.iter().skip(axis).step_by(3).any(|&v| v > at)) {
        return Vec::new();
    }
    let mut crossing: OrderedMap<Name, [f64; 3]> = OrderedMap::new();
    let mut links: OrderedMap<Name, Vec<Name>> = OrderedMap::new();
    let link = |links: &mut OrderedMap<Name, Vec<Name>>, a: Name, b: Name| {
        for (from, to) in [(a, b), (b, a)] {
            match links.get_mut(&from) {
                Some(l) => l.push(to),
                None => links.set(from, vec![to]),
            }
        }
    };
    let mut t = 0;
    while t + 8 < tris.len() {
        let past: Vec<bool> = (0..3).map(|k| tris[t + 3 * k + axis] >= at).collect();
        let mut cut: Vec<Name> = Vec::new();
        for (a, b) in [(0usize, 1usize), (1, 2), (2, 0)] {
            if past[a] == past[b] {
                continue;
            }
            // from the edge's end short of the plane, so both triangles on an edge find the same point
            let (ia, ib) = if past[a] { (t + 3 * b, t + 3 * a) } else { (t + 3 * a, t + 3 * b) };
            let f = (at - tris[ia + axis]) / (tris[ib + axis] - tris[ia + axis]);
            let mut pt = [0.0f64; 3];
            for (k, slot) in pt.iter_mut().enumerate() {
                *slot = if k == axis { at } else { tris[ia + k] + f * (tris[ib + k] - tris[ia + k]) };
            }
            let name = name_of(&pt);
            if !crossing.has(&name) {
                crossing.set(name, pt);
            }
            cut.push(name);
        }
        if cut.len() == 2 && cut[0] != cut[1] {
            link(&mut links, cut[0], cut[1]);
        }
        t += 9;
    }
    // step: the last neighbour of `from`, removed from the neighbour's list (its last `from`, as splice(lastIndexOf))
    let step = |links: &mut OrderedMap<Name, Vec<Name>>, from: Name| -> Option<Name> {
        let to = links.get_mut(&from)?.pop()?;
        let back = links.get_mut(&to).expect("a linked record has its back links");
        match back.iter().rposition(|&n| n == from) {
            Some(i) => {
                back.remove(i);
            }
            // splice(-1, 1): the last element goes
            None => {
                back.pop();
            }
        }
        Some(to)
    };
    let walk = |links: &mut OrderedMap<Name, Vec<Name>>, start: Name| -> Vec<Name> {
        let mut chain = vec![start];
        let mut to = step(links, start);
        while let Some(n) = to {
            chain.push(n);
            let closes = *chain.last().unwrap() == start && chain.len() > 1;
            to = if closes { None } else { step(links, n) };
        }
        chain
    };
    let mut out: Vec<Contour> = Vec::new();
    let emit = |chain: Vec<Name>, out: &mut Vec<Contour>| {
        let closed = chain.len() > 3 && chain[0] == *chain.last().unwrap();
        let end = if closed { chain.len() - 1 } else { chain.len() };
        let pts: Vec<[f64; 3]> = chain[..end].iter().map(|n| *crossing.get(n).expect("a crossing has its point")).collect();
        let pts = tidy(&pts, closed);
        if pts.len() >= if closed { 3 } else { 2 } {
            out.push(Contour { points: pts.iter().flat_map(|p| p.iter().copied()).collect(), closed });
        }
    };
    // chains with loose ends first, from those ends, then the loops left (the Map's keys in order, each read when reached)
    let mut i = 0;
    while i < links.keys.len() {
        let n = links.keys[i];
        if links.vals[i].len() % 2 == 1 {
            let chain = walk(&mut links, n);
            emit(chain, &mut out);
        }
        i += 1;
    }
    let mut i = 0;
    while i < links.keys.len() {
        let n = links.keys[i];
        while !links.vals[i].is_empty() {
            let chain = walk(&mut links, n);
            emit(chain, &mut out);
        }
        i += 1;
    }
    out
}

/// keptPart(tris, f): the part of `tris` on the kept side (f.side) of the plane through f.a along (ux, uy), each triangle
/// crossing it cut there, and the cut closed (earcut, facing the side given up).
pub fn kept_part(tris: &[f64], a: (f64, f64), ux: f64, uy: f64, side: f64) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let across = |i: usize| (tris[i + 1] - a.1) * ux - (tris[i] - a.0) * uy;
    let mut t = 0;
    while t + 8 < tris.len() {
        let mut d = [0.0f64; 3];
        for (k, slot) in d.iter_mut().enumerate() {
            let v = side * across(t + 3 * k);
            *slot = if v.abs() < ON_PLANE { 0.0 } else { v };
        }
        // one lying in the plane is left to the cut's fill
        if d.iter().all(|&v| v >= 0.0) {
            if d.iter().any(|&v| v > 0.0) {
                out.extend_from_slice(&tris[t..t + 9]);
            }
            t += 9;
            continue;
        }
        if d.iter().all(|&v| v <= 0.0) {
            t += 9;
            continue;
        }
        // the triangle cut at the plane, turned as it was, then fanned
        let corner = |k: usize| [tris[t + 3 * k], tris[t + 3 * k + 1], tris[t + 3 * k + 2]];
        let mut poly: Vec<[f64; 3]> = Vec::new();
        for k in 0..3 {
            let j = (k + 1) % 3;
            if d[k] >= 0.0 {
                poly.push(corner(k));
            }
            if (d[k] > 0.0 && d[j] < 0.0) || (d[k] < 0.0 && d[j] > 0.0) {
                // from the kept end, so the triangle on the edge's other side finds the very same point
                let (kept, gone) = if d[k] > 0.0 { (k, j) } else { (j, k) };
                let s = d[kept] / (d[kept] - d[gone]);
                let (p, q) = (corner(kept), corner(gone));
                poly.push([p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1]), p[2] + s * (q[2] - p[2])]);
            }
        }
        for k in 1..poly.len().saturating_sub(1) {
            for pt in [poly[0], poly[k], poly[k + 1]] {
                out.extend_from_slice(&pt);
            }
        }
        t += 9;
    }
    // the cut: along the line (u), across it (v) and up (z), cut where v is 0
    let mut frame = vec![0.0f64; tris.len()];
    let mut i = 0;
    while i + 2 < tris.len() {
        let dx = tris[i] - a.0;
        let dy = tris[i + 1] - a.1;
        frame[i] = dx * ux + dy * uy;
        frame[i + 1] = dy * ux - dx * uy;
        frame[i + 2] = tris[i + 2];
        i += 3;
    }
    let loops: Vec<Vec<f64>> = contour_at(&frame, 1, 0.0)
        .into_iter()
        .filter(|c| c.closed)
        .map(|c| {
            let mut uz = Vec::new();
            let mut k = 0;
            while k + 2 < c.points.len() {
                uz.push(c.points[k]);
                uz.push(c.points[k + 2]);
                k += 3;
            }
            uz
        })
        .collect();
    let depth: Vec<usize> = (0..loops.len())
        .map(|i| (0..loops.len()).filter(|&j| j != i && inside_loop(&[nan_at(&loops[i], 0), nan_at(&loops[i], 1)], &loops[j])).count())
        .collect();
    // seen from the side given up: anticlockwise in (u, z) faces away from the left, so it closes a part kept on the left
    let want = side;
    for (i, outer) in loops.iter().enumerate() {
        if depth[i] % 2 == 1 {
            continue;
        }
        let holes: Vec<&Vec<f64>> = (0..loops.len())
            .filter(|&j| depth[j] == depth[i] + 1 && inside_loop(&[nan_at(&loops[j], 0), nan_at(&loops[j], 1)], outer))
            .map(|j| &loops[j])
            .collect();
        let mut flat: Vec<f64> = outer.clone();
        let mut starts: Vec<usize> = Vec::new();
        let mut at = outer.len() / 2;
        for h in &holes {
            starts.push(at);
            at += h.len() / 2;
            flat.extend_from_slice(h);
        }
        let tri = earcut(&flat, &starts, 2);
        let world = |k: usize| [a.0 + flat[2 * k] * ux, a.1 + flat[2 * k] * uy, flat[2 * k + 1]];
        let mut k = 0;
        while k + 2 < tri.len() {
            let (p, mut q, mut r) = (tri[k], tri[k + 1], tri[k + 2]);
            let area = (flat[2 * q] - flat[2 * p]) * (flat[2 * r + 1] - flat[2 * p + 1]) - (flat[2 * r] - flat[2 * p]) * (flat[2 * q + 1] - flat[2 * p + 1]);
            if js::sign(area) != want {
                std::mem::swap(&mut q, &mut r);
            }
            for v in [world(p), world(q), world(r)] {
                out.extend_from_slice(&v);
            }
            k += 3;
        }
    }
    out
}

/// flat[i] as a number, NaN past the end (a point's missing coordinate is undefined in the TypeScript).
fn nan_at(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// The operations: 917 keptPart(tris, frame) and 918 contourAt(tris, axis, at).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let tris = input.at(0).nums().unwrap_or_default();
    match op {
        917 => {
            let f = input.at(1);
            let a = crate::types::Pt::from_value(crate::types::field(f, "a"));
            let out = kept_part(&tris, (a.x, a.y), num_of(f, "ux"), num_of(f, "uy"), num_of(f, "side"));
            Ok(Value::Nums(out))
        }
        918 => {
            let axis = input.at(1).as_f64().unwrap_or(f64::NAN);
            let at = input.at(2).as_f64().unwrap_or(f64::NAN);
            let out = contour_at(&tris, axis as usize, at);
            Ok(Value::Arr(
                out.into_iter()
                    .map(|c| Obj::new().set("points", Value::Nums(c.points)).set("closed", c.closed).into())
                    .collect(),
            ))
        }
        _ => Err(format!("no operation {op}")),
    }
}

fn num_of(v: &Value, key: &str) -> f64 {
    crate::types::num(crate::types::field(v, key))
}
