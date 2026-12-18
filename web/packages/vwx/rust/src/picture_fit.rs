//! pictureFit.ts in Rust (ops 1270 to 1272): how a picture's corners fit its axis box and its clip, whether it needs a
//! canvas, and the opacity its fade gives. pictureShow and pictureCanvas stay in TypeScript for now: they use the polygon
//! helpers (polygonsOverlap, insideEvenOdd, boundsOf) that are not ported yet.
//!
//!   1270 pictureFit(corners, clip, inverted)  -> PictureFit | "turned" | "clipped away"
//!   1271 needsCanvas(corners, clip, inverted) -> boolean
//!   1272 pictureOpacity(fade)                 -> number
//!
//! Corners and clip points are read by x and y, each a number; corners of fewer than four points, and anything else that
//! is not a number or a list, is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
struct Bx {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a coordinate that is not a number")),
    }
}

fn pts_of(v: &Value) -> R<Vec<Pt>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|p| match p {
                Value::Obj(_) => Ok(Pt { x: num(p.get("x"))?, y: num(p.get("y"))? }),
                _ => Err(to_typescript("a point that is not an object")),
            })
            .collect(),
        _ => Err(to_typescript("corners that are not a list")),
    }
}

/// axisBox(corners): the box of four corners when its sides run along the axes, else None.
fn axis_box(corners: &[Pt]) -> Option<Bx> {
    let xs: Vec<f64> = corners.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = corners.iter().map(|p| p.y).collect();
    let x0 = js::min_of(&xs);
    let x1 = js::max_of(&xs);
    let y0 = js::min_of(&ys);
    let y1 = js::max_of(&ys);
    let tol = 1e-6 * js::max(js::max(1.0, x1 - x0), y1 - y0);
    let on_edge = corners
        .iter()
        .all(|p| ((p.x - x0).abs() <= tol || (p.x - x1).abs() <= tol) && ((p.y - y0).abs() <= tol || (p.y - y1).abs() <= tol));
    if on_edge && x1 - x0 > tol && y1 - y0 > tol {
        Some(Bx { x0, y0, x1, y1 })
    } else {
        None
    }
}

fn box_value(b: &Bx) -> Obj {
    Obj::new().set("x0", b.x0).set("y0", b.y0).set("x1", b.x1).set("y1", b.y1)
}

/// The result of pictureFit: a fit, or one of the two strings.
enum Fit {
    Turned,
    Clipped,
    Ok { show: Bx, part: (f64, f64, f64, f64), flip_x: bool, flip_y: bool, whole: bool },
}

fn picture_fit(corners: &[Pt], clip: Option<&[Pt]>, inverted: bool) -> R<Fit> {
    if corners.len() < 4 {
        return Err(to_typescript("corners fewer than four"));
    }
    let (c0, c1, c3) = (corners[0], corners[1], corners[3]);
    let u = Pt { x: c1.x - c0.x, y: c1.y - c0.y };
    let v = Pt { x: c3.x - c0.x, y: c3.y - c0.y };
    let tol = 1e-6 * js::max(js::max(1.0, js::hypot2(u.x, u.y)), js::hypot2(v.x, v.y));
    if u.y.abs() > tol || v.x.abs() > tol || u.x.abs() <= tol || v.y.abs() <= tol {
        return Ok(Fit::Turned);
    }
    let bx = match axis_box(corners) {
        Some(b) => b,
        None => return Ok(Fit::Turned),
    };
    let flip_x = u.x < 0.0;
    let flip_y = v.y < 0.0;
    let mut show = bx;
    let mut whole = false;
    if let Some(clip) = clip {
        let cb = if clip.len() == 4 { axis_box(clip) } else { None };
        match cb {
            _ if inverted => whole = true,
            None => whole = true,
            Some(cb) => {
                show = Bx {
                    x0: js::max(bx.x0, cb.x0),
                    y0: js::max(bx.y0, cb.y0),
                    x1: js::min(bx.x1, cb.x1),
                    y1: js::min(bx.y1, cb.y1),
                };
                if !(show.x1 - show.x0 > tol && show.y1 - show.y0 > tol) {
                    return Ok(Fit::Clipped);
                }
            }
        }
    }
    let w = bx.x1 - bx.x0;
    let h = bx.y1 - bx.y0;
    let fx = |x: f64| -> f64 { (if flip_x { bx.x1 - x } else { x - bx.x0 }) / w };
    let fy = |y: f64| -> f64 { (if flip_y { y - bx.y0 } else { bx.y1 - y }) / h };
    let part = (
        js::min(fx(show.x0), fx(show.x1)),
        js::min(fy(show.y0), fy(show.y1)),
        js::max(fx(show.x0), fx(show.x1)),
        js::max(fy(show.y0), fy(show.y1)),
    );
    Ok(Fit::Ok { show, part, flip_x, flip_y, whole })
}

fn flag(v: &Value) -> R<bool> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Undefined | Value::Null => Ok(false),
        _ => Err(to_typescript("a flag that is not a boolean")),
    }
}

/// The clip argument: null or undefined is no clip, else a list of points.
fn clip_arg(v: &Value) -> R<Option<Vec<Pt>>> {
    match v {
        Value::Null | Value::Undefined => Ok(None),
        _ => Ok(Some(pts_of(v)?)),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1270 => {
            let corners = pts_of(input.at(0))?;
            let clip = clip_arg(input.at(1))?;
            let inverted = flag(input.at(2))?;
            Ok(match picture_fit(&corners, clip.as_deref(), inverted)? {
                Fit::Turned => Value::Str("turned".into()),
                Fit::Clipped => Value::Str("clipped away".into()),
                Fit::Ok { show, part, flip_x, flip_y, whole } => Obj::new()
                    .set("show", box_value(&show))
                    .set("part", Obj::new().set("left", part.0).set("right", part.2).set("top", part.1).set("bottom", part.3))
                    .set("flipX", flip_x)
                    .set("flipY", flip_y)
                    .set("wholeForClip", whole)
                    .into(),
            })
        }
        1271 => {
            let corners = pts_of(input.at(0))?;
            let clip = clip_arg(input.at(1))?;
            let inverted = flag(input.at(2))?;
            Ok(Value::Bool(match picture_fit(&corners, clip.as_deref(), inverted)? {
                Fit::Turned => true,
                Fit::Clipped => false,
                Fit::Ok { whole, .. } => whole,
            }))
        }
        1272 => {
            let fade = num(input.at(0))?;
            Ok(Value::Num(js::max(0.0, js::min(100.0, 100.0 - fade)) / 100.0))
        }
        _ => Err(format!("no operation {op}")),
    }
}
