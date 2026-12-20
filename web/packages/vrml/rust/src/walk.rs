//! The walks of ../src/read.ts: X3D and VRML97's scene graph (walk), VRML 1.0's state-carrying walk (walk1), Inline
//! and WWWInline (inlineOf), and the line and point sets (lineSetOf, lineSet1, pointSet1).

use std::collections::HashMap;
use std::rc::Rc;

use rodeo_format::js;

use crate::build::{Build, Look, Tt};
use crate::geo::{average_rgb, box_geo, cone_geo, cylinder_geo, elevation_geo, extrusion_geo, is_int, mesh_geometry, pget, split_at, sphere_geo, Geo, Poly, Rgb};
use crate::matrix::{compose_m, mul, or_at, rot_m, scale_m, trans_m, M4};
use crate::scene::{base_name, read_scene, Field, NodeRef, VNode, Version};
use crate::{Level, MAX_DEPTH, MAX_FILE_DEPTH, READ_LIMIT, VISIT_LIMIT};

/// Node kinds that give no geometry: passed over without a count.
const SILENT: [&str; 30] = [
    "Viewpoint",
    "OrthographicCamera",
    "PerspectiveCamera",
    "NavigationInfo",
    "Background",
    "TextureBackground",
    "Fog",
    "WorldInfo",
    "Script",
    "DirectionalLight",
    "PointLight",
    "SpotLight",
    "Sound",
    "AudioClip",
    "MetadataString",
    "MetadataFloat",
    "MetadataInteger",
    "MetadataDouble",
    "MetadataSet",
    "ShapeHints",
    "NormalBinding",
    "MaterialBinding",
    "Normal",
    "FontStyle",
    "Info",
    "Label",
    "Camera",
    "Environment",
    "Viewport",
    "Layer",
];

/// The node kinds that are silent by suffix (read.ts's SILENT_SUFFIX).
fn silent_suffix(kind: &str) -> bool {
    kind.ends_with("Sensor") || kind.ends_with("Interpolator") || kind.ends_with("Light")
}

/// The kinds whose geometry is lines or points, not faces.
fn is_line_kind(kind: &str) -> bool {
    matches!(kind, "IndexedLineSet" | "LineSet" | "PointSet")
}

/// A point of a flat x, y, z list, placed by `m`.
fn placed(m: &M4, flat: &[f64], i: f64) -> [f64; 3] {
    let q = crate::matrix::at(m, pget(flat, 3.0 * i), pget(flat, 3.0 * i + 1.0), pget(flat, 3.0 * i + 2.0));
    q
}

/// The diffuse colour of an appearance's material, which a line or point without a colour of its own takes.
fn rgb_of(app: Option<&NodeRef>) -> Option<Rgb> {
    let mat = app?.node("material")?;
    let d = mat.nums("diffuseColor");
    if d.len() >= 3 {
        Some([d[0], d[1], d[2]])
    } else {
        None
    }
}

/// The look a Shape's appearance gives its faces: the material's colour and transparency, and its texture.
fn look_of(b: &mut Build, app: Option<&NodeRef>) -> Look {
    let mut look = Look::default();
    let Some(app) = app else { return look };
    if let Some(mat) = app.node("material") {
        let d = mat.nums("diffuseColor");
        look.rgb = Some(if d.len() >= 3 { [d[0], d[1], d[2]] } else { [0.8, 0.8, 0.8] });
        let t = mat.num1("transparency", 0.0);
        if t > 0.0 {
            look.opacity = Some(1.0 - t);
        }
    }
    if let Some(tex) = app.node("texture") {
        if tex.kind == "ImageTexture" || tex.kind == "PixelTexture" {
            look.texture = b.texture(&tex);
        } else {
            b.warn(format!("{} is not read: its faces are plain", tex.kind));
        }
    }
    if let Some(tt) = app.node("textureTransform") {
        let c = tt.nums("center");
        let s = tt.nums("scale");
        let tr = tt.nums("translation");
        look.tt = Some(Tt {
            c: [or_at(c, 0, 0.0), or_at(c, 1, 0.0)],
            s: [or_at(s, 0, 1.0), or_at(s, 1, 1.0)],
            r: tt.num1("rotation", 0.0),
            t: [or_at(tr, 0, 0.0), or_at(tr, 1, 0.0)],
        });
    }
    look
}

/// The geometry a Shape's geometry node gives, or None (and counted) when it is not read.
fn geometry_of(b: &mut Build, node: &VNode) -> Option<Geo> {
    match node.kind.as_str() {
        "IndexedFaceSet" | "IndexedTriangleSet" | "IndexedTriangleStripSet" | "IndexedTriangleFanSet" | "IndexedQuadSet" | "TriangleSet" | "TriangleStripSet"
        | "TriangleFanSet" | "QuadSet" => Some(mesh_geometry(b, node)),
        "Box" => {
            let s = node.nums("size");
            Some(box_geo(or_at(s, 0, 2.0), or_at(s, 1, 2.0), or_at(s, 2, 2.0)))
        }
        "Sphere" => Some(sphere_geo(node.num1("radius", 1.0))),
        "Cylinder" => Some(cylinder_geo(node.num1("radius", 1.0), node.num1("height", 2.0), node.flag("side", true), node.flag("top", true), node.flag("bottom", true))),
        "Cone" => Some(cone_geo(node.num1("bottomRadius", 1.0), node.num1("height", 2.0), node.flag("side", true), node.flag("bottom", true))),
        "ElevationGrid" => elevation_geo(b, node),
        "Extrusion" => extrusion_geo(b, node),
        other => {
            b.skip(other, 1.0);
            None
        }
    }
}

/// An X3D or VRML97 IndexedLineSet, LineSet or PointSet: each polyline (or point) placed by `m`, coloured by its Color node
/// (per vertex, or per polyline with colorIndex, or per point) and else by the material's diffuse colour. A polyline's colour
/// is the average of its vertices' colours, since a line has one colour in the model.
fn line_set_of(b: &mut Build, node: &VNode, m: &M4, rgb: Option<Rgb>) {
    let coord = node.node("coord");
    let pts: &[f64] = coord.as_ref().map(|c| c.nums("point")).unwrap_or(&[]);
    let count = pts.len() as f64 / 3.0;
    let col_node = node.node("color");
    let colours: &[f64] = col_node.as_ref().map(|c| c.nums("color")).unwrap_or(&[]);
    let stride = if col_node.as_ref().is_some_and(|c| c.kind == "ColorRGBA") { 4 } else { 3 };
    if node.kind == "PointSet" {
        let mut i = 0.0;
        while i < count {
            let own = (if colours.is_empty() { None } else { average_rgb(colours, stride, &[i]) }).or(rgb);
            b.point(placed(m, pts, i).to_vec(), own);
            i += 1.0;
        }
        return;
    }
    // the polylines: an IndexedLineSet's coordIndex (-1 ends one), or a LineSet's vertexCount points taken in order
    let polys: Vec<Vec<f64>> = if node.kind == "IndexedLineSet" {
        split_at(node.nums("coordIndex"))
    } else {
        let mut first = 0.0f64;
        let mut out: Vec<Vec<f64>> = Vec::new();
        for &c in node.nums("vertexCount") {
            let n = if is_int(c) && c > 0.0 { c } else { 0.0 };
            out.push(if n >= 1.0 && is_int(first) && first >= 0.0 && first + n - 1.0 < count {
                (0..n as usize).map(|i| first + i as f64).collect()
            } else {
                Vec::new()
            });
            first += c;
        }
        out
    };
    let per_vertex = node.flag("colorPerVertex", true);
    let ci = node.nums("colorIndex");
    let ci_split: Option<Vec<Vec<f64>>> = if ci.is_empty() { None } else { Some(split_at(ci)) };
    for (p, corners) in polys.iter().enumerate() {
        if corners.len() < 2 || corners.iter().any(|&v| !(v >= 0.0 && v < count)) {
            b.skip("bad line", 1.0);
            continue;
        }
        let mut own = rgb;
        if !colours.is_empty() {
            if per_vertex {
                let idx: &[f64] = match &ci_split {
                    Some(cs) => cs.get(p).map(|x| x.as_slice()).unwrap_or(corners),
                    None => corners,
                };
                own = average_rgb(colours, stride, idx).or(rgb);
            } else {
                let f = if !ci.is_empty() { ci.get(p).copied().unwrap_or(0.0) } else { p as f64 };
                own = average_rgb(colours, stride, &[f]).or(rgb);
            }
        }
        let mut flat: Vec<f64> = Vec::new();
        for &v in corners {
            flat.extend_from_slice(&placed(m, pts, v));
        }
        b.line(flat, own);
    }
}

/// Walks an X3D or VRML97 scene from `node`, its geometry placed by `m` and named by its nearest DEF.
pub fn walk(b: &mut Build, node: Option<&NodeRef>, m: &M4, name: &str, depth: usize) {
    let Some(node) = node else { return };
    if depth > MAX_DEPTH {
        return;
    }
    let _level = Level::enter();
    b.visits += 1;
    if b.visits > VISIT_LIMIT {
        b.warn(format!("the walk of the scene is cut past {VISIT_LIMIT} nodes (its USE nodes are drawn again each time): the rest are left out"));
        return;
    }
    let here = node.def.clone().unwrap_or_else(|| name.to_string());
    match node.kind.as_str() {
        "Transform" => {
            let local = compose_m(node.nums("translation"), node.nums("center"), node.nums("rotation"), node.nums("scaleOrientation"), node.nums("scale"));
            let inner = mul(m, &local);
            for c in node.nodes("children") {
                walk(b, Some(&c), &inner, &here, depth + 1);
            }
        }
        "Group" | "Anchor" | "Billboard" | "Collision" | "StaticGroup" | "CADAssembly" | "CADLayer" => {
            for c in node.nodes("children") {
                walk(b, Some(&c), m, &here, depth + 1);
            }
        }
        "CADFace" => {
            for c in node.nodes("shape") {
                walk(b, Some(&c), m, &here, depth + 1);
            }
        }
        "Switch" => {
            // the choices are the `choice` field in the classic syntax, the children in XML
            let choices = node.nodes("choice");
            let kids = if !choices.is_empty() { choices } else { node.nodes("children") };
            let choice = node.num1("whichChoice", -1.0);
            if choice >= 0.0 && choice < kids.len() as f64 && is_int(choice) {
                walk(b, Some(&kids[choice as usize]), m, &here, depth + 1);
            }
        }
        "LOD" => {
            let levels = node.nodes("level");
            let kids = if !levels.is_empty() { levels } else { node.nodes("children") };
            walk(b, kids.first(), m, &here, depth + 1);
        }
        "Shape" => {
            let Some(g) = node.node("geometry") else { return };
            if is_line_kind(&g.kind) {
                let app = node.node("appearance");
                line_set_of(b, &g, m, rgb_of(app.as_ref()));
                return;
            }
            let geo = geometry_of(b, &g);
            if let Some(geo) = geo {
                let app = node.node("appearance");
                let look = look_of(b, app.as_ref());
                let part_name = node.def.clone().unwrap_or_else(|| name.to_string());
                b.emit(&geo, m, &part_name, &look);
            }
        }
        "Inline" => {
            if !node.flag("load", true) {
                b.skip("Inline", 1.0);
                return;
            }
            inline_of(b, node.strs("url"), m, None);
        }
        other => {
            if !SILENT.contains(&other) && !silent_suffix(other) {
                b.skip(other, 1.0);
            }
        }
    }
}

/// An Inline's file (the first of its URLs that is beside the scene) read in place, its scene walked under `m` with its units
/// scaled to the scene's. A file that is not in the import, that loops back, or that nests past the limit is left out and
/// counted under Inline; `s` is the VRML 1.0 state a WWWInline's file takes, when there is one.
pub fn inline_of(b: &mut Build, urls: &[String], m: &M4, s: Option<&V1State>) {
    let url: String = urls.iter().find(|u| b.sibling(u).is_some()).cloned().or_else(|| urls.first().cloned()).unwrap_or_default();
    let shown = if url.is_empty() { "(no url)".to_string() } else { url.clone() };
    let key = base_name(&url);
    if b.inlining.len() >= MAX_FILE_DEPTH {
        b.skip("Inline", 1.0);
        b.warn(format!("Inline {shown} is nested more than {MAX_FILE_DEPTH} files deep: left out"));
        return;
    }
    if !key.is_empty() && b.inlining.contains(&key) {
        b.skip("Inline", 1.0);
        b.warn(format!("Inline {url} is a file already being read (a loop): left out"));
        return;
    }
    let Some(bytes) = b.sibling(&url) else {
        b.skip("Inline", 1.0);
        b.warn(format!("Inline {shown} is another file, which is not in the import (pick or drop it with the scene to read it)"));
        return;
    };
    let budget = b.budget();
    if budget.read.get() + bytes.len() > READ_LIMIT {
        b.skip("Inline", 1.0);
        b.warn(format!("Inline {url} is not read: more than {} MB of files are read already", READ_LIMIT / 1024 / 1024));
        return;
    }
    budget.read.set(budget.read.get() + bytes.len());
    let depth = b.inlining.len() + 1;
    let sc = match read_scene(bytes, b.files(), depth, budget) {
        Ok(sc) => sc,
        Err(e) => {
            b.skip("Inline", 1.0);
            b.warn(format!("Inline {url} is not read: {e}"));
            return;
        }
    };
    for w in sc.early.clone() {
        b.warn(w);
    }
    // the file's coordinates are in its own units: scaled to the scene's (an X3D UNIT says what they are)
    let k = sc.mm / b.mm;
    let inner = mul(m, &scale_m(k, k, k));
    b.inlining.push(key);
    if sc.version == Version::V1 {
        let mut st = match s {
            Some(s) => V1State { m: inner, ..s.clone() },
            None => V1State::new(inner),
        };
        for n in &sc.top {
            walk1(b, n, &mut st, 0);
        }
    } else {
        for n in &sc.top {
            walk(b, Some(n), &inner, "Shape", 0);
        }
    }
    b.inlining.pop();
}

/// VRML 1.0's state as the walk carries it: the matrix, the coordinates, the material and its binding, and the texture.
#[derive(Clone)]
pub struct V1State {
    pub m: M4,
    pub coords: Rc<Vec<f64>>,
    pub diffuse: Rc<Vec<f64>>,
    pub binding: String,
    pub texcoords: Rc<Vec<f64>>,
    pub texture: Option<String>,
    pub tt: Option<VNode>,
    /// the ShapeHints' vertex order: a clockwise face list is turned so its faces point out, as counter-clockwise ones are
    pub clockwise: bool,
}

impl V1State {
    pub fn new(m: M4) -> V1State {
        V1State {
            m,
            coords: Rc::new(Vec::new()),
            diffuse: Rc::new(Vec::new()),
            binding: "DEFAULT".to_string(),
            texcoords: Rc::new(Vec::new()),
            texture: None,
            tt: None,
            clockwise: false,
        }
    }
}

/// Walks a VRML 1.0 scene: a Separator keeps its state for its children and drops it after.
pub fn walk1(b: &mut Build, node: &VNode, s: &mut V1State, depth: usize) {
    if depth > MAX_DEPTH {
        return;
    }
    let _level = Level::enter();
    b.visits += 1;
    if b.visits > VISIT_LIMIT {
        b.warn(format!("the walk of the scene is cut past {VISIT_LIMIT} nodes (its USE nodes are drawn again each time): the rest are left out"));
        return;
    }
    let name = node.def.clone().unwrap_or_else(|| "Shape".to_string());
    match node.kind.as_str() {
        "Separator" => {
            let mut inner = s.clone();
            for c in node.nodes("children") {
                walk1(b, &c, &mut inner, depth + 1);
            }
        }
        "Group" | "WWWAnchor" => {
            for c in node.nodes("children") {
                walk1(b, &c, s, depth + 1);
            }
        }
        "Switch" => {
            let kids = node.nodes("children");
            let choice = node.num1("whichChild", -1.0);
            if choice >= 0.0 && choice < kids.len() as f64 && is_int(choice) {
                walk1(b, &kids[choice as usize], s, depth + 1);
            }
        }
        "LOD" => {
            let kids = node.nodes("children");
            if let Some(first) = kids.first() {
                walk1(b, first, s, depth + 1);
            }
        }
        "Transform" => {
            let local = compose_m(node.nums("translation"), node.nums("center"), node.nums("rotation"), node.nums("scaleOrientation"), node.nums("scaleFactor"));
            s.m = mul(&s.m, &local);
        }
        "Translation" => {
            let t = node.nums("translation");
            s.m = mul(&s.m, &trans_m(or_at(t, 0, 0.0), or_at(t, 1, 0.0), or_at(t, 2, 0.0)));
        }
        "Rotation" => {
            let r = node.nums("rotation");
            s.m = mul(&s.m, &rot_m(or_at(r, 0, 0.0), or_at(r, 1, 0.0), or_at(r, 2, 0.0), or_at(r, 3, 0.0)));
        }
        "Scale" => {
            let k = node.nums("scaleFactor");
            s.m = mul(&s.m, &scale_m(or_at(k, 0, 1.0), or_at(k, 1, 1.0), or_at(k, 2, 1.0)));
        }
        "MatrixTransform" => {
            // the sixteen numbers hold the translation in their last row (a row-vector matrix), so they are transposed
            let f = node.nums("matrix");
            if f.len() == 16 {
                let mut t = [0.0f64; 16];
                for r in 0..4 {
                    for c in 0..4 {
                        t[r * 4 + c] = f[c * 4 + r];
                    }
                }
                s.m = mul(&s.m, &t);
            }
        }
        "Coordinate3" | "Coordinate" => s.coords = Rc::new(node.nums("point").to_vec()),
        "Material" => s.diffuse = Rc::new(node.nums("diffuseColor").to_vec()),
        "MaterialBinding" => s.binding = node.strs("value").first().cloned().unwrap_or_else(|| "DEFAULT".to_string()),
        "Texture2" => s.texture = node.strs("filename").first().cloned(),
        "Texture2Transform" => s.tt = Some(node.clone()),
        // a Separator's shape hints hold for the shapes below it, as its other state does
        "ShapeHints" => s.clockwise = node.strs("vertexOrdering").first().map(|x| x.as_str()) == Some("CLOCKWISE"),
        "TextureCoordinate2" => s.texcoords = Rc::new(node.nums("point").to_vec()),
        "IndexedFaceSet" => {
            let geo = face_set1(b, node, s);
            let look = look1(b, s, Some(&geo));
            b.emit(&geo, &s.m, &name, &look);
        }
        "FaceSet" => {
            let counts = node.nums("numVertices");
            let count = s.coords.len() as f64 / 3.0;
            let mut at = 0.0f64;
            let mut polys: Vec<Poly> = Vec::new();
            let all: Vec<f64> = if counts.is_empty() { vec![count] } else { counts.to_vec() };
            for c in all {
                if c >= 3.0 {
                    if !(is_int(c) && is_int(at) && at >= 0.0 && at + c - 1.0 < count) {
                        b.skip("bad face", 1.0);
                    } else {
                        let mut v: Vec<f64> = (0..c as usize).map(|i| at + i as f64).collect();
                        if s.clockwise {
                            v.reverse();
                        }
                        polys.push(Poly { v, uv: None, rgb: None });
                    }
                }
                at += c;
            }
            let geo = Geo { pts: (*s.coords).clone(), polys };
            let look = look1(b, s, Some(&geo));
            b.emit(&geo, &s.m, &name, &look);
        }
        "Cube" => {
            let geo = box_geo(node.num1("width", 2.0), node.num1("height", 2.0), node.num1("depth", 2.0));
            let look = look1(b, s, None);
            b.emit(&geo, &s.m, &name, &look);
        }
        "Sphere" => {
            let geo = sphere_geo(node.num1("radius", 1.0));
            let look = look1(b, s, None);
            b.emit(&geo, &s.m, &name, &look);
        }
        "Cylinder" => {
            let parts = node.strs("parts").first().cloned().unwrap_or_else(|| "ALL".to_string());
            let all = parts == "ALL";
            let geo = cylinder_geo(node.num1("radius", 1.0), node.num1("height", 2.0), all || parts == "SIDES", all || parts == "TOP", all || parts == "BOTTOM");
            let look = look1(b, s, None);
            b.emit(&geo, &s.m, &name, &look);
        }
        "Cone" => {
            let parts = node.strs("parts").first().cloned().unwrap_or_else(|| "ALL".to_string());
            let all = parts == "ALL";
            let geo = cone_geo(node.num1("bottomRadius", 1.0), node.num1("height", 2.0), all || parts == "SIDES", all || parts == "BOTTOM");
            let look = look1(b, s, None);
            b.emit(&geo, &s.m, &name, &look);
        }
        "WWWInline" => {
            let urls: Vec<String> = node.strs("name").to_vec();
            let snapshot = s.clone();
            inline_of(b, &urls, &snapshot.m, Some(&snapshot));
        }
        "IndexedLineSet" => line_set1(b, node, s),
        "PointSet" => point_set1(b, node, s),
        "Info" | "Camera" | "OrthographicCamera" | "PerspectiveCamera" | "DirectionalLight" | "PointLight" | "SpotLight" | "NormalBinding" | "Normal" | "FontStyle" | "Label" => {}
        other => b.skip(other, 1.0),
    }
}

/// A VRML 1.0 IndexedFaceSet's faces, with a colour per face or per vertex as its material binding says.
fn face_set1(b: &mut Build, node: &VNode, s: &V1State) -> Geo {
    let count = s.coords.len() as f64 / 3.0;
    let mat_idx: Option<Vec<Vec<f64>>> = if node.nums("materialIndex").is_empty() { None } else { Some(split_at(node.nums("materialIndex"))) };
    let tex_split: Option<Vec<Vec<f64>>> = if node.nums("textureCoordIndex").is_empty() { None } else { Some(split_at(node.nums("textureCoordIndex"))) };
    let mut polys: Vec<Poly> = Vec::new();
    for (p, corners) in split_at(node.nums("coordIndex")).iter().enumerate() {
        if corners.len() < 3 || corners.iter().any(|&v| !(v >= 0.0 && v < count)) {
            b.skip("bad face", 1.0);
            continue;
        }
        // the corners in the order the faces point out: a clockwise list is read backwards
        let order: Vec<f64> = if s.clockwise { corners.iter().rev().copied().collect() } else { corners.clone() };
        let mut poly = Poly { v: order, uv: None, rgb: None };
        if s.diffuse.len() >= 3 {
            if s.binding.starts_with("PER_VERTEX") {
                let idx: &[f64] = match &mat_idx {
                    Some(mi) => mi.get(p).map(|x| x.as_slice()).unwrap_or(corners),
                    None => corners,
                };
                if let Some(rgb) = average_rgb(&s.diffuse, 3, idx) {
                    poly.rgb = Some(rgb);
                }
            } else if s.binding.starts_with("PER_PART") || s.binding.starts_with("PER_FACE") {
                let f = match &mat_idx {
                    Some(mi) => mi.get(p).and_then(|x| x.first().copied()).unwrap_or(p as f64),
                    None => p as f64,
                };
                if let Some(rgb) = average_rgb(&s.diffuse, 3, &[f]) {
                    poly.rgb = Some(rgb);
                }
            }
        }
        if !s.texcoords.is_empty() {
            let ti: &[f64] = match &tex_split {
                Some(ts) => ts.get(p).map(|x| x.as_slice()).unwrap_or(corners),
                None => corners,
            };
            let mut pairs: Vec<f64> = Vec::new();
            for &i in ti {
                let a = if is_int(i) && i >= 0.0 && 2.0 * i + 1.0 < s.texcoords.len() as f64 { 2.0 * i } else { -1.0 };
                pairs.push(if a >= 0.0 { pget(&s.texcoords, a) } else { 0.0 });
                pairs.push(if a >= 0.0 { pget(&s.texcoords, a + 1.0) } else { 0.0 });
            }
            poly.uv = Some(if s.clockwise { crate::geo::reverse_pairs(&pairs) } else { pairs });
        }
        polys.push(poly);
    }
    Geo { pts: (*s.coords).clone(), polys }
}

/// A VRML 1.0 IndexedLineSet: each polyline (coordIndex, -1 ends one) placed by the state's matrix. Its colour is the material's
/// first colour when the binding is overall, else the colour its material index gives it (per vertex: the average of its vertices').
fn line_set1(b: &mut Build, node: &VNode, s: &V1State) {
    let count = s.coords.len() as f64 / 3.0;
    let mat_idx: Option<Vec<Vec<f64>>> = if node.nums("materialIndex").is_empty() { None } else { Some(split_at(node.nums("materialIndex"))) };
    let first: Option<Rgb> = if s.diffuse.len() >= 3 { Some([s.diffuse[0], s.diffuse[1], s.diffuse[2]]) } else { None };
    let overall = s.binding == "OVERALL" || s.binding == "DEFAULT";
    for (p, corners) in split_at(node.nums("coordIndex")).iter().enumerate() {
        if corners.len() < 2 || corners.iter().any(|&v| !(v >= 0.0 && v < count)) {
            b.skip("bad line", 1.0);
            continue;
        }
        let mut own = first;
        if s.diffuse.len() >= 3 && !overall {
            if s.binding.starts_with("PER_VERTEX") {
                let idx: &[f64] = match &mat_idx {
                    Some(mi) => mi.get(p).map(|x| x.as_slice()).unwrap_or(corners),
                    None => corners,
                };
                own = average_rgb(&s.diffuse, 3, idx).or(first);
            } else {
                let f = match &mat_idx {
                    Some(mi) => mi.get(p).and_then(|x| x.first().copied()).unwrap_or(p as f64),
                    None => p as f64,
                };
                own = average_rgb(&s.diffuse, 3, &[f]).or(first);
            }
        }
        let mut flat: Vec<f64> = Vec::new();
        for &v in corners {
            flat.extend_from_slice(&placed(&s.m, &s.coords, v));
        }
        b.line(flat, own);
    }
}

/// A VRML 1.0 PointSet: the points from startIndex, numPoints of them (-1 for all), placed by the state's matrix. A material per
/// vertex (PER_VERTEX bindings) colours each point, else the first colour does.
fn point_set1(b: &mut Build, node: &VNode, s: &V1State) {
    let count = s.coords.len() as f64 / 3.0;
    let start = js::max(0.0, node.num1("startIndex", 0.0).floor());
    let n = node.num1("numPoints", -1.0);
    let end = if n < 0.0 { count } else { js::min(count, start + n) };
    let first: Option<Rgb> = if s.diffuse.len() >= 3 { Some([s.diffuse[0], s.diffuse[1], s.diffuse[2]]) } else { None };
    let per_vertex = s.binding.starts_with("PER_VERTEX");
    let mut i = start;
    while i < end {
        let own: Option<Rgb> = if per_vertex && 3.0 * i + 2.0 < s.diffuse.len() as f64 {
            Some([pget(&s.diffuse, 3.0 * i), pget(&s.diffuse, 3.0 * i + 1.0), pget(&s.diffuse, 3.0 * i + 2.0)])
        } else {
            first
        };
        b.point(placed(&s.m, &s.coords, i).to_vec(), own);
        i += 1.0;
    }
}

/// The look a VRML 1.0 shape takes: the material's first colour when it is overall (or there is no face list), and its texture.
fn look1(b: &mut Build, s: &V1State, geo: Option<&Geo>) -> Look {
    let mut look = Look::default();
    if s.diffuse.len() >= 3 && (s.binding == "OVERALL" || s.binding == "DEFAULT" || geo.is_none()) {
        look.rgb = Some([s.diffuse[0], s.diffuse[1], s.diffuse[2]]);
    }
    if let Some(tex) = s.texture.as_ref().filter(|t| !t.is_empty()) {
        let mut fields: HashMap<String, Field> = HashMap::new();
        fields.insert("url".to_string(), Field::s(vec![tex.clone()]));
        let url_node = VNode { kind: "ImageTexture".to_string(), def: None, fields };
        look.texture = b.texture(&url_node);
    }
    if let Some(tt) = &s.tt {
        let c = tt.nums("center");
        let sc = tt.nums("scaleFactor");
        let tr = tt.nums("translation");
        look.tt = Some(Tt {
            c: [or_at(c, 0, 0.0), or_at(c, 1, 0.0)],
            s: [or_at(sc, 0, 1.0), or_at(sc, 1, 1.0)],
            r: tt.num1("rotation", 0.0),
            t: [or_at(tr, 0, 0.0), or_at(tr, 1, 0.0)],
        });
    }
    look
}
