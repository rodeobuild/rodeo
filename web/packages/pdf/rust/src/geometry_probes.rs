//! The probes of read.ts's drawing geometry (lib.rs routes operations 60 to 70 here), compared with the TypeScript in
//! src/pdfPaintPartsWasm.check.ts. Points are flat numbers (x, y, x, y, ...), a box is [x0, y0, x1, y1], a subpath is
//! [closed, points], and a result that is undefined or null is null.
//!   60 [m, n]                          mul
//!   61 [box, vis, width, height]       pictureCut, as [x, y, width, height, x0, x1, y1, y0]
//!   62 [subs]                          rectOf
//!   63 [points]                        uniquePoints
//!   64 [points, box]                   cutPolygon
//!   65 [a, b, box]                     cutSegment
//!   66 [points, closed, box]           cutPolyline, a list of flat runs
//!   67 [subs, box, filled]             clipSubpaths, a list of subpaths
//!   68 [rect or null, shaped, shape]   clipRings (shape is a list of flat points, or null)
//!   69 [pattern, k]                    lineDashes
//!   70 [a, b]                          boxMeet, then boxEmpty of the meeting: [box, empty]

use crate::geometry::{
    box_empty, box_meet, clip_rings, clip_subpaths, cut_polygon, cut_polyline, cut_segment, line_dashes, mul, picture_cut,
    rect_of, unique_points, BBox, Clip, Pt, Sub, M6,
};
use crate::util::handed;
use rodeo_format::Value;

fn nums(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        Value::Arr(a) => a
            .iter()
            .map(|x| match x {
                Value::Num(n) => Ok(*n),
                _ => Err(handed()),
            })
            .collect(),
        _ => Err(handed()),
    }
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    let n = nums(v)?;
    if n.len() % 2 != 0 {
        return Err(handed());
    }
    Ok(n.chunks(2).map(|c| Pt { x: c[0], y: c[1] }).collect())
}

fn flat(pts: &[Pt]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn bbox(v: &Value) -> Result<BBox, String> {
    let n = nums(v)?;
    if n.len() != 4 {
        return Err(handed());
    }
    Ok(BBox { x0: n[0], y0: n[1], x1: n[2], y1: n[3] })
}

fn boolean(v: &Value) -> Result<bool, String> {
    match v {
        Value::Bool(b) => Ok(*b),
        _ => Err(handed()),
    }
}

fn subs(v: &Value) -> Result<Vec<Sub>, String> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|item| match item {
                Value::Arr(pair) if pair.len() == 2 => Ok(Sub { closed: boolean(&pair[0])?, points: points(&pair[1])? }),
                _ => Err(handed()),
            })
            .collect(),
        _ => Err(handed()),
    }
}

fn subs_value(list: &[Sub]) -> Value {
    Value::Arr(list.iter().map(|s| Value::Arr(vec![Value::Bool(s.closed), flat(&s.points)])).collect())
}

fn m6(v: &Value) -> Result<M6, String> {
    let n = nums(v)?;
    if n.len() != 6 {
        return Err(handed());
    }
    Ok([n[0], n[1], n[2], n[3], n[4], n[5]])
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        60 => {
            let m = m6(input.at(0))?;
            let n = m6(input.at(1))?;
            Ok(Value::Nums(mul(&m, &n).to_vec()))
        }
        61 => {
            let bx = bbox(input.at(0))?;
            let vis = bbox(input.at(1))?;
            let width = super::util::num(input.at(2))?;
            let height = super::util::num(input.at(3))?;
            let c = picture_cut(&bx, &vis, width, height);
            Ok(Value::Nums(vec![c.x, c.y, c.width, c.height, c.bx0, c.bx1, c.by1, c.by0]))
        }
        62 => {
            let list = subs(input.at(0))?;
            Ok(match rect_of(&list) {
                Some(r) => Value::Nums(vec![r.x0, r.y0, r.x1, r.y1]),
                None => Value::Null,
            })
        }
        63 => Ok(flat(&unique_points(&points(input.at(0))?))),
        64 => {
            let pts = points(input.at(0))?;
            let r = bbox(input.at(1))?;
            Ok(flat(&cut_polygon(&pts, &r)))
        }
        65 => {
            let a = points(input.at(0))?;
            let b = points(input.at(1))?;
            let r = bbox(input.at(2))?;
            if a.len() != 1 || b.len() != 1 {
                return Err(handed());
            }
            Ok(match cut_segment(&a[0], &b[0], &r) {
                Some((p, q)) => Value::Nums(vec![p.x, p.y, q.x, q.y]),
                None => Value::Null,
            })
        }
        66 => {
            let pts = points(input.at(0))?;
            let closed = boolean(input.at(1))?;
            let r = bbox(input.at(2))?;
            Ok(Value::Arr(cut_polyline(&pts, closed, &r).iter().map(|run| flat(run)).collect()))
        }
        67 => {
            let list = subs(input.at(0))?;
            let r = bbox(input.at(1))?;
            let filled = boolean(input.at(2))?;
            Ok(subs_value(&clip_subpaths(&list, &r, filled)))
        }
        68 => {
            let rect = match input.at(0) {
                Value::Null | Value::Undefined => None,
                v => Some(bbox(v)?),
            };
            let shaped = boolean(input.at(1))?;
            let shape = match input.at(2) {
                Value::Null | Value::Undefined => None,
                v => Some(subs(v)?),
            };
            let clip = Clip { rect, shaped, shape };
            Ok(match clip_rings(&clip) {
                Some(rings) => Value::Arr(rings.iter().map(|r| flat(r)).collect()),
                None => Value::Null,
            })
        }
        69 => {
            let pattern = nums(input.at(0))?;
            let k = super::util::num(input.at(1))?;
            Ok(Value::Nums(line_dashes(&pattern, k)))
        }
        70 => {
            let a = bbox(input.at(0))?;
            let b = bbox(input.at(1))?;
            let meet = box_meet(&a, &b);
            Ok(Value::Arr(vec![
                Value::Nums(vec![meet.x0, meet.y0, meet.x1, meet.y1]),
                Value::Bool(box_empty(&meet)),
            ]))
        }
        _ => Err(format!("no operation {op}")),
    }
}
