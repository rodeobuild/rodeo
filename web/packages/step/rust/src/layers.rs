//! ../src/stepLayers.ts in Rust: the statements of a STEP file's DATA section, the string literals and entity references
//! of an argument list, a file's layers (which product each solid of it is, the layer each is on, the file's length unit
//! in millimetres), and the boxes and extreme vertices of shapes. The text is the TypeScript's Latin-1 string, one byte
//! per character, so a byte slice is the JavaScript string.

use rodeo_format::js;
use rodeo_format::Value;
use std::collections::{HashMap, HashSet};

/// One entity's statement: its type ("" for a complex instance; ASCII) and the text between its outer parentheses.
#[derive(Clone, Copy, Debug)]
pub struct Stmt<'a> {
    pub ty: &'a [u8],
    pub args: &'a [u8],
}

/// A Map keyed by a number, in insertion order: a key set again keeps its place and takes the new value.
#[derive(Clone, Debug)]
pub struct OrdMap<V> {
    keys: Vec<f64>,
    vals: Vec<V>,
    index: HashMap<u64, usize>,
}

impl<V> OrdMap<V> {
    pub fn new() -> Self {
        OrdMap { keys: Vec::new(), vals: Vec::new(), index: HashMap::new() }
    }

    pub fn set(&mut self, key: f64, val: V) {
        let k = js::map_key(key);
        match self.index.get(&k) {
            Some(&i) => self.vals[i] = val,
            None => {
                self.index.insert(k, self.keys.len());
                self.keys.push(key);
                self.vals.push(val);
            }
        }
    }

    pub fn len(&self) -> usize {
        self.keys.len()
    }

    pub fn get(&self, key: f64) -> Option<&V> {
        self.index.get(&js::map_key(key)).map(|&i| &self.vals[i])
    }

    pub fn iter(&self) -> impl Iterator<Item = (f64, &V)> {
        self.keys.iter().copied().zip(self.vals.iter())
    }
}

/// The statements of a DATA section by their numbers (the TypeScript's `Map<number, Statement>`).
pub type Ents<'a> = OrdMap<Stmt<'a>>;

/// A shape's entity of one product: its number, and the layer it is on (None for none).
#[derive(Clone, Debug)]
pub struct LayeredShape {
    pub product: Vec<u8>,
    pub shape: f64,
    pub layer: Option<Vec<u8>>,
}

/// A box in millimetres: the lowest and the highest corner.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub lo: [f64; 3],
    pub hi: [f64; 3],
}

/// A file's layers (the TypeScript's StepLayers): the shapes, the entities, the millimetres per unit, and the boxes and
/// extremes computed so far (a shape's box is computed once, when a product's meshes need it).
pub struct Layers<'a> {
    pub shapes: Vec<LayeredShape>,
    pub ents: Ents<'a>,
    pub mm_per_unit: Option<f64>,
    boxes: HashMap<u64, Option<Bounds>>,
    extremes: HashMap<u64, Vec<[f64; 3]>>,
}

const SHAPE_TYPES: [&str; 4] = ["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "SHELL_BASED_SURFACE_MODEL", "FACETED_BREP"];

/// Whether `ty` is the entity type `s`.
#[inline]
pub fn is(ty: &[u8], s: &str) -> bool {
    ty == s.as_bytes()
}

/// JavaScript's \s over a byte (the Latin-1 text has one character per byte).
#[inline]
pub fn is_ws(b: u8) -> bool {
    js::is_space(b as char)
}

/// String.prototype.trim over bytes.
pub fn trim_bytes(s: &[u8]) -> &[u8] {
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

/// The index past the whitespace that starts at `i` (`\s*`).
#[inline]
pub fn skip_ws(s: &[u8], mut i: usize) -> usize {
    while i < s.len() && is_ws(s[i]) {
        i += 1;
    }
    i
}

/// The first place `pat` is in `s` at or after `from`.
pub fn find_sub(s: &[u8], pat: &[u8], from: usize) -> Option<usize> {
    if pat.is_empty() || s.len() < pat.len() {
        return None;
    }
    (from..=s.len() - pat.len()).find(|&i| &s[i..i + pat.len()] == pat)
}

/// The last place `pat` starts in `s`.
fn rfind_sub(s: &[u8], pat: &[u8]) -> Option<usize> {
    if s.len() < pat.len() {
        return None;
    }
    (0..=s.len() - pat.len()).rev().find(|&i| &s[i..i + pat.len()] == pat)
}

/// Number(s) of a byte string (one character per byte).
pub fn num_of(b: &[u8]) -> f64 {
    if b.is_ascii() {
        js::to_number(std::str::from_utf8(b).unwrap_or(""))
    } else {
        js::to_number(&js::latin1(b))
    }
}

/// A Latin-1 byte slice as a string value for JavaScript.
pub fn latin(b: &[u8]) -> Value {
    Value::Str(js::latin1(b))
}

/// A string literal opened by the quote at `open`, as the TypeScript's regex `'((?:[^']|'')*)'` takes it: where its
/// content ends and where the match ends. The greedy run of characters and doubled quotes is closed by a lone quote;
/// with none, the regex gives back to the last doubled quote, which then closes.
pub fn string_at(s: &[u8], open: usize) -> Option<(usize, usize)> {
    let n = s.len();
    let mut i = open + 1;
    let mut last_pair = None;
    while i < n {
        if s[i] != b'\'' {
            i += 1;
        } else if i + 1 < n && s[i + 1] == b'\'' {
            last_pair = Some(i);
            i += 2;
        } else {
            return Some((i, i + 1));
        }
    }
    last_pair.map(|p| (p, p + 1))
}

/// A string literal's content with its doubled quotes undone (`replace(/''/g, "'")`).
pub fn unpair(content: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(content.len());
    let mut i = 0;
    while i < content.len() {
        out.push(content[i]);
        i += if content[i] == b'\'' && i + 1 < content.len() && content[i + 1] == b'\'' { 2 } else { 1 };
    }
    out
}

/// The statements of the DATA section, by their numbers (statementsOf). A comment is skipped, and ENDSEC ends the section.
pub fn statements_of(text: &[u8]) -> Ents<'_> {
    let n = text.len();
    let mut out = Ents::new();
    let last_close = rfind_sub(text, b"*/");
    let mut i = match data_semicolon(text) {
        Some(semi) => semi + 1,
        None => 0,
    };
    while i < n {
        i = skip_comments(text, i, last_close);
        if i >= n || text[i..].starts_with(b"ENDSEC") {
            break;
        }
        let Some((key, body)) = head_at(text, i) else {
            // not an instance (a stray token): step over it to its end
            match find_sub(text, b";", i) {
                None => break,
                Some(semi) => {
                    i = semi + 1;
                    continue;
                }
            }
        };
        let mut j = body;
        while j < n && text[j] != b';' {
            if text[j] == b'\'' {
                // a string: its quotes are doubled where they are inside it
                j += 1;
                while j < n {
                    if text[j] != b'\'' {
                        j += 1;
                    } else if j + 1 < n && text[j + 1] == b'\'' {
                        j += 2;
                    } else {
                        break;
                    }
                }
            }
            j += 1;
        }
        let s = trim_bytes(&text[body..j.min(n)]);
        if let Some((ty, plen)) = typed_head(s) {
            let stop = (s.len() - 1).max(plen);
            out.set(key, Stmt { ty, args: &s[plen..stop] });
        } else if s.len() >= 2 && s[0] == b'(' && s[s.len() - 1] == b')' {
            out.set(key, Stmt { ty: &[], args: &s[1..s.len() - 1] });
        }
        i = j + 1;
    }
    out
}

/// The position of the DATA section's semicolon: the leftmost line (the start, or after a \n or \r) whose text is
/// whitespace, DATA, whitespace and a semicolon (/^\s*DATA\s*;/m).
fn data_semicolon(t: &[u8]) -> Option<usize> {
    let n = t.len();
    let mut p = 0usize;
    while p <= n {
        if p == 0 || t[p - 1] == b'\n' || t[p - 1] == b'\r' {
            let q = skip_ws(t, p);
            if t[q.min(n)..].starts_with(b"DATA") {
                let r = skip_ws(t, q + 4);
                if t.get(r) == Some(&b';') {
                    return Some(r);
                }
            }
            // every start in p..q reaches the same q, so none of them matches either
            p = (p + 1).max(q);
        } else {
            p += 1;
        }
    }
    None
}

/// The TypeScript's skip (`\s*(?:/\*[\s\S]*?\*/\s*)*`) from `i`: whitespace and the comments that close. `last_close` is
/// where the text's last "*/" starts: a comment opened after it never closes, so it is not searched for.
fn skip_comments(t: &[u8], mut i: usize, last_close: Option<usize>) -> usize {
    i = skip_ws(t, i);
    while t[i.min(t.len())..].starts_with(b"/*") && last_close.is_some_and(|c| c >= i + 2) {
        let Some(e) = find_sub(t, b"*/", i + 2) else { break };
        i = skip_ws(t, e + 2);
    }
    i
}

/// The entity number and the body's start of a statement head at `i` (`#(\d+)\s*=\s*`).
fn head_at(t: &[u8], i: usize) -> Option<(f64, usize)> {
    if t.get(i) != Some(&b'#') {
        return None;
    }
    let mut k = i + 1;
    while k < t.len() && t[k].is_ascii_digit() {
        k += 1;
    }
    if k == i + 1 {
        return None;
    }
    let key = num_of(&t[i + 1..k]);
    let k = skip_ws(t, k);
    if t.get(k) != Some(&b'=') {
        return None;
    }
    Some((key, skip_ws(t, k + 1)))
}

/// [A-Z0-9_]
#[inline]
fn ident(b: u8) -> bool {
    b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_'
}

/// The type and the offset after its "(" of a typed statement (`^([A-Z][A-Z0-9_]*)\s*\(`), or None.
fn typed_head(s: &[u8]) -> Option<(&[u8], usize)> {
    if s.is_empty() || !s[0].is_ascii_uppercase() {
        return None;
    }
    let mut k = 1;
    while k < s.len() && ident(s[k]) {
        k += 1;
    }
    let m = skip_ws(s, k);
    if s.get(m) == Some(&b'(') {
        Some((&s[..k], m + 1))
    } else {
        None
    }
}

/// The string literals of an argument list, with doubled quotes undone (stringsOf).
pub fn strings_of(args: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < args.len() {
        if args[i] == b'\'' {
            if let Some((c, e)) = string_at(args, i) {
                out.push(unpair(&args[i + 1..c]));
                i = e;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// The entity numbers an argument list refers to, in order, with the string literals skipped (refsOf).
pub fn refs_of(args: &[u8]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < args.len() {
        match args[i] {
            b'\'' => match string_at(args, i) {
                Some((_, e)) => i = e,
                None => i += 1,
            },
            b'#' => {
                let mut k = i + 1;
                while k < args.len() && args[k].is_ascii_digit() {
                    k += 1;
                }
                if k > i + 1 {
                    out.push(num_of(&args[i + 1..k]));
                    i = k;
                } else {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    out
}

/// The layers of a STEP file's text: which product each solid of it is, and the layer each is on (layersOfStep).
pub fn layers_of_step(text: &[u8]) -> Layers<'_> {
    let ents = statements_of(text);
    let mut layer_of: HashMap<u64, Vec<u8>> = HashMap::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "PRESENTATION_LAYER_ASSIGNMENT") {
            continue;
        }
        let name = strings_of(e.args).into_iter().next().unwrap_or_default();
        for r in refs_of(e.args) {
            layer_of.entry(js::map_key(r)).or_insert_with(|| name.clone());
        }
    }
    // the product of each shape representation: its representation is the one a SHAPE_DEFINITION_REPRESENTATION names
    let mut product_of_rep: OrdMap<Vec<u8>> = OrdMap::new();
    for (_, e) in ents.iter() {
        if !is(e.ty, "SHAPE_DEFINITION_REPRESENTATION") {
            continue;
        }
        let refs = refs_of(e.args);
        let shape = refs.first().copied();
        let rep = refs.get(1).copied();
        let product = shape.and_then(|s| product_of(&ents, s));
        if let (Some(rep), Some(product)) = (rep, product) {
            product_of_rep.set(rep, product);
        }
    }
    // a representation related to another by SHAPE_REPRESENTATION_RELATIONSHIP is of the same product (both sides read first)
    for (_, e) in ents.iter() {
        if !is(e.ty, "SHAPE_REPRESENTATION_RELATIONSHIP") {
            continue;
        }
        let refs = refs_of(e.args);
        let a = refs.first().copied();
        let b = refs.get(1).copied();
        let pa = a.and_then(|x| product_of_rep.get(x).cloned());
        let pb = b.and_then(|x| product_of_rep.get(x).cloned());
        if let (Some(b), Some(pa)) = (b, pa.as_ref()) {
            if pb.is_none() {
                product_of_rep.set(b, pa.clone());
            }
        }
        if let (Some(a), Some(pb)) = (a, pb.as_ref()) {
            if pa.is_none() {
                product_of_rep.set(a, pb.clone());
            }
        }
    }
    let mut shapes = Vec::new();
    for (rep, product) in product_of_rep.iter() {
        let Some(e) = ents.get(rep) else { continue };
        if !e.ty.ends_with(b"SHAPE_REPRESENTATION") {
            continue;
        }
        // a shape representation's last reference is its context; the ones before it are the items
        let refs = refs_of(e.args);
        for &item in &refs[..refs.len().saturating_sub(1)] {
            if let Some(it) = ents.get(item) {
                if SHAPE_TYPES.iter().any(|t| is(it.ty, t)) {
                    shapes.push(LayeredShape { product: product.clone(), shape: item, layer: layer_of.get(&js::map_key(item)).cloned() });
                }
            }
        }
    }
    let mm_per_unit = mm_per_length_unit(&ents, text);
    Layers { shapes, ents, mm_per_unit, boxes: HashMap::new(), extremes: HashMap::new() }
}

/// The millimetres per metre-unit of an SI prefix group (`MM_PER_PREFIX`), or None.
fn mm_per_prefix(group: &[u8]) -> Option<f64> {
    match group {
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

/// Millimetres per metre-unit of an SI_UNIT(prefix, .METRE.) text, or None.
fn mm_per_si_metre(args: Option<&[u8]>) -> Option<f64> {
    mm_per_prefix(si_unit_prefix(args?)?)
}

/// The prefix group of the first `SI_UNIT(group, .METRE.)`: /SI_UNIT\((\$|\.[A-Z]+\.),\s*\.METRE\.\)/.
fn si_unit_prefix(s: &[u8]) -> Option<&[u8]> {
    let pat = b"SI_UNIT(";
    let mut p = 0;
    while let Some(at) = find_sub(s, pat, p) {
        let q = at + pat.len();
        let group_end = if s.get(q) == Some(&b'$') {
            Some(q + 1)
        } else if s.get(q) == Some(&b'.') {
            let mut k = q + 1;
            while k < s.len() && s[k].is_ascii_uppercase() {
                k += 1;
            }
            if k > q + 1 && s.get(k) == Some(&b'.') {
                Some(k + 1)
            } else {
                None
            }
        } else {
            None
        };
        if let Some(ge) = group_end {
            if s.get(ge) == Some(&b',') {
                let r = skip_ws(s, ge + 1);
                if s[r.min(s.len())..].starts_with(b".METRE.)") {
                    return Some(&s[q..ge]);
                }
            }
        }
        p = at + 1;
    }
    None
}

/// The value of the first `LENGTH_MEASURE(` that holds a number (/LENGTH_MEASURE\(\s*([-+0-9.Ee]+)\s*\)/).
fn length_measure_value(s: &[u8]) -> Option<&[u8]> {
    let pat = b"LENGTH_MEASURE(";
    let mut p = 0;
    while let Some(at) = find_sub(s, pat, p) {
        let start = skip_ws(s, at + pat.len());
        let mut k = start;
        while k < s.len() && matches!(s[k], b'-' | b'+' | b'0'..=b'9' | b'.' | b'E' | b'e') {
            k += 1;
        }
        if k > start && s.get(skip_ws(s, k)) == Some(&b')') {
            return Some(&s[start..k]);
        }
        p = at + 1;
    }
    None
}

/// Millimetres per unit of the file's length: the length unit its GLOBAL_UNIT_ASSIGNED_CONTEXT names (an SI unit by its
/// prefix, a conversion-based unit by its factor times its base's millimetres), else the first SI metre in the text.
fn mm_per_length_unit(ents: &Ents, text: &[u8]) -> Option<f64> {
    for (_, e) in ents.iter() {
        let Some(at) = find_sub(e.args, b"GLOBAL_UNIT_ASSIGNED_CONTEXT", 0) else { continue };
        for u in refs_of(&e.args[at..]) {
            let Some(unit) = ents.get(u) else { continue };
            if find_sub(unit.args, b"LENGTH_UNIT()", 0).is_none() {
                continue;
            }
            if find_sub(unit.args, b"CONVERSION_BASED_UNIT(", 0).is_none() {
                return mm_per_si_metre(Some(unit.args));
            }
            let measure = refs_of(unit.args).first().and_then(|&m| ents.get(m));
            let value = match measure {
                Some(m) if is(m.ty, "MEASURE_WITH_UNIT") || is(m.ty, "LENGTH_MEASURE_WITH_UNIT") => length_measure_value(m.args),
                _ => None,
            };
            let base = measure.and_then(|m| mm_per_si_metre(refs_of(m.args).first().and_then(|&r| ents.get(r)).map(|x| x.args)));
            let factor = value.map_or(f64::NAN, num_of);
            return match base {
                Some(base) if factor.is_finite() => Some(factor * base),
                _ => None,
            };
        }
    }
    mm_per_si_metre(Some(text))
}

/// The product a shape definition belongs to: its PRODUCT_DEFINITION_SHAPE, PRODUCT_DEFINITION, PRODUCT_DEFINITION_FORMATION
/// and PRODUCT; the product's name is its second string.
fn product_of(ents: &Ents, definition_shape: f64) -> Option<Vec<u8>> {
    let first_ref = |id: Option<f64>, ty: &str| -> Option<f64> {
        let e = ents.get(id?)?;
        if is(e.ty, ty) {
            refs_of(e.args).first().copied()
        } else {
            None
        }
    };
    let definition = first_ref(Some(definition_shape), "PRODUCT_DEFINITION_SHAPE");
    let formation = first_ref(definition, "PRODUCT_DEFINITION");
    let product = first_ref(formation, "PRODUCT_DEFINITION_FORMATION");
    let e = ents.get(product?)?;
    if !is(e.ty, "PRODUCT") {
        return None;
    }
    strings_of(e.args).into_iter().nth(1)
}

/// The layer a mesh of the product `name` is on, given its box in millimetres (layerOfMesh): None when no layer settles
/// it (undefined), Some(None) when its solid is on none, Some(Some(layer)) otherwise.
pub fn layer_of_mesh(layers: &mut Layers, name: &[u8], bx: Bounds) -> Option<Option<Vec<u8>>> {
    let cands: Vec<(f64, Option<Vec<u8>>)> = layers.shapes.iter().filter(|s| s.product == name).map(|s| (s.shape, s.layer.clone())).collect();
    let first = cands.first()?;
    if cands.iter().all(|c| c.1 == first.1) {
        return Some(first.1.clone());
    }
    let mut hits = Vec::new();
    for (shape, layer) in &cands {
        if let Some(b) = box_of_shape(layers, *shape) {
            if boxes_match(&b, &bx) {
                hits.push(layer.clone());
            }
        }
    }
    if hits.len() == 1 {
        hits.pop()
    } else {
        None
    }
}

/// A shape's box in millimetres, from the vertices it reaches (boxOfShape, None when the file's unit is unknown or it
/// has none). Its extreme vertices are kept beside it.
pub fn box_of_shape(layers: &mut Layers, shape: f64) -> Option<Bounds> {
    box_of_shape_in(&layers.ents, layers.mm_per_unit, &mut layers.boxes, &mut layers.extremes, shape)
}

/// box_of_shape over the file's entities and the caches of boxes and extremes (the caller keeps the caches).
pub fn box_of_shape_in(ents: &Ents, mm_per_unit: Option<f64>, boxes: &mut HashMap<u64, Option<Bounds>>, extremes: &mut HashMap<u64, Vec<[f64; 3]>>, shape: f64) -> Option<Bounds> {
    let key = js::map_key(shape);
    if let Some(b) = boxes.get(&key) {
        return *b;
    }
    let mut bounds = None;
    if let Some(scale) = mm_per_unit {
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        // the visit (an index into `visits`) that holds each axis's least and greatest value
        let mut lo_at: [Option<usize>; 3] = [None; 3];
        let mut hi_at: [Option<usize>; 3] = [None; 3];
        let mut visits: Vec<[f64; 3]> = Vec::new();
        let mut seen: HashSet<u64> = HashSet::new();
        let mut stack = vec![shape];
        while let Some(id) = stack.pop() {
            if !seen.insert(js::map_key(id)) {
                continue;
            }
            let Some(e) = ents.get(id).copied() else { continue };
            let refs = refs_of(e.args);
            if is(e.ty, "VERTEX_POINT") {
                if let Some(xyz) = vertex_xyz(ents, &refs) {
                    let at = [xyz[0] * scale, xyz[1] * scale, xyz[2] * scale];
                    let mut me: Option<usize> = None;
                    for k in 0..3 {
                        if at[k] < lo[k] {
                            lo[k] = at[k];
                            let idx = *me.get_or_insert_with(|| {
                                visits.push(at);
                                visits.len() - 1
                            });
                            lo_at[k] = Some(idx);
                        }
                        if at[k] > hi[k] {
                            hi[k] = at[k];
                            let idx = *me.get_or_insert_with(|| {
                                visits.push(at);
                                visits.len() - 1
                            });
                            hi_at[k] = Some(idx);
                        }
                    }
                }
                continue;
            }
            stack.extend(refs);
        }
        if lo[0].is_finite() {
            bounds = Some(Bounds { lo, hi });
            // the visits extreme on some axis, each once, in the order lo x, y, z and then hi x, y, z
            let mut uniq: Vec<usize> = Vec::new();
            for idx in lo_at.iter().chain(hi_at.iter()).flatten() {
                if !uniq.contains(idx) {
                    uniq.push(*idx);
                }
            }
            extremes.insert(key, uniq.iter().map(|&i| visits[i]).collect());
        }
    }
    boxes.insert(key, bounds);
    bounds
}

/// A shape's extreme vertices in millimetres (extremesOfShape): none when it has no box.
pub fn extremes_of_shape(layers: &mut Layers, shape: f64) -> Vec<[f64; 3]> {
    box_of_shape(layers, shape);
    layers.extremes.get(&js::map_key(shape)).cloned().unwrap_or_default()
}

/// extremes_of_shape over the caches (see box_of_shape_in).
pub fn extremes_of_shape_in(ents: &Ents, mm_per_unit: Option<f64>, boxes: &mut HashMap<u64, Option<Bounds>>, extremes: &mut HashMap<u64, Vec<[f64; 3]>>, shape: f64) -> Vec<[f64; 3]> {
    box_of_shape_in(ents, mm_per_unit, boxes, extremes, shape);
    extremes.get(&js::map_key(shape)).cloned().unwrap_or_default()
}

/// A VERTEX_POINT's coordinates: its first reference's CARTESIAN_POINT, when its last parenthesis group holds three
/// finite numbers (split on commas, each Number()ed).
fn vertex_xyz(ents: &Ents, refs: &[f64]) -> Option<[f64; 3]> {
    let p = ents.get(*refs.first()?)?;
    if !is(p.ty, "CARTESIAN_POINT") {
        return None;
    }
    // /\(([^()]*)\)\s*$/: the group that closes the text, less its trailing whitespace
    let s = p.args;
    let mut e = s.len();
    while e > 0 && is_ws(s[e - 1]) {
        e -= 1;
    }
    if e == 0 || s[e - 1] != b')' {
        return None;
    }
    let close = e - 1;
    let mut k = close;
    let group = loop {
        if k == 0 {
            return None;
        }
        k -= 1;
        match s[k] {
            b'(' => break &s[k + 1..close],
            b')' => return None,
            _ => {}
        }
    };
    let mut v = [0.0f64; 3];
    let mut count = 0usize;
    for piece in group.split(|&b| b == b',') {
        if count < 3 {
            v[count] = num_of(piece);
        }
        count += 1;
    }
    if count == 3 && v.iter().all(|x| x.is_finite()) {
        Some(v)
    } else {
        None
    }
}

/// Whether two boxes agree to within 1% of the first's diagonal, and 0.1 mm.
fn boxes_match(a: &Bounds, b: &Bounds) -> bool {
    let diag = js::hypot3(a.hi[0] - a.lo[0], a.hi[1] - a.lo[1], a.hi[2] - a.lo[2]);
    let tol = 0.01 * diag + 0.1;
    (0..3).all(|k| (a.lo[k] - b.lo[k]).abs() <= tol && (a.hi[k] - b.hi[k]).abs() <= tol)
}

/// A mesh's box from its vertices, given as x, y, z triples (boxOfPositions).
pub fn box_of_positions(pos: &[f64]) -> Bounds {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut i = 0;
    while i + 2 < pos.len() {
        for k in 0..3 {
            lo[k] = js::min(lo[k], pos[i + k]);
            hi[k] = js::max(hi[k], pos[i + k]);
        }
        i += 3;
    }
    Bounds { lo, hi }
}
