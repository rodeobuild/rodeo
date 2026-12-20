//! sourceData.ts in Rust (op 1419): sourceDataProblems, what Validate 3D Data warns of in a site model's 3D source data.
//!
//!   1419 sourceDataProblems(polys, tol) -> { polygons, points, duplicates, degenerate, vertical, coincident }
//!
//! The same steps and the same order as sourceData.ts: repeats in a row taken out of each polygon, copies found by the
//! sorted set of points' grid keys, the places in plan (Map insertion order), and the heights of each place. A point that
//! is not three finite numbers, a tolerance that is not a positive finite number, or a grid value past 1e15 (its key
//! would not print as a plain whole number) hands over to the TypeScript.

use std::collections::{HashMap, HashSet};

use rodeo_format::{js, Obj, Value};

type R<T> = Result<T, String>;

fn hand_over(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

/// The grid cell of a value: Math.round(v / tol), as a whole number.
fn grid(v: f64, tol: f64) -> R<i64> {
    let r = js::round(v / tol);
    if !r.is_finite() || r.abs() > 1e15 {
        return Err(hand_over("a grid value that does not print as a whole number"));
    }
    Ok(r as i64)
}

/// A point: its grid cell in x, y, z, and its coordinates as stored.
#[derive(Clone, Copy)]
struct Pt {
    g: [i64; 3],
    raw: [f64; 3],
}

fn numbers(v: &Value) -> R<Vec<f64>> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        Value::F64s(n) => Ok(n.clone()),
        _ => Err(hand_over("a point that is not numbers")),
    }
}

fn point(v: &Value, tol: f64) -> R<Pt> {
    let c = numbers(v)?;
    if c.len() < 3 {
        return Err(hand_over("a point with fewer than three coordinates"));
    }
    let raw = [c[0], c[1], c[2]];
    Ok(Pt { g: [grid(raw[0], tol)?, grid(raw[1], tol)?, grid(raw[2], tol)?], raw })
}

/// A polygon of the source data, as the TypeScript reads it: its id and its points.
struct Run {
    id: String,
    pts: Vec<Pt>,
}

/// Insertion-ordered map from a key to its value (the JavaScript Map's order).
struct OrderedMap<K: std::hash::Hash + Eq + Clone, V> {
    index: HashMap<K, usize>,
    items: Vec<(K, V)>,
}

impl<K: std::hash::Hash + Eq + Clone, V> OrderedMap<K, V> {
    fn new() -> Self {
        OrderedMap { index: HashMap::new(), items: Vec::new() }
    }

    /// the value at `k`, made with `make` when there is none
    fn entry(&mut self, k: K, make: impl FnOnce() -> V) -> &mut V {
        let i = match self.index.get(&k) {
            Some(&i) => i,
            None => {
                self.items.push((k.clone(), make()));
                self.index.insert(k, self.items.len() - 1);
                self.items.len() - 1
            }
        };
        &mut self.items[i].1
    }
}

/// sourceDataProblems in sourceData.ts.
fn source_data_problems(polys: &[Value], tol: f64) -> R<Value> {
    let mut points = 0usize;
    let mut degenerate: Vec<String> = Vec::new();
    let mut runs: Vec<Run> = Vec::new();
    for p in polys {
        let id = match p.get("id") {
            Value::Str(s) => s.clone(),
            _ => return Err(hand_over("a polygon whose id is not a string")),
        };
        let list = match p.get("points") {
            Value::Arr(items) => items,
            _ => return Err(hand_over("a polygon whose points are not an array")),
        };
        points += list.len();
        let mut pts: Vec<Pt> = Vec::new();
        for q in list {
            let q = point(q, tol)?;
            if pts.last().map_or(true, |last| last.g != q.g) {
                pts.push(q);
            }
        }
        if pts.len() > 1 && pts[0].g == pts[pts.len() - 1].g {
            pts.pop();
        }
        if pts.len() < 2 {
            degenerate.push(id);
        } else {
            runs.push(Run { id, pts });
        }
    }
    // copies: the same set of points
    let mut by_points: OrderedMap<String, Vec<String>> = OrderedMap::new();
    for r in &runs {
        let mut keys: Vec<String> = r.pts.iter().map(|q| format!("{},{},{}", q.g[0], q.g[1], q.g[2])).collect();
        keys.sort();
        let key = keys.join(";");
        by_points.entry(key, Vec::new).push(r.id.clone());
    }
    let duplicates: Vec<Vec<String>> = by_points.items.iter().map(|(_, ids)| ids.clone()).filter(|ids| ids.len() > 1).collect();
    let copies: HashSet<String> = duplicates.iter().flat_map(|ids| ids[1..].iter().cloned()).collect();
    // the points of each place in plan, a copy's left out (it is reported as a copy)
    struct Place {
        x: f64,
        y: f64,
        hits: Vec<(f64, i64, String)>,
    }
    let mut places: OrderedMap<(i64, i64), Place> = OrderedMap::new();
    for r in &runs {
        if copies.contains(&r.id) {
            continue;
        }
        for q in &r.pts {
            let place = places.entry((q.g[0], q.g[1]), || Place { x: q.raw[0], y: q.raw[1], hits: Vec::new() });
            place.hits.push((q.raw[2], q.g[2], r.id.clone()));
        }
    }
    let mut vertical: Vec<(f64, f64, Vec<f64>, Vec<String>)> = Vec::new();
    let mut coincident: Vec<(f64, f64, f64, Vec<String>)> = Vec::new();
    for (_, place) in &places.items {
        if place.hits.len() < 2 {
            continue;
        }
        let mut ids: Vec<String> = Vec::new();
        for (_, _, id) in &place.hits {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        // one height per grid cell, the last hit's value for it, in the order the cells first come
        let mut cells: OrderedMap<i64, f64> = OrderedMap::new();
        for (z, gz, _) in &place.hits {
            let slot = cells.entry(*gz, || *z);
            *slot = *z;
        }
        let mut heights: Vec<f64> = cells.items.iter().map(|(_, z)| *z).collect();
        heights.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        if heights.len() > 1 {
            vertical.push((place.x, place.y, heights, ids));
        } else {
            coincident.push((place.x, place.y, heights[0], ids));
        }
    }
    let strings = |v: &[String]| Value::Arr(v.iter().map(|s| Value::Str(s.clone())).collect());
    let out = Obj::new()
        .set("polygons", polys.len())
        .set("points", points)
        .set("duplicates", Value::Arr(duplicates.iter().map(|ids| strings(ids)).collect()))
        .set("degenerate", strings(&degenerate))
        .set(
            "vertical",
            Value::Arr(
                vertical
                    .iter()
                    .map(|(x, y, z, ids)| Value::from(Obj::new().set("x", *x).set("y", *y).set("z", Value::Nums(z.clone())).set("ids", strings(ids))))
                    .collect(),
            ),
        )
        .set(
            "coincident",
            Value::Arr(
                coincident
                    .iter()
                    .map(|(x, y, z, ids)| Value::from(Obj::new().set("x", *x).set("y", *y).set("z", *z).set("ids", strings(ids))))
                    .collect(),
            ),
        );
    Ok(Value::from(out))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1419 => {
            let polys = match input.at(0) {
                Value::Arr(items) => items,
                _ => return Err(hand_over("polygons that are not an array")),
            };
            let tol = match input.at(1) {
                Value::Num(t) if t.is_finite() && *t > 0.0 => *t,
                _ => return Err(hand_over("a tolerance that is not a positive finite number")),
            };
            source_data_problems(polys, tol)
        }
        _ => Err(format!("no operation {op}")),
    }
}
