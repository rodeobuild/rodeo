//! stageLayout.ts's sums, step for step (the same float operations in the same order as the TypeScript's bodies, which run
//! without stage.wasm as longestSideTs and so on): module 2, ops 201 to 299. Op 201 longestSide, 202 stageLayout, 203
//! minimizeLegs. The grid's cut is rodeo_format's polyclip (polygon-clipping 0.15.7, which the TypeScript runs too).
//!
//! minimizeLegs returns, for each plan, the keep flags of its hidden outlines and its loci: the TypeScript builds the
//! plans from them (the plans' other fields stay as they are). A point is [x, y]; a plan is [hidden, loci].

use rodeo_format::js;
use rodeo_format::polyclip::{self, MultiPoly, Ring};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

use crate::detail::{finite, num_arg, placed, pt_value, pts_arg, pts_value, P};

/// decks and plugs a stage may hold
const MAX_PIECES: usize = 2000;
/// a piece of a deck smaller than this (mm²) is left out
const MIN_AREA: f64 = 100.0;
const EPS: f64 = 1e-6;
const TOO_MANY: &str = "The stage needs over 2000 decks. Set a larger Standard Stage Deck Width or Depth.";

/// area2: twice the ring's signed area (the shoelace sum), in the TypeScript's order.
fn area2(pts: &[P]) -> f64 {
    let n = pts.len();
    let mut a = 0.0;
    for i in 0..n {
        let q = pts[(i + 1) % n];
        a = a + pts[i].x * q.y - q.x * pts[i].y;
    }
    a
}

/// tidy: the ring without its closing point, repeats and points in a straight line.
fn tidy(ring: &[P]) -> Vec<P> {
    let mut pts: Vec<P> = Vec::with_capacity(ring.len());
    for (i, p) in ring.iter().enumerate() {
        if i == 0 || js::hypot2(p.x - ring[i - 1].x, p.y - ring[i - 1].y) > EPS {
            pts.push(*p);
        }
    }
    if pts.len() > 1 {
        let last = pts[pts.len() - 1];
        if js::hypot2(pts[0].x - last.x, pts[0].y - last.y) <= EPS {
            pts.pop();
        }
    }
    let mut changed = true;
    while changed && pts.len() > 3 {
        changed = false;
        let n = pts.len();
        for i in 0..n {
            let a = pts[(i + n - 1) % n];
            let b = pts[i];
            let c = pts[(i + 1) % n];
            let cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
            if cross.abs() <= 1e-6 * js::hypot2(b.x - a.x, b.y - a.y) * js::hypot2(c.x - b.x, c.y - b.y) {
                pts.remove(i);
                changed = true;
                break;
            }
        }
    }
    pts
}

/// op 201: longestSide. The direction of the outline's longest side, as an angle, turned to run right or up.
pub fn longest_side(outline: &[P]) -> f64 {
    let n = outline.len();
    let mut best = -1.0;
    let mut angle = 0.0;
    for i in 0..n {
        let a = outline[i];
        let b = outline[(i + 1) % n];
        let len = js::hypot2(b.x - a.x, b.y - a.y);
        if len > best + EPS {
            best = len;
            angle = js::atan2(b.y - a.y, b.x - a.x);
        }
    }
    // a side running left or down lays the same grid as one running right or up
    let turned = ((angle % PI) + PI) % PI;
    if turned > PI / 2.0 + EPS {
        turned - PI
    } else {
        turned
    }
}

fn msg(s: &str) -> Value {
    Value::from(s)
}

/// op 202: stageLayout. The decks and plugs laying `outline`, or a message (a string) when it can't.
pub fn stage_layout(outline: &[P], width: f64, depth: f64) -> Result<Value, String> {
    if !(width > 0.0 && depth > 0.0) {
        return Ok(msg("Set the Standard Stage Deck Width and Depth over 0."));
    }
    let ring = tidy(outline);
    if ring.len() < 3 || area2(&ring).abs() / 2.0 < MIN_AREA {
        return Ok(msg("Select a closed shape with an area for the stage."));
    }
    let angle = longest_side(&ring);
    let u = P { x: js::cos(angle), y: js::sin(angle) };
    let v = P { x: -u.y, y: u.x };
    let o = ring[0];
    let local: Vec<P> = ring
        .iter()
        .map(|p| P { x: (p.x - o.x) * u.x + (p.y - o.y) * u.y, y: (p.x - o.x) * v.x + (p.y - o.y) * v.y })
        .collect();
    let world = |p: P| P { x: o.x + p.x * u.x + p.y * v.x, y: o.y + p.x * u.y + p.y * v.y };
    let s0 = local.iter().fold(f64::INFINITY, |a, p| js::min(a, p.x));
    let s1 = local.iter().fold(f64::NEG_INFINITY, |a, p| js::max(a, p.x));
    let t0 = local.iter().fold(f64::INFINITY, |a, p| js::min(a, p.y));
    let t1 = local.iter().fold(f64::NEG_INFINITY, |a, p| js::max(a, p.y));
    let cols = js::max(1.0, ((s1 - s0) / width - 1e-6).ceil());
    let rows = js::max(1.0, ((t1 - t0) / depth - 1e-6).ceil());
    if cols * rows > (MAX_PIECES * 4) as f64 {
        return Ok(msg(TOO_MANY));
    }
    let shape: MultiPoly = vec![vec![local.iter().map(|p| [p.x, p.y]).collect::<Ring>()]];
    let mut pieces: Vec<Value> = Vec::new();
    for j in 0..(rows as usize) {
        for i in 0..(cols as usize) {
            let x0 = s0 + (i as f64) * width;
            let y0 = t0 + (j as f64) * depth;
            let x1 = js::min(x0 + width, s1);
            let y1 = js::min(y0 + depth, t1);
            let cell: MultiPoly = vec![vec![vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
            let got = polyclip::intersection(&shape, &[cell]).map_err(|e| to_typescript(&e))?;
            for poly in got {
                let part = tidy(&poly[0].iter().map(|q| P { x: q[0], y: q[1] }).collect::<Vec<P>>());
                if part.len() < 3 || area2(&part).abs() / 2.0 < MIN_AREA {
                    continue;
                }
                let a0 = part.iter().fold(f64::INFINITY, |a, p| js::min(a, p.x));
                let a1 = part.iter().fold(f64::NEG_INFINITY, |a, p| js::max(a, p.x));
                let b0 = part.iter().fold(f64::INFINITY, |a, p| js::min(a, p.y));
                let b1 = part.iter().fold(f64::NEG_INFINITY, |a, p| js::max(a, p.y));
                let square = part.len() == 4
                    && part.iter().all(|p| {
                        ((p.x - a0).abs() < 1e-3 || (p.x - a1).abs() < 1e-3) && ((p.y - b0).abs() < 1e-3 || (p.y - b1).abs() < 1e-3)
                    });
                if square {
                    let at = world(P { x: (a0 + a1) / 2.0, y: (b0 + b1) / 2.0 });
                    pieces.push(Value::from(
                        Obj::new()
                            .set("kind", "deck")
                            .set("at", pt_value(at))
                            .set("angle", angle)
                            .set("width", a1 - a0)
                            .set("depth", b1 - b0),
                    ));
                } else {
                    let outline: Vec<P> = part.iter().map(|&p| world(p)).collect();
                    pieces.push(Value::from(Obj::new().set("kind", "plug").set("outline", pts_value(&outline))));
                }
                if pieces.len() > MAX_PIECES {
                    return Ok(msg(TOO_MANY));
                }
            }
        }
    }
    if pieces.is_empty() {
        Ok(msg("The shape is too small for a stage."))
    } else {
        Ok(Value::Arr(pieces))
    }
}

/// middle: a leg's middle, the mean of its points (summed in order, as the TypeScript's reduce does).
fn middle(pts: &[P]) -> P {
    let n = pts.len() as f64;
    let sx = pts.iter().fold(0.0, |a, p| a + p.x);
    let sy = pts.iter().fold(0.0, |a, p| a + p.y);
    P { x: sx / n, y: sy / n }
}

/// op 203: minimizeLegs. The keep flags of each plan's hidden outlines and loci, in the TypeScript's order: a leg is
/// dropped when it stands within one and a half diameters of a leg kept under another piece. Outlines of two points or
/// fewer (braces) are kept without a test.
pub fn minimize_legs(plans: &[(Vec<Vec<P>>, Vec<P>)], diameter: f64) -> Vec<(Vec<bool>, Vec<bool>)> {
    let mut kept: Vec<(P, usize)> = Vec::new();
    let limit = diameter * 1.5 - EPS;
    let keep = |p: P, piece: usize, kept: &mut Vec<(P, usize)>| -> bool {
        let near = kept.iter().any(|k| k.1 != piece && js::hypot2(k.0.x - p.x, k.0.y - p.y) < limit);
        if near {
            return false;
        }
        kept.push((p, piece));
        true
    };
    let mut out = Vec::with_capacity(plans.len());
    for (piece, (hidden, loci)) in plans.iter().enumerate() {
        let hk: Vec<bool> = hidden.iter().map(|pts| pts.len() <= 2 || keep(middle(pts), piece, &mut kept)).collect();
        let lk: Vec<bool> = loci.iter().map(|&p| keep(p, piece, &mut kept)).collect();
        out.push((hk, lk));
    }
    out
}

/// Each layout op takes the values the TypeScript wrappers pass: points as [x, y], numbers, and lists of them.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // longestSide(outline)
        1 => {
            let outline = pts_arg(input.at(0))?;
            finite(&outline.iter().flat_map(|p| [p.x, p.y]).collect::<Vec<f64>>())?;
            Ok(Value::Num(longest_side(&outline)))
        }
        // stageLayout(outline, width, depth)
        2 => {
            let outline = pts_arg(input.at(0))?;
            let width = num_arg(input.at(1), "the width")?;
            let depth = num_arg(input.at(2), "the depth")?;
            finite(&outline.iter().flat_map(|p| [p.x, p.y]).collect::<Vec<f64>>())?;
            stage_layout(&outline, width, depth)
        }
        // minimizeLegs(plans, diameter): each plan is [hidden outlines, loci]
        3 => {
            let diameter = num_arg(input.at(1), "the diameter")?;
            let items = match input.at(0) {
                Value::Arr(items) => items,
                _ => return Err("the plans are a list".into()),
            };
            let mut plans: Vec<(Vec<Vec<P>>, Vec<P>)> = Vec::with_capacity(items.len());
            for item in items {
                let hidden = match item.at(0) {
                    Value::Arr(outlines) => outlines.iter().map(pts_arg).collect::<Result<Vec<_>, _>>()?,
                    _ => return Err("a plan's hidden outlines are a list".into()),
                };
                let loci = pts_arg(item.at(1))?;
                plans.push((hidden, loci));
            }
            let flags = minimize_legs(&plans, diameter);
            Ok(Value::Arr(
                flags
                    .into_iter()
                    .map(|(h, l)| {
                        Value::Arr(vec![
                            Value::Arr(h.into_iter().map(Value::Bool).collect()),
                            Value::Arr(l.into_iter().map(Value::Bool).collect()),
                        ])
                    })
                    .collect(),
            ))
        }
        // pieceSolid(outline, hidden, structure, height, top): a piece's solid, the outline's prism and its legs'
        4 => {
            let outline = pts_arg(input.at(0))?;
            let hidden = match input.at(1) {
                Value::Arr(rings) => rings.iter().map(pts_arg).collect::<Result<Vec<Vec<P>>, String>>()?,
                _ => return Err(to_typescript("the hidden outlines are a list")),
            };
            let structure = input.at(2).as_str().unwrap_or("").to_string();
            let height = num_arg(input.at(3), "the height")?;
            let top = num_arg(input.at(4), "the top")?;
            finite(&outline.iter().flat_map(|p| [p.x, p.y]).collect::<Vec<f64>>())?;
            finite(&hidden.iter().flatten().flat_map(|p| [p.x, p.y]).collect::<Vec<f64>>())?;
            Ok(solid_value(&piece_solid(&outline, &hidden, &structure, height, top)))
        }
        // stepsSolid(at, angle, width, steps, depth, topStep, height): the steps' treads, each a block from the floor
        5 => {
            let at_xy = input.at(0).nums().ok_or_else(|| to_typescript("the point is two numbers"))?;
            if at_xy.len() != 2 {
                return Err(to_typescript("the point is two numbers"));
            }
            let at = P { x: at_xy[0], y: at_xy[1] };
            let angle = num_arg(input.at(1), "the angle")?;
            let width = num_arg(input.at(2), "the width")?;
            let steps = num_arg(input.at(3), "the steps")?;
            let depth = num_arg(input.at(4), "the depth")?;
            let top_step = match input.at(5) {
                Value::Bool(b) => *b,
                Value::Num(x) => *x != 0.0 && !x.is_nan(),
                _ => false,
            };
            let height = num_arg(input.at(6), "the height")?;
            finite(&[at.x, at.y])?;
            Ok(solid_value(&steps_solid(at, angle, width, steps, depth, top_step, height)?))
        }
        _ => Err(format!("no operation {own}")),
    }
}

/// A solid as its faces, each a list of numbers (solids3d.ts's Solid: number[][]).
fn solid_value(s: &[Vec<f64>]) -> Value {
    Value::Arr(s.iter().map(|f| Value::Arr(f.iter().map(|x| Value::Num(*x)).collect())).collect())
}

/// JavaScript's ToLength for an Array.from length: NaN and negatives are 0; a count past a million goes to the TypeScript.
fn to_len(x: f64) -> Result<usize, String> {
    if !(x > 0.0) {
        return Ok(0);
    }
    if !(x <= 1e6) {
        return Err(to_typescript("too many steps"));
    }
    Ok(x.floor() as usize)
}

/// geom's prism (solids3d.ts prismTs, copied here from geom's Rust so this crate does not reach into geom): the rings
/// wound so the first is anticlockwise and the holes the other way, the caps by earcut and the walls round each ring.
fn prism(outlines: &[Vec<P>], z0: f64, z1: f64) -> Vec<Vec<f64>> {
    let rings: Vec<Vec<P>> = outlines
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let mut r = o.clone();
            if (area2(o) < 0.0) == (i == 0) {
                r.reverse();
            }
            r
        })
        .collect();
    let mut flat: Vec<P> = Vec::new();
    let mut holes: Vec<usize> = Vec::new();
    let mut count = 0usize;
    for (i, r) in rings.iter().enumerate() {
        if i > 0 {
            holes.push(count);
        }
        count += r.len();
        flat.extend_from_slice(r);
    }
    let coords: Vec<f64> = flat.iter().flat_map(|p| [p.x, p.y]).collect();
    let tris = rodeo_format::earcut::earcut(&coords, &holes, 2);
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let mut i = 0;
    while i + 2 < tris.len() {
        let (a, mut b, mut c) = (flat[tris[i]], flat[tris[i + 1]], flat[tris[i + 2]]);
        if area2(&[a, b, c]) < 0.0 {
            std::mem::swap(&mut b, &mut c);
        }
        faces.push(vec![a.x, a.y, z1, b.x, b.y, z1, c.x, c.y, z1]);
        faces.push(vec![a.x, a.y, z0, c.x, c.y, z0, b.x, b.y, z0]);
        i += 3;
    }
    for r in &rings {
        for k in 0..r.len() {
            let (a, b) = (r[k], r[(k + 1) % r.len()]);
            faces.push(vec![a.x, a.y, z0, b.x, b.y, z0, b.x, b.y, z1, a.x, a.y, z1]);
        }
    }
    faces
}

/// stageLayout.ts pieceSolid's body: a simple or bordered deck is a block from the floor; a deck only is its top alone,
/// `top` thick; a legged deck is its top on its legs (the hidden outlines over 2 points, each a prism to the floor).
fn piece_solid(outline: &[P], hidden: &[Vec<P>], structure: &str, height: f64, top: f64) -> Vec<Vec<f64>> {
    if structure == "simple" || structure == "border" {
        return prism(&[outline.to_vec()], 0.0, height);
    }
    let under = js::max(0.0, height - js::min(top, height));
    let deck = prism(&[outline.to_vec()], under, height);
    if structure == "deckOnly" || under <= EPS {
        return deck;
    }
    let mut out = deck;
    for leg in hidden.iter().filter(|l| l.len() > 2) {
        out.extend(prism(&[leg.clone()], 0.0, under));
    }
    out
}

/// stageLayout.ts stepsSolid's body: `steps` treads (one more with the stage's top step), each `depth` deep and a block
/// from the floor up to its riser's height, turned to `at` by `angle`.
fn steps_solid(at: P, angle: f64, width: f64, steps: f64, depth: f64, top_step: bool, height: f64) -> Result<Vec<Vec<f64>>, String> {
    let risers = steps + 1.0;
    let treads = steps + if top_step { 1.0 } else { 0.0 };
    let n = to_len(treads)?;
    let mut out: Vec<Vec<f64>> = Vec::new();
    for k in 0..n {
        let kf = k as f64;
        let z = (height * (risers - kf - if top_step { 0.0 } else { 1.0 })) / risers;
        let flat = [
            P { x: kf * depth, y: -width / 2.0 },
            P { x: (kf + 1.0) * depth, y: -width / 2.0 },
            P { x: (kf + 1.0) * depth, y: width / 2.0 },
            P { x: kf * depth, y: width / 2.0 },
        ];
        out.extend(prism(&[placed(&flat, at, angle)], 0.0, z));
    }
    Ok(out)
}
