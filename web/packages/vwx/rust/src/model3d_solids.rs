//! model3d.ts's solids without a body, in Rust, step for step (slice 9b of the vwx port): the extrudes, sweeps, multiple
//! extrudes and subtractions Vectorworks saved without their bodies, and the site model's TIN terrain. The TypeScript
//! sections are "extrudes without a body" through "site model terrain" in ../../src/model3d.ts.
//!
//! Probe operations (the input is an array, its items the function's arguments in order). A record is a plain object
//! {type, data, hasNext, children, parent} (hasNext and parent may be left out); its parent chain comes with it:
//!  650  ovalRing(rec, steps)                   -> number[] | null
//!  651  ringTurning(ring, turn)                -> number[]
//!  652  profileRing(rec, steps)                -> number[] | null
//!  653  bridgesOf(ring)                        -> number[] | null     (the indices of the bridge segments, in order)
//!  654  extrudeGeometry(rec, steps)            -> {triangles, edges} | null
//!  655  sweepGeometry(rec, steps)              -> {triangles, edges} | null
//!  656  multiExtrudeGeometry(rec, steps)       -> {triangles, edges} | null
//!  657  signedArea(xy)                         -> number
//!  658  splitTo(xy, n)                         -> number[]
//!  659  leastTwist(base, ring)                 -> number[]
//!  660  heldData(rec)                          -> Uint8Array[]
//!  661  joined(runs)                           -> Float64Array        (runs: each an operand's triangles)
//!  662  operandOf(op, runs, cos, max)          -> Float64Array        (op: the operand record; runs: the triangles objectTriangles
//!                                                                      gave for it, which the document supplies)
//!  663  subtractionOf(operands, cos, max)      -> {triangles, edges} | null  (operands: operandOf's results, in objectChildren order)
//!  664  auxTag(d)                              -> string
//!  665  isProfileGroup(rec)                    -> boolean
//!  666  isSelectionGroup(rec)                  -> boolean
//!  667  hasAuxTag(rec, tag)                    -> boolean
//!  668  isPathGroup(rec)                       -> boolean
//!  669  isWallHoleGroup(rec)                   -> boolean
//!  670  isSourceGroup(rec)                     -> boolean
//!  671  selectionHidden3d(plugin)              -> boolean
//!  672  tinGeometry(owner)                     -> {triangles, edges} | null
//!  673  tdmdRec(owner, kind)                   -> Uint8Array | null
//!  674  objectChildren(parent)                 -> number[]            (the indices of parent.children that are objects)
//!  675  turnSteps(steps)                       -> number              (setTurnSteps' normalised resolution)
//!  676  solidList(recs, steps)                 -> ({triangles, edges} | null)[]  (the timing batch: 24 extrude, 34 sweep,
//!                                                                      38 multiple extrude, each record by its own type)
//!
//! The TypeScript's module-level state is a parameter here: turnSteps (the points per full turn of a curve) comes in as
//! `steps` for the functions that read it. The caches the TypeScript keeps by record only repeat results already made, so
//! they are not kept. Math goes through rodeo_format::js; earcut through rodeo_format::earcut; the solid operations through
//! rodeo_csg, as csg.ts's WebAssembly does, with `cos` the Math.cos of the crease angle and `max` the triangle limit, both
//! given by the caller. Map and Set keys made of coordinates are keyed as String() keys them (see key_of).

use crate::geometry::{decode_shape, rect_frame_in, Rec as GRec};
use crate::nurbs_mesh::is_bare_surface;
use crate::types::{field, items, num, Pt};
use rodeo_csg::{subtract, union};
use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
// Fx-hashed: these maps and sets are looked up and summed, never walked in an order that shows, so the hasher changes
// no answer (std's SipHash showed in a first 3D build's profile)
use crate::fast_map::{FxHashMap as HashMap, FxHashSet as HashSet};

// ---- constants (model3d.ts) ----------------------------------------------------------------------------------------

const AUX: f64 = 76.0;
const GROUP: f64 = 11.0;
const LOCUS: f64 = 17.0;
const EXTRUDE: f64 = 24.0;
const SWEEP: f64 = 34.0;
const MULTI_EXTRUDE: f64 = 38.0;
const POLYGON: f64 = 5.0;
const POLYLINE: f64 = 21.0;
const OVAL: f64 = 4.0;
const MULTI_PLACEHOLDER: f64 = 42.0;
const SOLID_ADDITION: f64 = 84.0;
const SOLID_KIND: usize = 0x17d;
const SOLID_SUBTRACT: u8 = 3;
/// The own-frame 3D box: x1 y1 z1 x0 y0 z0.
const OWN_BOX: usize = 0x9c;
/// A profile corner turning more than this (radians) shows an edge up the side: (20 * Math.PI) / 180.
const CREASE: f64 = (20.0 * std::f64::consts::PI) / 180.0;
/// Above this many points a ring keeps its own start rather than searching for the least twist.
const MAX_TWIST_SEARCH: usize = 512;
const SWEEP_SEGMENT: usize = 0x148;
const SWEEP_ARC: usize = 0x158;
const SWEEP_PITCH: usize = 0x140;
const SWEEP_START: usize = 0x150;
const DEFAULT_SEGMENT: f64 = 5.625;
const MAX_SWEEP_TURNS: f64 = 16.0;
const MAX_SWEEP_STEPS: f64 = 256.0;
const LOCUS_X: usize = 0x70;
const NOT_GEOMETRY: [f64; 10] = [0.0, 48.0, 76.0, 91.0, 93.0, 101.0, 119.0, 121.0, 124.0, 125.0];
const DRAWN: [f64; 10] = [2.0, 3.0, 5.0, 6.0, 10.0, 11.0, 14.0, 15.0, 21.0, 86.0];
const SHOWS_3D: [f64; 9] = [24.0, 25.0, 34.0, 38.0, 40.0, 83.0, 84.0, 114.0, 15.0];
const AUX_TAG: usize = 0x50;
const TDMD_BASE: usize = 0x60;
const TDMD_KIND: usize = 0x56;
const TIN_DATA: usize = 0x58;
const TIN_POINT_SIZES: [usize; 3] = [32, 40, 24];
const TIN_TRIANGLE: usize = 51;
/// The deepest record nesting the walks follow before handing over to the TypeScript. format's encoder gives out near 1,500 levels
/// (before any module runs), so this stays under it: the TypeScript reads what is nested deeper.
const MAX_DEPTH: usize = 1024;
/// setTurnSteps: the fewest points per turn, and the steps used when the preference is not a finite number.
const MIN_TURN_STEPS: f64 = 8.0;
const DEFAULT_TURN_STEPS: f64 = 48.0;

/// A number as a Map or Set keys it, as String() does: -0 is 0, every NaN is one key.
fn key_of(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        f64::NAN.to_bits()
    } else {
        x.to_bits()
    }
}

// ---- records -------------------------------------------------------------------------------------------------------

/// A record as the TypeScript's Rec reads: its type, its bytes, whether another record follows it in its list, the
/// records it holds and the record that holds it.
#[derive(Debug)]
pub struct SRec<'a> {
    pub ty: f64,
    pub data: &'a [u8],
    pub has_next: bool,
    pub children: Vec<SRec<'a>>,
    pub parent: Option<Box<SRec<'a>>>,
}

impl<'a> SRec<'a> {
    pub fn from_value(v: &'a Value) -> Result<SRec<'a>, String> {
        let data = field(v, "data").as_bytes().ok_or_else(|| to_typescript("a record's data that is not bytes"))?;
        let children = match field(v, "children") {
            Value::Arr(cs) => cs.iter().map(SRec::from_value).collect::<Result<Vec<_>, _>>()?,
            _ => Vec::new(),
        };
        let parent = match field(v, "parent") {
            Value::Undefined | Value::Null => None,
            p => Some(Box::new(SRec::from_value(p)?)),
        };
        Ok(SRec { ty: num(field(v, "type")), data, has_next: matches!(field(v, "hasNext"), Value::Bool(true)), children, parent })
    }
}

/// Each record's node, built where a walk asks for one: the subtree of the record asked for, or the node within a
/// subtree already built that holds it (found through its holders' places among their siblings). A drawing's walk
/// reaches its layers and the symbols they place, not every record: building every record's node first (a children
/// Vec each) was a tenth of a held build on a 147,000-record private sample, whose walk reaches about 15,000.
pub struct Forest<'a> {
    built: Vec<std::cell::OnceCell<Box<SRec<'a>>>>,
    /// each record's place among its holder's children, made the first time a node is found inside a built subtree
    place: std::cell::OnceCell<Vec<u32>>,
}

impl<'a> Forest<'a> {
    pub fn new(records: usize) -> Self {
        Forest { built: (0..records).map(|_| std::cell::OnceCell::new()).collect(), place: std::cell::OnceCell::new() }
    }

    /// Record `i`'s node, None when there is no record `i`.
    pub fn node<'s>(&'s self, tree: &crate::model_tree::Tree<'a, '_>, i: usize) -> Option<&'s SRec<'a>> {
        let own = self.built.get(i)?;
        if let Some(n) = own.get() {
            return Some(n);
        }
        // the nearest holder with a subtree built holds this node: down from it by each holder's place
        let mut path: Vec<usize> = Vec::new();
        let mut at = i;
        while let Some(p) = tree.parent_of(at) {
            path.push(at);
            if let Some(top) = self.built[p].get() {
                let place = self.place.get_or_init(|| places(tree));
                let mut n: &SRec<'a> = top;
                for &q in path.iter().rev() {
                    n = &n.children[place[q] as usize];
                }
                return Some(n);
            }
            at = p;
        }
        Some(own.get_or_init(|| Box::new(subtree_of(tree, i))))
    }
}

/// Each record's place among its holder's children (0 for a root).
fn places(tree: &crate::model_tree::Tree<'_, '_>) -> Vec<u32> {
    let mut out = vec![0u32; tree.data.len()];
    for i in 0..tree.data.len() {
        for (k, &c) in tree.children(i).iter().enumerate() {
            out[c] = k as u32;
        }
    }
    out
}

/// Record `root`'s node and everything under it, without recursion (a holder's records come after it, Links::new).
fn subtree_of<'a>(tree: &crate::model_tree::Tree<'a, '_>, root: usize) -> SRec<'a> {
    let mut stack: Vec<(usize, Vec<SRec<'a>>)> = vec![(root, Vec::with_capacity(tree.children(root).len()))];
    loop {
        let next = {
            let (i, kids) = stack.last().expect("the root's frame is popped last");
            tree.children(*i).get(kids.len()).copied()
        };
        if let Some(c) = next {
            stack.push((c, Vec::with_capacity(tree.children(c).len())));
            continue;
        }
        let (i, kids) = stack.pop().expect("the root's frame is popped last");
        let done = SRec { ty: tree.ty(i) as f64, data: tree.data[i], has_next: tree.has_next(i), children: kids, parent: None };
        match stack.last_mut() {
            Some((_, up)) => up.push(done),
            None => return done,
        }
    }
}

/// The records above `s`, nearest first, as its parent chain gives them.
fn ancestors_of<'s, 'a>(s: &'s SRec<'a>) -> Vec<&'s SRec<'a>> {
    let mut out = Vec::new();
    let mut p = s.parent.as_deref();
    while let Some(x) = p {
        out.push(x);
        p = x.parent.as_deref();
    }
    out
}

/// The records above a record, nearest first, with `r` itself in front: the ancestors of one of r's children.
fn above<'s, 'a>(r: &'s SRec<'a>, anc: &[&'s SRec<'a>]) -> Vec<&'s SRec<'a>> {
    let mut v = Vec::with_capacity(anc.len() + 1);
    v.push(r);
    v.extend_from_slice(anc);
    v
}

/// The parent chain (nearest first) as geometry.rs's Rec, each record without its children.
fn chain<'a>(anc: &[&SRec<'a>]) -> Option<Box<GRec<'a>>> {
    let (first, rest) = anc.split_first()?;
    Some(Box::new(GRec { ty: first.ty, data: first.data, children: Vec::new(), parent: chain(rest) }))
}

/// `s` as geometry.rs's Rec, with its children and the records above it in `anc` (decodeShape and rectFrameIn read them).
fn geo<'a>(s: &SRec<'a>, anc: &[&SRec<'a>], depth: usize) -> Result<GRec<'a>, String> {
    if depth > MAX_DEPTH {
        return Err(to_typescript("a record nested deeper than the module follows"));
    }
    let up = above(s, anc);
    let children = s.children.iter().map(|c| geo(c, &up, depth + 1)).collect::<Result<Vec<_>, _>>()?;
    Ok(GRec { ty: s.ty, data: s.data, children, parent: chain(anc) })
}

/// model.ts's auxCount: how many aux records a record's list starts with.
fn aux_count(parent: &SRec) -> usize {
    for (i, c) in parent.children.iter().enumerate() {
        if !c.has_next {
            return if c.ty == 0.0 { 0 } else { i + 1 };
        }
    }
    0
}

/// model.ts's objectChildren, as the indices of the children that are objects.
fn object_child_indices(parent: &SRec) -> Vec<usize> {
    let k = aux_count(parent);
    parent.children.iter().enumerate().filter(|(i, c)| c.ty != 0.0 && (*i >= k || DRAWN.contains(&c.ty))).map(|(i, _)| i).collect()
}

fn object_children<'s, 'a>(parent: &'s SRec<'a>) -> Vec<&'s SRec<'a>> {
    object_child_indices(parent).into_iter().map(|i| &parent.children[i]).collect()
}

/// auxTag: the four characters at +0x50 of an aux record, "" when it is too short.
pub fn aux_tag(d: &[u8]) -> String {
    if d.len() < AUX_TAG + 4 {
        return String::new();
    }
    d[AUX_TAG..AUX_TAG + 4].iter().map(|&b| b as char).collect()
}

/// aux_tag(d) == tag, for a tag of four ASCII characters, without making the String (a byte past 0x7f is a char that no
/// ASCII tag matches, and a record too short has no tag: both false, as they compare there).
#[inline]
pub fn aux_tag_is(d: &[u8], tag: &[u8; 4]) -> bool {
    d.get(AUX_TAG..AUX_TAG + 4) == Some(&tag[..])
}

fn f64_at(d: &[u8], at: usize) -> f64 {
    f64::from_le_bytes(d[at..at + 8].try_into().expect("8 bytes"))
}

fn u32_at(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(d[at..at + 4].try_into().expect("4 bytes"))
}

/// tdmdRec: the TDMD record of the given kind (its 4CC as stored) that `owner` holds, or None.
pub fn tdmd_rec<'a>(owner: &SRec<'a>, kind: &str) -> Option<&'a [u8]> {
    for c in &owner.children {
        let d = c.data;
        if c.ty != AUX || !aux_tag_is(d, b"TDMD") || d.len() < TDMD_BASE {
            continue;
        }
        if d[TDMD_KIND..TDMD_KIND + 4].iter().map(|&b| b as char).eq(kind.chars()) {
            return Some(d);
        }
    }
    None
}

pub fn has_aux_tag(r: &SRec, tag: &str) -> bool {
    match <&[u8; 4]>::try_from(tag.as_bytes()) {
        Ok(t) if tag.is_ascii() => r.children.iter().any(|c| c.ty == AUX && aux_tag_is(c.data, t)),
        _ => r.children.iter().any(|c| c.ty == AUX && aux_tag(c.data) == tag),
    }
}

pub fn is_profile_group(r: &SRec) -> bool {
    r.ty == GROUP && r.children.iter().any(|c| c.ty == AUX && aux_tag_is(c.data, b"gorp"))
}

pub fn is_selection_group(r: &SRec) -> bool {
    r.ty == GROUP && r.children.iter().any(|c| c.ty == AUX && aux_tag_is(c.data, b"gles"))
}

pub fn is_path_group(r: &SRec) -> bool {
    r.ty == GROUP && r.children.iter().any(|c| c.ty == AUX && aux_tag_is(c.data, b"gtap"))
}

pub fn is_wall_hole_group(r: &SRec) -> bool {
    r.ty == GROUP && r.children.iter().any(|c| c.ty == AUX && (aux_tag_is(c.data, b"gchw") || aux_tag_is(c.data, b"ggcw")))
}

/// isSourceGroup: a profile group, or a group whose path is draped on the terrain.
pub fn is_source_group(r: &SRec) -> bool {
    is_profile_group(r) || (r.ty == GROUP && tdmd_rec(r, "htap").is_some())
}

/// selectionHidden3d's walk: whether something a plug-in holds, outside its source and selection groups, shows in 3D.
fn any_shows_3d(r: &SRec, depth: usize) -> Result<bool, String> {
    if depth > MAX_DEPTH {
        return Err(to_typescript("a record nested deeper than the module follows"));
    }
    for c in &r.children {
        if c.ty != AUX
            && !is_source_group(c)
            && !is_selection_group(c)
            && !is_wall_hole_group(c)
            && (SHOWS_3D.contains(&c.ty) || is_bare_surface(c.ty as u32, c.children.iter().map(|k| k.ty as u32)) || any_shows_3d(c, depth + 1)?)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

// ---- rings ---------------------------------------------------------------------------------------------------------

/// A solid's output: its triangles and its crease edges, as the TypeScript's BodyGeometry.
#[derive(Debug, Clone, PartialEq)]
pub struct Geo {
    pub triangles: Vec<f64>,
    pub edges: Vec<f64>,
}

fn geo_value(g: Option<Geo>) -> Value {
    match g {
        Some(g) => Obj::new().set("triangles", Value::F64s(g.triangles)).set("edges", Value::F64s(g.edges)).into(),
        None => Value::Null,
    }
}

fn nums_value(v: Option<Vec<f64>>) -> Value {
    match v {
        Some(v) => Value::Nums(v),
        None => Value::Null,
    }
}

/// ovalRing: an oval profile's outline as flat xy, `steps` points round; None when its frame doesn't read.
pub fn oval_ring(s: &SRec, anc: &[&SRec], steps: f64) -> Result<Option<Vec<f64>>, String> {
    let g = geo(s, anc, 0)?;
    let Some(f) = rect_frame_in(&g)? else { return Ok(None) };
    let rx = f.w / 2.0;
    let ry = f.h / 2.0;
    if !(rx > 0.0) || !(ry > 0.0) {
        return Ok(None);
    }
    let v = Pt { x: -f.u.y, y: f.u.x };
    let cx = f.o.x + f.u.x * rx + v.x * ry;
    let cy = f.o.y + f.u.y * rx + v.y * ry;
    let mut xy = Vec::new();
    let mut i = 0.0;
    while i < steps {
        let t = (2.0 * std::f64::consts::PI * i) / steps;
        let a = rx * js::cos(t);
        let b = ry * js::sin(t);
        xy.push(cx + a * f.u.x + b * v.x);
        xy.push(cy + a * f.u.y + b * v.y);
        i += 1.0;
    }
    Ok(if xy.iter().all(|x| x.is_finite()) { Some(xy) } else { None })
}

/// ringTurning: a flat xy ring turning anticlockwise (turn 1) or clockwise (-1) seen from above: as it is, or reversed.
pub fn ring_turning(ring: &[f64], turn: f64) -> Vec<f64> {
    let n = ring.len() / 2;
    let mut area2 = 0.0;
    for i in 0..n {
        let j = (i + 1) % n;
        area2 += ring[2 * i] * ring[2 * j + 1] - ring[2 * j] * ring[2 * i + 1];
    }
    if area2 * turn >= 0.0 {
        return ring.to_vec();
    }
    let mut out = Vec::with_capacity(ring.len());
    for i in (0..n).rev() {
        out.push(ring[2 * i]);
        out.push(ring[2 * i + 1]);
    }
    out
}

/// profileRing: a profile's outline as flat xy, without a repeated closing point; None when it is no profile.
pub fn profile_ring(s: &SRec, anc: &[&SRec], steps: f64) -> Result<Option<Vec<f64>>, String> {
    if s.ty == OVAL {
        return oval_ring(s, anc, steps);
    }
    let g = geo(s, anc, 0)?;
    let Some(sh) = decode_shape(&g)? else { return Ok(None) };
    let mut xy: Vec<f64> = Vec::new();
    if sh.kind == "arc" {
        // Math.abs(sweepAngle ?? 0) < 360 is false for NaN, so a NaN sweep goes on as the TypeScript's does
        let sweep = sh.sweep_angle.unwrap_or(0.0);
        let rx = sh.rx.unwrap_or(0.0);
        let truthy_rx = rx != 0.0 && !rx.is_nan();
        let Some(center) = sh.center.as_ref().filter(|_| truthy_rx && !(sweep.abs() < 360.0)) else { return Ok(None) };
        let ry = sh.ry.unwrap_or(rx);
        let mut i = 0.0;
        while i < steps {
            let t = (2.0 * std::f64::consts::PI * i) / steps;
            xy.push(center.x + rx * js::cos(t));
            xy.push(center.y + ry * js::sin(t));
            i += 1.0;
        }
    } else if sh.kind == "rect" || sh.kind == "polygon" || sh.kind == "polyline" {
        let Some(points) = sh.points.as_ref() else {
            return Err(to_typescript("a profile with no points"));
        };
        for p in points {
            let n = xy.len();
            if n != 0 && (xy[n - 2] - p.x).abs() < 1e-9 && (xy[n - 1] - p.y).abs() < 1e-9 {
                continue;
            }
            xy.push(p.x);
            xy.push(p.y);
        }
        while xy.len() > 2 && (xy[0] - xy[xy.len() - 2]).abs() < 1e-9 && (xy[1] - xy[xy.len() - 1]).abs() < 1e-9 {
            let n = xy.len();
            xy.truncate(n - 2);
        }
    }
    Ok(if xy.len() >= 6 && xy.iter().all(|x| x.is_finite()) { Some(xy) } else { None })
}

/// Each point's key for the Maps and Sets of a ring: its coordinates as String() keys them.
fn point_key(ring: &[f64], i: usize) -> (u64, u64) {
    let n = ring.len() / 2;
    let j = i % n;
    (key_of(ring[2 * j]), key_of(ring[2 * j + 1]))
}

/// bridgesOf: the segments (by start index) of a flat ring that the ring also walks the other way, the bridges joinHoles
/// makes to reach a hole. None for a ring with no point twice, which has none.
pub fn bridges_of(ring: &[f64]) -> Option<Vec<usize>> {
    let n = ring.len() / 2;
    if n == 0 {
        return None;
    }
    let mut seen: HashSet<(u64, u64)> = HashSet::default();
    let mut twice = false;
    for i in 0..n {
        if !seen.insert(point_key(ring, i)) {
            twice = true;
            break;
        }
    }
    if !twice {
        return None;
    }
    let segments: HashSet<((u64, u64), (u64, u64))> = (0..n).map(|i| (point_key(ring, i), point_key(ring, i + 1))).collect();
    let out: Vec<usize> = (0..n).filter(|&i| point_key(ring, i) != point_key(ring, i + 1) && segments.contains(&(point_key(ring, i + 1), point_key(ring, i)))).collect();
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// signedArea: half the shoelace sum of a flat xy ring.
pub fn signed_area(xy: &[f64]) -> f64 {
    let len = xy.len();
    let mut a = 0.0;
    let mut i = 0;
    while i < len {
        let j = (i + 2) % len;
        a += xy[i] * xy[j + 1] - xy[j] * xy[i + 1];
        i += 2;
    }
    a / 2.0
}

/// splitTo: splits a ring's longest edges in half (the first of equal ones) until it has `n` points.
pub fn split_to(xy: &[f64], n: usize) -> Vec<f64> {
    let mut out = xy.to_vec();
    while out.len() / 2 < n {
        if out.is_empty() {
            // out[NaN] is undefined in the TypeScript: the first points made are NaN
            out.push(f64::NAN);
            out.push(f64::NAN);
            continue;
        }
        let m = out.len();
        let mut best = 0;
        let mut len = -1.0;
        let mut i = 0;
        while i < m {
            let j = (i + 2) % m;
            let l = js::hypot(&[out[j] - out[i], out[j + 1] - out[i + 1]]);
            if l > len {
                best = i;
                len = l;
            }
            i += 2;
        }
        let j = (best + 2) % m;
        let mx = (out[best] + out[j]) / 2.0;
        let my = (out[best + 1] + out[j + 1]) / 2.0;
        out.insert(best + 2, mx);
        out.insert(best + 3, my);
    }
    out
}

/// leastTwist: `ring` turned to start at the point that pairs with `base` with the least twist, about their centres.
pub fn least_twist(base: &[f64], ring: &[f64]) -> Vec<f64> {
    let n = ring.len() / 2;
    if n > MAX_TWIST_SEARCH {
        return ring.to_vec();
    }
    let centre = |xy: &[f64]| -> (f64, f64) {
        let mut x = 0.0;
        let mut y = 0.0;
        let mut i = 0;
        while i < xy.len() {
            x = x + xy[i];
            y = y + xy[i + 1];
            i += 2;
        }
        ((2.0 * x) / xy.len() as f64, (2.0 * y) / xy.len() as f64)
    };
    let get = |v: &[f64], k: usize| v.get(k).copied().unwrap_or(f64::NAN);
    let (bx, by) = centre(base);
    let (rx, ry) = centre(ring);
    let mut best = 0;
    let mut cost = f64::INFINITY;
    for s in 0..n {
        let mut c = 0.0;
        let mut i = 0;
        while i < n && c < cost {
            let k = 2 * ((i + s) % n);
            let dx = get(ring, k) - rx - (get(base, 2 * i) - bx);
            let dy = get(ring, k + 1) - ry - (get(base, 2 * i + 1) - by);
            c += js::pow(dx, 2.0) + js::pow(dy, 2.0);
            i += 1;
        }
        if c < cost {
            best = s;
            cost = c;
        }
    }
    let mut out = ring[2 * best..].to_vec();
    out.extend_from_slice(&ring[..2 * best]);
    out
}

// ---- extrudes ------------------------------------------------------------------------------------------------------

/// The point index each hole ring starts at in the flat outline (earcut's holeIndices).
fn hole_starts(rings: &[Vec<f64>]) -> Vec<usize> {
    (1..rings.len()).map(|i| rings[..i].iter().map(|h| h.len() / 2).sum()).collect()
}

/// The side walls and creases of one ring of an extrude (the loop in extrudeGeometry).
fn side_faces(ring: &[f64], z0: f64, z1: f64, tris: &mut Vec<f64>, edges: &mut Vec<f64>) {
    let n = ring.len() / 2;
    let x = |i: usize| ring[2 * ((i + n) % n)];
    let y = |i: usize| ring[2 * ((i + n) % n) + 1];
    // a hole joined into the outline is reached by a bridge the ring walks there and back: it has no width, so no side and
    // no edge, and a corner it passes through turns from the ring's real edge before it to the real edge after it
    let bridges = bridges_of(ring);
    let has_bridges = bridges.is_some();
    let mut is_bridge = vec![false; n];
    for &b in bridges.iter().flatten() {
        is_bridge[b] = true;
    }
    let mut turned: HashSet<(u64, u64)> = HashSet::default();
    for i in 0..n {
        if !is_bridge[i] {
            tris.extend_from_slice(&[x(i), y(i), z0, x(i + 1), y(i + 1), z0, x(i + 1), y(i + 1), z1]);
            tris.extend_from_slice(&[x(i), y(i), z0, x(i + 1), y(i + 1), z1, x(i), y(i), z1]);
            edges.extend_from_slice(&[x(i), y(i), z0, x(i + 1), y(i + 1), z0, x(i), y(i), z1, x(i + 1), y(i + 1), z1]);
        }
        // where the outline turns sharply, an edge runs up the side
        let mut into = (i + n - 1) % n;
        let mut out = i;
        if has_bridges && (is_bridge[into] || is_bridge[out]) {
            let at = (key_of(x(i)), key_of(y(i)));
            if turned.contains(&at) {
                continue;
            }
            turned.insert(at);
            let mut found_in = None;
            let mut found_out = None;
            for k in 0..n {
                if is_bridge[k] {
                    continue;
                }
                if (key_of(x(k + 1)), key_of(y(k + 1))) == at {
                    found_in = Some(k);
                }
                if (key_of(x(k)), key_of(y(k))) == at {
                    found_out = Some(k);
                }
            }
            match (found_in, found_out) {
                (Some(a), Some(b)) => {
                    into = a;
                    out = b;
                }
                _ => continue,
            }
        }
        let (ux, uy) = (x(into + 1) - x(into), y(into + 1) - y(into));
        let (vx, vy) = (x(out + 1) - x(out), y(out + 1) - y(out));
        if js::atan2(ux * vy - uy * vx, ux * vx + uy * vy).abs() > CREASE {
            edges.extend_from_slice(&[x(i), y(i), z0, x(i), y(i), z1]);
        }
    }
}

/// A record's bytes as the TypeScript's WeakMaps key them: where the record sits in the bytes of the drawing held (those
/// bytes do not move while it is held), and how many there are.
pub type Ptr = (usize, usize);

pub fn ptr_of(d: &[u8]) -> Ptr {
    (d.as_ptr() as usize, d.len())
}

/// The caches model3d.ts keeps by record for solids (extrudeCache, sweepCache, loftCache, subtractionCache), each made from
/// the inputs its hit is checked against. They are pure memos: a hit is what the walk would make again. Turn steps change
/// empties them all (setTurnSteps), and so does a new triangle limit for the subtractions.
#[derive(Default)]
pub struct Memo {
    steps: Option<u64>,
    max: Option<u64>,
    /// the bytes the kept hits hold (see room)
    held: usize,
    pub extrudes: HashMap<Ptr, ExtrudeHit>,
    pub sweeps: HashMap<Ptr, SweepHit>,
    pub lofts: HashMap<Ptr, LoftHit>,
    pub subs: HashMap<Ptr, SubHit>,
}

/// Slice 9l5: the most the four caches may hold, in bytes (each hit's Geo lists and its key lists). A result past it is
/// not kept: the walk makes it again when it is next wanted, which gives the same answer (the caches are pure memos), and
/// the held drawing's memory stays under this. 20,000 sweeps hold 244 MB and keep them all; 200,000 would hold 2.4 GB.
pub const CACHE_BYTES: usize = 256 << 20;

/// The bytes a cache hit holds: its Geo's lists (f64) and the list of keys it keeps (`keys` entries of a Ptr).
pub fn hit_bytes(g: &Option<Geo>, keys: usize) -> usize {
    geo_bytes(g) + keys * std::mem::size_of::<Ptr>()
}

/// Slice 9l5's probe: the heap bytes of a map (its allocation, as capacity times the entry, plus what `inner` says each
/// value holds). An estimate: hashbrown's control bytes are left out.
pub fn map_bytes<K, V, S>(m: &std::collections::HashMap<K, V, S>, inner: impl Fn(&V) -> usize) -> usize {
    m.capacity() * (std::mem::size_of::<K>() + std::mem::size_of::<V>()) + m.values().map(inner).sum::<usize>()
}

/// The heap bytes a cached Geo holds: its two f64 lists by length. A hit keeps a clone of the Geo it returns, and a clone
/// has exactly its length as capacity, so this is what the cache holds (the walk's own Geo may have more room).
pub fn geo_bytes(g: &Option<Geo>) -> usize {
    g.as_ref().map_or(0, |g| g.triangles.len() * 8 + g.edges.len() * 8)
}

impl Memo {
    /// Slice 9l5's probe: the bytes the four caches hold now (see map_bytes).
    pub fn live_bytes(&self) -> usize {
        map_bytes(&self.extrudes, |h| h.holes.capacity() * 16 + geo_bytes(&h.g))
            + map_bytes(&self.sweeps, |h| h.holes.capacity() * 16 + geo_bytes(&h.g))
            + map_bytes(&self.lofts, |h| h.profiles.capacity() * 16 + geo_bytes(&h.g))
            + map_bytes(&self.subs, |h| h.parts.capacity() * 16 + geo_bytes(&h.g))
    }
}

pub struct ExtrudeHit {
    z0: f64,
    z1: f64,
    holes: Vec<Ptr>,
    g: Option<Geo>,
}

pub struct SweepHit {
    arc: f64,
    segment: f64,
    axis: f64,
    start: f64,
    pitch: f64,
    holes: Vec<Ptr>,
    g: Option<Geo>,
}

pub struct LoftHit {
    profiles: Vec<Ptr>,
    g: Option<Geo>,
}

pub struct SubHit {
    pub parts: Vec<Ptr>,
    pub g: Option<Geo>,
}

impl Memo {
    /// Empties the caches made at other turn steps (and the subtractions made with another triangle limit).
    pub fn for_settings(&mut self, steps: f64, max: f64) {
        if self.steps != Some(steps.to_bits()) {
            self.extrudes.clear();
            self.sweeps.clear();
            self.lofts.clear();
            self.subs.clear();
            self.held = 0;
            self.steps = Some(steps.to_bits());
        }
        if self.max != Some(max.to_bits()) {
            self.clear_subs();
            self.max = Some(max.to_bits());
        }
    }

    /// Slice 9l5's probe: the bytes the kept hits count (room's total, see CACHE_BYTES).
    pub fn held_bytes(&self) -> usize {
        self.held
    }

    /// A kept hit replaced by another under its key gives its bytes back.
    pub fn unhold(&mut self, n: usize) {
        self.held = self.held.saturating_sub(n);
    }

    /// Whether a hit of `n` bytes may be kept (and counts it kept if so): see CACHE_BYTES.
    pub fn room(&mut self, n: usize) -> bool {
        if self.held.saturating_add(n) > CACHE_BYTES {
            return false;
        }
        self.held += n;
        true
    }

    /// Empties the subtractions' cache (the walk does so when a body's faces arrive), counting its bytes back out.
    pub fn clear_subs(&mut self) {
        let mut n = 0;
        for h in self.subs.values() {
            n += hit_bytes(&h.g, h.parts.len());
        }
        self.subs.clear();
        self.held = self.held.saturating_sub(n);
    }
}

/// extrudeGeometry: an extrude saved without its body, its profile swept from the low to the high z of its own box.
/// Cached by the profile's bytes, with the z range and the holes it was made from (extrudeCache).
pub fn extrude_geometry(r: &SRec, anc: &[&SRec], steps: f64, memo: &mut Memo) -> Result<Option<Geo>, String> {
    let profile = match r.children.iter().find(|c| !NOT_GEOMETRY.contains(&c.ty)) {
        Some(p) if r.data.len() >= OWN_BOX + 48 => p,
        _ => return Ok(None),
    };
    let z1 = f64_at(r.data, OWN_BOX + 16);
    let z0 = f64_at(r.data, OWN_BOX + 40);
    let key = ptr_of(profile.data);
    let holes: Vec<Ptr> = profile.children.iter().filter(|c| c.ty == POLYLINE || c.ty == POLYGON).map(|c| ptr_of(c.data)).collect();
    if let Some(h) = memo.extrudes.get(&key) {
        if h.z0 == z0 && h.z1 == z1 && h.holes == holes {
            return Ok(h.g.clone());
        }
    }
    let g = extrude_mesh(r, anc, profile, steps, z0, z1)?;
    if memo.room(hit_bytes(&g, holes.len())) {
        if let Some(old) = memo.extrudes.insert(key, ExtrudeHit { z0, z1, holes, g: g.clone() }) {
            memo.unhold(hit_bytes(&old.g, old.holes.len()));
        }
    }
    Ok(g)
}

/// An extrude's mesh, from its profile and the z range of its box (extrudeGeometry after its cache).
fn extrude_mesh(r: &SRec, anc: &[&SRec], profile: &SRec, steps: f64, z0: f64, z1: f64) -> Result<Option<Geo>, String> {
    let up = above(r, anc);
    let outer = profile_ring(profile, &up, steps)?;
    let inner: Vec<&SRec> = profile.children.iter().filter(|c| c.ty == POLYLINE || c.ty == POLYGON).collect();
    let Some(outer) = outer.filter(|_| z0.is_finite() && z1.is_finite() && z1 > z0) else { return Ok(None) };
    // wound to face outward: the outline anticlockwise and the holes clockwise seen from above
    let mut rings: Vec<Vec<f64>> = vec![ring_turning(&outer, 1.0)];
    let pa = above(profile, &up);
    for c in &inner {
        if let Some(hole) = profile_ring(c, &pa, steps)? {
            rings.push(ring_turning(&hole, -1.0));
        }
    }
    let xy: Vec<f64> = rings.concat();
    let starts = hole_starts(&rings);
    let mut tris: Vec<f64> = Vec::new();
    let mut edges: Vec<f64> = Vec::new();
    let cap = earcut(&xy, &starts, 2);
    for (z, up_face) in [(z0, false), (z1, true)] {
        let mut t = 0;
        while t + 2 < cap.len() {
            let (a, b, c) = (cap[t], cap[t + 1], cap[t + 2]);
            let ccw = (xy[2 * b] - xy[2 * a]) * (xy[2 * c + 1] - xy[2 * a + 1]) - (xy[2 * b + 1] - xy[2 * a + 1]) * (xy[2 * c] - xy[2 * a]) > 0.0;
            let order = if ccw == up_face { [a, b, c] } else { [a, c, b] };
            for k in order {
                tris.extend_from_slice(&[xy[2 * k], xy[2 * k + 1], z]);
            }
            t += 3;
        }
    }
    for ring in &rings {
        side_faces(ring, z0, z1, &mut tris, &mut edges);
    }
    Ok(Some(Geo { triangles: tris, edges }))
}

// ---- sweeps --------------------------------------------------------------------------------------------------------

/// sweepGeometry: a sweep from its profile, turned about the line parallel to its y axis through the 2D locus it holds
/// (or without one, through the profile's left edge); a pitch makes it a helix that may run past one turn.
pub fn sweep_geometry(r: &SRec, anc: &[&SRec], steps: f64, memo: &mut Memo) -> Result<Option<Geo>, String> {
    let parts = object_children(r);
    let locus = parts.iter().copied().find(|c| c.ty == LOCUS && c.data.len() >= LOCUS_X + 8);
    let profile = match parts.iter().copied().find(|c| !NOT_GEOMETRY.contains(&c.ty) && c.ty != LOCUS) {
        Some(p) if r.data.len() >= SWEEP_ARC + 8 => p,
        _ => return Ok(None),
    };
    let up = above(r, anc);
    let raw_arc = f64_at(r.data, SWEEP_ARC);
    let raw_segment = f64_at(r.data, SWEEP_SEGMENT);
    let raw_pitch = f64_at(r.data, SWEEP_PITCH);
    let raw_start = f64_at(r.data, SWEEP_START);
    let pitch = if raw_pitch.is_finite() { raw_pitch } else { 0.0 };
    let start = if raw_start.is_finite() { raw_start } else { 0.0 };
    // a helix may turn more than once; a plain sweep stops at one whole turn
    let arc = if pitch != 0.0 {
        if raw_arc > 0.0 {
            js::min(raw_arc, 360.0 * MAX_SWEEP_TURNS)
        } else {
            360.0
        }
    } else if raw_arc > 0.0 && raw_arc < 360.0 {
        raw_arc
    } else {
        360.0
    };
    let segment = if raw_segment > 0.0 && raw_segment <= 90.0 { raw_segment } else { DEFAULT_SEGMENT };
    // undefined in the TypeScript when the profile has no bounds: the same as not finite, which gives no sweep
    let x0 = match locus {
        Some(l) => f64_at(l.data, LOCUS_X),
        None => {
            let g = geo(profile, &up, 0)?;
            decode_shape(&g)?.and_then(|s| s.bbox).map(|b| b.x0).unwrap_or(f64::NAN)
        }
    };
    if !x0.is_finite() {
        return Ok(None);
    }
    let key = ptr_of(profile.data);
    let holes: Vec<Ptr> = profile.children.iter().filter(|c| c.ty == POLYLINE || c.ty == POLYGON).map(|c| ptr_of(c.data)).collect();
    if let Some(h) = memo.sweeps.get(&key) {
        if h.arc == arc && h.segment == segment && h.axis == x0 && h.start == start && h.pitch == pitch && h.holes == holes {
            return Ok(h.g.clone());
        }
    }
    let g = sweep_mesh(profile, &up, steps, arc, segment, start, pitch, x0)?;
    if memo.room(hit_bytes(&g, holes.len())) {
        if let Some(old) = memo.sweeps.insert(key, SweepHit { arc, segment, axis: x0, start, pitch, holes, g: g.clone() }) {
            memo.unhold(hit_bytes(&old.g, old.holes.len()));
        }
    }
    Ok(g)
}

/// A sweep's mesh, its turn and axis known (sweepGeometry after its cache).
#[allow(clippy::too_many_arguments)]
fn sweep_mesh(profile: &SRec, up: &[&SRec], steps: f64, arc: f64, segment: f64, start: f64, pitch: f64, x0: f64) -> Result<Option<Geo>, String> {
    let full = arc >= 360.0 && pitch == 0.0;
    let turns = js::max(1.0, (arc / 360.0).ceil());
    let nsteps = js::min(MAX_SWEEP_STEPS * turns, js::max(1.0, (arc / segment - 1e-9).ceil()));
    let turn = (arc * std::f64::consts::PI) / 180.0;
    let first = (start * std::f64::consts::PI) / 180.0;
    let kmax = nsteps as usize;
    let sin: Vec<f64> = (0..=kmax).map(|k| js::sin(first + (turn * k as f64) / nsteps)).collect();
    let cos: Vec<f64> = (0..=kmax).map(|k| js::cos(first + (turn * k as f64) / nsteps)).collect();
    let rise: Vec<f64> = (0..=kmax).map(|k| (pitch * (arc * k as f64)) / nsteps / 360.0).collect();
    let at = |x: f64, y: f64, k: usize| -> [f64; 3] { [x0 + (x - x0) * sin[k], y + rise[k], (x - x0) * cos[k]] };

    let Some(outer) = profile_ring(profile, &up, steps)? else { return Ok(None) };
    let pa = above(profile, &up);
    let mut rings = vec![outer];
    for c in profile.children.iter().filter(|c| c.ty == POLYLINE || c.ty == POLYGON) {
        if let Some(hole) = profile_ring(c, &pa, steps)? {
            rings.push(hole);
        }
    }
    let mut tris: Vec<f64> = Vec::new();
    let mut edges: Vec<f64> = Vec::new();
    if !full {
        let xy: Vec<f64> = rings.concat();
        let starts = hole_starts(&rings);
        let cap = earcut(&xy, &starts, 2);
        for k in [0, kmax] {
            for &i in &cap {
                tris.extend_from_slice(&at(xy[2 * i], xy[2 * i + 1], k));
            }
        }
    }
    for ring in &rings {
        let n = (ring.len() / 2) as isize;
        let x = |i: isize| ring[2 * (i.rem_euclid(n) as usize)];
        let y = |i: isize| ring[2 * (i.rem_euclid(n) as usize) + 1];
        for i in 0..n {
            let on_axis = (x(i) - x0).abs() < 1e-9 && (x(i + 1) - x0).abs() < 1e-9;
            let mut k = 0;
            while k < kmax && !on_axis {
                let a = at(x(i), y(i), k);
                let b = at(x(i + 1), y(i + 1), k);
                let c = at(x(i + 1), y(i + 1), k + 1);
                let d = at(x(i), y(i), k + 1);
                tris.extend_from_slice(&a);
                tris.extend_from_slice(&b);
                tris.extend_from_slice(&c);
                tris.extend_from_slice(&a);
                tris.extend_from_slice(&c);
                tris.extend_from_slice(&d);
                k += 1;
            }
            if !full {
                edges.extend_from_slice(&at(x(i), y(i), 0));
                edges.extend_from_slice(&at(x(i + 1), y(i + 1), 0));
                edges.extend_from_slice(&at(x(i), y(i), kmax));
                edges.extend_from_slice(&at(x(i + 1), y(i + 1), kmax));
            }
            // where the outline turns sharply, an edge runs round the sweep
            let (ux, uy) = (x(i) - x(i - 1), y(i) - y(i - 1));
            let (vx, vy) = (x(i + 1) - x(i), y(i + 1) - y(i));
            if (x(i) - x0).abs() > 1e-9 && js::atan2(ux * vy - uy * vx, ux * vx + uy * vy).abs() > CREASE {
                for k in 0..kmax {
                    edges.extend_from_slice(&at(x(i), y(i), k));
                    edges.extend_from_slice(&at(x(i), y(i), k + 1));
                }
            }
        }
    }
    Ok(if tris.is_empty() { None } else { Some(Geo { triangles: tris, edges }) })
}

// ---- multiple extrudes ---------------------------------------------------------------------------------------------

/// multiExtrudeGeometry: a loft through its profiles, the first at the low z of its own box and the last at the high z,
/// each profile's points paired with the next one's, turned to the same winding and the least twist.
pub fn multi_extrude_geometry(r: &SRec, anc: &[&SRec], steps: f64, memo: &mut Memo) -> Result<Option<Geo>, String> {
    if r.data.len() < OWN_BOX + 48 {
        return Ok(None);
    }
    let kids: Vec<&SRec> = r.children.iter().filter(|c| !NOT_GEOMETRY.contains(&c.ty) && c.ty != MULTI_PLACEHOLDER).collect();
    // loftCache: by the record's bytes, with the profiles it was made from
    let key = ptr_of(r.data);
    let profiles: Vec<Ptr> = kids.iter().map(|c| ptr_of(c.data)).collect();
    if let Some(h) = memo.lofts.get(&key) {
        if h.profiles == profiles {
            return Ok(h.g.clone());
        }
    }
    let g = multi_mesh(r, anc, &kids, steps)?;
    if memo.room(hit_bytes(&g, profiles.len())) {
        if let Some(old) = memo.lofts.insert(key, LoftHit { profiles, g: g.clone() }) {
            memo.unhold(hit_bytes(&old.g, old.profiles.len()));
        }
    }
    Ok(g)
}

/// A loft's mesh through its profiles (multiExtrudeGeometry after its cache).
fn multi_mesh(r: &SRec, anc: &[&SRec], kids: &[&SRec], steps: f64) -> Result<Option<Geo>, String> {
    let up = above(r, anc);
    let z1 = f64_at(r.data, OWN_BOX + 16);
    let z0 = f64_at(r.data, OWN_BOX + 40);
    let mut found: Vec<Option<Vec<f64>>> = Vec::with_capacity(kids.len());
    for c in kids {
        found.push(profile_ring(c, &up, steps)?);
    }
    if !(found.len() >= 2 && found.iter().all(|x| x.is_some()) && z0.is_finite() && z1.is_finite() && z1 > z0) {
        return Ok(None);
    }
    let mut rings: Vec<Vec<f64>> = found.into_iter().map(|x| x.unwrap_or_default()).collect();
    let n = rings.iter().map(|x| x.len() / 2).max().unwrap_or(0);
    rings = rings.iter().map(|x| split_to(x, n)).collect();
    for k in 1..rings.len() {
        let mut x = rings[k].clone();
        if js::sign(signed_area(&x)) != js::sign(signed_area(&rings[k - 1])) {
            let mut back = Vec::with_capacity(x.len());
            let mut i = x.len() as isize - 2;
            while i >= 0 {
                back.push(x[i as usize]);
                back.push(x[i as usize + 1]);
                i -= 2;
            }
            x = back;
        }
        rings[k] = least_twist(&rings[k - 1], &x);
    }
    let last = rings.len() - 1;
    let zs: Vec<f64> = (0..rings.len()).map(|k| z0 + ((z1 - z0) * k as f64) / last as f64).collect();
    let mut tris: Vec<f64> = Vec::new();
    let mut edges: Vec<f64> = Vec::new();
    let no_holes: [usize; 0] = [];
    for k in [0, last] {
        for i in earcut(&rings[k], &no_holes, 2) {
            tris.extend_from_slice(&[rings[k][2 * i], rings[k][2 * i + 1], zs[k]]);
        }
    }
    let ni = n as isize;
    // where either outline turns sharply, an edge runs between them
    let sharp = |ring: &[f64], i: isize| -> bool {
        let p = |j: isize| (ring[2 * (j.rem_euclid(ni) as usize)], ring[2 * (j.rem_euclid(ni) as usize) + 1]);
        let (ax, ay) = p(i - 1);
        let (bx, by) = p(i);
        let (cx, cy) = p(i + 1);
        let (ux, uy) = (bx - ax, by - ay);
        let (vx, vy) = (cx - bx, cy - by);
        js::atan2(ux * vy - uy * vx, ux * vx + uy * vy).abs() > CREASE
    };
    for k in 0..rings.len() {
        let a = &rings[k];
        let za = zs[k];
        for i in 0..n {
            let j = (i + 1) % n;
            edges.extend_from_slice(&[a[2 * i], a[2 * i + 1], za, a[2 * j], a[2 * j + 1], za]);
        }
        if k == last {
            break;
        }
        let b = &rings[k + 1];
        let zb = zs[k + 1];
        for i in 0..n {
            let j = (i + 1) % n;
            tris.extend_from_slice(&[a[2 * i], a[2 * i + 1], za, a[2 * j], a[2 * j + 1], za, b[2 * j], b[2 * j + 1], zb]);
            tris.extend_from_slice(&[a[2 * i], a[2 * i + 1], za, b[2 * j], b[2 * j + 1], zb, b[2 * i], b[2 * i + 1], zb]);
            if sharp(a, i as isize) || sharp(b, i as isize) {
                edges.extend_from_slice(&[a[2 * i], a[2 * i + 1], za, b[2 * i], b[2 * i + 1], zb]);
            }
        }
    }
    Ok(Some(Geo { triangles: tris, edges }))
}

// ---- solids --------------------------------------------------------------------------------------------------------

/// heldData: every record's data below `r`, in the order the TypeScript's stack gives.
pub fn held_data<'a>(r: &SRec<'a>) -> Vec<&'a [u8]> {
    let mut out = Vec::new();
    let mut stack: Vec<&SRec<'a>> = r.children.iter().collect();
    while let Some(c) = stack.pop() {
        out.push(c.data);
        stack.extend(c.children.iter());
    }
    out
}

/// joined: the runs' triangles in one array, one after another.
pub fn joined(runs: &[Vec<f64>]) -> Vec<f64> {
    let mut out = Vec::with_capacity(runs.iter().map(|r| r.len()).sum());
    for r in runs {
        out.extend_from_slice(r);
    }
    out
}

/// operandTriangles, from the operand's runs: an addition saved without its body is its operands overlapping, so they
/// are joined into the volume they make first (overlapping, when that is too detailed).
pub fn operand_of(op: &SRec, runs: &[Vec<f64>], cos: f64, max: f64) -> Vec<f64> {
    if runs.len() < 2 || op.ty != SOLID_ADDITION || op.data.get(SOLID_KIND) == Some(&SOLID_SUBTRACT) {
        return joined(runs);
    }
    let refs: Vec<&[f64]> = runs.iter().map(|r| r.as_slice()).collect();
    match union(&refs, max, cos) {
        Some(m) => m.triangles,
        None => joined(runs),
    }
}

/// subtractionGeometry, from the operands' triangles: the first operand with the others taken away; None when there are
/// none, or when the operands are too detailed to cut.
pub fn subtraction_of(operands: &[Vec<f64>], cos: f64, max: f64) -> Option<Geo> {
    let (first, rest) = operands.split_first()?;
    let cuts: Vec<&[f64]> = rest.iter().map(|x| x.as_slice()).collect();
    subtract(first, &cuts, max, cos).map(|m| Geo { triangles: m.triangles, edges: m.edges })
}

// ---- site model terrain --------------------------------------------------------------------------------------------

/// tinGeometry: the TIN terrain a site model holds (its points and triangles' aux records), or None.
pub fn tin_geometry(owner: &SRec) -> Option<Geo> {
    let mut pts: Option<&[u8]> = None;
    let mut tris: Option<&[u8]> = None;
    let mut heights: Option<&[u8]> = None;
    for c in &owner.children {
        if c.ty != AUX {
            continue;
        }
        match c.data.get(AUX_TAG..AUX_TAG + 4) {
            Some(b"pNIT") => pts = Some(c.data),
            Some(b"tNIT") => tris = Some(c.data),
            Some(b"eNIT") => heights = Some(c.data),
            _ => {}
        }
    }
    let (pts, tris) = (pts?, tris?);
    let bytes = pts.len() as f64 - TIN_DATA as f64;
    let counted = match heights {
        Some(h) => (h.len() as f64 - TIN_DATA as f64) / 8.0,
        None => 0.0,
    };
    let stride = if counted > 0.0 && (bytes / counted).fract() == 0.0 {
        Some(bytes / counted)
    } else {
        TIN_POINT_SIZES.iter().find(|&&s| bytes % (s as f64) == 0.0).map(|&s| s as f64)
    };
    let stride = stride?;
    if !(stride >= 24.0) {
        return None;
    }
    let np = bytes / stride;
    let nt = ((tris.len() as f64 - TIN_DATA as f64) / TIN_TRIANGLE as f64).floor();
    if np < 3.0 || nt < 1.0 {
        return None;
    }
    let nt = nt as usize;
    let mut out: Vec<f64> = Vec::with_capacity(nt * 9);
    for t in 0..nt {
        let at = TIN_DATA + TIN_TRIANGLE * t;
        for i in 0..3 {
            let v = u32_at(tris, at + 8 * i) as f64;
            if v >= np || u32_at(tris, at + 8 * i + 4) != 0 {
                return None;
            }
            let p = (TIN_DATA as f64 + stride * v) as usize;
            out.push(f64_at(pts, p));
            out.push(f64_at(pts, p + 8));
            out.push(f64_at(pts, p + 16));
        }
    }
    Some(Geo { triangles: out, edges: Vec::new() })
}

/// setTurnSteps' normalised resolution: points per full turn, at least 8, rounded; the default when it is not finite.
pub fn turn_steps(steps: f64) -> f64 {
    if steps.is_finite() {
        js::max(MIN_TURN_STEPS, js::round(steps))
    } else {
        DEFAULT_TURN_STEPS
    }
}

// ---- probe ---------------------------------------------------------------------------------------------------------

fn rec_arg<'a>(input: &'a Value, i: usize) -> Result<SRec<'a>, String> {
    SRec::from_value(input.at(i))
}

fn nums_arg(input: &Value, i: usize, what: &str) -> Result<Vec<f64>, String> {
    input.at(i).nums().ok_or_else(|| format!("{what} is not a list of numbers"))
}

fn runs_arg(input: &Value, i: usize) -> Result<Vec<Vec<f64>>, String> {
    items(input.at(i)).iter().map(|v| v.nums().ok_or_else(|| "a run is not a list of numbers".to_string())).collect()
}

fn bool_value(b: bool) -> Value {
    Value::Bool(b)
}

/// The module's operations 650 to 675 (see the list above).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let out = match op {
        650 => {
            let rec = rec_arg(input, 0)?;
            let anc = ancestors_of(&rec);
            nums_value(oval_ring(&rec, &anc, num(input.at(1)))?)
        }
        651 => Value::Nums(ring_turning(&nums_arg(input, 0, "the ring")?, num(input.at(1)))),
        652 => {
            let rec = rec_arg(input, 0)?;
            let anc = ancestors_of(&rec);
            nums_value(profile_ring(&rec, &anc, num(input.at(1)))?)
        }
        653 => match bridges_of(&nums_arg(input, 0, "the ring")?) {
            Some(b) => Value::Nums(b.into_iter().map(|i| i as f64).collect()),
            None => Value::Null,
        },
        654 => {
            let rec = rec_arg(input, 0)?;
            let anc = ancestors_of(&rec);
            geo_value(extrude_geometry(&rec, &anc, num(input.at(1)), &mut Memo::default())?)
        }
        655 => {
            let rec = rec_arg(input, 0)?;
            let anc = ancestors_of(&rec);
            geo_value(sweep_geometry(&rec, &anc, num(input.at(1)), &mut Memo::default())?)
        }
        656 => {
            let rec = rec_arg(input, 0)?;
            let anc = ancestors_of(&rec);
            geo_value(multi_extrude_geometry(&rec, &anc, num(input.at(1)), &mut Memo::default())?)
        }
        657 => Value::Num(signed_area(&nums_arg(input, 0, "the ring")?)),
        658 => Value::Nums(split_to(&nums_arg(input, 0, "the ring")?, num(input.at(1)).max(0.0) as usize)),
        659 => Value::Nums(least_twist(&nums_arg(input, 0, "the base")?, &nums_arg(input, 1, "the ring")?)),
        660 => {
            let rec = rec_arg(input, 0)?;
            Value::Arr(held_data(&rec).into_iter().map(|d| Value::Bytes(d.to_vec())).collect())
        }
        661 => Value::F64s(joined(&runs_arg(input, 0)?)),
        662 => {
            let rec = rec_arg(input, 0)?;
            Value::F64s(operand_of(&rec, &runs_arg(input, 1)?, num(input.at(2)), num(input.at(3))))
        }
        663 => geo_value(subtraction_of(&runs_arg(input, 0)?, num(input.at(1)), num(input.at(2)))),
        664 => Value::Str(aux_tag(input.at(0).as_bytes().unwrap_or(&[]))),
        665 => bool_value(is_profile_group(&rec_arg(input, 0)?)),
        666 => bool_value(is_selection_group(&rec_arg(input, 0)?)),
        667 => {
            let rec = rec_arg(input, 0)?;
            bool_value(has_aux_tag(&rec, input.at(1).as_str().unwrap_or("")))
        }
        668 => bool_value(is_path_group(&rec_arg(input, 0)?)),
        669 => bool_value(is_wall_hole_group(&rec_arg(input, 0)?)),
        670 => bool_value(is_source_group(&rec_arg(input, 0)?)),
        671 => bool_value(any_shows_3d(&rec_arg(input, 0)?, 0)?),
        672 => geo_value(tin_geometry(&rec_arg(input, 0)?)),
        673 => {
            let rec = rec_arg(input, 0)?;
            match tdmd_rec(&rec, input.at(1).as_str().unwrap_or("")) {
                Some(d) => Value::Bytes(d.to_vec()),
                None => Value::Null,
            }
        }
        674 => Value::Nums(object_child_indices(&rec_arg(input, 0)?).into_iter().map(|i| i as f64).collect()),
        675 => Value::Num(turn_steps(num(input.at(0)))),
        676 => {
            // a batch for the timing: each record of the list makes its solid by its own type (24 extrude, 34 sweep,
            // 38 multiple extrude), and any other type gives null
            let steps = num(input.at(1));
            let mut out = Vec::new();
            for v in items(input.at(0)) {
                let rec = SRec::from_value(v)?;
                let anc = ancestors_of(&rec);
                out.push(match rec.ty {
                    t if t == EXTRUDE => geo_value(extrude_geometry(&rec, &anc, steps, &mut Memo::default())?),
                    t if t == SWEEP => geo_value(sweep_geometry(&rec, &anc, steps, &mut Memo::default())?),
                    t if t == MULTI_EXTRUDE => geo_value(multi_extrude_geometry(&rec, &anc, steps, &mut Memo::default())?),
                    _ => Value::Null,
                });
            }
            Value::Arr(out)
        }
        _ => return Err(format!("no model3d_solids operation {op}")),
    };
    Ok(out)
}
