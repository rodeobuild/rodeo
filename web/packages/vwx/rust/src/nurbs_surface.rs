//! nurbsSurface.ts, step for step: a NURBS surface's record (type 113), its points, the boxes it keeps of itself, and the
//! parts that go with it when it moves.

use crate::dview::{u16 as ru16, u32 as ru32};
use crate::encode::{body_section, f, f_at, s_at, sf, R};
use crate::xt_move::{move_xt, only_shifts, Map3, Refusal};

pub const NURBS_SURFACE: u32 = 113;
const BODY: u32 = 114;
const AUX: u32 = 76;
const TRIM: u32 = 111;
const COUNTS: usize = 0x98;
const POINTS: usize = 0xb0;
const POINT_SIZE: usize = 32;
/// the plan box: top, left, bottom, right
const PLAN_BOX: usize = 0x68;
/// a dictionary's kind, its count of keys and the first key's place, counted from where its keys start
const DICT_KIND: usize = 0x56;
const DICT_COUNT: usize = 0x5a;
const DICT_KEYS: usize = 0x60;
/// a body's sections: its points, and its Parasolid part
const BODY_POINTS: u16 = 0;
const BODY_XT: u16 = 19;

/// A 3D box: x, y, z of its low corner, then of its high one.
pub type Box3 = [f64; 6];

/// One of a surface's children: its record's type and data.
pub struct SurfacePart {
    pub ty: u32,
    pub data: Vec<u8>,
}

/// surfacePoints: how many control points a surface has (from POINTS), or None when its record isn't as long as its counts say.
pub fn surface_points(d: &[u8]) -> R<Option<usize>> {
    if d.len() < POINTS {
        return Ok(None);
    }
    let count = |k: usize| -> R<u128> { Ok(u128::from(ru32(d, COUNTS + k)?)) };
    let n = count(0)? * count(4)?;
    let end = POINTS as u128 + POINT_SIZE as u128 * n + 8 * (count(8)? + count(12)?);
    Ok(if n > 0 && end <= d.len() as u128 { Some(n as usize) } else { None })
}

/// moveSurfacePoints: carries a surface's control points through m, as they are held. False, d untouched, when they don't read.
pub fn move_surface_points(d: &mut [u8], m: &Map3) -> R<bool> {
    let Some(n) = surface_points(d)? else { return Ok(false) };
    for i in 0..n {
        let at = POINTS + POINT_SIZE * i;
        let (x, y, z, w) = (f(d, at)?, f(d, at + 8)?, f(d, at + 16)?, f(d, at + 24)?);
        for k in 0..3 {
            sf(d, at + 8 * k, m[3 * k] * x + m[3 * k + 1] * y + m[3 * k + 2] * z + m[9 + k] * w)?;
        }
    }
    Ok(true)
}

/// The box round (x, y, z) triples, or None with none, or one that isn't a number.
fn box_round(count: usize, value: impl Fn(usize, usize) -> R<f64>) -> R<Option<Box3>> {
    let mut b = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for i in 0..count {
        for k in 0..3 {
            let v = value(i, k)?;
            if !v.is_finite() {
                return Ok(None);
            }
            if v < b[k] {
                b[k] = v;
            }
            if v > b[3 + k] {
                b[3 + k] = v;
            }
        }
    }
    Ok(if count > 0 { Some(b) } else { None })
}

/// surfaceBox: the box of a surface's control points, or None when they don't read.
pub fn surface_box(d: &[u8]) -> R<Option<Box3>> {
    let Some(n) = surface_points(d)? else { return Ok(None) };
    box_round(n, |i, k| Ok(f(d, POINTS + POINT_SIZE * i + 8 * k)? / f(d, POINTS + POINT_SIZE * i + 24)?))
}

/// bodyBox: the box of the points a body's edges run through, or None when it has none.
pub fn body_box(d: &[u8]) -> R<Option<Box3>> {
    let Some((start, end)) = body_section(d, BODY_POINTS)? else { return Ok(None) };
    box_round((end.saturating_sub(start) / 24) as usize, |i, k| f_at(d, start + 24 * i as u64 + 8 * k as u64))
}

/// boxAt: where the 3D box in a "bcns" dictionary is, or None when the record isn't one that holds it.
pub fn box_at(d: &[u8]) -> R<Option<usize>> {
    if d.len() < DICT_KEYS + 6 || &d[0x50..0x54] != b"TDMD" || &d[DICT_KIND..DICT_KIND + 4] != b"sncb" {
        return Ok(None);
    }
    // its one key, 1: six numbers (type 6)
    if ru16(d, DICT_COUNT)? != 1 || ru16(d, DICT_KEYS)? != 1 {
        return Ok(None);
    }
    let at = DICT_KEYS + ru32(d, DICT_KEYS + 2)? as usize;
    Ok(if at + 54 <= d.len() && ru16(d, at)? == 6 && ru32(d, at + 2)? == 6 { Some(at + 6) } else { None })
}

/// moveSurfaceBody: carries a surface's body through m, the points of its edges and its Parasolid part. None when it has
/// gone, else why it can't, d untouched.
pub fn move_surface_body(d: &mut [u8], m: &Map3) -> R<Option<Refusal>> {
    if let Some((start, end)) = body_section(d, BODY_XT)? {
        let from = (start as usize).min(d.len());
        let to = (end as usize).min(d.len()).max(from);
        if let Some(why) = move_xt(&mut d[from..to], m) {
            return Ok(Some(why));
        }
    }
    if let Some((start, end)) = body_section(d, BODY_POINTS)? {
        let mut o = start;
        while o + 24 <= end {
            let (x, y, z) = (f_at(d, o)?, f_at(d, o + 8)?, f_at(d, o + 16)?);
            for k in 0..3 {
                s_at(d, o + 8 * k as u64, m[3 * k] * x + m[3 * k + 1] * y + m[3 * k + 2] * z + m[9 + k])?;
            }
            o += 24;
        }
    }
    Ok(None)
}

/// keptBox: the box Vectorworks keeps of a surface, its body's where it is trimmed, else its control points'.
pub fn kept_box(d: &[u8], parts: &[SurfacePart]) -> R<Option<Box3>> {
    if parts.iter().any(|c| c.ty == TRIM) {
        if let Some(body) = parts.iter().find(|c| c.ty == BODY) {
            if let Some(b) = body_box(&body.data)? {
                return Ok(Some(b));
            }
        }
    }
    surface_box(d)
}

/// writePlanBox: writes a surface's plan box from its 3D one.
pub fn write_plan_box(d: &mut [u8], b: &Box3) -> R<()> {
    sf(d, PLAN_BOX, b[4])?;
    sf(d, PLAN_BOX + 8, b[0])?;
    sf(d, PLAN_BOX + 16, b[1])?;
    sf(d, PLAN_BOX + 24, b[3])
}

/// writeKeptBox: writes the 3D box in a "bcns" dictionary; any other record stays as it is.
pub fn write_kept_box(d: &mut [u8], b: &Box3) -> R<()> {
    if let Some(at) = box_at(d)? {
        for (k, v) in b.iter().enumerate() {
            sf(d, at + 8 * k, *v)?;
        }
    }
    Ok(())
}

/// shiftSurfacePart: shifts one child of a surface that moves by `by`, its body or its 3D box. Why it can't, else None.
pub fn shift_surface_part(d: &mut [u8], ty: u32, by: [f64; 3]) -> R<Option<Refusal>> {
    if ty == BODY {
        return move_surface_body(d, &[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, by[0], by[1], by[2]]);
    }
    if ty == AUX {
        if let Some(at) = box_at(d)? {
            for k in 0..6 {
                let v = f(d, at + 8 * k)? + by[k % 3];
                sf(d, at + 8 * k, v)?;
            }
        }
    }
    Ok(None)
}

/// carrySurface: takes a surface's children through m after its own record has gone. Why it can't, else None: the caller
/// then throws away what was changed.
pub fn carry_surface(d: &mut [u8], parts: &mut [SurfacePart], m: &Map3) -> R<Option<Refusal>> {
    if surface_points(d)?.is_none() {
        return Ok(Some(Refusal::Unread));
    }
    if only_shifts(m) {
        for c in parts.iter_mut() {
            if let Some(why) = shift_surface_part(&mut c.data, c.ty, [m[9], m[10], m[11]])? {
                return Ok(Some(why));
            }
        }
        return Ok(None);
    }
    for c in parts.iter_mut() {
        if c.ty == BODY {
            if let Some(why) = move_surface_body(&mut c.data, m)? {
                return Ok(Some(why));
            }
        }
    }
    let Some(b) = kept_box(d, parts)? else { return Ok(None) };
    write_plan_box(d, &b)?;
    for c in parts.iter_mut() {
        if c.ty == AUX {
            write_kept_box(&mut c.data, &b)?;
        }
    }
    Ok(None)
}
