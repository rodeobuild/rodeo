//! ../src/read.ts in Rust, step for step: the .shp geometry (every shape type, Z and M, MultiPatch triangulated by
//! earcut), the .shx check, the .dbf attribute table with its memos and code pages, the .prj coordinate system, and
//! the set of files (a zip's too) read as Shapefile sets. Each function gives read.ts's values to the bit; where
//! read.ts throws, these give Err with the same message, and where a record throws (a part or point running past its
//! record) the record is counted as damaged, as read.ts's catch does.

use crate::geo::{bounds_of, shapefile_value, Crs, Field, Geom, Patch, Polygon, Pt, Shapefile};
use crate::jsx;
use crate::text::decode_text;
use rodeo_codecs::unzip::unzip;
use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashMap;

/// A read that throws (the TypeScript's DataView or an explicit throw): its record is damaged, or the file fails.
type Res<T> = Result<T, ()>;

// ---- bytes ---------------------------------------------------------------------------------

/// The bytes from `at` for `n` of them, or Err where a DataView read would be outside the buffer.
fn span(b: &[u8], at: i64, n: i64) -> Res<usize> {
    if at < 0 || n < 0 || at.checked_add(n).is_none_or(|e| e > b.len() as i64) {
        return Err(());
    }
    Ok(at as usize)
}

fn le_bytes<const N: usize>(b: &[u8], at: i64) -> Res<[u8; N]> {
    let i = span(b, at, N as i64)?;
    let mut a = [0u8; N];
    a.copy_from_slice(&b[i..i + N]);
    Ok(a)
}

fn f64le(b: &[u8], at: i64) -> Res<f64> {
    Ok(f64::from_le_bytes(le_bytes::<8>(b, at)?))
}

fn i32le(b: &[u8], at: i64) -> Res<i32> {
    Ok(i32::from_le_bytes(le_bytes::<4>(b, at)?))
}

fn i32be(b: &[u8], at: i64) -> Res<i32> {
    Ok(i32::from_be_bytes(le_bytes::<4>(b, at)?))
}

fn u32le(b: &[u8], at: i64) -> Res<u32> {
    Ok(u32::from_le_bytes(le_bytes::<4>(b, at)?))
}

fn u32be(b: &[u8], at: i64) -> Res<u32> {
    Ok(u32::from_be_bytes(le_bytes::<4>(b, at)?))
}

fn u16le(b: &[u8], at: i64) -> Res<u16> {
    Ok(u16::from_le_bytes(le_bytes::<2>(b, at)?))
}

fn u16be(b: &[u8], at: i64) -> Res<u16> {
    Ok(u16::from_be_bytes(le_bytes::<2>(b, at)?))
}

/// A stored Z or M value, or None where the file gives none: NoData is below -10^38, and so is any number not finite.
fn stored_value(n: f64) -> Option<f64> {
    if n.is_finite() && n >= -1e38 {
        Some(n)
    } else {
        None
    }
}

fn finite(p: &Pt) -> bool {
    p.x.is_finite() && p.y.is_finite()
}

/// The text of Latin-1 bytes (String.fromCharCode of each).
fn latin1(b: &[u8]) -> String {
    js::latin1(b)
}

// ---- records --------------------------------------------------------------------------------

/// The Z or M values stored from `at`, `n` of them, NoData as None.
fn values_at(b: &[u8], at: i64, n: i64) -> Res<Vec<Option<f64>>> {
    let mut out = Vec::new();
    for i in 0..n {
        out.push(stored_value(f64le(b, at + 8 * i)?));
    }
    Ok(out)
}

/// The Z values (for a Z type) and M values (for a Z or M type) that follow a record's `n` points, from `at`. A Z type
/// may leave out its M values, which its record then ends without; the record's end is `end`.
fn tail_at(b: &[u8], at: i64, n: i64, end: i64, z: bool, m: bool) -> Res<(Option<Vec<Option<f64>>>, Option<Vec<Option<f64>>>)> {
    let mut cur = at;
    let mut zs = None;
    let mut ms = None;
    if z {
        if cur + 16 + 8 * n > end {
            return Err(());
        }
        zs = Some(values_at(b, cur + 16, n)?);
        cur += 16 + 8 * n;
    }
    // an M type whose record ends without its M values has none (some writers leave them out)
    if m || (z && end - cur >= 16 + 8 * n) {
        if cur + 16 + 8 * n <= end {
            ms = Some(values_at(b, cur + 16, n)?);
        } else if z {
            return Err(());
        }
    }
    Ok((zs, ms))
}

/// The vertices from `at`, `n` of them, each with its height when `zs` gives one.
fn vertices_at(b: &[u8], at: i64, n: i64, zs: Option<&[Option<f64>]>) -> Res<Vec<Pt>> {
    let mut out = Vec::new();
    for i in 0..n {
        let x = f64le(b, at + 16 * i)?;
        let y = f64le(b, at + 16 * i + 8)?;
        let z = zs.and_then(|z| z.get(i as usize).copied().flatten());
        out.push(Pt { x, y, z });
    }
    Ok(out)
}

/// A record's M value: the one its vertices all share, else None. `varying` is set when they differ.
fn measure_of(ms: Option<&[Option<f64>]>) -> (Option<f64>, bool) {
    let mut first: Option<f64> = None;
    let mut varying = false;
    for x in ms.unwrap_or(&[]) {
        let Some(x) = *x else { continue };
        match first {
            None => first = Some(x),
            Some(f) => {
                if x != f {
                    varying = true;
                }
            }
        }
    }
    (if varying { None } else { first }, varying)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Status {
    Null,
    Read,
    Empty,
    Unknown,
}

/// One record as read: its feature, what it is, its M value, and the parts left out.
struct RecordRead {
    status: Status,
    geom: Option<Geom>,
    /// MultiPatch triangles, nine numbers a face
    faces: Option<Vec<[f64; 9]>>,
    measure: Option<f64>,
    varying: bool,
    /// parts too short to draw, or with a position that is not a number, dropped
    short_parts: usize,
}

fn none(status: Status) -> RecordRead {
    RecordRead { status, geom: None, faces: None, measure: None, varying: false, short_parts: 0 }
}

/// The record at `c`, its content `len` bytes long. Err when its parts or points run past it.
fn read_record(b: &[u8], c: i64, len: i64) -> Res<RecordRead> {
    let end = c + len;
    let need = |at: i64, n: i64| -> Res<()> {
        if n < 0 || at < c || at + n > end {
            Err(())
        } else {
            Ok(())
        }
    };
    let typ = i32le(b, c)?;
    if typ == 0 {
        return Ok(none(Status::Null));
    }

    // a point: X and Y, then Z (a PointZ) and M (a PointM, or a PointZ's M when the record holds it)
    if matches!(typ, 1 | 11 | 21) {
        need(c + 4, 16)?;
        let mut p = Pt { x: f64le(b, c + 4)?, y: f64le(b, c + 12)?, z: None };
        if typ == 11 && len >= 28 {
            if let Some(z) = stored_value(f64le(b, c + 20)?) {
                p.z = Some(z);
            }
        }
        let m_at = if typ == 21 {
            c + 20
        } else if typ == 11 {
            c + 28
        } else {
            -1
        };
        let m = if m_at >= 0 && m_at + 8 <= end { stored_value(f64le(b, m_at)?) } else { None };
        if !finite(&p) {
            return Ok(none(Status::Empty));
        }
        return Ok(RecordRead { status: Status::Read, geom: Some(Geom::Point(vec![p])), faces: None, measure: m, varying: false, short_parts: 0 });
    }

    // a multipoint, with its Z and M after the points
    if matches!(typ, 8 | 18 | 28) {
        need(c + 36, 4)?;
        let n = i32le(b, c + 36)? as i64;
        need(c + 40, 16 * n)?;
        let (zs, ms) = tail_at(b, c + 40 + 16 * n, n, end, typ == 18, typ == 28)?;
        let points: Vec<Pt> = vertices_at(b, c + 40, n, zs.as_deref())?.into_iter().filter(finite).collect();
        let (value, varying) = measure_of(ms.as_deref());
        let short_parts = (n as usize).wrapping_sub(points.len());
        if points.is_empty() {
            return Ok(RecordRead { status: Status::Empty, geom: None, faces: None, measure: None, varying: false, short_parts });
        }
        return Ok(RecordRead { status: Status::Read, geom: Some(Geom::Point(points)), faces: None, measure: value, varying, short_parts });
    }

    // lines, polygons and MultiPatch: parts, then points, then (for the Z and M types) their values
    if matches!(typ, 3 | 13 | 23 | 5 | 15 | 25 | 31) {
        need(c + 36, 8)?;
        let n_parts = i32le(b, c + 36)? as i64;
        let n = i32le(b, c + 40)? as i64;
        if n_parts < 0 || n < 0 {
            return Err(());
        }
        let parts_at = c + 44;
        let kinds_at = parts_at + 4 * n_parts;
        let first = if typ == 31 { kinds_at + 4 * n_parts } else { kinds_at };
        need(parts_at, 4 * n_parts)?;
        if typ == 31 {
            need(kinds_at, 4 * n_parts)?;
        }
        need(first, 16 * n)?;
        let is_z = matches!(typ, 13 | 15 | 31);
        let is_m = matches!(typ, 23 | 25);
        let (zs, ms) = tail_at(b, first + 16 * n, n, end, is_z, is_m)?;
        let (value, varying) = measure_of(ms.as_deref());
        let all = vertices_at(b, first, n, zs.as_deref())?;
        let mut starts: Vec<i64> = Vec::new();
        for p in 0..n_parts {
            starts.push(i32le(b, parts_at + 4 * p)? as i64);
        }
        let mut parts: Vec<Vec<Pt>> = Vec::new();
        for p in 0..starts.len() {
            let from = starts[p];
            let to = if p + 1 < starts.len() { starts[p + 1] } else { n };
            if from < 0 || to > n || to < from {
                return Err(());
            }
            parts.push(all[from as usize..to as usize].to_vec());
        }

        if typ == 31 {
            let mut kinds: Vec<i64> = Vec::new();
            for p in 0..n_parts {
                kinds.push(i32le(b, kinds_at + 4 * p)? as i64);
            }
            let (faces, short) = patch_faces(&parts, &kinds);
            return Ok(RecordRead {
                status: if faces.is_empty() { Status::Empty } else { Status::Read },
                geom: None,
                faces: Some(faces),
                measure: value,
                varying,
                short_parts: short,
            });
        }

        if matches!(typ, 3 | 13 | 23) {
            let mut short = 0usize;
            let lines: Vec<Vec<Pt>> = parts
                .into_iter()
                .filter(|p| {
                    let ok = p.len() >= 2 && p.iter().all(finite);
                    if !ok {
                        short += 1;
                    }
                    ok
                })
                .collect();
            if lines.is_empty() {
                return Ok(RecordRead { status: Status::Empty, geom: None, faces: None, measure: None, varying: false, short_parts: short });
            }
            return Ok(RecordRead { status: Status::Read, geom: Some(Geom::Line(lines)), faces: None, measure: value, varying, short_parts: short });
        }

        let mut short = 0usize;
        let rings: Vec<Vec<Pt>> = parts
            .into_iter()
            .filter(|p| {
                let closed = if p.len() > 1 && p[0].x == p[p.len() - 1].x && p[0].y == p[p.len() - 1].y { p.len() - 1 } else { p.len() };
                let ok = closed >= 3 && p.iter().all(finite);
                if !ok {
                    short += 1;
                }
                ok
            })
            .collect();
        let polygons = if rings.is_empty() { Vec::new() } else { rings_to_polygons(rings) };
        if polygons.is_empty() {
            return Ok(RecordRead { status: Status::Empty, geom: None, faces: None, measure: None, varying: false, short_parts: short });
        }
        return Ok(RecordRead { status: Status::Read, geom: Some(Geom::Polygon(polygons)), faces: None, measure: value, varying, short_parts: short });
    }

    Ok(none(Status::Unknown))
}

// ---- MultiPatch -------------------------------------------------------------------------------

type Corner = [f64; 3];

fn corner(p: &Pt) -> Corner {
    [p.x, p.y, p.z.unwrap_or(0.0)]
}

fn cross(p: Corner, q: Corner) -> Corner {
    [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
}

fn dot(p: Corner, q: Corner) -> f64 {
    p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
}

/// One face, unless two of its corners are equal (then it is left out).
fn add_face(faces: &mut Vec<[f64; 9]>, a: &Pt, b: &Pt, c: &Pt) {
    let (aa, bb, cc) = (corner(a), corner(b), corner(c));
    let same = |p: Corner, q: Corner| p[0] == q[0] && p[1] == q[1] && p[2] == q[2];
    if same(aa, bb) || same(bb, cc) || same(aa, cc) {
        return;
    }
    faces.push([aa[0], aa[1], aa[2], bb[0], bb[1], bb[2], cc[0], cc[1], cc[2]]);
}

/// A MultiPatch's parts as triangles. Triangle strips alternate their winding as they run, fans turn about their
/// first corner, and a ring (an outer ring, or a first ring or a ring alone, with the inner rings after it as its
/// holes) is triangulated in its own plane by earcut. Returns the faces and how many parts were too short to hold one.
fn patch_faces(parts: &[Vec<Pt>], kinds: &[i64]) -> (Vec<[f64; 9]>, usize) {
    let mut faces: Vec<[f64; 9]> = Vec::new();
    let mut short = 0usize;
    let mut group: Option<(Vec<Pt>, Vec<Vec<Pt>>)> = None;
    fn flush(group: &mut Option<(Vec<Pt>, Vec<Vec<Pt>>)>, faces: &mut Vec<[f64; 9]>, short: &mut usize) {
        if let Some((outer, holes)) = group.take() {
            if !triangulate_ring(&outer, &holes, faces) {
                *short += 1;
            }
        }
    }
    for (p, pts) in parts.iter().enumerate() {
        let kind = kinds.get(p).copied();
        match kind {
            Some(0) => {
                if pts.len() < 3 {
                    short += 1;
                }
                let mut i = 0usize;
                while i + 2 < pts.len() {
                    if i % 2 == 0 {
                        add_face(&mut faces, &pts[i], &pts[i + 1], &pts[i + 2]);
                    } else {
                        add_face(&mut faces, &pts[i + 1], &pts[i], &pts[i + 2]);
                    }
                    i += 1;
                }
            }
            Some(1) => {
                if pts.len() < 3 {
                    short += 1;
                }
                let mut i = 1usize;
                while i + 1 < pts.len() {
                    add_face(&mut faces, &pts[0], &pts[i], &pts[i + 1]);
                    i += 1;
                }
            }
            Some(3) if group.is_some() => {
                if let Some(g) = group.as_mut() {
                    g.1.push(pts.clone());
                }
            }
            _ => {
                // outer rings (2), first rings (4) and rings alone (5) start a group; an inner ring with no outer before it stands as one
                flush(&mut group, &mut faces, &mut short);
                group = Some((pts.clone(), Vec::new()));
            }
        }
    }
    flush(&mut group, &mut faces, &mut short);
    (faces, short)
}

/// Triangles of an outer ring with its holes, in the ring's plane, wound as the outer ring's normal says. False when
/// there is no such ring.
fn triangulate_ring(outer: &[Pt], holes: &[Vec<Pt>], faces: &mut Vec<[f64; 9]>) -> bool {
    let open = |r: &[Pt]| -> usize {
        if r.len() > 1 && r[0].x == r[r.len() - 1].x && r[0].y == r[r.len() - 1].y && r[0].z == r[r.len() - 1].z {
            r.len() - 1
        } else {
            r.len()
        }
    };
    let o = &outer[..open(outer)];
    if o.len() < 3 {
        return false;
    }
    let kept: Vec<&[Pt]> = holes.iter().map(|h| &h[..open(h.as_slice())]).filter(|h| h.len() >= 3).collect();
    // the Newell normal of the outer ring
    let (mut nx, mut ny, mut nz) = (0.0f64, 0.0f64, 0.0f64);
    for i in 0..o.len() {
        let a = o[i];
        let b = o[(i + 1) % o.len()];
        let az = a.z.unwrap_or(0.0);
        let bz = b.z.unwrap_or(0.0);
        nx += (a.y - b.y) * (az + bz);
        ny += (az - bz) * (a.x + b.x);
        nz += (a.x - b.x) * (a.y + b.y);
    }
    let len = js::hypot3(nx, ny, nz);
    if len == 0.0 {
        return false;
    }
    let n: Corner = [nx / len, ny / len, nz / len];
    let helper: Corner = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let uc = cross(n, helper);
    let ul = js::hypot3(uc[0], uc[1], uc[2]);
    let u: Corner = [uc[0] / ul, uc[1] / ul, uc[2] / ul];
    let v = cross(n, u);
    let mut all: Vec<Pt> = o.to_vec();
    let mut flat: Vec<f64> = Vec::new();
    for p in o {
        let c = corner(p);
        flat.push(dot(c, u));
        flat.push(dot(c, v));
    }
    let mut hole_at: Vec<usize> = Vec::new();
    for h in &kept {
        hole_at.push(all.len());
        for p in h.iter() {
            all.push(*p);
            let c = corner(p);
            flat.push(dot(c, u));
            flat.push(dot(c, v));
        }
    }
    let tris = earcut(&flat, &hole_at, 2);
    let mut t = 0usize;
    while t < tris.len() {
        let (Some(a), Some(mut b), Some(mut c)) = (all.get(tris[t]), all.get(tris[t + 1]), all.get(tris[t + 2])) else {
            t += 3;
            continue;
        };
        let (aa, bb, cc) = (corner(a), corner(b), corner(c));
        let normal = cross([bb[0] - aa[0], bb[1] - aa[1], bb[2] - aa[2]], [cc[0] - aa[0], cc[1] - aa[1], cc[2] - aa[2]]);
        if dot(normal, n) < 0.0 {
            std::mem::swap(&mut b, &mut c);
        }
        add_face(faces, a, b, c);
        t += 3;
    }
    true
}

/// Twice-area sign helper used for the ring orientation tests.
fn inside(p: &Pt, ring: &[Pt]) -> bool {
    let mut hit = false;
    let n = ring.len();
    for i in 0..n {
        let j = (i + n - 1) % n;
        let a = ring[i];
        let b = ring[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            hit = !hit;
        }
    }
    hit
}

struct Ring {
    points: Vec<Pt>,
    area: f64,
}

struct Outline {
    outer: Vec<Pt>,
    size: f64,
    holes: Vec<Vec<Pt>>,
}

/// A polygon's rings as outlines with their holes: clockwise rings are outlines and anticlockwise ones holes (the
/// shapefile rule), each hole going to the smallest outline holding it. A file that winds them the other way round
/// (no clockwise ring) is read with the windings swapped. The closing point a ring repeats is left off.
fn rings_to_polygons(parts: Vec<Vec<Pt>>) -> Vec<Polygon> {
    let rings: Vec<Ring> = parts
        .into_iter()
        .map(|r| {
            if r.len() > 1 && r[0].x == r[r.len() - 1].x && r[0].y == r[r.len() - 1].y {
                let mut r = r;
                r.pop();
                r
            } else {
                r
            }
        })
        .filter(|r| r.len() >= 3)
        .map(|points| {
            let area = crate::geo::area2(&points);
            Ring { points, area }
        })
        .collect();
    if rings.is_empty() {
        return Vec::new();
    }
    let flip = !rings.iter().any(|r| r.area < 0.0);
    let is_outline = |area: f64| if flip { area > 0.0 } else { area < 0.0 };
    let mut outers: Vec<Outline> = rings
        .iter()
        .filter(|r| is_outline(r.area))
        .map(|r| Outline { outer: r.points.clone(), size: r.area.abs(), holes: Vec::new() })
        .collect();
    for r in &rings {
        if is_outline(r.area) {
            continue;
        }
        // the owner: the smallest outline holding the hole's first corner (ties keep the first, as a stable sort does)
        let mut candidates: Vec<usize> = (0..outers.len()).filter(|&i| inside(&r.points[0], &outers[i].outer)).collect();
        candidates.sort_by(|&a, &b| {
            let d = outers[a].size - outers[b].size;
            if d < 0.0 {
                std::cmp::Ordering::Less
            } else if d > 0.0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        match candidates.first() {
            // a hole in no outline is an outline of its own
            Some(&owner) => outers[owner].holes.push(r.points.clone()),
            None => outers.push(Outline { outer: r.points.clone(), size: r.area.abs(), holes: Vec::new() }),
        }
    }
    outers.into_iter().map(|o| Polygon { outer: o.outer, holes: o.holes }).collect()
}

// ---- .shp ---------------------------------------------------------------------------------------

/// What the .shp reader found, record by record and in all.
pub struct ShpRead {
    pub features: Vec<Option<Geom>>,
    /// records of types this reader doesn't know
    pub skipped: usize,
    /// MultiPatch records as triangles, for the feature at `feature`
    pub patches: Vec<Patch>,
    /// each record's content offset and length in bytes, as the .shx index should give them
    pub records: Vec<(usize, usize)>,
    /// per feature, the M value its vertices all share (None when none, or when they differ)
    pub measures: Vec<Option<f64>>,
    /// records with nothing to draw, not counted as skipped
    pub empty: usize,
    /// records whose parts run past their own length: skipped, the read going on
    pub damaged: usize,
    /// shapes whose M values differ along them
    pub varying_m: usize,
    /// parts too short to draw, dropped
    pub short_parts: usize,
    /// shapes with a Z value read
    pub z_shapes: usize,
}

fn has_height(g: &Geom) -> bool {
    match g {
        Geom::Point(points) => points.iter().any(|p| p.z.is_some()),
        Geom::Line(parts) => parts.iter().any(|p| p.iter().any(|q| q.z.is_some())),
        Geom::Polygon(polys) => polys.iter().any(|p| p.outer.iter().any(|q| q.z.is_some())),
    }
}

/// The geometry of a .shp file, a feature per record. Err when it is not a shapefile at all.
pub fn parse_shp(b: &[u8]) -> Result<ShpRead, String> {
    if b.len() < 100 || i32be(b, 0).map_err(|_| String::new())? != 9994 {
        return Err("this isn't a shapefile: its .shp has no shapefile header".into());
    }
    let len = b.len() as i64;
    let raw = i32be(b, 24).unwrap_or(0) as i64 * 2;
    let end = len.min(if raw == 0 { len } else { raw });
    let mut out = ShpRead {
        features: Vec::new(),
        skipped: 0,
        patches: Vec::new(),
        records: Vec::new(),
        measures: Vec::new(),
        empty: 0,
        damaged: 0,
        varying_m: 0,
        short_parts: 0,
        z_shapes: 0,
    };
    let mut at: i64 = 100;
    while at + 12 <= end {
        let length = i32be(b, at + 4).unwrap_or(0) as i64 * 2;
        let c = at + 8;
        at = c + length;
        if length < 4 || at > len {
            break;
        }
        out.records.push(((c - 8) as usize, length as usize));
        // every record holds a feature slot, so a feature's index is its record's, and its table row's
        let index = out.features.len();
        let rec = match read_record(b, c, length) {
            Ok(r) => r,
            Err(()) => {
                out.damaged += 1;
                out.features.push(None);
                out.measures.push(None);
                continue;
            }
        };
        out.short_parts += rec.short_parts;
        match rec.status {
            Status::Unknown => out.skipped += 1,
            Status::Empty => out.empty += 1,
            _ => {}
        }
        if rec.varying {
            out.varying_m += 1;
        }
        if let Some(faces) = rec.faces.as_ref().filter(|f| !f.is_empty()) {
            out.patches.push(Patch { feature: index, faces: faces.clone() });
        }
        if let Some(g) = rec.geom.as_ref() {
            if has_height(g) {
                out.z_shapes += 1;
            }
        }
        out.features.push(rec.geom);
        out.measures.push(rec.measure);
    }
    Ok(out)
}

/// What a .shx index says against the records the .shp holds: notes for the import (a damaged set, say).
pub fn check_index(shx: &[u8], records: &[(usize, usize)]) -> Vec<String> {
    if shx.len() < 100 {
        return vec!["the .shx is too short to be an index, so it was not checked".into()];
    }
    if i32be(shx, 0).unwrap_or(0) != 9994 {
        return vec!["the .shx has no shapefile header, so it was not checked".into()];
    }
    let count = (shx.len() - 100) / 8;
    let mut differ = 0usize;
    let mut first = String::new();
    for i in 0..count.min(records.len()) {
        let offset = i32be(shx, 100 + 8 * i as i64).unwrap_or(0) as i64 * 2;
        let length = i32be(shx, 104 + 8 * i as i64).unwrap_or(0) as i64 * 2;
        let (r_offset, r_length) = records[i];
        if offset != r_offset as i64 || length != r_length as i64 {
            differ += 1;
            if first.is_empty() {
                first = format!(
                    "record {} is at {} ({} bytes) in the .shx but at {} ({} bytes) in the .shp",
                    i + 1,
                    js::num_to_string(offset as f64),
                    js::num_to_string(length as f64),
                    r_offset,
                    r_length
                );
            }
        }
    }
    let mut notes = Vec::new();
    if count != records.len() {
        notes.push(format!(
            "the .shx lists {} records and the .shp holds {} (a damaged set?)",
            jsx::locale(count as u64),
            jsx::locale(records.len() as u64)
        ));
    }
    if differ > 0 {
        notes.push(format!("{} index entries disagree with the .shp (a damaged set?): {first}", jsx::locale(differ as u64)));
    }
    notes
}

// ---- .dbf ---------------------------------------------------------------------------------------

/// A .dbt or .fpt memo file beside a .dbf: its bytes, and whether it is a .dbt (else a .fpt).
pub struct MemoFile<'a> {
    pub bytes: &'a [u8],
    pub dbt: bool,
}

/// What the .dbf reader found.
pub struct DbfRead {
    pub fields: Vec<Field>,
    pub rows: Vec<Vec<Value>>,
    /// the first header byte
    pub version: u8,
    /// the code page the language driver byte names, or "" when Rodeo doesn't read it
    pub code_page: String,
    /// the memo fields in the table, and the memo values read from the memo file
    pub memo_fields: usize,
    pub memo_read: usize,
}

/// The decoders a .dbf's text may be read with: the four TextDecoders and worksheet's decodeText.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Dec {
    Utf8,
    Win1252,
    Win1250,
    Macintosh,
    Text,
}

fn decode_with(d: Dec, b: &[u8]) -> String {
    match d {
        Dec::Utf8 => js::decode_utf8(b),
        Dec::Win1252 => rodeo_format::text::decode_latin1(b),
        Dec::Win1250 => jsx::decode_windows_1250(b),
        Dec::Macintosh => jsx::decode_macintosh(b),
        Dec::Text => decode_text(b),
    }
}

/// The text decoder a .cpg names, or None to tell UTF-8 from Windows-1252 value by value.
fn decoder_for(cpg: Option<&str>) -> Option<Dec> {
    let c = js::trim(cpg.unwrap_or("")).to_uppercase();
    if c.contains("UTF-8") || c.contains("UTF8") || c.contains("65001") {
        Some(Dec::Utf8)
    } else if c.contains("1252") || c.contains("8859-1") || c.contains("88591") || c.contains("LATIN") {
        Some(Dec::Win1252)
    } else {
        None
    }
}

/// The code page a language driver byte names, or "" (none others are guessed).
fn code_page_of(ldid: u8) -> &'static str {
    match ldid {
        0x03 | 0x57 | 0x58 => "windows-1252",
        0xc8 => "windows-1250",
        0x04 => "macintosh",
        _ => "",
    }
}

fn decoder_for_language(ldid: u8) -> Option<Dec> {
    match code_page_of(ldid) {
        "" => None,
        "windows-1252" => Some(Dec::Win1252),
        "windows-1250" => Some(Dec::Win1250),
        _ => Some(Dec::Macintosh),
    }
}

/// The type and decimals a dBase or Visual FoxPro letter reads as. The field's width stays the file's.
fn read_as(letter: &str, width: u8, decimals: u8) -> (String, f64) {
    if letter == "I" || letter == "+" {
        return ("N".into(), 0.0);
    }
    if letter == "O" || (letter == "B" && width == 8) {
        return ("N".into(), 8.0);
    }
    if letter == "T" {
        return ("C".into(), 0.0);
    }
    (letter.to_string(), decimals as f64)
}

/// The memo block a memo field names: ASCII digits in a 10-byte field (dBase), a 4-byte number (Visual FoxPro), else none.
fn memo_block_of(raw: &[u8]) -> Option<f64> {
    if raw.len() == 10 {
        let text = latin1(raw);
        let t = js::trim(&text);
        if !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit()) {
            return Some(js::to_number(t));
        }
        return None;
    }
    if raw.len() == 4 {
        return Some(u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as f64);
    }
    None
}

/// The memo's trailing NUL bytes taken off.
fn trim_nuls(b: &[u8]) -> &[u8] {
    let mut end = b.len();
    while end > 0 && b[end - 1] == 0 {
        end -= 1;
    }
    &b[..end]
}

/// The text of a memo block (see read.ts's memoText). Where the memo file is too short to hold the header a block
/// is read from, there is no text (None), where read.ts would throw a RangeError.
fn memo_text(memo: &MemoFile, block: f64, dbase4: bool, decode: Dec) -> Option<String> {
    let b = memo.bytes;
    let n = b.len() as i64;
    if !memo.dbt {
        if n < 8 {
            return None;
        }
        let size = match u16be(b, 6).ok()? {
            0 => 64.0,
            s => s as f64,
        };
        let at = block * size;
        if at + 8.0 > n as f64 {
            return None;
        }
        let at = at as i64;
        if u32be(b, at).ok()? != 1 {
            return None;
        }
        let len = u32be(b, at + 4).ok()? as f64;
        let start = (at + 8) as f64;
        let end = (n as f64).min((at + 8) as f64 + len);
        return Some(decode_with(decode, trim_nuls(js::subarray(b, start, end))));
    }
    let size = if dbase4 {
        if n < 22 {
            return None;
        }
        match u16le(b, 20).ok()? {
            0 => 512.0,
            s => s as f64,
        }
    } else {
        512.0
    };
    let at = block * size;
    if at >= n as f64 {
        return None;
    }
    let at = at as i64;
    if dbase4 {
        if at + 8 > n {
            return None;
        }
        let len = u32le(b, at + 4).ok()? as f64;
        let start = (n as f64).min((at + 8) as f64);
        let end = (n as f64).min(((at + 8) as f64).max(at as f64 + len));
        return Some(decode_with(decode, js::subarray(b, start, end)));
    }
    let mut end = at;
    while end < n && b[end as usize] != 0x1a {
        end += 1;
    }
    Some(decode_with(decode, trim_nuls(&b[at as usize..end as usize])))
}

/// The memo text of a memo field's raw bytes: its block's text, or Null.
fn memo_value(raw: &[u8], memo: Option<&MemoFile>, dbase4: bool, decode: Dec, read: &mut usize) -> Value {
    let Some(block) = memo_block_of(raw) else { return Value::Null };
    if block == 0.0 {
        return Value::Null;
    }
    let Some(memo) = memo else { return Value::Null };
    let Some(text) = memo_text(memo, block, dbase4, decode) else { return Value::Null };
    *read += 1;
    if text.is_empty() {
        Value::Null
    } else {
        Value::Str(text)
    }
}

/// The text of a letter from a byte, as String.fromCharCode(b).toUpperCase() gives it.
fn upper_latin1(b: u8) -> String {
    char::from(b).to_uppercase().collect()
}

/// The table of a .dbf: its fields, each row's values, the dBase version byte, the code page, and the memo values read.
pub fn parse_dbf(bytes: &[u8], cpg: Option<&str>, memo: Option<&MemoFile>) -> Result<DbfRead, String> {
    if bytes.len() < 33 {
        return Err("its .dbf is too short to be a dBase table".into());
    }
    let count = u32le(bytes, 4).unwrap_or(0) as u64;
    let header_size = u16le(bytes, 8).unwrap_or(0) as usize;
    let record_size = u16le(bytes, 10).unwrap_or(0) as u64;
    let version = bytes[0];
    let ldid = bytes[29];
    let mut fields: Vec<Field> = Vec::new();
    let mut letters: Vec<String> = Vec::new();
    // which fields hold a memo's block number (a B field of eight bytes is a double instead)
    let mut memo_flags: Vec<bool> = Vec::new();
    let limit = header_size.min(bytes.len());
    let mut at = 32usize;
    while at + 32 <= limit && bytes[at] != 0x0d {
        let raw = &bytes[at..at + 11];
        let nul = raw.iter().position(|&c| c == 0);
        let letter = upper_latin1(bytes[at + 11]);
        let width = bytes[at + 16];
        let (kind, decimals) = read_as(&letter, width, bytes[at + 17]);
        let name_end = at + nul.unwrap_or(11);
        let name = js::trim(&latin1(&bytes[at..name_end])).to_string();
        memo_flags.push(letter == "M" || letter == "G" || letter == "P" || (letter == "B" && width != 8));
        fields.push(Field { name: Value::Str(name), kind, length: width as f64, decimals });
        letters.push(letter);
        at += 32;
    }
    let decode = decoder_for(cpg).or_else(|| decoder_for_language(ldid)).unwrap_or(Dec::Text);
    let dbase4 = version == 0x8b;
    let memo_fields = memo_flags.iter().filter(|&&m| m).count();
    let mut memo_read = 0usize;
    let mut rows: Vec<Vec<Value>> = Vec::new();
    for r in 0..count {
        let start = header_size as u64 + r * record_size;
        // a record of no bytes (a size of 0) would never run out of data, so the table ends there
        if record_size == 0 || start + record_size > bytes.len() as u64 {
            break;
        }
        let mut at = start as usize + 1;
        let mut row: Vec<Value> = Vec::new();
        for (col, f) in fields.iter().enumerate() {
            let letter = letters[col].as_str();
            let flen = f.length as usize;
            let s = at.min(bytes.len());
            let e = (at + flen).min(bytes.len());
            let raw = &bytes[s..e];
            at += flen;
            let cell = match letter {
                "I" | "+" => {
                    if raw.len() >= 4 {
                        Value::Num(i32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as f64)
                    } else {
                        Value::Null
                    }
                }
                "O" => {
                    if raw.len() >= 8 {
                        let v = f64le(raw, 0).unwrap_or(f64::NAN);
                        if v.is_finite() {
                            Value::Num(v)
                        } else {
                            Value::Null
                        }
                    } else {
                        Value::Null
                    }
                }
                "T" => {
                    // a Visual FoxPro datetime: a Julian day number, then milliseconds since midnight
                    if raw.len() < 8 {
                        Value::Null
                    } else {
                        let day = i32le(raw, 0).unwrap_or(0);
                        let ms = i32le(raw, 4).unwrap_or(0);
                        if day == 0 && ms == 0 {
                            Value::Null
                        } else {
                            let t = (day as f64 - 2440588.0) * 86400000.0 + ms as f64;
                            Value::Str(jsx::iso_datetime_text(t)?)
                        }
                    }
                }
                "N" | "F" => {
                    let text = latin1(raw);
                    let t = js::trim(&text);
                    let n = js::to_number(t);
                    if t.is_empty() || !n.is_finite() {
                        Value::Null
                    } else {
                        Value::Num(n)
                    }
                }
                "L" => {
                    let ch = raw.first().copied().unwrap_or(0x3f).to_ascii_uppercase();
                    match ch {
                        b'Y' | b'T' => Value::Bool(true),
                        b'N' | b'F' => Value::Bool(false),
                        _ => Value::Null,
                    }
                }
                "D" => {
                    let text = latin1(raw);
                    let t = js::trim(&text);
                    if t.bytes().all(|c| c == b'0') {
                        Value::Null
                    } else if t.len() == 8 && t.bytes().all(|c| c.is_ascii_digit()) {
                        Value::Str(format!("{}-{}-{}", &t[0..4], &t[4..6], &t[6..8]))
                    } else {
                        Value::Str(t.to_string())
                    }
                }
                "B" => {
                    if raw.len() == 8 {
                        let v = f64le(raw, 0).unwrap_or(f64::NAN);
                        if v.is_finite() {
                            Value::Num(v)
                        } else {
                            Value::Null
                        }
                    } else {
                        memo_value(raw, memo, dbase4, decode, &mut memo_read)
                    }
                }
                "M" | "G" | "P" => memo_value(raw, memo, dbase4, decode, &mut memo_read),
                _ => {
                    let mut end = raw.len();
                    while end > 0 && (raw[end - 1] == 0x20 || raw[end - 1] == 0) {
                        end -= 1;
                    }
                    let t = decode_with(decode, &raw[..end]);
                    if t.is_empty() {
                        Value::Null
                    } else {
                        Value::Str(t)
                    }
                }
            };
            row.push(cell);
        }
        rows.push(row);
    }
    Ok(DbfRead { fields, rows, version, code_page: code_page_of(ldid).to_string(), memo_fields, memo_read })
}

// ---- .prj ---------------------------------------------------------------------------------------

/// The byte at `i` of a string, if it is there.
fn byte_at(t: &str, i: usize) -> Option<u8> {
    t.as_bytes().get(i).copied()
}

/// Where the whitespace (as \s takes it) from byte `i` of `t` ends.
fn skip_ws(t: &str, i: usize) -> usize {
    let mut j = i;
    while j < t.len() {
        let c = t[j..].chars().next().unwrap_or('\0');
        if !js::is_space(c) {
            break;
        }
        j += c.len_utf8();
    }
    j
}

/// Whether `t` at `i` starts with `word`, ignoring ASCII case.
fn ci_at(t: &str, i: usize, word: &str) -> bool {
    let b = t.as_bytes();
    i + word.len() <= b.len() && b[i..i + word.len()].eq_ignore_ascii_case(word.as_bytes())
}

/// The quoted text after `[` (with white space round each), from byte `p` of `t`: `\s*\[\s*"([^"]*)"`, as its capture.
fn quoted_after(t: &str, p: usize) -> Option<String> {
    let p = skip_ws(t, p);
    if byte_at(t, p) != Some(b'[') {
        return None;
    }
    let p = skip_ws(t, p + 1);
    if byte_at(t, p) != Some(b'"') {
        return None;
    }
    let close = t[p + 1..].find('"')?;
    Some(t[p + 1..p + 1 + close].to_string())
}

/// The first match of /(?:A|B…)\s*\[\s*"([^"]*)"/i in `t`: the captured text.
fn first_keyword(t: &str, words: &[&str]) -> Option<String> {
    for i in 0..t.len() {
        if !t.is_char_boundary(i) {
            continue;
        }
        for w in words {
            if ci_at(t, i, w) {
                if let Some(s) = quoted_after(t, i + w.len()) {
                    return Some(s);
                }
            }
        }
    }
    None
}

/// The matches of /(?:UNIT|LENGTHUNIT)\s*\[\s*"([^"]*)"\s*,\s*([0-9.eE+-]+)/g in `t`, as (name, number) text.
fn unit_matches(t: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < t.len() {
        if !t.is_char_boundary(i) {
            i += 1;
            continue;
        }
        let after_word = if t[i..].starts_with("UNIT") {
            Some(i + 4)
        } else if t[i..].starts_with("LENGTHUNIT") {
            Some(i + 10)
        } else {
            None
        };
        if let Some(p) = after_word.and_then(|p| unit_rest(t, p)) {
            let (name, num, end) = p;
            out.push((name, num));
            i = end;
            continue;
        }
        i += 1;
    }
    out
}

/// The rest of a unit pattern after its keyword, from byte `p`: `\s*\[\s*"([^"]*)"\s*,\s*([0-9.eE+-]+)`.
fn unit_rest(t: &str, p: usize) -> Option<(String, String, usize)> {
    let p = skip_ws(t, p);
    if byte_at(t, p) != Some(b'[') {
        return None;
    }
    let p = skip_ws(t, p + 1);
    if byte_at(t, p) != Some(b'"') {
        return None;
    }
    let close = t[p + 1..].find('"')? + p + 1;
    let name = t[p + 1..close].to_string();
    let p = skip_ws(t, close + 1);
    if byte_at(t, p) != Some(b',') {
        return None;
    }
    let p = skip_ws(t, p + 1);
    let num_end = t.as_bytes()[p..].iter().position(|c| !(c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E' | b'+' | b'-'))).map_or(t.len(), |k| p + k);
    if num_end == p {
        return None;
    }
    Some((name, t[p..num_end].to_string(), num_end))
}

/// The EPSG codes: /(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?/gi, the digits of each in order.
fn epsg_codes(t: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < t.len() {
        if !t.is_char_boundary(i) {
            i += 1;
            continue;
        }
        let start = if ci_at(t, i, "AUTHORITY") {
            Some(i + 9)
        } else if ci_at(t, i, "ID") {
            Some(i + 2)
        } else {
            None
        };
        if let Some(found) = start.and_then(|p| epsg_rest(t, p)) {
            let (digits, end) = found;
            out.push(digits);
            i = end;
            continue;
        }
        i += 1;
    }
    out
}

fn epsg_rest(t: &str, p: usize) -> Option<(String, usize)> {
    let p = skip_ws(t, p);
    if byte_at(t, p) != Some(b'[') {
        return None;
    }
    let p = skip_ws(t, p + 1);
    if byte_at(t, p) != Some(b'"') || !ci_at(t, p + 1, "EPSG") || byte_at(t, p + 5) != Some(b'"') {
        return None;
    }
    let p = skip_ws(t, p + 6);
    if byte_at(t, p) != Some(b',') {
        return None;
    }
    let mut p = skip_ws(t, p + 1);
    if byte_at(t, p) == Some(b'"') {
        p += 1;
    }
    let digits_end = t.as_bytes()[p..].iter().position(|c| !c.is_ascii_digit()).map_or(t.len(), |k| p + k);
    if digits_end == p {
        return None;
    }
    let digits = t[p..digits_end].to_string();
    let end = if byte_at(t, digits_end) == Some(b'"') { digits_end + 1 } else { digits_end };
    Some((digits, end))
}

/// What a .prj's well-known text says of the coordinate system (read.ts's parsePrj).
pub fn parse_prj(wkt: &str) -> Crs {
    let t = js::trim(wkt);
    // /^(\w+)\s*\[/: the head keyword and the bracket after it
    let head = {
        let b = t.as_bytes();
        let mut i = 0usize;
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
            i += 1;
        }
        if i == 0 {
            None
        } else {
            let j = skip_ws(t, i);
            if byte_at(t, j) == Some(b'[') {
                Some((t[..i].to_string(), j + 1))
            } else {
                None
            }
        }
    };
    let kind = head.as_ref().map(|(w, _)| w.to_uppercase()).unwrap_or_default();
    // /^\w+\s*\[\s*"([^"]*)"/
    let name = head
        .as_ref()
        .and_then(|(_, p)| {
            let p = skip_ws(t, *p);
            if byte_at(t, p) == Some(b'"') {
                t[p + 1..].find('"').map(|k| t[p + 1..p + 1 + k].to_string())
            } else {
                None
            }
        })
        .unwrap_or_default();
    let geographic = matches!(kind.as_str(), "GEOGCS" | "GEOGCRS" | "GEODCRS");
    // the projected system's own unit is its last, after the geographic system's and the parameters
    let units = unit_matches(t);
    let last = units.last();
    let metres_per_unit = if geographic || last.is_none() {
        1.0
    } else {
        let x = js::to_number(&last.map(|l| l.1.clone()).unwrap_or_default());
        if x == 0.0 || x.is_nan() {
            1.0
        } else {
            x
        }
    };
    // `if (datum)` in read.ts: an empty name is no name
    let datum = first_keyword(t, &["DATUM", "DATUMENSEMBLE"]).filter(|d| !d.is_empty());
    let ellipsoid = first_keyword(t, &["SPHEROID", "ELLIPSOID"]).filter(|e| !e.is_empty());
    let codes = epsg_codes(t);
    let epsg = codes.last().map(|d| js::to_number(d));
    let unit_name = if geographic {
        "degree".to_string()
    } else {
        last.map(|l| l.0.clone()).unwrap_or_else(|| "metre".to_string())
    };
    Crs {
        name: name.replace('_', " "),
        geographic,
        metres_per_unit,
        unit_name,
        datum: datum.map(|d| d.replace('_', " ")),
        ellipsoid: ellipsoid.map(|e| e.replace('_', " ")),
        epsg,
    }
}

// ---- a set of files -----------------------------------------------------------------------------

/// The files of one read: their bytes borrowed from the caller, or taken out of a zip.
enum Source<'a> {
    Borrowed(&'a [u8]),
    Owned(Vec<u8>),
}

impl Source<'_> {
    fn bytes(&self) -> &[u8] {
        match self {
            Source::Borrowed(b) => b,
            Source::Owned(v) => v,
        }
    }
}

/// The name's stem and extension as /^(.*)\.([^./]+)$/ takes them (the stem with no line break in it).
fn stem_and_ext(name: &str) -> Option<(&str, &str)> {
    let dot = name.rfind('.')?;
    let ext = &name[dot + 1..];
    if ext.is_empty() || ext.contains('/') {
        return None;
    }
    let stem = &name[..dot];
    if stem.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    Some((stem, ext))
}

/// The shapefiles among the files picked (a zip's files as well), by name: each .shp with the .dbf, .shx, .prj, .cpg
/// and memo file (.dbt or .fpt) of the same name beside it, as read.ts's readShapefiles reads them. The sets come out
/// in the order their names are first met (the TypeScript sorts them by name).
pub fn read_shapefiles<'a>(files: &[(String, &'a [u8])]) -> Result<Vec<Shapefile>, String> {
    // the files, a zip's taken out (a later file of the same name replaces an earlier one, keeping its place)
    let mut names: Vec<String> = Vec::new();
    let mut sources: Vec<Source<'a>> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut put = |name: String, src: Source<'a>| {
        if let Some(&i) = index.get(&name) {
            sources[i] = src;
        } else {
            index.insert(name.clone(), names.len());
            names.push(name);
            sources.push(src);
        }
    };
    for (name, bytes) in files {
        if name.to_ascii_lowercase().ends_with(".zip") {
            let zip = unzip(bytes)?;
            let inner_names: Vec<String> = zip.names().iter().map(|s| s.to_string()).collect();
            for (i, inner) in inner_names.iter().enumerate() {
                // folders and macOS's resource forks aside
                if !inner.ends_with('/') && !(inner.starts_with("__MACOSX/") || inner.contains("/__MACOSX/")) {
                    let content = zip.read_at(i)?;
                    put(inner.clone(), Source::Owned(content));
                }
            }
        } else {
            put(name.clone(), Source::Borrowed(bytes));
        }
    }

    // a .shp and the files of the same name beside it, by the lower-case stem
    struct StemSet {
        stem: String,
        files: HashMap<String, usize>,
    }
    let mut sets: Vec<StemSet> = Vec::new();
    let mut by_key: HashMap<String, usize> = HashMap::new();
    for (k, name) in names.iter().enumerate() {
        let Some((stem, ext)) = stem_and_ext(name) else { continue };
        let key = stem.to_lowercase();
        let si = match by_key.get(&key) {
            Some(&i) => i,
            None => {
                sets.push(StemSet { stem: stem.to_string(), files: HashMap::new() });
                by_key.insert(key, sets.len() - 1);
                sets.len() - 1
            }
        };
        sets[si].files.insert(ext.to_lowercase(), k);
    }

    let mut out: Vec<Shapefile> = Vec::new();
    for set in &sets {
        let get = |ext: &str| set.files.get(ext).map(|&i| sources[i].bytes());
        let Some(shp) = get("shp") else { continue };
        let name = set.stem[set.stem.rfind('/').map_or(0, |i| i + 1)..].to_string();
        let read = parse_shp(shp)?;
        let mut notes: Vec<String> = Vec::new();
        match get("shx") {
            Some(shx) => notes.extend(check_index(shx, &read.records)),
            None => notes.push("no .shx beside the .shp, so the index was not checked".into()),
        }
        let cpg = get("cpg");
        let dbf = get("dbf");
        let memo_bytes = get("dbt").or_else(|| get("fpt"));
        let memo = memo_bytes.map(|bytes| MemoFile { bytes, dbt: set.files.contains_key("dbt") });
        let cpg_text = cpg.map(js::decode_utf8);
        let table = match dbf {
            Some(d) => Some(parse_dbf(d, cpg_text.as_deref(), memo.as_ref())?),
            None => None,
        };
        let (mut fields, mut rows, memo_fields, memo_read) = match table {
            Some(t) => (t.fields, t.rows, t.memo_fields, t.memo_read),
            None => (Vec::new(), Vec::new(), 0, 0),
        };
        if memo_fields > 0 {
            notes.push(match &memo {
                Some(m) => format!(
                    "{} memo values read from the {}",
                    jsx::locale(memo_read as u64),
                    if m.dbt { ".dbt" } else { ".fpt" }
                ),
                None => format!("{memo_fields} memo fields with no .dbt or .fpt beside the .dbf, so their text is not read"),
            });
        }
        // the M value of each shape, as a number field, when the shapes carry one
        if read.measures.iter().any(|m| m.is_some()) {
            let upper_m = fields.iter().any(|f| matches!(&f.name, Value::Str(s) if s.to_uppercase() == "M"));
            let m_name = if upper_m { "MEASURE" } else { "M" };
            let base = fields.len();
            fields.push(Field { name: Value::Str(m_name.into()), kind: "N".into(), length: 20.0, decimals: 8.0 });
            rows = read
                .features
                .iter()
                .enumerate()
                .map(|(i, _)| {
                    let mut row: Vec<Value> = match rows.get(i) {
                        Some(r) => r.clone(),
                        None => vec![Value::Null; base],
                    };
                    row.push(match read.measures[i] {
                        Some(m) => Value::Num(m),
                        None => Value::Null,
                    });
                    row
                })
                .collect();
            notes.push(format!(
                "M values read from the shapes as the field {m_name}{}",
                if read.varying_m > 0 {
                    format!("; {} shapes whose M changes along them have none", jsx::locale(read.varying_m as u64))
                } else {
                    String::new()
                }
            ));
        } else if read.varying_m > 0 {
            notes.push(format!("{} shapes have M values that change along them, so their M is dropped", jsx::locale(read.varying_m as u64)));
        }
        if read.z_shapes > 0 {
            notes.push(format!("{} Z shapes come in flat (heights read, not placed)", jsx::locale(read.z_shapes as u64)));
        }
        if read.damaged > 0 {
            notes.push(format!("{} records run past their own length, damaged, and were skipped", jsx::locale(read.damaged as u64)));
        }
        if read.empty > 0 {
            notes.push(format!(
                "{} shapes have nothing to draw (no part of two points, no ring of three corners), not drawn",
                jsx::locale(read.empty as u64)
            ));
        }
        if read.short_parts > 0 {
            notes.push(format!("{} parts too short to draw were dropped", jsx::locale(read.short_parts as u64)));
        }
        let faces: usize = read.patches.iter().map(|p| p.faces.len()).sum();
        if !read.patches.is_empty() {
            notes.push(format!(
                "{} MultiPatch shapes as meshes of {} triangles",
                jsx::locale(read.patches.len() as u64),
                jsx::locale(faces as u64)
            ));
        }
        let crs = get("prj").map(|p| parse_prj(&js::decode_utf8(p)));
        let bbox = bounds_of(&read.features);
        out.push(Shapefile {
            name: Value::Str(name),
            features: read.features,
            fields,
            rows,
            crs,
            skipped: read.skipped,
            bbox,
            patches: Some(read.patches),
            notes: Some(notes.into_iter().map(Value::Str).collect()),
        });
    }
    Ok(out)
}

/// The Value of a list of sets, in order.
pub fn sets_value(sets: &[Shapefile]) -> Value {
    Value::Arr(sets.iter().map(shapefile_value).collect())
}
