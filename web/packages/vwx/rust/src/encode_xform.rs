//! encode.ts's transforms and 3D turns, step for step: transformRecord (a record carried through an affine, returning a new
//! buffer or null), its frame, bodies, plan-bounds and scale helpers, the 3D turns (Rotate 3D: turnFrame3D,
//! turnInstance3D, turnPoints3D, unturnFrame, unturnInstance) and turnBodyPoints, the bare solids, and reshapeRecord.
//!
//! The callbacks the package passes: reshapeRecord's point map (identity, or an affine: `probe`, `cut` and `f` in edit.ts
//! are point maps of this kind) and turnBodyPoints' point move, which is a Turn3D (turnFrame3D's) or an UnturnMove
//! (unturnFrame's). Both are data here: `Move` and the `impl Fn(Pt) -> Pt` of reshape_record.

use crate::affine::{apply_affine, compose_affine};
use crate::dview::{u16 as ru16, u32 as ru32};
use crate::encode::{
    apply_linear, bbox_of, clean, f, framed_box, is_cubic_at, is_similarity, map_corners, points3d, read_bbox,
    read_instance_matrix, sf, write_bbox, write_instance_matrix, write_pt, Points3, NO_BOUNDS, R, BOX3D, FRAME_OFFSET, FRAME_ROWS,
    LOCUS, LOCUS3D, LOCUS3D_AT, MESH, OWN_FRAME, PLUGIN_MATRIX, POLY3D, ROUNDED_ACROSS, ROUNDED_ALONG, ROUNDED_RECT, OVAL, SLAB, SLAB_END,
    SLAB_POINTS, SYMBOL_MATRIX, WALL,
};
use crate::geometry::WALL_LINE;

/// A point stored (y, x) at `off`, carried through the affine `m` and written back.
fn transform_pt(d: &mut [u8], off: usize, m: &Affine) -> R<()> {
    let q = apply_affine(m, Pt { x: f(d, off + 8)?, y: f(d, off)? });
    write_pt(d, off, q)
}

/// The record a decode takes, as geometry.ts's `new Rec(d)` makes it: its owner's two halves are read at 0x26 and 0x2a, so
/// a record too short for them throws as the DataView does. Its type is the kind byte at 0x19, no children.
fn rec_of(d: &[u8]) -> R<Rec<'_>> {
    ru32(d, 0x26)?;
    ru32(d, 0x2a)?;
    Ok(Rec { ty: d[0x19] as f64, data: d, children: Vec::new(), parent: None })
}

/// A shape's points, or nothing when it has none.
fn points_of(d: &[u8]) -> R<Vec<Pt>> {
    Ok(decode_shape(&rec_of(d)?)?.and_then(|s| s.points).unwrap_or_default())
}
use crate::encode_text::{read_text, write_text_frame};
use crate::encode::{body_points_at, f_at, move_body_points, s_at};
use crate::encode_write::{write_geometry, NewShape};
use crate::geometry::{decode_shape, read_text_frame, rect_corners, rect_frame_of, RectFrame, Rec};
use crate::nurbs_surface::{move_surface_points, surface_box, write_plan_box, NURBS_SURFACE};
use crate::text_lines::TextFrame;
use crate::types::{Affine, BBox, Pt};
use crate::xt_move::Map3;
use crate::jsx;
use rodeo_format::js;

/// A 3D turn about `centre`, rows the 3 × 3 matrix (encode.ts's Turn3D).
#[derive(Clone, Copy, Debug)]
pub struct Turn3D {
    pub rows: [[f64; 3]; 3],
    pub centre: [f64; 3],
}

impl Turn3D {
    /// A turn from {rows: three rows of three numbers, centre: three numbers}; a number list crosses packed, so it reads
    /// through `nums`.
    pub fn from_value(v: &rodeo_format::Value) -> Turn3D {
        let rows_v = crate::types::items(crate::types::field(v, "rows"));
        let mut rows = [[0.0; 3]; 3];
        for (i, row) in rows.iter_mut().enumerate() {
            let cells = rows_v[i].nums().unwrap_or_default();
            for (k, c) in row.iter_mut().enumerate() {
                *c = cells[k];
            }
        }
        let c = crate::types::field(v, "centre").nums().unwrap_or_default();
        Turn3D { rows, centre: [c[0], c[1], c[2]] }
    }
}

/// The move unturnFrame returns: a point of the layer's frame back into the frame, then out through the new one.
#[derive(Clone, Copy, Debug)]
pub struct UnturnMove {
    pub rows: [[f64; 3]; 3],
    pub t: [f64; 3],
    pub moved: [f64; 3],
}

/// A point move for turnBodyPoints: a Turn3D (turnFrame3D's) or an UnturnMove (unturnFrame's).
#[derive(Clone, Copy, Debug)]
pub enum Move {
    Turn(Turn3D),
    Unturn(UnturnMove),
}

impl Move {
    pub fn apply(&self, p: [f64; 3]) -> [f64; 3] {
        match self {
            Move::Turn(t) => turn_point3d(t, p),
            Move::Unturn(u) => {
                let mut out = [0.0; 3];
                for (j, o) in out.iter_mut().enumerate() {
                    *o = (p[0] - u.t[0]) * u.rows[j][0] + (p[1] - u.t[1]) * u.rows[j][1] + (p[2] - u.t[2]) * u.rows[j][2] + u.moved[j];
                }
                out
            }
        }
    }
}

const UNTURNED: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

/// turnDirection: a direction (x, y, z) turned by t.
fn turn_direction(t: &Turn3D, v: [f64; 3]) -> [f64; 3] {
    let mut out = [0.0; 3];
    for (i, r) in t.rows.iter().enumerate() {
        out[i] = clean(r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
    }
    out
}

/// turnPoint3D: a point (x, y, z) carried round t's centre.
pub fn turn_point3d(t: &Turn3D, p: [f64; 3]) -> [f64; 3] {
    let c = t.centre;
    let q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    let mut out = [0.0; 3];
    for (i, r) in t.rows.iter().enumerate() {
        out[i] = r[0] * q[0] + r[1] * q[1] + r[2] * q[2] + c[i];
    }
    out
}

/// turnPlacement: the three axis rows and the offset of a placement, turned by t; false, d untouched, when they aren't readable.
fn turn_placement(d: &mut [u8], rows: usize, offset: usize, t: &Turn3D) -> R<bool> {
    let mut axes = [[0.0; 3]; 3];
    for (i, axis) in axes.iter_mut().enumerate() {
        for (k, v) in axis.iter_mut().enumerate() {
            *v = f(d, rows + 24 * i + 8 * k)?;
        }
    }
    let at = [f(d, offset)?, f(d, offset + 8)?, f(d, offset + 16)?];
    let all_finite = axes.iter().all(|a| a.iter().all(|v| v.is_finite())) && at.iter().all(|v| v.is_finite());
    if !all_finite {
        return Ok(false);
    }
    for (i, axis) in axes.iter().enumerate() {
        let turned = turn_direction(t, *axis);
        for (k, v) in turned.iter().enumerate() {
            sf(d, rows + 24 * i + 8 * k, *v)?;
        }
    }
    let placed = turn_point3d(t, at);
    for (k, v) in placed.iter().enumerate() {
        sf(d, offset + 8 * k, *v)?;
    }
    Ok(true)
}

/// turnRows: a 3 × 3 matrix at `at` when it is a turn (unit rows at right angles, not a mirror) and not the identity; else None.
fn turn_rows(d: &[u8], at: usize) -> R<Option<[[f64; 3]; 3]>> {
    let mut rows = [[0.0; 3]; 3];
    for (i, row) in rows.iter_mut().enumerate() {
        for (k, v) in row.iter_mut().enumerate() {
            *v = f(d, at + 24 * i + 8 * k)?;
        }
    }
    if !rows.iter().all(|r| r.iter().all(|v| v.is_finite())) {
        return Ok(None);
    }
    let dot = |u: &[f64; 3], v: &[f64; 3]| u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    for i in 0..3 {
        for j in 0..3 {
            if (dot(&rows[i], &rows[j]) - if i == j { 1.0 } else { 0.0 }).abs() > 1e-6 {
                return Ok(None);
            }
        }
    }
    let [x, y, z] = rows;
    let cross = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
    if dot(&x, &cross) < 0.0 {
        return Ok(None);
    }
    let is_identity = rows.iter().enumerate().all(|(i, r)| r.iter().enumerate().all(|(k, v)| (v - if i == k { 1.0 } else { 0.0 }).abs() <= 1e-12));
    Ok(if is_identity { None } else { Some(rows) })
}

/// unturnFrame: an OWN_FRAME object's frame turned back to the layer's axes; the move a body cached in the layer's frame
/// takes with it. None, d untouched, when the frame isn't a turn, is mirrored or scaled, or isn't readable.
pub fn unturn_frame(d: &mut [u8]) -> R<Option<UnturnMove>> {
    if d.len() < FRAME_OFFSET + 24 {
        return Ok(None);
    }
    let rows = turn_rows(d, FRAME_ROWS)?;
    let t = [f(d, FRAME_OFFSET)?, f(d, FRAME_OFFSET + 8)?, f(d, FRAME_OFFSET + 16)?];
    let mut own = [0.0; 6];
    for (k, v) in own.iter_mut().enumerate() {
        *v = f(d, BOX3D + 8 * k)?;
    }
    let Some(rows) = rows else { return Ok(None) };
    if !t.iter().all(|v| v.is_finite()) || !own.iter().all(|v| v.is_finite() && v.abs() < NO_BOUNDS) {
        return Ok(None);
    }
    let mid = [(own[0] + own[3]) / 2.0, (own[1] + own[4]) / 2.0, (own[2] + own[5]) / 2.0];
    let mut moved = [0.0; 3];
    for k in 0..3 {
        let placed = mid[0] * rows[0][k] + mid[1] * rows[1][k] + mid[2] * rows[2][k] + t[k];
        moved[k] = placed - mid[k];
    }
    for (i, v) in UNTURNED.iter().enumerate() {
        sf(d, FRAME_ROWS + 8 * i, *v)?;
    }
    for (k, v) in moved.iter().enumerate() {
        sf(d, FRAME_OFFSET + 8 * k, *v)?;
    }
    if let Some(b) = framed_box(d)? {
        write_bbox(d, b, 0x68)?;
    }
    Ok(Some(UnturnMove { rows, t, moved }))
}

/// unturnInstance: a symbol instance's turn taken off about its insertion point, its scale kept. False, d untouched, when
/// it isn't turned or is mirrored or stretched.
pub fn unturn_instance(d: &mut [u8]) -> R<bool> {
    if d.len() < SYMBOL_MATRIX + 96 || turn_rows(d, SYMBOL_MATRIX)?.is_none() {
        return Ok(false);
    }
    for (i, v) in UNTURNED.iter().enumerate() {
        sf(d, SYMBOL_MATRIX + 8 * i, *v)?;
    }
    Ok(true)
}

/// turnFrame3D: an OWN_FRAME object's frame turned by t, its plan bounds following. The move a body cached in the layer's
/// frame takes (a Turn3D), or None, d untouched, when its placement isn't readable.
pub fn turn_frame3d(d: &mut [u8], t: &Turn3D) -> R<Option<Move>> {
    if d.len() < FRAME_OFFSET + 24 || !turn_placement(d, FRAME_ROWS, FRAME_OFFSET, t)? {
        return Ok(None);
    }
    if let Some(b) = framed_box(d)? {
        write_bbox(d, b, 0x68)?;
    }
    Ok(Some(Move::Turn(*t)))
}

/// turnInstance3D: a symbol instance's placement (in plan and in 3D) turned by t, its scale kept.
pub fn turn_instance3d(d: &mut [u8], t: &Turn3D) -> R<bool> {
    Ok(d.len() >= SYMBOL_MATRIX + 96 && turn_placement(d, SYMBOL_MATRIX, SYMBOL_MATRIX + 72, t)?)
}

/// turnPoints3D: a 3D polygon's or mesh's points turned by t, its 3D box and plan bounds following; false, d untouched,
/// when they aren't readable.
pub fn turn_points3d(d: &mut [u8], ty: u32, t: &Turn3D) -> R<bool> {
    let Some(pts) = points3d(d, ty)? else { return Ok(false) };
    if pts.n == 0 {
        return Ok(false);
    }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for i in 0..pts.n {
        let at = pts.at + pts.size * i;
        let p = [f(d, at)?, f(d, at + 8)?, f(d, at + 16)?];
        let placed = turn_point3d(t, p);
        for (k, v) in placed.iter().enumerate() {
            sf(d, at + 8 * k, *v)?;
            lo[k] = jsx::min(lo[k], *v);
            hi[k] = jsx::max(hi[k], *v);
        }
    }
    if d.len() >= BOX3D + 48 && f(d, BOX3D + 16)?.abs() < NO_BOUNDS {
        for (k, v) in [hi[0], hi[1], hi[2], lo[0], lo[1], lo[2]].iter().enumerate() {
            sf(d, BOX3D + 8 * k, *v)?;
        }
    }
    if let Some(b) = plan_bounds(d, ty)? {
        write_bbox(d, b, 0x68)?;
    }
    Ok(true)
}

/// bareFrame: an OWN_FRAME object's frame is the layer's own (no turn, at the origin).
pub fn bare_frame(d: &[u8]) -> R<bool> {
    if d.len() < FRAME_OFFSET + 24 {
        return Ok(false);
    }
    let mut rows = true;
    for (i, v) in UNTURNED.iter().enumerate() {
        if f(d, FRAME_ROWS + 8 * i)? != *v {
            rows = false;
            break;
        }
    }
    if !rows {
        return Ok(false);
    }
    for i in 0..3 {
        if f(d, FRAME_OFFSET + 8 * i)? != 0.0 {
            return Ok(false);
        }
    }
    Ok(true)
}

/// transformBareSolid: a solid addition with a bare frame and nothing in it carried through m in plan. None for any other.
pub fn transform_bare_solid(src: &[u8], m: &Affine) -> R<Option<Vec<u8>>> {
    if !bare_frame(src)? || src.len() < BOX3D + 48 {
        return Ok(None);
    }
    let mut d = src.to_vec();
    if f(&d, BOX3D)?.abs() < NO_BOUNDS {
        let c = map_corners(
            BBox { x0: f(&d, BOX3D + 24)?, y0: f(&d, BOX3D + 32)?, x1: f(&d, BOX3D)?, y1: f(&d, BOX3D + 8)? },
            m,
        );
        sf(&mut d, BOX3D, c.x1)?;
        sf(&mut d, BOX3D + 8, c.y1)?;
        sf(&mut d, BOX3D + 24, c.x0)?;
        sf(&mut d, BOX3D + 32, c.y0)?;
    }
    if let Some(b) = read_bbox(&d, 0x68)? {
        write_bbox(&mut d, map_corners(b, m), 0x68)?;
    }
    Ok(Some(d))
}

/// reshapeRecord: a record of the kinds a wall's copy is drawn with (lines, loci, polygons, polylines and bodies) with each
/// point moved by `f` in plan. None for other kinds.
pub fn reshape_record(src: &[u8], ty: u32, map: &impl Fn(Pt) -> Pt) -> R<Option<Vec<u8>>> {
    let mut d = src.to_vec();
    // move(off): the point stored (y, x) at off, through f
    fn move_at(d: &mut [u8], off: usize, map: &impl Fn(Pt) -> Pt) -> R<()> {
        let q = map(Pt { x: f(d, off + 8)?, y: f(d, off)? });
        write_pt(d, off, q)
    }
    match ty {
        2 => {
            move_at(&mut d, 0x68, map)?;
            move_at(&mut d, 0x78, map)?;
            Ok(Some(d))
        }
        LOCUS => {
            move_at(&mut d, 0x68, map)?;
            Ok(Some(d))
        }
        LOCUS3D => {
            let q = map(Pt { x: f(&d, LOCUS3D_AT)?, y: f(&d, LOCUS3D_AT + 8)? });
            sf(&mut d, LOCUS3D_AT, q.x)?;
            sf(&mut d, LOCUS3D_AT + 8, q.y)?;
            Ok(Some(d))
        }
        5 | 21 => {
            let stride = if ty == 5 { 16 } else { 36 };
            let n = ru16(&d, 0x8e)? as usize;
            for i in 0..n {
                move_at(&mut d, 0x90 + stride * i, map)?;
                if ty == 21 && is_cubic_at(&d, 0x90 + 36 * i)? {
                    move_at(&mut d, 0x90 + 36 * i + 20, map)?;
                }
            }
            let pts = points_of(&d)?;
            if !pts.is_empty() {
                write_bbox(&mut d, bbox_of(&pts), 0x68)?;
            }
            Ok(Some(d))
        }
        BODY_TYPE => {
            if let Some((start, end)) = body_points_at(&d)? {
                let mut o = start;
                while o + 24 <= end {
                    let q = map(Pt { x: f_at(&d, o)?, y: f_at(&d, o + 8)? });
                    s_at(&mut d, o, q.x)?;
                    s_at(&mut d, o + 8, q.y)?;
                    o += 24;
                }
            }
            Ok(Some(d))
        }
        _ => Ok(None),
    }
}

const BODY_TYPE: u32 = crate::encode::BODY;

/// bodyPlanBox: the plan box of a body's cached points, or None when it has none.
pub fn body_plan_box(d: &[u8]) -> R<Option<BBox>> {
    let mut pts: Vec<Pt> = Vec::new();
    if let Some((start, end)) = body_points_at(d)? {
        let mut o = start;
        while o + 24 <= end {
            pts.push(Pt { x: f_at(d, o)?, y: f_at(d, o + 8)? });
            o += 24;
        }
    }
    Ok(if pts.is_empty() { None } else { Some(bbox_of(&pts)) })
}

/// fitPlanBoxes: fits a group's or bare solid addition's plan box, and its 3D box in plan, to `b`.
pub fn fit_plan_boxes(d: &mut [u8], b: BBox) -> R<()> {
    write_bbox(d, b, 0x68)?;
    if d.len() < BOX3D + 48 || !(f(d, BOX3D)?.abs() < NO_BOUNDS) {
        return Ok(());
    }
    sf(d, BOX3D, b.x1)?;
    sf(d, BOX3D + 8, b.y1)?;
    sf(d, BOX3D + 24, b.x0)?;
    sf(d, BOX3D + 32, b.y0)
}

/// keepsFrame: m only turns, mirrors and moves, which an OWN_FRAME object's frame can take as it is.
pub fn keeps_frame(m: &Affine) -> bool {
    is_similarity(m) && (((m.a * m.d - m.b * m.c).abs()) - 1.0).abs() <= 1e-9
}

/// extrudeScale: what a scale in plan does to an extrude in its own frame: the linear map its profile takes in its own
/// plane, and the factor its heights take along its axis. None when the scale would shear it or its frame isn't a turn.
pub fn extrude_scale(d: &[u8], m: &Affine) -> R<Option<(Affine, f64)>> {
    if d.len() < FRAME_OFFSET + 24 {
        return Ok(None);
    }
    for k in 0..6 {
        if !(f(d, BOX3D + 8 * k)?.abs() < NO_BOUNDS) {
            return Ok(None);
        }
    }
    let mut fr = [[0.0; 3]; 3];
    for (i, row) in fr.iter_mut().enumerate() {
        for (k, v) in row.iter_mut().enumerate() {
            *v = f(d, FRAME_ROWS + 24 * i + 8 * k)?;
        }
    }
    for i in 0..3 {
        for j in 0..3 {
            let dot = fr[i][0] * fr[j][0] + fr[i][1] * fr[j][1] + fr[i][2] * fr[j][2];
            if (dot - if i == j { 1.0 } else { 0.0 }).abs() > 1e-9 {
                return Ok(None);
            }
        }
    }
    // the plan transform's linear part in 3D, z kept, seen in the frame: rows are the axes' images, so the frame's inverse is its transpose
    let plan = [[m.a, m.c, 0.0], [m.b, m.d, 0.0], [0.0, 0.0, 1.0]];
    let g = |a: usize, b: usize| -> f64 {
        let mut v = 0.0;
        for j in 0..3 {
            for k in 0..3 {
                v += fr[a][j] * plan[j][k] * fr[b][k];
            }
        }
        v
    };
    let tol = 1e-9 * js::max_of(&[1.0, m.a.abs(), m.b.abs(), m.c.abs(), m.d.abs()]);
    if [g(0, 2), g(1, 2), g(2, 0), g(2, 1)].iter().any(|v| v.abs() > tol) {
        return Ok(None);
    }
    let profile = Affine { a: clean(g(0, 0)), b: clean(g(1, 0)), c: clean(g(0, 1)), d: clean(g(1, 1)), e: 0.0, f: 0.0 };
    Ok(Some((profile, clean(g(2, 2)))))
}

/// placeScaledExtrude: an extrude scaled through m, once its profile has taken the scale and has the bounds `profile`.
pub fn place_scaled_extrude(d: &mut [u8], m: &Affine, profile: BBox, height: f64) -> R<()> {
    let t = apply_affine(m, Pt { x: f(d, FRAME_OFFSET)?, y: f(d, FRAME_OFFSET + 8)? });
    sf(d, FRAME_OFFSET, t.x)?;
    sf(d, FRAME_OFFSET + 8, t.y)?;
    let z = [f(d, BOX3D + 16)? * height, f(d, BOX3D + 40)? * height];
    let vals = [profile.x1, profile.y1, jsx::max(z[0], z[1]), profile.x0, profile.y0, jsx::min(z[0], z[1])];
    for (k, v) in vals.iter().enumerate() {
        sf(d, BOX3D + 8 * k, *v)?;
    }
    if let Some(b) = framed_box(d)? {
        write_bbox(d, b, 0x68)?;
    }
    Ok(())
}

/// placeScaledSweep: a sweep scaled through m, once its profile has taken the scale: `across` its axis and `along` it.
pub fn place_scaled_sweep(d: &mut [u8], m: &Affine, across: f64, along: f64) -> R<()> {
    let t = apply_affine(m, Pt { x: f(d, FRAME_OFFSET)?, y: f(d, FRAME_OFFSET + 8)? });
    sf(d, FRAME_OFFSET, t.x)?;
    sf(d, FRAME_OFFSET + 8, t.y)?;
    let mut bx = [0.0; 6];
    for (k, v) in bx.iter_mut().enumerate() {
        *v = f(d, BOX3D + 8 * k)?;
    }
    let mut axes = [[0.0; 2]; 3];
    for k in 0..3 {
        let factor = |v: f64| v * if k == 1 { along } else { across };
        axes[k] = [factor(bx[k]), factor(bx[k + 3])];
    }
    let [x, y, z] = axes;
    let vals = [jsx::max(x[0], x[1]), jsx::max(y[0], y[1]), jsx::max(z[0], z[1]), jsx::min(x[0], x[1]), jsx::min(y[0], y[1]), jsx::min(z[0], z[1])];
    for (k, v) in vals.iter().enumerate() {
        sf(d, BOX3D + 8 * k, *v)?;
    }
    if let Some(b) = framed_box(d)? {
        write_bbox(d, b, 0x68)?;
    }
    Ok(())
}

/// planBounds: where a 3D object lies in plan, from its geometry (an OWN_FRAME object's 3D box through its frame, a 3D
/// polygon's or mesh's points); the stored plan bounds otherwise.
pub fn plan_bounds(d: &[u8], ty: u32) -> R<Option<BBox>> {
    if OWN_FRAME.contains(&ty) {
        return match framed_box(d)? {
            Some(b) => Ok(Some(b)),
            None => read_bbox(d, 0x68),
        };
    }
    if ty != POLY3D && ty != MESH && ty != LOCUS3D {
        return read_bbox(d, 0x68);
    }
    let Some(Points3 { at, n, size }) = points3d(d, ty)? else { return read_bbox(d, 0x68) };
    if n == 0 {
        return read_bbox(d, 0x68);
    }
    let mut q = Vec::with_capacity(n);
    for i in 0..n {
        q.push(Pt { x: f(d, at + size * i)?, y: f(d, at + size * i + 8)? });
    }
    if q.iter().all(|p| p.x.is_finite() && p.y.is_finite()) {
        Ok(Some(bbox_of(&q)))
    } else {
        read_bbox(d, 0x68)
    }
}

/// writeRectFrame: a rectangle's frame written back as its box, origin, unit x axis and sides.
pub fn write_rect_frame(d: &mut [u8], r: &RectFrame) -> R<()> {
    write_bbox(d, bbox_of(&rect_corners(r)), 0x68)?;
    write_pt(d, 0x8c, r.o)?;
    sf(d, 0x9c, clean(r.u.y))?;
    sf(d, 0xa4, clean(r.u.x))?;
    sf(d, 0xac, r.w)?;
    sf(d, 0xb4, r.h)
}

/// writeGeometry for an arc (transformRecord's rectangle-free arcs and ellipses).
fn arc_record(d: &[u8], center: Pt, radius: f64, radius_y: Option<f64>, start: f64, sweep: f64) -> R<Option<Vec<u8>>> {
    let shape = NewShape::Arc { center, radius, radius_y, start_angle: start, sweep_angle: sweep };
    Ok(Some(write_geometry(d, &shape)?))
}

/// planMap: a plan transform with a raise, as a map of 3D points.
pub fn plan_map(m: &Affine, dz: f64) -> Map3 {
    [m.a, m.c, 0.0, m.b, m.d, 0.0, 0.0, 0.0, 1.0, m.e, m.f, dz]
}

/// turnMap: a 3D turn as a map of 3D points.
pub fn turn_map(t: &Turn3D) -> Map3 {
    let c = t.centre;
    let mut out = [0.0; 12];
    for (i, r) in t.rows.iter().enumerate() {
        out[3 * i..3 * i + 3].copy_from_slice(r);
        out[9 + i] = c[i] - (r[0] * c[0] + r[1] * c[1] + r[2] * c[2]);
    }
    out
}

/// transformRecord: a record carried through the affine `m`, a new buffer, or None when the shape can't keep its type under
/// `m` (a rectangle that would be skewed, an arc that would become elliptical). Throws (Err) as the TypeScript does.
pub fn transform_record(src: &[u8], ty: u32, m: &Affine) -> R<Option<Vec<u8>>> {
    let mut d = src.to_vec();
    let det = m.a * m.d - m.b * m.c;
    if !det.is_finite() || det.abs() < 1e-12 {
        return Err("transform would flatten the objects".into());
    }
    match ty {
        2 => {
            transform_pt(&mut d, 0x68, m)?;
            transform_pt(&mut d, 0x78, m)?;
            Ok(Some(d))
        }
        LOCUS => {
            transform_pt(&mut d, 0x68, m)?;
            Ok(Some(d))
        }
        LOCUS3D => {
            let q = apply_affine(m, Pt { x: f(&d, LOCUS3D_AT)?, y: f(&d, LOCUS3D_AT + 8)? });
            sf(&mut d, LOCUS3D_AT, q.x)?;
            sf(&mut d, LOCUS3D_AT + 8, q.y)?;
            Ok(Some(d))
        }
        3 | OVAL | ROUNDED_RECT => {
            let Some(r) = rect_frame_of(&d)? else { return Ok(None) };
            if ty == ROUNDED_RECT && d.len() < ROUNDED_ALONG + 8 {
                return Ok(None);
            }
            let v = Pt { x: -r.u.y, y: r.u.x };
            let big_u = apply_linear(m, Pt { x: r.u.x * r.w, y: r.u.y * r.w });
            let big_v = apply_linear(m, Pt { x: v.x * r.h, y: v.y * r.h });
            let w = js::hypot2(big_u.x, big_u.y);
            let h = js::hypot2(big_v.x, big_v.y);
            if (big_u.x * big_v.x + big_u.y * big_v.y).abs() > 1e-9 * w * h {
                return Ok(None);
            }
            let u = Pt { x: big_u.x / w, y: big_u.y / w };
            let o0 = apply_affine(m, r.o);
            // a mirrored frame turns the other way: start from the other side
            let flipped = -u.y * big_v.x + u.x * big_v.y < 0.0;
            let o = if flipped { Pt { x: o0.x + big_v.x, y: o0.y + big_v.y } } else { o0 };
            write_rect_frame(&mut d, &RectFrame { o, u, w, h })?;
            // its corners stretch with the sides they lie along
            if ty == ROUNDED_RECT {
                let along = f(&d, ROUNDED_ALONG)? * (w / r.w);
                sf(&mut d, ROUNDED_ALONG, along)?;
                let across = f(&d, ROUNDED_ACROSS)? * (h / r.h);
                sf(&mut d, ROUNDED_ACROSS, across)?;
            }
            Ok(Some(d))
        }
        5 | 21 => {
            let stride = if ty == 5 { 16 } else { 36 };
            let n = ru16(&d, 0x8e)? as usize;
            for i in 0..n {
                transform_pt(&mut d, 0x90 + stride * i, m)?;
            }
            if ty == 21 {
                // arc vertices keep a radius, scaled by the mean factor; cubic vertices a control point, carried with the vertices
                let s = det.abs().sqrt();
                for i in 0..n {
                    let off = 0x90 + 36 * i;
                    if is_cubic_at(&d, off)? {
                        transform_pt(&mut d, off + 20, m)?;
                    } else {
                        let v = f(&d, off + 20)? * s;
                        sf(&mut d, off + 20, v)?;
                    }
                }
            }
            let pts = points_of(&d)?;
            if !pts.is_empty() {
                write_bbox(&mut d, bbox_of(&pts), 0x68)?;
            }
            Ok(Some(d))
        }
        6 => {
            let Some(s) = decode_shape(&rec_of(&d)?)? else { return Ok(None) };
            let (Some(center), Some(rx), Some(ry)) = (s.center, s.rx, s.ry) else { return Ok(None) };
            let start = s.start_angle.unwrap_or(0.0);
            let sweep = s.sweep_angle.unwrap_or(360.0);
            let rad = (start * std::f64::consts::PI) / 180.0;
            if (rx - ry).abs() <= 1e-9 * jsx::max(rx, ry) {
                if !is_similarity(m) {
                    return Ok(None);
                }
                let dir = apply_linear(m, Pt { x: js::cos(rad), y: js::sin(rad) });
                let sweep_out = if det < 0.0 { -sweep } else { sweep };
                let start_out = (js::atan2(dir.y, dir.x) * 180.0) / std::f64::consts::PI;
                return arc_record(&d, apply_affine(m, center), rx * det.abs().sqrt(), None, start_out, sweep_out);
            }
            // an ellipse stays one while its axes stay on x and y: scaling, mirroring, quarter turns
            let tol = 1e-12 * (m.a.abs() + m.b.abs() + m.c.abs() + m.d.abs());
            let keeps_axes = m.b.abs() <= tol && m.c.abs() <= tol;
            let swaps_axes = m.a.abs() <= tol && m.d.abs() <= tol;
            if !keeps_axes && !swaps_axes {
                return Ok(None);
            }
            let rx2 = if keeps_axes { m.a.abs() * rx } else { m.c.abs() * ry };
            let ry2 = if keeps_axes { m.d.abs() * ry } else { m.b.abs() * rx };
            // the start point's image, read back as a parametric angle on the new ellipse
            let v = apply_linear(m, Pt { x: rx * js::cos(rad), y: ry * js::sin(rad) });
            let start_out = (js::atan2(v.y / ry2, v.x / rx2) * 180.0) / std::f64::consts::PI;
            let sweep_out = if det < 0.0 { -sweep } else { sweep };
            arc_record(&d, apply_affine(m, center), rx2, Some(ry2), start_out, sweep_out)
        }
        10 => {
            // text turns with the transform but keeps its size; mirrored text stays readable. Its origin goes through m, so the
            // anchor follows the glyphs to the mirror image of their box: a mirror that reverses the reading direction swaps
            // left and right; one that keeps it swaps top and bottom. Centre stays.
            let text = read_text(&d)?;
            let fr = read_text_frame(&d, &text)?;
            let mut u = apply_linear(m, fr.u);
            let len = js::hypot2(u.x, u.y);
            u = Pt { x: u.x / len, y: u.y / len };
            let mut reversed = false;
            if det < 0.0 && u.x < -1e-9 {
                u = Pt { x: -u.x, y: -u.y };
                reversed = true;
            }
            let (mut h_align, mut v_align) = (fr.h_align, fr.v_align);
            if det < 0.0 {
                if reversed {
                    if fr.h_align == 1.0 {
                        h_align = 3.0;
                    } else if fr.h_align == 3.0 {
                        h_align = 1.0;
                    }
                } else {
                    v_align = match fr.v_align as i64 {
                        1 => 5.0,
                        2 => 4.0,
                        4 => 2.0,
                        5 => 1.0,
                        _ => fr.v_align,
                    };
                }
            }
            let next = TextFrame { o: apply_affine(m, fr.o), u: Pt { x: clean(u.x), y: clean(u.y) }, h_align, v_align, ..fr };
            write_text_frame(&mut d, &next)?;
            Ok(Some(d))
        }
        11 => {
            // a group's boxes are fitted to what it holds afterwards, but for one holding only bodies, its boxes' corners go through m
            if let Some(b) = read_bbox(&d, 0x68)? {
                write_bbox(&mut d, map_corners(b, m), 0x68)?;
            }
            if d.len() >= BOX3D + 48 && f(&d, BOX3D)?.abs() < NO_BOUNDS {
                let c = map_corners(
                    BBox { x0: f(&d, BOX3D + 24)?, y0: f(&d, BOX3D + 32)?, x1: f(&d, BOX3D)?, y1: f(&d, BOX3D + 8)? },
                    m,
                );
                sf(&mut d, BOX3D, c.x1)?;
                sf(&mut d, BOX3D + 8, c.y1)?;
                sf(&mut d, BOX3D + 24, c.x0)?;
                sf(&mut d, BOX3D + 32, c.y0)?;
            }
            Ok(Some(d))
        }
        WALL => {
            // its control line's ends; mirrored, they swap, so its components stay on the side its drawing and 3D show them
            if d.len() < WALL_LINE + 32 {
                return Ok(None);
            }
            let e0 = apply_affine(m, Pt { x: f(&d, WALL_LINE + 8)?, y: f(&d, WALL_LINE)? });
            let e1 = apply_affine(m, Pt { x: f(&d, WALL_LINE + 24)?, y: f(&d, WALL_LINE + 16)? });
            let ends = if det < 0.0 { [e1, e0] } else { [e0, e1] };
            for (i, q) in ends.iter().enumerate() {
                write_pt(&mut d, WALL_LINE + 16 * i, *q)?;
            }
            if let Some(b) = read_bbox(&d, 0x68)? {
                write_bbox(&mut d, map_corners(b, m), 0x68)?;
            }
            Ok(Some(d))
        }
        BODY_TYPE => {
            move_body_points(&mut d, *m, 0.0)?;
            Ok(Some(d))
        }
        SLAB => {
            if d.len() < SLAB_END {
                return Ok(None);
            }
            for off in SLAB_POINTS {
                transform_pt(&mut d, off, m)?;
            }
            if let Some(b) = read_bbox(&d, 0x68)? {
                write_bbox(&mut d, map_corners(b, m), 0x68)?;
            }
            Ok(Some(d))
        }
        PLUGIN_TYPE => {
            // its matrix: each axis's and the origin's plan part through m; what it draws is in its own frame
            if d.len() < PLUGIN_MATRIX + 96 {
                return Ok(None);
            }
            for row in 0..4 {
                let at = PLUGIN_MATRIX + 24 * row;
                let v = Pt { x: f(&d, at)?, y: f(&d, at + 8)? };
                let q = if row == 3 { apply_affine(m, v) } else { apply_linear(m, v) };
                sf(&mut d, at, clean(q.x))?;
                sf(&mut d, at + 8, clean(q.y))?;
            }
            if let Some(b) = read_bbox(&d, 0x68)? {
                write_bbox(&mut d, map_corners(b, m), 0x68)?;
            }
            Ok(Some(d))
        }
        14 => image_record(d, m, det),
        15 => {
            let composed = compose_affine(m, &read_instance_matrix(&d)?);
            write_instance_matrix(&mut d, &composed)?;
            // a tilted placement's third axis leans in plan too, so it takes the plan transform with the other two
            // (write_instance_matrix writes the x and y axes and the origin only); its height is left as it was
            let zx = f(&d, SYMBOL_MATRIX + 48)?;
            let zy = f(&d, SYMBOL_MATRIX + 56)?;
            if zx != 0.0 || zy != 0.0 {
                let z = apply_linear(m, Pt { x: zx, y: zy });
                sf(&mut d, SYMBOL_MATRIX + 48, clean(z.x))?;
                sf(&mut d, SYMBOL_MATRIX + 56, clean(z.y))?;
            }
            if let Some(b) = read_bbox(&d, 0x68)? {
                let corners = [
                    Pt { x: b.x0, y: b.y0 },
                    Pt { x: b.x1, y: b.y0 },
                    Pt { x: b.x1, y: b.y1 },
                    Pt { x: b.x0, y: b.y1 },
                ];
                let moved: Vec<Pt> = corners.iter().map(|p| apply_affine(m, *p)).collect();
                write_bbox(&mut d, bbox_of(&moved), 0x68)?;
            }
            Ok(Some(d))
        }
        24 | 34 | 38 | 84 => Ok(Some(transform_framed(d, m)?)),
        NURBS_SURFACE => {
            // its control points; a trimmed one's plan box is its body's, which its caller fits (carrySurface)
            if !move_surface_points(&mut d, &plan_map(m, 0.0))? {
                return Ok(None);
            }
            if let Some(b) = surface_box(&d)? {
                write_plan_box(&mut d, &b)?;
            }
            Ok(Some(d))
        }
        POLY3D | MESH => {
            let Some(pts) = points3d(&d, ty)? else { return Ok(None) };
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for i in 0..pts.n {
                let at = pts.at + pts.size * i;
                let q = apply_affine(m, Pt { x: f(&d, at)?, y: f(&d, at + 8)? });
                sf(&mut d, at, q.x)?;
                sf(&mut d, at + 8, q.y)?;
                let z = f(&d, at + 16)?;
                for (k, v) in [q.x, q.y, z].iter().enumerate() {
                    lo[k] = jsx::min(lo[k], *v);
                    hi[k] = jsx::max(hi[k], *v);
                }
            }
            if pts.n > 0 {
                write_bbox(&mut d, BBox { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] }, 0x68)?;
                if f(&d, BOX3D)?.abs() < NO_BOUNDS {
                    for (k, v) in [hi[0], hi[1], hi[2], lo[0], lo[1], lo[2]].iter().enumerate() {
                        sf(&mut d, BOX3D + 8 * k, *v)?;
                    }
                }
            }
            Ok(Some(d))
        }
        _ => Err(format!("transforming type-{ty} objects isn't supported yet")),
    }
}

const PLUGIN_TYPE: u32 = crate::encode::PLUGIN;

/// transformRecord's image (type 14): images stay upright. A transform that keeps the axes maps their frame; anything else
/// moves their centre and scales them evenly about it.
fn image_record(mut d: Vec<u8>, m: &Affine, det: f64) -> R<Option<Vec<u8>>> {
    let Some(b) = read_bbox(&d, 0x68)? else { return Ok(Some(d)) };
    if d.len() < 0xfc {
        return Ok(Some(d));
    }
    let axis_aligned = m.b.abs() < 1e-12 && m.c.abs() < 1e-12;
    let cx = (b.x0 + b.x1) / 2.0;
    let cy = (b.y0 + b.y1) / 2.0;
    let c = apply_affine(m, Pt { x: cx, y: cy });
    let k = det.abs().sqrt();
    let map = |p: Pt| -> Pt {
        if axis_aligned {
            apply_affine(m, p)
        } else {
            Pt { x: c.x + (p.x - (b.x0 + b.x1) / 2.0) * k, y: c.y + (p.y - (b.y0 + b.y1) / 2.0) * k }
        }
    };
    let map_box = |x0: f64, y0: f64, x1: f64, y1: f64| -> BBox { bbox_of(&[map(Pt { x: x0, y: y0 }), map(Pt { x: x1, y: y1 })]) };
    let first = map_box(b.x0, b.y0, b.x1, b.y1);
    write_bbox(&mut d, first, 0x68)?;
    // the stored top-left corner and size, which a few images keep apart from their bounds
    let ox = f(&d, 0xd4)?;
    let oy = f(&d, 0xdc)?;
    let fb = {
        let y_low = oy - f(&d, 0xf4)?;
        let x_high = ox + f(&d, 0xec)?;
        map_box(ox, y_low, x_high, oy)
    };
    sf(&mut d, 0xd4, fb.x0)?;
    sf(&mut d, 0xdc, fb.y1)?;
    sf(&mut d, 0xec, fb.x1 - fb.x0)?;
    sf(&mut d, 0xf4, fb.y1 - fb.y0)?;
    Ok(Some(d))
}

/// transformFramed: an OWN_FRAME object carried through m: its frame turned and moved, its 2D bounds those of its 3D box.
fn transform_framed(mut d: Vec<u8>, m: &Affine) -> R<Vec<u8>> {
    if !keeps_frame(m) {
        return Err("scaling solids isn't supported yet".into());
    }
    if d.len() < FRAME_OFFSET + 24 {
        return Err("this 3D object's placement isn't known".into());
    }
    for i in 0..3 {
        let at = FRAME_ROWS + 24 * i;
        let q = apply_linear(m, Pt { x: f(&d, at)?, y: f(&d, at + 8)? });
        sf(&mut d, at, clean(q.x))?;
        sf(&mut d, at + 8, clean(q.y))?;
    }
    let t = apply_affine(m, Pt { x: f(&d, FRAME_OFFSET)?, y: f(&d, FRAME_OFFSET + 8)? });
    sf(&mut d, FRAME_OFFSET, t.x)?;
    sf(&mut d, FRAME_OFFSET + 8, t.y)?;
    match framed_box(&d)? {
        Some(placed) => write_bbox(&mut d, placed, 0x68)?,
        None => {
            if let Some(b) = read_bbox(&d, 0x68)? {
                let corners = [Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }];
                let moved: Vec<Pt> = corners.iter().map(|p| apply_affine(m, *p)).collect();
                write_bbox(&mut d, bbox_of(&moved), 0x68)?;
            }
        }
    }
    Ok(d)
}

/// turnBodyPoints: a body's cached points (x, y, z) each carried through `mv`.
pub fn turn_body_points(d: &mut [u8], mv: &Move) -> R<()> {
    let Some((start, end)) = body_points_at(d)? else { return Ok(()) };
    let mut o = start;
    while o + 24 <= end {
        let p = [f_at(d, o)?, f_at(d, o + 8)?, f_at(d, o + 16)?];
        let moved = mv.apply(p);
        for (k, v) in moved.iter().enumerate() {
            s_at(d, o + 8 * k as u64, *v)?;
        }
        o += 24;
    }
    Ok(())
}
