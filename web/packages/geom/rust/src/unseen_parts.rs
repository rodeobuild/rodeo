//! ../src/unseenParts.ts (make2d.ts's hidden-part maths), step for step. Module 21 (unseen parts), op 2101: the parts of
//! the hidden polylines no visible polyline lies along, as polylines. Input: the hidden polylines and the visible ones,
//! each a Float64Array of x, y pairs, in a list; then the tolerance. The same grid of the visible segments' boxes, the
//! same cover of each hidden segment in the same order, the same emitted-piece keys (the number strings of the rounded
//! points, sorted as JavaScript's default sort does). Anything not finite, or a tolerance that is not above zero, is
//! handed back to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
}

struct Seg {
    a: Pt,
    b: Pt,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

/// The visible segments, their grid, and the grid's cell size and origin.
struct Index {
    segs: Vec<Seg>,
    grid: HashMap<usize, Vec<usize>>,
    n: usize,
    gx0: f64,
    gy0: f64,
    cs: f64,
    tol: f64,
}

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

/// Polylines from a list of Float64Arrays, each its x, y pairs.
fn lines_in(v: &Value) -> Result<Vec<Vec<Pt>>, String> {
    let items = match v {
        Value::Arr(items) => items,
        _ => return hand_off("the polylines are a list"),
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let n = item.nums().ok_or_else(|| to_typescript("a polyline is numbers"))?;
        if n.len() % 2 != 0 || !n.iter().all(|x| x.is_finite()) {
            return hand_off("a polyline is finite pairs");
        }
        out.push(n.chunks_exact(2).map(|q| Pt { x: q[0], y: q[1] }).collect());
    }
    Ok(out)
}

fn cell(v: f64, o: f64, n: usize, cs: f64) -> f64 {
    js::max(0.0, js::min((n - 1) as f64, ((v - o) / cs).floor()))
}

impl Index {
    /// uncovered in unseenParts.ts: the parts of the hidden segment a→b that no visible segment lies along.
    fn uncovered(&self, a: Pt, b: Pt) -> Vec<(Pt, Pt)> {
        let tol = self.tol;
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        if !(len > tol) {
            return Vec::new();
        }
        let ux = (b.x - a.x) / len;
        let uy = (b.y - a.y) / len;
        let mut cover: Vec<[f64; 2]> = Vec::new();
        let mut seen: HashSet<usize> = HashSet::new();
        let (cx_lo, cx_hi) = (cell(js::min(a.x, b.x) - tol, self.gx0, self.n, self.cs), cell(js::max(a.x, b.x) + tol, self.gx0, self.n, self.cs));
        let (cy_lo, cy_hi) = (cell(js::min(a.y, b.y) - tol, self.gy0, self.n, self.cs), cell(js::max(a.y, b.y) + tol, self.gy0, self.n, self.cs));
        let mut cx = cx_lo;
        while cx <= cx_hi {
            let mut cy = cy_lo;
            while cy <= cy_hi {
                if let Some(list) = self.grid.get(&((cx as usize) * self.n + cy as usize)) {
                    for &i in list {
                        if !seen.insert(i) {
                            continue;
                        }
                        let s = &self.segs[i];
                        let off_a = ((s.a.x - a.x) * uy - (s.a.y - a.y) * ux).abs();
                        let off_b = ((s.b.x - a.x) * uy - (s.b.y - a.y) * ux).abs();
                        if off_a > tol || off_b > tol {
                            continue;
                        }
                        let ta = ((s.a.x - a.x) * ux + (s.a.y - a.y) * uy) / len;
                        let tb = ((s.b.x - a.x) * ux + (s.b.y - a.y) * uy) / len;
                        let lo = js::max(0.0, js::min(ta, tb));
                        let hi = js::min(1.0, js::max(ta, tb));
                        if hi > lo {
                            cover.push([lo, hi]);
                        }
                    }
                }
                cy += 1.0;
            }
            cx += 1.0;
        }
        js::sort_by(&mut cover, |p, q| p[0] - q[0]);
        let at = |t: f64| Pt { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        let mut out: Vec<(Pt, Pt)> = Vec::new();
        let mut from = 0.0;
        for [lo, hi] in cover {
            if lo > from && (lo - from) * len > 4.0 * tol {
                out.push((at(from), at(lo)));
            }
            from = js::max(from, hi);
        }
        if from < 1.0 && (1.0 - from) * len > 4.0 * tol {
            out.push((at(from), at(1.0)));
        }
        out
    }
}

/// keyOf in unseenParts.ts: the rounded point as `x,y` in the number text JavaScript gives.
fn key_of(p: Pt, tol: f64) -> String {
    format!("{},{}", js::num_to_string(js::round(p.x / tol)), js::num_to_string(js::round(p.y / tol)))
}

fn flush(run: &mut Vec<Pt>, out: &mut Vec<Vec<Pt>>) {
    if run.len() > 1 {
        out.push(std::mem::take(run));
    }
    run.clear();
}

/// unseenParts in unseenParts.ts.
pub fn unseen_parts(hidden: &[Vec<Pt>], visible: &[Vec<Pt>], tol: f64) -> Vec<Vec<Pt>> {
    let mut segs: Vec<Seg> = Vec::new();
    for l in visible {
        for i in 0..l.len().saturating_sub(1) {
            let (a, b) = (l[i], l[i + 1]);
            segs.push(Seg {
                a,
                b,
                x0: js::min(a.x, b.x) - tol,
                y0: js::min(a.y, b.y) - tol,
                x1: js::max(a.x, b.x) + tol,
                y1: js::max(a.y, b.y) + tol,
            });
        }
    }
    if segs.is_empty() {
        return hidden.to_vec();
    }
    let (mut gx0, mut gy0, mut gx1, mut gy1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for s in &segs {
        gx0 = js::min(gx0, s.x0);
        gy0 = js::min(gy0, s.y0);
        gx1 = js::max(gx1, s.x1);
        gy1 = js::max(gy1, s.y1);
    }
    let n = js::max(1.0, js::min(256.0, (segs.len() as f64).sqrt().ceil())) as usize;
    let cs = js::max_of(&[gx1 - gx0, gy1 - gy0, tol]) / n as f64;
    let mut grid: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, s) in segs.iter().enumerate() {
        let (x_lo, x_hi) = (cell(s.x0, gx0, n, cs), cell(s.x1, gx0, n, cs));
        let (y_lo, y_hi) = (cell(s.y0, gy0, n, cs), cell(s.y1, gy0, n, cs));
        let mut cx = x_lo;
        while cx <= x_hi {
            let mut cy = y_lo;
            while cy <= y_hi {
                grid.entry(cx as usize * n + cy as usize).or_default().push(i);
                cy += 1.0;
            }
            cx += 1.0;
        }
    }
    let index = Index { segs, grid, n, gx0, gy0, cs, tol };
    let mut emitted: HashSet<String> = HashSet::new();
    let mut out: Vec<Vec<Pt>> = Vec::new();
    for line in hidden {
        let mut run: Vec<Pt> = Vec::new();
        for i in 0..line.len().saturating_sub(1) {
            for (p, q) in index.uncovered(line[i], line[i + 1]) {
                let (k1, k2) = (key_of(p, tol), key_of(q, tol));
                let (k1, k2) = if k1 <= k2 { (k1, k2) } else { (k2, k1) };
                let key = format!("{k1}|{k2}");
                if emitted.contains(&key) {
                    flush(&mut run, &mut out);
                    continue;
                }
                emitted.insert(key);
                let joins = match run.last() {
                    Some(last) => js::hypot(&[p.x - last.x, p.y - last.y]) <= tol,
                    None => false,
                };
                if joins {
                    run.push(q);
                } else {
                    flush(&mut run, &mut out);
                    run = vec![p, q];
                }
            }
        }
        flush(&mut run, &mut out);
    }
    out
}

/// The module's operations: op 2101 is unseenParts.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let hidden = lines_in(input.at(0))?;
            let visible = lines_in(input.at(1))?;
            let tol = match input.at(2) {
                Value::Num(t) => *t,
                _ => return hand_off("the tolerance is a number"),
            };
            if !(tol > 0.0) || !tol.is_finite() {
                return hand_off("the tolerance is above zero");
            }
            let lines = unseen_parts(&hidden, &visible, tol);
            Ok(Value::Arr(
                lines
                    .iter()
                    .map(|l| Value::F64s(l.iter().flat_map(|p| [p.x, p.y]).collect()))
                    .collect(),
            ))
        }
        _ => Err(format!("no unseen parts operation {own}")),
    }
}
