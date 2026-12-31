//! encode.ts's geometry writers, step for step (packages/RUST.md): the records that move, lift, turn, scale and re-encode
//! their coordinates, and the text and image writers. Conventions as geometry.ts's: points (y, x) in the record, boxes
//! (top, left, bottom, right) stored with y up, QuickDraw degrees. A function that writes into the record takes its bytes
//! and writes them in place (`&mut [u8]`); a record that copies returns the copy.
//!
//! Every read and write goes through dview, which fails with the DataView's RangeError past the end, as bytes.ts does.
//! The callbacks (reheightRecord's, reshapeRecord's, turnBodyPoints') are generic closures; the probe passes the ones
//! the package's callers pass, as data (see `call`).

use crate::affine::apply_affine;
use crate::dview::{self, u16 as ru16, u32 as ru32};
use crate::geometry::{viewport_scale, LIGHT_AT, WALL_LINE};
use crate::types::{Affine, BBox, Pt};
use crate::worksheet::{IMAGE_FRAME, WORKSHEET_IMAGE};
use crate::jsx;
use crate::nurbs_surface::{move_surface_points, NURBS_SURFACE};

pub type R<T> = Result<T, String>;

/// encode.ts's NO_BOUNDS: a stored bound this large or more means "none".
pub const NO_BOUNDS: f64 = 1e300;

pub const PLUGIN: u32 = 86;
pub const LOCUS: u32 = 17;
pub const LOCUS3D: u32 = 9;
pub const LOCUS3D_AT: usize = 0x66;
pub const LOCUS3D_LENGTH: usize = LOCUS3D_AT + 24;
pub const LOCUS_LENGTH: usize = 0x78;

/// The 3D objects placed by a frame of their own.
pub const OWN_FRAME: [u32; 4] = [24, 34, 38, 84];
pub const FRAME_ROWS: usize = 0xcc;
pub const FRAME_OFFSET: usize = 0x114;
/// A 3D box (x1, y1, z1, x0, y0, z0).
pub const BOX3D: usize = 0x9c;
pub const POLY3D: u32 = 25;
const POLY3D_COUNT: usize = 0xd0;
const POLY3D_VERTS: usize = 0xd2;
pub const MESH: u32 = 40;
const MESH_COUNT: usize = 0xd0;
const MESH_VERTS: usize = 0xd4;
const MESH_VERT_SIZE: usize = 28;

pub const ROUNDED_RECT: u32 = 13;
pub const ROUNDED_ACROSS: usize = 0xbc;
pub const ROUNDED_ALONG: usize = 0xc4;
pub const OVAL: u32 = 4;
const DIMENSION: u32 = 63;
pub const BODY: u32 = 114;
pub const SLAB: u32 = 71;
pub const SLAB_POINTS: [usize; 3] = [0x9c, 0xac, 0xbc];
pub const SLAB_THICKNESS: usize = 0xcc;
const SLAB_HEIGHTS: [usize; 2] = [0xd4, 0xf8];
pub const SLAB_END: usize = 0x100;

pub const WALL: u32 = 68;
/// encode.ts's WALL_HEIGHTS: all six (geometry.rs's read_wall reads two of them).
pub const WALL_HEIGHTS: [usize; 6] = [0xc7, 0xcf, 0xd7, 0xdf, 0xe7, 0xef];
pub const VIEWPORT: u32 = 122;
pub const VIEWPORT_BOX: usize = 0x68;
pub const VIEWPORT_SHIFT: usize = 0xd4;
pub const LIGHT: u32 = 81;

/// Symbol instance placement (type 15): a 4 x 3 matrix of f64 rows at +0x96.
pub const SYMBOL_MATRIX: usize = 0x96;
const SCALE_KIND: usize = 0xfe;
const SYMBOL_SCALE: usize = 0x100;
/// Plug-in object placement (type 86): the same matrix at +0xf0.
pub const PLUGIN_MATRIX: usize = 0xf0;
pub const FILL_MAPPING: u32 = 121;
const FILL_MAPPING_POINTS: [usize; 3] = [0x50, 0x60, 0x70];
const FILL_MAPPING_SHAPE: usize = 0x86;

const BODY_SECTIONS: usize = 0x5a;
const BODY_BASE: usize = 0x60;
const BODY_SLOTS: usize = 16;
const BODY_POINTS: u16 = 0;

pub const IDENTITY: Affine = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };

// ---- bytes ------------------------------------------------------------------------------------------------------------

/// A DataView read of an f64 at `off` (a usize: every offset the crate computes is one).
pub fn f(d: &[u8], off: usize) -> R<f64> {
    dview::f64(d, off)
}

/// A DataView write of an f64 at `off`.
pub fn sf(d: &mut [u8], off: usize, v: f64) -> R<()> {
    dview::set_f64(d, off, v)
}

pub fn u16_at(d: &[u8], off: usize) -> R<u16> {
    ru16(d, off)
}

pub fn u32_at(d: &[u8], off: usize) -> R<u32> {
    ru32(d, off)
}

fn su16(d: &mut [u8], off: usize, v: u16) -> R<()> {
    dview::set_u16(d, off, v)
}

/// `d[i]` read as a number: undefined past the end (compared with `===`, so never equal to a value here).
fn byte_at(d: &[u8], i: usize) -> Option<u8> {
    d.get(i).copied()
}

/// writePt: a point stored (y, x) at `off`.
pub fn write_pt(d: &mut [u8], off: usize, p: Pt) -> R<()> {
    sf(d, off, p.y)?;
    sf(d, off + 8, p.x)
}

/// encode.ts's bboxOf: the box of points by Math.min and Math.max (NaN and -0 as those give).
pub fn bbox_of(pts: &[Pt]) -> BBox {
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for p in pts {
        x0 = jsx::min(x0, p.x);
        y0 = jsx::min(y0, p.y);
        x1 = jsx::max(x1, p.x);
        y1 = jsx::max(y1, p.y);
    }
    BBox { x0, y0, x1, y1 }
}

/// encode.ts's checkPts: the count range and finiteness, as the TypeScript throws them.
pub fn check_pts(pts: &[Pt], min: usize) -> R<()> {
    if pts.len() < min {
        return Err(format!("need at least {min} points"));
    }
    if pts.len() > 0xffff {
        return Err("too many points".into());
    }
    for p in pts {
        if !p.x.is_finite() || !p.y.is_finite() {
            return Err("point is not a finite number".into());
        }
    }
    Ok(())
}

/// readBBox: the box stored at `off` (default 0x68), or None when it has none or doesn't read.
pub fn read_bbox(d: &[u8], off: usize) -> R<Option<BBox>> {
    if off == 0x68 && byte_at(d, 0x19) == Some(LOCUS3D as u8) && d.len() >= LOCUS3D_LENGTH {
        let (x, y) = (f(d, LOCUS3D_AT)?, f(d, LOCUS3D_AT + 8)?);
        return Ok(if x.is_finite() && y.is_finite() && x.abs() < NO_BOUNDS && y.abs() < NO_BOUNDS {
            Some(BBox { x0: x, y0: y, x1: x, y1: y })
        } else {
            None
        });
    }
    // a locus has no bounds field: its point is all of it
    if off == 0x68 && byte_at(d, 0x19) == Some(LOCUS as u8) && d.len() >= LOCUS_LENGTH {
        let p = Pt { x: f(d, 0x70)?, y: f(d, 0x68)? };
        return Ok(if p.x.is_finite() && p.y.is_finite() && p.x.abs() < NO_BOUNDS && p.y.abs() < NO_BOUNDS {
            Some(BBox { x0: p.x, y0: p.y, x1: p.x, y1: p.y })
        } else {
            None
        });
    }
    if d.len() < off + 32 {
        return Ok(None);
    }
    let top = f(d, off)?;
    let left = f(d, off + 8)?;
    let bottom = f(d, off + 16)?;
    let right = f(d, off + 24)?;
    if ![top, left, bottom, right].iter().all(|v| v.is_finite() && v.abs() < NO_BOUNDS) {
        return Ok(None);
    }
    Ok(Some(BBox { x0: jsx::min(left, right), y0: jsx::min(top, bottom), x1: jsx::max(left, right), y1: jsx::max(top, bottom) }))
}

/// writeBBox: the box stored at `off`; a 3D locus has no box, so nothing is written.
pub fn write_bbox(d: &mut [u8], b: BBox, off: usize) -> R<()> {
    if byte_at(d, 0x19) == Some(LOCUS3D as u8) {
        return Ok(());
    }
    sf(d, off, b.y1)?;
    sf(d, off + 8, b.x0)?;
    sf(d, off + 16, b.y0)?;
    sf(d, off + 24, b.x1)
}

/// planFrame: an OWN_FRAME object's frame as plan sees it (for an extrude, the plane its body starts from).
pub fn plan_frame(d: &[u8], ty: u32) -> R<Option<Affine>> {
    if !OWN_FRAME.contains(&ty) || d.len() < FRAME_OFFSET + 24 {
        return Ok(None);
    }
    let start = if ty == 24 { f(d, BOX3D + 40)? } else { 0.0 };
    let z = if start.is_finite() && start.abs() < NO_BOUNDS { start } else { 0.0 };
    let m = Affine {
        a: f(d, FRAME_ROWS)?,
        b: f(d, FRAME_ROWS + 8)?,
        c: f(d, FRAME_ROWS + 24)?,
        d: f(d, FRAME_ROWS + 32)?,
        e: f(d, FRAME_OFFSET)? + z * f(d, FRAME_ROWS + 48)?,
        f: f(d, FRAME_OFFSET + 8)? + z * f(d, FRAME_ROWS + 56)?,
    };
    let all = [m.a, m.b, m.c, m.d, m.e, m.f];
    Ok(if all.iter().all(|v| v.is_finite()) { Some(m) } else { None })
}

/// planSweep: how far an extrude laid on its side runs in plan, in the coordinates plan_frame places its profile in.
/// None for an upright one, and anything else.
pub fn plan_sweep(d: &[u8], ty: u32) -> R<Option<Pt>> {
    if ty != 24 || d.len() < FRAME_OFFSET + 24 {
        return Ok(None);
    }
    let x = f(d, FRAME_ROWS + 48)?;
    let y = f(d, FRAME_ROWS + 56)?;
    let depth = f(d, BOX3D + 16)? - f(d, BOX3D + 40)?;
    Ok(if rodeo_format::js::hypot2(x, y) > 1e-6 && depth > 0.0 && depth < NO_BOUNDS { Some(Pt { x: depth * x, y: depth * y }) } else { None })
}

/// the solid (84) record type, where it says how its operands combine, and the code for the later ones taken from the first
const SOLID: u32 = 84;
const SOLID_KIND: usize = 0x17d;
const SOLID_SUBTRACT: u8 = 3;

/// isSubtraction: whether a record is a solid subtraction (its first operand with the others taken away).
pub fn is_subtraction(d: &[u8], ty: u32) -> bool {
    ty == SOLID && d.get(SOLID_KIND) == Some(&SOLID_SUBTRACT)
}

/// planCut: the corners of a solid subtraction's own 3D box in plan, in the coordinates plan_frame places its operands in.
/// None for anything else, and with no box.
pub fn plan_cut(d: &[u8], ty: u32) -> R<Option<Vec<Pt>>> {
    if !is_subtraction(d, ty) {
        return Ok(None);
    }
    let mut v = [0.0f64; 6];
    for (k, slot) in v.iter_mut().enumerate() {
        *slot = f(d, BOX3D + 8 * k)?;
    }
    let [x1, y1, z1, x0, y0, z0] = v;
    if !v.iter().all(|n| n.is_finite() && n.abs() < NO_BOUNDS) || !(x1 > x0 && y1 > y0) {
        return Ok(None);
    }
    let row = |k: usize| f(d, FRAME_ROWS + 8 * k);
    let mut out = Vec::with_capacity(8);
    for z in [z0, z1] {
        for y in [y0, y1] {
            for x in [x0, x1] {
                out.push(Pt {
                    x: x * row(0)? + y * row(3)? + z * row(6)? + f(d, FRAME_OFFSET)?,
                    y: x * row(1)? + y * row(4)? + z * row(7)? + f(d, FRAME_OFFSET + 8)?,
                });
            }
        }
    }
    Ok(Some(out))
}

/// points3d's answer: where a 3D polygon's, mesh's or 3D locus's points start, how many, how far apart.
pub struct Points3 {
    pub at: usize,
    pub n: usize,
    pub size: usize,
}

/// points3d: null when the points don't fit the record.
pub fn points3d(d: &[u8], ty: u32) -> R<Option<Points3>> {
    if ty == LOCUS3D {
        return Ok(if d.len() >= LOCUS3D_LENGTH { Some(Points3 { at: LOCUS3D_AT, n: 1, size: 24 }) } else { None });
    }
    let (n, at, size) = if ty == POLY3D {
        (if d.len() >= POLY3D_VERTS { ru16(d, POLY3D_COUNT)? as usize } else { 0 }, POLY3D_VERTS, 24)
    } else {
        (if d.len() >= MESH_VERTS { ru32(d, MESH_COUNT)? as usize } else { 0 }, MESH_VERTS, MESH_VERT_SIZE)
    };
    // in 64-bit: a mesh's count is a u32, and 28 × it overflows a wasm32 usize (the TypeScript's sum is exact)
    Ok(if d.len() >= at && at as u64 + size as u64 * n as u64 <= d.len() as u64 { Some(Points3 { at, n, size }) } else { None })
}

/// A byte offset that may lie past a record's end (a section's offset is a u32 from the record's own bytes, so it can be
/// past the end of a wasm32 usize): read as a DataView does, the RangeError past the end.
pub fn f_at(d: &[u8], o: u64) -> R<f64> {
    if o >= d.len() as u64 {
        return Err(rodeo_format::js::DATAVIEW_OUTSIDE.into());
    }
    f(d, o as usize)
}

/// The write to a byte offset past a record's end (see f_at): the DataView's RangeError.
pub fn s_at(d: &mut [u8], o: u64, v: f64) -> R<()> {
    if o >= d.len() as u64 {
        return Err(rodeo_format::js::DATAVIEW_OUTSIDE.into());
    }
    sf(d, o as usize, v)
}

/// liftRecord: raises one record by dz (mm); `bare_solid` keeps the frame and raises the 3D box only.
pub fn lift_record(d: &mut [u8], ty: u32, dz: f64, bare_solid: bool) -> R<()> {
    // tz(off): add dz to the f64 at off
    fn tz(d: &mut [u8], off: usize, dz: f64) -> R<()> {
        let v = f(d, off)? + dz;
        sf(d, off, v)
    }
    // box3d: the 3D box's z bounds, unless it has none
    fn box3d(d: &mut [u8], dz: f64) -> R<()> {
        if d.len() < BOX3D + 48 || f(d, BOX3D + 16)?.abs() >= NO_BOUNDS {
            return Ok(());
        }
        tz(d, BOX3D + 16, dz)?;
        tz(d, BOX3D + 40, dz)
    }
    if bare_solid {
        box3d(d, dz)?;
    } else if OWN_FRAME.contains(&ty) {
        if d.len() >= FRAME_OFFSET + 24 {
            tz(d, FRAME_OFFSET + 16, dz)?;
        }
    } else if ty == POLY3D || ty == MESH || ty == LOCUS3D {
        let Some(pts) = points3d(d, ty)? else { return Ok(()) };
        for i in 0..pts.n {
            tz(d, pts.at + pts.size * i + 16, dz)?;
        }
        box3d(d, dz)?;
    } else if ty == NURBS_SURFACE {
        move_surface_points(d, &[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, dz])?;
    } else if ty == 11 {
        box3d(d, dz)?;
    } else if ty == 15 {
        if d.len() >= SYMBOL_MATRIX + 96 {
            tz(d, SYMBOL_MATRIX + 88, dz)?;
        }
    } else if ty == PLUGIN {
        if d.len() >= PLUGIN_MATRIX + 96 {
            tz(d, PLUGIN_MATRIX + 88, dz)?;
        }
    } else if ty == LIGHT {
        if d.len() >= LIGHT_AT + 24 {
            tz(d, LIGHT_AT + 16, dz)?;
        }
    } else if ty == WALL {
        if d.len() >= WALL_HEIGHTS[WALL_HEIGHTS.len() - 1] + 8 {
            for off in WALL_HEIGHTS {
                tz(d, off, dz)?;
            }
        }
    } else if ty == SLAB {
        if d.len() >= SLAB_END {
            for off in [SLAB_HEIGHTS[0], SLAB_HEIGHTS[1]] {
                tz(d, off, dz)?;
            }
        }
    } else if ty == BODY {
        if let Some((start, end)) = body_points_at(d)? {
            let mut o = start;
            while o + 24 <= end {
                let v = f_at(d, o + 16)? + dz;
                s_at(d, o + 16, v)?;
                o += 24;
            }
        }
    }
    Ok(())
}

/// reheightRecord's callbacks, as the package's callers pass them: the identity, or `c + (z - b) * k`.
#[derive(Clone, Copy, Debug)]
pub enum ZMap {
    Identity,
    Linear { c: f64, b: f64, k: f64 },
}

impl ZMap {
    pub fn apply(self, z: f64) -> f64 {
        match self {
            ZMap::Identity => z,
            ZMap::Linear { c, b, k } => c + (z - b) * k,
        }
    }
}

/// reheightRecord: maps every height a wall's records store through `f`. False for other kinds.
pub fn reheight_record(d: &mut [u8], ty: u32, f_map: impl Fn(f64) -> f64) -> R<bool> {
    let map = |d: &mut [u8], off: usize| -> R<()> {
        let v = f_map(f(d, off)?);
        sf(d, off, v)
    };
    match ty {
        WALL => {
            if d.len() >= WALL_HEIGHTS[WALL_HEIGHTS.len() - 1] + 8 {
                for off in WALL_HEIGHTS {
                    map(d, off)?;
                }
            }
            Ok(true)
        }
        11 | 84 => {
            if d.len() >= BOX3D + 48 && f(d, BOX3D + 16)?.abs() < NO_BOUNDS {
                map(d, BOX3D + 16)?;
                map(d, BOX3D + 40)?;
            }
            Ok(true)
        }
        BODY => {
            if let Some((start, end)) = body_points_at(d)? {
                let mut o = start;
                while o + 24 <= end {
                    let v = f_map(f_at(d, o + 16)?);
                    s_at(d, o + 16, v)?;
                    o += 24;
                }
            }
            Ok(true)
        }
        _ => Ok(false),
    }
}

/// translateRecord: shifts every stored coordinate of one record by (dx, dy). False for unknown types.
pub fn translate_record(d: &mut [u8], ty: u32, dx: f64, dy: f64) -> R<bool> {
    // ty / tx: add dy / dx to the f64 at off
    fn ty_(d: &mut [u8], off: usize, dy: f64) -> R<()> {
        let v = f(d, off)? + dy;
        sf(d, off, v)
    }
    fn tx_(d: &mut [u8], off: usize, dx: f64) -> R<()> {
        let v = f(d, off)? + dx;
        sf(d, off, v)
    }
    // box(off): the box's four stored bounds, unless the top has none
    fn box_(d: &mut [u8], off: usize, dx: f64, dy: f64) -> R<()> {
        if f(d, off)?.abs() >= NO_BOUNDS {
            return Ok(());
        }
        ty_(d, off, dy)?;
        tx_(d, off + 8, dx)?;
        ty_(d, off + 16, dy)?;
        tx_(d, off + 24, dx)
    }
    fn box3d(d: &mut [u8], dx: f64, dy: f64) -> R<()> {
        if f(d, BOX3D)?.abs() >= NO_BOUNDS {
            return Ok(());
        }
        tx_(d, BOX3D, dx)?;
        ty_(d, BOX3D + 8, dy)?;
        tx_(d, BOX3D + 24, dx)?;
        ty_(d, BOX3D + 32, dy)
    }
    let bx = |d: &mut [u8]| box_(d, 0x68, dx, dy);
    match ty {
        2 => {
            // line: two points
            ty_(d, 0x68, dy)?;
            tx_(d, 0x70, dx)?;
            ty_(d, 0x78, dy)?;
            tx_(d, 0x80, dx)?;
            Ok(true)
        }
        LOCUS => {
            ty_(d, 0x68, dy)?;
            tx_(d, 0x70, dx)?;
            Ok(true)
        }
        LOCUS3D_TYPE => {
            tx_(d, LOCUS3D_AT, dx)?;
            ty_(d, LOCUS3D_AT + 8, dy)?;
            Ok(true)
        }
        3 | OVAL | ROUNDED_RECT => {
            bx(d)?;
            ty_(d, 0x8c, dy)?;
            tx_(d, 0x94, dx)?;
            Ok(true)
        }
        DIMENSION => {
            bx(d)?;
            ty_(d, 0x9e, dy)?;
            tx_(d, 0xa6, dx)?;
            ty_(d, 0xae, dy)?;
            tx_(d, 0xb6, dx)?;
            Ok(true)
        }
        WALL => {
            if d.len() < WALL_LINE + 32 {
                return Ok(false);
            }
            bx(d)?;
            ty_(d, WALL_LINE, dy)?;
            tx_(d, WALL_LINE + 8, dx)?;
            ty_(d, WALL_LINE + 16, dy)?;
            tx_(d, WALL_LINE + 24, dx)?;
            Ok(true)
        }
        BODY => {
            move_body_points(d, Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: dx, f: dy }, 0.0)?;
            Ok(true)
        }
        SLAB => {
            if d.len() < SLAB_END {
                return Ok(false);
            }
            bx(d)?;
            for off in SLAB_POINTS {
                ty_(d, off, dy)?;
                tx_(d, off + 8, dx)?;
            }
            Ok(true)
        }
        NURBS_SURFACE => {
            // bbox and its control points; its body and its 3D box are its children's (carrySurface)
            if !move_surface_points(d, &[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, dx, dy, 0.0])? {
                return Ok(false);
            }
            bx(d)?;
            Ok(true)
        }
        WORKSHEET_IMAGE => {
            bx(d)?;
            box_(d, IMAGE_FRAME, dx, dy)?;
            Ok(true)
        }
        LIGHT => {
            if d.len() < LIGHT_AT + 24 {
                return Ok(false);
            }
            bx(d)?;
            tx_(d, LIGHT_AT, dx)?;
            ty_(d, LIGHT_AT + 8, dy)?;
            Ok(true)
        }
        PLUGIN => {
            bx(d)?;
            tx_(d, PLUGIN_MATRIX + 72, dx)?;
            ty_(d, PLUGIN_MATRIX + 80, dy)?;
            Ok(true)
        }
        5 | 21 => {
            let stride = if ty == 5 { 16 } else { 36 };
            bx(d)?;
            let n = ru16(d, 0x8e)? as usize;
            for i in 0..n {
                ty_(d, 0x90 + stride * i, dy)?;
                tx_(d, 0x98 + stride * i, dx)?;
                // a cubic vertex's control point (y, x) at +20
                if ty == 21 && is_cubic_at(d, 0x90 + stride * i)? {
                    ty_(d, 0x90 + stride * i + 20, dy)?;
                    tx_(d, 0x90 + stride * i + 28, dx)?;
                }
            }
            Ok(true)
        }
        6 => {
            bx(d)?;
            for off in [0x90, 0xa0, 0xb0] {
                ty_(d, off, dy)?;
                tx_(d, off + 8, dx)?;
            }
            Ok(true)
        }
        10 => {
            bx(d)?;
            ty_(d, 0xa8, dy)?;
            tx_(d, 0xb0, dx)?;
            Ok(true)
        }
        14 => {
            bx(d)?;
            tx_(d, 0xd4, dx)?;
            ty_(d, 0xdc, dy)?;
            Ok(true)
        }
        11 => {
            bx(d)?;
            box3d(d, dx, dy)?;
            Ok(true)
        }
        24 | 34 | 38 | 84 => {
            if d.len() < FRAME_OFFSET + 24 {
                return Ok(false);
            }
            bx(d)?;
            tx_(d, FRAME_OFFSET, dx)?;
            ty_(d, FRAME_OFFSET + 8, dy)?;
            Ok(true)
        }
        POLY3D | MESH => {
            let Some(pts) = points3d(d, ty)? else { return Ok(false) };
            bx(d)?;
            box3d(d, dx, dy)?;
            for i in 0..pts.n {
                tx_(d, pts.at + pts.size * i, dx)?;
                ty_(d, pts.at + pts.size * i + 8, dy)?;
            }
            Ok(true)
        }
        15 => {
            bx(d)?;
            tx_(d, SYMBOL_MATRIX + 72, dx)?;
            ty_(d, SYMBOL_MATRIX + 80, dy)?;
            Ok(true)
        }
        VIEWPORT => {
            // crop box on the sheet, and the shift that places the drawing (in view units)
            let Some(s) = viewport_scale(d)? else { return Ok(false) };
            box_(d, VIEWPORT_BOX, dx, dy)?;
            let v = f(d, VIEWPORT_SHIFT)? + dx * s;
            sf(d, VIEWPORT_SHIFT, v)?;
            let w = f(d, VIEWPORT_SHIFT + 8)? + dy * s;
            sf(d, VIEWPORT_SHIFT + 8, w)?;
            Ok(true)
        }
        _ => Ok(false),
    }
}

/// The type of a locus-3D record, for the match in translateRecord (the same number as LOCUS3D).
const LOCUS3D_TYPE: u32 = LOCUS3D;

/// isCubicAt: the polyline vertex at `off` is a cubic spline vertex (kind byte 2 of its word) holding a set control point.
pub fn is_cubic_at(d: &[u8], off: usize) -> R<bool> {
    if off + 36 > d.len() || ((ru32(d, off + 16)? >> 8) & 0xff) != VERTEX_CUBIC {
        return Ok(false);
    }
    let y = f(d, off + 20)?;
    let x = f(d, off + 28)?;
    Ok(x.is_finite() && y.is_finite() && (x != 0.0 || y != 0.0))
}

/// VERTEX_CODE.cubic
pub const VERTEX_CUBIC: u32 = 2;

/// bodySections(d).get(BODY_POINTS): where a body's cached points start and end, or None when its sections don't read.
pub fn body_points_at(d: &[u8]) -> R<Option<(u64, u64)>> {
    Ok(body_section(d, BODY_POINTS)?)
}

/// bodySections for the one id that the writers read (the points). A Map keeps the last entry set for an id, as this does.
pub fn body_section(d: &[u8], want: u16) -> R<Option<(u64, u64)>> {
    if d.len() < BODY_SECTIONS + 6 * BODY_SLOTS {
        return Ok(None);
    }
    let count = ru16(d, BODY_SECTIONS)? as usize;
    let end = BODY_BASE as u64 + ru32(d, BODY_SECTIONS + 2)? as u64;
    if count == 0 || count >= BODY_SLOTS || end > d.len() as u64 {
        return Ok(None);
    }
    let mut list: Vec<(u16, u64)> = Vec::new();
    for i in 1..=count {
        let id = ru16(d, BODY_SECTIONS + 6 * i)?;
        if id != 0xffff {
            list.push((id, BODY_BASE as u64 + ru32(d, BODY_SECTIONS + 6 * i + 2)? as u64));
        }
    }
    // a stable sort by offset, as JavaScript's sort gives on these numbers (no two comparisons disagree)
    list.sort_by_key(|e| e.1);
    let mut found: Option<(u64, u64)> = None;
    for (i, (id, at)) in list.iter().enumerate() {
        let next = if i + 1 < list.len() { list[i + 1].1 } else { end };
        if *id == want {
            found = Some((*at, next));
        }
    }
    Ok(found)
}

/// moveBodyPoints: a body's cached points (x, y, z) carried through m in plan and raised by dz.
pub fn move_body_points(d: &mut [u8], m: Affine, dz: f64) -> R<()> {
    let Some((start, end)) = body_points_at(d)? else { return Ok(()) };
    let mut o = start;
    while o + 24 <= end {
        // a body's points are stored (x, y), not (y, x)
        let q = apply_affine(&m, Pt { x: f_at(d, o)?, y: f_at(d, o + 8)? });
        s_at(d, o, q.x)?;
        s_at(d, o + 8, q.y)?;
        if dz != 0.0 && !dz.is_nan() {
            let v = f_at(d, o + 16)? + dz;
            s_at(d, o + 16, v)?;
        }
        o += 24;
    }
    Ok(())
}

/// The fill mapping's three points (y, x) with its gradient shape, or None when they aren't finite.
pub fn read_fill_mapping(d: &[u8]) -> R<Option<(Vec<Pt>, u16)>> {
    if d.len() < FILL_MAPPING_SHAPE + 2 {
        return Ok(None);
    }
    let mut points = Vec::with_capacity(3);
    for o in FILL_MAPPING_POINTS {
        points.push(Pt { x: f(d, o + 8)?, y: f(d, o)? });
    }
    if !points.iter().all(|q| q.x.is_finite() && q.y.is_finite()) {
        return Ok(None);
    }
    Ok(Some((points, ru16(d, FILL_MAPPING_SHAPE)?)))
}

/// writeFillMapping: the origin and axis ends (object coordinates) and, when given, the gradient shape.
pub fn write_fill_mapping(d: &mut [u8], points: &[Pt], shape: Option<u16>) -> R<()> {
    for (i, q) in points.iter().enumerate() {
        sf(d, FILL_MAPPING_POINTS[i], q.y)?;
        sf(d, FILL_MAPPING_POINTS[i] + 8, q.x)?;
    }
    if let Some(s) = shape {
        su16(d, FILL_MAPPING_SHAPE, s)?;
    }
    Ok(())
}

/// transformFillMapping: carries a mapping record through m with its object, in place.
pub fn transform_fill_mapping(d: &mut [u8], m: &Affine) -> R<()> {
    let Some((points, _)) = read_fill_mapping(d)? else { return Ok(()) };
    for (i, q) in points.iter().enumerate() {
        let t = apply_affine(m, *q);
        sf(d, FILL_MAPPING_POINTS[i], t.y)?;
        sf(d, FILL_MAPPING_POINTS[i] + 8, t.x)?;
    }
    Ok(())
}

pub fn is_identity(m: &Affine) -> bool {
    m.a == 1.0 && m.b == 0.0 && m.c == 0.0 && m.d == 1.0 && m.e == 0.0 && m.f == 0.0
}

/// readInstanceMatrix: a symbol instance's matrix alone, rows at +0x96.
pub fn read_instance_matrix(d: &[u8]) -> R<Affine> {
    let at = |row: usize, col: usize| f(d, SYMBOL_MATRIX + 24 * row + 8 * col);
    Ok(Affine { a: at(0, 0)?, b: at(0, 1)?, c: at(1, 0)?, d: at(1, 1)?, e: at(3, 0)?, f: at(3, 1)? })
}

/// instanceScale: a symbol instance's x, y and z scale factors ([1, 1, 1] when it isn't scaled).
pub fn instance_scale(d: &[u8]) -> R<[f64; 3]> {
    if d.len() < SYMBOL_SCALE + 24 {
        return Ok([1.0, 1.0, 1.0]);
    }
    let kind = ru16(d, SCALE_KIND)?;
    if kind != 2 && kind != 3 {
        return Ok([1.0, 1.0, 1.0]);
    }
    // a symmetric instance (2) has one factor, the first, for all three axes
    let x = f(d, SYMBOL_SCALE)?;
    let s = if kind == 2 { [x, x, x] } else { [x, f(d, SYMBOL_SCALE + 8)?, f(d, SYMBOL_SCALE + 16)?] };
    Ok(if s.iter().all(|v| v.is_finite() && *v != 0.0) { s } else { [1.0, 1.0, 1.0] })
}

/// readInstancePlacement: where a symbol instance draws its definition (its scale, then its matrix).
pub fn read_instance_placement(d: &[u8]) -> R<Affine> {
    let m = read_instance_matrix(d)?;
    let [sx, sy, _] = instance_scale(d)?;
    Ok(if sx == 1.0 && sy == 1.0 {
        m
    } else {
        Affine { a: m.a * sx, b: m.b * sx, c: m.c * sy, d: m.d * sy, ..m }
    })
}

/// readPluginMatrix: a plug-in object's placement, or the identity when the record holds none.
pub fn read_plugin_matrix(d: &[u8]) -> R<Affine> {
    if PLUGIN_MATRIX + 96 > d.len() {
        return Ok(IDENTITY);
    }
    let at = |row: usize, col: usize| f(d, PLUGIN_MATRIX + 24 * row + 8 * col);
    let m = Affine { a: at(0, 0)?, b: at(0, 1)?, c: at(1, 0)?, d: at(1, 1)?, e: at(3, 0)?, f: at(3, 1)? };
    let det = m.a * m.d - m.b * m.c;
    let all = [m.a, m.b, m.c, m.d, m.e, m.f];
    Ok(if all.iter().all(|v| v.is_finite()) && det.abs() > 1e-9 { m } else { IDENTITY })
}

/// writeInstanceMatrix: the x and y axes and the origin of a symbol instance, each snapped by `clean`.
pub fn write_instance_matrix(d: &mut [u8], m: &Affine) -> R<()> {
    let put = |d: &mut [u8], row: usize, col: usize, v: f64| sf(d, SYMBOL_MATRIX + 24 * row + 8 * col, clean(v));
    put(d, 0, 0, m.a)?;
    put(d, 0, 1, m.b)?;
    put(d, 1, 0, m.c)?;
    put(d, 1, 1, m.d)?;
    put(d, 3, 0, m.e)?;
    put(d, 3, 1, m.f)
}

/// writePlacement: a new symbol instance's whole placement, unturned at `at`, at z 0 and at full size.
pub fn write_placement(d: &mut [u8], at: Pt) -> R<()> {
    let vals = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, at.x, at.y, 0.0];
    for (i, v) in vals.iter().enumerate() {
        sf(d, SYMBOL_MATRIX + 8 * i, *v)?;
    }
    if d.len() >= SYMBOL_SCALE + 24 {
        for i in 0..3 {
            sf(d, SYMBOL_SCALE + 8 * i, 1.0)?;
        }
    }
    Ok(())
}

/// applyLinear: the linear part only (directions and offsets).
pub fn apply_linear(m: &Affine, p: Pt) -> Pt {
    Pt { x: m.a * p.x + m.c * p.y, y: m.b * p.x + m.d * p.y }
}

/// isSimilarity: the transform keeps angles (rotation, mirror, uniform scale).
pub fn is_similarity(m: &Affine) -> bool {
    let n1 = m.a * m.a + m.b * m.b;
    let n2 = m.c * m.c + m.d * m.d;
    let eps = 1e-9 * jsx::max(n1, n2);
    (n1 - n2).abs() <= eps && (m.a * m.c + m.b * m.d).abs() <= eps
}

/// clean: snaps a value a hair from 0, 1 or -1 to the exact value.
pub fn clean(v: f64) -> f64 {
    for t in [0.0, 1.0, -1.0] {
        if (v - t).abs() < 1e-12 {
            return t;
        }
    }
    v
}

/// The 2D box of the box's corners through m (encode.ts's mapCorners).
pub fn map_corners(b: BBox, m: &Affine) -> BBox {
    bbox_of(&[Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }].map(|p| apply_affine(m, p)))
}


/// framedBox: an OWN_FRAME object's 3D box as its frame places it, seen from above; None when either isn't readable.
pub fn framed_box(d: &[u8]) -> R<Option<BBox>> {
    if d.len() < FRAME_OFFSET + 24 {
        return Ok(None);
    }
    let mut own = [0.0; 6];
    for (k, slot) in own.iter_mut().enumerate() {
        *slot = f(d, BOX3D + 8 * k)?;
    }
    if !own.iter().all(|x| x.is_finite() && x.abs() < NO_BOUNDS) {
        return Ok(None);
    }
    let mut corners: Vec<Pt> = Vec::with_capacity(8);
    for k in 0..8usize {
        let x = if k & 1 != 0 { own[0] } else { own[3] };
        let y = if k & 2 != 0 { own[1] } else { own[4] };
        let z = if k & 4 != 0 { own[2] } else { own[5] };
        let cx = x * f(d, FRAME_ROWS)? + y * f(d, FRAME_ROWS + 24)? + z * f(d, FRAME_ROWS + 48)? + f(d, FRAME_OFFSET)?;
        let cy = x * f(d, FRAME_ROWS + 8)? + y * f(d, FRAME_ROWS + 32)? + z * f(d, FRAME_ROWS + 56)? + f(d, FRAME_OFFSET + 8)?;
        corners.push(Pt { x: cx, y: cy });
    }
    Ok(if corners.iter().all(|q| q.x.is_finite() && q.y.is_finite()) { Some(bbox_of(&corners)) } else { None })
}

/// bodySections(d): every section as (id, start, end), in the Map's order: first set first, a repeated id keeping its
/// place with its last range (a JavaScript Map's set). None when the sections don't read.
pub fn body_sections(d: &[u8]) -> R<Option<Vec<(u16, u64, u64)>>> {
    if d.len() < BODY_SECTIONS + 6 * BODY_SLOTS {
        return Ok(None);
    }
    let count = ru16(d, BODY_SECTIONS)? as usize;
    let end = BODY_BASE as u64 + ru32(d, BODY_SECTIONS + 2)? as u64;
    if count == 0 || count >= BODY_SLOTS || end > d.len() as u64 {
        return Ok(None);
    }
    let mut list: Vec<(u16, u64)> = Vec::new();
    for i in 1..=count {
        let id = ru16(d, BODY_SECTIONS + 6 * i)?;
        if id != 0xffff {
            list.push((id, BODY_BASE as u64 + ru32(d, BODY_SECTIONS + 6 * i + 2)? as u64));
        }
    }
    list.sort_by_key(|e| e.1);
    let mut out: Vec<(u16, u64, u64)> = Vec::new();
    for (i, (id, at)) in list.iter().enumerate() {
        let next = if i + 1 < list.len() { list[i + 1].1 } else { end };
        match out.iter_mut().find(|e| e.0 == *id) {
            Some(e) => {
                e.1 = *at;
                e.2 = next;
            }
            None => out.push((*id, *at, next)),
        }
    }
    Ok(Some(out))
}

/// The types of encode.ts's MOVABLE_3D: the objects with their own frame, 3D polygons, meshes, 3D loci and NURBS surfaces.
pub fn movable_3d() -> Vec<u32> {
    let mut v = OWN_FRAME.to_vec();
    v.extend([POLY3D, MESH, LOCUS3D, NURBS_SURFACE]);
    v
}

/// encode.ts's MOVABLE.
pub fn movable() -> Vec<u32> {
    let mut v = vec![2, 3, OVAL, ROUNDED_RECT, 5, 6, 10, 11, 14, 15, LOCUS, 21];
    v.extend(movable_3d());
    v
}

/// encode.ts's TRANSLATABLE.
pub fn translatable() -> Vec<u32> {
    let mut v = movable();
    v.extend([DIMENSION, PLUGIN, VIEWPORT, WORKSHEET_IMAGE, LIGHT, WALL, BODY, SLAB]);
    v
}

/// encode.ts's TURNABLE.
pub fn turnable() -> Vec<u32> {
    vec![WALL, BODY, PLUGIN, SLAB]
}

/// encode.ts's BODY_IN_PARENT.
pub fn body_in_parent() -> Vec<u32> {
    vec![38, 84, SLAB]
}

/// encode.ts's childrenMoveWith: a mesh's faces only number its points; a viewport and a plug-in keep theirs; a NURBS
/// surface's trim is on it, and its body goes its own way (carrySurface).
pub fn children_move_with(ty: u32) -> bool {
    ty != VIEWPORT && ty != PLUGIN && !OWN_FRAME.contains(&ty) && ty != MESH && ty != NURBS_SURFACE
}
