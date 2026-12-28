//! The placements the DXF writer makes of symbols and sheets (dxfBlocks.ts, dxfSymbols3d.ts, dxfLayouts.ts), step for step:
//! a 2D placement as an INSERT (insert_of), a 3D placement as a 3D INSERT (insert_of_3d), the 3D pieces of a definition or a
//! placement (leaves_of, with scene3d.ts's compose and placed), and a sheet's plan viewports (paper_viewports_of).

use crate::dxf_write::write_entities::{Insert3D, InsertAt, Pt3};
use crate::dxf_write::write_gather::{Gather, Model, ModelObj, R};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use crate::types::{number_list, Affine, BBox, Pt};
use std::borrow::Cow;

/// A 3D piece as the writer takes it: its object's class, its colour and its triangles (9 floats each).
pub struct Leaf<'a> {
    pub class_name: &'a str,
    pub color: &'a str,
    pub opacity: f64,
    pub triangles: Cow<'a, [f32]>,
}

/// A plan viewport on a sheet (dxfLayouts.ts's PaperViewport).
pub struct PaperViewport<'g> {
    pub id: &'g str,
    pub box_: BBox,
    pub scale: f64,
    pub at: Pt,
    pub layers: &'g [crate::dxf_write::write_gather::ViewLayer],
    pub classes: &'g [(f64, String)],
    pub outline: bool,
    pub twist: f64,
    pub view_centre: Pt,
    /// the clip outline on the sheet, when outline (None for a plain box)
    pub ring: Option<Vec<Pt>>,
}

/// dxfBlocks.ts's norm: a turn in degrees, from 0 up to 360.
fn norm(deg: f64) -> f64 {
    js::rem(js::rem(deg, 360.0) + 360.0, 360.0)
}

fn dot3(a: Pt3, b: Pt3) -> f64 {
    a.x * b.x + a.y * b.y + a.z * b.z
}

fn cross3(a: Pt3, b: Pt3) -> Pt3 {
    Pt3 { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

fn add3(a: Pt3, b: Pt3) -> Pt3 {
    Pt3 { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

fn scale3(a: Pt3, k: f64) -> Pt3 {
    Pt3 { x: a.x * k, y: a.y * k, z: a.z * k }
}

fn len3(a: Pt3) -> f64 {
    js::hypot3(a.x, a.y, a.z)
}

fn unit3(a: Pt3) -> Pt3 {
    let l = len3(a);
    if l > 0.0 {
        scale3(a, 1.0 / l)
    } else {
        a
    }
}

/// dxfBlocks.ts's insertOf: the INSERT for a placement `m` whose insertion point is `at`; None for a skewed, degenerate or
/// misplaced one.
pub fn insert_of(m: &Affine, at: Option<Pt>) -> Option<InsertAt> {
    let at = at?;
    let s = js::hypot(&[m.a, m.b]);
    let det = m.a * m.d - m.b * m.c;
    if !(s > 1e-9) || !(det.abs() > 1e-12) {
        return None;
    }
    if (m.e - at.x).abs() > 1e-6 * js::max(1.0, at.x.abs()) || (m.f - at.y).abs() > 1e-6 * js::max(1.0, at.y.abs()) {
        return None;
    }
    let phi = js::atan2(m.b, m.a);
    let t = det / s;
    let out = if det > 0.0 {
        InsertAt { x: m.e, y: m.f, sx: s, sy: t, rot: norm((phi * 180.0) / std::f64::consts::PI) }
    } else {
        InsertAt { x: m.e, y: m.f, sx: -s, sy: -t, rot: norm(((phi + std::f64::consts::PI) * 180.0) / std::f64::consts::PI) }
    };
    let r = (out.rot * std::f64::consts::PI) / 180.0;
    let cos = js::cos(r);
    let sin = js::sin(r);
    let tol = 1e-9 * js::max(1.0, s);
    let rebuilt = [cos * out.sx, sin * out.sx, -sin * out.sy, cos * out.sy];
    let want = [m.a, m.b, m.c, m.d];
    if rebuilt.iter().zip(want.iter()).any(|(v, w)| (v - w).abs() > tol) {
        return None;
    }
    Some(out)
}

/// dxfBlocks.ts's insertOf3d: the 3D INSERT for a placement of 12 numbers (the axes' images, then the origin); None for a
/// skewed, degenerate or misplaced one.
pub fn insert_of_3d(m: &[f64]) -> Option<Insert3D> {
    let axis = |i: usize| Pt3 { x: m[3 * i], y: m[3 * i + 1], z: m[3 * i + 2] };
    let images = [axis(0), axis(1), axis(2)];
    let s = [len3(images[0]), len3(images[1]), len3(images[2])];
    if !s.iter().all(|&v| v > 1e-9 && v.is_finite()) {
        return None;
    }
    let mut u = [scale3(images[0], 1.0 / s[0]), scale3(images[1], 1.0 / s[1]), scale3(images[2], 1.0 / s[2])];
    let det = dot3(u[0], cross3(u[1], u[2]));
    let mut sx = s[0];
    if det < 0.0 {
        u[0] = scale3(u[0], -1.0);
        sx = -s[0];
    }
    let n = u[2];
    let w = if n.x.abs() < 1.0 / 64.0 && n.y.abs() < 1.0 / 64.0 { Pt3 { x: 0.0, y: 1.0, z: 0.0 } } else { Pt3 { x: 0.0, y: 0.0, z: 1.0 } };
    let ax = unit3(cross3(w, n));
    let ay = cross3(n, ax);
    let turn = js::atan2(dot3(ay, u[0]), dot3(ax, u[0]));
    let cs = js::cos(turn);
    let sn = js::sin(turn);
    let tol = 1e-9 * js::max(js::max(js::max(1.0, s[0]), s[1]), s[2]);
    let scales = [sx, s[1], s[2]];
    let local = [Pt3 { x: cs, y: sn, z: 0.0 }, Pt3 { x: -sn, y: cs, z: 0.0 }, Pt3 { x: 0.0, y: 0.0, z: 1.0 }];
    for i in 0..3 {
        let l = scale3(local[i], scales[i]);
        let world = add3(add3(scale3(ax, l.x), scale3(ay, l.y)), scale3(n, l.z));
        if len3(Pt3 { x: world.x - images[i].x, y: world.y - images[i].y, z: world.z - images[i].z }) > tol {
            return None;
        }
    }
    let t = Pt3 { x: m[9], y: m[10], z: m[11] };
    Some(Insert3D {
        at: Pt3 { x: dot3(ax, t), y: dot3(ay, t), z: dot3(n, t) },
        ext: n,
        sx,
        sy: s[1],
        sz: s[2],
        rot: norm((turn * 180.0) / std::f64::consts::PI),
    })
}

/// scene3d.ts's compose: the placement `b` (12 numbers) placed by `a`.
pub fn compose(a: &[f64], b: &[f64]) -> Vec<f64> {
    let mut m = vec![0.0; 12];
    for r in 0..4 {
        let (x, y, z) = (b[3 * r], b[3 * r + 1], b[3 * r + 2]);
        for k in 0..3 {
            m[3 * r + k] = x * a[k] + y * a[3 + k] + z * a[6 + k] + if r == 3 { a[9 + k] } else { 0.0 };
        }
    }
    m
}

/// scene3d.ts's placed: a piece's triangles under a placement (a mirrored triangle's corners run 0, 2, 1), as Float32Array does
/// store them.
pub fn placed(t: &[f32], m: &[f64]) -> Vec<f32> {
    let mut out = vec![0f32; t.len()];
    let det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    let mut i = 0;
    while i + 8 < t.len() {
        for c in 0..3 {
            let from = i + 3 * c;
            let to = i + 3 * if det < 0.0 && c > 0 { 3 - c } else { c };
            let (x, y, z) = (t[from] as f64, t[from + 1] as f64, t[from + 2] as f64);
            out[to] = (x * m[0] + y * m[3] + z * m[6] + m[9]) as f32;
            out[to + 1] = (x * m[1] + y * m[4] + z * m[7] + m[10]) as f32;
            out[to + 2] = (x * m[2] + y * m[5] + z * m[8] + m[11]) as f32;
        }
        i += 9;
    }
    out
}

/// A matrix of 12 numbers, as the gather sends it.
pub fn matrix_of(v: &Value) -> R<Vec<f64>> {
    let m = number_list(v);
    if m.len() != 12 {
        return Err(to_typescript("a placement matrix that is not 12 numbers"));
    }
    Ok(m)
}

/// dxfSymbols3d.ts's leavesOf: the pieces of `objects` (placed by `m`), a symbol's objects walked down to their pieces.
pub fn leaves_of<'a>(model: &'a Model<'a>, objects: &[&'a ModelObj<'a>], m: &[f64]) -> Vec<Leaf<'a>> {
    let mut out = Vec::new();
    walk(model, objects, m.to_vec(), &mut out);
    out
}

fn walk<'a>(model: &'a Model<'a>, list: &[&'a ModelObj<'a>], at: Vec<f64>, out: &mut Vec<Leaf<'a>>) {
    for obj in list {
        if let Some((symbol, matrix)) = &obj.instance {
            if let Some(objects) = symbol_objects(model, *symbol) {
                let next = compose(&at, matrix);
                let refs: Vec<&ModelObj> = objects.iter().collect();
                walk(model, &refs, next, out);
            }
            continue;
        }
        for p in &obj.pieces {
            if p.triangles.len() < 9 {
                continue;
            }
            let tri = if is_identity(&at) { Cow::Borrowed(p.triangles) } else { Cow::Owned(placed(p.triangles, &at)) };
            out.push(Leaf { class_name: &obj.class_name, color: &p.color, opacity: p.opacity, triangles: tri });
        }
    }
}

/// model.symbols?.[n]: the objects of the symbol at index n, when there is one (a fraction, a negative or a missing one is none).
fn symbol_objects<'a>(model: &'a Model<'a>, n: f64) -> Option<&'a Vec<ModelObj<'a>>> {
    if n.fract() != 0.0 || n < 0.0 {
        return None;
    }
    model.symbols.get(n as usize).map(|s| &s.1)
}

fn is_identity(m: &[f64]) -> bool {
    const I: [f64; 12] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];
    m.iter().zip(I.iter()).all(|(a, b)| a == b) && m.len() == 12
}

/// Whether `ring` is the level rectangle `b` (dxfLayouts.ts's fills): four points, each on one of its corners and no two on the same one.
fn fills(ring: &[Pt], b: &BBox) -> bool {
    let eps = 1e-6 * (b.x1 - b.x0).max(b.y1 - b.y0);
    let corners = [Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }];
    let at: Vec<i64> = ring
        .iter()
        .map(|p| corners.iter().position(|c| (p.x - c.x).abs() <= eps && (p.y - c.y).abs() <= eps).map_or(-1, |k| k as i64))
        .collect();
    ring.len() == 4 && (0..4usize).all(|i| {
        let c = at[i];
        c >= 0 && at.iter().position(|&x| x == c) == Some(i) && (at[(i + 1) % 4] - c) % 2 != 0
    })
}

/// A plan viewport of a sheet (dxfLayouts.ts's paperViewportsOf): the plans among the sheet's viewports, and how many are not.
pub fn paper_viewports_of<'g>(g: &'g Gather<'g>, sheet: &str) -> R<(Vec<PaperViewport<'g>>, i64)> {
    let views = g.viewports.get(sheet).ok_or_else(|| to_typescript("viewports of a sheet the gather did not ask"))?;
    let mut plans = Vec::new();
    for v in views {
        let info = match g.viewport_info.get(&v.id) {
            Some(i) => i,
            None => return Err(to_typescript("a viewport the gather has no info for")),
        };
        // a viewport the drawing no longer has is not a plan (doc.viewport is null); the box is the view's clip, as
        // paperViewportsOf reads it, and an outline counts only when it isn't the level rectangle
        if info.is_none() {
            continue;
        }
        let (x0, y0, x1, y1) = v.clip;
        let box_ = BBox { x0, y0, x1, y1 };
        let centre = Pt { x: (x0 + x1) / 2.0, y: (y0 + y1) / 2.0 };
        let outline = match &v.outline {
            Some(ring) => !fills(ring, &box_),
            None => false,
        };
        let at = design_point(&v.m, centre);
        let turned = v.m.b != 0.0 || v.m.c != 0.0;
        let size = js::hypot(&[v.m.a, v.m.b]);
        plans.push(PaperViewport {
            id: &v.id,
            box_,
            scale: v.scale,
            at,
            layers: &v.layers,
            classes: &v.classes,
            outline,
            ring: if outline { v.outline.clone() } else { None },
            twist: if turned { (js::atan2(v.m.b, v.m.a) * 180.0) / std::f64::consts::PI } else { 0.0 },
            view_centre: if turned { Pt { x: (v.m.a * at.x - v.m.b * at.y) / size, y: (v.m.b * at.x + v.m.a * at.y) / size } } else { at },
        });
    }
    let ids = g.viewport_ids.get(sheet).map(|l| l.len()).unwrap_or(0);
    let plans_len = plans.len();
    Ok((plans, ids as i64 - plans_len as i64))
}

/// dxfLayouts.ts's designPoint: the design point a sheet point comes from under a viewport's transform m.
pub fn design_point(m: &Affine, p: Pt) -> Pt {
    let det = m.a * m.d - m.b * m.c;
    if !det.is_finite() || det == 0.0 {
        return Pt { x: 0.0, y: 0.0 };
    }
    let x = p.x - m.e;
    let y = p.y - m.f;
    Pt { x: (m.d * x - m.c * y) / det, y: (-m.b * x + m.a * y) / det }
}
