//! The CityGML reader (../../src/read.ts), step for step, so it gives the TypeScript's MeshModel exactly. Its helpers
//! that rodeo-cityjson shares (BUILDING_LIKE, COLOUR, classByNormal, newell, unit, triangulate, cleanRing) are public.
//! JavaScript's rules come from rodeo_format::js (Number, Math, trim, split); the text of the warnings from jsx.rs.

use crate::jsx::{to_locale_en, to_value, txt, Text};
use crate::tree::{part_value, tree_top, Part, Rgb};
use rodeo_codecs::xml::{attr, parse_xml, XmlNode};
use rodeo_format::{earcut::earcut, js, Obj, Value};
use std::collections::{HashMap, HashSet};

/// A point or a corner: x, y, z.
pub type V3 = [f64; 3];

/// A polygon's rings in model coordinates (metres, or feet), its closing points dropped.
#[derive(Clone, Debug)]
pub struct Ring {
    pub outer: Vec<V3>,
    pub holes: Vec<Vec<V3>>,
}

const EARTH_RADIUS: f64 = 6378137.0;
const MAX_ATTRIBUTES: usize = 200;

/// The classes of objects whose geometry with no surface kind is classed by its normal: a building's, bridge's or tunnel's parts.
pub fn is_building_like(k: &str) -> bool {
    k.as_bytes().first().is_some_and(|b| b.is_ascii_uppercase())
        && matches!(
        k,
        "Building" | "BuildingPart" | "BuildingInstallation" | "IntBuildingInstallation" | "Room" | "BuildingFurniture" | "Bridge" | "BridgePart" | "BridgeInstallation" | "BridgeConstructionElement" | "Tunnel" | "TunnelPart" | "TunnelInstallation" | "HollowSpace"
    )
}

/// Every city class: an object is one of these, and a nested one is its own object within its parent's group.
fn is_city_class(k: &str) -> bool {
    // every city class starts with an upper-case letter: a lower-case element name is refused at once
    if !k.as_bytes().first().is_some_and(|b| b.is_ascii_uppercase()) {
        return false;
    }
    is_building_like(k)
        || matches!(
            k,
            "BridgeRoom" | "TransportationComplex" | "Road" | "Railway" | "Track" | "Square" | "TrafficArea" | "AuxiliaryTrafficArea" | "SolitaryVegetationObject" | "PlantCover" | "VegetationObject" | "WaterBody" | "LandUse" | "CityFurniture" | "GenericCityObject" | "ReliefFeature"
        )
}

/// The boundary surfaces a city object's solid is made of: each is one part's tag.
fn is_surface_kind(k: &str) -> bool {
    k.as_bytes().first().is_some_and(|b| b.is_ascii_uppercase())
        && matches!(
        k,
        "WallSurface" | "RoofSurface" | "GroundSurface" | "ClosureSurface" | "OuterCeilingSurface" | "OuterFloorSurface" | "InteriorWallSurface" | "FloorSurface" | "CeilingSurface" | "WaterSurface" | "WaterGroundSurface" | "WaterClosureSurface"
    )
}

fn is_opening(k: &str) -> bool {
    k == "Window" || k == "Door"
}

fn is_polygon(k: &str) -> bool {
    k == "Polygon" || k == "Triangle"
}

/// Default colours by tag (0..1), used when the file's appearance gives none.
pub fn colour_named(k: &str) -> Option<Rgb> {
    let c = |r: f64, g: f64, b: f64| Some(Rgb { r, g, b });
    match k {
        "RoofSurface" => c(0.6, 0.3, 0.22),
        "WallSurface" => c(0.85, 0.85, 0.85),
        "GroundSurface" => c(0.35, 0.35, 0.35),
        "ClosureSurface" => c(0.7, 0.7, 0.7),
        "OuterCeilingSurface" | "OuterFloorSurface" => c(0.8, 0.8, 0.8),
        "Window" => c(0.6, 0.8, 0.95),
        "Door" => c(0.45, 0.3, 0.15),
        "SolitaryVegetationObject" | "PlantCover" | "VegetationObject" => c(0.3, 0.6, 0.25),
        "WaterBody" | "WaterSurface" => c(0.2, 0.45, 0.75),
        "ReliefFeature" => c(0.55, 0.5, 0.4),
        _ => None,
    }
}

/// Elements that hold geometry or other objects, never an attribute.
fn is_not_attribute(k: &str) -> bool {
    is_city_class(k)
        || is_surface_kind(k)
        || is_opening(k)
        || is_polygon(k)
        || matches!(
            k,
            "LinearRing"
                | "Ring"
                | "posList"
                | "pos"
                | "coordinates"
                | "Envelope"
                | "Point"
                | "LineString"
                | "Curve"
                | "Surface"
                | "Solid"
                | "Shell"
                | "MultiSurface"
                | "MultiCurve"
                | "MultiPoint"
                | "MultiSolid"
                | "CompositeSurface"
                | "CompositeSolid"
                | "CompositeCurve"
                | "TriangulatedSurface"
                | "TIN"
                | "OrientableSurface"
                | "ImplicitGeometry"
                | "appearance"
                | "appearanceMember"
                | "Appearance"
        )
}

/// Code-list values (a building's class, function and usage) stay text even when they look like numbers.
fn is_code(k: &str) -> bool {
    matches!(k, "class" | "function" | "usage" | "roofType")
}

/// Generic attribute elements, CityGML 1 and 2 (lower case) and 3 (upper case), to the kind they hold.
fn generic_kind(k: &str) -> Option<&'static str> {
    match k {
        "stringAttribute" | "dateAttribute" | "uriAttribute" | "StringAttribute" | "DateAttribute" | "UriAttribute" | "CodeAttribute" => Some("text"),
        "intAttribute" | "doubleAttribute" | "measureAttribute" | "IntAttribute" | "DoubleAttribute" | "MeasureAttribute" => Some("number"),
        _ => None,
    }
}

/// The class of a surface by its normal (z up): a roof faces up, a ground down, anything else is a wall.
pub fn class_by_normal(nz: f64) -> &'static str {
    if nz > 0.5 {
        return "RoofSurface";
    }
    if nz < -0.5 {
        return "GroundSurface";
    }
    "WallSurface"
}

/// Newell's normal of a ring, not normalised.
pub fn newell(ring: &[V3]) -> V3 {
    let (mut x, mut y, mut z) = (0.0, 0.0, 0.0);
    let n = ring.len();
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        x += (p[1] - q[1]) * (p[2] + q[2]);
        y += (p[2] - q[2]) * (p[0] + q[0]);
        z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    [x, y, z]
}

fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: &V3, b: &V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// unit(a): a / its length, or zero for a zero (or NaN) vector.
pub fn unit(a: &V3) -> V3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    if l > 0.0 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// A polygon's outer ring and holes as triangles, each face flat x, y, z corners. The triangles are wound as the
/// outer ring's normal says (flipped when `flip`), and triangulated in the ring's own plane by earcut.
pub fn triangulate(ring: &Ring, flip: bool) -> Vec<[f64; 9]> {
    let n = unit(&newell(&ring.outer));
    if n[0] == 0.0 && n[1] == 0.0 && n[2] == 0.0 {
        return Vec::new();
    }
    let helper: V3 = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = unit(&cross(&n, &helper));
    let v = cross(&n, &u);
    // sized up front: a city model triangulates hundreds of thousands of small rings, and growing these was a third of the time
    let count = ring.outer.len() + ring.holes.iter().map(|h| h.len()).sum::<usize>();
    let mut all: Vec<V3> = Vec::with_capacity(count);
    let mut flat: Vec<f64> = Vec::with_capacity(count * 2);
    let mut hole_at: Vec<usize> = Vec::with_capacity(ring.holes.len());
    let rings = std::iter::once(&ring.outer).chain(ring.holes.iter());
    for (i, r) in rings.enumerate() {
        if i > 0 {
            hole_at.push(all.len());
        }
        for p in r {
            all.push(*p);
            flat.push(dot(p, &u));
            flat.push(dot(p, &v));
        }
    }
    let tris = earcut(&flat, &hole_at, 2);
    let mut out: Vec<[f64; 9]> = Vec::with_capacity(tris.len() / 3);
    let mut t = 0;
    while t + 2 < tris.len() {
        let a = all[tris[t]];
        let mut b = all[tris[t + 1]];
        let mut c = all[tris[t + 2]];
        let area = dot(&cross(&[b[0] - a[0], b[1] - a[1], b[2] - a[2]], &[c[0] - a[0], c[1] - a[1], c[2] - a[2]]), &n);
        t += 3;
        if area.abs() < 1e-12 {
            continue;
        }
        if area < 0.0 {
            std::mem::swap(&mut b, &mut c);
        }
        if flip {
            std::mem::swap(&mut b, &mut c);
        }
        out.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
    }
    out
}

/// A ring's points with repeats (the closing point, and two in a row) taken out; None when fewer than three are left.
pub fn clean_ring(pts: &[V3]) -> Option<Vec<V3>> {
    let mut out: Vec<V3> = Vec::new();
    for p in pts {
        let differs = match out.last() {
            None => true,
            Some(last) => last[0] != p[0] || last[1] != p[1] || last[2] != p[2],
        };
        if differs {
            out.push(*p);
        }
    }
    while out.len() > 1 {
        let (f, l) = (out[0], out[out.len() - 1]);
        if f[0] == l[0] && f[1] == l[1] && f[2] == l[2] {
            out.pop();
        } else {
            break;
        }
    }
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

/// The element's name without its namespace prefix ("gml:posList" is "posList").
fn local(name: &str) -> &str {
    match name.find(':') {
        Some(c) => &name[c + 1..],
        None => name,
    }
}

fn kids_named<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    node.children.iter().filter(|c| local(&c.name) == name).collect()
}

fn kid<'a>(node: Option<&'a XmlNode>, name: &str) -> Option<&'a XmlNode> {
    node.and_then(|n| n.children.iter().find(|c| local(&c.name) == name))
}

/// Every element at or under `node` (document order, `node` included) with this name.
fn every<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    let mut out = Vec::new();
    let mut todo: Vec<&'a XmlNode> = vec![node];
    while let Some(next) = todo.pop() {
        if local(&next.name) == name {
            out.push(next);
        }
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

/// Every element at or under `root` (document order).
fn preorder(root: &XmlNode) -> Vec<&XmlNode> {
    let mut out = Vec::new();
    let mut todo: Vec<&XmlNode> = vec![root];
    while let Some(next) = todo.pop() {
        out.push(next);
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

/// The numbers in a text, in order; a token that is not a number is left out.
fn numbers_of(text: &str) -> Vec<f64> {
    let mut out = Vec::new();
    for s in js::split_ws_iter(text) {
        if s.is_empty() {
            continue;
        }
        let v = js::to_number(s);
        if v.is_finite() {
            out.push(v);
        }
    }
    out
}

fn id_of(el: &XmlNode) -> Option<&str> {
    attr(el, "gml:id").or_else(|| attr(el, "id"))
}

/// The version the root names in its CityGML namespace (http://www.opengis.net/citygml/2.0 and so on).
fn version_of(root: &XmlNode) -> &'static str {
    for (key, value) in &root.attrs {
        if !key.starts_with("xmlns") {
            continue;
        }
        for v in ["1.0", "2.0", "3.0"] {
            for scheme in ["http://", "https://"] {
                let base = format!("{scheme}www.opengis.net/citygml/{v}");
                if *value == base || *value == format!("{base}/") {
                    return v;
                }
            }
        }
    }
    "unknown"
}

/// The number of values in each position: srsDimension when it is a whole number of at least 1, else 3 (the
/// TypeScript's `Number(x) || 3`, which read a negative dimension as an endless loop).
fn dim_of(p: &XmlNode) -> usize {
    let d = match attr(p, "srsDimension") {
        Some(v) => js::to_number(v),
        None => f64::NAN,
    };
    if d.is_finite() && d.fract() == 0.0 && d >= 1.0 {
        d as usize
    } else {
        3
    }
}

/// The pos and posList elements at or under `el`, in document order.
fn position_elements(el: &XmlNode) -> Vec<&XmlNode> {
    let mut out = Vec::new();
    let mut todo: Vec<&XmlNode> = vec![el];
    while let Some(next) = todo.pop() {
        let k = local(&next.name);
        if k == "pos" || k == "posList" {
            out.push(next);
        }
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

/// The coordinates a position's numbers give: the converter for real geometry (CRS aware), or the raw numbers for a
/// reference point.
pub enum Conv {
    /// the file's CRS: converted from degrees about lat0, lon0 when geographic, else as they are
    Geo { geographic: bool, lat0: f64, lon0: f64 },
    /// an implicit geometry's placement: the row-major matrix, then the reference point
    Place { m: [f64; 16], refp: Vec<f64> },
}

fn at_or_zero(raw: &[f64], i: usize) -> f64 {
    raw.get(i).copied().unwrap_or(0.0)
}

impl Conv {
    fn apply(&self, raw: &[f64]) -> V3 {
        match self {
            Conv::Geo { geographic, lat0, lon0 } => {
                if !*geographic {
                    return [at_or_zero(raw, 0), at_or_zero(raw, 1), at_or_zero(raw, 2)];
                }
                let rad = std::f64::consts::PI / 180.0;
                let lat = at_or_zero(raw, 0);
                let lon = at_or_zero(raw, 1);
                [EARTH_RADIUS * (lon - lon0) * rad * js::cos(lat0 * rad), EARTH_RADIUS * (lat - lat0) * rad, at_or_zero(raw, 2)]
            }
            Conv::Place { m, refp } => {
                let x = at_or_zero(raw, 0);
                let y = at_or_zero(raw, 1);
                let z = at_or_zero(raw, 2);
                let r = |k: usize| refp.get(k).copied().unwrap_or(f64::NAN);
                [
                    m[0] * x + m[1] * y + m[2] * z + m[3] + r(0),
                    m[4] * x + m[5] * y + m[6] * z + m[7] + r(1),
                    m[8] * x + m[9] * y + m[10] * z + m[11] + r(2),
                ]
            }
        }
    }
}

/// The positions of an element, in order, converted by `conv`; a position with fewer numbers than its dimension is
/// left out.
fn positions_of(el: &XmlNode, conv: &Conv) -> Vec<V3> {
    let mut out = Vec::new();
    for p in position_elements(el) {
        let dim = dim_of(p);
        let n = numbers_of(&p.text);
        let mut i = 0;
        while i + dim <= n.len() {
            out.push(conv.apply(&n[i..i + dim]));
            i += dim;
        }
    }
    out
}

/// The first position of an element as its raw numbers (positionsOf with an identity converter, first).
fn first_raw(el: &XmlNode) -> Option<Vec<f64>> {
    for p in position_elements(el) {
        let dim = dim_of(p);
        let n = numbers_of(&p.text);
        if dim <= n.len() {
            return Some(n[..dim].to_vec());
        }
    }
    None
}

/// A polygon's exterior ring and its interior rings (holes), in model coordinates; None when it has no usable exterior.
fn ring_of(poly: &XmlNode, conv: &Conv) -> Option<Ring> {
    let ext = kid(Some(poly), "exterior")?;
    let outer = clean_ring(&positions_of(ext, conv))?;
    let mut holes = Vec::new();
    for h in kids_named(poly, "interior") {
        if let Some(hole) = clean_ring(&positions_of(h, conv)) {
            holes.push(hole);
        }
    }
    Some(Ring { outer, holes })
}

/// The name a city object gives itself (gml:name), else its gml:id, else its class.
fn name_of(node: &XmlNode, cls: &str) -> String {
    if let Some(n) = kid(Some(node), "name").map(|x| js::trim(&x.text)) {
        if !n.is_empty() {
            return n.to_string();
        }
    }
    if let Some(id) = id_of(node) {
        if !id.is_empty() {
            return id.to_string();
        }
    }
    cls.to_string()
}

/// A tree point's or line's coordinates in model units, from a position or a line list.
fn line_points(el: &XmlNode, conv: &Conv) -> Option<Vec<f64>> {
    let pts = positions_of(el, conv);
    if pts.len() < 2 {
        return None;
    }
    Some(pts.iter().flat_map(|p| p.iter().copied()).collect())
}

/// One Object Info property, as the importer reads a part's sets.
#[derive(Clone, Debug)]
pub struct Prop {
    pub name: String,
    pub kind: &'static str,
    pub value: PropVal,
}

#[derive(Clone, Debug)]
pub enum PropVal {
    Text(String),
    Num(f64),
    Bool(bool),
}

fn prop_text(v: &PropVal) -> String {
    match v {
        PropVal::Text(s) => s.clone(),
        PropVal::Num(n) => js::num_to_string(*n),
        PropVal::Bool(b) => if *b { "true" } else { "false" }.to_string(),
    }
}

/// /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
fn is_number_text(s: &str) -> bool {
    let b = s.as_bytes();
    let n = b.len();
    let mut i = 0;
    if i < n && (b[i] == b'-' || b[i] == b'+') {
        i += 1;
    }
    let digits = |from: usize| -> usize {
        let mut j = from;
        while j < n && b[j].is_ascii_digit() {
            j += 1;
        }
        j
    };
    let d = digits(i);
    if d > i {
        i = d;
        if i < n && b[i] == b'.' {
            i = digits(i + 1);
        }
    } else if i < n && b[i] == b'.' {
        let e = digits(i + 1);
        if e == i + 1 {
            return false;
        }
        i = e;
    } else {
        return false;
    }
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < n && (b[j] == b'-' || b[j] == b'+') {
            j += 1;
        }
        let e = digits(j);
        if e > j {
            i = e;
        }
    }
    i == n
}

#[derive(Default)]
struct AttrState {
    out: Vec<Prop>,
    at: HashMap<String, usize>,
}

fn add(st: &mut AttrState, name: String, kind: &'static str, raw: &str) {
    let text = js::trim(raw);
    if text.is_empty() || st.out.len() >= MAX_ATTRIBUTES {
        return;
    }
    let lower = text.to_ascii_lowercase();
    let (kind, value) = if kind == "number" && is_number_text(text) {
        ("number", PropVal::Num(js::to_number(text)))
    } else if kind == "boolean" && matches!(lower.as_str(), "true" | "false" | "1" | "0") {
        ("boolean", PropVal::Bool(lower == "true" || lower == "1"))
    } else {
        ("text", PropVal::Text(text.to_string()))
    };
    if let Some(&seen) = st.at.get(&name) {
        let joined = format!("{}; {}", prop_text(&st.out[seen].value), text);
        st.out[seen] = Prop { name, kind: "text", value: PropVal::Text(joined) };
        return;
    }
    st.at.insert(name.clone(), st.out.len());
    st.out.push(Prop { name, kind, value });
}

/// A plain value's kind from its text: a number (not a code or a zero-led number) or text.
fn plain_kind(k: &str, el: &XmlNode) -> &'static str {
    if is_code(k) || attr(el, "codeSpace").is_some() {
        return "text";
    }
    let t = js::trim(&el.text);
    if t == "true" || t == "false" {
        return "boolean";
    }
    let b = t.as_bytes();
    if b.len() >= 2 && b[0] == b'0' && b[1].is_ascii_digit() {
        "text"
    } else {
        "number"
    }
}

/// A unit for a property name: " (m)" from uom="m", "#m", "urn:adv:uom:m" or "urn:ogc:def:uom:UCUM::m"; "" when none.
fn uom_of(el: Option<&XmlNode>) -> String {
    let Some(el) = el else { return String::new() };
    let Some(u) = attr(el, "uom") else { return String::new() };
    match js::trim(u).split(|c| c == '#' || c == ':').filter(|s| !s.is_empty()).last() {
        Some(x) => format!(" ({x})"),
        None => String::new(),
    }
}

fn generic_attr(st: &mut AttrState, el: &XmlNode, prefix: &str) {
    let k = local(&el.name);
    if let Some(kind) = generic_kind(k) {
        let name: Option<String> = match attr(el, "name") {
            Some(n) => Some(n.to_string()),
            None => kid(Some(el), "name").map(|x| js::trim(&x.text).to_string()),
        };
        let v = kid(Some(el), "value");
        if let (Some(name), Some(v)) = (name, v) {
            if !name.is_empty() {
                add(st, format!("{prefix}{name}{}", uom_of(Some(v))), kind, &v.text);
            }
        }
        return;
    }
    if k == "genericAttributeSet" || k == "GenericAttributeSet" {
        let set: String = match attr(el, "name") {
            Some(n) => n.to_string(),
            None => match kid(Some(el), "name") {
                Some(x) => js::trim(&x.text).to_string(),
                None => "set".to_string(),
            },
        };
        for c in &el.children {
            let ck = local(&c.name);
            if ck == "name" {
                continue;
            }
            let p = format!("{prefix}{set}.");
            if ck == "genericAttribute" || ck == "value" {
                for g in &c.children {
                    generic_attr(st, g, &p);
                }
            } else {
                generic_attr(st, c, &p);
            }
        }
    }
}

fn leaves_attr(st: &mut AttrState, el: &XmlNode, prefix: &str) {
    if el.children.is_empty() {
        let uom = uom_of(Some(el));
        let kind = if uom.is_empty() { "text" } else { "number" };
        add(st, format!("{prefix}.{}{uom}", local(&el.name)), kind, &el.text);
        return;
    }
    for c in &el.children {
        leaves_attr(st, c, prefix);
    }
}

fn holds_geometry(node: &XmlNode) -> bool {
    node.children.iter().any(|c| {
        let k = local(&c.name);
        is_not_attribute(k) || k.starts_with("lod") || holds_geometry(c)
    })
}

/// A city object's own attributes, as Object Info properties (see read.ts's attributesOf).
fn attributes_of(node: &XmlNode) -> Vec<Prop> {
    let mut st = AttrState::default();
    for c in &node.children {
        let k = local(&c.name);
        if k == "name" || k.starts_with("lod") || is_not_attribute(k) {
            continue;
        }
        if generic_kind(k).is_some() || k == "genericAttributeSet" {
            generic_attr(&mut st, c, "");
            continue;
        }
        if k == "genericAttribute" {
            for g in &c.children {
                generic_attr(&mut st, g, "");
            }
            continue;
        }
        if c.children.is_empty() {
            let kind = plain_kind(k, c);
            add(&mut st, format!("{k}{}", uom_of(Some(c))), kind, &c.text);
            continue;
        }
        if !holds_geometry(c) {
            leaves_attr(&mut st, c, k);
        }
    }
    st.out
}

fn extras_value(props: &[Prop]) -> Value {
    let items: Vec<Value> = props
        .iter()
        .map(|p| {
            let v = match &p.value {
                PropVal::Text(s) => Value::Str(s.clone()),
                PropVal::Num(n) => Value::Num(*n),
                PropVal::Bool(b) => Value::Bool(*b),
            };
            Obj::new().set("name", p.name.as_str()).set("kind", p.kind).set("value", v).into()
        })
        .collect();
    Obj::new().set("ifc", Obj::new().set("psets", Obj::new().set("CityGML attributes", Value::Arr(items)))).into()
}

struct Bucket {
    name: Text,
    group: Text,
    tag: Text,
    color: Option<Rgb>,
    extras: Option<Value>,
    /// the triangles' corners, nine numbers a triangle
    xyz: Vec<f64>,
}

/// An object being read: its group (the top-level one), its own name, its class, and its extras key.
struct Who {
    top: Text,
    own: Text,
    cls: Text,
    /// top, U+0001, own
    key: Text,
}

/// The state a file's objects are read into, shared by every object.
struct Ctx<'a> {
    ids: HashMap<&'a str, &'a XmlNode>,
    colour_of: HashMap<String, Rgb>,
    buckets: Vec<Bucket>,
    bucket_index: HashMap<Text, usize>,
    points: Vec<(V3, Text)>,
    lines: Vec<(Vec<f64>, Text)>,
    used: HashSet<usize>,
    skipped: Vec<(String, f64)>,
    counts: Vec<(String, f64)>,
    count_index: HashMap<String, usize>,
    geographic: bool,
    implicit: usize,
    cut: usize,
    extras_of: HashMap<Text, Value>,
}

fn skip(ctx: &mut Ctx, kind: &str, n: f64) {
    match ctx.skipped.iter_mut().find(|(k, _)| k == kind) {
        Some(e) => e.1 += n,
        None => ctx.skipped.push((kind.to_string(), n)),
    }
}

fn count(ctx: &mut Ctx, cls: &str) {
    match ctx.count_index.get(cls) {
        Some(&i) => ctx.counts[i].1 += 1.0,
        None => {
            ctx.count_index.insert(cls.to_string(), ctx.counts.len());
            ctx.counts.push((cls.to_string(), 1.0));
        }
    }
}

/// The hole an opening makes in a polygon's plane (read.ts's holeOn): its outer ring projected onto the polygon's
/// plane, when the opening lies in the face and inside the outer ring. None when it does not lie in the face.
fn hole_on(outer: &[V3], cut: &[V3]) -> Option<Vec<V3>> {
    let n = unit(&newell(outer));
    if n[0] == 0.0 && n[1] == 0.0 && n[2] == 0.0 {
        return None;
    }
    let helper: V3 = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = unit(&cross(&n, &helper));
    let v = cross(&n, &u);
    let o = outer[0];
    let poly2: Vec<[f64; 2]> = outer.iter().map(|p| [dot(p, &u), dot(p, &v)]).collect();
    let mut size = 0.0_f64;
    for p in outer {
        for c in p {
            size = js::max(size, c.abs());
        }
    }
    let tol = size * 1e-9 + 1e-9;
    let ext = |k: usize| -> f64 {
        let hi = poly2.iter().fold(f64::NEG_INFINITY, |m, q| js::max(m, q[k]));
        let lo = poly2.iter().fold(f64::INFINITY, |m, q| js::min(m, q[k]));
        hi - lo
    };
    let depth_tol = 0.25 * js::min(ext(0), ext(1));
    let off = |p: &V3| dot(&n, &[p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
    for p in cut {
        if off(p).abs() > depth_tol {
            return None;
        }
    }
    let projected: Vec<V3> = cut
        .iter()
        .map(|p| {
            let d = off(p);
            [p[0] - d * n[0], p[1] - d * n[1], p[2] - d * n[2]]
        })
        .collect();
    let inside = |x: f64, y: f64| -> bool {
        let mut inn = false;
        let m = poly2.len();
        let mut j = m.wrapping_sub(1);
        for i in 0..m {
            let [xi, yi] = poly2[i];
            let [xj, yj] = poly2[j];
            if (yi > y) != (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
                inn = !inn;
            }
            j = i;
        }
        if inn {
            return true;
        }
        let mut j = m.wrapping_sub(1);
        for i in 0..m {
            let [xi, yi] = poly2[i];
            let [xj, yj] = poly2[j];
            let dx = xj - xi;
            let dy = yj - yi;
            let len2 = dx * dx + dy * dy;
            let t = if len2 > 0.0 { js::max(0.0, js::min(1.0, ((x - xi) * dx + (y - yi) * dy) / len2)) } else { 0.0 };
            if js::hypot2(x - (xi + t * dx), y - (yi + t * dy)) <= tol {
                return true;
            }
            j = i;
        }
        false
    };
    if projected.iter().all(|p| inside(dot(p, &u), dot(p, &v))) {
        Some(projected)
    } else {
        None
    }
}

/// Where a polygon's faces go: a Visit::Emit adds them to the buckets, a Visit::Rings collects the outer rings of
/// the openings (for the walls they cut).
enum Visit<'v, 'a> {
    Emit { tag: Option<Text>, surface: Option<&'a str>, who: &'v Who, conv: &'v Conv, cutters: &'v [Vec<V3>] },
    Rings { conv: &'v Conv, out: &'v mut Vec<Vec<V3>> },
}

fn area(r: &[V3]) -> f64 {
    let n = newell(r);
    js::hypot3(n[0], n[1], n[2]) / 2.0
}

fn middle(r: &[V3]) -> V3 {
    let mut m = [0.0; 3];
    for (k, mk) in m.iter_mut().enumerate() {
        let s = r.iter().fold(0.0, |s, p| s + p[k]);
        *mk = s / r.len() as f64;
    }
    m
}

/// Adds a polygon's faces to the bucket for its group, name, tag and colour. Openings lying in it are cut out as holes.
#[allow(clippy::too_many_arguments)]
fn emit_polygon<'a>(ctx: &mut Ctx<'a>, poly: &'a XmlNode, flip: bool, tag: &Option<Text>, surface: Option<&str>, who: &Who, conv: &Conv, cutters: &[Vec<V3>]) {
    if !ctx.used.insert(poly as *const XmlNode as usize) {
        return;
    }
    let Some(mut ring) = ring_of(poly, conv) else {
        skip(ctx, "polygon with no exterior", 1.0);
        return;
    };
    let wall = area(&ring.outer);
    let mut taken: Vec<(f64, V3)> = Vec::new();
    for cut in cutters {
        let Some(hole) = hole_on(&ring.outer, cut) else { continue };
        let a = area(&hole);
        if a <= wall * 1e-6 {
            continue;
        }
        let m = middle(&hole);
        let near = a.sqrt() * 0.01;
        if taken.iter().any(|(ta, tm)| (ta - a).abs() <= a * 0.01 && js::hypot3(tm[0] - m[0], tm[1] - m[1], tm[2] - m[2]) <= near) {
            continue;
        }
        taken.push((a, m));
        ring.holes.push(hole);
        ctx.cut += 1;
    }
    let faces = triangulate(&ring, flip);
    if faces.is_empty() {
        skip(ctx, "degenerate polygon", 1.0);
        return;
    }
    let kind: Text = match tag {
        Some(t) => t.clone(),
        None => {
            let n = unit(&newell(&ring.outer));
            txt(class_by_normal(if flip { -n[2] } else { n[2] }))
        }
    };
    let kind_name = String::from_utf16_lossy(&kind);
    let id = id_of(poly);
    let color = id
        .and_then(|i| ctx.colour_of.get(i).copied())
        .or_else(|| surface.and_then(|s| ctx.colour_of.get(s).copied()))
        .or_else(|| colour_named(&kind_name));
    let mut key: Text = who.key.clone();
    key.push(1);
    key.extend(&kind);
    key.push(1);
    if let Some(c) = color {
        key.extend(txt(&format!("{},{},{}", js::num_to_string(c.r), js::num_to_string(c.g), js::num_to_string(c.b))));
    }
    let idx = match ctx.bucket_index.get(&key) {
        Some(&i) => i,
        None => {
            let mut name = who.own.clone();
            name.push(b' ' as u16);
            name.extend(&kind);
            let extras = ctx.extras_of.get(&who.key).cloned();
            ctx.buckets.push(Bucket { name, group: who.top.clone(), tag: kind.clone(), color, extras, xyz: Vec::new() });
            let i = ctx.buckets.len() - 1;
            ctx.bucket_index.insert(key, i);
            i
        }
    };
    let xyz = &mut ctx.buckets[idx].xyz;
    xyz.reserve(faces.len() * 9);
    for f in &faces {
        xyz.extend_from_slice(f);
    }
}

/// Calls the visit for each polygon under `node`, following xlink:href references (resolved by gml:id) and flipping
/// under an OrientableSurface with orientation "-". With `skip_openings`, a window's or door's polygons are left out.
fn polygons_under<'a>(ctx: &mut Ctx<'a>, node: &'a XmlNode, flip: bool, skip_openings: bool, visit: &mut Visit<'_, 'a>, depth: usize) {
    if depth > 40 {
        return;
    }
    for c in &node.children {
        let k = local(&c.name);
        if is_city_class(k) || (skip_openings && (k == "opening" || is_opening(k))) {
            continue;
        }
        let f = if k == "OrientableSurface" && attr(c, "orientation") == Some("-") { !flip } else { flip };
        let href = attr(c, "xlink:href").or_else(|| attr(c, "href"));
        let target: Option<&'a XmlNode> = href.and_then(|h| ctx.ids.get(h.strip_prefix('#').unwrap_or(h)).copied());
        if href.is_some() && target.is_none() {
            skip(ctx, "reference to a polygon not in the file", 1.0);
            continue;
        }
        let at: &'a XmlNode = target.unwrap_or(c);
        if is_polygon(local(&at.name)) {
            visit_polygon(ctx, at, f, visit);
        } else {
            polygons_under(ctx, at, f, skip_openings, visit, depth + 1);
        }
    }
}

fn visit_polygon<'a>(ctx: &mut Ctx<'a>, poly: &'a XmlNode, flip: bool, visit: &mut Visit<'_, 'a>) {
    match visit {
        Visit::Emit { tag, surface, who, conv, cutters } => {
            let (surface, who, conv, cutters) = (*surface, *who, *conv, *cutters);
            emit_polygon(ctx, poly, flip, tag, surface, who, conv, cutters);
        }
        Visit::Rings { conv, out } => {
            if let Some(r) = ring_of(poly, conv) {
                out.push(r.outer);
            }
        }
    }
}

/// The outer rings of the windows and doors under a boundary surface.
fn opening_rings<'a>(ctx: &mut Ctx<'a>, conv: &Conv, node: &'a XmlNode, out: &mut Vec<Vec<V3>>) {
    for c in &node.children {
        let k = local(&c.name);
        if is_city_class(k) || is_surface_kind(k) {
            continue;
        }
        if is_opening(k) {
            let mut v = Visit::Rings { conv, out: &mut *out };
            polygons_under(ctx, c, false, false, &mut v, 0);
            continue;
        }
        opening_rings(ctx, conv, c, out);
    }
}

/// Pass two: the polygons, points and lines of an object not taken as a surface, opening or implicit geometry.
fn leftover<'a>(ctx: &mut Ctx<'a>, conv: &Conv, node: &'a XmlNode, flip: bool, depth: usize, who: &Who, tag: &Option<Text>) {
    if depth > 40 {
        return;
    }
    for c in &node.children {
        let k = local(&c.name);
        if is_city_class(k) || k == "ImplicitGeometry" {
            continue;
        }
        let f = if k == "OrientableSurface" && attr(c, "orientation") == Some("-") { !flip } else { flip };
        let href = attr(c, "xlink:href").or_else(|| attr(c, "href"));
        let target: Option<&'a XmlNode> = href.and_then(|h| ctx.ids.get(h.strip_prefix('#').unwrap_or(h)).copied());
        let at: &'a XmlNode = target.unwrap_or(c);
        let atn = local(&at.name);
        if is_polygon(atn) {
            emit_polygon(ctx, at, f, tag, None, who, conv, &[]);
        } else if atn == "Point" {
            if let Some(p) = positions_of(at, conv).first() {
                ctx.points.push((*p, who.cls.clone()));
            }
        } else if atn == "LineString" {
            if let Some(pts) = line_points(at, conv) {
                ctx.lines.push((pts, who.cls.clone()));
            }
        } else {
            leftover(ctx, conv, at, f, depth + 1, who, tag);
        }
    }
}

/// Pass one: boundary surfaces (each a tag of its own), windows and doors (their own parts), implicit geometry.
fn pass1<'a>(ctx: &mut Ctx<'a>, conv: &Conv, n: &'a XmlNode, who: &Who) {
    for c in &n.children {
        let k = local(&c.name);
        if is_city_class(k) {
            continue;
        }
        if is_surface_kind(k) {
            let surface = id_of(c);
            let mut cutters: Vec<Vec<V3>> = Vec::new();
            opening_rings(ctx, conv, c, &mut cutters);
            let mut v = Visit::Emit { tag: Some(txt(k)), surface, who, conv, cutters: &cutters };
            polygons_under(ctx, c, false, true, &mut v, 0);
            windows(ctx, conv, c, who);
            continue;
        }
        if is_opening(k) {
            let mut v = Visit::Emit { tag: Some(txt(k)), surface: id_of(c), who, conv, cutters: &[] };
            polygons_under(ctx, c, false, false, &mut v, 0);
            continue;
        }
        if k == "ImplicitGeometry" {
            implicit(ctx, c, who);
            continue;
        }
        pass1(ctx, conv, c, who);
    }
}

fn windows<'a>(ctx: &mut Ctx<'a>, conv: &Conv, n: &'a XmlNode, who: &Who) {
    for c in &n.children {
        let k = local(&c.name);
        if is_city_class(k) || is_surface_kind(k) {
            continue;
        }
        if is_opening(k) {
            let mut v = Visit::Emit { tag: Some(txt(k)), surface: id_of(c), who, conv, cutters: &[] };
            polygons_under(ctx, c, false, false, &mut v, 0);
            continue;
        }
        windows(ctx, conv, c, who);
    }
}

/// ImplicitGeometry: its template (relativeGMLGeometry) placed by transformationMatrix (row-major 4x4) and
/// referencePoint, the template's polygons flattened into parts. A library object (not inline) is counted.
fn implicit<'a>(ctx: &mut Ctx<'a>, el: &'a XmlNode, who: &Who) {
    ctx.implicit += 1;
    if ctx.geographic {
        skip(ctx, "implicit geometry in degrees", 1.0);
        return;
    }
    let Some(rel) = kid(Some(el), "relativeGMLGeometry") else {
        skip(ctx, "implicit geometry from a library object", 1.0);
        return;
    };
    let m_nums = numbers_of(kid(Some(el), "transformationMatrix").map(|x| x.text.as_str()).unwrap_or(""));
    let mut m = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
    if m_nums.len() == 16 {
        m.copy_from_slice(&m_nums);
    }
    let refp = kid(Some(el), "referencePoint").and_then(first_raw).unwrap_or_else(|| vec![0.0, 0.0, 0.0]);
    let place = Conv::Place { m, refp };
    let mut v = Visit::Emit { tag: Some(who.cls.clone()), surface: None, who, conv: &place, cutters: &[] };
    polygons_under(ctx, rel, false, false, &mut v, 0);
}

/// The nested city objects under a node (a building's parts, a road's traffic areas), not below one of them.
fn nested<'a>(n: &'a XmlNode, out: &mut Vec<&'a XmlNode>) {
    for c in &n.children {
        if is_city_class(local(&c.name)) {
            out.push(c);
        } else {
            nested(c, out);
        }
    }
}

/// Reads one city object (and, within it, its nested objects) into the context's buckets.
fn process_object<'a>(ctx: &mut Ctx<'a>, conv: &Conv, node: &'a XmlNode, group: Option<Text>) {
    let cls = local(&node.name);
    let own = txt(&name_of(node, cls));
    let top = group.unwrap_or_else(|| own.clone());
    count(ctx, cls);
    let mut key: Text = top.clone();
    key.push(1);
    key.extend(&own);
    if !ctx.extras_of.contains_key(&key) {
        let props = attributes_of(node);
        if !props.is_empty() {
            ctx.extras_of.insert(key.clone(), extras_value(&props));
        }
    }
    let who = Who { top: top.clone(), own, cls: txt(cls), key };
    pass1(ctx, conv, node, &who);
    let tag_for: Option<Text> = if is_building_like(cls) { None } else { Some(txt(cls)) };
    leftover(ctx, conv, node, false, 0, &who, &tag_for);
    let mut kids: Vec<&'a XmlNode> = Vec::new();
    nested(node, &mut kids);
    for child in kids {
        process_object(ctx, conv, child, Some(top.clone()));
    }
}

/// The EPSG code a CRS names (/EPSG[:/](?:[\d.]*[:/])?(\d{4,5})/i), if any.
fn epsg_code(crs: &str) -> Option<f64> {
    let b = crs.as_bytes();
    let n = b.len();
    let digits = |from: usize| -> usize {
        let mut j = from;
        while j < n && b[j].is_ascii_digit() {
            j += 1;
        }
        j
    };
    for p in 0..n {
        if n < p + 5 || !b[p..p + 4].eq_ignore_ascii_case(b"EPSG") || !(b[p + 4] == b':' || b[p + 4] == b'/') {
            continue;
        }
        let after = p + 5;
        // the optional group: a run of digits and dots, then a separator
        let mut run_end = after;
        while run_end < n && (b[run_end].is_ascii_digit() || b[run_end] == b'.') {
            run_end += 1;
        }
        let mut starts = Vec::new();
        if run_end < n && (b[run_end] == b':' || b[run_end] == b'/') {
            starts.push(run_end + 1);
        }
        starts.push(after);
        for s in starts {
            let e = digits(s);
            let len = (e - s).min(5);
            if len >= 4 {
                return js::to_number(std::str::from_utf8(&b[s..s + len]).unwrap_or("0")).into();
            }
        }
    }
    None
}

/// /\bft\b|\bfeet\b|\bfoot\b|ftus/i on a CRS.
fn names_feet(crs: &str) -> bool {
    let lower = crs.to_ascii_lowercase();
    let b = lower.as_bytes();
    let word_at = |w: &str| -> bool {
        let wb = w.as_bytes();
        let mut i = 0;
        while i + wb.len() <= b.len() {
            if &b[i..i + wb.len()] == wb {
                let before = i == 0 || !is_word(b[i - 1]);
                let after = i + wb.len() == b.len() || !is_word(b[i + wb.len()]);
                if before && after {
                    return true;
                }
            }
            i += 1;
        }
        false
    };
    word_at("ft") || word_at("feet") || word_at("foot") || lower.contains("ftus")
}

fn is_word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

/// Reads a CityGML file (versions 1.0, 2.0 and 3.0) into a MeshModel (read.ts's parseCityGml). Err with the message
/// the TypeScript throws.
pub fn parse_city_gml(text: &str) -> Result<Value, String> {
    if js::trim_start(text).starts_with('{') {
        return Err("this is a CityJSON file (JSON), not CityGML: it is read by the CityJSON reader (parseCityJson)".to_string());
    }
    let root = parse_xml(text)?;
    if local(&root.name) != "CityModel" {
        return Err("it isn't a CityGML file: its root element is not CityModel".to_string());
    }
    let version = version_of(&root);
    let mut warnings: Vec<String> = vec![if version == "unknown" { "CityGML (no version in the namespace)".to_string() } else { format!("CityGML {version}") }];

    let all = preorder(&root);
    let mut ids: HashMap<&str, &XmlNode> = HashMap::new();
    let mut srs: Option<&str> = None;
    let mut srs_dim: Option<&str> = None;
    for &el in &all {
        if let Some(id) = id_of(el) {
            ids.entry(id).or_insert(el);
        }
        if srs.is_none() {
            if let Some(s) = attr(el, "srsName") {
                srs = Some(s);
            }
        }
        if srs_dim.is_none() && local(&el.name) == "Envelope" {
            if let Some(d) = attr(el, "srsDimension") {
                srs_dim = Some(d);
            }
        }
    }
    let mut first_pos: Option<Vec<f64>> = None;
    for &el in &all {
        let k = local(&el.name);
        if k != "pos" && k != "posList" {
            continue;
        }
        let n = numbers_of(&el.text);
        if n.len() >= 2 {
            first_pos = Some(n);
            break;
        }
    }

    // The CRS: a geographic one (EPSG 4000 to 4999, or 6697 and 4979) is in degrees; one that names feet is in feet.
    let crs: &str = srs.unwrap_or("");
    let code = epsg_code(crs);
    let geographic = code.is_some_and(|c| (4000.0..5000.0).contains(&c) || c == 6697.0 || c == 4979.0);
    let feet = names_feet(crs);
    let (lat0, lon0) = match (&first_pos, geographic) {
        (Some(fp), true) => (fp[0], fp[1]),
        _ => (0.0, 0.0),
    };
    let conv = Conv::Geo { geographic, lat0, lon0 };
    let mm = if feet { 304.8 } else { 1000.0 };
    if crs.is_empty() {
        warnings.push("no srsName: coordinates read as metres, projected".to_string());
    } else if geographic {
        warnings.push(format!("CRS {crs} is geographic (degrees): converted to metres about the first position, an equirectangular approximation good to a few kilometres"));
    } else if feet {
        warnings.push(format!("CRS {crs} is in feet: kept in feet (1 foot = 304.8 mm)"));
    } else {
        warnings.push(format!("CRS {crs}: read as easting then northing, in metres"));
    }
    if srs_dim == Some("2") {
        warnings.push("the envelope has 2D positions: heights read as 0 where the positions have only two numbers".to_string());
    }

    // Colours: an X3DMaterial's diffuseColor colours the polygons or surfaces its targets name (the first one for a target).
    let mut colour_of: HashMap<String, Rgb> = HashMap::new();
    for sdm in every(&root, "surfaceDataMember") {
        let mat = every(sdm, "X3DMaterial").into_iter().next();
        let rgb = numbers_of(kid(mat, "diffuseColor").map(|x| x.text.as_str()).unwrap_or(""));
        let Some(_) = mat else { continue };
        if rgb.len() < 3 {
            continue;
        }
        let color = Rgb { r: rgb[0], g: rgb[1], b: rgb[2] };
        for t in every(sdm, "target") {
            if let Some(uri) = attr(t, "uri") {
                let uri = uri.strip_prefix('#').unwrap_or(uri);
                colour_of.entry(uri.to_string()).or_insert(color);
            }
        }
    }

    let mut ctx = Ctx {
        ids,
        colour_of,
        buckets: Vec::new(),
        bucket_index: HashMap::new(),
        points: Vec::new(),
        lines: Vec::new(),
        used: HashSet::new(),
        skipped: Vec::new(),
        counts: Vec::new(),
        count_index: HashMap::new(),
        geographic,
        implicit: 0,
        cut: 0,
        extras_of: HashMap::new(),
    };
    let textures = every(&root, "ParameterizedTexture").len() + every(&root, "GeoreferencedTexture").len();
    if textures > 0 {
        skip(&mut ctx, "texture", textures as f64);
    }

    // The city objects: each member of a cityObjectMember, whatever its class, with its nested objects.
    for member in every(&root, "cityObjectMember") {
        for c in &member.children {
            if local(&c.name) != "CityObjectGroup" {
                process_object(&mut ctx, &conv, c, None);
            }
        }
    }

    if !ctx.counts.is_empty() {
        let list: Vec<String> = ctx.counts.iter().map(|(k, n)| format!("{} {k}", to_locale_en(*n, 3))).collect();
        warnings.push(format!("read: {}", list.join(", ")));
    } else {
        warnings.push("the file holds no city objects Rodeo reads".to_string());
    }
    if ctx.implicit > 0 {
        let i = ctx.implicit;
        warnings.push(format!("{i} implicit geometr{} read", if i == 1 { "y" } else { "ies" }));
    }
    if textures > 0 {
        warnings.push(format!("{textures} texture(s) not read: the surfaces take their colour from the appearance's diffuse colour"));
    }
    if ctx.cut > 0 {
        warnings.push(format!("{} opening(s) cut out of their walls: a window or door and its wall share no area", ctx.cut));
    }

    // The parts, grouped by the object that holds them (the top-level one for a nested part).
    let parts: Vec<Part> = ctx.buckets.drain(..).map(|b| Part { name: b.name, xyz: b.xyz, tag: b.tag, group: b.group, color: b.color, extras: b.extras }).collect();
    let face_count: usize = parts.iter().map(|p| p.xyz.len() / 9).sum();
    warnings.push(format!("{} triangle(s) in {} part(s)", to_locale_en(face_count as f64, 3), parts.len()));

    // Where the model lies: the lower-left corner in metres, and the offset that would bring it to the origin.
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut see = |x: f64, y: f64| {
        min_x = js::min(min_x, x);
        min_y = js::min(min_y, y);
        max_x = js::max(max_x, x);
        max_y = js::max(max_y, y);
    };
    for p in &parts {
        for f in p.xyz.chunks_exact(9) {
            see(f[0], f[1]);
            see(f[3], f[4]);
            see(f[6], f[7]);
        }
    }
    for (pts, _) in &ctx.lines {
        let mut i = 0;
        while i + 2 < pts.len() {
            see(pts[i], pts[i + 1]);
            i += 3;
        }
    }
    for (at, _) in &ctx.points {
        see(at[0], at[1]);
    }
    if min_x != f64::INFINITY {
        let m = mm / 1000.0;
        let unit_name = if feet { "feet" } else { "metres" };
        let low_e = min_x * m;
        let low_n = min_y * m;
        warnings.push(format!(
            "extent {} m east by {} m north; lower-left corner at E {} m, N {} m",
            to_locale_en((max_x - min_x) * m, 1),
            to_locale_en((max_y - min_y) * m, 1),
            to_locale_en(low_e, 3),
            to_locale_en(low_n, 3)
        ));
        if low_e.abs() >= 10000.0 || low_n.abs() >= 10000.0 {
            warnings.push(format!(
                "city coordinates are large: the file's own origin is far from zero (in {unit_name}). The reader keeps them; the import moves the model's middle to the origin (nearOrigin in mesh.ts). The lower-left corner alone would shift by E {} m and N {} m",
                to_locale_en(-low_e, 3),
                to_locale_en(-low_n, 3)
            ));
        }
    }

    let skipped = {
        let mut o = Obj::new();
        for (k, n) in &ctx.skipped {
            o = o.set(k, *n);
        }
        o
    };
    let frame = Obj::new().set("mm", mm).set("yUp", false);
    let warn_val = Value::from(warnings);
    if !ctx.lines.is_empty() || !ctx.points.is_empty() {
        let mut top = tree_top(&parts);
        if !ctx.lines.is_empty() {
            let lines: Vec<Value> = ctx.lines.iter().map(|(pts, tag)| Obj::new().set("points", Value::Nums(pts.clone())).set("closed", false).set("tag", crate::jsx::to_value(tag)).into()).collect();
            top = top.set("lines", Value::Arr(lines));
        }
        if !ctx.points.is_empty() {
            let points: Vec<Value> = ctx.points.iter().map(|(at, tag)| Obj::new().set("at", Value::Nums(at.to_vec())).set("tag", to_value(tag)).into()).collect();
            top = top.set("points", Value::Arr(points));
        }
        let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
        Ok(Obj::new().set("parts", Value::Arr(Vec::new())).set("skipped", skipped).set("frame", frame).set("warnings", warn_val).set("tree", tree).into())
    } else {
        let list: Vec<Value> = parts.iter().map(part_value).collect();
        Ok(Obj::new().set("parts", Value::Arr(list)).set("skipped", skipped).set("frame", frame).set("warnings", warn_val).into())
    }
}
