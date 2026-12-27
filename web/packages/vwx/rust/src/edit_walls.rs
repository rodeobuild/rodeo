//! edit.ts's wall and copy-rule helpers, step for step: wallEndCut (its along, across and side closures are taken as data,
//! one value per point), wallPlan (the wall's bytes and its children's points as data), plainWalls, classPlainWall,
//! isWallInsert, copyable (the object tree as data: a node's type and its object children) and withFaces. Probe
//! operations 862 to 868 (src/vwxEditWasm.check.ts compares each with edit.ts to the bit, on the public samples' records).

use crate::dview::set_u32;
use crate::encode::{children_move_with, movable};
use crate::geometry::read_wall;
use crate::types::{field, num, number_list, Pt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

const PLUGIN: u32 = 86;
const SYMBOL_INSTANCE: u32 = 15;
const WALL: u32 = 68;
const BODY: u32 = 114;
const SLAB: u32 = 71;
const LIGHT: u32 = 81;
const VIEWPORT: u32 = 122;
const DIMENSION: u32 = 63;
const MESH: u32 = 40;
const MESH_FACE: u32 = 41;
/// edit.ts's WALL_END_TOLERANCE and the WALL_DRAWING set (lines, polygons, loci, polylines)
const WALL_END_TOLERANCE: f64 = 1.0;
const WALL_DRAWING: [u32; 4] = [2, 5, 17, 21];
/// wallLayers.ts's PLAIN_WALL
const PLAIN_WALL: &str = "plain-wall:";

/// A cut: its points lie along the line by k times how far across, plus m.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WallCut {
    pub k: f64,
    pub m: f64,
}

/// wallEndCut: the cut the wall's points at `end` lie on. `alongs`, `acrosses` and `sides` are the closures' values for
/// each point: along(q), across(q), and pointSide(along(q)) as its string ("start", "between" or "end").
pub fn wall_end_cut(length: f64, alongs: &[f64], acrosses: &[f64], sides: &[&str], end_is_end: bool) -> Option<WallCut> {
    let e0 = if end_is_end { length } else { 0.0 };
    let want = if end_is_end { "end" } else { "start" };
    // at = the points whose side is this end, as (a - e0, c), in order
    let at: Vec<(f64, f64)> = (0..alongs.len()).filter(|&i| sides[i] == want).map(|i| (alongs[i] - e0, acrosses[i])).collect();
    let n = at.len() as f64;
    let sc: f64 = at.iter().fold(0.0, |m, q| m + q.1);
    let sa: f64 = at.iter().fold(0.0, |m, q| m + q.0);
    let det = n * at.iter().fold(0.0, |m, q| m + q.1 * q.1) - sc * sc;
    if at.len() < 2 || !(det.abs() > 1e-9) {
        return None;
    }
    let k = (n * at.iter().fold(0.0, |m, q| m + q.1 * q.0) - sc * sa) / det;
    let m = (sa - k * sc) / n;
    if at.iter().all(|q| (q.0 - k * q.1 - m).abs() <= WALL_END_TOLERANCE) {
        Some(WallCut { k, m })
    } else {
        None
    }
}

/// wallPlan: the wall's line, its length and how far its drawing lies across it (lo, hi). `children` is each object child's
/// type and its shape's points (none where it has no shape). None for a wall with no length, or where the wall doesn't read.
pub struct WallPlan {
    pub start: Pt,
    pub end: Pt,
    pub u: Pt,
    pub length: f64,
    pub lo: f64,
    pub hi: f64,
}

pub fn wall_plan(wall: &[u8], children: &[(u32, Vec<Pt>)]) -> Result<Option<WallPlan>, String> {
    let Some((start, end, thickness, _, _)) = read_wall(wall)? else { return Ok(None) };
    // pointGap(start, end) for the length, unitVec(start, end) for the direction (its own hypot)
    let length = js::hypot2(start.x - end.x, start.y - end.y);
    if !(length > 1.0) {
        return Ok(None);
    }
    let l = js::hypot2(end.x - start.x, end.y - start.y);
    let u = Pt { x: (end.x - start.x) / l, y: (end.y - start.y) / l };
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for (ty, points) in children {
        if !WALL_DRAWING.contains(ty) {
            continue;
        }
        for q in points {
            let across = (q.y - start.y) * u.x - (q.x - start.x) * u.y;
            lo = js::min(lo, across);
            hi = js::max(hi, across);
        }
    }
    // a wall drawn with nothing in plan is taken to be centred on its line
    if !(hi > lo) {
        lo = -thickness / 2.0;
        hi = thickness / 2.0;
    }
    Ok(Some(WallPlan { start, end, u, length, lo, hi }))
}

/// plainWalls: the four plain sizes for the drawing's units (imperial: inches, else millimetres), a storey high.
pub fn plain_walls(units: Option<&str>) -> Vec<(String, f64, f64, [f64; 2])> {
    let lower = units.unwrap_or("").to_ascii_lowercase();
    let imperial = ["feet", "foot", "inch", "yard", "mile"].iter().any(|w| lower.contains(w));
    let height = if imperial { 2438.4 } else { 2700.0 };
    let sizes: Vec<f64> = if imperial { [4.0, 6.0, 8.0, 12.0].iter().map(|i| i * 25.4).collect() } else { vec![100.0, 150.0, 200.0, 300.0] };
    sizes
        .into_iter()
        .map(|t| (format!("{PLAIN_WALL}{}:{}", js::num_to_string(t), js::num_to_string(height)), t, height, [-t / 2.0, t / 2.0]))
        .collect()
}

/// classPlainWall: a plain wall's plan drawing and group, in its class (u32 at 0x20 of a line or polygon, 0x0b for a group).
pub fn class_plain_wall(copies: &mut [Vec<u8>], cls: f64) -> Result<(), String> {
    for part in copies.iter_mut() {
        if matches!(part.get(0x19), Some(5) | Some(11)) {
            set_u32(part, 0x20, js::to_uint32(cls))?;
        }
    }
    Ok(())
}

/// isWallInsert: a plug-in object or symbol set in a wall (`parent` is the parent's type, if it has one).
pub fn is_wall_insert(ty: u32, parent: Option<u32>) -> bool {
    (ty == PLUGIN || ty == SYMBOL_INSTANCE) && parent == Some(WALL)
}

fn copied(ty: u32) -> bool {
    movable().contains(&ty) || [BODY, PLUGIN, WALL, SLAB].contains(&ty) || ty == LIGHT || ty == VIEWPORT || ty == DIMENSION
}

/// copyable over the object tree (a node's type and its object children, as movedWalk walks them).
pub fn copyable(tree: &Tree) -> bool {
    if !copied(tree.ty) {
        return false;
    }
    if !children_move_with(tree.ty) {
        return true;
    }
    tree.children.iter().all(copyable)
}

/// The object tree copyable reads: a record's type and its object children.
pub struct Tree {
    pub ty: u32,
    pub children: Vec<Tree>,
}

/// withFaces: the record, then its mesh faces (their positions among the children, plus one).
pub fn with_faces(ty: u32, child_types: &[u32]) -> Vec<usize> {
    if ty != MESH {
        return vec![0];
    }
    let mut out = vec![0];
    out.extend(child_types.iter().enumerate().filter(|(_, &c)| c == MESH_FACE).map(|(i, _)| i + 1));
    out
}

fn tree_of(v: &Value) -> Tree {
    let ty = num(field(v, "type")) as u32;
    let children = match field(v, "children") {
        Value::Arr(items) => items.iter().map(tree_of).collect(),
        _ => Vec::new(),
    };
    Tree { ty, children }
}

/// The probe operations 862 to 868, one input array whose items are the helper's arguments in order.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let nums = |v: &Value| -> Vec<f64> { crate::types::number_list(v) };
    let strs = |v: &Value| -> Vec<String> {
        match v {
            Value::Arr(items) => items.iter().map(|s| if let Value::Str(s) = s { s.clone() } else { String::new() }).collect(),
            _ => Vec::new(),
        }
    };
    let out = match op {
        862 => {
            let length = num(arg(0));
            let alongs = nums(arg(1));
            let acrosses = nums(arg(2));
            let sides = strs(arg(3));
            let side_refs: Vec<&str> = sides.iter().map(|s| s.as_str()).collect();
            let end_is_end = matches!(arg(4), Value::Str(s) if s == "end");
            match wall_end_cut(length, &alongs, &acrosses, &side_refs, end_is_end) {
                Some(c) => Obj::new().set("k", c.k).set("m", c.m).into(),
                None => Value::Null,
            }
        }
        863 => {
            let wall = arg(0).as_bytes().ok_or("wall is not bytes")?;
            let children: Vec<(u32, Vec<Pt>)> = match arg(1) {
                Value::Arr(items) => items
                    .iter()
                    .map(|c| {
                        let pts = match field(c, "points") {
                            Value::Arr(ps) => ps.iter().map(Pt::from_value).collect(),
                            _ => Vec::new(),
                        };
                        (num(field(c, "type")) as u32, pts)
                    })
                    .collect(),
                _ => Vec::new(),
            };
            match wall_plan(wall, &children)? {
                Some(p) => Obj::new()
                    .set("start", p.start.to_value())
                    .set("end", p.end.to_value())
                    .set("u", p.u.to_value())
                    .set("length", p.length)
                    .set("lo", p.lo)
                    .set("hi", p.hi)
                    .into(),
                None => Value::Null,
            }
        }
        864 => {
            let units = match arg(0) {
                Value::Str(s) => Some(s.as_str()),
                _ => None,
            };
            Value::Arr(
                plain_walls(units)
                    .into_iter()
                    .map(|(id, thickness, height, faces)| {
                        Obj::new()
                            .set("id", id)
                            .set("style", Value::Null)
                            .set("thickness", thickness)
                            .set("height", height)
                            .set("faces", Value::Nums(faces.to_vec()))
                            .into()
                    })
                    .collect(),
            )
        }
        865 => {
            let mut copies: Vec<Vec<u8>> = match arg(0) {
                Value::Arr(items) => items.iter().map(|p| p.as_bytes().map(|b| b.to_vec()).ok_or("a part is not bytes")).collect::<Result<_, _>>()?,
                _ => Vec::new(),
            };
            class_plain_wall(&mut copies, num(arg(1)))?;
            Value::Arr(copies.into_iter().map(Value::Bytes).collect())
        }
        866 => {
            let parent = match arg(1) {
                Value::Undefined | Value::Null => None,
                v => Some(num(v) as u32),
            };
            Value::Bool(is_wall_insert(num(arg(0)) as u32, parent))
        }
        867 => Value::Bool(copyable(&tree_of(arg(0)))),
        868 => {
            // a list of numbers crosses packed (Value::Nums), so it is read as a number list, whatever its form
            let child_types: Vec<u32> = match arg(1) {
                Value::Undefined | Value::Null => Vec::new(),
                v => number_list(v).into_iter().map(|c| c as u32).collect(),
            };
            Value::Nums(with_faces(num(arg(0)) as u32, &child_types).into_iter().map(|i| i as f64).collect())
        }
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}
