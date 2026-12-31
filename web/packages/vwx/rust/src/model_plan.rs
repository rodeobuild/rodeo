//! model.ts's plan and shape helpers (slice 11a): a 3D object's plan bounds, the mesh plan lines that Top/Plan draws
//! (and their placement by a symbol instance), a record's decoded shape placed by a matrix, the containers' held
//! attributes, the shape mappings, and the text placements in plug-ins. Ported step for step from src/model.ts.
//!
//! The functions that walk a record's holders or children take the `Tree` and the record's index (model_tree.rs); the
//! ones that read only the record's bytes take the bytes.

use rodeo_format::js;
use rodeo_format::wasm::is_to_typescript;
use rodeo_format::{Obj, Value};

use crate::affine::apply_affine;
use crate::bounds::bbox_of_points;
use crate::encode::{instance_scale, is_identity, is_subtraction, plan_cut, plan_frame, plan_sweep, write_bbox};
use crate::encode_xform::{plan_bounds, transform_record};
use crate::geometry::{decode_shape, read_text_frame, stale_rect_bounds, Rec};
use crate::model_tree::{missing_property, object_children, Tree, MIN_RECORD, R, SOLIDS};
use crate::nurbs_mesh::is_bare_surface;
use crate::text_lines::text_corners;
use crate::types::{field, num, truthy, Affine, BBox, Pt, Shape, Vertex};

/// SYMBOL_MATRIX: where a symbol instance's 4 x 3 matrix of f64 rows starts
pub const SYMBOL_MATRIX: usize = 0x96;
/// The plan types whose own plan wins over their children's (SHOWS_ITS_OWN_PLAN in model.ts)
const SHOWS_ITS_OWN_PLAN: [u32; 3] = [16, 15, 86];
/// folds sharper than this between a mesh's faces show in Top/Plan: cos 20°
fn mesh_plan_crease() -> f64 {
    js::cos((20.0 * std::f64::consts::PI) / 180.0)
}
/// the mesh face (41) record type
const MESH_FACE: u32 = 41;
const GROUP: u32 = 11;
const TEXT: u32 = 10;
const SYMBOL: u32 = 15;
const MESH: u32 = 40;
const LAYER: u32 = 31;
const SOLID_ADDITION: u32 = 84;
const NURBS_SURFACE: u32 = 113;
/// a solid's body record, whose edges plan draws a solid by when it has no outlines of its own (shows_edges)
const BODY: u32 = 114;

/// A symbol instance placement: the images of the x, y and z axes, then where the origin goes (12 numbers).
pub type Placement3 = [f64; 12];
pub const IDENTITY3: Placement3 = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];

/// placedBounds: a 3D object's plan bounds (planBounds) placed by `m`, as {bounds} (none when it has no plan bounds).
pub fn placed_bounds(d: &[u8], ty: u32, m: &Affine) -> R<Obj> {
    let b = match plan_bounds(d, ty)? {
        Some(b) => b,
        None => return Ok(Obj::new()),
    };
    let corners = [Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }]
        .map(|q| apply_affine(m, q));
    let bounds = bbox_of_points(&corners).unwrap_or(b);
    Ok(Obj::new().set("bounds", bounds.to_value()))
}

/// inSolid: whether a holder of record `i` is a solid (SOLIDS).
pub fn in_solid(t: &Tree, i: usize) -> bool {
    let mut p = t.parent_of(i);
    while let Some(k) = p {
        if SOLIDS.contains(&t.ty(k)) {
            return true;
        }
        p = t.parent_of(k);
    }
    false
}

/// meshPlanThrough: a mesh's plan lines (four numbers a line: rims, sharp folds, and the edges where it turns away),
/// with its points placed by `place` first (None: as stored). None when the mesh has no readable points.
///
/// The faces are packed as meshPlanLines packs them for the module (the faces that have 3 or more corners that fit their
/// record, each one's count and its corners as stored) and the flat routine (mesh_plan_flat.rs, op 1118) gives the lines:
/// the same TypeScript function, on the same numbers. The hash-map version this replaced took 4 to 5 times as long on a
/// mesh of 600,000 faces (the object index of a held drawing, op 1092, was 275 ms against 57 for the flat routine).
///
/// A solid (shows_edges) gives every edge of its body instead (solid_plan_lines.rs), and a NURBS surface with none its sides.
pub fn mesh_plan_through(t: &Tree, i: usize, place: Option<&Placement3>) -> R<Option<Vec<f64>>> {
    if is_bare_surface(t.ty(i), t.children(i).iter().map(|&c| t.ty(c))) {
        return crate::solid_plan_lines::surface_plan_lines(t.data[i], place);
    }
    if t.ty(i) != MESH {
        let bodies: Vec<&[u8]> = t.children(i).iter().filter(|&&c| t.ty(c) == BODY).map(|&c| t.data[c]).collect();
        return crate::solid_plan_lines::solid_plan_lines(&bodies, place);
    }
    let d = t.data[i];
    let mut ks: Vec<u32> = Vec::new();
    let mut cs: Vec<u32> = Vec::new();
    for &fi in t.children(i) {
        let f = t.data[fi];
        if t.ty(fi) != MESH_FACE || f.len() < 0xce {
            continue;
        }
        let k = crate::dview::u16(f, 0xcc)? as usize;
        if k < 3 || 0xce + 4 * k > f.len() {
            continue;
        }
        ks.push(k as u32);
        for j in 0..k {
            cs.push(crate::dview::u32(f, 0xce + 4 * j)?);
        }
    }
    Ok(crate::mesh_plan_flat::mesh_plan_lines(d, &cs, &ks, place, mesh_plan_crease()))
}

/// meshPlan: a mesh's plan lines as stored.
pub fn mesh_plan(t: &Tree, i: usize) -> R<Option<Vec<f64>>> {
    mesh_plan_through(t, i, None)
}

/// instancePlacement3: a symbol instance's 3D placement, each axis scaled by the instance's own scale.
pub fn instance_placement3(d: &[u8]) -> R<Placement3> {
    if d.len() < SYMBOL_MATRIX + 96 {
        return Ok(IDENTITY3);
    }
    let [sx, sy, sz] = instance_scale(d)?;
    let k = [sx, sx, sx, sy, sy, sy, sz, sz, sz, 1.0, 1.0, 1.0];
    let mut out = [0.0f64; 12];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = crate::dview::f64(d, SYMBOL_MATRIX + 8 * i)? * k[i];
    }
    Ok(out)
}

/// composePlacement3: `inner` then `outer`: a point placed by inner, then by outer.
pub fn compose_placement3(outer: &Placement3, inner: &Placement3) -> Placement3 {
    let mut out = [0.0f64; 12];
    let mut n = 0;
    // each of inner's rows (its axes, then its origin) carried by outer's axes; the origin also moved by outer's
    for row in 0..4 {
        let (x, y, z) = (inner[3 * row], inner[3 * row + 1], inner[3 * row + 2]);
        for col in 0..3 {
            out[n] = x * outer[col] + y * outer[3 + col] + z * outer[6 + col] + if row == 3 { outer[9 + col] } else { 0.0 };
            n += 1;
        }
    }
    out
}

/// placedMeshPlan: a mesh's plan lines as they show placed by `p`. One that keeps z upright is its own plan (`upright`
/// true, its lines as stored); one tilted is seen from above anew, placed. None when the mesh has no plan lines.
pub fn placed_mesh_plan(t: &Tree, i: usize, p: &Placement3) -> R<Option<(Vec<f64>, bool)>> {
    let size = js::max_of(&[js::hypot3(p[0], p[1], p[2]), js::hypot3(p[3], p[4], p[5]), js::hypot3(p[6], p[7], p[8])]);
    let size = if size == 0.0 || size.is_nan() { 1.0 } else { size };
    let tol = 1e-9 * size;
    if p[2].abs() <= tol && p[5].abs() <= tol && p[6].abs() <= tol && p[7].abs() <= tol && p[8].abs() > tol {
        return Ok(mesh_plan(t, i)?.map(|own| (own, true)));
    }
    Ok(mesh_plan_through(t, i, Some(p))?.map(|lines| (lines, false)))
}

/// hasOutline: whether the record or something in it has an outline plan draws.
fn has_outline(t: &Tree, i: usize) -> R<bool> {
    if shape_of(t, i)?.is_some() {
        return Ok(true);
    }
    for c in object_children(t, i) {
        if has_outline(t, c)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// drawnByOutlines: whether plan draws all of a solid's part by the outlines it is made from.
fn drawn_by_outlines(t: &Tree, i: usize) -> R<bool> {
    match t.ty(i) {
        NURBS_SURFACE | MESH | SYMBOL => Ok(false),
        SOLID_ADDITION | GROUP => {
            let kids = object_children(t, i);
            for &c in &kids {
                if !drawn_by_outlines(t, c)? {
                    return Ok(false);
                }
            }
            Ok(!kids.is_empty())
        }
        _ => has_outline(t, i),
    }
}

/// showsEdges: whether Top/Plan shows a solid by its body's edges, a NURBS surface (by its sides with no body) or an addition
/// or subtraction that isn't drawn whole by the outlines of its parts. Not a part of another solid.
pub fn shows_edges(t: &Tree, i: usize) -> R<bool> {
    let ty = t.ty(i);
    let types = || t.children(i).iter().map(|&c| t.ty(c));
    if (ty != NURBS_SURFACE && ty != SOLID_ADDITION) || !(types().any(|c| c == BODY) || is_bare_surface(ty, types())) {
        return Ok(false);
    }
    Ok(!in_solid(t, i) && !drawn_by_outlines(t, i)?)
}

/// Whether a solid shows its edges as one of its layer's own objects (edgesShowOnLayer in
/// model.ts), held by nothing or by groups: one in a wall, a roof, a slab or a plug-in is its 3D part.
pub fn edges_show_on_layer(t: &Tree, i: usize) -> R<bool> {
    let ty = t.ty(i);
    if ty != NURBS_SURFACE && ty != SOLID_ADDITION {
        return Ok(false);
    }
    let mut p = t.parent_of(i);
    while let Some(k) = p {
        if t.ty(k) != GROUP {
            break;
        }
        p = t.parent_of(k);
    }
    Ok(p.is_none_or(|k| t.ty(k) == LAYER) && shows_edges(t, i)?)
}

/// meshShowsInPlan: whether what holds a mesh leaves Top/Plan to show it.
pub fn mesh_shows_in_plan(t: &Tree, i: usize) -> R<bool> {
    let mut p = t.parent_of(i);
    while let Some(k) = p {
        let ty = t.ty(k);
        if SHOWS_ITS_OWN_PLAN.contains(&ty) {
            return Ok(false);
        }
        if ty == GROUP && draws_plan(t, k)? {
            return Ok(false);
        }
        p = t.parent_of(k);
    }
    Ok(true)
}

/// mesh_shows_in_plan with draws_plan's answers kept in `drawn`, one byte a record (0 not asked, 1 no, 2 yes), for one
/// walk of the object index over records that stay as they are (model.ts's meshShowsInPlan with its `drawn` memo).
/// Without it each of a group's meshes read all its members again: a group of 30,000 meshes took 900 million reads.
/// A `drawn` not sized to the tree is not used.
pub fn mesh_shows_in_plan_drawn(t: &Tree, i: usize, drawn: &mut [u8]) -> R<bool> {
    if drawn.len() != t.data.len() {
        return mesh_shows_in_plan(t, i);
    }
    let mut p = t.parent_of(i);
    while let Some(k) = p {
        let ty = t.ty(k);
        if SHOWS_ITS_OWN_PLAN.contains(&ty) {
            return Ok(false);
        }
        if ty == GROUP && draws_plan_drawn(t, k, drawn)? {
            return Ok(false);
        }
        p = t.parent_of(k);
    }
    Ok(true)
}

/// draws_plan, its answer for each group kept in `drawn` (mesh_shows_in_plan_drawn).
fn draws_plan_drawn(t: &Tree, g: usize, drawn: &mut [u8]) -> R<bool> {
    match drawn[g] {
        1 => return Ok(false),
        2 => return Ok(true),
        _ => {}
    }
    let mut hit = false;
    for &c in t.children(g) {
        hit = if t.ty(c) == GROUP { draws_plan_drawn(t, c, drawn)? } else { !SOLIDS.contains(&t.ty(c)) && shape_of(t, c)?.is_some() };
        if hit {
            break;
        }
    }
    drawn[g] = if hit { 2 } else { 1 };
    Ok(hit)
}

/// drawsPlan: whether a group draws anything in plan (its own groups recursively, or a child that is not a solid and has a shape).
pub fn draws_plan(t: &Tree, g: usize) -> R<bool> {
    for &c in t.children(g) {
        let hit = if t.ty(c) == GROUP { draws_plan(t, c)? } else { !SOLIDS.contains(&t.ty(c)) && shape_of(t, c)?.is_some() };
        if hit {
            return Ok(true);
        }
    }
    Ok(false)
}

/// shapeOf: the record's decoded shape, or None. decodeShape is read with the record's holder (its type and bytes); a
/// shape the TypeScript throws on (any error but a hand-off) is None, as shapeOf's try gives.
pub fn shape_of(t: &Tree, i: usize) -> R<Option<Shape>> {
    match decode_shape(&t.geo(i, 0, 1)) {
        Ok(s) => Ok(s),
        Err(e) if is_to_typescript(&e) => Err(e),
        Err(_) => Ok(None),
    }
}

/// placedShape: the record's shape placed by `m` (symbol contents), as a shape object. Rectangles and arcs that `m`
/// would skew are traced as polygons. `upright` reads a plug-in's text the right way up (uprightText).
pub fn placed_shape(t: &Tree, i: usize, m: &Affine, upright: bool) -> R<Option<Value>> {
    let s = match shape_of(t, i)? {
        Some(s) => s,
        None => return Ok(None),
    };
    if is_identity(m) {
        return Ok(Some(s.to_value()));
    }
    if s.kind == "text" {
        let placed: Value = placed_text(&s.to_value(), m).into();
        if !upright {
            return Ok(Some(placed));
        }
        let shape = Shape::from_value(&placed);
        return Ok(Some(upright_text(&placed, &shape, t, i, m)?.0.into()));
    }
    // A profile's cached box can be stale (rect_frame_in settles it from the extrude it is in). The placed copy
    // is read with no extrude round it, so it is given the right box first, or it is drawn where the old one is.
    let mut d = std::borrow::Cow::Borrowed(t.data[i]);
    match stale_rect_bounds(&t.geo(i, 0, 1)) {
        Ok(Some(b)) => write_bbox(d.to_mut(), b, 0x68)?,
        Err(e) if is_to_typescript(&e) => return Err(e),
        _ => {}
    }
    match transform_record(&d, t.ty(i), m) {
        Ok(Some(bytes)) if bytes.len() >= MIN_RECORD => {
            let rec = Rec { ty: bytes[0x19] as f64, data: &bytes, children: Vec::new(), parent: None };
            match decode_shape(&rec) {
                Ok(shape) => return Ok(shape.map(|s| s.to_value())),
                Err(e) if is_to_typescript(&e) => return Err(e),
                Err(_) => {}
            }
        }
        Err(e) if is_to_typescript(&e) => return Err(e),
        // an unknown layout, or a record the transform or decode throws on: fall back to mapping the outline
        _ => {}
    }
    Ok(Some(outline_through(&s, m)?.to_value()))
}

/// sweptOutline: a profile in an extrude on its side, seen from above: the hull of its outline at both ends (exact for a
/// convex profile), where placed_shape would draw it squashed flat. `run` is how far the extrude runs in plan under the
/// placement outside its frame (frame_run); None when this record isn't such a profile.
pub fn swept_shape(t: &Tree, i: usize, m: &Affine, run: Option<Pt>) -> R<Option<Value>> {
    let run = match run {
        Some(run) if t.geo(i, 0, 1).parent.as_deref().is_some_and(|p| p.ty == 24.0) => run,
        _ => return Ok(None),
    };
    let s = match shape_of(t, i)? {
        Some(s) if s.kind != "text" && s.kind != "locus" => s,
        _ => return Ok(None),
    };
    let mut points = outline_through(&s, m)?.points.unwrap_or_default();
    let far: Vec<Pt> = points.iter().map(|p| Pt { x: p.x + run.x, y: p.y + run.y }).collect();
    points.extend(far);
    let points = hull_of(&points);
    let shape = Shape { kind: "polygon".to_string(), closed: true, bbox: bbox_of_points(&points), points: Some(points), ..Shape::default() };
    Ok(Some(shape.to_value()))
}

/// frameView's run: how far the extrude `c` on its side runs in plan under `m`, the placement outside its own frame.
pub fn frame_run(t: &Tree, c: usize, m: &Affine) -> R<Option<Pt>> {
    let d = t.data[c];
    if plan_frame(d, t.ty(c))?.is_none() {
        return Ok(None);
    }
    Ok(plan_sweep(d, t.ty(c))?.map(|run| {
        let from = apply_affine(m, Pt { x: 0.0, y: 0.0 });
        let to = apply_affine(m, run);
        Pt { x: to.x - from.x, y: to.y - from.y }
    }))
}

/// What is left of a solid subtraction, in plan (the hull of its own box), and whether a part of it is one taken away.
#[derive(Clone)]
pub struct Trim {
    pub outline: Vec<Pt>,
    pub cutter: bool,
}

/// frameView's trim: what the parts of `c` show within in plan under `m`, the placement outside its own frame, inside
/// `over` (what `c` itself shows within, when it is a part of a subtraction).
pub fn frame_trim(t: &Tree, c: usize, m: &Affine, over: Option<&Trim>) -> R<Option<Trim>> {
    let d = t.data[c];
    if plan_frame(d, t.ty(c))?.is_none() {
        return Ok(over.cloned());
    }
    let left = plan_cut(d, t.ty(c))?.map(|ps| {
        // + 0: no −0, which the two languages would sort apart
        let placed: Vec<Pt> = ps.iter().map(|&p| apply_affine(m, p)).map(|p| Pt { x: p.x + 0.0, y: p.y + 0.0 }).collect();
        hull_of(&placed)
    });
    let cutter = over.is_some_and(|o| o.cutter || is_taken_away(t, c));
    Ok(match (left, over) {
        (Some(b), Some(o)) if b.len() >= 3 => Some(Trim { outline: clip_to_convex(&b, &o.outline), cutter }),
        (Some(b), None) if b.len() >= 3 => Some(Trim { outline: b, cutter }),
        (_, Some(o)) => Some(Trim { outline: o.outline.clone(), cutter }),
        _ => None,
    })
}

/// isTakenAway: whether a part of a solid is one a subtraction takes away (any but its first).
fn is_taken_away(t: &Tree, c: usize) -> bool {
    t.parent_of(c).is_some_and(|p| is_subtraction(t.data[p], t.ty(p)) && object_children(t, p).first() != Some(&c))
}

/// TRIM_SLACK: how far past what is left of a solid a part of it may reach and still be drawn whole, mm
const TRIM_SLACK: f64 = 0.01;

/// clipToConvex: the points of a closed outline inside a convex one (anticlockwise), cut along its sides.
fn clip_to_convex(points: &[Pt], outline: &[Pt]) -> Vec<Pt> {
    let mut out = points.to_vec();
    for k in 0..outline.len() {
        if out.is_empty() {
            break;
        }
        let (a, b) = (outline[k], outline[(k + 1) % outline.len()]);
        let side = |p: Pt| (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
        let from = std::mem::take(&mut out);
        for i in 0..from.len() {
            let (p, q) = (from[i], from[(i + 1) % from.len()]);
            let (dp, dq) = (side(p), side(q));
            if dp >= 0.0 {
                out.push(p);
            }
            if (dp >= 0.0) != (dq >= 0.0) {
                let s = dp / (dp - dq);
                out.push(Pt { x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s });
            }
        }
    }
    out
}

/// doubleArea: twice the area a closed outline goes round, positive anticlockwise.
fn double_area(points: &[Pt]) -> f64 {
    let mut sum = 0.0;
    for i in 0..points.len() {
        let (p, q) = (points[i], points[(i + 1) % points.len()]);
        sum += p.x * q.y - q.x * p.y;
    }
    sum
}

/// trimmedShape: a part of a subtraction as plan shows it, whole when it stays within what is left of the solid, else cut
/// off there; None for one taken away that covers all that is left. A shape under no subtraction is given back as it is.
pub fn trimmed_shape(shape: Option<Value>, trim: Option<&Trim>) -> R<Option<Value>> {
    let (v, trim) = match (shape, trim) {
        (Some(v), Some(trim)) => (v, trim),
        (shape, _) => return Ok(shape),
    };
    if !truthy(&v) {
        return Ok(Some(v));
    }
    let s = Shape::from_value(&v);
    let round = s.kind == "arc" && s.sweep_angle.unwrap_or(360.0).abs() >= 360.0;
    if !s.closed && !round {
        return Ok(Some(v));
    }
    let outline = &trim.outline;
    if outline.len() < 3 {
        return Ok(None);
    }
    let points = if round { outline_through(&s, &IDENTITY)?.points } else { s.points }.unwrap_or_default();
    let inside = (0..outline.len()).all(|k| {
        let (a, b) = (outline[k], outline[(k + 1) % outline.len()]);
        let slack = -TRIM_SLACK * js::hypot2(b.x - a.x, b.y - a.y);
        points.iter().all(|p| (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= slack)
    });
    if inside {
        return Ok(Some(v));
    }
    let cut = clip_to_convex(&points, outline);
    let area = double_area(&cut).abs();
    let whole = double_area(outline);
    if cut.len() < 3 || !(area > 1e-9 * whole) || (trim.cutter && area >= whole * (1.0 - 1e-6)) {
        return Ok(None);
    }
    let shape = Shape { kind: "polygon".to_string(), closed: true, bbox: bbox_of_points(&cut), points: Some(cut), ..Shape::default() };
    Ok(Some(shape.to_value()))
}

/// hullOf: the convex hull of `points`, anticlockwise.
fn hull_of(points: &[Pt]) -> Vec<Pt> {
    let mut sorted = points.to_vec();
    sorted.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    let cross = |o: &Pt, a: &Pt, b: &Pt| (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    let half = |pts: &mut dyn Iterator<Item = &Pt>| {
        let mut h: Vec<Pt> = Vec::new();
        for p in pts {
            while h.len() >= 2 && cross(&h[h.len() - 2], &h[h.len() - 1], p) <= 0.0 {
                h.pop();
            }
            h.push(*p);
        }
        h.pop();
        h
    };
    let mut hull = half(&mut sorted.iter());
    hull.extend(half(&mut sorted.iter().rev()));
    hull
}

/// outlineThrough: a shape's outline (an arc sampled at 48 steps) carried through `m`, as a polygon.
pub fn outline_through(s: &Shape, m: &Affine) -> R<Shape> {
    let pts: Vec<Pt> = match (&s.kind[..], s.center) {
        ("arc", Some(center)) => {
            let sweep = s.sweep_angle.unwrap_or(360.0);
            let rx = s.rx.unwrap_or(0.0);
            let ry = s.ry.unwrap_or(0.0);
            let start = s.start_angle.unwrap_or(0.0);
            (0..=48)
                .map(|i| {
                    let a = ((start + (sweep * i as f64) / 48.0) * std::f64::consts::PI) / 180.0;
                    Pt { x: center.x + rx * js::cos(a), y: center.y + ry * js::sin(a) }
                })
                .collect()
        }
        _ => match &s.points {
            Some(p) => p.clone(),
            None => return Err(missing_property("map")),
        },
    };
    let points: Vec<Pt> = pts.iter().map(|&p| apply_affine(m, p)).collect();
    Ok(Shape {
        kind: "polygon".to_string(),
        closed: s.closed || s.kind == "rect",
        bbox: bbox_of_points(&points),
        points: Some(points),
        ..Shape::default()
    })
}

/// hold: what the containers an object sits in give it: a drop shadow it casts, and the share of its fill and pen
/// opacity a plug-in's own opacity leaves. `info` is an ObjectInfo object; `held` is {shadow?, fill, pen}.
pub fn hold(info: &mut Obj, held: &Value) {
    let shadow = field(held, "shadow");
    if truthy(shadow) {
        info.put("shadow", shadow.clone());
    }
    let fill = num(field(held, "fill"));
    let pen = num(field(held, "pen"));
    let a = info.get("attrs").cloned().unwrap_or(Value::Undefined);
    if truthy(&a) && (fill < 1.0 || pen < 1.0) {
        let mut next = match &a {
            Value::Obj(kv) => Obj(kv.clone()),
            _ => Obj::new(),
        };
        let fill_opacity = num(field(&a, "fillOpacity")) * fill;
        let pen_opacity = num(field(&a, "penOpacity")) * pen;
        next.put("fillOpacity", fill_opacity);
        next.put("penOpacity", pen_opacity);
        info.put("attrs", next);
    }
}

/// strictest: hidden if any is, else grayed if any is, else visible.
pub fn strictest(vs: &[Option<&str>]) -> &'static str {
    if vs.contains(&Some("hidden")) {
        "hidden"
    } else if vs.contains(&Some("grayed")) {
        "grayed"
    } else {
        "visible"
    }
}

/// withContainers: an object's visibility given the classes it sits in (`inclasses` as class indexes, `vis` the
/// visibility of each index). A None `inclasses` is the object's own visibility.
pub fn with_containers(own: Option<&str>, class_name: &str, inclasses: Option<&[f64]>, vis: impl Fn(f64) -> Option<String>) -> Option<String> {
    let inclasses = match inclasses {
        Some(v) => v,
        // withContainers: no class list gives own back as it was, undefined included
        None => return own.map(|s| s.to_string()),
    };
    // strictest only looks for hidden and grayed, so an undefined own reads as visible there
    let first = if class_name == "None" { "visible" } else { own.map(visibility_static).unwrap_or("visible") };
    let mut all: Vec<Option<String>> = vec![Some(first.to_string())];
    all.extend(inclasses.iter().map(|&k| vis(k)));
    let refs: Vec<Option<&str>> = all.iter().map(|v| v.as_deref()).collect();
    Some(strictest(&refs).to_string())
}

/// a visibility name as the static string it is (anything but the three is visible, as strictest treats it)
fn visibility_static(v: &str) -> &'static str {
    match v {
        "hidden" => "hidden",
        "grayed" => "grayed",
        _ => "visible",
    }
}

/// mapBox's two-corner form on the sheet: the box of two points carried by `m`.
pub fn map_box_two(m: &Affine, b: &BBox) -> Option<BBox> {
    bbox_of_points(&[apply_affine(m, Pt { x: b.x0, y: b.y0 }), apply_affine(m, Pt { x: b.x1, y: b.y1 })])
}

/// mapShape's box carry: the box of the four corners of `b` placed by `m`.
fn map_box_corners(b: Option<BBox>, m: &Affine) -> Option<BBox> {
    let b = b?;
    bbox_of_points(&[
        apply_affine(m, Pt { x: b.x0, y: b.y0 }),
        apply_affine(m, Pt { x: b.x1, y: b.y0 }),
        apply_affine(m, Pt { x: b.x1, y: b.y1 }),
        apply_affine(m, Pt { x: b.x0, y: b.y1 }),
    ])
}

/// A shape object's own keys, as a spread's copy (`{...s}`), for the functions that return it with some keys changed.
fn spread(src: &Value) -> Obj {
    match src {
        Value::Obj(kv) => Obj(kv.clone()),
        _ => Obj::new(),
    }
}

/// `??`: undefined and null read as 0.
fn or_zero(v: &Value) -> f64 {
    match v {
        Value::Undefined | Value::Null => 0.0,
        v => num(v),
    }
}

/// A box in a shape object's bbox key, when it is one.
fn bbox_field(src: &Value) -> Option<BBox> {
    match field(src, "bbox") {
        v @ Value::Obj(_) => Some(BBox::from_value(v)),
        _ => None,
    }
}

/// The `bbox` a shape object keeps when no corner moves it: the key's own value (undefined, null or a box).
fn keep_bbox(src: &Value) -> Value {
    match field(src, "bbox") {
        v @ Value::Obj(_) => v.clone(),
        Value::Null => Value::Null,
        _ => Value::Undefined,
    }
}

/// placedText: text placed by `m`, as the shape object `{...s, anchor, textSize, textAngle, bbox}`. Unlike the Scale
/// command, which keeps text sizes, a scaled symbol or a viewport's drawing shows its text scaled with it.
pub fn placed_text(src: &Value, m: &Affine) -> Obj {
    let k = (m.a * m.d - m.b * m.c).abs().sqrt();
    let corners: Option<Vec<Pt>> = bbox_field(src).map(|b| {
        [Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }]
            .iter()
            .map(|&p| apply_affine(m, p))
            .collect()
    });
    let mut o = spread(src);
    // `s.anchor && applyAffine(m, s.anchor)`: undefined and null stay as they are
    let anchor = match field(src, "anchor") {
        Value::Undefined => Value::Undefined,
        Value::Null => Value::Null,
        a => apply_affine(m, Pt::from_value(a)).to_value(),
    };
    o.put("anchor", anchor);
    let text_size = match field(src, "textSize") {
        Value::Undefined => Value::Undefined,
        t => Value::Num(num(t) * k),
    };
    o.put("textSize", text_size);
    let turn = (js::atan2(m.b, m.a) * 180.0) / std::f64::consts::PI;
    o.put("textAngle", or_zero(field(src, "textAngle")) + turn);
    let bbox = match &corners {
        Some(c) if !c.is_empty() => bbox_of_points(c).map(|b| b.to_value()).unwrap_or(Value::Null),
        _ => keep_bbox(src),
    };
    o.put("bbox", bbox);
    o
}

/// uprightText's new anchor and angle, or None where it returns the shape as it is: text in a plug-in reads the right way
/// up, as Vectorworks draws it, placed turned past 90 degrees (up to 270): it turns half a turn about its box's centre.
fn upright_turn(t: &Shape, tree: &Tree, i: usize, m: &Affine) -> R<Option<(Pt, f64)>> {
    let turn = js::rem(js::rem(t.text_angle.unwrap_or(0.0), 360.0) + 360.0, 360.0);
    let anchor = match t.anchor {
        Some(a) if !(turn <= 90.0 + 1e-6 || turn > 270.0 + 1e-6) => a,
        _ => return Ok(None),
    };
    let frame = read_text_frame(tree.data[i], t.text.as_deref().unwrap_or(""))?;
    let corners: Vec<Pt> = text_corners(&frame).iter().map(|&p| apply_affine(m, p)).collect();
    let sx = corners.iter().fold(0.0, |s, p| s + p.x);
    let sy = corners.iter().fold(0.0, |s, p| s + p.y);
    let c = Pt { x: sx / 4.0, y: sy / 4.0 };
    Ok(Some((Pt { x: 2.0 * c.x - anchor.x, y: 2.0 * c.y - anchor.y }, t.text_angle.unwrap_or(0.0) - 180.0)))
}

/// uprightText: the shape object `src` (decoded as `shape`), with its anchor and angle turned about the box's centre
/// when it is upside down (see upright_turn). Returns the object and whether it changed (the TypeScript returns `t`
/// itself when it doesn't).
pub fn upright_text(src: &Value, shape: &Shape, tree: &Tree, i: usize, m: &Affine) -> R<(Obj, bool)> {
    match upright_turn(shape, tree, i, m)? {
        None => Ok((spread(src), false)),
        Some((anchor, angle)) => {
            let mut o = spread(src);
            o.put("anchor", anchor.to_value());
            o.put("textAngle", angle);
            Ok((o, true))
        }
    }
}

/// upsideDownText: the centre of a text's box when, in a plug-in, it would be drawn turned half a turn about it to read
/// the right way up (see upright_text); None otherwise.
pub fn upside_down_text(t: &Tree, i: usize) -> R<Option<Pt>> {
    if t.ty(i) != TEXT {
        return Ok(None);
    }
    let s = match shape_of(t, i)? {
        Some(s) => s,
        None => return Ok(None),
    };
    let Some(a) = s.anchor else { return Ok(None) };
    match upright_turn(&s, t, i, &IDENTITY)? {
        None => Ok(None),
        Some((b, _)) => Ok(Some(Pt { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 })),
    }
}

const IDENTITY: Affine = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };

/// mapShape: a shape object carried through `m`. Arcs stay arcs when m turns, scales evenly and keeps their axes upright
/// (or they are circles); otherwise they become polygons. The object keeps its keys in order, undefined ones too (a spread).
pub fn map_shape(src: &Value, m: &Affine) -> R<Value> {
    if is_identity(m) {
        return Ok(src.clone());
    }
    let s = Shape::from_value(src);
    if s.kind == "text" {
        return Ok(placed_text(src, m).into());
    }
    if let (true, Some(center), Some(rx)) = (s.kind == "arc", s.center, s.rx) {
        let k = js::hypot2(m.a, m.b);
        let even = m.a * m.d - m.b * m.c > 0.0 && (m.a - m.d).abs() <= 1e-9 * k && (m.b + m.c).abs() <= 1e-9 * k;
        let ry = s.ry.unwrap_or(rx);
        if !even || (m.b.abs() > 1e-9 * k && (rx.abs() - ry.abs()).abs() > 1e-9 * rx.abs()) {
            return Ok(outline_through(&s, m)?.to_value());
        }
        let turn = (js::atan2(m.b, m.a) * 180.0) / std::f64::consts::PI;
        let mut o = spread(src);
        o.put("center", apply_affine(m, center).to_value());
        o.put("rx", rx * k);
        o.put("ry", ry * k);
        o.put("startAngle", s.start_angle.unwrap_or(0.0) + turn);
        let bbox = match s.bbox {
            Some(b) => map_box_corners(Some(b), m).map(|b| b.to_value()).unwrap_or(Value::Null),
            None => Value::Null,
        };
        o.put("bbox", bbox);
        return Ok(o.into());
    }
    let src_points = match &s.points {
        Some(p) => p,
        None => return Err(missing_property("map")),
    };
    let points: Vec<Pt> = src_points.iter().map(|&p| apply_affine(m, p)).collect();
    let k = (m.a * m.d - m.b * m.c).abs().sqrt();
    let mut o = spread(src);
    o.put("points", Value::Arr(points.iter().map(|p| p.to_value()).collect()));
    if truthy(field(src, "vertices")) {
        let vs: Vec<Value> = match field(src, "vertices") {
            Value::Arr(v) => v.clone(),
            _ => Vec::new(),
        };
        let mapped: Vec<Value> = vs
            .iter()
            .map(|v| {
                let mut vo = spread(v);
                vo.put("p", apply_affine(m, Pt::from_value(field(v, "p"))).to_value());
                vo.put("radius", num(field(v, "radius")) * k);
                vo.into()
            })
            .collect();
        o.put("vertices", Value::Arr(mapped));
    }
    let bbox = if points.is_empty() {
        match s.bbox {
            Some(b) => map_box_corners(Some(b), m).map(|b| b.to_value()).unwrap_or(Value::Null),
            None => Value::Null,
        }
    } else {
        bbox_of_points(&points).map(|b| b.to_value()).unwrap_or(Value::Null)
    };
    o.put("bbox", bbox);
    Ok(o.into())
}

/// mapShape on a decoded shape: map_shape's result as Shape::from_value reads it, with no Value built. Each field map_shape
/// sets gets the value Shape::from_value gives it; the others are the shape's own, as the spread keeps them. A decoded
/// shape holds no null or undefined where map_shape tests for one, so every optional field is Some or None by the same test.
pub fn map_shape_typed(s: &Shape, m: &Affine) -> R<Shape> {
    if is_identity(m) {
        return Ok(s.clone());
    }
    if s.kind == "text" {
        return Ok(placed_text_typed(s, m));
    }
    if let (true, Some(center), Some(rx)) = (s.kind == "arc", s.center, s.rx) {
        let k = js::hypot2(m.a, m.b);
        let even = m.a * m.d - m.b * m.c > 0.0 && (m.a - m.d).abs() <= 1e-9 * k && (m.b + m.c).abs() <= 1e-9 * k;
        let ry = s.ry.unwrap_or(rx);
        if !even || (m.b.abs() > 1e-9 * k && (rx.abs() - ry.abs()).abs() > 1e-9 * rx.abs()) {
            return outline_through(s, m);
        }
        let turn = (js::atan2(m.b, m.a) * 180.0) / std::f64::consts::PI;
        let mut o = s.clone();
        o.center = Some(apply_affine(m, center));
        o.rx = Some(rx * k);
        o.ry = Some(ry * k);
        o.start_angle = Some(s.start_angle.unwrap_or(0.0) + turn);
        o.bbox = map_box_corners(s.bbox, m);
        return Ok(o);
    }
    let src_points = match &s.points {
        Some(p) => p,
        None => return Err(missing_property("map")),
    };
    let points: Vec<Pt> = src_points.iter().map(|&p| apply_affine(m, p)).collect();
    let k = (m.a * m.d - m.b * m.c).abs().sqrt();
    let mut o = s.clone();
    // a vertex list is mapped whole (map_shape's `truthy(vertices)`: a decoded shape's list is an array, or absent)
    o.vertices = s.vertices.as_ref().map(|vs| {
        vs.iter()
            .map(|v| Vertex { p: apply_affine(m, v.p), kind: v.kind.clone(), radius: v.radius * k })
            .collect()
    });
    o.bbox = if points.is_empty() { map_box_corners(s.bbox, m) } else { bbox_of_points(&points) };
    o.points = Some(points);
    Ok(o)
}

/// placedText on a decoded shape (see placed_text): the anchor, text size, angle and box carried by `m`.
fn placed_text_typed(s: &Shape, m: &Affine) -> Shape {
    let k = (m.a * m.d - m.b * m.c).abs().sqrt();
    let mut o = s.clone();
    o.anchor = s.anchor.map(|a| apply_affine(m, a));
    o.text_size = s.text_size.map(|t| t * k);
    let turn = (js::atan2(m.b, m.a) * 180.0) / std::f64::consts::PI;
    o.text_angle = Some(s.text_angle.unwrap_or(0.0) + turn);
    o.bbox = match s.bbox {
        Some(b) => bbox_of_points(&[
            apply_affine(m, Pt { x: b.x0, y: b.y0 }),
            apply_affine(m, Pt { x: b.x1, y: b.y0 }),
            apply_affine(m, Pt { x: b.x1, y: b.y1 }),
            apply_affine(m, Pt { x: b.x0, y: b.y1 }),
        ]),
        None => None,
    };
    o
}

/// unionShapeBox: a box grown to take a shape's box (its bounds, or the box of its points).
pub fn union_shape_box(b: Option<BBox>, s: &Shape) -> R<Option<BBox>> {
    let sb = match s.bbox {
        Some(bb) => Some(bb),
        None => match &s.points {
            Some(p) => bbox_of_points(p),
            None => return Err(missing_property("length")),
        },
    };
    let Some(sb) = sb else { return Ok(b) };
    Ok(Some(match b {
        None => sb,
        Some(bx) => BBox {
            x0: js::min(bx.x0, sb.x0),
            y0: js::min(bx.y0, sb.y0),
            x1: js::max(bx.x1, sb.x1),
            y1: js::max(bx.y1, sb.y1),
        },
    }))
}

