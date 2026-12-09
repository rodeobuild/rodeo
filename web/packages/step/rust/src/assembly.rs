//! stepAssembly.ts in Rust: where each solid of an assembly sits in the top frame (placedSolidsOf and its walk), the
//! placements that carry them (compose, frame_of), and the picks by box or by points (layerOfPlacedBox, placedOnOf,
//! placedHitOf). Each arithmetic step is the TypeScript's, in its order: every `reduce` there starts from 0, so the sums
//! here start from 0 too (-0 becomes 0), and the sums of three products are added left to right.

use std::collections::{HashMap, HashSet};

use crate::layers::{box_of_positions, box_of_shape_in, extremes_of_shape_in, is, refs_of, strings_of, Bounds, Ents, Layers};
use crate::tess::{body_faces, placed_triangles, tess_context, TessCtx, TessFace};
use rodeo_format::js;

/// A rigid placement: a rotation (nine numbers, row by row) and a translation in millimetres.
#[derive(Clone, Copy, Debug)]
pub struct Placement {
    pub r: [f64; 9],
    pub t: [f64; 3],
}

pub const IDENTITY: Placement = Placement { r: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], t: [0.0, 0.0, 0.0] };

/// `a` after `b`: a point p goes to a(b(p)).
pub fn compose(a: &Placement, b: &Placement) -> Placement {
    let mut r = [0.0f64; 9];
    for i in 0..3 {
        for j in 0..3 {
            // mat: a `reduce` from 0, so the first product is added to 0 (-0 becomes 0)
            let s = 0.0 + a.r[3 * i] * b.r[j];
            let s = s + a.r[3 * i + 1] * b.r[3 + j];
            let s = s + a.r[3 * i + 2] * b.r[6 + j];
            r[3 * i + j] = s;
        }
    }
    let mut t = [0.0f64; 3];
    for (i, out) in t.iter_mut().enumerate() {
        let s = a.r[3 * i] * b.t[0] + a.r[3 * i + 1] * b.t[1] + a.r[3 * i + 2] * b.t[2];
        *out = s + a.t[i];
    }
    Placement { r, t }
}

/// A placement's inverse.
fn inverse(p: &Placement) -> Placement {
    let mut r = [0.0f64; 9];
    for i in 0..3 {
        for j in 0..3 {
            r[3 * i + j] = p.r[3 * j + i];
        }
    }
    let mut t = [0.0f64; 3];
    for (i, out) in t.iter_mut().enumerate() {
        let mut s = 0.0;
        for j in 0..3 {
            s += r[3 * i + j] * p.t[j];
        }
        *out = -s;
    }
    Placement { r, t }
}

/// A point through a placement's rotation and translation (the reduce from 0 the TypeScript uses for each coordinate).
fn apply(p: &Placement, q: [f64; 3]) -> [f64; 3] {
    let mut out = [0.0f64; 3];
    for (i, o) in out.iter_mut().enumerate() {
        let mut s = 0.0;
        for k in 0..3 {
            s += p.r[3 * i + k] * q[k];
        }
        *o = s + p.t[i];
    }
    out
}

/// The three numbers of an entity's last parenthesised tuple (`/\(([^()]*)\)\s*$/`, split on commas and Number()ed), or
/// None when there are not three finite ones.
fn tuple_of(args: Option<&[u8]>) -> Option<[f64; 3]> {
    let s = args?;
    let mut k = s.len();
    while k > 0 && js::is_space(s[k - 1] as char) {
        k -= 1;
    }
    if k == 0 || s[k - 1] != b')' {
        return None;
    }
    let close = k - 1;
    let mut open = close;
    while open > 0 && s[open - 1] != b'(' && s[open - 1] != b')' {
        open -= 1;
    }
    if open == 0 || s[open - 1] != b'(' {
        return None;
    }
    let body = &s[open..close];
    let mut nums = Vec::with_capacity(3);
    for piece in body.split(|&b| b == b',') {
        nums.push(js::to_number(&js::latin1(piece)));
    }
    if nums.len() != 3 || !nums.iter().all(|x| x.is_finite()) {
        return None;
    }
    Some([nums[0], nums[1], nums[2]])
}

/// A unit vector, or zero for a zero one.
fn unit(v: [f64; 3]) -> [f64; 3] {
    let n = js::hypot3(v[0], v[1], v[2]);
    if n == 0.0 {
        [0.0, 0.0, 0.0]
    } else {
        [v[0] / n, v[1] / n, v[2] / n]
    }
}

/// The frame of an AXIS2_PLACEMENT_3D as a placement (origin in millimetres), or None when a part of it is missing.
fn frame_of(ents: &Ents, id: f64, mm: f64) -> Option<Placement> {
    let e = ents.get(id)?;
    if !is(e.ty, "AXIS2_PLACEMENT_3D") {
        return None;
    }
    let refs = refs_of(e.args);
    let (o, z, x) = (*refs.first()?, *refs.get(1)?, *refs.get(2)?);
    let origin = tuple_of(ents.get(o).map(|s| s.args))?;
    let zv = tuple_of(ents.get(z).map(|s| s.args))?;
    let xv = tuple_of(ents.get(x).map(|s| s.args))?;
    let zu = unit(zv);
    // the reference direction made square to the axis, then y is z crossed with x
    let mut dot = 0.0;
    for i in 0..3 {
        dot += xv[i] * zu[i];
    }
    let xu = unit([xv[0] - dot * zu[0], xv[1] - dot * zu[1], xv[2] - dot * zu[2]]);
    let yu = [zu[1] * xu[2] - zu[2] * xu[1], zu[2] * xu[0] - zu[0] * xu[2], zu[0] * xu[1] - zu[1] * xu[0]];
    // columns are x, y, z: the rotation takes the frame's axes to the world's
    let mut r = [0.0f64; 9];
    for i in 0..3 {
        r[3 * i] = xu[i];
        r[3 * i + 1] = yu[i];
        r[3 * i + 2] = zu[i];
    }
    Some(Placement { r, t: [origin[0] * mm, origin[1] * mm, origin[2] * mm] })
}

/// A box's eight corners put through a placement, as the box of those.
fn placed_box(b: &Bounds, p: &Placement) -> Bounds {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for c in 0..8usize {
        let corner = [if c & 1 != 0 { b.hi[0] } else { b.lo[0] }, if c & 2 != 0 { b.hi[1] } else { b.lo[1] }, if c & 4 != 0 { b.hi[2] } else { b.lo[2] }];
        let v = apply(p, corner);
        for i in 0..3 {
            lo[i] = js::min(lo[i], v[i]);
            hi[i] = js::max(hi[i], v[i]);
        }
    }
    Bounds { lo, hi }
}

/// A box round the corners of a set of faces' triangles (nine numbers each), in millimetres.
fn box_of_triangles(faces: &[TessFace]) -> Bounds {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for f in faces {
        for t in &f.triangles {
            for (k, &x) in t.iter().enumerate() {
                let a = k % 3;
                lo[a] = js::min(lo[a], x);
                hi[a] = js::max(hi[a], x);
            }
        }
    }
    Bounds { lo, hi }
}

/// A solid's kind: a B-rep solid with its extreme vertices and STEP type, or a tessellated body with its placed faces.
#[derive(Clone, Debug)]
pub enum Kind {
    Brep { extremes: Vec<[f64; 3]>, typ: String },
    Tessellated { faces: Vec<TessFace> },
}

/// A solid of the assembly as it sits in the top frame.
#[derive(Clone, Debug)]
pub struct PlacedSolid {
    pub bounds: Bounds,
    pub shape: f64,
    pub layer: Option<String>,
    pub definition: f64,
    pub product: String,
    pub path: Vec<String>,
    pub kind: Kind,
}

/// An assembly's solids as they sit in the top frame, the tessellated bodies left out as copies, and what was skipped.
pub struct PlacedFile {
    pub solids: Vec<PlacedSolid>,
    pub copies: usize,
    pub skipped: Vec<(&'static str, u64)>,
}

/// The name of a product definition's product (productNameOfDefinition), or None when it has none.
pub fn product_name_of_definition(ents: &Ents, definition: f64) -> Option<String> {
    let pd = ents.get(definition)?;
    if !is(pd.ty, "PRODUCT_DEFINITION") {
        return None;
    }
    let formation = ents.get(refs_of(pd.args).first().copied().unwrap_or(-1.0))?;
    if !formation.ty.starts_with(b"PRODUCT_DEFINITION_FORMATION") {
        return None;
    }
    let product = ents.get(refs_of(formation.args).first().copied().unwrap_or(-1.0))?;
    if !is(product.ty, "PRODUCT") {
        return None;
    }
    strings_of(product.args).get(1).map(|s| js::latin1(s))
}

#[derive(Clone)]
struct Child {
    child: f64,
    placement: Placement,
}

#[derive(Clone, Default)]
struct Here {
    definition: f64,
    product: String,
    path: Vec<String>,
}

/// The walk's state: the file's caches and maps, the solids found so far, and the placements it may still take.
struct Walk<'a, 't> {
    ents: &'a Ents<'t>,
    mm: f64,
    tctx: TessCtx<'a, 't>,
    boxes: HashMap<u64, Option<Bounds>>,
    extremes: HashMap<u64, Vec<[f64; 3]>>,
    layer_of_shape: HashMap<u64, Option<String>>,
    layer_of_item: HashMap<u64, String>,
    rep_of_definition: HashMap<u64, f64>,
    rep_keys: Vec<f64>,
    linked: HashMap<u64, Vec<f64>>,
    children: HashMap<u64, Vec<Child>>,
    children_keys: Vec<f64>,
    on_path: HashSet<u64>,
    work: i64,
    here: Here,
    out: Vec<PlacedSolid>,
}

fn key(x: f64) -> u64 {
    js::map_key(x)
}

fn is_tessellated(ty: &[u8]) -> bool {
    is(ty, "TESSELLATED_SOLID") || is(ty, "TESSELLATED_SHELL")
}

impl<'a, 't> Walk<'a, 't> {
    /// Takes one of the placements a file may walk (takeWork): past the million, the rest is left out, counted as a skip once.
    fn take_work(&mut self) -> bool {
        if self.work > 0 {
            self.work -= 1;
            return true;
        }
        if self.work == 0 {
            self.work = -1;
            let reason = "assembly placements past the cap";
            match self.tctx.skipped.iter_mut().find(|(r, _)| *r == reason) {
                Some(entry) => entry.1 += 1,
                None => self.tctx.skipped.push((reason, 1)),
            }
        }
        false
    }

    /// A representation's solids, placed by `acc` (its own axis placement applies first) (solidsIn).
    fn solids_in(&mut self, rep: f64, acc: Placement, depth: u32) {
        let ents = self.ents;
        let Some(e) = ents.get(rep).copied() else { return };
        if !e.ty.ends_with("SHAPE_REPRESENTATION".as_bytes()) || depth > 8 {
            return;
        }
        if !self.take_work() {
            return;
        }
        let refs = refs_of(e.args);
        let items = &refs[..refs.len().saturating_sub(1)];
        let axis = items.iter().position(|&i| ents.get(i).is_some_and(|it| is(it.ty, "AXIS2_PLACEMENT_3D")));
        let frame = axis.and_then(|a| frame_of(ents, items[a], self.mm));
        let at = match frame {
            Some(f) => compose(&acc, &f),
            None => acc,
        };
        for &item in items {
            let Some(it) = ents.get(item).copied() else { continue };
            if is(it.ty, "MAPPED_ITEM") {
                // a MAPPED_ITEM places its REPRESENTATION_MAP's representation: the map's origin goes to the target frame
                let mrefs = refs_of(it.args);
                let Some(m) = mrefs.first().and_then(|&m| ents.get(m).copied()).filter(|m| is(m.ty, "REPRESENTATION_MAP")) else { continue };
                let Some(&target) = mrefs.get(1) else { continue };
                let map_refs = refs_of(m.args);
                let o = map_refs.first().and_then(|&o| frame_of(ents, o, self.mm));
                let t = frame_of(ents, target, self.mm);
                if let (Some(o), Some(t), Some(&mapped)) = (o, t, map_refs.get(1)) {
                    let next = compose(&at, &compose(&t, &inverse(&o)));
                    self.solids_in(mapped, next, depth + 1);
                }
                continue;
            }
            let solid = is(it.ty, "MANIFOLD_SOLID_BREP") || is(it.ty, "BREP_WITH_VOIDS") || is(it.ty, "SHELL_BASED_SURFACE_MODEL") || is(it.ty, "FACETED_BREP");
            if !solid && !is_tessellated(it.ty) {
                continue;
            }
            if is_tessellated(it.ty) {
                // a tessellated body: its faces placed as the body's B-rep would be, and its box from their corners
                let src = body_faces(&mut self.tctx, item).unwrap_or_default();
                let faces: Vec<TessFace> = src.into_iter().map(|f| TessFace { id: f.id, triangles: placed_triangles(&f.triangles, &at.r, &at.t) }).collect();
                if faces.is_empty() {
                    continue;
                }
                let bounds = box_of_triangles(&faces);
                let layer = self.layer_of_item.get(&key(item)).cloned();
                self.out.push(PlacedSolid { bounds, shape: item, layer, definition: self.here.definition, product: self.here.product.clone(), path: self.here.path.clone(), kind: Kind::Tessellated { faces } });
                continue;
            }
            let b = box_of_shape_in(ents, Some(self.mm), &mut self.boxes, &mut self.extremes, item);
            if let Some(b) = b {
                let extremes: Vec<[f64; 3]> = extremes_of_shape_in(ents, Some(self.mm), &mut self.boxes, &mut self.extremes, item).into_iter().map(|q| apply(&at, q)).collect();
                let layer = self.layer_of_shape.get(&key(item)).cloned().flatten();
                let typ = js::latin1(it.ty);
                self.out.push(PlacedSolid {
                    bounds: placed_box(&b, &at),
                    shape: item,
                    layer,
                    definition: self.here.definition,
                    product: self.here.product.clone(),
                    path: self.here.path.clone(),
                    kind: Kind::Brep { extremes, typ },
                });
            }
        }
    }

    /// The solids under a product definition, with the placements down to them (walk). `chain` is the product names from
    /// the file's top product down to this definition, its own name last.
    fn walk(&mut self, definition: f64, acc: Placement, chain: &[String]) {
        let k = key(definition);
        if self.on_path.contains(&k) || self.on_path.len() > 64 {
            return;
        }
        if !self.take_work() {
            return;
        }
        self.on_path.insert(k);
        if let Some(&rep) = self.rep_of_definition.get(&k) {
            let path = if chain.len() >= 2 { chain[1..chain.len() - 1].to_vec() } else { Vec::new() };
            self.here = Here { definition, product: chain.last().cloned().unwrap_or_default(), path };
            let mut reps = vec![rep];
            reps.extend(self.linked.get(&key(rep)).cloned().unwrap_or_default());
            for r in reps {
                self.solids_in(r, acc, 0);
            }
        }
        let kids = self.children.get(&k).cloned().unwrap_or_default();
        for c in kids {
            let mut next = chain.to_vec();
            next.push(product_name_of_definition(self.ents, c.child).unwrap_or_default());
            let placed = compose(&acc, &c.placement);
            self.walk(c.child, placed, &next);
        }
        self.on_path.remove(&k);
    }
}

/// The solids of an assembly, placed as placedSolidBoxes places them, each with its layer (placedSolidsOf). None when the
/// unit is not metric.
pub fn placed_solids_of(layers: &Layers) -> Option<PlacedFile> {
    let mm = layers.mm_per_unit?;
    let ents = &layers.ents;
    let mut layer_of_shape: HashMap<u64, Option<String>> = HashMap::new();
    for s in &layers.shapes {
        layer_of_shape.insert(key(s.shape), s.layer.as_ref().map(|l| js::latin1(l)));
    }
    // every entity a presentation layer holds, tessellated bodies included (the first assignment of an entity wins)
    let mut layer_of_item: HashMap<u64, String> = HashMap::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "PRESENTATION_LAYER_ASSIGNMENT") {
            continue;
        }
        let name = strings_of(e.args).first().map(|s| js::latin1(s)).unwrap_or_default();
        for r in refs_of(e.args) {
            layer_of_item.entry(key(r)).or_insert_with(|| name.clone());
        }
    }
    let mut definition_of_shape: HashMap<u64, f64> = HashMap::new();
    let mut shape_of_definition: HashMap<u64, f64> = HashMap::new();
    let mut cdsr_of_shape: HashMap<u64, f64> = HashMap::new();
    let mut linked: HashMap<u64, Vec<f64>> = HashMap::new();
    let mut usages: Vec<(f64, f64, f64)> = Vec::new();
    for (id, e) in ents.iter() {
        if is(e.ty, "PRODUCT_DEFINITION_SHAPE") {
            if let Some(&d) = refs_of(e.args).first() {
                definition_of_shape.insert(key(id), d);
                shape_of_definition.insert(key(d), id);
            }
        }
        if is(e.ty, "NEXT_ASSEMBLY_USAGE_OCCURRENCE") {
            let refs = refs_of(e.args);
            if let (Some(&parent), Some(&child)) = (refs.first(), refs.get(1)) {
                usages.push((parent, child, id));
            }
        }
        if is(e.ty, "SHAPE_REPRESENTATION_RELATIONSHIP") {
            let refs = refs_of(e.args);
            if let (Some(&a), Some(&b)) = (refs.first(), refs.get(1)) {
                linked.entry(key(a)).or_default().push(b);
                linked.entry(key(b)).or_default().push(a);
            }
        }
        if is(e.ty, "CONTEXT_DEPENDENT_SHAPE_REPRESENTATION") {
            let refs = refs_of(e.args);
            if let (Some(&rel), Some(&shape)) = (refs.first(), refs.get(1)) {
                cdsr_of_shape.insert(key(shape), rel);
            }
        }
    }
    // a definition's shape representation: the first SHAPE_DEFINITION_REPRESENTATION names it
    let mut rep_of_definition: HashMap<u64, f64> = HashMap::new();
    let mut rep_keys: Vec<f64> = Vec::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "SHAPE_DEFINITION_REPRESENTATION") {
            continue;
        }
        let refs = refs_of(e.args);
        let def = refs.first().and_then(|s| definition_of_shape.get(&key(*s)).copied());
        if let (Some(def), Some(&rep)) = (def, refs.get(1)) {
            if !rep_of_definition.contains_key(&key(def)) {
                rep_of_definition.insert(key(def), rep);
                rep_keys.push(def);
            }
        }
    }
    // a usage's placement: the relationship's two frames, the child's (first) taken to the parent's (second)
    let mut placement_of: HashMap<u64, Placement> = HashMap::new();
    for &(_, _, nauo) in &usages {
        let pds = shape_of_definition.get(&key(nauo)).copied();
        let rel = pds.and_then(|p| cdsr_of_shape.get(&key(p)).copied());
        let Some(complex) = rel.and_then(|r| ents.get(r)) else { continue };
        let idt = refs_of(complex.args).get(2).copied();
        let Some(item) = idt.and_then(|i| ents.get(i)) else { continue };
        if !is(item.ty, "ITEM_DEFINED_TRANSFORMATION") {
            continue;
        }
        let refs = refs_of(item.args);
        let (Some(&p1), Some(&p2)) = (refs.first(), refs.get(1)) else { continue };
        if let (Some(f1), Some(f2)) = (frame_of(ents, p1, mm), frame_of(ents, p2, mm)) {
            placement_of.insert(key(nauo), compose(&f2, &inverse(&f1)));
        }
    }
    let mut children: HashMap<u64, Vec<Child>> = HashMap::new();
    let mut children_keys: Vec<f64> = Vec::new();
    let mut child_ids: HashSet<u64> = HashSet::new();
    for &(parent, child, nauo) in &usages {
        child_ids.insert(key(child));
        let placement = placement_of.get(&key(nauo)).copied().unwrap_or(IDENTITY);
        let list = children.entry(key(parent)).or_insert_with(|| {
            children_keys.push(parent);
            Vec::new()
        });
        list.push(Child { child, placement });
    }
    let mut walk = Walk {
        ents,
        mm,
        tctx: tess_context(ents, mm),
        boxes: HashMap::new(),
        extremes: HashMap::new(),
        layer_of_shape,
        layer_of_item,
        rep_of_definition,
        rep_keys: rep_keys.clone(),
        linked,
        children,
        children_keys: children_keys.clone(),
        on_path: HashSet::new(),
        work: 1_000_000,
        here: Here::default(),
        out: Vec::new(),
    };
    // the roots: the usages' parents, then the definitions with a representation, each once, when no usage names them as a child
    let mut seen: HashSet<u64> = HashSet::new();
    let roots: Vec<f64> = walk.children_keys.iter().chain(walk.rep_keys.iter()).copied().filter(|&r| seen.insert(key(r))).collect();
    for root in roots {
        if !child_ids.contains(&key(root)) {
            let chain = vec![product_name_of_definition(ents, root).unwrap_or_default()];
            walk.walk(root, IDENTITY, &chain);
        }
    }
    // a tessellated body of a product that also has a B-rep solid is the same body twice: the B-rep one is kept
    let brep_definitions: HashSet<u64> = walk.out.iter().filter(|p| matches!(p.kind, Kind::Brep { .. })).map(|p| key(p.definition)).collect();
    let total = walk.out.len();
    let solids: Vec<PlacedSolid> = walk.out.into_iter().filter(|p| matches!(p.kind, Kind::Brep { .. }) || !brep_definitions.contains(&key(p.definition))).collect();
    let copies = total - solids.len();
    Some(PlacedFile { solids, copies, skipped: walk.tctx.skipped })
}

/// The centre of a box, per axis.
fn centre(b: &Bounds) -> [f64; 3] {
    [0, 1, 2].map(|k| (b.lo[k] + b.hi[k]) / 2.0)
}

/// The diagonal of a box.
fn diag_of(b: &Bounds) -> f64 {
    js::hypot3(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2])
}

/// The layer of a mesh, matched to the placed solid it is by its box's centre (layerOfPlacedBox): None (undefined) when no
/// solid is there or the ones it matches are on different layers; Some(None) for a solid on no layer.
pub fn layer_of_placed_box(placed: &[PlacedSolid], bx: &Bounds) -> Option<Option<String>> {
    let c = centre(bx);
    let tol = js::max(0.5, 0.005 * diag_of(bx));
    let hits: Vec<&PlacedSolid> = placed.iter().filter(|p| centre(&p.bounds).iter().enumerate().all(|(k, v)| (v - c[k]).abs() <= tol)).collect();
    let first = hits.first()?;
    if hits.iter().all(|h| h.layer == first.layer) {
        Some(first.layer.clone())
    } else {
        None
    }
}

/// The B-rep solid a mesh is, by the solid's own vertices (placedOnOf).
pub fn placed_on_of<'p>(placed: &'p [PlacedSolid], pos: &[f64]) -> Option<&'p PlacedSolid> {
    if pos.len() < 3 {
        return None;
    }
    let bx = box_of_positions(pos);
    let diag = diag_of(&bx);
    let tol = js::max(0.01, 1e-6 * diag);
    let inside = |q: &[f64; 3]| (0..3).all(|k| q[k] >= bx.lo[k] - tol && q[k] <= bx.hi[k] + tol);
    let candidates: Vec<&PlacedSolid> = placed
        .iter()
        .filter(|p| match &p.kind {
            Kind::Brep { extremes, .. } => !extremes.is_empty() && extremes.iter().all(inside),
            Kind::Tessellated { .. } => false,
        })
        .collect();
    if candidates.is_empty() {
        return None;
    }
    // the mesh's points in cells of 2 tol, so a vertex is looked for among the points of its cell and the cells beside it
    let cell = 2.0 * tol;
    let key_of = |x: f64, y: f64, z: f64| -> i32 { js::to_int32(x * 73856093.0) ^ js::to_int32(y * 19349663.0) ^ js::to_int32(z * 83492791.0) };
    let mut grid: HashMap<i32, Vec<usize>> = HashMap::new();
    let mut i = 0;
    while i + 2 < pos.len() {
        let k = key_of((pos[i] / cell).floor(), (pos[i + 1] / cell).floor(), (pos[i + 2] / cell).floor());
        grid.entry(k).or_default().push(i);
        i += 3;
    }
    let on_mesh = |q: &[f64; 3]| -> bool {
        let c = [(q[0] / cell).floor(), (q[1] / cell).floor(), (q[2] / cell).floor()];
        for dx in -1..=1 {
            for dy in -1..=1 {
                for dz in -1..=1 {
                    let k = key_of(c[0] + dx as f64, c[1] + dy as f64, c[2] + dz as f64);
                    for &i in grid.get(&k).map(|v| v.as_slice()).unwrap_or(&[]) {
                        if (0..3).all(|j| (pos[i + j] - q[j]).abs() <= tol) {
                            return true;
                        }
                    }
                }
            }
        }
        false
    };
    let hits: Vec<&PlacedSolid> = candidates
        .into_iter()
        .filter(|p| match &p.kind {
            Kind::Brep { extremes, .. } => extremes.iter().all(|q| on_mesh(q)),
            Kind::Tessellated { .. } => false,
        })
        .collect();
    if hits.len() <= 1 {
        return hits.first().copied();
    }
    // a solid that touches this one has its vertices on this mesh too: of those, the one whose box centre is nearest the
    // mesh's, when it is near (5% of the mesh's diagonal) and the next is further off
    let c = centre(&bx);
    let off = |p: &PlacedSolid| -> f64 {
        let v = centre(&p.bounds);
        js::max_of(&[(v[0] - c[0]).abs(), (v[1] - c[1]).abs(), (v[2] - c[2]).abs()])
    };
    let mut ranked = hits;
    js::sort_by(&mut ranked, |a, b| off(a) - off(b));
    let first = ranked[0];
    let second = ranked[1];
    if off(first) <= js::max(0.5, 0.05 * diag) && off(second) - off(first) > tol {
        Some(first)
    } else {
        None
    }
}

/// The B-rep solid a mesh is, by where it sits (placedHitOf): the one solid whose centre the box's centre matches.
pub fn placed_hit_of<'p>(placed: &'p [PlacedSolid], bx: &Bounds) -> Option<&'p PlacedSolid> {
    let c = centre(bx);
    let tol = js::max(0.5, 0.005 * diag_of(bx));
    let mut hits = placed.iter().filter(|p| matches!(p.kind, Kind::Brep { .. }) && centre(&p.bounds).iter().enumerate().all(|(k, v)| (v - c[k]).abs() <= tol));
    let first = hits.next()?;
    if hits.next().is_none() {
        Some(first)
    } else {
        None
    }
}

/// A placed solid's object as stepAssembly.ts gives it (its keys in its order).
pub fn solid_value(p: &PlacedSolid) -> rodeo_format::Value {
    use rodeo_format::{Obj, Value};
    let bounds = Obj::new().set("lo", Value::Nums(p.bounds.lo.to_vec())).set("hi", Value::Nums(p.bounds.hi.to_vec()));
    let obj = Obj::new()
        .set("box", bounds)
        .set("shape", p.shape)
        .set("layer", p.layer.clone().map_or(Value::Null, Value::Str))
        .set("kind", match p.kind {
            Kind::Brep { .. } => "brep",
            Kind::Tessellated { .. } => "tessellated",
        })
        .set("definition", p.definition)
        .set("product", p.product.clone())
        .set("path", p.path.clone());
    let obj = match &p.kind {
        Kind::Brep { extremes, typ } => obj.set("extremes", Value::Arr(extremes.iter().map(|q| Value::Nums(q.to_vec())).collect())).set("type", typ.clone()),
        Kind::Tessellated { faces } => obj.set(
            "faces",
            Value::Arr(
                faces
                    .iter()
                    .map(|f| Value::from(Obj::new().set("id", f.id).set("triangles", Value::Arr(f.triangles.iter().map(|t| Value::Nums(t.to_vec())).collect()))))
                    .collect(),
            ),
        ),
    };
    Value::from(obj)
}

/// A box as {lo, hi}.
pub fn box_value(b: &Bounds) -> rodeo_format::Value {
    use rodeo_format::{Obj, Value};
    Value::from(Obj::new().set("lo", Value::Nums(b.lo.to_vec())).set("hi", Value::Nums(b.hi.to_vec())))
}

/// The placement's compose, as `{r, t}` (for the probe).
pub fn placement_value(p: &Placement) -> rodeo_format::Value {
    use rodeo_format::{Obj, Value};
    Value::from(Obj::new().set("r", Value::Nums(p.r.to_vec())).set("t", Value::Nums(p.t.to_vec())))
}

/// Builds a layers' placed file from its text (for the probes).
pub fn placed_of_text(text: &[u8]) -> Option<PlacedFile> {
    let layers = crate::layers::layers_of_step(text);
    placed_solids_of(&layers)
}
