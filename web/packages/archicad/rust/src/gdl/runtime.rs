//! runtime.ts in Rust, step for step (slice F2a of the GDL port): what every part of the interpreter shares. Values (numbers,
//! strings as UTF-16 units, arrays and dictionaries shared by reference as the TypeScript's objects are), the coordinate
//! stack (Space), the drawing state, the 3D sink (Model3), the 2D sink (Plan2), PartMaterials, and the `Rt` trait the
//! interpreter (F2b) implements: the TypeScript's Runtime interface, with the expression evaluation it supplies.
//! The command registry is a match on the upper-case name; no command is in it yet, so every command is still the
//! TypeScript's (an unknown command is handed over).

use super::ast::{Expr, LValue};
use crate::jsx;
use rodeo_format::js;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// A JavaScript string as the TypeScript holds it: UTF-16 units.
pub type Units = Vec<u16>;

// ---- values ----------------------------------------------------------------------------------------

/// A GDL value: a number (GDL's booleans too), a string, an array or a dictionary. Arrays and dictionaries are shared
/// by reference, as the TypeScript's objects are; copy_value makes the copies assignment makes.
#[derive(Clone)]
pub enum Value {
    Num(f64),
    Str(Rc<Units>),
    Arr(Rc<RefCell<GdlArray>>),
    Dict(Rc<RefCell<GdlDict>>),
}

/// An array, 1-based in GDL. `cols` is 0 for a one-dimensional array; a two-dimensional one keeps rows of `cols` values
/// each in `data`, row by row. A dynamic array grows when written past its end.
pub struct GdlArray {
    pub rows: f64,
    pub cols: f64,
    pub data: Vec<Value>,
    pub dynamic: bool,
}

/// A dictionary: its keys in the order they were first set, and their values.
#[derive(Default)]
pub struct GdlDict {
    pub map: DictMap,
}

/// A Map with string keys in insertion order (a key set again keeps its place).
#[derive(Default)]
pub struct DictMap {
    keys: Vec<Units>,
    vals: Vec<Value>,
    index: HashMap<Units, usize>,
}

impl DictMap {
    pub fn get(&self, key: &[u16]) -> Option<Value> {
        self.index.get(key).map(|&i| self.vals[i].clone())
    }
    pub fn has(&self, key: &[u16]) -> bool {
        self.index.contains_key(key)
    }
    pub fn set(&mut self, key: Units, v: Value) {
        match self.index.get(&key) {
            Some(&i) => self.vals[i] = v,
            None => {
                self.index.insert(key.clone(), self.keys.len());
                self.keys.push(key);
                self.vals.push(v);
            }
        }
    }
    pub fn entries(&self) -> impl Iterator<Item = (&Units, &Value)> {
        self.keys.iter().zip(self.vals.iter())
    }
    pub fn len(&self) -> usize {
        self.keys.len()
    }
}

pub fn text(u: Units) -> Value {
    Value::Str(Rc::new(u))
}

pub fn new_array(data: Vec<Value>, dynamic: bool) -> Value {
    Value::Arr(Rc::new(RefCell::new(GdlArray { rows: data.len() as f64, cols: 0.0, data, dynamic })))
}

/// `isArray` / `isDict`.
pub fn is_array(v: &Value) -> bool {
    matches!(v, Value::Arr(_))
}
pub fn is_dict(v: &Value) -> bool {
    matches!(v, Value::Dict(_))
}

/// A value as a number: a string that reads as one is that number, anything else 0.
pub fn num(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        Value::Str(s) => {
            let n = js::to_number(&String::from_utf16_lossy(s));
            if n.is_finite() {
                n
            } else {
                0.0
            }
        }
        _ => 0.0,
    }
}

/// A number as STR gives it plainly: String(Math.round(x × 10^6) / 10^6).
pub fn num_text(x: f64) -> String {
    js::num_to_string(js::round(x * 1e6) / 1e6)
}

/// A value as a string: a number as GDL's STR gives it plainly.
pub fn str_of(v: &Value) -> Units {
    match v {
        Value::Str(s) => s.as_ref().clone(),
        Value::Num(n) => jsx::ascii(&num_text(*n)),
        _ => Vec::new(),
    }
}

// ---- the coordinate stack ------------------------------------------------------------------------------

/// A 3×4 affine matrix, row-major: x' = m[0]x + m[1]y + m[2]z + m[3], and so on for y' (m[4..8]) and z' (m[8..12]).
pub type Mat = [f64; 12];
pub type Vec3 = [f64; 3];

pub const IDENTITY: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];

/// a × b: b applied first, then a.
pub fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut r = [0.0; 12];
    for i in 0..3 {
        for j in 0..4 {
            let last = if j == 3 { a[i * 4 + 3] } else { 0.0 };
            r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + last;
        }
    }
    r
}

/// A point through m. A point's missing coordinates are as JavaScript reads them: x and y undefined (NaN), z 0.
pub fn apply(m: &Mat, p: &[f64]) -> Vec3 {
    let (x, y) = (p.first().copied().unwrap_or(f64::NAN), p.get(1).copied().unwrap_or(f64::NAN));
    let z = p.get(2).copied().unwrap_or(0.0);
    [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]]
}

/// A direction through m: its translation left out.
pub fn apply_dir(m: &Mat, p: &[f64]) -> Vec3 {
    let (x, y) = (p.first().copied().unwrap_or(f64::NAN), p.get(1).copied().unwrap_or(f64::NAN));
    let z = p.get(2).copied().unwrap_or(0.0);
    [m[0] * x + m[1] * y + m[2] * z, m[4] * x + m[5] * y + m[6] * z, m[8] * x + m[9] * y + m[10] * z]
}

pub fn det(m: &Mat) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

fn rad(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

pub fn translation(x: f64, y: f64, z: f64) -> Mat {
    [1.0, 0.0, 0.0, x, 0.0, 1.0, 0.0, y, 0.0, 0.0, 1.0, z]
}

pub fn scaling(x: f64, y: f64, z: f64) -> Mat {
    [x, 0.0, 0.0, 0.0, 0.0, y, 0.0, 0.0, 0.0, 0.0, z, 0.0]
}

pub fn rotation_x(deg: f64) -> Mat {
    let (c, s) = (js::cos(rad(deg)), js::sin(rad(deg)));
    [1.0, 0.0, 0.0, 0.0, 0.0, c, -s, 0.0, 0.0, s, c, 0.0]
}

pub fn rotation_y(deg: f64) -> Mat {
    let (c, s) = (js::cos(rad(deg)), js::sin(rad(deg)));
    [c, 0.0, s, 0.0, 0.0, 1.0, 0.0, 0.0, -s, 0.0, c, 0.0]
}

pub fn rotation_z(deg: f64) -> Mat {
    let (c, s) = (js::cos(rad(deg)), js::sin(rad(deg)));
    [c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0]
}

/// ROT x, y, z, alpha: about the axis (x, y, z) through the origin, anticlockwise looking down it.
pub fn rotation_axis(x: f64, y: f64, z: f64, deg: f64) -> Mat {
    let l = js::hypot3(x, y, z);
    // `Math.hypot(...) || 1`: a zero or NaN length is 1
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    let (u, v, w) = (x / l, y / l, z / l);
    let (c, s) = (js::cos(rad(deg)), js::sin(rad(deg)));
    let t = 1.0 - c;
    [
        t * u * u + c,
        t * u * v - s * w,
        t * u * w + s * v,
        0.0,
        t * u * v + s * w,
        t * v * v + c,
        t * v * w - s * u,
        0.0,
        t * u * w - s * v,
        t * v * w + s * u,
        t * w * w + c,
        0.0,
    ]
}

/// The transformations in effect: each ADD, ROT, MUL, XFORM (and ADD2, ROT2, MUL2) pushes one, which applies before those
/// pushed earlier. DEL n pops the last n; DEL TOP pops back to where the running script (or macro) began, `base` marks.
/// `stack` and `products` have the same length: products[i] is the product of stack[0..=i] with the root.
pub struct Space {
    stack: Vec<Mat>,
    products: Vec<Mat>,
    /// where the running script's own transformations start (a macro starts above its caller's)
    pub base: usize,
    root: Mat,
}

/// What Space.snapshot keeps: the whole stack and its products.
#[derive(Clone)]
pub struct SpaceSnapshot {
    stack: Vec<Mat>,
    products: Vec<Mat>,
}

impl Space {
    pub fn new(root: Mat) -> Space {
        Space { stack: Vec::new(), products: Vec::new(), base: 0, root }
    }

    /// The product of everything pushed: local coordinates to the part's.
    pub fn current(&self) -> Mat {
        self.products.last().copied().unwrap_or(self.root)
    }

    pub fn push(&mut self, m: Mat) {
        self.stack.push(m);
        let c = self.current();
        self.products.push(mul(&c, &m));
    }

    /// DEL n; or DEL n, begin (from the begin-th, 1-based, counted from the bottom of the running script).
    /// NaN removes none (a NaN length throws in JavaScript), and a begin past the end removes none, both as the
    /// TypeScript now gives them.
    pub fn del(&mut self, n: f64, begin: Option<f64>) {
        let avail = self.stack.len() as f64 - self.base as f64;
        let count = if n.is_nan() { 0.0 } else { js::max(0.0, js::min(js::round(n), avail)) };
        let count = count as usize;
        match begin {
            None => {
                let keep = self.stack.len() - count;
                self.stack.truncate(keep);
                self.products.truncate(keep);
            }
            Some(b) => {
                let first = if b.is_nan() { 0.0 } else { js::max(0.0, js::round(b) - 1.0) };
                let from = (self.base as f64 + first.min(avail)).max(0.0) as usize;
                if from < self.stack.len() {
                    let end = (from + count).min(self.stack.len());
                    self.stack.drain(from..end);
                }
                self.rebuild(from);
            }
        }
    }

    /// DEL TOP: back to where the running script began.
    pub fn del_top(&mut self) {
        self.stack.truncate(self.base);
        self.products.truncate(self.base);
    }

    /// NTR(): how many the running script has pushed.
    pub fn ntr(&self) -> f64 {
        self.stack.len() as f64 - self.base as f64
    }

    /// The depth now, to come back to with restore (a macro's caller keeps its own).
    pub fn depth(&self) -> usize {
        self.stack.len()
    }

    pub fn restore(&mut self, depth: usize) {
        let n = self.stack.len().min(depth);
        self.stack.truncate(n);
        self.products.truncate(n);
    }

    /// The whole stack as it stands, to put back with reset.
    pub fn snapshot(&self) -> SpaceSnapshot {
        SpaceSnapshot { stack: self.stack.clone(), products: self.products.clone() }
    }

    pub fn reset(&mut self, s: &SpaceSnapshot) {
        self.stack = s.stack.clone();
        self.products = s.products.clone();
    }

    /// The transformations pushed, in order (each as its 12 numbers), and their products with the root.
    pub fn stack_mats(&self) -> &[Mat] {
        &self.stack
    }

    pub fn product_mats(&self) -> &[Mat] {
        &self.products
    }

    fn rebuild(&mut self, from: usize) {
        self.products.truncate(from);
        for i in from..self.stack.len() {
            let below = if i > 0 { self.products[i - 1] } else { self.root };
            let p = mul(&below, &self.stack[i]);
            self.products.push(p);
        }
    }
}

// ---- the drawing state ---------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ModelKind {
    Solid,
    Surface,
    Wire,
}

/// What a body or a line is drawn with: GDL's current settings, which commands change.
#[derive(Clone)]
pub struct DrawState {
    pub pen: f64,
    /// a material (surface) attribute index; a name given by name is looked up by the host's `materialIndex`
    pub material: f64,
    pub line_type: f64,
    pub fill: f64,
    /// RESOL n: n segments to a full circle; TOLER d and RADIUS r1, r2 change how arcs are divided instead
    pub resol: f64,
    pub toler: Option<f64>,
    pub radius: Option<(f64, f64)>,
    /// MODEL SOLID / SURFACE / WIRE
    pub model: ModelKind,
    pub shadow: bool,
    /// SET STYLE name, for TEXT2
    pub style: Units,
}

pub fn default_state() -> DrawState {
    DrawState {
        pen: 1.0,
        material: 0.0,
        line_type: 1.0,
        fill: 0.0,
        resol: 36.0,
        toler: None,
        radius: None,
        model: ModelKind::Solid,
        shadow: true,
        style: Vec::new(),
    }
}

/// How many segments an arc of `angle` degrees and `radius` metres is divided into, as RESOL, TOLER or RADIUS say.
pub fn arc_segments(state: &DrawState, radius: f64, angle: f64) -> f64 {
    let turn = angle.abs() / 360.0;
    let n = match (state.toler, state.radius) {
        (Some(t), _) if t > 0.0 && radius > t => std::f64::consts::PI / js::acos(1.0 - t / radius),
        (_, Some((min, max))) => {
            if radius <= min {
                6.0
            } else if radius >= max {
                36.0
            } else {
                6.0 + (30.0 * (radius - min)) / (max - min)
            }
        }
        _ => js::max(3.0, state.resol),
    };
    let count = js::max(1.0, (n * turn).ceil());
    // An infinite count (an infinite radius with TOLER, or an infinite RESOL) is no arc to divide: one segment. A finite
    // count past MAX_ARC_SEGMENTS is cut to it (the TypeScript's arcSegments does both).
    if count == f64::INFINITY {
        1.0
    } else {
        js::min(count, MAX_ARC_SEGMENTS)
    }
}

/// A count cut to what the budget has room for (runtime.ts's fitCount): the least of `n` and the room left at `per_unit`
/// charged each, at least one unit. A NaN count stays NaN.
pub fn fit_count(room: f64, n: f64, per_unit: f64) -> f64 {
    js::min(n, js::max(1.0, (room / js::max(1.0, per_unit)).floor()))
}

/// The most segments one arc is divided into (arcSegments; runtime.ts's MAX_ARC_SEGMENTS).
pub const MAX_ARC_SEGMENTS: f64 = 1_048_576.0;

/// The share of a triangulation's quadratic work charged to the budget (runtime.ts TRIANGULATE_SHARE): n corners are
/// charged n² / this.
pub const TRIANGULATE_SHARE: f64 = 64.0;

// ---- 3D output -----------------------------------------------------------------------------------------

/// A planar face: its corners in order, counter-clockwise seen from outside the body, and its material.
#[derive(Clone)]
pub struct Face {
    pub pts: Vec<Vec3>,
    pub material: f64,
}

/// A face as a command gives it, in its own coordinates (points of any length, as the TypeScript's arrays are).
pub struct LocalFace {
    pub pts: Vec<Vec<f64>>,
    pub material: f64,
}

/// A body a 3D command made: faces in the part's coordinates (the coordinate stack already applied).
#[derive(Clone)]
pub struct Body {
    pub faces: Vec<Face>,
    /// a closed solid (cuts and solid operations may treat it as one) rather than loose surfaces
    pub closed: bool,
}

/// A group being defined (GROUP … ENDGROUP): its name and the bodies it has so far.
pub struct Defining {
    pub name: Units,
    pub bodies: Vec<Body>,
}

/// A line a 3D command drew (LIN_, ARC, CIRCLE): its points in the part's coordinates (metres), one after another, and its pen.
#[derive(Clone)]
pub struct Wire {
    pub pts: Vec<Vec3>,
    pub pen: f64,
}

/// Where 3D commands put their bodies. A command builds its body in local coordinates and calls `body`, which applies the
/// coordinate stack (turning the faces round when it mirrors), then the cuts in effect (`cut`, identity until cuts.ts is
/// ported), then puts it in the group being defined (GROUP … ENDGROUP) or in the output.
pub struct Model3 {
    pub out: Vec<Body>,
    /// groups by name; GROUP "x" … ENDGROUP fills one, PLACEGROUP puts one in the output
    pub groups: HashMap<Units, Vec<Body>>,
    /// the groups being defined, innermost last
    pub defining: Vec<Defining>,
    /// the cuts in effect and the groups' frame (cuts.rs): what a body made now becomes
    pub cutting: super::cuts::Cutting,
    /// the corners, edges and polygons GDL's own B-rep statements give since the last BASE (primitives.rs)
    pub brep: super::primitives::Brep,
    /// where each LIGHT command stood: the origin under the coordinate stack, in the part's frame (metres); a light draws no body
    pub lights: Vec<Vec3>,
    /// the lines drawn in 3D, which bound no body: apart from the bodies, so no cut's solid work or boolean meets them
    pub wires: Vec<Wire>,
}

impl Default for Model3 {
    fn default() -> Self {
        Model3 { out: Vec::new(), groups: HashMap::new(), defining: Vec::new(), cutting: Default::default(), brep: Default::default(), lights: Vec::new(), wires: Vec::new() }
    }
}

impl Model3 {
    /// Adds a line through points given in local coordinates, with the coordinate stack `space`, going on from the last one where
    /// it starts at its end in the same pen. One drawn while a group is being defined is left out: a group is its bodies here.
    pub fn wire(&mut self, space: &Space, points: &[Vec3], pen: f64) {
        if !self.defining.is_empty() {
            return;
        }
        let m = space.current();
        let pts: Vec<Vec3> = points.iter().map(|p| apply(&m, p)).collect();
        for ends in pts.windows(2) {
            for (a, b) in self.cutting.cut_line(ends[0], ends[1]) {
                match self.wires.last_mut() {
                    Some(w) if w.pen == pen && w.pts.last().is_some_and(|e| e[0] == a[0] && e[1] == a[1] && e[2] == a[2]) => w.pts.push(b),
                    _ => self.wires.push(Wire { pts: vec![a, b], pen }),
                }
            }
        }
    }

    /// Adds a body given in local coordinates, with the coordinate stack `space`.
    pub fn body(&mut self, space: &Space, faces: &[LocalFace], closed: bool) {
        let m = space.current();
        let flip = det(&m) < 0.0;
        let mut placed = Vec::new();
        for f in faces {
            if f.pts.len() < 3 {
                continue;
            }
            let mut pts: Vec<Vec3> = f.pts.iter().map(|p| apply(&m, p)).collect();
            if flip {
                pts.reverse();
            }
            placed.push(Face { pts, material: f.material });
        }
        if !placed.is_empty() {
            self.add(Body { faces: placed, closed });
        }
    }

    /// Adds a body already in the part's coordinates (a placed group, a cut's result).
    pub fn add(&mut self, body: Body) {
        for b in self.cutting.hook_body(body) {
            match self.defining.last_mut() {
                Some(d) => d.bodies.push(b),
                None => self.out.push(b),
            }
        }
    }
}

// ---- 2D output -----------------------------------------------------------------------------------------

/// The text size a TEXTBLOCK command defined, in mm on paper (REQUEST TEXTBLOCK_INFO).
#[derive(Clone, Copy)]
pub struct TextSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Clone)]
pub struct Fill {
    pub pattern: f64,
    pub pen: f64,
    pub background: f64,
}

/// What a 2D command drew, in the part's plan coordinates (the coordinate stack already applied).
#[derive(Clone)]
pub enum PlanItem {
    Line { a: [f64; 2], b: [f64; 2], pen: f64, line_type: f64 },
    /// an arc or a full circle (from 0 to 360) about `c`, anticlockwise from `from` to `to` degrees
    Arc { c: [f64; 2], r: f64, from: f64, to: f64, pen: f64, line_type: f64 },
    /// A polygon: its contours (the first the outline, the rest holes), each a closed ring of points with arcs already divided;
    /// `edges` says per contour which edges are drawn; fill is drawn where `fill` is set.
    Poly { contours: Vec<Vec<[f64; 2]>>, edges: Vec<Vec<bool>>, pen: f64, line_type: f64, fill: Option<Fill> },
    Text {
        at: [f64; 2],
        text: Units,
        angle: f64,
        style: Units,
        pen: f64,
        /// where `at` is on the text, as GDL numbers it: 1–3 top left to right, 4–6 middle, 7–9 bottom
        anchor: Option<f64>,
        /// its height in mm on paper, from its style
        size: Option<f64>,
    },
}

/// Where 2D commands put what they draw.
pub struct Plan2 {
    pub out: Vec<PlanItem>,
    /// the text blocks a part's TEXTBLOCK commands defined, by upper-case name
    pub text_blocks: HashMap<Units, TextSize>,
    /// the styles, paragraphs and text blocks the 2D commands keep (prims2d.rs)
    pub text: super::prims2d::TextState,
}

impl Default for Plan2 {
    fn default() -> Self {
        Plan2 { out: Vec::new(), text_blocks: HashMap::new(), text: Default::default() }
    }
}

impl Plan2 {
    /// A point given in local coordinates, in the plan's (through the coordinate stack `space`).
    pub fn at(&self, space: &Space, x: f64, y: f64) -> [f64; 2] {
        let p = apply(&space.current(), &[x, y, 0.0]);
        [p[0], p[1]]
    }

    /// How much the current transformation turns, in degrees, and whether it mirrors (for arcs and texts), and its scale.
    pub fn turn(&self, space: &Space) -> (f64, bool, f64) {
        let m = space.current();
        ((js::atan2(m[4], m[0]) * 180.0) / std::f64::consts::PI, m[0] * m[5] - m[1] * m[4] < 0.0, js::hypot2(m[0], m[4]))
    }
}

// ---- running a script ----------------------------------------------------------------------------------

/// A material a part's scripts define (DEFINE MATERIAL): its surface colour (0..1 each), its transparency, whether a texture
/// paints it, and whether its alpha cuts it out.
#[derive(Clone)]
pub struct DefinedMaterial {
    pub rgb: [f64; 3],
    pub transparency: f64,
    pub textured: bool,
    pub cut_out: bool,
    /// the picture that paints it, where its texture names one that can be found
    pub picture: Option<DefinedPicture>,
}

/// A picture a script's texture shows. `key` is a file's name in the library, or for a picture packed in the library part itself,
/// given by its number, "<the part's file name>#<number>". One copy of it is `width` × `height` metres.
#[derive(Clone)]
pub struct DefinedPicture {
    pub key: Units,
    pub width: f64,
    pub height: f64,
}

/// The materials and textures a part's scripts define, by name. Their indices lie above any attribute index (from BASE).
pub struct PartMaterials {
    list: Vec<DefinedMaterial>,
    names: HashMap<Units, f64>,
    textures: HashMap<Units, (f64, f64)>,
    masks: Vec<f64>,
    pictures: Vec<Option<DefinedPicture>>,
    /// how many macros deep the running script is: a picture's number is one of the running file's own, known for the part's
    pub macros: usize,
    /// the library part's file name, whose own pictures its scripts give by number
    pub file: Units,
}

impl PartMaterials {
    pub const BASE: f64 = 1_000_000.0;

    pub fn new() -> PartMaterials {
        PartMaterials { list: Vec::new(), names: HashMap::new(), textures: HashMap::new(), masks: Vec::new(), pictures: Vec::new(), macros: 0, file: Vec::new() }
    }

    pub fn define(&mut self, name: &[u16], m: DefinedMaterial) -> f64 {
        let index = Self::BASE + self.list.len() as f64;
        self.list.push(m);
        self.names.insert(jsx::to_lower(&jsx::trim(name)), index);
        index
    }

    pub fn index(&self, name: &[u16]) -> Option<f64> {
        self.names.get(&jsx::to_lower(&jsx::trim(name))).copied()
    }

    pub fn get(&self, index: f64) -> Option<&DefinedMaterial> {
        if index >= Self::BASE {
            js::index_of(index - Self::BASE, self.list.len()).map(|i| &self.list[i])
        } else {
            None
        }
    }

    /// DEFINE TEXTURE: its index (from 1) and its mask (bit 1: its picture's alpha cuts it out).
    pub fn define_texture(&mut self, name: &[u16], mask: f64, picture: Option<DefinedPicture>) -> f64 {
        let index = self.masks.len() as f64 + 1.0;
        self.masks.push(mask);
        self.pictures.push(picture);
        self.textures.insert(jsx::to_lower(&jsx::trim(name)), (index, mask));
        index
    }

    pub fn texture_index(&self, name: &[u16]) -> Option<f64> {
        self.textures.get(&jsx::to_lower(&jsx::trim(name))).map(|t| t.0)
    }

    pub fn texture_mask(&self, index: f64) -> Option<f64> {
        js::index_of(index - 1.0, self.masks.len()).map(|i| self.masks[i])
    }

    pub fn texture_picture(&self, index: f64) -> Option<&DefinedPicture> {
        js::index_of(index - 1.0, self.pictures.len()).and_then(|i| self.pictures[i].as_ref())
    }

    /// The materials defined, in the order they were defined (index BASE + position).
    pub fn defined(&self) -> &[DefinedMaterial] {
        &self.list
    }

    /// The names of the defined materials, sorted by name, with their indices.
    pub fn names_sorted(&self) -> Vec<(Units, f64)> {
        let mut v: Vec<(Units, f64)> = self.names.iter().map(|(k, &i)| (k.clone(), i)).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    }

    /// The textures defined, sorted by name, with their indices and masks.
    pub fn textures_sorted(&self) -> Vec<(Units, f64, f64)> {
        let mut v: Vec<(Units, f64, f64)> = self.textures.iter().map(|(k, &(i, m))| (k.clone(), i, m)).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    }

    pub fn mask_list(&self) -> &[f64] {
        &self.masks
    }
}

/// Which script is running: the master script runs before each of the others.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ScriptKind {
    Master,
    TwoD,
    ThreeD,
    Parameter,
}

/// The kinds of attribute an index is looked up for (IND, and the interpreter's attributeIndex).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AttrKind {
    Material,
    Texture,
    Fill,
    LineType,
    Pen,
    Style,
    Profile,
    BuildingMaterial,
    BuildingMaterialSurface,
}

/// What a command sees of the running script: the state the TypeScript's Runtime interface holds (the binary 3D model
/// of BINARY is not in this slice).
pub struct Runtime {
    pub script: ScriptKind,
    pub space: Space,
    pub model: Model3,
    pub plan: Plan2,
    pub state: DrawState,
    /// the materials and textures the part's scripts define
    pub materials: PartMaterials,
    /// the PUT/GET buffer (PUT, GET(n), USE(n), NSP)
    pub buffer: Vec<Value>,
}

impl Runtime {
    pub fn new(script: ScriptKind) -> Runtime {
        Runtime {
            script,
            space: Space::new(IDENTITY),
            model: Model3::default(),
            plan: Plan2::default(),
            state: default_state(),
            materials: PartMaterials::new(),
            buffer: Vec::new(),
        }
    }
}

/// The interpreter's side of a command's arguments, as the TypeScript's Runtime interface has it. The interpreter (F2b)
/// implements it over its own variables; a function or command reads its arguments and its state through it.
pub trait Rt {
    /// the Runtime's state (space, model, plan, state, materials, buffer)
    fn rt(&mut self) -> &mut Runtime;
    /// evaluates an argument
    fn value(&mut self, e: &Expr) -> Value;
    /// an argument as a number: num of its value
    fn number(&mut self, e: &Expr) -> f64 {
        num(&self.value(e))
    }
    /// an argument as a string: str of its value
    fn string(&mut self, e: &Expr) -> Units {
        str_of(&self.value(e))
    }
    /// The arguments from `from` on as numbers, with any array argument spread into its values.
    fn numbers(&mut self, args: &[Expr], from: usize) -> Vec<f64> {
        let mut out = Vec::new();
        for a in args.iter().skip(from) {
            let v = self.value(a);
            match &v {
                Value::Arr(arr) => {
                    let items: Vec<Value> = arr.borrow().data.clone();
                    out.extend(items.iter().map(num));
                }
                _ => out.push(num(&v)),
            }
        }
        out
    }
    /// a bare word argument's name (SOLID in MODEL SOLID), or None when it is an expression
    fn keyword(&mut self, e: &Expr) -> Option<Units> {
        match e {
            Expr::Ref(lv) if lv.path.is_empty() => Some(jsx::ascii(&lv.name)),
            _ => None,
        }
    }
    /// whether an argument names a key, element or variable that is there (HASKEY)
    fn has(&mut self, _e: &Expr) -> bool {
        false
    }
    /// stores into a variable, an array element or a dictionary member
    fn assign(&mut self, target: &LValue, v: Value);
    /// an attribute's index by its kind and name (0 when there is none)
    fn attribute_index(&mut self, kind: AttrKind, name: &[u16]) -> f64;
    /// something the interpreter didn't do (an unknown command, a bad argument): counted, not thrown
    fn warn(&mut self, what: &[u16]);
    /// the run cannot do what the command asks: the whole run is handed to the TypeScript after this instruction
    fn hand(&mut self, why: &str);
    /// charges the budget for arc points made (the segments an arc is divided into, as arcSegments gives them); a count
    /// that is not finite charges nothing (runtime.ts's Runtime.spend)
    fn spend(&mut self, n: f64);
    /// the budget left (Runtime.room): a command that makes points caps its counts by it (fit_count) before making them
    fn room(&mut self) -> f64;
    /// a copy a value gets on assignment (the interpreter hands a value nested too deep to the TypeScript)
    fn copy_for_assign(&mut self, v: &Value) -> Value {
        super::functions::copy_value(v)
    }
    /// BINARY: the running part's or macro's binary 3D model, as the run was given it
    fn binary(&mut self) -> super::interp::PartBinary {
        None
    }
    /// PROJECT2: whether the run has a source of the part's 3D (prims2d.ts's projectSources, set for a 2D drawing)
    fn has_project(&mut self) -> bool {
        false
    }
    /// PROJECT2: the part's 3D bodies as the source gives them now (run again each time, as the TypeScript's source is)
    fn project_bodies(&mut self) -> Vec<Body> {
        Vec::new()
    }
}

/// A command: reads its arguments through the runtime and draws or changes state.
pub type Command = fn(&mut dyn Rt, &[Expr]);

/// The command of an upper-case name (with any {n} suffix), or None when this slice doesn't have it: the interpreter then
/// hands the command to the TypeScript. The command modules fill this in, slice by slice.
pub fn command_of(name: &str) -> Option<Command> {
    super::interp::command_of(name)
}
