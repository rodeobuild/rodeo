//! construction.ts's shells, meshes, bodies and morphs (lines 1167 to 1592), step for step: readShell and revolvedProfile,
//! meshOutline and loopFollowsArcs, readMesh, bodyAt and readBody (the body of a VBElem::BodyData, triangulated with
//! earcut), readMorph. They call construction.rs's framework and polygon helpers and mesh_cache.rs's cache readers.
//! Every struct is the TypeScript's object, its keys in the same order in `*_value`.
//!
//! The scans and counts are the TypeScript's, with the fixes it has in those places (see construction.ts): a count
//! or scan bounded by the payload, so a damaged one stops where the data does.

use crate::construction::{
    arc_centre, attr, base_of, box_at, f, find_polygon, finite, flatten_polygon, header_of, linked_first, need, ne0, overridable,
    point2_value, point3_value, polygon_value, pt2, shell_base, ByGuid, ConstructionBase, Overridable, Point2, Point3, Polygon, PolygonArc,
    Box3, ARC_LIMIT,
};
use crate::mesh_cache::{cache_height_at, read_mesh_cache_outline, read_mesh_cache_triangles, read_mesh_cache_vertices, triangles_cover_outline, CacheVertex, Pt};
use crate::objects::{byte, g, u16, u32, Guid, Object};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

pub type R<T> = Result<T, String>;

/// The mesh cache's link (tag 11) from a mesh to its triangulation cache (MESH_CACHE_LINK in meshCache.ts).
pub const LINK_MESH_CACHE: Guid = g("f876b988fd101e41891a5ecca8c7b2a7");
/// A VBElem::BodyData's link from a morph (LINK.body in construction.ts).
pub const LINK_BODY: Guid = g("6bfa7fd50fc17f4fabe60fd52f2cc23e");

/// The angle step flattenPolygon uses by default (Math.PI / 18).
const STEP: f64 = std::f64::consts::PI / 18.0;

/// A TypeError's message for a read of a property of undefined (a JavaScript index past an array's end).
fn type_error(prop: &str) -> String {
    format!("Cannot read properties of undefined (reading '{prop}')")
}

/// `arr[n]` for a number n: the index when it is one (a whole number in range), else None (undefined).
fn index(n: f64, len: usize) -> Option<usize> {
    js::index_of(n, len)
}

// ---- shells ------------------------------------------------------------------------------------------------------------

/// A revolved shell's profile and turn (see revolvedProfile).
#[derive(Clone, Debug, PartialEq)]
pub struct Revolved {
    pub profile: Vec<Point2>,
    pub closed: bool,
    pub angle: f64,
    pub segments: f64,
}

/// A shell (readShell): the element's base fields, its thickness, placement and surfaces, and its revolved profile if read.
#[derive(Clone, Debug, PartialEq)]
pub struct Shell {
    pub base: ConstructionBase,
    pub thickness: f64,
    pub origin: Option<Point3>,
    pub matrix: Option<Vec<f64>>,
    pub structure: Option<&'static str>,
    pub building_material: i64,
    pub composite: i64,
    pub surfaces: [Overridable; 2],
    pub revolved: Option<Revolved>,
}

/// A shell (Archicad 25 and later's class): read_shell_with its matrix marker 0x80.
pub fn read_shell(o: &Object) -> R<Shell> {
    read_shell_with(o, 0x80)
}


/// readShell(o, marker) in construction.ts: `marker` is the byte before the matrix's 00 01 xx 00 tag (0x80, or 0x8a in Archicad 23's class).
pub fn read_shell_with(o: &Object, marker: u32) -> R<Shell> {
    let d = o.data;
    let h = header_of(d, false, false)?;
    let e = h.end;
    let end = h.frame.end;
    let sb = shell_base(d, e)?;
    need(finite(&[sb.thickness]), "shell numbers")?;
    let mut origin: Option<Point3> = None;
    let mut matrix: Option<Vec<f64>> = None;
    let limit = end.min(sb.o + 512);
    let mut p = sb.o;
    while p + 4 + 96 <= limit {
        if ne0(d, p) || byte(d, p + 1) != 1 || byte(d, p + 2) != marker || ne0(d, p + 3) {
            p += 1;
            continue;
        }
        let mut m: Vec<f64> = Vec::with_capacity(12);
        for k in 0..12 {
            m.push(f(d, p + 4 + 8 * k)?);
        }
        let col = |c: usize| js::hypot3(m[c], m[4 + c], m[8 + c]);
        if !finite(&m) || (col(0) - 1.0).abs() > 1e-3 || (col(1) - 1.0).abs() > 1e-3 || (col(2) - 1.0).abs() > 1e-3 {
            p += 1;
            continue;
        }
        let z = f(d, p - 8)?;
        let pt = pt2(d, p - 24)?;
        matrix = Some(m);
        if finite(&[pt.x, pt.y, z]) {
            origin = Some(Point3 { x: pt.x, y: pt.y, z });
        }
        break;
    }
    let revolved = if matrix.is_some() { revolved_profile(d, sb.o, end)? } else { None };
    Ok(Shell {
        base: base_of(&o.guid, &h),
        thickness: sb.thickness,
        origin,
        matrix,
        structure: sb.structure,
        building_material: sb.building_material,
        composite: sb.composite,
        surfaces: sb.surfaces,
        revolved,
    })
}

/// A revolved shell's profile and turn (revolvedProfile; the layout is written out in construction.ts). Null when none
/// is read.
pub fn revolved_profile(d: &[u8], from: i64, end: i64) -> R<Option<Revolved>> {
    let len = d.len() as i64;
    let mut q = from;
    while q + 64 <= end && q < len {
        if ne0(d, q + 1) || byte(d, q + 2) != 0x3b || ne0(d, q + 3) {
            q += 1;
            continue;
        }
        let bx = [f(d, q + 4)?, f(d, q + 12)?, f(d, q + 20)?, f(d, q + 28)?];
        let n = u32(d, q + 36) as i64;
        let na = u32(d, q + 40) as i64;
        if !finite(&bx) || bx[0] > bx[2] || bx[1] > bx[3] || n < 2 || n > 100_000 || na > n {
            q += 1;
            continue;
        }
        let arcs_at = q + 64 + 16 * n + 16;
        if arcs_at + 16 * na > end {
            q += 1;
            continue;
        }
        let mut pts: Vec<Point2> = Vec::with_capacity(n as usize);
        for i in 0..n {
            pts.push(Point2 { x: f(d, q + 64 + 16 * i)?, y: f(d, q + 72 + 16 * i)? });
        }
        let in_box = pts.iter().all(|p| finite(&[p.x, p.y]) && p.x >= bx[0] - 1e-6 && p.x <= bx[2] + 1e-6 && p.y >= bx[1] - 1e-6 && p.y <= bx[3] + 1e-6);
        if !in_box {
            q += 1;
            continue;
        }
        let closed = n > 2 && js::hypot2(pts[0].x - pts[(n - 1) as usize].x, pts[0].y - pts[(n - 1) as usize].y) < 1e-9;
        let corners: Vec<Point2> = if closed { pts[..pts.len() - 1].to_vec() } else { pts.clone() };
        let mut arcs: Vec<PolygonArc> = Vec::new();
        for i in 0..na {
            let a = u32(d, arcs_at + 16 * i) as i64;
            let b = u32(d, arcs_at + 16 * i + 4) as i64;
            let angle = f(d, arcs_at + 16 * i + 8)?;
            if a < 1 || b != a + 1 || b > n || !finite(&[angle]) {
                return Ok(None);
            }
            arcs.push(PolygonArc { contour: 0, edge: (a - 1) as usize, angle });
        }
        // an open profile ends at its last corner: no arc is on the edge flattenPolygon closes it with
        let flat = flatten_polygon(&Polygon { contours: vec![corners], arcs, vertex_ids: vec![vec![]] }, STEP)
            .into_iter()
            .next()
            .unwrap_or_default();
        let mut p = arcs_at + 16 * na;
        while p + 35 <= end {
            let slant = f(d, p)?;
            let turn = f(d, p + 8)?;
            let distortion = f(d, p + 16)?;
            if (slant - std::f64::consts::PI / 2.0).abs() > 1e-9 || !(turn > 1e-6 && turn <= ARC_LIMIT) {
                p += 1;
                continue;
            }
            if (distortion - std::f64::consts::PI / 2.0).abs() > 1e-9 {
                return Ok(None);
            }
            let segments = u32(d, p + 31);
            return Ok(Some(Revolved {
                profile: flat,
                closed,
                angle: js::min(turn, 2.0 * std::f64::consts::PI),
                segments: if segments >= 3 && segments <= 720 { segments as f64 } else { 36.0 },
            }));
        }
        return Ok(None);
    }
    Ok(None)
}

// ---- meshes ------------------------------------------------------------------------------------------------------------

/// A mesh outline's contours (meshOutline): points, and the vertex ids each point has.
#[derive(Clone, Debug, PartialEq)]
pub struct Outline {
    pub contours: Vec<Vec<Point2>>,
    pub vertex_ids: Vec<Vec<u32>>,
}

/// meshOutline: the polygon as read, or the cache's outline loop where it follows every arc, else the arcs flattened.
/// `cache` is the cache object's payload when the mesh links one.
pub fn mesh_outline(poly: &Polygon, cache: Option<&[u8]>) -> R<Outline> {
    if poly.arcs.is_empty() {
        return Ok(Outline { contours: poly.contours.clone(), vertex_ids: poly.vertex_ids.clone() });
    }
    let verts = cache.and_then(read_mesh_cache_vertices);
    let lp = match (&verts, poly.contours.len() == 1, cache) {
        (Some(_), true, Some(c)) => read_mesh_cache_outline(c),
        _ => None,
    };
    if let (Some(verts), Some(lp)) = (&verts, lp) {
        let mut ring: Vec<Point2> = Vec::with_capacity(lp.len());
        for k in &lp {
            let i = index(*k, verts.len()).ok_or_else(|| type_error("x"))?;
            ring.push(Point2 { x: verts[i].x, y: verts[i].y });
        }
        if loop_follows_arcs(&ring, poly)? {
            return Ok(Outline { contours: vec![ring], vertex_ids: vec![vec![]] });
        }
    }
    Ok(Outline { contours: flatten_polygon(poly, STEP), vertex_ids: poly.contours.iter().map(|_| vec![]).collect() })
}

/// Whether a closed loop runs through every point of a one-contour polygon and, for each arc, its run of the loop from the
/// arc's start to its end stays on the arc's circle to within 0.1% of its radius (loopFollowsArcs).
pub fn loop_follows_arcs(ring: &[Point2], poly: &Polygon) -> R<bool> {
    let n = ring.len();
    let at = |p: Point2| -> i64 {
        ring.iter().position(|q| (q.x - p.x).abs() < 1e-9 && (q.y - p.y).abs() < 1e-9).map_or(-1, |i| i as i64)
    };
    let c0: &[Point2] = poly.contours.first().map(|c| c.as_slice()).unwrap_or(&[]);
    for arc in &poly.arcs {
        if arc.contour != 0 {
            return Ok(false);
        }
        // a damaged arc (past a full circle, or not a number) is no arc: the loop doesn't follow it. Otherwise the TypeScript
        // reads the edge's two points, and an edge past the contour's end throws there.
        if !(arc.angle.abs() <= ARC_LIMIT) {
            return Ok(false);
        }
        let a = *c0.get(arc.edge).ok_or_else(|| type_error("x"))?;
        let b = *c0.get((arc.edge + 1) % c0.len().max(1)).ok_or_else(|| type_error("x"))?;
        let Some(centre) = arc_centre(a, b, arc.angle) else {
            return Ok(false);
        };
        let r = js::hypot2(a.x - centre.x, a.y - centre.y);
        let mut k = at(a);
        let end = at(b);
        if k < 0 || end < 0 {
            return Ok(false);
        }
        let mut s: usize = 0;
        loop {
            let q = ring[k as usize];
            if (js::hypot2(q.x - centre.x, q.y - centre.y) - r).abs() > 1e-3 * r {
                return Ok(false);
            }
            if k == end {
                break;
            }
            if s > n {
                return Ok(false);
            }
            k = ((k as usize + 1) % n) as i64;
            s += 1;
        }
    }
    Ok(true)
}

/// A mesh (readMesh): its level, skirt, outline with the heights each point has, its points and ridges, its surfaces, its
/// box, and Archicad's own triangles for the top when the cache's cover the outline.
#[derive(Clone, Debug, PartialEq)]
pub struct Mesh {
    pub base: ConstructionBase,
    pub level: f64,
    pub skirt: f64,
    pub outline: Vec<Vec<Point3>>,
    pub outline_polygon: Polygon,
    pub points: Vec<Point3>,
    pub ridges: Vec<Vec<f64>>,
    pub surfaces: [i64; 2],
    pub overridden: [bool; 2],
    pub building_material: i64,
    pub box3: Option<Box3>,
    pub cache_triangles: Option<Vec<Vec<Point3>>>,
}

pub fn read_mesh(o: &Object, by_guid: &ByGuid) -> R<Mesh> {
    let d = o.data;
    let h = header_of(d, false, false)?;
    // the cache's vertex table, when the mesh has a cache of that layout: its heights fill the outline
    let cache_guid = linked_first(&h.links, &LINK_MESH_CACHE);
    let cache: Option<&[u8]> = cache_guid.and_then(|gd| by_guid.get(&gd).copied());
    let cache_vertices: Option<Vec<CacheVertex>> = cache.and_then(read_mesh_cache_vertices);
    let e = h.end;
    let end = h.frame.end;
    let level = f(d, e)?;
    let surfaces = [attr(d, e + 8)?, attr(d, e + 14)?];
    // then 02 00 02 00, the building material, eight bytes, 01 00, a third surface and a flag for each of the three
    let flagged = e + 47 <= end && u16(d, e + 20) == 2 && u16(d, e + 22) == 2 && u16(d, e + 24) == 1 && u16(d, e + 36) == 1 && u16(d, e + 38) == 1;
    let building_material = if flagged { crate::objects::i32(d, e + 26) as i64 } else { -1 };
    let overridden = [!flagged || byte(d, e + 44) != 0, !flagged || byte(d, e + 45) != 0];
    let skirt = f(d, e + 0x37)?;
    need(finite(&[level, skirt]), "mesh numbers")?;
    let outline = match crate::construction::polygon_at(d, e + 0x6a) {
        Some(pa) => Some(pa),
        None => find_polygon(d, e + 0x3f, end, 512),
    };
    let outline = outline.ok_or_else(|| "no outline".to_string())?;
    need(!outline.polygon.contours.is_empty(), "no outline")?;
    let mut q = outline.end + 12;
    need(q + 8 <= end && u16(d, q) == 1 && u16(d, q + 2) == 1, "no level points")?;
    let n = u32(d, q + 4) as i64;
    q += 8;
    need(q + 30 * n <= end, "level points")?;
    let mut points: Vec<Point3> = Vec::new();
    for _ in 0..n {
        need(u16(d, q) == 1, "level point")?;
        points.push(Point3 { x: f(d, q + 2)?, y: f(d, q + 10)?, z: f(d, q + 18)? });
        q += 30;
    }
    need(q + 6 <= end && u16(d, q) == 1, "no ridges")?;
    let nr = u32(d, q + 2) as i64;
    q += 6;
    need(q + 4 * nr + 6 <= end.min(d.len() as i64), "ridges")?;
    let mut ridges: Vec<Vec<f64>> = Vec::new();
    let mut from: i64 = 0;
    for _ in 0..nr {
        let last = u32(d, q) as i64;
        need(last >= from && last <= n, "ridge end")?;
        if last - from >= 2 {
            ridges.push((from..last).map(|i| i as f64).collect());
        }
        from = last;
        q += 4;
    }
    q += 4 + 2;
    need(q + 8 <= end && u16(d, q) == 1 && u16(d, q + 2) == 1, "no heights")?;
    let nz = u32(d, q + 4) as i64;
    q += 8;
    need(q + 12 * nz <= end, "heights")?;
    let mut heights: HashMap<u32, f64> = HashMap::new();
    for _ in 0..nz {
        heights.insert(u32(d, q), f(d, q + 4)?);
        q += 12;
    }
    let poly = outline.polygon;
    let shape = mesh_outline(&poly, cache)?;
    // a vertex's height is its list entry when that is not 0; the list gives 0 for 171 outline vertices of the samples'
    // meshes whose cache vertex (the same xy) is metres high, so a 0 there is the list's gap and the cache's height stands;
    // without a cache it is 0
    let mut lifted: Vec<Vec<Point3>> = Vec::with_capacity(shape.contours.len());
    for (ci, c) in shape.contours.iter().enumerate() {
        let mut lc: Vec<Point3> = Vec::with_capacity(c.len());
        for (vi, v) in c.iter().enumerate() {
            let id = shape.vertex_ids.get(ci).and_then(|ids| ids.get(vi)).copied();
            let listed: Option<f64> = id.and_then(|i| heights.get(&i).copied());
            let from_cache: Option<f64> = cache_vertices.as_ref().and_then(|cv| cache_height_at(cv, v.x, v.y));
            let z = match listed {
                Some(l) if l != 0.0 => l,
                _ => from_cache.or(listed).unwrap_or(0.0),
            };
            lc.push(Point3 { x: v.x, y: v.y, z });
        }
        lifted.push(lc);
    }
    need(
        lifted.iter().all(|c| c.iter().all(|v| finite(&[v.z]))) && points.iter().all(|v| finite(&[v.x, v.y, v.z])),
        "mesh heights",
    )?;
    // Archicad's triangles, used only when they tile the outline; a vertex takes the height the mesh gives its xy
    // (outline, then level points) and the cache's own height otherwise
    let indexed = match (cache, &cache_vertices) {
        (Some(c), Some(_)) => read_mesh_cache_triangles(c),
        _ => None,
    };
    let mut known: Vec<Point3> = lifted.iter().flatten().copied().collect();
    known.extend(points.iter().copied());
    let cache_triangles = match (&indexed, &cache_vertices) {
        (Some(tris), Some(cv)) if triangles_cover_outline(tris, cv, &pt_contours(&shape.contours)) => {
            let mut out: Vec<Vec<Point3>> = Vec::with_capacity(tris.len());
            for t in tris {
                let mut tv: Vec<Point3> = Vec::with_capacity(t.len());
                for &ix in t {
                    let i = index(ix, cv.len()).ok_or_else(|| type_error("x"))?;
                    let v = cv[i];
                    let hit = known.iter().find(|p| (p.x - v.x).abs() < 1e-9 && (p.y - v.y).abs() < 1e-9);
                    tv.push(Point3 { x: v.x, y: v.y, z: hit.map_or(v.z, |p| p.z) });
                }
                out.push(tv);
            }
            Some(out)
        }
        _ => None,
    };
    Ok(Mesh {
        base: base_of(&o.guid, &h),
        level,
        skirt,
        outline: lifted,
        outline_polygon: poly,
        points,
        ridges,
        surfaces,
        overridden,
        building_material,
        box3: box_at(d, end - 49),
        cache_triangles,
    })
}

fn pt_contours(contours: &[Vec<Point2>]) -> Vec<Vec<Pt>> {
    contours.iter().map(|c| c.iter().map(|p| Pt { x: p.x, y: p.y }).collect()).collect()
}

// ---- morphs ------------------------------------------------------------------------------------------------------------

/// A VBElem::BodyData's mesh, triangulated (Body in construction.ts).
#[derive(Clone, Debug, PartialEq)]
pub struct Body {
    pub vertices: Vec<f64>,
    pub edges: Vec<u32>,
    pub triangles: Vec<u32>,
    pub surfaces: Vec<i32>,
    pub failed: i64,
}

/// The next `n` bytes of the payload from `q` (take in bodyAt): their start, or the error when they run past its end.
fn take(d: &[u8], q: &mut i64, n: i64) -> R<i64> {
    need(*q + n <= d.len() as i64, "body ends early")?;
    let at = *q;
    *q += n;
    Ok(at)
}

/// A VBElem::BodyData's mesh at p (the vertex count), triangulated; an error when the layout doesn't hold (bodyAt).
pub fn body_at(d: &[u8], p: i64) -> R<Body> {
    let len = d.len() as i64;
    let mut q = p;
    let nv = u32(d, take(d, &mut q, 4)?) as i64;
    need(nv < 10_000_000 && q + 24 * nv <= len, "vertex count")?;
    let mut vertices = vec![0.0f64; (3 * nv) as usize];
    for k in 0..3 * nv {
        vertices[k as usize] = f(d, take(d, &mut q, 8)?)?;
    }
    let ncurve = u32(d, take(d, &mut q, 4)?) as i64;
    need(ncurve < 10_000_000, "curve count")?;
    take(d, &mut q, 8 * ncurve)?;
    let ne = u32(d, take(d, &mut q, 4)?) as i64;
    need(ne < 10_000_000 && q + 24 * ne <= len, "edge count")?;
    let mut ev = vec![0u32; (2 * ne) as usize];
    for k in 0..ne {
        let at = take(d, &mut q, 24)?;
        ev[(2 * k) as usize] = u32(d, at + 8);
        ev[(2 * k + 1) as usize] = u32(d, at + 12);
        need((ev[(2 * k) as usize] as i64) < nv && (ev[(2 * k + 1) as usize] as i64) < nv, "edge vertex")?;
    }
    let np = u32(d, take(d, &mut q, 4)?) as i64;
    need(np < 10_000_000 && q + 4 * np <= len, "polygon edge count")?;
    let mut pe = vec![0i32; np as usize];
    for k in 0..np {
        pe[k as usize] = crate::objects::i32(d, take(d, &mut q, 4)?);
        need((pe[k as usize] as i64).abs() <= ne, "polygon edge")?;
    }
    let nn = u32(d, take(d, &mut q, 4)?) as i64;
    need(nn < 10_000_000 && q + 24 * nn <= len, "normal count")?;
    let mut normals = vec![0.0f64; (3 * nn) as usize];
    for k in 0..3 * nn {
        normals[k as usize] = f(d, take(d, &mut q, 8)?)?;
    }
    let ng = u32(d, take(d, &mut q, 4)?) as i64;
    need(ng < 10_000_000 && q + 40 * ng <= len, "polygon count")?;
    // (normal, first, last) per polygon group
    let mut pg: Vec<(i64, i64, i64)> = Vec::with_capacity(ng as usize);
    for _ in 0..ng {
        let at = take(d, &mut q, 40)?;
        let first = crate::objects::i32(d, at + 24) as i64;
        let last = crate::objects::i32(d, at + 28) as i64;
        need(first >= 0 && last < np && first <= last + 1, "polygon range")?;
        pg.push((crate::objects::i32(d, at + 20) as i64, first, last));
    }
    // vertex flag bits, then one surface per polygon
    let bits = u32(d, take(d, &mut q, 4)?) as i64;
    let mut poly_surface = vec![-1i32; ng as usize];
    if bits < 100_000_000 && q + (bits + 7) / 8 + 6 <= len {
        q += (bits + 7) / 8;
        if u16(d, q) == 1 && u32(d, q + 2) as i64 == ng {
            let mut r = q + 6;
            let mut ok = true;
            for k in 0..ng as usize {
                match overridable(d, r) {
                    Ok((s, end)) => {
                        poly_surface[k] = if s.overridden { s.index as i32 } else { -1 };
                        r = end;
                    }
                    Err(_) => {
                        ok = false;
                        break;
                    }
                }
            }
            if !ok {
                poly_surface.fill(-1);
            }
        }
    }
    let mut tris: Vec<u32> = Vec::new();
    let mut tri_surface: Vec<i32> = Vec::new();
    let mut failed: i64 = 0;
    for gi in 0..ng as usize {
        let (normal, first, last) = pg[gi];
        let mut loops: Vec<Vec<u32>> = vec![vec![]];
        let mut k = first;
        while k <= last {
            let e = pe[k as usize] as i64;
            if e == 0 {
                if !loops.last().map_or(true, |l| l.is_empty()) {
                    loops.push(vec![]);
                }
                k += 1;
                continue;
            }
            let i = (e.abs() - 1) as usize;
            let v = if e > 0 { ev[2 * i] } else { ev[2 * i + 1] };
            loops.last_mut().expect("a loop").push(v);
            k += 1;
        }
        let rings: Vec<&Vec<u32>> = loops.iter().filter(|l| l.len() >= 3).collect();
        if rings.is_empty() {
            if last >= first {
                failed += 1;
            }
            continue;
        }
        // the face normal: stored, else from the outline (Newell)
        let mut nx = 0.0f64;
        let mut ny = 0.0f64;
        let mut nz = 0.0f64;
        let ni = normal.abs() - 1;
        if ni >= 0 && ni < nn {
            let s = if normal < 0 { -1.0 } else { 1.0 };
            nx = s * normals[(3 * ni) as usize];
            ny = s * normals[(3 * ni + 1) as usize];
            nz = s * normals[(3 * ni + 2) as usize];
        }
        if js::hypot3(nx, ny, nz) < 1e-9 {
            let r = rings[0];
            for k in 0..r.len() {
                let a = (3 * r[k]) as usize;
                let b = (3 * r[(k + 1) % r.len()]) as usize;
                nx += (vertices[a + 1] - vertices[b + 1]) * (vertices[a + 2] + vertices[b + 2]);
                ny += (vertices[a + 2] - vertices[b + 2]) * (vertices[a] + vertices[b]);
                nz += (vertices[a] - vertices[b]) * (vertices[a + 1] + vertices[b + 1]);
            }
        }
        let nl = js::hypot3(nx, ny, nz);
        if !(nl > 1e-12) {
            failed += 1;
            continue;
        }
        nx /= nl;
        ny /= nl;
        nz /= nl;
        // a basis in the face's plane
        let ax: [f64; 3] = if nx.abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let mut ux = ny * ax[2] - nz * ax[1];
        let mut uy = nz * ax[0] - nx * ax[2];
        let mut uz = nx * ax[1] - ny * ax[0];
        let ul = js::hypot3(ux, uy, uz);
        ux /= ul;
        uy /= ul;
        uz /= ul;
        let vx = ny * uz - nz * uy;
        let vy = nz * ux - nx * uz;
        let vz = nx * uy - ny * ux;
        let mut flat: Vec<f64> = Vec::new();
        let mut idx: Vec<u32> = Vec::new();
        let mut holes: Vec<usize> = Vec::new();
        for (ri, r) in rings.iter().enumerate() {
            if ri > 0 {
                holes.push(idx.len());
            }
            for &v in r.iter() {
                let a = (3 * v) as usize;
                flat.push(vertices[a] * ux + vertices[a + 1] * uy + vertices[a + 2] * uz);
                flat.push(vertices[a] * vx + vertices[a + 1] * vy + vertices[a + 2] * vz);
                idx.push(v);
            }
        }
        let t = rodeo_format::earcut::earcut(&flat, &holes, 2);
        if t.is_empty() {
            failed += 1;
            continue;
        }
        let mut k = 0;
        while k < t.len() {
            let mut a = idx[t[k]] as usize;
            let b = idx[t[k + 1]] as usize;
            let mut c = idx[t[k + 2]] as usize;
            // wind counter-clockwise around the face normal
            let e1 = [vertices[3 * b] - vertices[3 * a], vertices[3 * b + 1] - vertices[3 * a + 1], vertices[3 * b + 2] - vertices[3 * a + 2]];
            let e2 = [vertices[3 * c] - vertices[3 * a], vertices[3 * c + 1] - vertices[3 * a + 1], vertices[3 * c + 2] - vertices[3 * a + 2]];
            let cx = e1[1] * e2[2] - e1[2] * e2[1];
            let cy = e1[2] * e2[0] - e1[0] * e2[2];
            let cz = e1[0] * e2[1] - e1[1] * e2[0];
            if cx * nx + cy * ny + cz * nz < 0.0 {
                std::mem::swap(&mut a, &mut c);
            }
            tris.push(a as u32);
            tris.push(b as u32);
            tris.push(c as u32);
            tri_surface.push(poly_surface[gi]);
            k += 3;
        }
    }
    Ok(Body { vertices, edges: ev, triangles: tris, surfaces: tri_surface, failed })
}

/// The body in a VBElem::BodyData payload: at byte 195 in Archicad 25 to 29, at 194 in 23, else looked for
/// (readBody). A read at 195 that finds no vertices gives way to one at 194 that does: in 23, 195 starts inside the
/// vertex count, and when the first vertex begins with zeros the counts there all read 0, an empty body.
pub fn read_body(d: &[u8]) -> R<Body> {
    let nonempty_at_194 = || body_at(d, 194).ok().filter(|b| !b.vertices.is_empty());
    let first = match body_at(d, 195) {
        Ok(b) if !b.vertices.is_empty() => return Ok(b),
        Ok(b) => return Ok(nonempty_at_194().unwrap_or(b)),
        Err(e) => e,
    };
    if let Some(b) = nonempty_at_194() {
        return Ok(b);
    }
    let upper = (d.len() as i64 - 8).min(600);
    for p in 60..upper {
        if p == 194 || p == 195 {
            continue;
        }
        let n = u32(d, p) as i64;
        if n < 3 || n > 1_000_000 || p + 4 + 24 * n > d.len() as i64 {
            continue;
        }
        if let Ok(b) = body_at(d, p) {
            return Ok(b);
        }
    }
    Err(first)
}

/// A morph (readMorph): its placement, its body's vertices placed (positions), edges and triangles.
#[derive(Clone, Debug, PartialEq)]
pub struct Morph {
    pub base: ConstructionBase,
    pub matrix: Vec<f64>,
    pub body: Option<Guid>,
    pub positions: Vec<f64>,
    pub edges: Vec<u32>,
    pub triangles: Vec<u32>,
    pub triangle_surfaces: Vec<i32>,
    pub building_material: i64,
    pub failed_polygons: i64,
}

pub fn read_morph(o: &Object, by_guid: &ByGuid) -> R<Morph> {
    let d = o.data;
    let h = header_of(d, false, false)?;
    let e = h.end;
    need(e + 5 + 96 <= h.frame.end, "short morph")?;
    let mut m: Vec<f64> = Vec::with_capacity(12);
    for k in 0..12 {
        m.push(f(d, e + 5 + 8 * k)?);
    }
    need(finite(&m), "morph matrix")?;
    let body_guid = linked_first(&h.links, &LINK_BODY);
    let bo = body_guid.and_then(|gd| by_guid.get(&gd).copied());
    let bo = bo.ok_or_else(|| "no body".to_string())?;
    let body = read_body(bo)?;
    let v = &body.vertices;
    let mut positions = vec![0.0f64; v.len()];
    let mut k = 0;
    while k < v.len() {
        let x = v[k];
        let y = v[k + 1];
        let z = v[k + 2];
        positions[k] = m[0] * x + m[1] * y + m[2] * z + m[3];
        positions[k + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
        positions[k + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
        k += 3;
    }
    // after the matrix: two u16s, 02 00 and the building material
    let building_material = if e + 111 <= h.frame.end && u16(d, e + 105) == 2 { crate::objects::i32(d, e + 107) as i64 } else { -1 };
    Ok(Morph {
        base: base_of(&o.guid, &h),
        matrix: m,
        body: body_guid,
        positions,
        edges: body.edges,
        triangles: body.triangles,
        triangle_surfaces: body.surfaces,
        building_material,
        failed_polygons: body.failed,
    })
}

// ---- the TypeScript's objects -----------------------------------------------------------------------------------------

pub fn shell_value(s: &Shell) -> Value {
    let mut o = crate::construction::base_fields(&s.base)
        .set("thickness", s.thickness)
        .set("origin", s.origin.as_ref().map_or(Value::Null, point3_value))
        .set("matrix", s.matrix.as_ref().map_or(Value::Null, |m| Value::Nums(m.clone())))
        .set("surfaces", Value::Arr(s.surfaces.iter().map(crate::construction::overridable_value).collect()))
        .set("buildingMaterial", s.building_material as f64)
        .set("composite", s.composite as f64)
        .set("structure", s.structure.map_or(Value::Null, |x| Value::Str(x.to_string())));
    if let Some(r) = &s.revolved {
        o = o.set(
            "revolved",
            Obj::new()
                .set("profile", Value::Arr(r.profile.iter().map(point2_value).collect()))
                .set("closed", r.closed)
                .set("angle", r.angle)
                .set("segments", r.segments),
        );
    }
    o.into()
}

pub fn revolved_value(r: &Option<Revolved>) -> Value {
    match r {
        None => Value::Null,
        Some(r) => Obj::new()
            .set("profile", Value::Arr(r.profile.iter().map(point2_value).collect()))
            .set("closed", r.closed)
            .set("angle", r.angle)
            .set("segments", r.segments)
            .into(),
    }
}

pub fn outline_value(o: &Outline) -> Value {
    Obj::new()
        .set("contours", Value::Arr(o.contours.iter().map(|c| Value::Arr(c.iter().map(point2_value).collect())).collect()))
        .set("vertexIds", Value::Arr(o.vertex_ids.iter().map(|v| Value::Nums(v.iter().map(|&x| x as f64).collect())).collect()))
        .into()
}

pub fn mesh_value(m: &Mesh) -> Value {
    let mut o = crate::construction::base_fields(&m.base)
        .set("level", m.level)
        .set("skirt", m.skirt)
        .set("outline", Value::Arr(m.outline.iter().map(|c| Value::Arr(c.iter().map(point3_value).collect())).collect()))
        .set("outlinePolygon", polygon_value(&m.outline_polygon))
        .set("points", Value::Arr(m.points.iter().map(point3_value).collect()))
        .set("ridges", Value::Arr(m.ridges.iter().map(|r| Value::Nums(r.clone())).collect()))
        .set("surfaces", Value::Nums(vec![m.surfaces[0] as f64, m.surfaces[1] as f64]))
        .set("overridden", Value::Arr(m.overridden.iter().map(|&o| Value::Bool(o)).collect()))
        .set("buildingMaterial", m.building_material as f64)
        .set("box", crate::construction::box3_value(&m.box3));
    if let Some(t) = &m.cache_triangles {
        o = o.set("cacheTriangles", Value::Arr(t.iter().map(|tv| Value::Arr(tv.iter().map(point3_value).collect())).collect()));
    }
    o.into()
}

pub fn body_value(b: &Body) -> Value {
    Obj::new()
        .set("vertices", Value::F64s(b.vertices.clone()))
        .set("edges", Value::U32s(b.edges.clone()))
        .set("triangles", Value::U32s(b.triangles.clone()))
        .set("surfaces", Value::I32s(b.surfaces.clone()))
        .set("failed", b.failed as f64)
        .into()
}

pub fn morph_value(m: &Morph) -> Value {
    crate::construction::base_fields(&m.base)
        .set("matrix", Value::Nums(m.matrix.clone()))
        .set("body", crate::construction::opt_guid(&m.body))
        .set("positions", Value::F64s(m.positions.clone()))
        .set("edges", Value::U32s(m.edges.clone()))
        .set("triangles", Value::U32s(m.triangles.clone()))
        .set("triangleSurfaces", Value::I32s(m.triangle_surfaces.clone()))
        .set("buildingMaterial", m.building_material as f64)
        .set("failedPolygons", m.failed_polygons as f64)
        .into()
}
