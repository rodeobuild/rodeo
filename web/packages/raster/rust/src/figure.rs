//! ../../src/figure/geometry.ts's curve and visible, step for step. Module 15 (figure). The figure's outlines are
//! built in TypeScript (the builds, the poses and the profiles are its tables); the two loops that hold the work are here.
//!   1501 visible(pts, covers, coverLengths): pts and covers are flat x, y lists (the covers back to back, their counts in
//!        coverLengths). The answer is the runs of pts outside every cover, as one flat list: the count of runs, then
//!        each run's point count, then every run's x, y in order.
//!   1502 curve(pts, closed): pts a flat x, y list; closed is 1 or 0. The answer is the sampled Catmull-Rom curve, flat.
//! Only finite numbers are routed (the TypeScript checks that). Math.hypot is js::hypot2 (the engine's own).

use rodeo_format::js;
use rodeo_format::Value;

/// the sample spacing along a curve, in head units (STEP in geometry.ts)
const STEP: f64 = 0.02;

/// curve (geometry.ts): a Catmull-Rom curve through pts (open: ends at the last point; closed: loops back to the first).
pub fn curve(pts: &[[f64; 2]], closed: bool) -> Vec<[f64; 2]> {
    let n = pts.len();
    if n < 2 {
        return pts.to_vec();
    }
    let ni = n as i64;
    let at = |i: i64| -> [f64; 2] {
        if closed {
            pts[(((i % ni) + ni) % ni) as usize]
        } else {
            pts[i.max(0).min(ni - 1) as usize]
        }
    };
    let mut out: Vec<[f64; 2]> = Vec::new();
    let segs = if closed { n } else { n - 1 };
    for i in 0..segs {
        let ii = i as i64;
        let p0 = at(ii - 1);
        let p1 = at(ii);
        let p2 = at(ii + 1);
        let p3 = at(ii + 2);
        let len = js::hypot2(p2[0] - p1[0], p2[1] - p1[1]);
        let k = js::max(1.0, (len / STEP).ceil());
        let steps = if k.is_finite() && k > 0.0 { k as usize } else { 0 };
        for j in 0..steps {
            let t = j as f64 / k;
            let t2 = t * t;
            let t3 = t2 * t;
            let x = 0.5 * (2.0 * p1[0] + (p2[0] - p0[0]) * t + (2.0 * p0[0] - 5.0 * p1[0] + 4.0 * p2[0] - p3[0]) * t2 + (3.0 * p1[0] - p0[0] - 3.0 * p2[0] + p3[0]) * t3);
            let y = 0.5 * (2.0 * p1[1] + (p2[1] - p0[1]) * t + (2.0 * p0[1] - 5.0 * p1[1] + 4.0 * p2[1] - p3[1]) * t2 + (3.0 * p1[1] - p0[1] - 3.0 * p2[1] + p3[1]) * t3);
            out.push([x, y]);
        }
    }
    let last = if closed { out[0] } else { pts[n - 1] };
    out.push(last);
    out
}

/// inside (geometry.ts): ray casting, whether (px, py) lies inside a closed polygon.
fn inside(px: f64, py: f64, poly: &[[f64; 2]]) -> bool {
    let n = poly.len();
    let mut c = false;
    if n == 0 {
        return c;
    }
    let mut j = n - 1;
    for i in 0..n {
        let a = poly[i];
        let b = poly[j];
        if (a[1] > py) != (b[1] > py) && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0] {
            c = !c;
        }
        j = i;
    }
    c
}

/// visible (geometry.ts): the parts of a dense line outside every one of the covers, as runs of two or more points.
pub fn visible(pts: &[[f64; 2]], covers: &[&[[f64; 2]]]) -> Vec<Vec<[f64; 2]>> {
    let mut runs: Vec<Vec<[f64; 2]>> = Vec::new();
    let mut cur: Vec<[f64; 2]> = Vec::new();
    for p in pts {
        if covers.iter().any(|s| inside(p[0], p[1], s)) {
            if cur.len() > 1 {
                runs.push(std::mem::take(&mut cur));
            }
            cur.clear();
        } else {
            cur.push(*p);
        }
    }
    if cur.len() > 1 {
        runs.push(cur);
    }
    runs
}

fn xy_of(v: &Value) -> Result<Vec<[f64; 2]>, String> {
    match v {
        Value::F64s(a) => {
            if a.len() % 2 != 0 {
                return Err("x, y pairs".into());
            }
            Ok(a.chunks(2).map(|c| [c[0], c[1]]).collect())
        }
        _ => Err("a Float64Array of x, y pairs was expected".into()),
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let pts = xy_of(input.at(0))?;
            let flat = xy_of(input.at(1))?;
            let lens: Vec<usize> = match input.at(2) {
                Value::F64s(a) => a.iter().map(|&v| v as usize).collect(),
                _ => return Err("a Float64Array of cover lengths was expected".into()),
            };
            if lens.iter().sum::<usize>() != flat.len() {
                return Err("cover lengths that add up to the covers".into());
            }
            let mut covers: Vec<&[[f64; 2]]> = Vec::with_capacity(lens.len());
            let mut at = 0usize;
            for &l in &lens {
                covers.push(&flat[at..at + l]);
                at += l;
            }
            let runs = visible(&pts, &covers);
            let mut out: Vec<f64> = Vec::with_capacity(1 + runs.len() + pts.len() * 2);
            out.push(runs.len() as f64);
            for r in &runs {
                out.push(r.len() as f64);
            }
            for r in &runs {
                for p in r {
                    out.push(p[0]);
                    out.push(p[1]);
                }
            }
            Ok(Value::F64s(out))
        }
        2 => {
            let pts = xy_of(input.at(0))?;
            let closed = input.at(1).as_f64().unwrap_or(0.0) != 0.0;
            let out = curve(&pts, closed);
            let mut flat: Vec<f64> = Vec::with_capacity(out.len() * 2);
            for p in out {
                flat.push(p[0]);
                flat.push(p[1]);
            }
            Ok(Value::F64s(flat))
        }
        _ => Err(format!("no operation {own}")),
    }
}
