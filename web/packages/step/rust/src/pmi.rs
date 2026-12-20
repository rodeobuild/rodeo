//! ../src/stepPmi.ts in Rust: the PMI of a STEP file read from its text. Graphical PMI (the polylines and triangulated
//! surfaces of an annotation), and the semantic PMI as Object Info sets by product: geometric tolerances with their
//! modifiers and datums, dimensional sizes and locations with their plus-minus limits, the measures of property
//! definitions, and the values a draughting callout links to. Strings are the TypeScript's: the file's bytes as Latin-1
//! characters (js::latin1), and the few characters the TypeScript writes itself (the minus sign, the circled M and L).
//! Each regex is the same scan by hand, on bytes, with JavaScript's whitespace (js::is_space).

use crate::assembly::product_name_of_definition;
use crate::layers::{is, is_ws, refs_of, strings_of, Ents, Layers, Stmt};
use crate::tess::{lines_of, subs_of, surface_triangles, tess_context, values_of, Arg, TessCtx};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

/// The tag of a PMI line that its annotation plane gives no name to.
pub const PMI_TAG: &str = "PMI";

/// The set a product's tolerances and dimensions are kept in (not "PMI": see stepPmi.ts).
pub const PMI_SET: &str = "Tolerances and dimensions";

/// The set a product's validation properties are kept in.
pub const VALIDATION_SET: &str = "Validation properties";

/// The affected-geometry measures a callout's validation property may carry.
const AFFECTED_GEOMETRY: [&str; 2] = ["affected area", "affected curve length"];

/// The skipped record of a reader: each reason with its count, in the order the reasons were first met (Object.entries).
#[derive(Clone, Debug, Default)]
pub struct Skipped(pub Vec<(String, f64)>);

impl Skipped {
    /// counts one more of `reason` (`skipped[reason] = (skipped[reason] ?? 0) + 1`)
    pub fn count(&mut self, reason: &str) {
        self.add(reason, 1.0);
    }

    /// adds `n` to `reason`'s count (`skipped[reason] = (skipped[reason] ?? 0) + n`)
    pub fn add(&mut self, reason: &str, n: f64) {
        match self.0.iter_mut().find(|(r, _)| r == reason) {
            Some(entry) => entry.1 += n,
            None => self.0.push((reason.to_string(), n)),
        }
    }
}

/// A polyline of an annotation, with the entity number of the annotation occurrence it is drawn for.
#[derive(Clone, Debug)]
pub struct PmiLine {
    pub points: Vec<f64>,
    pub tag: String,
    pub occurrence: f64,
}

/// A triangulated surface of an annotation: its triangles in millimetres, the annotation's name, the tag it is on.
#[derive(Clone, Debug)]
pub struct PmiSurface {
    pub tag: String,
    pub name: String,
    pub triangles: Vec<[f64; 9]>,
    pub occurrence: f64,
}

/// An Object Info property's value: a number, or the text of a tolerance or dimension line.
#[derive(Clone, Debug, PartialEq)]
pub enum PropValue {
    Num(f64),
    Text(String),
}

/// An Object Info property (`{ name, kind, value }`).
#[derive(Clone, Debug, PartialEq)]
pub struct Prop {
    pub name: String,
    pub kind: &'static str,
    pub value: PropValue,
}

/// A product: its PRODUCT_DEFINITION's entity number and its name ("" when it has none).
#[derive(Clone, Debug, PartialEq)]
pub struct Product {
    pub definition: f64,
    pub name: String,
}

/// A MEASURE_WITH_UNIT: its measure's type (LENGTH_MEASURE, ...), value, unit's entity number and the item's name.
#[derive(Clone, Debug, PartialEq)]
pub struct Measure {
    pub ty: String,
    pub value: f64,
    pub unit: Option<f64>,
    pub name: String,
}

/// The PMI sets of a file, by product in the Map's order: each product's sets in the record's order.
#[derive(Clone, Debug, Default)]
pub struct PmiSets {
    pub products: Vec<(String, Vec<(&'static str, Vec<Prop>)>)>,
    index: HashMap<String, usize>,
}

impl PmiSets {
    /// `out.get(product)` for the sets of a product, if it has any
    fn sets_of(&self, product: &str) -> Option<&Vec<(&'static str, Vec<Prop>)>> {
        self.index.get(product).map(|&i| &self.products[i].1)
    }

    /// put(product, set, prop): the prop appended to the product's set, the product and set made when new
    fn put(&mut self, product: &str, set: &'static str, prop: Prop) {
        let i = match self.index.get(product) {
            Some(&i) => i,
            None => {
                self.products.push((product.to_string(), Vec::new()));
                self.index.insert(product.to_string(), self.products.len() - 1);
                self.products.len() - 1
            }
        };
        let sets = &mut self.products[i].1;
        match sets.iter_mut().find(|(s, _)| *s == set) {
            Some((_, props)) => props.push(prop),
            None => sets.push((set, vec![prop])),
        }
    }
}

/// A Map keyed by a number, kept in insertion order, with a key's entry taken out (the TypeScript's Map.delete).
struct OrdSlots<V> {
    slots: Vec<Option<(f64, V)>>,
    index: HashMap<u64, usize>,
}

impl<V> OrdSlots<V> {
    fn new() -> Self {
        OrdSlots { slots: Vec::new(), index: HashMap::new() }
    }

    fn slot_mut(&mut self, key: f64, make: impl FnOnce() -> V) -> &mut V {
        let k = js::map_key(key);
        let i = match self.index.get(&k) {
            Some(&i) => i,
            None => {
                self.slots.push(Some((key, make())));
                self.index.insert(k, self.slots.len() - 1);
                self.slots.len() - 1
            }
        };
        &mut self.slots[i].as_mut().expect("a key present in the index has a slot").1
    }

    fn take(&mut self, key: f64) -> Option<V> {
        let i = self.index.remove(&js::map_key(key))?;
        self.slots[i].take().map(|(_, v)| v)
    }

    fn remaining(&self) -> impl Iterator<Item = &V> {
        self.slots.iter().flatten().map(|(_, v)| v)
    }
}

// ---- byte-level regex and string helpers (each a scan of the TypeScript's regex on the Latin-1 bytes) ----

fn ends_with(b: &[u8], s: &str) -> bool {
    b.ends_with(s.as_bytes())
}

fn starts_with(b: &[u8], s: &str) -> bool {
    b.starts_with(s.as_bytes())
}

fn is_class(b: u8) -> bool {
    b.is_ascii_uppercase() || b == b'_'
}

fn is_digits(s: &[u8]) -> bool {
    !s.is_empty() && s.iter().all(u8::is_ascii_digit)
}

/// JavaScript's `s.trim()` on the bytes.
fn trim_js(s: &[u8]) -> &[u8] {
    let mut a = 0;
    let mut e = s.len();
    while a < e && is_ws(s[a]) {
        a += 1;
    }
    while e > a && is_ws(s[e - 1]) {
        e -= 1;
    }
    &s[a..e]
}

/// The first string literal of an argument list as a JavaScript string ("" when it has none): `stringsOf(args)[0] ?? ""`.
fn first_string(args: &[u8]) -> String {
    strings_of(args).first().map(|s| js::latin1(s)).unwrap_or_default()
}

/// The string literals of an argument list as JavaScript strings.
fn strings_js(args: &[u8]) -> Vec<String> {
    strings_of(args).iter().map(|s| js::latin1(s)).collect()
}

/// `/([A-Z_]+_MEASURE)\(\s*([-+0-9.Ee]+)\s*\)/`: the leftmost match's measure type and number, as bytes. A run of
/// capitals and underscores ends where its `(` is, so only the run's first character can start a match.
fn find_measure(s: &[u8]) -> Option<(&[u8], &[u8])> {
    let n = s.len();
    let mut a = 0;
    while a < n {
        if !is_class(s[a]) {
            a += 1;
            continue;
        }
        let mut r = a;
        while r < n && is_class(s[r]) {
            r += 1;
        }
        if r - a >= 9 && s.get(r) == Some(&b'(') && &s[r - 8..r] == b"_MEASURE" {
            if let Some(num) = measure_number(s, r + 1) {
                return Some((&s[a..r], num));
            }
        }
        a = r;
    }
    None
}

/// The number in `\(\s*([-+0-9.Ee]+)\s*\)` after the `(` at `p - 1`, or None.
fn measure_number(s: &[u8], mut p: usize) -> Option<&[u8]> {
    let n = s.len();
    while p < n && is_ws(s[p]) {
        p += 1;
    }
    let start = p;
    while p < n && matches!(s[p], b'-' | b'+' | b'0'..=b'9' | b'.' | b'E' | b'e') {
        p += 1;
    }
    if p == start {
        return None;
    }
    let num = &s[start..p];
    while p < n && is_ws(s[p]) {
        p += 1;
    }
    (s.get(p) == Some(&b')')).then_some(num)
}

/// `/\.([A-Z_]+)\./g` over the bytes: each match's capitals, in order, without overlap.
fn modifier_names(s: &[u8]) -> Vec<&[u8]> {
    let n = s.len();
    let mut out = Vec::new();
    let mut i = 0;
    while i < n {
        if s[i] == b'.' {
            let mut r = i + 1;
            while r < n && is_class(s[r]) {
                r += 1;
            }
            if r > i + 1 && s.get(r) == Some(&b'.') {
                out.push(&s[i + 1..r]);
                i = r + 1;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// `args.replace(/'[^']*'/g, "")`
fn without_quoted(s: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'\'' {
            if let Some(j) = s[i + 1..].iter().position(|&c| c == b'\'') {
                i += j + 2;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// `/^(\$|\.[A-Z]+\.)\s*,\s*\.METRE\.$/` on a trimmed string: the SI prefix's own bytes ("$" or ".MILLI.").
fn si_prefix(t: &[u8]) -> Option<&[u8]> {
    let (prefix, rest) = match *t.first()? {
        b'$' => (&t[..1], &t[1..]),
        b'.' => {
            let mut r = 1;
            while r < t.len() && t[r].is_ascii_uppercase() {
                r += 1;
            }
            if r == 1 || t.get(r) != Some(&b'.') {
                return None;
            }
            (&t[..=r], &t[r + 1..])
        }
        _ => return None,
    };
    let mut p = 0;
    while p < rest.len() && is_ws(rest[p]) {
        p += 1;
    }
    if rest.get(p) != Some(&b',') {
        return None;
    }
    p += 1;
    while p < rest.len() && is_ws(rest[p]) {
        p += 1;
    }
    (&rest[p..] == b".METRE.").then_some(prefix)
}

/// `/validation property/i`: ASCII letters compared without case.
fn has_validation_property(s: &str) -> bool {
    let needle = b"validation property";
    s.as_bytes().windows(needle.len()).any(|w| w.eq_ignore_ascii_case(needle))
}

/// `/(^|_)LENGTH_MEASURE$/` on an entity type.
fn is_length_measure(ty: &[u8]) -> bool {
    ty == b"LENGTH_MEASURE" || ends_with(ty, "_LENGTH_MEASURE")
}

/// `/^(DIMENSIONAL_SIZE|DIMENSIONAL_LOCATION|DATUM_FEATURE|PLACED_DATUM_TARGET_FEATURE|GEOMETRIC_TOLERANCE|[A-Z_]+_TOLERANCE)$/`
fn is_pmi_element(ty: &[u8]) -> bool {
    matches!(ty, b"DIMENSIONAL_SIZE" | b"DIMENSIONAL_LOCATION" | b"DATUM_FEATURE" | b"PLACED_DATUM_TARGET_FEATURE" | b"GEOMETRIC_TOLERANCE")
        || (ty.len() >= 11 && ty.iter().all(|&c| is_class(c)) && ends_with_bytes(ty, b"_TOLERANCE"))
}

fn ends_with_bytes(b: &[u8], s: &[u8]) -> bool {
    b.ends_with(s)
}

/// The entity's simple parts: itself, or a complex instance's parts (`e.type === "" ? subsOf(e.args) : [e]`).
pub fn parts_of(e: Stmt<'_>) -> Vec<Stmt<'_>> {
    if e.ty.is_empty() {
        subs_of(e.args)
    } else {
        vec![e]
    }
}

/// The argument at `i` when it is a reference, its entity number (`(v[i] as Ref)?.ref`).
fn ref_at(v: &[Arg], i: usize) -> Option<f64> {
    match v.get(i) {
        Some(Arg::Ref(r)) => Some(*r),
        _ => None,
    }
}

/// The entities that are a graphical PMI annotation.
pub fn is_occurrence(ty: &[u8]) -> bool {
    matches!(ty, b"TESSELLATED_ANNOTATION_OCCURRENCE" | b"ANNOTATION_OCCURRENCE" | b"ANNOTATION_CURVE_OCCURRENCE" | b"ANNOTATION_FILL_AREA_OCCURRENCE")
}

/// The sets a holder of an annotation's surfaces and lines may be.
fn is_holder(ty: &[u8]) -> bool {
    matches!(ty, b"TESSELLATED_GEOMETRIC_SET" | b"GEOMETRIC_SET" | b"GEOMETRIC_CURVE_SET")
}

/// The planes each annotation is drawn on, by the annotation's entity (keyed by js::map_key): the ANNOTATION_PLANE's name,
/// followed through its callouts (three levels).
pub fn annotation_planes_of(ents: &Ents) -> HashMap<u64, String> {
    let mut plane_of: HashMap<u64, String> = HashMap::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "ANNOTATION_PLANE") {
            continue;
        }
        let name = first_string(e.args);
        if name.is_empty() {
            continue;
        }
        let mut seen: HashSet<u64> = HashSet::new();
        for r in refs_of(e.args) {
            visit_plane(ents, r, 0, &name, &mut seen, &mut plane_of);
        }
    }
    plane_of
}

fn visit_plane(ents: &Ents, id: f64, depth: u32, name: &str, seen: &mut HashSet<u64>, plane_of: &mut HashMap<u64, String>) {
    if depth > 3 || !seen.insert(js::map_key(id)) {
        return;
    }
    let Some(x) = ents.get(id) else { return };
    if is_occurrence(x.ty) {
        plane_of.entry(js::map_key(id)).or_insert_with(|| name.to_string());
        return;
    }
    for r in refs_of(x.args) {
        visit_plane(ents, r, depth + 1, name, seen, plane_of);
    }
}

/// The graphical PMI of a file: each annotation's polylines in millimetres, in the file's frame, tagged with the name of the
/// ANNOTATION_PLANE it is drawn on (else "PMI"). What was skipped is counted into `skipped`.
pub fn graphical_pmi_of(layers: &Layers, skipped: &mut Skipped) -> Vec<PmiLine> {
    let ents = &layers.ents;
    let mut ctx = tess_context(ents, layers.mm_per_unit.unwrap_or(1.0));
    let plane_of = annotation_planes_of(ents);
    let mut lines = Vec::new();
    for (id, e) in ents.iter() {
        if !is_occurrence(e.ty) {
            continue;
        }
        let tag = plane_of.get(&js::map_key(id)).cloned().unwrap_or_else(|| PMI_TAG.to_string());
        for points in lines_of(&mut ctx, id, 0) {
            lines.push(PmiLine { points, tag: tag.clone(), occurrence: id });
        }
    }
    merge_ctx_skipped(&ctx, skipped);
    lines
}

fn merge_ctx_skipped(ctx: &TessCtx, skipped: &mut Skipped) {
    for (k, n) in &ctx.skipped {
        skipped.add(k, *n as f64);
    }
}

/// The triangulated surfaces of a file's annotations, each with the plane its annotation is drawn on (or "PMI") and the
/// annotation's name. A surface set is reached from its annotation through the sets that hold it (to a depth of 4); a
/// surface no annotation holds is counted as "triangulated surface not on an annotation".
pub fn graphical_pmi_surfaces_of(layers: &Layers, skipped: &mut Skipped) -> Vec<PmiSurface> {
    let ents = &layers.ents;
    let mut ctx = tess_context(ents, layers.mm_per_unit.unwrap_or(1.0));
    let plane_of = annotation_planes_of(ents);
    let mut out = Vec::new();
    let mut seen: HashSet<u64> = HashSet::new();
    for (id, e) in ents.iter() {
        if !is_occurrence(e.ty) {
            continue;
        }
        let tag = plane_of.get(&js::map_key(id)).cloned().unwrap_or_else(|| PMI_TAG.to_string());
        let name = first_string(e.args);
        for r in refs_of(e.args) {
            visit_surfaces(ents, &mut ctx, &mut seen, &mut out, &tag, &name, id, r, 0);
        }
    }
    for (id, e) in ents.iter() {
        if is(e.ty, "COMPLEX_TRIANGULATED_SURFACE_SET") || is(e.ty, "TRIANGULATED_SURFACE_SET") {
            if !seen.contains(&js::map_key(id)) {
                skipped.count("triangulated surface not on an annotation");
            }
        }
    }
    merge_ctx_skipped(&ctx, skipped);
    out
}

#[allow(clippy::too_many_arguments)]
fn visit_surfaces(ents: &Ents, ctx: &mut TessCtx, seen: &mut HashSet<u64>, out: &mut Vec<PmiSurface>, tag: &str, name: &str, occurrence: f64, x: f64, depth: u32) {
    if depth > 4 {
        return;
    }
    let Some(s) = ents.get(x).copied() else { return };
    if is(s.ty, "COMPLEX_TRIANGULATED_SURFACE_SET") || is(s.ty, "TRIANGULATED_SURFACE_SET") {
        if !seen.insert(js::map_key(x)) {
            return;
        }
        let triangles = surface_triangles(ctx, x).unwrap_or_default();
        if !triangles.is_empty() {
            out.push(PmiSurface { tag: tag.to_string(), name: name.to_string(), triangles, occurrence });
        }
        return;
    }
    // a holder may be a complex instance (a REPOSITIONED_TESSELLATED_ITEM with its TESSELLATED_GEOMETRIC_SET): its holders are followed
    let kids = if s.ty.is_empty() { subs_of(s.args) } else { vec![s] };
    for k in kids {
        if is_holder(k.ty) {
            for r in refs_of(k.args) {
                visit_surfaces(ents, ctx, seen, out, tag, name, occurrence, r, depth + 1);
            }
        }
    }
}

/// The key a product's PMI sets are kept under: its name, or, when it has none, `#` and its PRODUCT_DEFINITION's number.
pub fn pmi_key_of(name: &str, definition: f64) -> String {
    if !name.is_empty() {
        name.to_string()
    } else {
        format!("#{}", js::num_to_string(definition))
    }
}

/// The entities of a file's DATA as simple instances: a complex instance's entities are each one of them (simpleEntities).
fn simple_entities<'a>(ents: &Ents<'a>) -> Vec<Stmt<'a>> {
    let mut out = Vec::new();
    for (_, e) in ents.iter() {
        if !e.ty.is_empty() {
            out.push(*e);
        } else {
            out.extend(subs_of(e.args));
        }
    }
    out
}

/// The product a definition or shape stands for: a PRODUCT_DEFINITION, a PRODUCT_DEFINITION_SHAPE's, or a shape aspect's
/// of_shape's, or the product of the shape a tolerance or dimension names (productOf).
pub fn product_of(ents: &Ents, id: f64, depth: u32) -> Option<Product> {
    let e = ents.get(id).copied()?;
    if depth > 2 {
        return None;
    }
    if is(e.ty, "PRODUCT_DEFINITION") {
        return Some(Product { definition: id, name: product_name_of_definition(ents, id).unwrap_or_default() });
    }
    if is(e.ty, "PRODUCT_DEFINITION_SHAPE") {
        let d = *refs_of(e.args).first()?;
        if !ents.get(d).is_some_and(|x| is(x.ty, "PRODUCT_DEFINITION")) {
            return None;
        }
        return Some(Product { definition: d, name: product_name_of_definition(ents, d).unwrap_or_default() });
    }
    // a shape aspect (a datum, a datum target, a feature) is on the shape its of_shape names
    if is_shape_aspect(e.ty) {
        let of = *refs_of(e.args).first()?;
        return product_of(ents, of, depth + 1);
    }
    // a tolerance or dimension (a simple one, or one inside a complex instance) is on the shape aspect it names
    for k in parts_of(e) {
        let v = values_of(k.args);
        let tolerance = is(k.ty, "GEOMETRIC_TOLERANCE") || ends_with(k.ty, "_TOLERANCE");
        let at = if tolerance {
            v.get(3)
        } else if is(k.ty, "DIMENSIONAL_SIZE") {
            v.first()
        } else if is(k.ty, "DIMENSIONAL_LOCATION") {
            v.get(2)
        } else {
            None
        };
        let target = match at {
            Some(Arg::Ref(r)) => Some(*r),
            _ => None,
        };
        if let Some(t) = target {
            return product_of(ents, t, depth + 1);
        }
    }
    None
}

/// `/SHAPE_ASPECT$|_FEATURE$|^DATUM$|DATUM_TARGET/`
fn is_shape_aspect(ty: &[u8]) -> bool {
    ends_with(ty, "SHAPE_ASPECT") || ends_with(ty, "_FEATURE") || ty == b"DATUM" || ty.windows(12).any(|w| w == b"DATUM_TARGET")
}

/// A measure's value as an Object Info property in millimetres, in the unit its own measure names: lengths, areas and volumes
/// in millimetres, angles in degrees (measureProperty).
pub fn measure_property(name: &str, measure: &[u8], scale: f64) -> Option<Prop> {
    let (ty, num) = find_measure(measure)?;
    let v = to_number_bytes(num);
    if !v.is_finite() {
        return None;
    }
    let name = name.to_string();
    Some(match ty {
        b"LENGTH_MEASURE" => Prop { name, kind: "length", value: PropValue::Num(v * scale) },
        b"AREA_MEASURE" => Prop { name, kind: "area", value: PropValue::Num(v * scale * scale) },
        b"VOLUME_MEASURE" => Prop { name, kind: "volume", value: PropValue::Num(v * scale * scale * scale) },
        b"PLANE_ANGLE_MEASURE" => Prop { name, kind: "angle", value: PropValue::Num((v * 180.0) / std::f64::consts::PI) },
        _ => Prop { name, kind: "number", value: PropValue::Num(v) },
    })
}

/// `Number(bytes)` for the bytes of a number the regex matched (`[-+0-9.Ee]+`).
fn to_number_bytes(b: &[u8]) -> f64 {
    js::to_number(std::str::from_utf8(b).unwrap_or(""))
}

/// The MEASURE_WITH_UNIT of an entity (a simple one, or a complex instance's part), or None when it has none.
pub fn measure_of(ents: &Ents, id: f64) -> Option<Measure> {
    let e = ents.get(id).copied()?;
    let parts = parts_of(e);
    let wu = parts.iter().find(|p| is(p.ty, "MEASURE_WITH_UNIT")).or_else(|| parts.iter().find(|p| ends_with(p.ty, "_MEASURE_WITH_UNIT")))?;
    let (ty, num) = find_measure(wu.args)?;
    let value = to_number_bytes(num);
    if !value.is_finite() {
        return None;
    }
    Some(Measure { ty: String::from_utf8_lossy(ty).into_owned(), value, unit: refs_of(wu.args).first().copied(), name: first_string(e.args) })
}

/// Millimetres per unit of a unit entity: an SI metre with its prefix, or a CONVERSION_BASED_UNIT (an inch) times the length its
/// conversion factor measures in its own unit (mmPerUnitOf). Null when it is none of these.
pub fn mm_per_unit_of(ents: &Ents, id: f64, depth: u32) -> Option<f64> {
    if depth > 3 {
        return None;
    }
    let e = ents.get(id).copied()?;
    let parts = parts_of(e);
    if let Some(conv) = parts.iter().find(|p| is(p.ty, "CONVERSION_BASED_UNIT")) {
        let factor = measure_of(ents, refs_of(conv.args).first().copied().unwrap_or(-1.0))?;
        if !is_length_measure(factor.ty.as_bytes()) {
            return None;
        }
        let unit = factor.unit?;
        let base = mm_per_unit_of(ents, unit, depth + 1)?;
        return Some(factor.value * base);
    }
    let si = parts.iter().find(|p| is(p.ty, "SI_UNIT"))?;
    let prefix = si_prefix(trim_js(si.args))?;
    match prefix {
        b"$" => Some(1000.0),
        b".MILLI." => Some(1.0),
        b".CENTI." => Some(10.0),
        b".DECI." => Some(100.0),
        b".KILO." => Some(1e6),
        b".MICRO." => Some(0.001),
        b".NANO." => Some(1e-6),
        _ => None,
    }
}

/// A length measure as an Object Info length in millimetres, in the unit the measure names; a measure with no unit uses the
/// file's length unit (lengthOf). Null when its unit is not read, or the measure is not a length.
pub fn length_of(ents: &Ents, m: &Measure, file_scale: f64, name: &str) -> Option<Prop> {
    if !is_length_measure(m.ty.as_bytes()) {
        return None;
    }
    let mm = match m.unit {
        None => file_scale,
        Some(u) => mm_per_unit_of(ents, u, 0)?,
    };
    Some(Prop { name: name.to_string(), kind: "length", value: PropValue::Num(js::round(m.value * mm * 1e9) / 1e9) })
}

/// The datums a datum reference names, by their identification letters in order (datumsOf).
pub fn datums_of(ents: &Ents, id: f64, depth: u32) -> Vec<String> {
    if depth > 3 {
        return Vec::new();
    }
    let Some(e) = ents.get(id).copied() else { return Vec::new() };
    if is(e.ty, "DATUM") {
        let letter = strings_js_last(e.args);
        return if letter.is_empty() { Vec::new() } else { vec![letter] };
    }
    if !(ends_with(e.ty, "DATUM_SYSTEM") || e.ty.windows(15).any(|w| w == b"DATUM_REFERENCE")) {
        return Vec::new();
    }
    refs_of(e.args).into_iter().flat_map(|r| datums_of(ents, r, depth + 1)).collect()
}

/// The last string literal of an argument list as a JavaScript string ("" when it has none).
fn strings_js_last(args: &[u8]) -> String {
    strings_of(args).last().map(|s| js::latin1(s)).unwrap_or_default()
}

/// The kind of a geometric tolerance: its subtype's name, as the file writes it (POSITION_TOLERANCE gives "position").
pub fn tolerance_kind_of(subs: &[Stmt]) -> Option<String> {
    let sub = subs.iter().find(|s| ends_with(s.ty, "_TOLERANCE") && !ends_with(s.ty, "GEOMETRIC_TOLERANCE"))?;
    let ty = String::from_utf8_lossy(sub.ty).into_owned();
    let stripped = ty.strip_suffix("_TOLERANCE").unwrap_or(&ty);
    Some(stripped.replace('_', " ").to_ascii_lowercase())
}

/// The symbol of a modifier's name, or None for one not read.
fn modifier_symbol(name: &[u8]) -> Option<&'static str> {
    match name {
        b"MAXIMUM_MATERIAL_REQUIREMENT" => Some("Ⓜ"),
        b"LEAST_MATERIAL_REQUIREMENT" => Some("Ⓛ"),
        b"FREE_STATE" => Some("F"),
        b"TANGENT_PLANE" => Some("T"),
        b"SEPARATE_REQUIREMENT" => Some("SEP"),
        _ => None,
    }
}

/// The symbols of a tolerance's modifiers, in the order the file gives them; unknown modifier names are counted, not guessed.
pub fn modifiers_of(sub: Option<&Stmt>) -> (Vec<&'static str>, u64) {
    let Some(sub) = sub else { return (Vec::new(), 0) };
    let stripped = without_quoted(sub.args);
    let mut symbols = Vec::new();
    let mut unread = 0;
    for name in modifier_names(&stripped) {
        match modifier_symbol(name) {
            None => unread += 1,
            Some(symbol) => symbols.push(symbol),
        }
    }
    (symbols, unread)
}

/// A number as a signed string for a plus-minus limit: "+0.1", "−0.05" (a true minus sign), "+0" for zero (signedOf).
pub fn signed_of(n: f64) -> String {
    let digits = js::num_to_string(js::round(n.abs() * 1e6) / 1e6);
    if n < 0.0 {
        format!("−{digits}")
    } else {
        format!("+{digits}")
    }
}

/// The limits of a PLUS_MINUS_TOLERANCE, as text: "+upper/−lower" in millimetres for a TOLERANCE_VALUE of two lengths, or
/// "fit ..." for a LIMITS_AND_FITS (plusMinusTextOf). None when the range is neither, or a length is not read.
pub fn plus_minus_text_of(ents: &Ents, range: f64, scale: f64) -> Option<String> {
    let e = ents.get(range).copied()?;
    let parts = parts_of(e);
    if let Some(fit) = parts.iter().find(|p| is(p.ty, "LIMITS_AND_FITS")) {
        let strs = strings_js(fit.args);
        let get = |i: usize| strs.get(i).cloned().unwrap_or_default();
        let (form, zone, grade, source) = (get(0), get(1), get(2), get(3));
        let form_grade = if is_digits(grade.as_bytes()) { format!("{form}{grade}") } else { join_nonempty(&[&form, &grade], " ") };
        let text = join_nonempty(&[&form_grade, &zone, &source], " ");
        return if text.is_empty() { None } else { Some(format!("fit {text}")) };
    }
    let tv = parts.iter().find(|p| is(p.ty, "TOLERANCE_VALUE"))?;
    let r = refs_of(tv.args);
    let lower = r.first().and_then(|&lo| measure_of(ents, lo));
    let upper = r.get(1).and_then(|&hi| measure_of(ents, hi));
    let lp = lower.and_then(|m| length_of(ents, &m, scale, ""))?;
    let up = upper.and_then(|m| length_of(ents, &m, scale, ""))?;
    Some(format!("{}/{}", signed_of(num_of_prop(&up)), signed_of(num_of_prop(&lp))))
}

/// `[...].filter((x) => x !== "").join(sep)`
fn join_nonempty(xs: &[&str], sep: &str) -> String {
    xs.iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(sep)
}

fn num_of_prop(p: &Prop) -> f64 {
    match p.value {
        PropValue::Num(v) => v,
        PropValue::Text(_) => f64::NAN,
    }
}

/// A length property's value as text in millimetres ("0.2032 mm"), or None when there is none (mmText).
pub fn mm_text(p: Option<&Prop>) -> Option<String> {
    match p {
        Some(Prop { value: PropValue::Num(v), .. }) => Some(format!("{} mm", js::num_to_string(js::round(v * 1e6) / 1e6))),
        _ => None,
    }
}

/// A PMI element's callout link: the element it presents, with the product it is on (calloutLinkOf).
pub struct CalloutLink {
    pub name: String,
    pub elements: usize,
    pub product: Option<Product>,
}

/// The PMI element a draughting callout presents, with the product it is on (calloutLinkOf). `linked_to` maps a presentation to
/// the definitions of the associations that name it, and `callout_of` maps an annotation occurrence to the callouts that hold it.
pub fn callout_link_of(ents: &Ents, link: f64, linked_to: &HashMap<u64, Vec<f64>>, callout_of: &HashMap<u64, Vec<f64>>) -> CalloutLink {
    let item = ents.get(link).and_then(|e| refs_of(e.args).first().copied());
    let item_e = item.and_then(|i| ents.get(i).copied());
    let holders: Vec<f64> = match (item, item_e) {
        (None, _) => Vec::new(),
        (Some(_), Some(ie)) if is(ie.ty, "DRAUGHTING_CALLOUT") => Vec::new(),
        (Some(i), _) => callout_of.get(&js::map_key(i)).cloned().unwrap_or_default(),
    };
    let presentations: Vec<f64> = match item {
        None => Vec::new(),
        Some(i) => std::iter::once(i).chain(holders).collect(),
    };
    let name = item_e.map(|ie| first_string(ie.args)).unwrap_or_default();
    let mut seen: HashSet<u64> = HashSet::new();
    let mut candidates: Vec<f64> = Vec::new();
    for p in presentations {
        for &d in linked_to.get(&js::map_key(p)).map(|v| v.as_slice()).unwrap_or(&[]) {
            if seen.insert(js::map_key(d)) {
                candidates.push(d);
            }
        }
    }
    let elements: Vec<f64> = candidates
        .into_iter()
        .filter(|&id| match ents.get(id).copied() {
            None => false,
            Some(d) => {
                if d.ty.is_empty() {
                    subs_of(d.args).iter().any(|s| is_pmi_element(s.ty))
                } else {
                    is_pmi_element(d.ty)
                }
            }
        })
        .collect();
    let mut product = None;
    for &id in &elements {
        product = product_of(ents, id, 0);
        if product.is_some() {
            break;
        }
    }
    CalloutLink { name, elements: elements.len(), product }
}

/// The PMI values of a file as Object Info sets, by the product each belongs to (pmiSetsOf). What could not be placed or read
/// is counted in `skipped`.
pub fn pmi_sets_of(layers: &Layers, skipped: &mut Skipped) -> PmiSets {
    let ents = &layers.ents;
    let scale = layers.mm_per_unit.unwrap_or(1.0);
    let mut out = PmiSets::default();

    // a dimension's representation: each DIMENSIONAL_CHARACTERISTIC_REPRESENTATION gives its dimension's SHAPE_DIMENSION_REPRESENTATION
    let mut rep_of: HashMap<u64, f64> = HashMap::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "DIMENSIONAL_CHARACTERISTIC_REPRESENTATION") {
            continue;
        }
        let refs = refs_of(e.args);
        if let (Some(&dim), Some(&rep)) = (refs.first(), refs.get(1)) {
            rep_of.insert(js::map_key(dim), rep);
        }
    }

    // each tolerance and dimension is one numbered line of its product's set
    let mut numbered: HashMap<String, u64> = HashMap::new();
    let mut put_item = |out: &mut PmiSets, product: &str, label: &'static str, value: String| {
        let key = format!("{product}\n{label}");
        let n = numbered.get(&key).copied().unwrap_or(0) + 1;
        numbered.insert(key, n);
        out.put(product, PMI_SET, Prop { name: format!("{label} {n}"), kind: "text", value: PropValue::Text(value) });
    };

    // a PLUS_MINUS_TOLERANCE(range, dimension) gives its dimension's limits, written on the dimension's line
    let mut limits_of: OrdSlots<Vec<String>> = OrdSlots::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "PLUS_MINUS_TOLERANCE") {
            continue;
        }
        let refs = refs_of(e.args);
        let (Some(&range), Some(&dim)) = (refs.first(), refs.get(1)) else {
            skipped.count("plus-minus tolerance on no product");
            continue;
        };
        match plus_minus_text_of(ents, range, scale) {
            None => skipped.count("plus-minus tolerance not read"),
            Some(text) => limits_of.slot_mut(dim, Vec::new).push(text),
        }
    }

    // the tolerances and dimensions, each on its entity (a complex instance's entities are read with their siblings)
    for (id, e) in ents.iter() {
        let subs: Vec<Stmt> = if e.ty.is_empty() { subs_of(e.args) } else { vec![*e] };
        for s in &subs {
            let with_mods = subs.iter().find(|x| is(x.ty, "GEOMETRIC_TOLERANCE_WITH_MODIFIERS")).copied();
            let is_tolerance = is(s.ty, "GEOMETRIC_TOLERANCE_WITH_MODIFIERS") || (is(s.ty, "GEOMETRIC_TOLERANCE") && with_mods.is_none());
            if is_tolerance {
                // GEOMETRIC_TOLERANCE(name, description, magnitude, the shape aspect it is on), with a modifiers list after those four
                let base = subs.iter().find(|x| is(x.ty, "GEOMETRIC_TOLERANCE")).copied().unwrap_or(*s);
                let v = values_of(base.args);
                let found = ref_at(&v, 3).and_then(|t| product_of(ents, t, 0));
                let Some(found) = found else {
                    skipped.count("geometric tolerance on no product");
                    continue;
                };
                // read as a feature control frame: "Position.9: position 0.2032 mm Ⓜ | A|B"
                let name = match first_string(base.args) {
                    n if n.is_empty() => "Geometric tolerance".to_string(),
                    n => n,
                };
                let mut words: Vec<String> = Vec::new();
                if let Some(kind) = tolerance_kind_of(&subs) {
                    words.push(kind);
                }
                let m = ref_at(&v, 2).and_then(|r| measure_of(ents, r));
                let value = m.and_then(|m| mm_text(length_of(ents, &m, scale, "").as_ref()));
                match value {
                    Some(value) => words.push(value),
                    None => skipped.count("tolerance value not read"),
                }
                let (symbols, unread) = modifiers_of(with_mods.as_ref());
                if unread > 0 {
                    skipped.count("tolerance modifier not read");
                }
                words.extend(symbols.iter().map(|s| s.to_string()));
                let with_datums = subs.iter().find(|x| is(x.ty, "GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE")).copied();
                let mut letters: Vec<String> = Vec::new();
                if let Some(wd) = with_datums {
                    for r in refs_of(wd.args) {
                        for letter in datums_of(ents, r, 0) {
                            if !letters.contains(&letter) {
                                letters.push(letter);
                            }
                        }
                    }
                }
                let tail = if letters.is_empty() { String::new() } else { format!(" | {}", letters.join("|")) };
                put_item(&mut out, &pmi_key_of(&found.name, found.definition), "Tolerance", format!("{name}: {}{tail}", words.join(" ")));
            }
            if is(s.ty, "DIMENSIONAL_SIZE") || is(s.ty, "DIMENSIONAL_LOCATION") {
                // DIMENSIONAL_SIZE(applies_to, name); DIMENSIONAL_LOCATION(name, description, relating, related)
                let is_location = is(s.ty, "DIMENSIONAL_LOCATION");
                let v = values_of(s.args);
                let target = ref_at(&v, if is_location { 2 } else { 0 });
                let label = if is_location { "Dimensional location" } else { "Dimensional size" };
                let limits = limits_of.take(id).unwrap_or_default();
                let found = target.and_then(|t| product_of(ents, t, 0));
                let Some(found) = found else {
                    skipped.count(&format!("{} on no product", label.to_ascii_lowercase()));
                    for _ in &limits {
                        skipped.count("plus-minus tolerance on no product");
                    }
                    continue;
                };
                // read as the drawing writes it: "diameter: 25.4 mm +0.1/−0.05"; an item named other than the nominal value keeps its name
                let mut words: Vec<String> = Vec::new();
                let sdr = rep_of.get(&js::map_key(id)).and_then(|&r| ents.get(r).copied());
                match sdr {
                    Some(sdr) if is(sdr.ty, "SHAPE_DIMENSION_REPRESENTATION") => {
                        let items = refs_of(sdr.args);
                        // a representation's items, its last reference being its context
                        for &item in &items[..items.len().saturating_sub(1)] {
                            let m = measure_of(ents, item);
                            let length = m.as_ref().and_then(|m| mm_text(length_of(ents, m, scale, "").as_ref()));
                            if let (Some(m), Some(length)) = (&m, length) {
                                words.push(if !m.name.is_empty() && m.name != "nominal value" { format!("{} {length}", m.name) } else { length });
                                continue;
                            }
                            // a dimensional note is text (DESCRIPTIVE_REPRESENTATION_ITEM('name', 'the note')), kept as its words
                            let note = ents.get(item).copied().and_then(|ie| parts_of(ie).into_iter().find(|x| is(x.ty, "DESCRIPTIVE_REPRESENTATION_ITEM")));
                            let said = note.map(|n| strings_js(n.args)).unwrap_or_default();
                            if said.len() >= 2 {
                                words.push(said[1].clone());
                            } else {
                                skipped.count("dimension value not read");
                            }
                        }
                    }
                    _ => skipped.count(&format!("{} with no value", label.to_ascii_lowercase())),
                }
                let name = match first_string(s.args) {
                    n if n.is_empty() => label.to_string(),
                    n => n,
                };
                let mut body_parts = vec![words.join(", ")];
                body_parts.extend(limits);
                let body = body_parts.iter().filter(|w| !w.is_empty()).cloned().collect::<Vec<_>>().join(" ");
                put_item(&mut out, &pmi_key_of(&found.name, found.definition), "Dimension", if body.is_empty() { name } else { format!("{name}: {body}") });
            }
        }
    }
    // limits on something other than a dimension read here
    for limits in limits_of.remaining() {
        for _ in limits {
            skipped.count("plus-minus tolerance on no product");
        }
    }

    // each callout's PMI elements: the definitions of the DRAUGHTING_MODEL_ITEM_ASSOCIATIONs whose identified_item is the callout
    let simples = simple_entities(ents);
    let mut linked_to: HashMap<u64, Vec<f64>> = HashMap::new();
    for x in &simples {
        if !starts_with(x.ty, "DRAUGHTING_MODEL_ITEM_ASSOCIATION") {
            continue;
        }
        let refs = refs_of(x.args);
        if let (Some(&definition), Some(&identified)) = (refs.first(), refs.get(2)) {
            linked_to.entry(js::map_key(identified)).or_default().push(definition);
        }
    }
    // the callouts each annotation occurrence is in (a DRAUGHTING_CALLOUT lists its occurrences as its contents)
    let mut callout_of: HashMap<u64, Vec<f64>> = HashMap::new();
    for (id, e) in ents.iter() {
        if !is(e.ty, "DRAUGHTING_CALLOUT") {
            continue;
        }
        for r in refs_of(e.args) {
            callout_of.entry(js::map_key(r)).or_default().push(id);
        }
    }

    // a callout link's values are read after the element's own, so a value the element already holds is not taken twice
    let mut links: Vec<(Product, String, f64, String)> = Vec::new();
    for e in &simples {
        if !is(e.ty, "PROPERTY_DEFINITION_REPRESENTATION") {
            continue;
        }
        let refs = refs_of(e.args);
        let def = refs.first().and_then(|&pd| ents.get(pd).copied());
        let (Some(def), Some(&rep)) = (def, refs.get(1)) else {
            skipped.count("property representation not read");
            continue;
        };
        if !is(def.ty, "PROPERTY_DEFINITION") {
            skipped.count("property representation not read");
            continue;
        }
        let pd_name = first_string(def.args);
        let target = refs_of(def.args).first().copied();
        // a validation property on a callout link (CHARACTERIZED_ITEM_WITHIN_REPRESENTATION) is read through the callout to its element
        if let Some(t) = target.filter(|&t| ents.get(t).is_some_and(|x| is(x.ty, "CHARACTERIZED_ITEM_WITHIN_REPRESENTATION"))) {
            let link = callout_link_of(ents, t, &linked_to, &callout_of);
            if link.elements == 0 {
                skipped.count("callout with no tolerance or dimension behind it");
            } else if let Some(product) = link.product {
                links.push((product, pd_name, rep, link.name));
            } else {
                skipped.count("callout element on no product");
            }
            continue;
        }
        let found = target.and_then(|t| product_of(ents, t, 0));
        let Some(found) = found else {
            // a saved view (MODEL_GEOMETRIC_VIEW) is not on a product: it is counted apart
            let ty = target.and_then(|t| ents.get(t)).map(|x| String::from_utf8_lossy(x.ty).into_owned()).unwrap_or_default();
            let apart = ty.contains("CHARACTERIZED") || ty.contains("VIEW") || ty.contains("DRAUGHTING");
            skipped.count(if apart { "annotation or view link" } else { "property on no product" });
            continue;
        };
        put_values(ents, &mut out, skipped, scale, &found, &pd_name, rep, "");
    }
    for (product, pd_name, rep, callout) in links {
        put_values(ents, &mut out, skipped, scale, &product, &pd_name, rep, &callout);
    }
    out
}

/// The measures of a property definition's representation, put on the product: the callout's own, when `callout` is named,
/// only the affected geometry (putValues).
#[allow(clippy::too_many_arguments)]
fn put_values(ents: &Ents, out: &mut PmiSets, skipped: &mut Skipped, scale: f64, found: &Product, pd_name: &str, rep: f64, callout: &str) {
    let product = pmi_key_of(&found.name, found.definition);
    let set: &'static str = if has_validation_property(pd_name) { VALIDATION_SET } else { PMI_SET };
    let Some(rep_e) = ents.get(rep).copied() else { return };
    // a representation's items, its last reference being its context
    let refs = refs_of(rep_e.args);
    for &item in &refs[..refs.len().saturating_sub(1)] {
        let Some(m) = ents.get(item).copied() else { continue };
        if !is(m.ty, "MEASURE_REPRESENTATION_ITEM") {
            continue;
        }
        let first = first_string(m.args);
        let name = if !first.is_empty() {
            first
        } else if !pd_name.is_empty() {
            pd_name.to_string()
        } else {
            "Value".to_string()
        };
        let Some(prop) = measure_property(&name, m.args, scale) else {
            skipped.count("measure not read");
            continue;
        };
        if callout.is_empty() {
            out.put(&product, set, prop);
            continue;
        }
        // a callout carries its own presentation measures too: only the affected geometry is the element's
        if !AFFECTED_GEOMETRY.contains(&prop.name.as_str()) {
            skipped.count("callout measure of its presentation");
            continue;
        }
        let held = out.sets_of(&product).and_then(|sets| sets.iter().find(|(s, _)| *s == set).map(|(_, p)| p.clone())).unwrap_or_default();
        let dup = held.iter().any(|p| {
            p.kind == prop.kind && p.value == prop.value && (p.name == prop.name || p.name.starts_with(&format!("{} (", prop.name)))
        });
        if dup {
            continue;
        }
        out.put(&product, set, Prop { name: format!("{} ({callout})", prop.name), ..prop });
    }
}

// ---- the probe operations (40 to 46) ----

/// A value for a list of Object Info properties: {name, kind, value}, the value a number or text.
pub fn prop_value(p: &Prop) -> Value {
    let value = match &p.value {
        PropValue::Num(v) => Value::Num(*v),
        PropValue::Text(t) => Value::Str(t.clone()),
    };
    Value::from(Obj::new().set("name", p.name.clone()).set("kind", p.kind).set("value", value))
}

fn prop_or_null(p: Option<Prop>) -> Value {
    p.map_or(Value::Null, |p| prop_value(&p))
}

/// A skipped record as [reason, count] pairs, in the order the reasons were first met.
pub fn skipped_value(s: &Skipped) -> Value {
    Value::Arr(s.0.iter().map(|(r, n)| Value::Arr(vec![Value::Str(r.clone()), Value::Num(*n)])).collect())
}

/// A polyline as graphicalPmiOf gives it: {points, closed, tag, occurrence}.
pub fn line_value(l: &PmiLine) -> Value {
    Value::from(Obj::new().set("points", Value::Nums(l.points.clone())).set("closed", false).set("tag", l.tag.clone()).set("occurrence", l.occurrence))
}

/// pmiSetsOf's Map as pairs: each product's key, then its sets as [set name, properties] pairs, in the Map's order.
pub fn products_value(sets: &PmiSets) -> Vec<Value> {
    sets.products
        .iter()
        .map(|(p, sets)| {
            let sets_v = sets.iter().map(|(s, props)| Value::Arr(vec![Value::Str((*s).to_string()), Value::Arr(props.iter().map(prop_value).collect())])).collect();
            Value::Arr(vec![Value::Str(p.clone()), Value::Arr(sets_v)])
        })
        .collect()
}

fn text_of(v: &Value) -> &[u8] {
    v.as_bytes().unwrap_or(&[])
}

/// The probe operations of this module: 40 graphicalPmiOf, 41 graphicalPmiSurfacesOf, 42 pmiKeyOf, 43 pmiSetsOf,
/// 44 the helpers on every statement, 45 measureProperty on the given text, 46 signedOf and mmText of the given numbers.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    use crate::layers::layers_of_step;
    match op {
        40 => {
            let layers = layers_of_step(text_of(input.at(0)));
            let mut skipped = Skipped::default();
            let lines = graphical_pmi_of(&layers, &mut skipped);
            let lines_v = lines.iter().map(line_value).collect();
            Ok(Value::from(Obj::new().set("lines", Value::Arr(lines_v)).set("skipped", skipped_value(&skipped))))
        }
        41 => {
            let layers = layers_of_step(text_of(input.at(0)));
            let mut skipped = Skipped::default();
            let surfaces = graphical_pmi_surfaces_of(&layers, &mut skipped);
            let rows = surfaces
                .into_iter()
                .map(|s| {
                    let tris = s.triangles.iter().map(|t| Value::Nums(t.to_vec())).collect();
                    Value::from(Obj::new().set("tag", s.tag).set("name", s.name).set("triangles", Value::Arr(tris)).set("occurrence", s.occurrence))
                })
                .collect();
            Ok(Value::from(Obj::new().set("surfaces", Value::Arr(rows)).set("skipped", skipped_value(&skipped))))
        }
        42 => {
            let name = input.at(0).as_str().unwrap_or("");
            let definition = input.at(1).as_f64().unwrap_or(f64::NAN);
            Ok(Value::Str(pmi_key_of(name, definition)))
        }
        43 => {
            let layers = layers_of_step(text_of(input.at(0)));
            let mut skipped = Skipped::default();
            let sets = pmi_sets_of(&layers, &mut skipped);
            Ok(Value::from(Obj::new().set("products", Value::Arr(products_value(&sets))).set("skipped", skipped_value(&skipped))))
        }
        // helpers of each statement (its id, then measureOf, mmPerUnitOf, datumsOf, productOf, plusMinusTextOf, modifiersOf,
        // measureProperty of its args, lengthOf, mmText of that and tolerance kind of its parts)
        44 => {
            let layers = layers_of_step(text_of(input.at(0)));
            let scale = layers.mm_per_unit.unwrap_or(1.0);
            let ents = &layers.ents;
            let mut rows = Vec::new();
            for (id, e) in ents.iter() {
                let measure = measure_of(ents, id).map_or(Value::Null, |m| {
                    Value::from(Obj::new().set("type", m.ty.clone()).set("value", m.value).set("unit", m.unit.map_or(Value::Undefined, Value::Num)).set("name", m.name.clone()))
                });
                let mm = mm_per_unit_of(ents, id, 0).map_or(Value::Null, Value::Num);
                let datums = Value::Arr(datums_of(ents, id, 0).into_iter().map(Value::Str).collect());
                let product = product_of(ents, id, 0).map_or(Value::Null, |p| Value::from(Obj::new().set("definition", p.definition).set("name", p.name)));
                let pm = plus_minus_text_of(ents, id, scale).map_or(Value::Null, Value::Str);
                let parts = parts_of(*e);
                let kind = tolerance_kind_of(&parts).map_or(Value::Null, Value::Str);
                let (symbols, unread) = modifiers_of(Some(e));
                let mods = Value::from(Obj::new().set("symbols", Value::Arr(symbols.into_iter().map(|s| Value::Str(s.to_string())).collect())).set("unread", unread as f64));
                let mp = measure_property("n", e.args, scale).map_or(Value::Null, |p| prop_value(&p));
                let (length, text) = match measure_of(ents, id) {
                    Some(m) => {
                        let l = length_of(ents, &m, scale, "");
                        let t = mm_text(l.as_ref());
                        (prop_or_null(l), t.map_or(Value::Null, Value::Str))
                    }
                    None => (Value::Null, Value::Null),
                };
                rows.push(Value::Arr(vec![Value::Num(id), measure, mm, datums, product, pm, kind, mods, mp, length, text]));
            }
            Ok(Value::Arr(rows))
        }
        // measureProperty(name, measure text, scale): inputs [measure bytes, name, scale]
        45 => {
            let name = input.at(1).as_str().unwrap_or("");
            let scale = input.at(2).as_f64().unwrap_or(f64::NAN);
            Ok(prop_or_null(measure_property(name, text_of(input.at(0)), scale)))
        }
        // signedOf and mmText (of a length of that many millimetres) for each number given
        46 => {
            let nums = match input.at(0) {
                Value::Nums(n) | Value::F64s(n) => n.clone(),
                _ => Vec::new(),
            };
            let rows = nums
                .into_iter()
                .map(|n| {
                    let p = Prop { name: String::new(), kind: "length", value: PropValue::Num(n) };
                    Value::Arr(vec![Value::Str(signed_of(n)), mm_text(Some(&p)).map_or(Value::Null, Value::Str)])
                })
                .collect();
            Ok(Value::Arr(rows))
        }
        _ => Err(format!("no pmi operation {op}")),
    }
}
