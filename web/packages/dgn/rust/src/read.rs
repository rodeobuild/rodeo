//! The V7 reader (../src/read.ts): parseDgn and inspectDgn, step for step. The element stream, the TCB's units, the colour
//! table, the cell frames and shared cells, B-spline curves and surfaces, and the drawer's entities, meshes and skipped
//! counts. parseDgn's result is read.ts's DxfDrawing without hiddenLayers and xrefs, which index.ts adds (a Set cannot
//! cross into Rust); every other key is in read.ts's order.

use crate::colors::DEFAULT_COLORS;
use crate::cells::{shared_name, shared_definition_end, shared_placement};
use crate::curves::{read_bspline_curve, sample_bspline, Curve, Kids};
use crate::surfaces::{mesh_surface, read_bspline_surface, surface_chain_end};
use crate::symbology::{components_of, level_symbology_of, level_symbology_on, symbology_of_word, LevelSymbology};
use crate::tcb::{mesh_views_of, showable_view, tcb_views_of, view_names_of, ViewFrame};
use crate::views::{byte, scan, u16, vax32, vax_double, Element};
use rodeo_dxf::flat::entities_flat;
use rodeo_dxf::geom::Pt;
use rodeo_dxf::text::{Ids, Placed};
use rodeo_dxf::xclip::DxfShape;
use rodeo_format::{js, Key, Obj, Value};
use std::collections::{BTreeSet, HashMap};
use std::rc::Rc;

/// A small multiplicative hasher for the reader's maps (keys are byte offsets and names; no crates, no randomness).
#[derive(Default)]
pub struct Fx(u64);

impl std::hash::Hasher for Fx {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &c in bytes {
            self.0 = (self.0.rotate_left(5) ^ c as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn write_usize(&mut self, i: usize) {
        self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
}

pub type FastMap<K, V> = HashMap<K, V, std::hash::BuildHasherDefault<Fx>>;

pub type Pt3 = [f64; 3];

const V8_MESSAGE: &str = "a MicroStation V8 design file: parseDgn reads V7 only, so read it with readDgnV8 (dgnV8.ts)";
const SEGMENTS_PER_TURN: f64 = 72.0;

/// Millimetres per master unit by the TCB's two-letter name (read.ts MASTER_MM); unknown names count as 1 mm.
fn master_mm(name: &str) -> Option<f64> {
    Some(match name {
        "km" => 1000000.0,
        "m" => 1000.0,
        "cm" => 10.0,
        "mm" => 1.0,
        "yd" => 914.4,
        "ft" => 304.8,
        "in" => 25.4,
        "mi" => 1609344.0,
        _ => return None,
    })
}

/// MicroStation's line styles 0 to 7 as dash patterns (read.ts STYLE_DASHES).
const STYLE_DASHES: [&[f64]; 8] = [
    &[],
    &[0.0, -0.1],
    &[0.5, -0.25],
    &[1.0, -0.25],
    &[0.5, -0.25, 0.0, -0.25],
    &[0.2, -0.2],
    &[0.5, -0.2, 0.0, -0.2, 0.0, -0.2],
    &[1.0, -0.25, 0.2, -0.25],
];

/// A 3D orientation as four values (w, x, y, z), each a VAX integer over 2^31, normalised (read.ts quatAt).
type Quat = [f64; 4];

fn quat_at(b: &[u8], o: usize) -> Quat {
    let q: Vec<f64> = (0..4).map(|i| vax32(b, o + 4 * i) as f64 / 2147483648.0).collect();
    let n = js::hypot(&q);
    let n = if n == 0.0 || n.is_nan() { 1.0 } else { n };
    [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

/// The turn a quaternion gives a 3D element, as a row-major matrix (read.ts quatMatrix).
fn quat_matrix(q: Quat) -> [f64; 9] {
    let [w, x, y, z] = q;
    [
        1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y),
        2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x),
        2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y),
    ]
}

/// The counter-clockwise turn in degrees when the quaternion only turns about z, else None (read.ts planarTurn).
fn planar_turn(q: Quat) -> Option<f64> {
    if q[1].abs() > 1e-6 || q[2].abs() > 1e-6 {
        return None;
    }
    let degrees = (-2.0 * js::atan2(q[3], q[0]) * 180.0) / std::f64::consts::PI;
    Some(js::rem(js::rem(degrees, 360.0) + 360.0, 360.0))
}

/// The TCB's units and origin (read.ts Tcb).
pub struct Tcb {
    pub dimension: u32,
    pub master: String,
    pub sub: String,
    pub uor_per_master: f64,
    pub mm_per_master: f64,
    pub unit_known: bool,
    pub origin: Pt3,
}

/// readTcb: the units and origin from the first type 9 element. Errors are read.ts's messages.
fn read_tcb(b: &[u8], el: &Element) -> Result<Tcb, String> {
    if el.end - el.at < 1272 {
        return Err("the DGN's TCB element is too short to hold its units".into());
    }
    let at = el.at;
    let dimension = if byte(b, at + 1214) & 0x40 != 0 { 3 } else { 2 };
    let uor_per_master = vax32(b, at + 1112) as f64 * vax32(b, at + 1116) as f64;
    if !(uor_per_master > 0.0) {
        return Err("the DGN's TCB gives no units per master unit".into());
    }
    let name = |o: usize| -> String {
        let s: String = [byte(b, at + o), byte(b, at + o + 1)].iter().map(|&c| c as u8 as char).collect();
        s.chars().filter(|&c| c != '\0' && c != ' ').collect()
    };
    let master = name(1120);
    let sub = name(1122);
    let mm = master_mm(&master.to_ascii_lowercase());
    let origin: Pt3 = [
        vax_double(b, at + 1240) / uor_per_master,
        vax_double(b, at + 1248) / uor_per_master,
        vax_double(b, at + 1256) / uor_per_master,
    ];
    Ok(Tcb {
        dimension,
        master,
        sub,
        uor_per_master,
        mm_per_master: mm.unwrap_or(1.0),
        unit_known: mm.is_some(),
        origin,
    })
}

/// readColorTable: entries 0 to 254 follow the screen flag, entry 255 comes first.
fn read_color_table(b: &[u8], el: &Element) -> Vec<u32> {
    let mut table = vec![0u32; 256];
    for i in 0..255 {
        let o = el.at + 41 + 3 * i;
        table[i] = ((byte(b, o) << 16) | (byte(b, o + 1) << 8) | byte(b, o + 2)) as u32;
    }
    let o = el.at + 38;
    table[255] = ((byte(b, o) << 16) | (byte(b, o + 1) << 8) | byte(b, o + 2)) as u32;
    table
}

/// A cell instance's transform (read.ts Frame): matrix, origin, the scale and rotation of the matrix, and its end.
#[derive(Clone)]
pub struct Frame {
    pub m: [f64; 9],
    pub o: [f64; 3],
    pub scale: f64,
    pub angle: f64,
    pub end: f64,
}

/// A B-spline curve's element chain (read.ts's curveKids entry).
#[derive(Clone, Copy)]
struct CurveKids {
    pole: Element,
    knot: Option<Element>,
    weight: Option<Element>,
}

/// cellFrame: a cell header's frame and the byte its components stop at.
fn cell_frame(b: &[u8], el: &Element, dimension: u32) -> Frame {
    let at = el.at;
    let total_words = u16(b, at + 36) as usize;
    let end = if total_words > 0 { at + 38 + 2 * total_words } else { el.end };
    let k = 214748.3648;
    let (mut m, o): ([f64; 9], [f64; 3]) = if dimension == 3 {
        let mut m = [0.0; 9];
        for (i, v) in m.iter_mut().enumerate() {
            *v = vax32(b, at + 76 + 4 * i) as f64 / k;
        }
        (m, [vax32(b, at + 112) as f64, vax32(b, at + 116) as f64, vax32(b, at + 120) as f64])
    } else {
        let a = vax32(b, at + 68) as f64 / k;
        let bb = vax32(b, at + 72) as f64 / k;
        let c = vax32(b, at + 76) as f64 / k;
        let dd = vax32(b, at + 80) as f64 / k;
        ([a, bb, 0.0, c, dd, 0.0, 0.0, 0.0, 1.0], [vax32(b, at + 84) as f64, vax32(b, at + 88) as f64, 0.0])
    };
    let det2 = m[0] * m[4] - m[1] * m[3];
    if det2.abs() < 1e-9 {
        m = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    }
    Frame {
        m,
        o,
        scale: (m[0] * m[4] - m[1] * m[3]).abs().sqrt(),
        angle: js::atan2(m[3], m[0]),
        end: (end as f64).max(el.end as f64),
    }
}

/// The DXF style of an element (read.ts Drawer.styleOf), as a value.
struct Ctx {
    tcb: Tcb,
    colors: Vec<u32>,
    level_symbology: Option<LevelSymbology>,
}

/// One drawing's output: the entities, meshes and skipped counts, in read.ts's order.
struct Drawer {
    entities: Vec<Placed<Value>>,
    meshes: Vec<Value>,
    skipped: Vec<(String, f64)>,
    names: Names,
    /// each entity's line style (1 to 7 for a dashed line, 0 for none), in the entities' order
    line_styles: Vec<u8>,
}

/// One flag per byte offset of the file, as bits (a Vec<bool> is a byte an offset).
struct Flags(Vec<u64>);

impl Flags {
    fn new(n: usize) -> Flags {
        Flags(vec![0; n / 64 + 1])
    }

    fn set(&mut self, i: usize) {
        self.0[i >> 6] |= 1 << (i & 63);
    }

    fn get(&self, i: usize) -> bool {
        (self.0[i >> 6] >> (i & 63)) & 1 == 1
    }
}

/// The entity type and layer names, shared: one allocation per distinct name, not one per entity.
#[derive(Default)]
struct Names {
    kinds: Vec<(&'static str, Rc<str>)>,
    levels: Vec<Option<Rc<str>>>,
}

impl Names {
    fn kind(&mut self, ty: &'static str) -> Rc<str> {
        // a type's name is the same literal each time, so the pointer usually answers; the text decides otherwise
        if let Some((_, r)) = self.kinds.iter().find(|(s, _)| s.len() == ty.len() && (s.as_ptr() == ty.as_ptr() || *s == ty)) {
            return r.clone();
        }
        let r: Rc<str> = Rc::from(ty);
        self.kinds.push((ty, r.clone()));
        r
    }

    fn level(&mut self, level: u32) -> Rc<str> {
        let i = level as usize;
        if i >= 1 << 16 {
            return Rc::from(format!("Level {level}"));
        }
        if self.levels.len() <= i {
            self.levels.resize(i + 1, None);
        }
        self.levels[i].get_or_insert_with(|| Rc::from(format!("Level {level}"))).clone()
    }
}

impl Drawer {
    fn skip(&mut self, name: &str) {
        self.skip_n(name, 1);
    }

    /// `skip` n times; a zero count leaves no key, as a loop that never runs does not.
    fn skip_n(&mut self, name: &str, n: usize) {
        if n == 0 {
            return;
        }
        match self.skipped.iter_mut().find(|(k, _)| k == name) {
            Some((_, c)) => *c += n as f64,
            None => self.skipped.push((name.to_string(), n as f64)),
        }
    }
}

/// An element's style as read.ts gives it: its colour index, weight bits and line style (0 to 7), level symbology applied.
fn style_parts(ctx: &Ctx, b: &[u8], el: &Element) -> (usize, u32, u32) {
    let mut color_index = byte(b, el.at + 35) as usize;
    let mut weight_bits = byte(b, el.at + 34) >> 3;
    let mut style_bits = byte(b, el.at + 34) & 7;
    let level_word = match &ctx.level_symbology {
        Some(ls) if (el.level as usize) < 64 => ls.words[el.level as usize] as u32,
        _ => 0,
    };
    if let Some(ls) = &ctx.level_symbology {
        if level_word != 0 {
            let use_ = components_of(ls.flags as f64);
            let lw = symbology_of_word(level_word as f64);
            if use_.colour {
                color_index = lw.colour as usize;
            }
            if use_.weight {
                weight_bits = lw.weight as u32;
            }
            if use_.style {
                style_bits = lw.style as u32;
            }
        }
    }
    (color_index, weight_bits, style_bits)
}

/// The style read.ts gives an element, with its line type (a dash pattern) as an object.
fn style_of(ctx: &Ctx, b: &[u8], el: &Element) -> Value {
    let (color_index, weight_bits, style_bits) = style_parts(ctx, b, el);
    let dashes = STYLE_DASHES[style_bits as usize];
    let line_type = if dashes.is_empty() {
        Value::Null
    } else {
        Value::from(Obj::new().set("name", format!("DGN style {style_bits}")).set("dashes", Value::Nums(dashes.to_vec())))
    };
    Value::from(
        Obj::new()
            .set("color", ctx.colors[color_index] as f64)
            .set("weight", (weight_bits as f64 + 1.0) * 0.15)
            .set("lineType", line_type),
    )
}

/// The style of a flat entity: as style_of, but its lineType is null (the flat form has none), and the line style (0 when
/// the line is solid) goes beside the entities, so the TypeScript puts the dash pattern back (index.ts).
fn flat_style_of(ctx: &Ctx, b: &[u8], el: &Element) -> (Value, u8) {
    let (color_index, weight_bits, style_bits) = style_parts(ctx, b, el);
    // the keys in the order style_of gives them, built as pairs (no key search per put)
    let style = Value::Obj(vec![
        (Key::Static("color"), Value::Num(ctx.colors[color_index] as f64)),
        (Key::Static("weight"), Value::Num((weight_bits as f64 + 1.0) * 0.15)),
        (Key::Static("lineType"), Value::Null),
    ]);
    let dash = if STYLE_DASHES[style_bits as usize].is_empty() { 0 } else { style_bits as u8 };
    (style, dash)
}

/// A point in UORs to master units: each cell frame (innermost first), then the TCB's scale and origin (read.ts master).
fn master(ctx: &Ctx, frame: &[Frame], x: f64, y: f64, z: f64) -> Pt3 {
    let mut p: Pt3 = [x, y, z];
    for f in frame.iter().rev() {
        let m = &f.m;
        p = [
            m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + f.o[0],
            m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + f.o[1],
            m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + f.o[2],
        ];
    }
    let u = ctx.tcb.uor_per_master;
    let o = ctx.tcb.origin;
    [p[0] / u - o[0], p[1] / u - o[1], p[2] / u - o[2]]
}

/// A length in UORs to master units, through the cells' scale (read.ts length).
fn length(ctx: &Ctx, frame: &[Frame], uor: f64) -> f64 {
    let mut s = 1.0;
    for f in frame {
        s *= f.scale;
    }
    (uor * s) / ctx.tcb.uor_per_master
}

/// An angle in degrees, through the cells' rotations (read.ts angle).
fn angle(frame: &[Frame], degrees: f64) -> f64 {
    let mut a = degrees;
    for f in frame {
        a += (f.angle * 180.0) / std::f64::consts::PI;
    }
    a
}

/// A point's x and y (the z is dropped, as the shapes read.ts draws take it).
fn pt(p: Pt3) -> Pt {
    Pt { x: p[0], y: p[1] }
}

/// The drawer's output for one element: the entity read.ts's push makes (its type, layer, shape and style, in that order).
fn push(ctx: &Ctx, b: &[u8], out: &mut Drawer, el: &Element, shape: DxfShape, ty: &'static str) {
    let kind = out.names.kind(ty);
    let layer = out.names.level(el.level);
    let (style, dash) = flat_style_of(ctx, b, el);
    out.entities.push(Placed { kind, layer, shape, style, ids: Ids::default(), attribute: None });
    out.line_styles.push(dash);
}

/// readPoints: the points of `count` records from `first`, cut where the element ends.
fn read_points(b: &[u8], el: &Element, first: usize, count: usize, dimension: u32) -> Vec<Pt3> {
    let size = dimension as usize * 4;
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let o = el.at + first + i * size;
        if o + size > el.end {
            break;
        }
        let x = vax32(b, o) as f64;
        let y = vax32(b, o + 4) as f64;
        let z = if dimension == 3 { vax32(b, o + 8) as f64 } else { 0.0 };
        out.push([x, y, z]);
    }
    out
}

/// deltaArea: the start of an attribute A9 51's sub-UOR deltas, or None.
fn delta_area(b: &[u8], el: &Element) -> Option<usize> {
    if u16(b, el.at + 32) & 0x0800 == 0 {
        return None;
    }
    let attr_start = el.at + 2 * u16(b, el.at + 30) as usize + 32;
    let mut i = attr_start;
    while i + 3 < el.end {
        if byte(b, i) == 0xa9 && byte(b, i + 1) == 0x51 {
            let length = (byte(b, i + 2) | (byte(b, i + 3) << 8)) as usize * 2;
            return if length > 0 { Some(i + 6) } else { None };
        }
        i += 1;
    }
    None
}

/// applyDeltas: each point moved by its 16-bit sub-UOR offset, in 1/32767 of a UOR.
fn apply_deltas(b: &[u8], el: &Element, points: &mut [Pt3], start: Option<usize>) {
    let Some(start) = start else { return };
    for (i, p) in points.iter_mut().enumerate() {
        let o = start + i * 4;
        if o + 4 > el.end {
            break;
        }
        let dx = ((byte(b, o) | (byte(b, o + 1) << 8)) as u16 as i16) as f64;
        let dy = ((byte(b, o + 2) | (byte(b, o + 3) << 8)) as u16 as i16) as f64;
        p[0] += dx / 32767.0;
        p[1] += dy / 32767.0;
    }
}

/// The text of a type 17 element (read.ts drawText).
fn draw_text(ctx: &Ctx, frame: &[Frame], out: &mut Drawer, b: &[u8], el: &Element, origin_at: usize, text_at: usize, count: usize, rotation: f64, three_d: bool) {
    let height_uor = vax32(b, el.at + 42) as f64;
    if byte(b, el.at + text_at) == 0xff && byte(b, el.at + text_at + 1) == 0xfd {
        out.skip("TEXT (double-byte)");
        return;
    }
    let mut text = String::new();
    for i in 0..count {
        let c = byte(b, el.at + text_at + i);
        if c == 0 {
            break;
        }
        text.push(c as u8 as char);
    }
    let origin = master(
        ctx,
        frame,
        vax32(b, el.at + origin_at) as f64,
        vax32(b, el.at + origin_at + 4) as f64,
        if three_d { vax32(b, el.at + origin_at + 8) as f64 } else { 0.0 },
    );
    let height = length(ctx, frame, (height_uor * 6.0) / 1000.0);
    let shape = DxfShape::Text {
        at: pt(origin),
        text,
        height: height.abs(),
        rotation: angle(frame, rotation),
        h_align: 1.0,
        v_align: 5.0,
        font: None,
        width_factor: None,
        oblique: None,
    };
    push(ctx, b, out, el, shape, "TEXT");
}

/// drawElement: the element's shapes for the types read.ts draws here (lines, shapes, curves, ellipses, text).
fn draw_element(ctx: &Ctx, out: &mut Drawer, b: &[u8], el: &Element, frame: &[Frame], dimension: u32) {
    let through = |raw: &[Pt3]| -> Vec<Pt3> { raw.iter().map(|r| master(ctx, frame, r[0], r[1], r[2])).collect() };
    match el.ty {
        3 => {
            let mut pts = read_points(b, el, 36, 2, dimension);
            if pts.len() < 2 {
                out.skip("LINE (short)");
                return;
            }
            apply_deltas(b, el, &mut pts, delta_area(b, el));
            let w = through(&pts);
            let shape = DxfShape::Line { a: pt(w[0]), b: pt(w[1]), z: None };
            push(ctx, b, out, el, shape, "LINE");
        }
        4 | 6 | 11 | 21 | 22 => {
            let count = u16(b, el.at + 36) as usize;
            let mut pts = read_points(b, el, 38, count, dimension);
            if pts.len() < if el.ty == 22 { 1 } else { 2 } {
                out.skip(&format!("type {} (short)", el.ty));
                return;
            }
            apply_deltas(b, el, &mut pts, delta_area(b, el));
            let world = through(&pts);
            let name = match el.ty {
                4 => "LINE STRING",
                6 => "SHAPE",
                11 => "CURVE",
                21 => "BSPLINE POLE",
                _ => "POINT STRING",
            };
            if el.ty == 22 {
                for p in &world {
                    let shape = DxfShape::Point { at: pt(*p), z: None };
                    push(ctx, b, out, el, shape, "POINT STRING");
                }
                return;
            }
            if el.ty == 6 && dimension == 3 {
                let zs: Vec<f64> = world.iter().map(|p| p[2]).collect();
                if js::max_of(&zs) - js::min_of(&zs) > 1e-9 && world.len() >= 3 {
                    let face: Vec<f64> = world.iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
                    out.meshes.push(Value::from(
                        Obj::new()
                            .set("type", name)
                            .set("layer", format!("Level {}", el.level))
                            .set("style", style_of(ctx, b, el))
                            .set("faces", Value::Arr(vec![Value::Nums(face)])),
                    ));
                    return;
                }
            }
            let shape = DxfShape::Polyline { points: world.iter().map(|p| pt(*p)).collect(), closed: el.ty == 6, z: None };
            push(ctx, b, out, el, shape, name);
        }
        15 | 16 => {
            let is_arc = el.ty == 16;
            let need = if dimension == 3 { if is_arc { 100 } else { 92 } } else if is_arc { 80 } else { 72 };
            if el.end - el.at < need {
                out.skip(&format!("type {} (short)", el.ty));
                return;
            }
            let start_deg = if is_arc { vax32(b, el.at + 36) as f64 / 360000.0 } else { 0.0 };
            let mut sweep_deg = 360.0;
            if is_arc {
                let negative = byte(b, el.at + 41) & 0x80 != 0;
                let mag: i32 = ((byte(b, el.at + 40) as i32) << 16) | (((byte(b, el.at + 41) & 0x7f) as i32) << 24) | (byte(b, el.at + 42) as i32) | ((byte(b, el.at + 43) as i32) << 8);
                let raw = if negative { -(mag as f64) } else { mag as f64 };
                sweep_deg = if raw == 0.0 { 360.0 } else { raw / 360000.0 };
            }
            let primary_at = if is_arc { 44 } else { 36 };
            let secondary_at = if is_arc { 52 } else { 44 };
            let rx_u = vax_double(b, el.at + primary_at);
            let ry_u = vax_double(b, el.at + secondary_at);
            let (cx, cy, cz, planar, tilt): (f64, f64, f64, Option<f64>, Option<[f64; 9]>);
            if dimension == 2 {
                planar = Some(vax32(b, el.at + if is_arc { 60 } else { 52 }) as f64 / 360000.0);
                let origin_at = if is_arc { 64 } else { 56 };
                cx = vax_double(b, el.at + origin_at);
                cy = vax_double(b, el.at + origin_at + 8);
                cz = 0.0;
                tilt = None;
            } else {
                let q = quat_at(b, el.at + if is_arc { 60 } else { 52 });
                planar = planar_turn(q);
                tilt = if planar.is_none() { Some(quat_matrix(q)) } else { None };
                let origin_at = if is_arc { 76 } else { 68 };
                cx = vax_double(b, el.at + origin_at);
                cy = vax_double(b, el.at + origin_at + 8);
                cz = vax_double(b, el.at + origin_at + 16);
            }
            if planar == Some(0.0) && frame.is_empty() && tilt.is_none() {
                let c = master(ctx, frame, cx, cy, cz);
                let r = rx_u / ctx.tcb.uor_per_master;
                let r_y = ry_u / ctx.tcb.uor_per_master;
                let sweep = if sweep_deg < 0.0 { -sweep_deg } else { sweep_deg };
                let start = if sweep_deg < 0.0 { start_deg + sweep_deg } else { start_deg };
                let radius_y = if (r_y - r).abs() > 1e-12 { Some(r_y) } else { None };
                let shape = DxfShape::Arc {
                    center: pt(c),
                    radius: r,
                    radius_y,
                    start_angle: js::rem(js::rem(start, 360.0) + 360.0, 360.0),
                    sweep_angle: sweep,
                };
                push(ctx, b, out, el, shape, if is_arc { "ARC" } else { "ELLIPSE" });
                return;
            }
            let turns = sweep_deg.abs() / 360.0;
            let steps = js::max(8.0, (turns * SEGMENTS_PER_TURN).ceil()) as usize;
            let rot = (planar.unwrap_or(0.0) * std::f64::consts::PI) / 180.0;
            let mut pts: Vec<Pt> = Vec::new();
            for i in 0..=steps {
                let t = ((start_deg + (sweep_deg * i as f64) / steps as f64) * std::f64::consts::PI) / 180.0;
                let ex = rx_u * js::cos(t);
                let ey = ry_u * js::sin(t);
                let (x, y, z) = match &tilt {
                    Some(tl) => (
                        cx + tl[0] * ex + tl[1] * ey,
                        cy + tl[3] * ex + tl[4] * ey,
                        cz + tl[6] * ex + tl[7] * ey,
                    ),
                    None => (
                        cx + ex * js::cos(rot) - ey * js::sin(rot),
                        cy + ex * js::sin(rot) + ey * js::cos(rot),
                        cz,
                    ),
                };
                let p = master(ctx, frame, x, y, z);
                pts.push(pt(p));
            }
            if !is_arc {
                pts.pop();
            }
            let shape = DxfShape::Polyline { points: pts, closed: !is_arc, z: None };
            push(ctx, b, out, el, shape, if is_arc { "ARC" } else { "ELLIPSE" });
        }
        17 => {
            if dimension == 3 {
                let count = byte(b, el.at + 74) as usize;
                if el.end - el.at < 76 + count {
                    out.skip("TEXT (short)");
                    return;
                }
                let turn = planar_turn(quat_at(b, el.at + 46)).unwrap_or(0.0);
                draw_text(ctx, frame, out, b, el, 62, 76, count, turn, true);
                return;
            }
            let count = byte(b, el.at + 58) as usize;
            if el.end - el.at < 60 + count {
                out.skip("TEXT (short)");
                return;
            }
            let rotation = vax32(b, el.at + 46) as f64 / 360000.0;
            draw_text(ctx, frame, out, b, el, 50, 60, count, rotation, false);
        }
        ty => out.skip(&format!("type {ty}")),
    }
}

/// The reader state for one file: the element walk, its chains and shared definitions, and the drawer's output.
struct Reader<'a> {
    b: &'a [u8],
    dimension: u32,
    ctx: Ctx,
    chained: Flags,
    owned: Flags,
    curve_kids: FastMap<usize, CurveKids>,
    surface_kids: FastMap<usize, Vec<Element>>,
    shared_defs: FastMap<String, Vec<Element>>,
    out: Drawer,
}

impl<'a> Reader<'a> {
    /// drawSequence: the elements in order, with the cell frames they sit in; an instance draws its definition in a frame of its own.
    fn draw_sequence(&mut self, list: &[Element], start: &[Frame], depth: usize, top: bool) {
        let mut cells: Vec<Frame> = start.to_vec();
        let b = self.b;
        for el in list {
            if el.deleted {
                continue;
            }
            cells.retain(|c| c.end > el.at as f64);
            if self.chained.get(el.at) {
                continue;
            }
            if top && self.owned.get(el.at) {
                continue;
            }
            if el.ty == 34 {
                continue;
            }
            if el.ty == 24 {
                let kids = self.surface_kids.get(&el.at).cloned().unwrap_or_default();
                let surface = match read_bspline_surface(b, el, &kids, self.dimension as usize) {
                    Ok(s) => s,
                    Err(reason) => {
                        self.out.skip(&format!("B-spline surface ({reason})"));
                        continue;
                    }
                };
                let spans = (surface.poles[0].len() - surface.degree_u) * (surface.poles.len() - surface.degree_v);
                let mesh = match mesh_surface(&surface, if spans > 100 { 2 } else { 4 }) {
                    Ok(m) => m,
                    Err(reason) => {
                        self.out.skip(&format!("B-spline surface ({reason})"));
                        continue;
                    }
                };
                let faces: Vec<Value> = mesh
                    .polygons
                    .iter()
                    .map(|poly| {
                        let flat: Vec<f64> = poly
                            .iter()
                            .flat_map(|p| {
                                let w = master(&self.ctx, &cells, p[0], p[1], p[2]);
                                [w[0], w[1], w[2]]
                            })
                            .collect();
                        Value::Nums(flat)
                    })
                    .collect();
                if !faces.is_empty() {
                    let mesh_value = Value::from(
                        Obj::new()
                            .set("type", "B-SPLINE SURFACE")
                            .set("layer", format!("Level {}", el.level))
                            .set("style", style_of(&self.ctx, b, el))
                            .set("faces", Value::Arr(faces)),
                    );
                    self.out.meshes.push(mesh_value);
                }
                continue;
            }
            if el.ty == 35 {
                let placed = shared_placement(b, el, self.dimension).unwrap_or_else(|_| unreachable_placement());
                let kids = match self.shared_defs.get(&placed.name) {
                    Some(k) => k.clone(),
                    None => {
                        self.out.skip("shared cell (no definition)");
                        continue;
                    }
                };
                if depth >= 8 {
                    self.out.skip("shared cell (nested too deep)");
                    continue;
                }
                let mut m = [0.0f64; 9];
                m.copy_from_slice(&placed.m[..9]);
                let det = m[0] * m[4] - m[1] * m[3];
                if det.abs() < 1e-9 {
                    m = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
                }
                let frame = Frame {
                    m,
                    o: [placed.o[0], placed.o[1], placed.o[2]],
                    scale: (m[0] * m[4] - m[1] * m[3]).abs().sqrt(),
                    angle: js::atan2(m[3], m[0]),
                    end: f64::INFINITY,
                };
                let mut nested = cells.clone();
                nested.push(frame);
                self.draw_sequence(&kids, &nested, depth + 1, false);
                continue;
            }
            if el.ty == 27 {
                let kids = match self.curve_kids.get(&el.at) {
                    Some(k) => *k,
                    None => {
                        self.out.skip("B-spline curve (no pole element)");
                        continue;
                    }
                };
                let k = Kids { pole: &kids.pole, knot: kids.knot.as_ref(), weight: kids.weight.as_ref() };
                let curve: Curve = match read_bspline_curve(b, el, &k, self.dimension as usize) {
                    Ok(c) => c,
                    Err(reason) => {
                        self.out.skip(&format!("B-spline curve ({reason})"));
                        continue;
                    }
                };
                let world: Vec<Pt3> = sample_bspline(&curve)
                    .iter()
                    .map(|r| master(&self.ctx, &cells, r[0], r[1], r.get(2).copied().unwrap_or(0.0)))
                    .collect();
                let shape = DxfShape::Polyline { points: world.iter().map(|p| pt(*p)).collect(), closed: curve.closed, z: None };
                push(&self.ctx, b, &mut self.out, el, shape, "B-SPLINE CURVE");
                continue;
            }
            if el.ty == 2 {
                if self.dimension == 3 && el.end - el.at < 124 {
                    self.out.skip("type 2 (short)");
                    continue;
                }
                if self.dimension == 2 && el.end - el.at < 92 {
                    self.out.skip("type 2 (short)");
                    continue;
                }
                cells.push(cell_frame(b, el, self.dimension));
                continue;
            }
            if [0, 1, 5, 7, 8, 9, 10, 12, 14, 18, 19, 37, 66].contains(&el.ty) {
                continue;
            }
            draw_element(&self.ctx, &mut self.out, b, el, &cells, self.dimension);
        }
    }
}

/// A placement that never reaches the drawing: sharedPlacement does not fail (its origin reads zero past the end).
fn unreachable_placement() -> crate::cells::Placement {
    crate::cells::Placement { name: String::new(), m: vec![1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], o: vec![0.0, 0.0, 0.0] }
}

/// A V8 file (an OLE compound file) is refused here: readDgnV8 reads it.
fn is_v8(bytes: &[u8]) -> bool {
    rodeo_codecs::cfb::is_compound_file(bytes)
}

/// parseDgn: the drawing as read.ts's DxfDrawing without hiddenLayers and xrefs (index.ts adds them).
pub fn parse_dgn(b: &[u8]) -> Result<Value, String> {
    if is_v8(b) {
        return Err(V8_MESSAGE.into());
    }
    let elements = scan(b);
    let tcb_el = *elements
        .iter()
        .find(|e| e.ty == 9 && !e.deleted)
        .ok_or("not a MicroStation V7 DGN: no TCB (type 9) element was found")?;
    let tcb = read_tcb(b, &tcb_el)?;
    let mut colors: Vec<u32> = DEFAULT_COLORS.to_vec();
    for e in &elements {
        if e.ty == 5 && e.level == 1 && !e.deleted && e.end - e.at >= 806 {
            colors = read_color_table(b, e);
        }
    }
    let frame = ViewFrame { dimension: tcb.dimension, uor_per_master: tcb.uor_per_master, origin: tcb.origin };
    let names = view_names_of(b, &elements);
    let tcb_views = tcb_views_of(b, tcb_el.at, tcb_el.end, &frame, &names);
    let used: BTreeSet<u32> = elements.iter().filter(|e| !e.deleted && e.ty != 9 && e.ty != 5).map(|e| e.level).collect();
    let views = mesh_views_of(&tcb_views, tcb.mm_per_master, &used);
    let shown_flags: Vec<f64> = tcb_views.iter().filter(|v| v.on && showable_view(v)).map(|v| v.flags).collect();
    let symbology = if level_symbology_on(&shown_flags) { level_symbology_of(b, &elements) } else { None };

    let mut curve_kids: FastMap<usize, CurveKids> = FastMap::default();
    let mut chained = Flags::new(b.len() + 1);
    let n = elements.len();
    for i in 0..n {
        let header = elements[i];
        if header.ty != 27 || header.deleted {
            continue;
        }
        let mut knot: Option<Element> = None;
        let mut pole: Option<Element> = None;
        let mut weight: Option<Element> = None;
        let mut members: Vec<Element> = Vec::new();
        let mut j = i + 1;
        while j < n && elements[j].complex && !elements[j].deleted {
            let k = elements[j];
            if k.ty == 26 && knot.is_none() && pole.is_none() {
                knot = Some(k);
            } else if k.ty == 21 && pole.is_none() {
                pole = Some(k);
            } else if k.ty == 28 && pole.is_some() && weight.is_none() {
                weight = Some(k);
            } else {
                break;
            }
            members.push(k);
            j += 1;
        }
        let Some(pole) = pole else { continue };
        curve_kids.insert(header.at, CurveKids { pole, knot, weight });
        for m in &members {
            chained.set(m.at);
        }
    }
    let mut surface_kids: FastMap<usize, Vec<Element>> = FastMap::default();
    for i in 0..n {
        let header = elements[i];
        if header.ty != 24 {
            continue;
        }
        let end = surface_chain_end(b, &header);
        let mut kids: Vec<Element> = Vec::new();
        let mut j = i + 1;
        while j < n && elements[j].at < end {
            kids.push(elements[j]);
            chained.set(elements[j].at);
            j += 1;
        }
        surface_kids.insert(header.at, kids);
    }
    let mut shared_defs: FastMap<String, Vec<Element>> = FastMap::default();
    let mut owned = Flags::new(b.len() + 1);
    for i in 0..n {
        let el = elements[i];
        if el.ty != 34 || el.deleted {
            continue;
        }
        let end = shared_definition_end(b, &el);
        let mut kids: Vec<Element> = Vec::new();
        let mut j = i + 1;
        while j < n && elements[j].at < end {
            kids.push(elements[j]);
            owned.set(elements[j].at);
            j += 1;
        }
        let name = shared_name(b, &el);
        shared_defs.entry(name).or_insert(kids);
    }

    let ctx = Ctx {
        tcb,
        colors,
        level_symbology: symbology,
    };
    let dimension = ctx.tcb.dimension;
    let mut reader = Reader {
        b,
        dimension,
        ctx,
        chained,
        owned,
        curve_kids,
        surface_kids,
        shared_defs,
        out: Drawer { entities: Vec::new(), meshes: Vec::new(), skipped: Vec::new(), names: Names::default(), line_styles: Vec::new() },
    };
    reader.draw_sequence(&elements, &[], 0, true);
    // reference attachments are counted, not made xrefs (read.ts)
    let mut attachments = 0usize;
    let mut damaged = 0usize;
    for el in &elements {
        if el.deleted {
            continue;
        }
        let is_attachment = (el.ty == 5 && el.level == 9) || (el.ty == 66 && el.level == 5);
        if !is_attachment {
            continue;
        }
        if el.end < el.at + 36 + 458 {
            damaged += 1;
        } else {
            attachments += 1;
        }
    }
    reader.out.skip_n("DGN reference attachment", attachments);
    reader.out.skip_n("DGN reference attachment (short)", damaged);

    let skipped = skipped_value(&reader.out.skipped);
    Ok(Value::from(
        Obj::new()
            .set("entities", entities_flat(reader.out.entities))
            .set("lineStyles", Value::Bytes(reader.out.line_styles))
            .set("meshes", Value::Arr(reader.out.meshes))
            .set("solids", Value::Arr(Vec::new()))
            .set("skipped", skipped)
            .set("mmPerUnit", reader.ctx.tcb.mm_per_master)
            .set("views", Value::Arr(views)),
    ))
}

fn skipped_value(skipped: &[(String, f64)]) -> Obj {
    let mut o = Obj::new();
    for (k, v) in skipped {
        o.put(k.clone(), *v);
    }
    o
}

/// inspectDgn: the header facts and the element counts, as read.ts's DgnInfo.
pub fn inspect_dgn(b: &[u8]) -> Result<Value, String> {
    if is_v8(b) {
        return Err(V8_MESSAGE.into());
    }
    let elements = scan(b);
    let tcb_el = *elements
        .iter()
        .find(|e| e.ty == 9 && !e.deleted)
        .ok_or("not a MicroStation V7 DGN: no TCB (type 9) element was found")?;
    let tcb = read_tcb(b, &tcb_el)?;
    let mut counts: Vec<(u32, f64)> = Vec::new();
    let mut own_colour_table = false;
    for e in &elements {
        match counts.iter_mut().find(|(t, _)| *t == e.ty) {
            Some((_, c)) => *c += 1.0,
            None => counts.push((e.ty, 1.0)),
        }
        if e.ty == 5 && e.level == 1 && !e.deleted && e.end - e.at >= 806 {
            own_colour_table = true;
        }
    }
    let mut count_obj = Obj::new();
    for (t, c) in counts {
        count_obj.put(t.to_string(), c);
    }
    Ok(Value::from(
        Obj::new()
            .set("version", "V7")
            .set("dimension", tcb.dimension as f64)
            .set("masterUnit", tcb.master.as_str())
            .set("subUnit", tcb.sub.as_str())
            .set("uorPerMaster", tcb.uor_per_master)
            .set("mmPerMaster", tcb.mm_per_master)
            .set("unitKnown", tcb.unit_known)
            .set("ownColorTable", own_colour_table)
            .set("elementCount", elements.len() as f64)
            .set("countByType", count_obj),
    ))
}
