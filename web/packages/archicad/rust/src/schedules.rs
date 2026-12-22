//! schedules.ts (../../src/schedules.ts) step for step: the table a placed schedule or index shows, made of the marks of its
//! picture (drawing_pictures.rs): its columns, rows and texts, and the cells that span several.

use crate::drawing_pictures::{Mark, Picture, Text};
use rodeo_format::{js, Obj, Value};

const SAME_EDGE: f64 = 2e-5;
const CELL_INSET: f64 = 0.001;
const INSET_SLACK: f64 = 1e-4;
const LEAST_RULING: f64 = 0.02;
const PART_GAP: f64 = 0.002;

fn sorted(mut values: Vec<f64>) -> Vec<f64> {
    js::sort_by(&mut values, |a, b| a - b);
    values
}

/// edges: the values in order, each once (SAME_EDGE).
fn edges(values: Vec<f64>) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for v in sorted(values) {
        if out.last().is_none_or(|last| v - last > SAME_EDGE) {
            out.push(v);
        }
    }
    out
}

/// nearest: the number of the edge nearest `v`, the first of equals.
fn nearest(list: &[f64], v: f64) -> usize {
    let mut best = 0;
    for i in 1..list.len() {
        if (list[i] - v).abs() < (list[best] - v).abs() {
            best = i;
        }
    }
    best
}

/// between: the space between two edges that `v` is in.
fn between(list: &[f64], v: f64) -> Option<usize> {
    list.windows(2).position(|e| v >= e[0] && v < e[1])
}

/// A straight piece of a table's lines: where it stands, and from where to where it runs.
#[derive(Clone, Copy)]
struct Ruling {
    at: f64,
    from: f64,
    to: f64,
}

/// walls: each place of a grid of `lines` by `spaces` whose edge a ruling runs along.
fn walls(rulings: &[Ruling], lines: &[f64], spaces: &[f64]) -> Vec<bool> {
    let across = lines.len();
    let mut out = vec![false; across * spaces.len().saturating_sub(1)];
    for r in rulings {
        let edge = nearest(lines, r.at);
        for (k, s) in spaces.windows(2).enumerate() {
            let middle = (s[0] + s[1]) / 2.0;
            if middle > r.from && middle < r.to {
                out[k * across + edge] = true;
            }
        }
    }
    out
}

/// rulingsOf: the table's lines among its own marks, y down, as rows go: the upright ones and the level ones.
fn rulings_of(marks: &[Mark], record: &[u32]) -> (Vec<Ruling>, Vec<Ruling>) {
    let mut upright = Vec::new();
    let mut level = Vec::new();
    let mut from = 0;
    for run in record.chunk_by(|a, b| a == b) {
        // a record's lines together: a check mark's are small, and may be slanted
        let own = &marks[from..from + run.len()];
        from += run.len();
        let mut straight = run[0] > 0;
        let (mut x0, mut x1, mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for mark in own {
            let Mark::Path { points: p, .. } = mark else {
                straight = false;
                continue;
            };
            for q in p.chunks_exact(2) {
                x0 = x0.min(q[0]);
                x1 = x1.max(q[0]);
                y0 = y0.min(q[1]);
                y1 = y1.max(q[1]);
            }
            if p.windows(4).step_by(2).any(|s| (s[2] - s[0]).abs() >= 1e-9 && (s[3] - s[1]).abs() >= 1e-9) {
                straight = false;
            }
        }
        if !straight || (x1 - x0 < LEAST_RULING && y1 - y0 < LEAST_RULING) {
            continue;
        }
        for mark in own {
            let Mark::Path { points: p, .. } = mark else { continue };
            for s in p.windows(4).step_by(2) {
                let (ax, ay, bx, by) = (s[0], -s[1], s[2], -s[3]);
                if (ax - bx).abs() < 1e-9 {
                    if ay != by {
                        upright.push(Ruling { at: ax, from: ay.min(by), to: ay.max(by) });
                    }
                } else {
                    level.push(Ruling { at: ay, from: ax.min(bx), to: ax.max(bx) });
                }
            }
        }
    }
    (upright, level)
}

/// CellText: a text of the table's own, its cell's sides by its box, and the point of it that is in its cell whatever its length;
/// y down.
#[derive(Clone, Copy)]
struct CellText<'a> {
    text: &'a Text,
    x0: f64,
    x1: f64,
    x: f64,
    y: f64,
}

/// A cell's text and its side.
type Cell = Option<(Vec<u16>, &'static str)>;

/// The cells of a table, or of one of its parts (schedules.ts's Grid).
#[derive(Clone)]
struct Grid {
    widths: Vec<f64>,
    heights: Vec<f64>,
    rows: Vec<Vec<Cell>>,
    merges: Vec<[usize; 4]>,
    ys: Vec<f64>,
    xs: Vec<f64>,
}

/// gridOf: the cells the lines make.
fn grid_of(upright: &[Ruling], level: &[Ruling], texts: &[CellText]) -> Option<Grid> {
    let ys = edges(level.iter().map(|r| r.at).collect());
    if ys.len() < 2 {
        return None;
    }
    let mut xs = edges(upright.iter().map(|r| r.at).collect());
    if xs.len() < 3 {
        // the sides more than one text has, and the ends of the level lines
        let sides = sorted(texts.iter().flat_map(|t| [t.x0, t.x1]).collect());
        let shared = sides.iter().enumerate().filter(|&(i, v)| (i > 0 && v - sides[i - 1] <= SAME_EDGE) || (i + 1 < sides.len() && sides[i + 1] - v <= SAME_EDGE)).map(|(_, v)| *v);
        let ends = [level.iter().fold(f64::INFINITY, |v, r| v.min(r.from)), level.iter().fold(f64::NEG_INFINITY, |v, r| v.max(r.to))];
        xs = edges(xs.iter().copied().chain(shared).chain(ends).collect());
    }
    if xs.len() < 2 {
        return None;
    }
    let cols = xs.len() - 1;
    let count = ys.len() - 1;
    let side_walls = walls(upright, &xs, &ys);
    let floor_walls = walls(level, &ys, &xs);
    // whether a line stands on edge `edge` of the columns beside row `row`, and on edge `edge` of the rows beside column `col`
    let beside = |edge: usize, row: usize| side_walls[row * xs.len() + edge];
    let under = |edge: usize, col: usize| floor_walls[col * ys.len() + edge];
    let mut rows: Vec<Vec<Cell>> = vec![vec![None; cols]; count];
    let mut merges: Vec<[usize; 4]> = Vec::new();
    let mut taken = vec![false; cols * count];
    for t in texts {
        let (Some(row), Some(col)) = (between(&ys, t.y), between(&xs, t.x)) else { continue };
        let (mut r0, mut r1) = (row, row);
        let mut c0 = nearest(&xs, t.x0);
        let side = nearest(&xs, t.x1);
        let mut c1 = side.wrapping_sub(1);
        let starts = (xs[c0] - t.x0).abs() <= INSET_SLACK;
        let ends = side > 0 && (xs[side] - t.x1).abs() <= INSET_SLACK;
        if ends && !starts {
            // indented, or a sum, its box as wide as its letters: its column is the one it ends in
            c0 = between(&xs, t.x0 + CELL_INSET).filter(|&at| at <= c1).unwrap_or(c1);
        } else if side <= c0 || !starts || !ends {
            c0 = col;
            c1 = col;
            while c0 > 0 && !beside(c0, row) {
                c0 -= 1;
            }
            while c1 + 1 < cols && !beside(c1 + 1, row) {
                c1 += 1;
            }
        }
        while r0 > 0 && !under(r0, col) {
            r0 -= 1;
        }
        while r1 + 1 < count && !under(r1 + 1, col) {
            r1 += 1;
        }
        if let Some((already, _)) = &mut rows[r0][c0] {
            already.push(b' ' as u16);
            already.extend_from_slice(&t.text.text);
            continue;
        }
        rows[r0][c0] = Some((t.text.text.clone(), t.text.justify));
        if (r0 == r1 && c0 == c1) || (r0..=r1).any(|r| (c0..=c1).any(|c| taken[r * cols + c])) {
            continue;
        }
        for r in r0..=r1 {
            taken[r * cols + c0..=r * cols + c1].fill(true);
        }
        merges.push([r0, c0, r1, c1]);
    }
    let sizes = |list: &[f64]| list.windows(2).map(|e| e[1] - e[0]).collect();
    Some(Grid { widths: sizes(&xs), heights: sizes(&ys), rows, merges, ys, xs })
}

/// partsAlong: where a table's parts are along one way: `along` the lines that run that way, `across` the ones they meet.
fn parts_along(along: &[Ruling], across: &[Ruling]) -> Vec<[f64; 2]> {
    let mut spans: Vec<[f64; 2]> = along.iter().map(|r| [r.from, r.to]).chain(across.iter().map(|r| [r.at, r.at])).collect();
    js::sort_by(&mut spans, |a, b| a[0] - b[0]);
    let mut out: Vec<[f64; 2]> = Vec::new();
    for [from, to] in spans {
        match out.last_mut() {
            Some(last) if (from - last[1] - PART_GAP).abs() > INSET_SLACK => last[1] = last[1].max(to),
            _ => out.push([from, to]),
        }
    }
    out
}

fn turned(g: Grid) -> Grid {
    let rows = (0..g.widths.len()).map(|c| g.rows.iter().map(|r| r[c].clone()).collect()).collect();
    Grid { widths: g.heights, heights: g.widths, rows, merges: g.merges.into_iter().map(|[r0, c0, r1, c1]| [c0, r0, c1, r1]).collect(), ys: g.xs, xs: g.ys }
}

/// joined: the parts of a table under each other, as one, their headings once.
fn joined(parts: &[Grid], starts: &[f64]) -> Option<Grid> {
    let first = parts.first()?;
    if parts.iter().any(|g| g.widths.len() != first.widths.len()) {
        return None;
    }
    let same = |a: &[Cell], b: &[Cell]| a.iter().zip(b).all(|(a, b)| a.as_ref().map(|c| &c.0) == b.as_ref().map(|c| &c.0));
    let mut out = first.clone();
    for (g, &start) in parts.iter().zip(starts).skip(1) {
        let mut heads = 0;
        while heads < g.rows.len().min(first.rows.len()) && (g.ys[heads] + g.ys[heads + 1]) / 2.0 < start && same(&g.rows[heads], &first.rows[heads]) {
            heads += 1;
        }
        let shift = out.rows.len() - heads;
        for (have, &w) in out.widths.iter_mut().zip(&g.widths) {
            *have = have.max(w);
        }
        out.heights.extend_from_slice(&g.heights[heads..]);
        out.rows.extend_from_slice(&g.rows[heads..]);
        for &[r0, c0, r1, c1] in &g.merges {
            if r0 >= heads {
                out.merges.push([r0 + shift, c0, r1 + shift, c1]);
            } else if r1 >= heads {
                // a heading that runs on along the rows does so over this part's too
                if let Some(whole) = out.merges.iter_mut().find(|m| m[0] == r0 && m[1] == c0 && m[3] == c1 && m[2] + 1 == heads + shift) {
                    whole[2] = r1 + shift;
                }
            }
        }
    }
    Some(out)
}

/// The table in the parts it is drawn in, joined; None where it is drawn whole.
fn grid_of_parts(upright: &[Ruling], level: &[Ruling], texts: &[CellText], boxes: &[[f64; 4]]) -> Option<Grid> {
    let beside = parts_along(level, upright);
    let turn = beside.len() < 2;
    let parts = if turn { parts_along(upright, level) } else { beside };
    if parts.len() < 2 {
        return None;
    }
    let on = |v: f64, part: &[f64; 2]| v > part[0] - PART_GAP / 2.0 && v < part[1] + PART_GAP / 2.0;
    let middle = |r: &Ruling| (r.from + r.to) / 2.0;
    let mut grids = Vec::new();
    let mut starts = Vec::new();
    for part in &parts {
        let upright: Vec<Ruling> = upright.iter().filter(|r| on(if turn { middle(r) } else { r.at }, part)).copied().collect();
        let level: Vec<Ruling> = level.iter().filter(|r| on(if turn { r.at } else { middle(r) }, part)).copied().collect();
        let texts: Vec<CellText> = texts.iter().filter(|t| on(if turn { t.y } else { t.x }, part)).copied().collect();
        let grid = grid_of(&upright, &level, &texts)?;
        grids.push(if turn { turned(grid) } else { grid });
        let mut at = f64::INFINITY;
        for b in boxes {
            let (x, y) = ((b[0] + b[2]) / 2.0, -(b[1] + b[3]) / 2.0);
            if on(if turn { y } else { x }, part) {
                at = at.min(if turn { b[0].min(b[2]) } else { -b[1].max(b[3]) });
            }
        }
        starts.push(if at == f64::INFINITY { f64::NEG_INFINITY } else { at });
    }
    let grid = joined(&grids, &starts)?;
    Some(if turn { turned(grid) } else { grid })
}

/// tableOf: the table a picture's own marks make, whole where it is drawn in parts, as the model has it.
pub(crate) fn table_of(picture: &Picture) -> Option<Value> {
    let (upright, level) = rulings_of(&picture.marks, &picture.record);
    let texts: Vec<CellText> = picture
        .marks
        .iter()
        .zip(&picture.record)
        .filter_map(|(m, &own)| match m {
            Mark::Text(t) if own > 0 => {
                let x = t.corner[0] + t.along[0];
                let (left, right) = (t.corner[0].min(x), t.corner[0].max(x));
                let x = match t.justify {
                    "center" => (left + right) / 2.0,
                    "right" => right,
                    _ => left,
                };
                Some(CellText { text: t, x0: left - CELL_INSET, x1: right + CELL_INSET, x, y: -(t.corner[1] + t.up[1] / 2.0) })
            }
            _ => None,
        })
        .collect();
    let grid = match grid_of_parts(&upright, &level, &texts, &picture.boxes) {
        Some(grid) => grid,
        None => grid_of(&upright, &level, &texts)?,
    };
    let mm = |list: Vec<f64>| Value::Arr(list.into_iter().map(|v| Value::Num(v * 1000.0)).collect());
    let cell = |c: Cell| c.map_or(Value::Null, |(text, justify)| Value::from(Obj::new().set("text", js::string_from_utf16(&text)).set("justify", justify)));
    let rows = Value::Arr(grid.rows.into_iter().map(|r| Value::Arr(r.into_iter().map(cell).collect())).collect());
    let merges = Value::Arr(grid.merges.into_iter().map(|m| Value::Arr(m.iter().map(|&i| Value::Num(i as f64)).collect())).collect());
    Some(Value::from(Obj::new().set("widths", mm(grid.widths)).set("heights", mm(grid.heights)).set("rows", rows).set("merges", merges)))
}
