//! trimPlan (module 90, ../../src/trimPlan.ts): the stretch a Trim click removes from one hovered path, given the
//! paths of the other objects on the layer. One call does what trimPlan.ts does in three: nearestParam of the click,
//! intersections of the path with every boundary, and trimRange. The boundaries come flat, each path's numbers end to
//! end (cutting.ts's pathArg), with starts[i] where boundary i begins, so a hover over a layer is one crossing.
//!
//! Held boundaries (ops 9002 to 9004): a layer's boundary paths are kept in the module under a key, parsed once, so a
//! hover sends only the hovered path, the click, and the position in the list of the object to leave out. hold (9002)
//! keeps the list, drop (9003) lets it go, and planHeld (9004) answers from it, or -1 when the key is not kept.
//!
//! A held list also keeps a grid over its boxes (Grid), built once at hold time. planHeld tests only the boundaries
//! whose boxes share a cell with the hovered path's box (and the loose ones, see Grid), and runs cutting's
//! intersections over them in list order. Every boundary that overlaps the hovered box is among them, and the overlap
//! test runs again on each, so the answer is the one the whole list gives, to the bit.

use crate::cutting::{bbox_of, hand_off_nan, intersections, intersections_of, nearest_param, path_from_nums, self_crossings, trim_range, BBox, Path, BOX_TOL};
use crate::geom::P;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::HashMap;

thread_local! {
    /// The boundary lists kept under a key, in list order.
    static HELD: RefCell<HashMap<u64, Held>> = RefCell::new(HashMap::new());
}

/// Most cells a side of a boundary grid has (a layer of 65,536 boxes or more gets about one box a cell).
const GRID_SIDE_MAX: usize = 256;

/// A box that would sit in more cells than this is kept loose instead: a long boundary across the layer would
/// otherwise be listed in every cell, and it is tested on each ask anyway.
const GRID_CELLS_MAX: usize = 32;

/// A boundary list as the module keeps it: the paths in list order, and the grid over their boxes.
struct Held {
    paths: Vec<Path>,
    grid: Grid,
}

/// A grid of cells over a list's boxes. A box goes in every cell its box reaches, widened by `widen` so rounding cannot
/// drop a touch. A box that is not finite (an empty path, or NaN) or that would cover more than GRID_CELLS_MAX cells is
/// listed in `loose`, and every ask tests it.
struct Grid {
    x0: f64,
    y0: f64,
    cell_x: f64,
    cell_y: f64,
    side: usize,
    cells: Vec<Vec<u32>>,
    loose: Vec<u32>,
    /// per boundary, the ask that last gathered it: a box in several cells is gathered once
    seen: Vec<u32>,
    ask: u32,
}

fn is_finite_box(b: &BBox) -> bool {
    b.x0.is_finite() && b.y0.is_finite() && b.x1.is_finite() && b.y1.is_finite()
}

/// How far a box's side is widened for its cells: well past the rounding of `v`, and the overlap test's tolerance.
fn widen(v: f64) -> f64 {
    BOX_TOL * 8.0 + v.abs() * 1e-12
}

/// The cell of `v` along an axis whose grid starts at `origin` with cells of `size`. Monotone in `v`; a size that is
/// not a positive finite number puts everything in cell 0.
fn cell_of(v: f64, origin: f64, size: f64, side: usize) -> usize {
    if !(size > 0.0 && size.is_finite()) {
        return 0;
    }
    let c = ((v - origin) / size).floor();
    if c <= 0.0 {
        0
    } else if c >= (side - 1) as f64 {
        side - 1
    } else {
        c as usize
    }
}

fn build_grid(boxes: &[BBox]) -> Grid {
    let mut lo = (f64::INFINITY, f64::INFINITY);
    let mut hi = (f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut inside = 0usize;
    for b in boxes.iter().filter(|b| is_finite_box(b)) {
        inside += 1;
        lo = (lo.0.min(b.x0), lo.1.min(b.y0));
        hi = (hi.0.max(b.x1), hi.1.max(b.y1));
    }
    let side = if inside == 0 { 1 } else { ((inside as f64).sqrt().ceil() as usize).clamp(1, GRID_SIDE_MAX) };
    let (x0, y0, cell_x, cell_y) = if inside == 0 {
        (0.0, 0.0, 0.0, 0.0)
    } else {
        (lo.0, lo.1, (hi.0 - lo.0) / side as f64, (hi.1 - lo.1) / side as f64)
    };
    let mut grid = Grid {
        x0,
        y0,
        cell_x,
        cell_y,
        side,
        cells: vec![Vec::new(); side * side],
        loose: Vec::new(),
        seen: vec![0; boxes.len()],
        ask: 0,
    };
    for (i, b) in boxes.iter().enumerate() {
        if !is_finite_box(b) {
            grid.loose.push(i as u32);
            continue;
        }
        let ix0 = cell_of(b.x0 - widen(b.x0), x0, cell_x, side);
        let ix1 = cell_of(b.x1 + widen(b.x1), x0, cell_x, side);
        let iy0 = cell_of(b.y0 - widen(b.y0), y0, cell_y, side);
        let iy1 = cell_of(b.y1 + widen(b.y1), y0, cell_y, side);
        if (ix1 - ix0 + 1) * (iy1 - iy0 + 1) > GRID_CELLS_MAX {
            grid.loose.push(i as u32);
            continue;
        }
        for iy in iy0..=iy1 {
            for ix in ix0..=ix1 {
                grid.cells[iy * side + ix].push(i as u32);
            }
        }
    }
    grid
}

impl Held {
    /// The boundaries that may overlap `bx`, in list order: those sharing a cell with it, and the loose ones. A box that
    /// is not finite asks every boundary.
    fn candidates(&mut self, bx: &BBox) -> Vec<u32> {
        let g = &mut self.grid;
        if !is_finite_box(bx) {
            return (0..g.seen.len() as u32).collect();
        }
        g.ask = g.ask.wrapping_add(1);
        if g.ask == 0 {
            g.seen.iter_mut().for_each(|s| *s = 0);
            g.ask = 1;
        }
        let ask = g.ask;
        let ix0 = cell_of(bx.x0, g.x0, g.cell_x, g.side);
        let ix1 = cell_of(bx.x1, g.x0, g.cell_x, g.side);
        let iy0 = cell_of(bx.y0, g.y0, g.cell_y, g.side);
        let iy1 = cell_of(bx.y1, g.y0, g.cell_y, g.side);
        let mut out: Vec<u32> = Vec::new();
        for iy in iy0..=iy1 {
            for ix in ix0..=ix1 {
                for &i in &g.cells[iy * g.side + ix] {
                    if g.seen[i as usize] != ask {
                        g.seen[i as usize] = ask;
                        out.push(i);
                    }
                }
            }
        }
        out.extend_from_slice(&g.loose);
        out.sort_unstable();
        out
    }
}

/// A key: a whole number the TypeScript handed out.
fn key_of(v: &Value) -> Result<u64, String> {
    match v {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err(to_typescript("the key is a whole number")),
    }
}

/// hold (9002): input [key, boundaries, starts]. Keeps the boundary paths under key, replacing a list kept under it. Answer 1.
fn hold_boundaries(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let flat = input.at(1).nums().ok_or("boundaries are numbers")?;
    let starts = input.at(2).nums().ok_or("starts are numbers")?;
    let mut paths = Vec::with_capacity(starts.len());
    for i in 0..starts.len() {
        let lo = starts[i] as usize;
        let hi = if i + 1 < starts.len() { starts[i + 1] as usize } else { flat.len() };
        let part = flat.get(lo..hi).ok_or("a boundary's range is in the list")?;
        paths.push(path_from_nums(part)?);
    }
    let boxes: Vec<BBox> = paths.iter().map(bbox_of).collect();
    let held = Held { grid: build_grid(&boxes), paths };
    let fresh = HELD.with(|h| h.borrow_mut().insert(key, held).is_none());
    if fresh {
        hold(1);
    }
    Ok(Value::Num(1.0))
}

/// drop (9003): input [key]. Lets the list under key go. Answer 1 when it was kept, else 0.
fn drop_boundaries(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let gone = HELD.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// planHeld (9004): input [key, path, at, skip]. trimPlan over the kept list with the entry at position skip left out
/// (-1 leaves none out); the answer as 9001's, or -1 when the key is not kept.
fn plan_held(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let path_f = input.at(1).nums().ok_or("a path is numbers")?;
    let path: Path = path_from_nums(&path_f)?;
    let at_n = input.at(2).nums().ok_or("a point is two numbers")?;
    if at_n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    hand_off_nan(&at_n)?;
    let at = P { x: at_n[0], y: at_n[1] };
    let skip = match input.at(3) {
        Value::Num(n) => *n,
        _ => return Err(to_typescript("the skipped position is a number")),
    };
    HELD.with(|h| -> Result<Value, String> {
        let mut map = h.borrow_mut();
        let held = match map.get_mut(&key) {
            Some(p) => p,
            None => return Ok(Value::Num(-1.0)),
        };
        let cands = held.candidates(&bbox_of(&path));
        let others = cands.iter().map(|&i| i as usize).filter(|&i| i as f64 != skip).map(|i| &held.paths[i]);
        let hits = with_own(intersections_of(&path, others), &path);
        hand_off_nan(&hits)?;
        let t = nearest_param(&path, at);
        hand_off_nan(&[t])?;
        Ok(match trim_range(&path, t, &hits) {
            Some((t0, t1)) => Value::Nums(vec![t0, t1]),
            None => Value::Null,
        })
    })
}

/// The hits a trim cuts at: where the path meets the boundaries, and where it crosses itself, sorted (trimPlanTs's list).
fn with_own(mut hits: Vec<f64>, path: &Path) -> Vec<f64> {
    let own = self_crossings(path);
    if !own.is_empty() {
        hits.extend(own);
        hits.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    }
    hits
}

/// The module's operations: op 9001 is trimPlan.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 9001 trimPlan(path, at, boundaries, starts): [t0, t1], or null
            let path_f = input.at(0).nums().ok_or("a path is numbers")?;
            let path: Path = path_from_nums(&path_f)?;
            let at_n = input.at(1).nums().ok_or("a point is two numbers")?;
            if at_n.len() != 2 {
                return Err("a point is two numbers".into());
            }
            hand_off_nan(&at_n)?;
            let at = P { x: at_n[0], y: at_n[1] };
            let flat = input.at(2).nums().ok_or("boundaries are numbers")?;
            let starts = input.at(3).nums().ok_or("starts are numbers")?;
            let mut others: Vec<Path> = Vec::new();
            for i in 0..starts.len() {
                let lo = starts[i] as usize;
                let hi = if i + 1 < starts.len() { starts[i + 1] as usize } else { flat.len() };
                let part = flat.get(lo..hi).ok_or("a boundary's range is in the list")?;
                others.push(path_from_nums(part)?);
            }
            let hits = with_own(intersections(&path, &others), &path);
            hand_off_nan(&hits)?;
            let t = nearest_param(&path, at);
            hand_off_nan(&[t])?;
            Ok(match trim_range(&path, t, &hits) {
                Some((t0, t1)) => Value::Nums(vec![t0, t1]),
                None => Value::Null,
            })
        }
        2 => hold_boundaries(&input),
        3 => drop_boundaries(&input),
        4 => plan_held(&input),
        _ => Err(format!("no operation {own} in trimPlan")),
    }
}
