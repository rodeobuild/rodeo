//! read.ts's meshesOf and what it calls (readModel, lightOf, frameOf, sigOf, symbolFor and the rest): the meshes of an
//! FBX file's objects, placed by the transforms of the models they hang from, one part per material, with textures,
//! lights, lines and (for files that repeat models or carry curves) the tree of symbols and instances. It follows
//! read.ts's order of calls, since a cyclic parent chain makes a frame depend on the depth it was first worked out at.

use crate::jsx::atob;
use crate::math::{apply_rows, chain, cross, det3, dot, euler, inv_affine, key, linear_of, mul4, neg, scale_of, transpose3, translate, I4, M4, V3};
use crate::nurbs::{tessellate_curve, tessellate_surface, Polyline, Tessellation};
use crate::records::{as_text, number_of, string_of, string_or_empty, to_number_t, Node, Prop};
use crate::texture::{uv_to_texture_map, Placement, UvMap};
use rodeo_format::{js, Obj, Value};
use rodeo_subdiv::{smooth_levels, subdivide, Mesh, SMOOTH_MAX_FACES};
use std::collections::{HashMap, HashSet};

/// read.ts's HIDDEN_TAG: the class a hidden model's parts come in under.
pub const HIDDEN_TAG: &str = "Hidden in the file";
/// The deepest chain of models followed when working out where one sits.
const MAX_DEPTH: usize = 64;

/// A part of a model: its name, its faces held flat as format's flatFaces.ts holds them (every corner's x, y, z one face
/// after another in `xyz`, where each face starts in `starts`; a face may have any run of corners as FBX gives them),
/// its tag, colour, opacity, texture and texture coordinates (flat too, with `uv_starts` where each face's begin). An
/// entry the file's index runs past reads as undefined in the TypeScript, which flatFaces makes NaN: NaN is stored here.
pub struct Part {
    pub name: String,
    pub xyz: Vec<f64>,
    pub starts: Vec<u32>,
    pub tag: Option<&'static str>,
    pub color: Option<[f64; 3]>,
    pub opacity: Option<f64>,
    pub texture: Option<usize>,
    pub uvs: Option<Vec<f64>>,
    pub uv_starts: Vec<u32>,
}

/// A line of the tree: its points (x, y, z each), whether it closes and its tag.
pub struct Line {
    pub points: Vec<f64>,
    pub closed: bool,
    pub tag: Option<&'static str>,
}

/// A light: its kind, name, whether it is on, its brightness, position, direction, colour and cone (spread, beam).
pub struct Light {
    pub kind: &'static str,
    pub name: String,
    pub on: bool,
    pub brightness: f64,
    pub at: V3,
    pub direction: Option<V3>,
    pub color: V3,
    pub cone: Option<(f64, f64)>,
    pub tag: Option<&'static str>,
}

/// A picture of a texture: its name, image, type and size (in the tiles of the drawing).
pub struct Texture {
    pub name: String,
    pub image: Vec<u8>,
    pub mime: &'static str,
    pub size: f64,
}

/// An instance of a symbol: which symbol, its placement (12 numbers) and its name when it has one of its own.
pub struct Instance {
    pub symbol: usize,
    pub matrix: [f64; 12],
    pub name: Option<String>,
}

/// A symbol's content: its parts, its lines and its instances.
pub struct Content {
    pub parts: Vec<Part>,
    pub lines: Vec<Line>,
    pub instances: Vec<Instance>,
}

/// A symbol: its name and content.
pub struct Symbol {
    pub name: String,
    pub content: Content,
}

/// A model's frame: its world transform, its world transform without its scale, the scale it passes on and the
/// frame whose scale it takes (FBX's InheritType).
#[derive(Clone, Copy)]
struct Frame {
    world: M4,
    unscaled: M4,
    inherit: V3,
    scale_from: Option<usize>,
}

/// The output axes: the rows that turn the file's numbers to right, up and front, whether y is up, the handedness and
/// the millimetres each unit is.
#[derive(Clone, Copy)]
struct Axes {
    handed: f64,
    mm: f64,
    yup: bool,
}

/// What one symbol collects while it is made.
struct SymCtx {
    sig: String,
    parts: Vec<Part>,
    lines: Vec<Line>,
    instances: Vec<Instance>,
}

/// A Texture record's UV reader for one geometry layer: its values and how they are referenced.
struct UvLayer {
    values: Option<Vec<f64>>,
    map: String,
    reference: String,
    index: Option<Vec<f64>>,
}

/// A Properties70 map: each property's name to the values after its type, label and flags.
type P70<'a> = HashMap<&'a str, &'a [Prop]>;

fn props70(n: Option<&Node>) -> P70<'_> {
    let mut out: P70 = HashMap::new();
    let Some(n) = n else { return out };
    if let Some(p70) = pick(&n.children, "Properties70") {
        for p in &p70.children {
            if p.name == "P" {
                if let Some(Prop::Str(name)) = p.props.first() {
                    out.insert(name.as_str(), p.props.get(4..).unwrap_or(&[]));
                }
            }
        }
    }
    if let Some(p60) = pick(&n.children, "Properties60") {
        for p in &p60.children {
            if p.name == "Property" {
                if let Some(Prop::Str(name)) = p.props.first() {
                    if !out.contains_key(name.as_str()) {
                        out.insert(name.as_str(), p.props.get(3..).unwrap_or(&[]));
                    }
                }
            }
        }
    }
    out
}

/// The first value of a Properties70 entry.
fn get1<'p>(p: &'p P70, name: &str) -> Option<&'p Prop> {
    p.get(name).and_then(|v| v.first())
}

/// read.ts's scalar: a number property (toNumber), else the fallback.
fn scalar(p: &P70, name: &str, fallback: f64) -> f64 {
    to_number_t(get1(p, name)).unwrap_or(fallback)
}

fn integer(p: &P70, name: &str, fallback: f64) -> f64 {
    js::round(scalar(p, name, fallback))
}

/// read.ts's vec: three number properties, else the fallback (each component falls back on its own).
fn vec3(p: &P70, name: &str, fallback: V3) -> V3 {
    match p.get(name) {
        Some(v) if v.len() >= 3 => [to_number_t(v.first()).unwrap_or(fallback[0]), to_number_t(v.get(1)).unwrap_or(fallback[1]), to_number_t(v.get(2)).unwrap_or(fallback[2])],
        _ => fallback,
    }
}

/// The first child record of a name.
fn pick<'n>(list: &'n [Node], name: &str) -> Option<&'n Node> {
    list.iter().find(|n| n.name == name)
}

/// A record's id (its first property) as text, for matching connections.
fn id_of(n: &Node) -> String {
    string_of(n.props.first())
}

/// A model's or material's name without its class (read.ts's nameOf).
fn name_of(n: &Node) -> String {
    let raw: &str = match (n.props.first(), n.props.get(1)) {
        (Some(Prop::Str(s)), _) => s,
        (_, Some(Prop::Str(s))) => s,
        _ => "",
    };
    if let Some(nul) = raw.find('\0') {
        let t = js::trim(&raw[..nul]);
        return if t.is_empty() { "Object".into() } else { t.to_string() };
    }
    let rest = match raw.find("::") {
        Some(sep) => &raw[sep + 2..],
        None => raw,
    };
    let t = js::trim(rest);
    if t.is_empty() {
        "Object".into()
    } else {
        t.to_string()
    }
}

/// A Geometry record's class (Mesh, Line, NurbsCurve, ...): its third property from FBX 7, its second from FBX 6.
fn class_of(g: &Node) -> String {
    string_of(if matches!(g.props.first(), Some(Prop::Str(_))) { g.props.get(1) } else { g.props.get(2) })
}

fn is_curve_record(g: &Node) -> bool {
    g.name == "Geometry" && (class_of(g) == "Line" || class_of(g) == "NurbsCurve")
}

/// read.ts's edgesOf: the edges of a mesh that is only edges as polylines, None for a mesh with any other polygon.
fn edges_of(g: &Node) -> Option<Vec<Polyline>> {
    // (a mesh with faces is told apart by its first polygon, before any list is copied)
    let record = pick(&g.children, "PolygonVertexIndex")?;
    let second = match record.props.first() {
        Some(Prop::F64s(v)) => v.get(1).copied(),
        Some(Prop::I64s(v)) => v.get(1).map(|x| *x as f64),
        _ => to_number_t(record.props.get(1)),
    };
    if second.is_none_or(|v| v >= 0.0) {
        return None;
    }
    let pvi = list_of(Some(g), "PolygonVertexIndex")?;
    if pvi.len() % 2 != 0 {
        return None;
    }
    let verts = list_of(Some(g), "Vertices")?;
    let n = (verts.len() / 3) as f64;
    let good = |i: f64| i.fract() == 0.0 && i >= 0.0 && i < n;
    let mut edges = Vec::with_capacity(pvi.len() / 2);
    for pair in pvi.chunks_exact(2) {
        let (a, b) = (pair[0], -pair[1] - 1.0);
        if !(good(a) && good(b)) {
            return None;
        }
        edges.push((a as usize, b as usize));
    }
    let mut out = Vec::new();
    let mut run: Vec<usize> = Vec::new();
    let mut flush = |run: &mut Vec<usize>| {
        if run.is_empty() {
            return;
        }
        let closed = run.len() > 3 && run.first() == run.last();
        if closed {
            run.pop();
        }
        let points: Vec<f64> = run.iter().flat_map(|&i| [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]]).collect();
        if points.iter().all(|v| v.is_finite()) {
            out.push(Polyline { points, closed });
        }
        run.clear();
    };
    for (a, b) in edges {
        // a run's first edge may have been written the other way round from how the next one meets it
        if run.len() == 2 && run[1] != a && run[1] != b && (run[0] == a || run[0] == b) {
            run.reverse();
        }
        if run.last() == Some(&a) {
            run.push(b);
        } else if run.last() == Some(&b) {
            run.push(a);
        } else {
            flush(&mut run);
            run.extend([a, b]);
        }
    }
    flush(&mut run);
    Some(out)
}

/// read.ts's listOf: a child list of a record as numbers (a typed array, or one property per value).
fn list_of(n: Option<&Node>, name: &str) -> Option<Vec<f64>> {
    let rec = pick(&n?.children, name)?;
    match rec.props.first() {
        Some(Prop::F64s(v)) => return Some(v.clone()),
        Some(Prop::I64s(v)) => return Some(v.iter().map(|x| *x as f64).collect()),
        _ => {}
    }
    if !rec.props.is_empty() && rec.props.iter().all(|x| matches!(x, Prop::Num(_) | Prop::Long(_) | Prop::BigText(_))) {
        return Some(rec.props.iter().map(|x| number_of(Some(x))).collect());
    }
    None
}

fn holds_mesh(n: Option<&Node>) -> bool {
    match n {
        None => false,
        Some(n) => {
            if n.name == "Geometry" {
                class_of(n) == "Mesh"
            } else {
                n.name == "Model" && n.children.iter().any(|c| c.name == "Vertices")
            }
        }
    }
}

fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// `tex.props[...]`-style wrap mode: Number(v) of its first property, when there is one.
fn wrap_of(tex: &Node, name: &str) -> Option<f64> {
    let p = props70(Some(tex));
    get1(&p, name).map(|v| number_of(Some(v)))
}

fn axis_vector(axis: usize, sign: f64) -> V3 {
    let mut v = [0.0, 0.0, 0.0];
    v[axis] = if sign < 0.0 { -1.0 } else { 1.0 };
    v
}

const ORDERS: [&str; 6] = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX"];

/// read.ts's localOf: a model's own transform, as FBX composes it (`unscaled` leaves out the scale).
fn local_of(m: &Node, unscaled: bool) -> M4 {
    let p = props70(Some(m));
    let zero = [0.0; 3];
    let rp = vec3(&p, "RotationPivot", zero);
    let sp = vec3(&p, "ScalingPivot", zero);
    let active = integer(&p, "RotationActive", 0.0) != 0.0;
    let order = if active {
        let k = integer(&p, "RotationOrder", 0.0);
        js::index_of(k, ORDERS.len()).map(|i| ORDERS[i]).unwrap_or("XYZ")
    } else {
        "XYZ"
    };
    let scale = if unscaled { [1.0, 1.0, 1.0] } else { vec3(&p, "Lcl Scaling", [1.0, 1.0, 1.0]) };
    chain(&[
        translate(vec3(&p, "Lcl Translation", zero)),
        translate(vec3(&p, "RotationOffset", zero)),
        translate(rp),
        euler(vec3(&p, "PreRotation", zero), "XYZ"),
        euler(vec3(&p, "Lcl Rotation", zero), order),
        transpose3(&euler(vec3(&p, "PostRotation", zero), "XYZ")),
        translate(neg(rp)),
        translate(vec3(&p, "ScalingOffset", zero)),
        translate(sp),
        scale_of(scale),
        translate(neg(sp)),
    ])
}

/// read.ts's geometricOf: a model's geometric transform, which places its geometry in the model.
fn geometric_of(m: &Node) -> M4 {
    let p = props70(Some(m));
    let zero = [0.0; 3];
    chain(&[
        translate(vec3(&p, "GeometricTranslation", zero)),
        euler(vec3(&p, "GeometricRotation", zero), "XYZ"),
        scale_of(vec3(&p, "GeometricScaling", [1.0, 1.0, 1.0])),
    ])
}

/// read.ts's hiddenModel: a model's own Visibility property (0 is hidden), or its Hidden record in FBX 6.
fn hidden_model(m: &Node) -> bool {
    let p = props70(Some(m));
    if let Some(v) = get1(&p, "Visibility") {
        return to_number_t(Some(v)) == Some(0.0);
    }
    match pick(&m.children, "Hidden").and_then(|h| h.props.first()) {
        Some(Prop::Str(s)) => s == "True",
        Some(Prop::Num(n)) => *n == 1.0,
        _ => false,
    }
}

/// read.ts's opacityOf: the material's Opacity, or one minus its TransparencyFactor.
fn opacity_of(material: Option<&Node>) -> Option<f64> {
    let p = props70(material);
    if let Some(o) = to_number_t(get1(&p, "Opacity")) {
        return Some(clamp01(o));
    }
    to_number_t(get1(&p, "TransparencyFactor")).map(|t| clamp01(1.0 - t))
}

/// read.ts's colourOf: the material's diffuse colour (or the older "Diffuse"), 0..1 channels.
fn colour_of(material: Option<&Node>) -> Option<[f64; 3]> {
    let p = props70(material);
    let v = p.get("DiffuseColor").or_else(|| p.get("Diffuse"))?;
    if v.len() < 3 {
        return None;
    }
    let r = to_number_t(v.first())?;
    let g = to_number_t(v.get(1))?;
    let b = to_number_t(v.get(2))?;
    Some([clamp01(r), clamp01(g), clamp01(b)])
}

/// read.ts's pictureBytes: an embedded picture, raw bytes or base64 text in quoted strings.
fn picture_bytes(content: Option<&Node>) -> Option<Vec<u8>> {
    let props = content.map(|c| c.props.as_slice()).unwrap_or(&[]);
    if let Some(Prop::Bytes(b)) = props.first() {
        return if b.is_empty() { None } else { Some(b.clone()) };
    }
    let mut text = String::new();
    for p in props {
        if let Prop::Str(s) = p {
            text.push_str(s);
        }
    }
    let text: String = text.chars().filter(|c| !js::is_space(*c)).collect();
    if text.is_empty() {
        return None;
    }
    atob(&text)
}

/// The type of a picture from its first bytes: PNG or JPEG, the two a textured part takes.
fn picture_type(b: &[u8]) -> Option<&'static str> {
    let at = |i: usize| b.get(i).copied();
    if at(0) == Some(0x89) && at(1) == Some(0x50) && at(2) == Some(0x4e) && at(3) == Some(0x47) {
        return Some("image/png");
    }
    if at(0) == Some(0xff) && at(1) == Some(0xd8) {
        return Some("image/jpeg");
    }
    None
}

/// read.ts's texturePlacementOf: a Texture record's placement (Number of each of its values, else the defaults).
fn texture_placement(tex: Option<&Node>) -> Placement {
    let p = props70(tex);
    let v3 = |name: &str, fallback: V3| -> V3 {
        match p.get(name) {
            Some(a) if a.len() >= 3 => [number_of(a.first()), number_of(a.get(1)), number_of(a.get(2))],
            _ => fallback,
        }
    };
    Placement {
        translation: v3("Translation", [0.0, 0.0, 0.0]),
        rotation: v3("Rotation", [0.0, 0.0, 0.0]),
        scaling: v3("Scaling", [1.0, 1.0, 1.0]),
        rotation_pivot: v3("TextureRotationPivot", [0.0, 0.0, 0.0]),
        scaling_pivot: v3("TextureScalingPivot", [0.0, 0.0, 0.0]),
    }
}

/// read.ts's uvReader's reading of one corner: the layer's (u, v) for a corner (ByPolygonVertex) or a vertex (ByVertice).
fn uv_read(layer: &UvLayer, corner: f64, vertex: f64) -> [f64; 2] {
    let k = if layer.map == "ByPolygonVertex" {
        corner
    } else if layer.map == "ByVertice" || layer.map == "ByVertex" {
        vertex
    } else {
        -1.0
    };
    let Some(values) = &layer.values else { return [0.0, 0.0] };
    if k < 0.0 {
        return [0.0, 0.0];
    }
    let i = if layer.reference == "Direct" || layer.index.is_none() {
        k
    } else {
        js::at(layer.index.as_deref().unwrap_or(&[]), k).unwrap_or(0.0)
    };
    [js::at(values, 2.0 * i).unwrap_or(0.0), js::at(values, 2.0 * i + 1.0).unwrap_or(0.0)]
}

fn uv_layer(layer: &Node) -> UvLayer {
    UvLayer {
        values: list_of(Some(layer), "UV"),
        map: string_or_empty(pick(&layer.children, "MappingInformationType").and_then(|p| p.props.first())),
        reference: string_or_empty(pick(&layer.children, "ReferenceInformationType").and_then(|p| p.props.first())),
        index: list_of(Some(layer), "UVIndex"),
    }
}

/// read.ts's curvesOf: a Line's polylines, or a NURBS curve's polyline; None when it does not fit.
fn curves_of(g: &Node) -> Option<Vec<Polyline>> {
    let out: Vec<Polyline> = if class_of(g) == "Line" {
        let pts = list_of(Some(g), "Points");
        let idx = list_of(Some(g), "PointsIndex");
        let (pts, idx) = (pts?, idx?);
        if pts.len() % 3 != 0 {
            return None;
        }
        let n = (pts.len() / 3) as f64;
        let mut out = Vec::new();
        let mut run: Vec<f64> = Vec::new();
        for &v in &idx {
            let i = if v < 0.0 { -v - 1.0 } else { v };
            if !(i.is_finite() && i.trunc() == i) || i >= n {
                return None;
            }
            let i = i as usize;
            run.extend_from_slice(&[pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]]);
            if v < 0.0 {
                if run.len() >= 6 {
                    out.push(Polyline { points: std::mem::take(&mut run), closed: false });
                }
                run = Vec::new();
            }
        }
        if run.len() >= 6 {
            out.push(Polyline { points: run, closed: false });
        }
        out
    } else {
        let order = to_number_t(pick(&g.children, "Order").and_then(|o| o.props.first()));
        let form = match pick(&g.children, "Form").and_then(|f| f.props.first()) {
            Some(Prop::Str(s)) => Some(s.as_str()),
            _ => None,
        };
        let knots = list_of(Some(g), "KnotVector");
        let points = list_of(Some(g), "Points");
        let (order, form, knots, points) = (order?, form?, knots?, points?);
        vec![tessellate_curve(order, form, &knots, &points, None)?]
    };
    if out.iter().all(|p| p.points.iter().all(|x| x.is_finite())) {
        Some(out)
    } else {
        None
    }
}

/// read.ts's surfaceOf: a NURBS surface's triangles from its record's fields; None when they do not fit.
fn surface_of(g: &Node) -> Option<Tessellation> {
    let pair = |name: &str| -> Option<(f64, f64)> {
        let v = &pick(&g.children, name)?.props;
        if v.len() >= 2 {
            Some((to_number_t(v.first())?, to_number_t(v.get(1))?))
        } else {
            None
        }
    };
    let order = pair("NurbsSurfaceOrder")?;
    let dimensions = pair("Dimensions")?;
    let form = &pick(&g.children, "Form")?.props;
    if form.len() < 2 {
        return None;
    }
    let knot_u = list_of(Some(g), "KnotVectorU")?;
    let knot_v = list_of(Some(g), "KnotVectorV")?;
    let points = list_of(Some(g), "Points")?;
    let step = pair("Step");
    let f0 = string_of(form.first());
    let f1 = string_of(form.get(1));
    tessellate_surface(order, dimensions, (f0.as_str(), f1.as_str()), (knot_u.as_slice(), knot_v.as_slice()), points.as_slice(), step)
}

/// read.ts's lightOf: a Light node attribute as a light in the frame its model is placed in. Err is the reason it is
/// not read.
fn light_of(attr: &Node, frame: &M4, turn: &[V3], name: &str, visible: bool) -> Result<Light, &'static str> {
    let p = props70(Some(attr));
    let ty = integer(&p, "LightType", 0.0);
    let kind = if ty == 0.0 {
        "point"
    } else if ty == 1.0 {
        "directional"
    } else if ty == 2.0 {
        "spot"
    } else {
        return Err(if ty == 3.0 { "area light" } else { "light of unknown type" });
    };
    let c = vec3(&p, "Color", [1.0, 1.0, 1.0]);
    let col = [frame[1], frame[5], frame[9]];
    let len = js::hypot3(col[0], col[1], col[2]);
    let down: V3 = if len > 0.0 { [-col[0] / len, -col[1] / len, -col[2] / len] } else { [0.0, -1.0, 0.0] };
    let dir: V3 = [dot(turn[0], down), dot(turn[1], down), dot(turn[2], down)];
    let at = apply_rows(turn, frame);
    let intensity = js::max(0.0, scalar(&p, "Intensity", 100.0) / 100.0);
    let degrees = |v: f64| -> f64 {
        if v.is_finite() && v > 0.0 {
            (v * std::f64::consts::PI) / 180.0
        } else {
            0.0
        }
    };
    let inner = degrees(scalar(&p, "InnerAngle", scalar(&p, "HotSpot", 0.0)));
    let outer = degrees(scalar(&p, "OuterAngle", scalar(&p, "ConeAngle", scalar(&p, "Cone angle", 0.0))));
    let cast = integer(&p, "CastLight", 1.0) != 0.0;
    let _ = name;
    Ok(Light {
        kind,
        name: name.to_string(),
        on: cast && visible,
        brightness: intensity,
        at: [at[3], at[7], at[11]],
        direction: if kind != "point" && len > 0.0 { Some(dir) } else { None },
        color: [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])],
        cone: if kind == "spot" && outer > 0.0 { Some((outer, js::min(inner, outer))) } else { None },
        tag: if visible { None } else { Some(HIDDEN_TAG) },
    })
}

/// Read.ts's Reader: everything meshesOf keeps while it reads a file.
struct Reader<'a> {
    objects: &'a [Node],
    by_id: HashMap<String, &'a Node>,
    parents: HashMap<String, String>,
    skinned: HashSet<String>,
    geometry: HashMap<String, Vec<String>>,
    materials: HashMap<String, Vec<String>>,
    attributes: HashMap<String, Vec<String>>,
    blends: HashMap<String, Vec<String>>,
    channels: HashMap<String, Vec<String>>,
    video_of: HashMap<String, String>,
    diffuse_of: HashMap<String, String>,
    bind_of: HashMap<String, M4>,
    under: HashMap<String, Vec<&'a Node>>,
    frames: Vec<Frame>,
    frame_ids: HashMap<String, usize>,
    sigs: HashMap<String, String>,
    repeats: HashMap<String, usize>,
    curve_reads: HashMap<String, Option<Vec<Polyline>>>,
    skipped: Vec<(&'static str, f64)>,
    any_hidden: bool,
    /// the faces the file's smoothed meshes may still have
    room: f64,
    textures: Vec<Texture>,
    texture_index: HashMap<String, Option<usize>>,
    axes: Axes,
    symbols: Vec<Symbol>,
    made: HashMap<String, usize>,
    zrows: [V3; 3],
    z: M4,
    zt: M4,
}

impl<'a> Reader<'a> {
    fn skip(&mut self, kind: &'static str) {
        self.skip_n(kind, 1.0);
    }

    fn skip_n(&mut self, kind: &'static str, n: f64) {
        match self.skipped.iter_mut().find(|(k, _)| *k == kind) {
            Some(slot) => slot.1 += n,
            None => self.skipped.push((kind, n)),
        }
    }

    fn frame_of(&mut self, id: &str, depth: usize) -> usize {
        if let Some(&k) = self.frame_ids.get(id) {
            return k;
        }
        let parent = self.parents.get(id).cloned();
        let above = match parent {
            Some(p) if depth < MAX_DEPTH => Some(self.frame_of(&p, depth + 1)),
            _ => None,
        };
        let m = self.by_id.get(id).copied();
        let p = props70(m);
        let own = vec3(&p, "Lcl Scaling", [1.0, 1.0, 1.0]);
        let full = m.map_or(I4, |m| local_of(m, false));
        let flat = m.map_or(I4, |m| local_of(m, true));
        let skinned_geo = self.geometry.get(id).is_some_and(|gs| gs.iter().any(|g| self.skinned.contains(g)));
        let bind = if skinned_geo { self.bind_of.get(id).copied() } else { None };
        let f = if let Some(b) = bind {
            Frame { world: b, unscaled: b, inherit: own, scale_from: None }
        } else if let Some(ai) = above {
            let af = self.frames[ai];
            let mode = integer(&p, "InheritType", 1.0);
            if mode == 0.0 || mode == 2.0 {
                let scale_from = if mode == 0.0 { Some(ai) } else { af.scale_from };
                let ps = scale_from.map_or([1.0, 1.0, 1.0], |s| self.frames[s].inherit);
                let s: V3 = [own[0] * ps[0], own[1] * ps[1], own[2] * ps[2]];
                let t: V3 = [flat[3] * af.inherit[0], flat[7] * af.inherit[1], flat[11] * af.inherit[2]];
                let moved = mul4(&translate(t), &linear_of(&flat));
                Frame { world: mul4(&af.unscaled, &mul4(&moved, &scale_of(s))), unscaled: mul4(&af.unscaled, &moved), inherit: s, scale_from }
            } else {
                Frame { world: mul4(&af.world, &full), unscaled: mul4(&af.world, &flat), inherit: own, scale_from: None }
            }
        } else {
            Frame { world: full, unscaled: flat, inherit: own, scale_from: None }
        };
        self.frames.push(f);
        let idx = self.frames.len() - 1;
        self.frame_ids.insert(id.to_string(), idx);
        idx
    }

    fn world_of(&mut self, id: &str, depth: usize) -> M4 {
        let k = self.frame_of(id, depth);
        self.frames[k].world
    }

    /// read.ts's textureOf: a material's texture index, its picture taken from the file when it has one.
    fn texture_of(&mut self, material_id: &str) -> Option<usize> {
        if let Some(known) = self.texture_index.get(material_id) {
            return *known;
        }
        let tid = self.diffuse_of.get(material_id).cloned();
        let tex = tid.as_ref().and_then(|t| self.by_id.get(t).copied());
        let video = tid.as_ref().and_then(|t| {
            let v = self.video_of.get(t).map(|s| s.as_str()).unwrap_or("");
            self.by_id.get(v).copied()
        });
        let bytes = picture_bytes(video.and_then(|v| pick(&v.children, "Content")));
        let mut index = None;
        if let (Some(tex), Some(bytes)) = (tex, bytes) {
            if let Some(mime) = picture_type(&bytes) {
                // Rodeo's textures tile, so a texture the file clamps is drawn repeated: said once, per material
                if wrap_of(tex, "WrapModeU") == Some(1.0) || wrap_of(tex, "WrapModeV") == Some(1.0) {
                    self.skip("texture clamped in the file, drawn repeated");
                }
                let size = 1000.0 / self.axes.mm;
                self.textures.push(Texture { name: name_of(tex), image: bytes, mime, size });
                index = Some(self.textures.len() - 1);
            } else {
                self.skip("texture image not in PNG or JPEG");
            }
        } else if tid.is_some() {
            self.skip("texture image not in the file");
        }
        self.texture_index.insert(material_id.to_string(), index);
        index
    }

    /// read.ts's sigOf: what a model is, wherever it stands (its meshes, materials, geometric offset and the models
    /// under it), or "" when it holds no mesh.
    fn sig_of(&mut self, m: &'a Node, depth: usize) -> String {
        let id = id_of(m);
        if let Some(s) = self.sigs.get(&id) {
            return s.clone();
        }
        let kids: Vec<&'a Node> = if depth < MAX_DEPTH { self.under.get(&id).cloned().unwrap_or_default() } else { Vec::new() };
        let meshes: Vec<String> = self.geometry.get(&id).map(|gs| gs.iter().filter(|g| holds_mesh(self.by_id.get(*g).copied())).cloned().collect()).unwrap_or_default();
        let mut inner = Vec::new();
        for k in kids {
            let kk = key(&local_of(k, false));
            let s = self.sig_of(k, depth + 1);
            inner.push(format!("{kk}={s}"));
        }
        let sig = if !meshes.is_empty() || inner.iter().any(|x| !x.ends_with('=')) {
            let mats = self.materials.get(&id).map(|v| v.join(",")).unwrap_or_default();
            format!("{};{};{};[{}]", meshes.join(","), mats, key(&geometric_of(m)), inner.join("|"))
        } else {
            String::new()
        };
        self.sigs.insert(id, sig.clone());
        sig
    }

    fn repeated(&self, sig: &str) -> bool {
        !sig.is_empty() && self.repeats.get(sig).copied().unwrap_or(0) >= 2
    }

    fn geometry_name(&self, m: &'a Node, depth: usize) -> Option<String> {
        let id = id_of(m);
        let found = self.geometry.get(&id).and_then(|gs| gs.iter().filter_map(|g| self.by_id.get(g).copied()).find(|g| holds_mesh(Some(g))));
        if let Some(g) = found {
            return Some(name_of(g));
        }
        if depth >= MAX_DEPTH {
            return None;
        }
        for k in self.under.get(&id).cloned().unwrap_or_default() {
            if let Some(name) = self.geometry_name(k, depth + 1) {
                return Some(name);
            }
        }
        None
    }

    fn instance_of(&self, m: &Node, k: usize, at: &M4) -> Instance {
        let own = name_of(m);
        let placed = chain(&[self.z, *at, self.zt]);
        let name = if own != self.symbols[k].name { Some(own) } else { None };
        Instance { symbol: k, matrix: rodeo_format::tree::placement_of(&placed), name }
    }

    /// read.ts's symbolFor: a repeated model as a symbol, in its own frame.
    fn symbol_for(&mut self, m: &'a Node, sig: &str) -> usize {
        if let Some(&k) = self.made.get(sig) {
            return k;
        }
        let name = self.geometry_name(m, 0).unwrap_or_else(|| name_of(m));
        let mut ctx = SymCtx { sig: sig.to_string(), parts: Vec::new(), lines: Vec::new(), instances: Vec::new() };
        let base_id = id_of(m);
        let base = self.world_of(&base_id, 0);
        let base_inv = inv_affine(&base);
        self.fill(m, I4, String::new(), 0, &mut ctx, base_inv);
        let parts: Vec<Part> = ctx.parts.into_iter().filter(|p| !p.starts.is_empty()).collect();
        self.symbols.push(Symbol { name, content: Content { parts, lines: ctx.lines, instances: ctx.instances } });
        let k = self.symbols.len() - 1;
        self.made.insert(sig.to_string(), k);
        k
    }

    /// The models of a symbol's content (fill in read.ts), each where it stands in the repeated model.
    fn fill(&mut self, n: &'a Node, frame: M4, own_name: String, depth: usize, ctx: &mut SymCtx, base_inv: Option<M4>) {
        let zrows = self.zrows;
        self.read_model(n, &frame, &zrows, &own_name, &mut ctx.parts, &mut ctx.lines, None);
        if depth >= MAX_DEPTH {
            return;
        }
        let id = id_of(n);
        for c in self.under.get(&id).cloned().unwrap_or_default() {
            let cid = id_of(c);
            let at = match base_inv {
                Some(bi) => {
                    let w = self.world_of(&cid, 0);
                    mul4(&bi, &w)
                }
                None => mul4(&frame, &local_of(c, false)),
            };
            let inner = self.sig_of(c, 0);
            let inner_repeats = self.repeats.get(&inner).copied().unwrap_or(0);
            let own_repeats = self.repeats.get(&ctx.sig).copied().unwrap_or(0);
            if self.repeated(&inner) && inner_repeats > own_repeats {
                let k = self.symbol_for(c, &inner);
                let inst = self.instance_of(c, k, &at);
                ctx.instances.push(inst);
            } else {
                let cname = name_of(c);
                self.fill(c, at, cname, depth + 1, ctx, base_inv);
            }
        }
    }

    /// read.ts's visit: the topmost model of each repeat places its symbol; the rest are parts where they stand.
    fn visit(&mut self, m: &'a Node, depth: usize, parts: &mut Vec<Part>, top_lines: &mut Vec<Line>, lights: &mut Vec<Light>, instances: &mut Vec<Instance>) {
        let id = id_of(m);
        let sig = self.sig_of(m, 0);
        if self.repeated(&sig) {
            let k = self.symbol_for(m, &sig);
            let w = self.world_of(&id, 0);
            let inst = self.instance_of(m, k, &w);
            instances.push(inst);
            return;
        }
        let w = self.world_of(&id, 0);
        let zrows = self.zrows;
        let name = name_of(m);
        self.read_model(m, &w, &zrows, &name, parts, top_lines, Some(lights));
        if depth < MAX_DEPTH {
            for k in self.under.get(&id).cloned().unwrap_or_default() {
                self.visit(k, depth + 1, parts, top_lines, lights, instances);
            }
        }
    }

    /// read.ts's readModel: one model's geometry as parts in `out` (and its curves as lines), placed by `frame` and
    /// turned by `turn` into the output frame.
    #[allow(clippy::too_many_arguments)]
    fn read_model(&mut self, m: &'a Node, frame: &M4, turn: &[V3], name: &str, out: &mut Vec<Part>, lines_out: &mut Vec<Line>, mut lights_out: Option<&mut Vec<Light>>) {
        let id = id_of(m);
        let hidden = hidden_model(m);
        // the model's lights, placed by its own frame (no geometric offset: that belongs to the mesh)
        let mut held: Vec<Option<&'a Node>> = self.attributes.get(&id).cloned().unwrap_or_default().iter().map(|aid| self.by_id.get(aid).copied()).collect();
        // FBX 6 has no NodeAttribute for a light: its properties are in the Model itself, of class Light
        let own_light = matches!(m.props.first(), Some(Prop::Str(_))) && matches!(m.props.get(1), Some(Prop::Str(c)) if c == "Light") && held.is_empty();
        if own_light {
            held.push(Some(m));
        }
        for attr in held {
            let Some(attr) = attr else { continue };
            if !std::ptr::eq(attr, m) && class_of(attr) != "Light" {
                continue;
            }
            let Some(l) = lights_out.as_deref_mut() else {
                self.skip("light in a component");
                continue;
            };
            match light_of(attr, frame, turn, name, !hidden) {
                Err(reason) => self.skip(reason),
                Ok(made) => {
                    if hidden {
                        self.any_hidden = true;
                    }
                    l.push(made);
                }
            }
        }
        let place = mul4(frame, &geometric_of(m));
        // a mirrored placement and a left-handed frame each turn the faces round; both together cancel
        let flip = det3(&place) * self.axes.handed < 0.0;
        let a = apply_rows(turn, &place);
        for gid in self.geometry.get(&id).cloned().unwrap_or_default() {
            let Some(g) = self.by_id.get(&gid).copied() else { continue };
            // a Line or NURBS curve comes in as lines, placed by the model's transform as its parts are
            if is_curve_record(g) || self.curve_reads.contains_key(&gid) {
                let polys = self.curve_reads.get(&gid).cloned().flatten().unwrap_or_default();
                for poly in polys {
                    let mut at = Vec::with_capacity(poly.points.len());
                    for k in (0..poly.points.len()).step_by(3) {
                        let (x, y, z) = (poly.points[k], poly.points[k + 1], poly.points[k + 2]);
                        at.push(a[0] * x + a[1] * y + a[2] * z + a[3]);
                        at.push(a[4] * x + a[5] * y + a[6] * z + a[7]);
                        at.push(a[8] * x + a[9] * y + a[10] * z + a[11]);
                    }
                    if hidden {
                        self.any_hidden = true;
                    }
                    lines_out.push(Line { points: at, closed: poly.closed, tag: if hidden { Some(HIDDEN_TAG) } else { None } });
                }
                continue;
            }
            // a NURBS surface is tessellated into triangles, which are then read like a mesh's polygons
            let surface = g.name == "Geometry" && class_of(g) == "NurbsSurface";
            let (verts, pvi): (Vec<f64>, Vec<f64>) = if surface {
                match surface_of(g) {
                    None => {
                        self.skip("surface not read");
                        continue;
                    }
                    Some(t) => (t.verts, t.pvi),
                }
            } else {
                if !holds_mesh(Some(g)) {
                    continue;
                }
                match (list_of(Some(g), "Vertices"), list_of(Some(g), "PolygonVertexIndex")) {
                    (Some(v), Some(p)) => (self.morphed(&gid, v), p),
                    _ => continue,
                }
            };
            let n = verts.len() / 3;
            let mut pos = vec![0.0; 3 * n];
            for k in 0..n {
                let (x, y, z) = (verts[3 * k], verts[3 * k + 1], verts[3 * k + 2]);
                pos[3 * k] = a[0] * x + a[1] * y + a[2] * z + a[3];
                pos[3 * k + 1] = a[4] * x + a[5] * y + a[6] * z + a[7];
                pos[3 * k + 2] = a[8] * x + a[9] * y + a[10] * z + a[11];
            }
            // a polygon's material is an index into the model's materials: one for all, or one each
            let layer = pick(&g.children, "LayerElementMaterial");
            // a surface's triangles do not match its control points, so its per-polygon materials cannot be placed
            let mapping = if surface {
                "AllSame".to_string()
            } else {
                let layer_children: &[Node] = layer.map_or(empty_nodes(), |l| &l.children[..]);
                match pick(layer_children, "MappingInformationType").and_then(|p| p.props.first()) {
                    None => "AllSame".to_string(),
                    Some(p) => string_of(Some(p)),
                }
            };
            let indexes = list_of(layer, "Materials");
            let mats = self.materials.get(&id).cloned().unwrap_or_default();
            let uv_layers: Vec<&Node> = if surface { Vec::new() } else { g.children.iter().filter(|c| c.name == "LayerElementUV").collect() };
            let mut st = GeoState {
                name: name.to_string(),
                hidden,
                flip,
                n: n as f64,
                pos,
                mapping,
                indexes,
                mats,
                parts: Vec::new(),
                by_material: HashMap::new(),
                uv_read_of: HashMap::new(),
                uv_layers,
                uv_cache: Vec::new(),
                // a mesh the file shows smoothed is read whole first, then subdivided (rodeo-subdiv)
                smoothing: if surface { None } else { smoothing_of(g) },
                cage: Vec::new(),
            };
            st.uv_cache = (0..st.uv_layers.len()).map(|_| None).collect();
            let mut corners: Vec<f64> = Vec::new();
            let mut places: Vec<f64> = Vec::new();
            let mut poly = 0usize;
            for (k, &v) in pvi.iter().enumerate() {
                places.push(k as f64);
                if v >= 0.0 {
                    corners.push(v);
                    continue;
                }
                corners.push(-v - 1.0);
                self.emit_face(&mut st, &corners, poly as f64, &places);
                poly += 1;
                corners.clear();
                places.clear();
            }
            if !corners.is_empty() {
                self.skip("bad face");
            }
            self.smooth(&mut st, g, &pvi);
            out.extend(st.parts);
        }
    }

    /// The face of one polygon (read.ts's emit): its material's part, its corners placed and its texture coordinates.
    /// read.ts's morphed: a mesh's vertices with its blend shapes added at the weights the file leaves them at.
    fn morphed(&self, gid: &str, mut verts: Vec<f64>) -> Vec<f64> {
        for blend in self.blends.get(gid).map_or(&[][..], |v| &v[..]) {
            for cid in self.channels.get(blend).map_or(&[][..], |v| &v[..]) {
                let Some(channel) = self.by_id.get(cid).copied() else { continue };
                let given = pick(&channel.children, "DeformPercent").and_then(|d| d.props.first());
                let kept = props70(Some(channel));
                let percent = to_number_t(given.or_else(|| get1(&kept, "DeformPercent")));
                let Some(percent) = percent.filter(|p| *p != 0.0 && p.is_finite()) else { continue };
                // a shape is a Geometry that hangs from the channel
                let shapes: Vec<&Node> = self
                    .geometry
                    .get(cid)
                    .map_or(&[][..], |v| &v[..])
                    .iter()
                    .filter_map(|x| self.by_id.get(x).copied())
                    .filter(|x| class_of(x) == "Shape")
                    .collect();
                if shapes.is_empty() {
                    continue;
                }
                let full = list_of(Some(channel), "FullWeights");
                let weight = |i: usize| full.as_ref().and_then(|f| f.get(i).copied()).unwrap_or(100.0);
                let mut upper = 0;
                while upper < shapes.len() - 1 && percent > weight(upper) {
                    upper += 1;
                }
                let mut add = |i: usize, factor: f64| {
                    let (Some(index), Some(moves)) = (list_of(Some(shapes[i]), "Indexes"), list_of(Some(shapes[i]), "Vertices")) else { return };
                    if !factor.is_finite() {
                        return;
                    }
                    for (k, &v) in index.iter().enumerate() {
                        if 3 * k + 2 >= moves.len() {
                            break;
                        }
                        if v.fract() != 0.0 || v < 0.0 || 3.0 * v + 2.0 >= verts.len() as f64 {
                            continue;
                        }
                        for j in 0..3 {
                            verts[3 * v as usize + j] += factor * moves[3 * k + j];
                        }
                    }
                };
                if upper == 0 || percent > weight(upper) {
                    add(upper, percent / weight(upper));
                } else {
                    let t = (percent - weight(upper - 1)) / (weight(upper) - weight(upper - 1));
                    add(upper - 1, 1.0 - t);
                    add(upper, t);
                }
            }
        }
        verts
    }

    fn emit_face(&mut self, st: &mut GeoState<'_>, idx: &[f64], poly: f64, at: &[f64]) {
        // (a corner that isn't a number, or is infinite, leaves no face to draw)
        let lost = |c: f64| {
            let i = c as usize;
            i as f64 != c || !st.pos.get(3 * i..3 * i + 3).is_some_and(|p| (p[0] + p[1] + p[2]).is_finite())
        };
        if idx.len() < 3 || idx.iter().any(|c| *c >= st.n || lost(*c)) {
            self.skip("bad face");
            return;
        }
        let (local, mk) = self.part_of(st, idx, poly, at);
        if st.smoothing.is_some() {
            st.cage.push(CageFace { idx: idx.iter().map(|&c| c as usize).collect(), at: at.to_vec(), part: local, key: mk });
            return;
        }
        let uvs = if st.parts[local].uvs.is_some() { Some(uvs_of(st, mk, idx, at)) } else { None };
        let corners: Vec<[f64; 3]> = idx.iter().map(|&c| point_at(&st.pos, c as usize)).collect();
        put(st, local, &corners, uvs.as_deref());
    }

    /// The cage of a smoothed mesh, subdivided into its parts (read.ts's smoothing branch).
    fn smooth(&mut self, st: &mut GeoState<'_>, g: &Node, pvi: &[f64]) {
        let Some((want, keep_corners)) = st.smoothing else { return };
        if st.cage.is_empty() {
            return;
        }
        let cage = std::mem::take(&mut st.cage);
        let sides: usize = cage.iter().map(|f| f.idx.len()).sum();
        let levels = smooth_levels(sides as f64, want, self.room);
        let uvs: Vec<Option<Vec<f64>>> = cage
            .iter()
            .map(|f| {
                let idx: Vec<f64> = f.idx.iter().map(|&c| c as f64).collect();
                if st.parts[f.part].uvs.is_some() { Some(uvs_of(st, f.key, &idx, &f.at)) } else { None }
            })
            .collect();
        if levels == 0.0 {
            self.skip("smooth mesh kept as its cage");
            for (f, uv) in cage.iter().zip(&uvs) {
                let corners: Vec<[f64; 3]> = f.idx.iter().map(|&c| point_at(&st.pos, c)).collect();
                put(st, f.part, &corners, uv.as_deref());
            }
            return;
        }
        self.room -= sides as f64 * 4f64.powf(levels - 1.0);
        let (creases, corners) = sharp_of(g, pvi);
        let textured = uvs.iter().any(|u| u.is_some());
        let mesh = Mesh {
            points: (0..st.n as usize).map(|c| point_at(&st.pos, c)).collect(),
            faces: cage.iter().map(|f| f.idx.clone()).collect(),
            creases,
            corners,
            keep_corners,
            uvs: if textured { Some(cage.iter().zip(&uvs).map(|(f, u)| u.clone().unwrap_or_else(|| vec![0.0; 2 * f.idx.len()])).collect()) } else { None },
            from: Vec::new(),
        };
        let fine = subdivide(&mesh, levels);
        for (k, f) in fine.faces.iter().enumerate() {
            let corners: Vec<[f64; 3]> = f.iter().map(|&c| fine.points[c]).collect();
            put(st, cage[fine.from[k]].part, &corners, fine.uvs.as_ref().map(|u| &u[k][..]));
        }
    }

    /// The part a polygon's material puts it in (read.ts's partOf), made on first use, and the material's key.
    fn part_of(&mut self, st: &mut GeoState<'_>, idx: &[f64], poly: f64, at: &[f64]) -> (usize, u64) {
        let slot = match st.mapping.as_str() {
            "AllSame" => 0.0,
            "ByPolygonVertex" => at[0],
            "ByVertice" | "ByVertex" => idx[0],
            _ => poly,
        };
        let key_val = match &st.indexes {
            None => -1.0,
            Some(ix) if ix.is_empty() => -1.0,
            Some(ix) => js::round(js::at(ix, slot).unwrap_or(ix[0])),
        };
        let mk = js::map_key(key_val);
        let local = match st.by_material.get(&mk) {
            Some(&k) => k,
            None => {
                let material_id: String = match js::index_of(key_val, st.mats.len()) {
                    Some(i) => st.mats[i].clone(),
                    None => String::new(),
                };
                let material = self.by_id.get(&material_id).copied();
                let colour = colour_of(material);
                let opacity = opacity_of(material);
                let texture = self.texture_of(&material_id);
                if st.hidden {
                    self.any_hidden = true;
                }
                let part = Part {
                    name: st.name.clone(),
                    xyz: Vec::new(),
                    starts: Vec::new(),
                    tag: if st.hidden { Some(HIDDEN_TAG) } else { None },
                    color: colour,
                    opacity: opacity.filter(|o| *o < 1.0),
                    texture,
                    uvs: if texture.is_some() { Some(Vec::new()) } else { None },
                    uv_starts: Vec::new(),
                };
                st.parts.push(part);
                let k = st.parts.len() - 1;
                st.by_material.insert(mk, k);
                if texture.is_some() {
                    // the texture's UV set is its UVSet property (Properties70 in FBX 7, a child record in older files)
                    let tex = self.diffuse_of.get(&material_id).and_then(|t| self.by_id.get(t).copied());
                    let p = props70(tex);
                    let set = match get1(&p, "UVSet") {
                        Some(v) => string_of(Some(v)),
                        None => match tex.and_then(|t| pick(&t.children, "UVSet")).and_then(|u| u.props.first()) {
                            Some(v) => string_of(Some(v)),
                            None => String::new(),
                        },
                    };
                    let read = self.uv_of(st, &set).map(|layer| (layer, uv_to_texture_map(&texture_placement(tex))));
                    st.uv_read_of.insert(mk, read);
                }
                k
            }
        };
        (local, mk)
    }

    /// The index of the UV layer a texture reads (its set by name, else the first), built on first use.
    fn uv_of(&self, st: &mut GeoState<'_>, set: &str) -> Option<usize> {
        let i = st.uv_layers.iter().position(|l| string_of(pick(&l.children, "Name").and_then(|n| n.props.first())) == set).or(if st.uv_layers.is_empty() { None } else { Some(0) })?;
        if st.uv_cache[i].is_none() {
            st.uv_cache[i] = Some(uv_layer(st.uv_layers[i]));
        }
        Some(i)
    }
}

/// The state of one geometry while its polygons are read (the closure variables of read.ts's readModel).
struct GeoState<'g> {
    name: String,
    hidden: bool,
    flip: bool,
    n: f64,
    pos: Vec<f64>,
    mapping: String,
    indexes: Option<Vec<f64>>,
    mats: Vec<String>,
    parts: Vec<Part>,
    by_material: HashMap<u64, usize>,
    /// per material key: the UV layer read and the texture map, or None when the texture reads undefined
    uv_read_of: HashMap<u64, Option<(usize, Option<UvMap>)>>,
    uv_layers: Vec<&'g Node>,
    uv_cache: Vec<Option<UvLayer>>,
    /// the levels to smooth by and whether corners stay (read.ts's smoothing), and the polygons waiting for it
    smoothing: Option<(f64, bool)>,
    cage: Vec<CageFace>,
}

struct CageFace {
    idx: Vec<usize>,
    at: Vec<f64>,
    part: usize,
    key: u64,
}

fn point_at(pos: &[f64], c: usize) -> [f64; 3] {
    [0, 1, 2].map(|j| pos.get(3 * c + j).copied().unwrap_or(f64::NAN))
}

/// A face's texture coordinates, two numbers a corner.
fn uvs_of(st: &GeoState<'_>, mk: u64, idx: &[f64], at: &[f64]) -> Vec<f64> {
    let read = st.uv_read_of.get(&mk).cloned().flatten();
    let mut flat: Vec<f64> = Vec::with_capacity(2 * idx.len());
    for k in 0..idx.len() {
        let uv: [f64; 2] = match read {
            Some((layer, map)) => {
                let base = uv_read(st.uv_cache[layer].as_ref().expect("uv layer built"), at[k], idx[k]);
                match map {
                    Some(m) => m.apply(base[0], base[1]),
                    None => base,
                }
            }
            None => [0.0, 0.0],
        };
        flat.push(uv[0]);
        flat.push(uv[1]);
    }
    flat
}

/// A face into its part (read.ts's put): a left-handed placement turns the corners round, and their coordinates.
fn put(st: &mut GeoState<'_>, local: usize, corners: &[[f64; 3]], uvs: Option<&[f64]>) {
    let n = corners.len();
    let flip = st.flip;
    let turn_at = move |k: usize| if flip { n - 1 - k } else { k };
    let part = &mut st.parts[local];
    part.starts.push(part.xyz.len() as u32);
    for k in 0..n {
        part.xyz.extend_from_slice(&corners[turn_at(k)]);
    }
    if part.uvs.is_some() {
        part.uv_starts.push(part.uvs.as_ref().map_or(0, |u| u.len()) as u32);
        if let (Some(out), Some(uvs)) = (part.uvs.as_mut(), uvs) {
            for k in 0..n {
                out.extend_from_slice(&uvs[2 * turn_at(k)..2 * turn_at(k) + 2]);
            }
        }
    }
}

/// read.ts's sharpness: FBX's crease, 0 to 1, in levels of subdivision.
fn sharpness(v: f64) -> f64 {
    if v >= 1.0 {
        f64::INFINITY
    } else if v > 0.0 {
        v * 10.0
    } else {
        0.0
    }
}

/// read.ts's smoothingOf: the preview level and the boundary rule of a mesh the file shows smoothed.
fn smoothing_of(g: &Node) -> Option<(f64, bool)> {
    let value = |name: &str| pick(&g.children, name).and_then(|n| n.props.first()).map_or(0.0, |p| number_of(Some(p)));
    let rule = value("BoundaryRule");
    let levels = value("PreviewDivisionLevels");
    if value("Smoothness") >= 2.0 && levels >= 1.0 && rule >= 1.0 {
        Some((levels, rule == 1.0))
    } else {
        None
    }
}

/// read.ts's sharpOf: a mesh record's creases, of its edges and its points.
fn sharp_of(g: &Node, pvi: &[f64]) -> (Vec<[f64; 3]>, Vec<[f64; 2]>) {
    let mut creases = Vec::new();
    let mut corners = Vec::new();
    let edges = list_of(Some(g), "Edges");
    let by_edge = list_of(pick(&g.children, "LayerElementEdgeCrease"), "EdgeCrease");
    if let (Some(edges), Some(by_edge)) = (edges, by_edge) {
        if by_edge.iter().any(|&v| v > 0.0) {
            let mut start = Vec::with_capacity(pvi.len());
            let mut first = 0;
            for (k, &v) in pvi.iter().enumerate() {
                start.push(first);
                if v < 0.0 {
                    first = k + 1;
                }
            }
            let vertex = |k: usize| pvi.get(k).map_or(f64::NAN, |&v| if v < 0.0 { -v - 1.0 } else { v });
            for (e, &k) in edges.iter().enumerate() {
                let s = sharpness(by_edge.get(e).copied().unwrap_or(f64::NAN));
                if s != 0.0 && k >= 0.0 && k.fract() == 0.0 && (k as usize) < pvi.len() {
                    let k = k as usize;
                    creases.push([vertex(k), vertex(if pvi[k] < 0.0 { start[k] } else { k + 1 }), s]);
                }
            }
        }
    }
    if let Some(by_point) = list_of(pick(&g.children, "LayerElementVertexCrease"), "VertexCrease") {
        for (i, &v) in by_point.iter().enumerate() {
            if sharpness(v) != 0.0 {
                corners.push([i as f64, sharpness(v)]);
            }
        }
    }
    (creases, corners)
}

/// The fields of the tree a file's models make: the symbols, and the top's parts, instances and lines.
pub fn meshes_of(top: &[Node]) -> Value {
    let legacy = crate::legacy::legacy_scene(top);
    let top = legacy.as_deref().unwrap_or(top);
    let objects: &[Node] = pick(top, "Objects").map_or(empty_nodes(), |o| &o.children[..]);
    let mut by_id: HashMap<String, &Node> = HashMap::new();
    for o in objects {
        if !o.props.is_empty() {
            by_id.insert(id_of(o), o);
        }
    }

    // who hangs from whom, and each model's geometry and materials, in the order the connections give
    let mut parents: HashMap<String, String> = HashMap::new();
    let mut skinned: HashSet<String> = HashSet::new();
    let mut geometry: HashMap<String, Vec<String>> = HashMap::new();
    let mut materials: HashMap<String, Vec<String>> = HashMap::new();
    let mut attributes: HashMap<String, Vec<String>> = HashMap::new();
    let mut blends: HashMap<String, Vec<String>> = HashMap::new();
    let mut channels: HashMap<String, Vec<String>> = HashMap::new();
    let mut video_of: HashMap<String, String> = HashMap::new();
    let mut diffuse_of: HashMap<String, String> = HashMap::new();
    fn add(m: &mut HashMap<String, Vec<String>>, k: String, v: String) {
        m.entry(k).or_default().push(v);
    }
    for c in pick(top, "Connections").map_or(empty_nodes(), |c| &c.children[..]) {
        // FBX 7 writes a connection as C, FBX 6 as Connect; both carry the type, the child and the parent
        if (c.name != "C" && c.name != "Connect") || c.props.len() < 3 {
            continue;
        }
        let child = string_of(c.props.get(1));
        let parent = string_of(c.props.get(2));
        let kind_of = |id: &str| by_id.get(id).map(|o| o.name.as_str());
        if as_text(c.props.first()) == Some("OP") {
            if as_text(c.props.get(3)) == Some("DiffuseColor") && kind_of(&child) == Some("Texture") && kind_of(&parent) == Some("Material") && !diffuse_of.contains_key(&parent) {
                diffuse_of.insert(parent.clone(), child.clone());
            }
            continue;
        }
        if as_text(c.props.first()) != Some("OO") {
            continue;
        }
        let kind = kind_of(&child).map(|s| s.to_string());
        match kind.as_deref() {
            Some("Geometry") => add(&mut geometry, parent, child),
            Some("Material") => add(&mut materials, parent, child),
            Some("Video") if kind_of(&parent) == Some("Texture") && !video_of.contains_key(&parent) => {
                video_of.insert(parent, child);
            }
            Some("Model") if kind_of(&parent) == Some("Model") && !parents.contains_key(&child) => {
                parents.insert(child, parent);
            }
            Some("NodeAttribute") if kind_of(&parent) == Some("Model") => add(&mut attributes, parent, child),
            Some("Deformer") => {
                let deformer = by_id.get(&child).map(|d| class_of(d)).unwrap_or_default();
                if deformer == "Skin" && kind_of(&parent) == Some("Geometry") {
                    skinned.insert(parent);
                } else if deformer == "BlendShape" && kind_of(&parent) == Some("Geometry") {
                    add(&mut blends, parent, child);
                } else if deformer == "BlendShapeChannel" {
                    add(&mut channels, parent, child);
                }
            }
            _ => {}
        }
    }

    // the bind pose: each model's world matrix at bind time, turned to the row-major form the reader uses
    let mut bind_of: HashMap<String, M4> = HashMap::new();
    for pose in objects {
        if pose.name != "Pose" || string_or_empty(pick(&pose.children, "Type").and_then(|t| t.props.first())) != "BindPose" {
            continue;
        }
        for pn in &pose.children {
            if pn.name != "PoseNode" {
                continue;
            }
            let node = string_or_empty(pick(&pn.children, "Node").and_then(|n| n.props.first()));
            let a = list_of(Some(pn), "Matrix");
            let Some(a) = a else { continue };
            if node.is_empty() || a.len() != 16 || bind_of.contains_key(&node) {
                continue;
            }
            let mut m = [0.0; 16];
            for r in 0..4 {
                for c in 0..4 {
                    m[4 * r + c] = a[4 * c + r];
                }
            }
            bind_of.insert(node, m);
        }
    }
    // FBX 6 keeps a mesh in its Model: the model is its own geometry
    for m in objects {
        if m.name == "Model" && holds_mesh(Some(m)) {
            let id = id_of(m);
            add(&mut geometry, id.clone(), id);
        }
    }

    // the axes: FBX's up, front and coordinate axes with their signs
    // (FBX 6 writes GlobalSettings inside Objects)
    let settings_node = pick(top, "GlobalSettings").or_else(|| pick(objects, "GlobalSettings"));
    let settings = props70(settings_node);
    let axes_n = [integer(&settings, "UpAxis", 1.0), integer(&settings, "FrontAxis", 2.0), integer(&settings, "CoordAxis", 0.0)];
    let usable = axes_n.iter().all(|a| *a >= 0.0 && *a <= 2.0) && axes_n[0] != axes_n[1] && axes_n[0] != axes_n[2] && axes_n[1] != axes_n[2];
    let (up, front, coord) = if usable { (axes_n[0] as usize, axes_n[1] as usize, axes_n[2] as usize) } else { (1, 2, 0) };
    let sign = |name: &str| -> f64 {
        if usable {
            scalar(&settings, name, 1.0)
        } else {
            1.0
        }
    };
    let right = axis_vector(coord, sign("CoordAxisSign"));
    let upv = axis_vector(up, sign("UpAxisSign"));
    let fwd = axis_vector(front, sign("FrontAxisSign"));
    // +1 when the frame is right-handed; -1 when the file declares it left-handed
    let handed = dot(right, cross(upv, fwd));
    let yup = up != 2;
    let rows: [V3; 3] = if yup {
        [right, upv, if handed > 0.0 { fwd } else { neg(fwd) }]
    } else {
        [right, if handed > 0.0 { neg(fwd) } else { fwd }, upv]
    };
    let unit = scalar(&settings, "UnitScaleFactor", 1.0);
    let mm = if unit > 0.0 && unit.is_finite() { unit * 10.0 } else { 10.0 };
    let axes = Axes { handed, mm, yup };

    let mut under: HashMap<String, Vec<&Node>> = HashMap::new();
    let models: Vec<&Node> = objects.iter().filter(|o| o.name == "Model").collect();
    for &m in &models {
        let p = parents.get(&id_of(m)).cloned().unwrap_or_default();
        under.entry(p).or_default().push(m);
    }

    let mut r = Reader {
        objects,
        by_id,
        parents,
        skinned,
        geometry,
        materials,
        attributes,
        blends,
        channels,
        video_of,
        diffuse_of,
        bind_of,
        under,
        frames: Vec::new(),
        frame_ids: HashMap::new(),
        sigs: HashMap::new(),
        repeats: HashMap::new(),
        curve_reads: HashMap::new(),
        skipped: Vec::new(),
        any_hidden: false,
        room: SMOOTH_MAX_FACES,
        textures: Vec::new(),
        texture_index: HashMap::new(),
        axes,
        symbols: Vec::new(),
        made: HashMap::new(),
        zrows: rows,
        z: I4,
        zt: I4,
    };

    // which parts are curves no model holds (counted, not read), and each curve a model holds, read once here
    let held: HashSet<String> = r.geometry.values().flatten().cloned().collect();
    for g in r.objects {
        if g.name != "Geometry" {
            continue;
        }
        let kind = class_of(g);
        if is_curve_record(g) {
            if !held.contains(&id_of(g)) {
                r.skip(if kind == "Line" { "line" } else { "curve or surface" });
            }
        } else if kind == "Nurbs" || kind == "Patch" {
            r.skip("curve or surface");
        }
    }
    let mut any_curve = false;
    let geometry_ids: Vec<String> = r.geometry.values().flatten().cloned().collect();
    for gid in geometry_ids {
        let Some(g) = r.by_id.get(&gid).copied() else { continue };
        if r.curve_reads.contains_key(&gid) {
            continue;
        }
        if !is_curve_record(g) {
            // a mesh of edges alone comes in as lines, as a Line does
            if holds_mesh(Some(g)) {
                if let Some(edges) = edges_of(g) {
                    any_curve = any_curve || !edges.is_empty();
                    r.curve_reads.insert(gid, Some(edges));
                }
            }
            continue;
        }
        let read = curves_of(g);
        let found = match &read {
            None => {
                r.skip(if class_of(g) == "Line" { "line not read" } else { "curve not read" });
                false
            }
            Some(v) => !v.is_empty(),
        };
        if found {
            any_curve = true;
        }
        r.curve_reads.insert(gid, read);
    }

    // the models' signatures: a model repeated (in the file or under another) is a symbol
    for &m in &models {
        let sig = r.sig_of(m, 0);
        if !sig.is_empty() {
            *r.repeats.entry(sig).or_insert(0) += 1;
        }
    }
    let tree = any_curve || r.repeats.values().any(|n| *n >= 2);

    let mut parts: Vec<Part> = Vec::new();
    let mut lights: Vec<Light> = Vec::new();
    if !tree {
        for &m in &models {
            let id = id_of(m);
            let w = r.world_of(&id, 0);
            let name = name_of(m);
            let mut dummy_lines: Vec<Line> = Vec::new();
            r.read_model(m, &w, &rows, &name, &mut parts, &mut dummy_lines, Some(&mut lights));
        }
        return output_flat(&r, &parts, &lights);
    }

    // a tree is z up: the rows that turn the file's numbers to x, y and z with z up
    let zrows: [V3; 3] = if yup { [rows[0], neg(rows[2]), rows[1]] } else { rows };
    let z: M4 = [zrows[0][0], zrows[0][1], zrows[0][2], 0.0, zrows[1][0], zrows[1][1], zrows[1][2], 0.0, zrows[2][0], zrows[2][1], zrows[2][2], 0.0, 0.0, 0.0, 0.0, 1.0];
    r.z = z;
    r.zt = transpose3(&z);
    r.zrows = zrows;
    let mut top_lines: Vec<Line> = Vec::new();
    let mut instances: Vec<Instance> = Vec::new();
    for m in r.under.get("").cloned().unwrap_or_default() {
        r.visit(m, 0, &mut parts, &mut top_lines, &mut lights, &mut instances);
    }
    output_tree(&r, parts, instances, top_lines, lights)
}

/// An empty list of records, for a missing record's children.
fn empty_nodes() -> &'static [Node] {
    &[]
}

/// `skipped` as the TypeScript's object: each kind with its count, in the order the kinds were first skipped.
fn skipped_value(r: &Reader<'_>) -> Value {
    let mut o = Obj::new();
    for (k, n) in &r.skipped {
        o.put(k, *n);
    }
    o.into()
}

/// The textures, hidden tag and lights a file's MeshFile carries when it has any (extras()).
fn extras(r: &Reader<'_>, lights: &[Light], o: Obj) -> Obj {
    let mut o = o;
    if !r.textures.is_empty() {
        o = o.set("textures", Value::Arr(r.textures.iter().map(texture_value).collect()));
    }
    if r.any_hidden {
        o = o.set("hiddenTags", Value::Arr(vec![Value::from(HIDDEN_TAG)]));
    }
    if !lights.is_empty() {
        o = o.set("lights", Value::Arr(lights.iter().map(light_value).collect()));
    }
    o
}

fn nums(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

fn rgb(c: [f64; 3]) -> Obj {
    Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2])
}

fn part_value(p: &Part) -> Value {
    let mut starts = p.starts.clone();
    starts.push(p.xyz.len() as u32);
    let mut o = Obj::new().set("name", p.name.as_str()).set("xyz", Value::F64s(p.xyz.clone())).set("starts", Value::U32s(starts.clone()));
    if let Some(t) = p.tag {
        o = o.set("tag", t);
    }
    if let Some(c) = p.color {
        o = o.set("color", rgb(c));
    }
    if let Some(op) = p.opacity {
        o = o.set("opacity", op);
    }
    if let Some(t) = p.texture {
        o = o.set("texture", t);
        if let Some(uvs) = &p.uvs {
            // the places follow the corners (two a corner) unless a face's do not: then uvStarts says where each starts
            let mut uv_starts = p.uv_starts.clone();
            uv_starts.push(uvs.len() as u32);
            let follows = uv_starts.len() == starts.len() && uv_starts.iter().zip(&starts).all(|(u, s)| *u == s / 3 * 2);
            o = o.set("uvs", Value::F64s(uvs.clone()));
            if !follows {
                o = o.set("uvStarts", Value::U32s(uv_starts));
            }
        }
    }
    o.into()
}

fn line_value(l: &Line) -> Value {
    let mut o = Obj::new().set("points", nums(&l.points)).set("closed", l.closed);
    if let Some(t) = l.tag {
        o = o.set("tag", t);
    }
    o.into()
}

fn light_value(l: &Light) -> Value {
    let mut o = Obj::new().set("kind", l.kind).set("name", l.name.as_str()).set("on", l.on).set("brightness", l.brightness).set("at", nums(&l.at));
    if let Some(d) = l.direction {
        o = o.set("direction", nums(&d));
    }
    o = o.set("color", rgb(l.color));
    if let Some((spread, beam)) = l.cone {
        o = o.set("spread", spread).set("beam", beam);
    }
    if let Some(t) = l.tag {
        o = o.set("tag", t);
    }
    o.into()
}

fn texture_value(t: &Texture) -> Value {
    Obj::new().set("name", t.name.as_str()).set("image", Value::Bytes(t.image.clone())).set("mime", t.mime).set("size", t.size).into()
}

fn instance_value(i: &Instance) -> Value {
    Obj::new().set("symbol", i.symbol).set("matrix", nums(&i.matrix)).set_opt("name", i.name.as_deref()).into()
}

fn content_value(parts: &[Part], lines: &[Line], instances: &[Instance]) -> Obj {
    let mut o = Obj::new().set("parts", Value::Arr(parts.iter().map(part_value).collect())).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(instances.iter().map(instance_value).collect()));
    if !lines.is_empty() {
        o = o.set("lines", Value::Arr(lines.iter().map(line_value).collect()));
    }
    o
}

/// The output of a file without symbols: its parts in the file's frame, with the textures, hidden tag and lights.
fn output_flat(r: &Reader<'_>, parts: &[Part], lights: &[Light]) -> Value {
    let o = Obj::new().set("parts", Value::Arr(parts.iter().map(part_value).collect())).set("skipped", skipped_value(r)).set("frame", Obj::new().set("mm", r.axes.mm).set("yUp", r.axes.yup));
    extras(r, lights, o).into()
}

/// The output of a file with a tree: z up, its symbols, and its top (the parts held by no symbol, with the instances).
fn output_tree(r: &Reader<'_>, parts: Vec<Part>, instances: Vec<Instance>, top_lines: Vec<Line>, lights: Vec<Light>) -> Value {
    // a symbol's parts are kept with faces already (symbol_for filters them)
    let symbols: Vec<Value> = r.symbols.iter().map(|s| Obj::new().set("name", s.name.as_str()).set("content", content_value(&s.content.parts, &s.content.lines, &s.content.instances)).into()).collect();
    let o = Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("skipped", skipped_value(r))
        .set("frame", Obj::new().set("mm", r.axes.mm).set("yUp", false))
        .set("tree", Obj::new().set("symbols", Value::Arr(symbols)).set("top", top_value(&parts, &instances, &top_lines)));
    extras(r, &lights, o).into()
}

/// The tree's top: the parts with faces, the instances, and the lines when there are any.
fn top_value(parts: &[Part], instances: &[Instance], lines: &[Line]) -> Value {
    let mut o = Obj::new().set("parts", Value::Arr(parts.iter().filter(|p| !p.starts.is_empty()).map(part_value).collect())).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(instances.iter().map(instance_value).collect()));
    if !lines.is_empty() {
        o = o.set("lines", Value::Arr(lines.iter().map(line_value).collect()));
    }
    o.into()
}
