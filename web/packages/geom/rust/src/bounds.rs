//! The bounds passes of boundsIndex.ts (module 50): packShownBoxes (op 5000), touchMask (op 5001), rectMask (op 5002)
//! and pickMask (op 5003). Each gives the TypeScript body's answer element for element: the same comparisons, the same
//! crop with js::max and js::min, and the same truthiness of the flags (0, -0 and NaN are false, as in JavaScript).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The kind bits and flags of a click's candidate (boundsIndex.ts's PICK_*).
const PICK_PLAN_LINES: i32 = 1;
const PICK_KIND: i32 = 3;
const PICK_CLIP: i32 = 4;
const PICK_GEOM: i32 = 8;
const PICK_LIGHT: i32 = 16;

/// JavaScript's truthiness of a number: not 0, -0 or NaN.
fn truthy(v: f64) -> bool {
    v != 0.0 && !v.is_nan()
}

/// The module's operations, by own op (op 5000 + own).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => pack_shown(&input),
        1 => touch(&input),
        2 => rect(&input),
        3 => pick(&input),
        _ => Err(format!("no operation {}", 5000 + own)),
    }
}

/// packShownBoxes: input [has, boxes, clipOn, clips]. Answer [kept, boxes]: the positions of the objects with a box
/// (cropped to their clip, when they have one and the crop is not empty) and their four numbers each.
fn pack_shown(input: &Value) -> Result<Value, String> {
    let has = input.at(0).nums().ok_or("the box flags are numbers")?;
    let boxes = input.at(1).nums().ok_or("the boxes are numbers")?;
    let clip_on = input.at(2).nums().ok_or("the clip flags are numbers")?;
    let clips = input.at(3).nums().ok_or("the clips are numbers")?;
    let n = has.len();
    if boxes.len() != 4 * n || clip_on.len() != n || clips.len() != 4 * n {
        return Err(to_typescript("the packed boxes do not line up"));
    }
    let mut kept: Vec<f64> = Vec::with_capacity(n);
    let mut out: Vec<f64> = Vec::with_capacity(4 * n);
    for i in 0..n {
        if !truthy(has[i]) {
            continue;
        }
        let k = 4 * i;
        let (mut x0, mut y0, mut x1, mut y1) = (boxes[k], boxes[k + 1], boxes[k + 2], boxes[k + 3]);
        if truthy(clip_on[i]) {
            let x0c = js::max(x0, clips[k]);
            let y0c = js::max(y0, clips[k + 1]);
            let x1c = js::min(x1, clips[k + 2]);
            let y1c = js::min(y1, clips[k + 3]);
            if !(x0c <= x1c && y0c <= y1c) {
                continue;
            }
            x0 = x0c;
            y0 = y0c;
            x1 = x1c;
            y1 = y1c;
        }
        kept.push(i as f64);
        out.extend_from_slice(&[x0, y0, x1, y1]);
    }
    Ok(Value::Arr(vec![Value::Nums(kept), Value::Nums(out)]))
}

/// touchMask: input [boxes, r] with r = [x0, y0, x1, y1]. Answer 1 for each box that touches r, else 0.
fn touch(input: &Value) -> Result<Value, String> {
    let boxes = input.at(0).nums().ok_or("the boxes are numbers")?;
    let r = input.at(1).nums().ok_or("the rectangle is numbers")?;
    if boxes.len() % 4 != 0 || r.len() != 4 {
        return Err(to_typescript("the boxes and the rectangle do not line up"));
    }
    let n = boxes.len() / 4;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let k = 4 * i;
        let hit = boxes[k + 2] >= r[0] && boxes[k] <= r[2] && boxes[k + 3] >= r[1] && boxes[k + 1] <= r[3];
        out.push(if hit { 1.0 } else { 0.0 });
    }
    Ok(Value::Nums(out))
}

/// rectMask: input [boxes, ok, r, crossing] with r = [x0, y0, x1, y1]. Answer 1 for each usable box that the rectangle
/// takes: crossing (the box touches r) or window (the box lies inside r).
fn rect(input: &Value) -> Result<Value, String> {
    let boxes = input.at(0).nums().ok_or("the boxes are numbers")?;
    let ok = input.at(1).nums().ok_or("the usable flags are numbers")?;
    let r = input.at(2).nums().ok_or("the rectangle is numbers")?;
    let crossing = input.at(3).nums().ok_or("the crossing flag is a number")?;
    if boxes.len() != 4 * ok.len() || r.len() != 4 {
        return Err(to_typescript("the boxes and the rectangle do not line up"));
    }
    let crossing = crossing.first().map_or(false, |&v| truthy(v));
    let mut out = Vec::with_capacity(ok.len());
    for i in 0..ok.len() {
        if !truthy(ok[i]) {
            out.push(0.0);
            continue;
        }
        let k = 4 * i;
        let (x0, y0, x1, y1) = (boxes[k], boxes[k + 1], boxes[k + 2], boxes[k + 3]);
        let hit = if crossing {
            x0 <= r[2] && x1 >= r[0] && y0 <= r[3] && y1 >= r[1]
        } else {
            x0 >= r[0] && x1 <= r[2] && y0 >= r[1] && y1 <= r[3]
        };
        out.push(if hit { 1.0 } else { 0.0 });
    }
    Ok(Value::Nums(out))
}

/// pickMask: input [boxes, flags, head] with head = [px, py, tol, ring]. Answer 1 for each object whose box does not
/// put the point out of reach (see boundsIndex.ts's pickMask for the flags).
fn pick(input: &Value) -> Result<Value, String> {
    let boxes = input.at(0).nums().ok_or("the boxes are numbers")?;
    let flags = input.at(1).nums().ok_or("the flags are numbers")?;
    let head = input.at(2).nums().ok_or("the click is numbers")?;
    if boxes.len() != 8 * flags.len() || head.len() != 4 {
        return Err(to_typescript("the boxes, flags and click do not line up"));
    }
    let (px, py, tol, ring) = (head[0], head[1], head[2], head[3]);
    let mut out = Vec::with_capacity(flags.len());
    for i in 0..flags.len() {
        let f = js::to_int32(flags[i]);
        let kind = f & PICK_KIND;
        if kind == 0 {
            out.push(0.0);
            continue;
        }
        let k = 8 * i;
        if f & PICK_CLIP != 0 && outside(px, py, &boxes, k, tol) {
            out.push(0.0);
            continue;
        }
        if kind == PICK_PLAN_LINES {
            out.push(1.0);
            continue;
        }
        if f & PICK_GEOM != 0 {
            let reach = if f & PICK_LIGHT != 0 { ring } else { tol };
            if outside(px, py, &boxes, k + 4, reach) {
                out.push(0.0);
                continue;
            }
        }
        out.push(1.0);
    }
    Ok(Value::Nums(out))
}

/// True when (px, py) is farther than `tol` outside the box of four numbers at k.
fn outside(px: f64, py: f64, boxes: &[f64], k: usize, tol: f64) -> bool {
    px < boxes[k] - tol || px > boxes[k + 2] + tol || py < boxes[k + 1] - tol || py > boxes[k + 3] + tol
}
