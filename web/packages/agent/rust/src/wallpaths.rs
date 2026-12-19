//! wallPaths (plan operation 23): plan.ts's wallPaths, the walls chained into runs. The input is a reading's walls and
//! openings; the output is the runs, as wallPaths returns them.

use crate::readplan::{fail, list, num_of, pt_of_num, Pt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// plan.ts's SNAP: wall ends this near (mm) are one place.
const SNAP: f64 = 25.0;

/// A wall as wallPaths reads it: its two ends and thickness.
struct Wp {
    a: Pt,
    b: Pt,
    t: f64,
}

/// A place where wall ends meet: its position, and each end as (wall, end 0 or 1).
struct Node {
    at: Pt,
    ends: Vec<(usize, usize)>,
}

/// A walk along walls: the walls in order, the nodes passed, and whether it comes back round.
struct Run {
    walls: Vec<usize>,
    nodes: Vec<usize>,
    closed: bool,
}

/// An opening as wallPaths reads it: its wall, its middle, its width and type.
struct Op {
    wall: usize,
    at: Pt,
    width: f64,
    typ: String,
}

fn round1(n: f64) -> f64 {
    js::round(n * 10.0) / 10.0
}

/// The wall a run carries on into at node k, coming from wall i (-1 when none).
fn onward(walls: &[Wp], nodes: &[Node], k: usize, i: usize) -> i64 {
    let ends = &nodes[k].ends;
    if ends.len() != 2 {
        return -1;
    }
    let j = if ends[0].0 == i { ends[1].0 } else { ends[0].0 };
    if j != i && (walls[i].t - walls[j].t).abs() <= 10.0 {
        j as i64
    } else {
        -1
    }
}

/// walks from wall `start` out of its end `from_end`, collecting walls and the nodes passed.
fn walk(start: usize, from_end: usize, walls: &[Wp], nodes: &[Node], node_of: &[[i64; 2]], used: &mut [bool]) -> Run {
    let mut ws = vec![start];
    let mut at = vec![node_of[start][from_end] as usize];
    used[start] = true;
    let mut i = start;
    let mut k = node_of[start][if from_end == 0 { 1 } else { 0 }] as usize;
    loop {
        at.push(k);
        let j = onward(walls, nodes, k, i);
        if j < 0 {
            return Run { walls: ws, nodes: at, closed: false };
        }
        let j = j as usize;
        if j == start {
            let n = at.len() - 1;
            return Run { walls: ws, nodes: at[..n].to_vec(), closed: true };
        }
        if used[j] {
            return Run { walls: ws, nodes: at, closed: false };
        }
        used[j] = true;
        ws.push(j);
        k = if node_of[j][0] == k as i64 { node_of[j][1] } else { node_of[j][0] } as usize;
        i = j;
    }
}

/// One run as a wallPaths entry: its straight-on corners dropped, the thickness, and the openings on its walls.
fn take_run(run: &Run, walls: &[Wp], nodes: &[Node], openings: &[Op]) -> Value {
    // corners where the run goes straight on are dropped: they aren't corners
    let mut pts: Vec<Pt> = run.nodes.iter().map(|&k| nodes[k].at).collect();
    let mut changed = true;
    while changed && pts.len() > if run.closed { 3 } else { 2 } {
        changed = false;
        let n = pts.len();
        let (lo, hi) = if run.closed { (0, n) } else { (1, n - 1) };
        for i in lo..hi {
            let p = pts[(i + n - 1) % n];
            let q = pts[i];
            let s = pts[(i + 1) % n];
            let u = (q.0 - p.0, q.1 - p.1);
            let v = (s.0 - q.0, s.1 - q.1);
            let cross = u.0 * v.1 - u.1 * v.0;
            let dot = u.0 * v.0 + u.1 * v.1;
            if dot > 0.0 && cross.abs() <= 1e-3 * js::hypot2(u.0, u.1) * js::hypot2(v.0, v.1) {
                pts.remove(i);
                changed = true;
                break;
            }
        }
    }
    let sum = run.walls.iter().fold(0.0, |s, &i| s + walls[i].t);
    let thickness = round1(sum / run.walls.len() as f64);
    let path: Vec<Value> = pts.iter().map(|p| Obj::new().set("x", round1(p.0)).set("y", round1(p.1)).into()).collect();
    let ops: Vec<Value> = openings
        .iter()
        .filter(|o| run.walls.contains(&o.wall))
        .map(|o| {
            Obj::new()
                .set("type", Value::Str(o.typ.clone()))
                .set("point", Obj::new().set("x", round1(o.at.0)).set("y", round1(o.at.1)))
                .set("width", round1(o.width))
                .into()
        })
        .collect();
    Obj::new()
        .set("path", Value::Arr(path))
        .set("closed", Value::Bool(run.closed))
        .set("thickness", thickness)
        .set("walls", Value::Arr(run.walls.iter().map(|&i| Value::Num(i as f64)).collect()))
        .set("openings", Value::Arr(ops))
        .into()
}

/// wallPaths: the walls chained into runs (two walls of about the same thickness whose ends meet, and nothing else
/// there, join at a corner; a run that comes back round is closed), as plan.ts's wallPaths. The input is the reading's
/// walls and openings.
pub fn wall_paths(r: &Value) -> Result<Value, String> {
    let walls: Vec<Wp> = list(r.get("walls"))?
        .iter()
        .map(|w| Ok(Wp { a: pt_of_num(w.get("a"))?, b: pt_of_num(w.get("b"))?, t: num_of(w.get("thickness"))? }))
        .collect::<Result<_, String>>()?;
    let openings: Vec<Op> = list(r.get("openings"))?
        .iter()
        .map(|o| {
            let typ = o.get("type").as_str().ok_or_else(|| fail("an opening has no type"))?.to_string();
            let wall = num_of(o.get("wall"))?;
            if wall < 0.0 || wall.fract() != 0.0 || wall as usize >= walls.len() {
                return Err(fail("an opening's wall is not a wall"));
            }
            Ok(Op { wall: wall as usize, at: pt_of_num(o.get("at"))?, width: num_of(o.get("width"))?, typ })
        })
        .collect::<Result<_, String>>()?;

    // the walls' ends gathered into places where they meet
    let mut nodes: Vec<Node> = Vec::new();
    let mut node_of: Vec<[i64; 2]> = vec![[-1, -1]; walls.len()];
    for (i, w) in walls.iter().enumerate() {
        for (end, p) in [w.a, w.b].into_iter().enumerate() {
            let k = match nodes.iter().position(|n| js::hypot2(n.at.0 - p.0, n.at.1 - p.1) <= SNAP) {
                Some(k) => k,
                None => {
                    nodes.push(Node { at: p, ends: Vec::new() });
                    nodes.len() - 1
                }
            };
            nodes[k].ends.push((i, end));
            node_of[i][end] = k as i64;
        }
    }
    for n in nodes.iter_mut() {
        let len = n.ends.len() as f64;
        let sx = n.ends.iter().fold(0.0, |s, &(w, e)| s + if e == 1 { walls[w].b.0 } else { walls[w].a.0 });
        let sy = n.ends.iter().fold(0.0, |s, &(w, e)| s + if e == 1 { walls[w].b.1 } else { walls[w].a.1 });
        n.at = (sx / len, sy / len);
    }

    let mut used = vec![false; walls.len()];
    let mut runs: Vec<Value> = Vec::new();
    // open runs from their loose ends first, then what is left goes round in loops
    for i in 0..walls.len() {
        if used[i] {
            continue;
        }
        for end in [0usize, 1] {
            if onward(&walls, &nodes, node_of[i][end] as usize, i) < 0 {
                let run = walk(i, end, &walls, &nodes, &node_of, &mut used);
                runs.push(take_run(&run, &walls, &nodes, &openings));
                break;
            }
        }
    }
    for i in 0..walls.len() {
        if !used[i] {
            let run = walk(i, 0, &walls, &nodes, &node_of, &mut used);
            runs.push(take_run(&run, &walls, &nodes, &openings));
        }
    }
    Ok(Value::Arr(runs))
}
