//! pdf's page placing (packages/pdf/src/pageWorld.ts's placeTidy, used by src/import/pdfPage.ts): every path job of a
//! page mapped to world units and tidied in one call, step for step, so the same points to the bit.
//!
//! Operations (see lib.rs):
//!   164 placeTidy(points, counts, closed, map)
//!       points: the page points of every job, flat x, y pairs (a Float64Array).
//!       counts: each job's point count (a plain number list); closed: each job's closed flag (1 or 0).
//!       map: [0, ox, oy, ex.x, ex.y, ey.x, ey.y, mm] for an underlay frame (pageWorld), [1, ox, oy, k] for
//!       ox + x * k (pdfImport.ts), or [2, k] for x * k (convert/place.ts).
//!       Answers [points, counts]: every job's tidied world points flat, and each job's kept point count.
//!       Input that does not fit its shape (odd lengths, counts that don't sum to the points, an unknown map) hands the
//!       call to the TypeScript.

use rodeo_format::{Value};

/// underlayFrame.ts's POINTS_PER_UNIT.
const POINTS_PER_UNIT: f64 = 72.0;

/// tidy's repeat tolerance, in world units.
const EPS: f64 = 1e-9;

/// A page-to-world map, as the TypeScript's closures compute it.
#[derive(Clone, Copy)]
enum Map {
    Frame { ox: f64, oy: f64, exx: f64, exy: f64, eyx: f64, eyy: f64, mm: f64 },
    Offset { ox: f64, oy: f64, k: f64 },
    Scale { k: f64 },
}

fn map_of(m: &[f64]) -> Result<Map, String> {
    let at = |i: usize| m.get(i).copied();
    match (at(0), m.len()) {
        (Some(k), 8) if k == 0.0 => Ok(Map::Frame {
            ox: m[1],
            oy: m[2],
            exx: m[3],
            exy: m[4],
            eyx: m[5],
            eyy: m[6],
            mm: m[7],
        }),
        (Some(k), 4) if k == 1.0 => Ok(Map::Offset { ox: m[1], oy: m[2], k: m[3] }),
        (Some(k), 2) if k == 2.0 => Ok(Map::Scale { k: m[1] }),
        _ => Err(rodeo_format::wasm::to_typescript("a page map it does not know")),
    }
}

/// The world point of page point (x, y): pageWorld's steps, or the offset or plain scale of the other two maps.
#[inline]
fn world(m: Map, x: f64, y: f64) -> (f64, f64) {
    match m {
        Map::Frame { ox, oy, exx, exy, eyx, eyy, mm } => {
            let u = x / POINTS_PER_UNIT;
            let v = y / POINTS_PER_UNIT;
            ((ox + u * exx + v * eyx) * mm, (oy + u * exy + v * eyy) * mm)
        }
        Map::Offset { ox, oy, k } => (ox + x * k, oy + y * k),
        Map::Scale { k } => (x * k, y * k),
    }
}

/// tidy of one job, appended to `out` (flat x, y): a point is kept when it is the first or differs from the last kept
/// one by more than EPS on an axis; a closed ring whose last kept point repeats its first (more than two kept) loses
/// that last point. Returns how many points were kept.
fn tidy_job(out: &mut Vec<f64>, job: &[f64], m: Map, closed: bool) -> usize {
    let start = out.len();
    for pair in job.chunks_exact(2) {
        let (x, y) = world(m, pair[0], pair[1]);
        let n = out.len();
        let keep = if n == start {
            true
        } else {
            let qx = out[n - 2];
            let qy = out[n - 1];
            (qx - x).abs() > EPS || (qy - y).abs() > EPS
        };
        if keep {
            out.push(x);
            out.push(y);
        }
    }
    let n = out.len();
    if closed && (n - start) / 2 > 2 {
        let (ax, ay) = (out[start], out[start + 1]);
        let (zx, zy) = (out[n - 2], out[n - 1]);
        if (ax - zx).abs() < EPS && (ay - zy).abs() < EPS {
            out.truncate(n - 2);
        }
    }
    (out.len() - start) / 2
}

fn place_tidy(input: &Value) -> Result<Value, String> {
    let pts = input.at(0).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("page points that are not numbers"))?;
    let counts = input.at(1).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("job counts that are not numbers"))?;
    let closed = input.at(2).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("closed flags that are not numbers"))?;
    let map_nums = input.at(3).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("a map that is not numbers"))?;
    let m = map_of(&map_nums)?;
    if pts.len() % 2 != 0 || counts.len() != closed.len() {
        return Err(rodeo_format::wasm::to_typescript("jobs that do not match their points"));
    }
    let mut total: usize = 0;
    for &c in &counts {
        if !(c >= 0.0 && c.fract() == 0.0 && c <= (pts.len() / 2) as f64) {
            return Err(rodeo_format::wasm::to_typescript("a job count that is not a count"));
        }
        total += c as usize;
    }
    if total * 2 != pts.len() {
        return Err(rodeo_format::wasm::to_typescript("job counts that do not sum to the points"));
    }
    let mut out: Vec<f64> = Vec::with_capacity(pts.len());
    let mut kept: Vec<f64> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for (j, &c) in counts.iter().enumerate() {
        let n = c as usize;
        let job = &pts[at * 2..(at + n) * 2];
        kept.push(tidy_job(&mut out, job, m, closed[j] != 0.0) as f64);
        at += n;
    }
    Ok(Value::Arr(vec![Value::F64s(out), Value::Nums(kept)]))
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        164 => place_tidy(input),
        _ => Err(format!("no operation {op}")),
    }
}
