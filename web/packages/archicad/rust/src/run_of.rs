//! building.ts's runOf, ranClean, partBodiesOf (partBodies with its 1 km filter) and gdlProperty, in Rust (slice G6c5 step 2).
//! runOf takes a placed part and the key its runs are shared by (the library part's file, its parameters as JSON.stringify
//! writes them and, for a door or window, its size and sides), gives the part's PartRun from the library (gdl_host's
//! Library, the same run op 480 gives), caches it by key, and leaves a run that drew random numbers out of the cache.
//!
//! Probe operations (the TypeScript's runOf, partBodiesOf and gdlProperty over the file's own read, and the keys):
//!   436 runOfParts({ file, wanted, thickness, frames, looks }): the calls archicadDoorsWindows and the objects loop make, in
//!       order: every door and window (its key from thickness[i], its size and sides), then every object and lamp (its key
//!       from its file and parameters); each answers { key, run, bodies } (bodies: partBodiesOf of the run, through frames[i]
//!       when given, else the placed element's own position and turn, and the looks table), or { handedOver: true }.
//!   437 runKeys(records): the key of each made-up record ({ opening, o, t, width, height } with o the read's object).
//!   438 gdlProperties(params): gdlProperty of each made-up parameter.
//!   439 bodiesOf({ looks, items: [{ bodies, frame }] }): partBodiesOf of each made-up body list through its frame.

use crate::gdl::interp::Hand;
use crate::gdl::runtime::{Body, Face, PartMaterials, Units};
use crate::gdl_host::{part_in, part_run_tree, run_part, Library, PartRun};
use crate::gdl_parts::{part_bodies, Frame};
use crate::host_read::{arch_read, files_of, host_read_of, record_of};
use crate::libparts_read::{units_of, PartTable};
use crate::objects::{objects_in_file, wanted_of, Objects};
use crate::structure_stairs::truthy;
use rodeo_format::js;
use rodeo_format::{Obj, Value as Tree};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

type R<T> = Result<T, String>;

/// building.ts's M (millimetres in a metre) and SANE_MM (a body farther than this from its part's origin is dropped).
const M: f64 = 1000.0;
pub(crate) const SANE_MM: f64 = 1e6;

/// building.ts's round: to three decimals, as Math.round(v * 1000) / 1000.
fn round3(v: f64) -> f64 {
    js::round(v * 1000.0) / 1000.0
}

/// JavaScript's text of a string (ASCII) as units.
fn units(s: &str) -> Units {
    s.encode_utf16().collect()
}

/// The JSON.stringify form of a value, written into `out`: an object's undefined fields are left out, an array's undefined
/// items are null, a number that is not finite is null. Returns false (and writes nothing) for undefined. The text is the
/// same as stringify over the JSON tree (what rodeo_format's json::stringify writes), without building that tree.
fn json_into(v: &Tree, out: &mut Units) -> bool {
    match v {
        Tree::Undefined => return false,
        Tree::Null => push_ascii(out, "null"),
        Tree::Bool(b) => push_ascii(out, if *b { "true" } else { "false" }),
        Tree::Num(x) => json_num(*x, out),
        Tree::Str(s) => json_quote_str(s, out),
        Tree::Str16(u) => json_quote(u, out),
        Tree::Nums(n) => {
            out.push(b'[' as u16);
            for (i, x) in n.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                json_num(*x, out);
            }
            out.push(b']' as u16);
        }
        Tree::Arr(items) => {
            out.push(b'[' as u16);
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !json_into(x, out) {
                    push_ascii(out, "null");
                }
            }
            out.push(b']' as u16);
        }
        Tree::Obj(fields) => {
            out.push(b'{' as u16);
            let mut first = true;
            for (k, x) in fields.iter() {
                if matches!(x, Tree::Undefined) {
                    continue;
                }
                if !first {
                    out.push(b',' as u16);
                }
                first = false;
                json_quote_str(k.as_str(), out);
                out.push(b':' as u16);
                json_into(x, out);
            }
            out.push(b'}' as u16);
        }
        _ => out.extend(units("null")),
    }
    true
}

/// A number as JSON.stringify writes it (null when it is not finite). The run keys are this same text: the RunOf check
/// compares them with the TypeScript's.
fn json_num(x: f64, out: &mut Units) {
    if !x.is_finite() {
        push_ascii(out, "null");
    } else if x.fract() == 0.0 && x.abs() < 1e15 {
        // an integer below 1e15 is exact in a double and JavaScript writes its digits as they are (-0 as 0): no String made
        let mut n = x as i64;
        if n == 0 {
            out.push(b'0' as u16);
            return;
        }
        if n < 0 {
            out.push(b'-' as u16);
            n = -n;
        }
        let mut digits = [0u8; 16];
        let mut i = digits.len();
        while n > 0 {
            i -= 1;
            digits[i] = b'0' + (n % 10) as u8;
            n /= 10;
        }
        out.extend(digits[i..].iter().map(|&c| c as u16));
    } else {
        // num_to_string's text is ASCII
        out.extend(js::num_to_string(x).bytes().map(|c| c as u16));
    }
}

/// An ASCII text written into `out` as units (no String or Vec made for it).
#[inline]
fn push_ascii(out: &mut Units, s: &str) {
    out.extend(s.bytes().map(|c| c as u16));
}

/// A string as JSON.stringify writes it, straight from its UTF-16 units (json_quote's text): a Rust string has no unpaired
/// surrogate, so each surrogate is one half of a pair, which json_quote writes as it is.
fn json_quote_str(s: &str, out: &mut Units) {
    out.push(b'"' as u16);
    for c in s.encode_utf16() {
        match c {
            0x22 => push_ascii(out, "\\\""),
            0x5c => push_ascii(out, "\\\\"),
            8 => push_ascii(out, "\\b"),
            12 => push_ascii(out, "\\f"),
            10 => push_ascii(out, "\\n"),
            13 => push_ascii(out, "\\r"),
            9 => push_ascii(out, "\\t"),
            0..=0x1f => out.extend(format!("\\u{:04x}", c).encode_utf16()),
            _ => out.push(c),
        }
    }
    out.push(b'"' as u16);
}

/// A string as JSON.stringify writes it: quoted, with the escapes JSON takes, and an unpaired surrogate as \udxxx (the same
/// text as rodeo_format's json quote).
fn json_quote(s: &[u16], out: &mut Units) {
    out.push(b'"' as u16);
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        let pair = (0xD800..=0xDBFF).contains(&c) && i + 1 < s.len() && (0xDC00..=0xDFFF).contains(&s[i + 1]);
        if pair {
            out.push(c);
            out.push(s[i + 1]);
            i += 2;
            continue;
        }
        match c {
            0x22 => out.extend(units("\\\"")),
            0x5c => out.extend(units("\\\\")),
            8 => out.extend(units("\\b")),
            12 => out.extend(units("\\f")),
            10 => out.extend(units("\\n")),
            13 => out.extend(units("\\r")),
            9 => out.extend(units("\\t")),
            0..=0x1f | 0xD800..=0xDFFF => out.extend(format!("\\u{:04x}", c).encode_utf16()),
            _ => out.push(c),
        }
        i += 1;
    }
    out.push(b'"' as u16);
}

/// JSON.stringify(v) as units ("undefined" where it gives undefined, as a template literal writes it).
fn json_text(v: &Tree) -> Units {
    // a placed part's parameters are about 8 KB of text: one allocation for them, not a doubling growth
    let mut out = Vec::with_capacity(8192);
    if !json_into(v, &mut out) {
        push_ascii(&mut out, "undefined");
    }
    out
}

/// A value in a template literal, as String(v) writes it (booleans, numbers, text, null and undefined).
fn text_of_value(v: &Tree) -> Units {
    match v {
        Tree::Bool(b) => units(if *b { "true" } else { "false" }),
        Tree::Num(x) => units(&js::num_to_string(*x)),
        Tree::Str(s) => units(s),
        Tree::Str16(u) => u.clone(),
        Tree::Null => units("null"),
        _ => units("undefined"),
    }
}

/// The key of a door's or window's run (archicadDoorsWindows): its library part's file, its parameters as JSON, its
/// thickness, width and height rounded to thousandths, whether it is mirrored and on the other side, and its reveal's side
/// and depth. None when the opening has no library part.
pub fn opening_key(o: &Tree, t: f64, width: f64, height: f64, table: &PartTable) -> Option<Units> {
    let lib = table.lib_part(o);
    if !truthy(lib) {
        return None;
    }
    let mut key = units_of(lib.get("fileName"));
    key.extend(units("|"));
    key.extend(json_text(&table.params(o)));
    key.extend(units(&format!("|{}|{}|{}|", js::num_to_string(round3(t)), js::num_to_string(round3(width)), js::num_to_string(round3(height)))));
    key.extend(text_of_value(o.get("mirrored")));
    key.extend(units("|"));
    key.extend(text_of_value(o.get("otherSide")));
    key.extend(units("|"));
    key.extend(text_of_value(o.get("refSide")));
    key.extend(units(&format!("|{}", js::num_to_string(round3(o.get("revealDepthFromSide").as_f64().unwrap_or(f64::NAN))))));
    Some(key)
}

/// The key of an object's or lamp's run (the objects loop, stamps and curtain panels): its library part's file and its
/// parameters as JSON. None when it has no library part.
pub fn object_key(o: &Tree, table: &PartTable) -> Option<Units> {
    let lib = table.lib_part(o);
    if !truthy(lib) {
        return None;
    }
    let mut key = units_of(lib.get("fileName"));
    key.push(b'|' as u16);
    // the parameters' text is written straight into the key (json_text's, with its "undefined" for none)
    key.reserve(8192);
    if !json_into(&table.params(o), &mut key) {
        push_ascii(&mut key, "undefined");
    }
    Some(key)
}

/// ranClean (building.ts): the run's warnings are all REQUEST ones (requests they asked, which the run answers).
pub fn ran_clean(run: &PartRun) -> bool {
    let request = units("request ");
    run.warnings.iter().all(|(k, _)| k.starts_with(&request))
}

/// runOf (building.ts): the placed part's run through the library, cached by key; a run with random numbers is not cached
/// (its key is then run anew), and a run that drew nothing and didn't run clean is null.
pub struct RunOf<'l, 'a> {
    lib: Option<&'l Library<'a>>,
    runs: HashMap<Units, Option<Rc<PartRun>>>,
    random: HashSet<Units>,
}

impl<'l, 'a> RunOf<'l, 'a> {
    /// `lib` is None where the file has no library (runOf then gives null for every part).
    pub fn new(lib: Option<&'l Library<'a>>) -> RunOf<'l, 'a> {
        RunOf { lib, runs: HashMap::new(), random: HashSet::new() }
    }

    /// Whether the file has a library (`lib`). Without one every run is null, so a caller need not build a part's key or
    /// record for it (the key is only the cache's; run_of gives None before it reads either).
    pub fn has_library(&self) -> bool {
        self.lib.is_some()
    }

    /// runOf.undrawn(part): why a part that gave no run can't be drawn, as the report says it.
    pub fn undrawn(&self, part: &crate::gdl_host::PartIn) -> Option<&'static str> {
        self.lib.and_then(|l| l.undrawn(part))
    }

    /// runOf(part, key): Ok(None) for null; Err where the run must be made in the TypeScript (the module's hand-over).
    pub fn run_of(&mut self, part: &crate::gdl_host::PartIn, key: Option<Units>) -> Result<Option<Rc<PartRun>>, Hand> {
        self.run_keyed(key, |lib| run_part(lib, part))
    }

    /// run_of with the part made only when the run is not cached (the part's record is not built for a cached key). Same
    /// answers as run_of with `make()`.
    pub fn run_of_with(&mut self, key: Option<Units>, make: impl FnOnce() -> crate::gdl_host::PartIn) -> Result<Option<Rc<PartRun>>, Hand> {
        self.run_keyed(key, |lib| run_part(lib, &make()))
    }

    fn run_keyed(&mut self, key: Option<Units>, make: impl FnOnce(&Library<'a>) -> Result<Option<PartRun>, Hand>) -> Result<Option<Rc<PartRun>>, Hand> {
        let Some(lib) = self.lib else { return Ok(None) };
        let mut key = key;
        if let Some(k) = &key {
            if self.random.contains(k) {
                key = None;
            }
        }
        if let Some(k) = &key {
            if let Some(hit) = self.runs.get(k) {
                return Ok(hit.clone());
            }
        }
        let mut run = make(lib)?.map(Rc::new);
        if let Some(r) = &run {
            if r.bodies.is_empty() && r.wires.is_empty() && r.plan.is_empty() && !ran_clean(r) {
                run = None;
            }
        }
        if let Some(k) = key {
            if run.as_ref().is_some_and(|r| r.random == Some(true)) {
                self.random.insert(k);
            } else {
                self.runs.insert(k, run.clone());
            }
        }
        Ok(run)
    }
}

/// partBodiesOf (building.ts): the part's bodies in the project (partBodies), those with a point more than a kilometre from the
/// frame's origin left out. A face's points are compared on each of x, y, z; NaN is kept out, as the TypeScript's `<` keeps it.
pub fn part_bodies_of(bodies: &[Body], materials: Option<&PartMaterials>, frame: &Frame, look: &dyn Fn(f64) -> Tree) -> Vec<Tree> {
    part_bodies(bodies, materials, frame, look)
        .into_iter()
        .filter(|b| {
            b.get("faces").as_arr().unwrap_or(&[]).iter().all(|f| {
                let vs = f.nums().unwrap_or_default();
                vs.iter().enumerate().all(|(k, v)| (v - frame.o[k % 3]).abs() < SANE_MM)
            })
        })
        .collect()
}

/// gdlProperty (building.ts): a parameter as a property of the element, by its GDL type; None where it is not one.
pub fn gdl_property(p: &Tree) -> Option<Tree> {
    let v = p.get("value");
    if matches!(v, Tree::Null) || matches!(v, Tree::Arr(_) | Tree::Nums(_)) {
        return None;
    }
    let name = p.get("name");
    let name_text = name.as_str()?;
    if name_text.is_empty() {
        return None;
    }
    let prop = |kind: &str, value: Tree| -> Tree { Obj::new().set("name", name.clone()).set("kind", kind).set("value", value).into() };
    let number = match v {
        Tree::Num(x) => Some(*x),
        _ => None,
    };
    let kind_type = p.get("type").as_str()?;
    Some(match kind_type {
        "length" => prop("length", Tree::Num(round3(number? * M))),
        "angle" => prop("angle", Tree::Num(round3(number?))),
        "real" | "intensity" => prop("number", Tree::Num(number?)),
        "integer" | "lineType" | "material" | "fillPattern" | "penColor" | "buildingMaterial" | "profile" => prop("integer", Tree::Num(js::round(number?))),
        "boolean" | "lightSwitch" => prop("boolean", Tree::Bool(truthy(v))),
        "string" => match v.as_str() {
            Some(s) => prop("text", Tree::Str(s.to_string())),
            None => return None,
        },
        _ => return None,
    })
}

/// A frame from its Tree ({ o, x, y }, numbers as lists).
fn frame_of(t: &Tree) -> Frame {
    let o = t.get("o").nums().unwrap_or_default();
    let x = t.get("x").nums().unwrap_or_default();
    let y = t.get("y").nums().unwrap_or_default();
    let at = |v: &[f64], i: usize| v.get(i).copied().unwrap_or(f64::NAN);
    Frame { o: [at(&o, 0), at(&o, 1), at(&o, 2)], x: [at(&x, 0), at(&x, 1)], y: [at(&y, 0), at(&y, 1)] }
}

/// The frame a placed element's runs are drawn in when none is given: its position and turn (openings: at the origin).
fn default_frame(record: &Tree) -> Frame {
    let pos = record.get("pos").nums().unwrap_or_else(|| vec![0.0, 0.0, 0.0]);
    let angle = record.get("angle").as_f64().unwrap_or(0.0);
    Frame {
        o: [pos.first().copied().unwrap_or(0.0), pos.get(1).copied().unwrap_or(0.0), pos.get(2).copied().unwrap_or(0.0)],
        x: [js::cos(angle), js::sin(angle)],
        y: [-js::sin(angle), js::cos(angle)],
    }
}

/// The look of a material from the probe's table ([material, look] pairs); an absent one is an empty object.
fn look_table(table: &Tree) -> impl Fn(f64) -> Tree + '_ {
    move |m: f64| {
        for entry in table.as_arr().unwrap_or(&[]) {
            if entry.at(0).as_f64().is_some_and(|k| js::map_key(k) == js::map_key(m)) {
                return entry.at(1).clone();
            }
        }
        Obj::new().into()
    }
}

/// Probe operation 436 (see the module comment).
fn runs_of_probe(input: &Tree) -> R<Tree> {
    let file = input.get("file").as_bytes().ok_or("the file is not bytes")?;
    let wanted = wanted_of(input.get("wanted"));
    let gathered = objects_in_file(file, wanted.as_ref())?;
    let objects = Objects::from_gathered(&gathered);
    let arch = arch_read(&objects)?;
    let thickness = input.get("thickness").nums().unwrap_or_default();
    let frames = input.get("frames");
    let looks = look_table(input.get("looks"));
    let read = host_read_of(&arch);
    let lib = arch.library.as_ref().map(|library| {
        let (files, bytes) = files_of(library);
        Library::new(&read, &files, &bytes)
    });
    let mut runs = RunOf::new(lib.as_ref());
    // the calls in order: doors and windows (with their thickness), then objects and lamps
    let mut calls: Vec<(&Tree, bool, Option<f64>)> = Vec::new();
    let lp = &arch.libparts;
    let mut t_index = 0usize;
    for list in [lp.get("doors"), lp.get("windows")] {
        for o in list.as_arr().unwrap_or(&[]) {
            calls.push((o, true, Some(thickness.get(t_index).copied().unwrap_or(f64::NAN))));
            t_index += 1;
        }
    }
    for list in [lp.get("objects"), lp.get("lamps")] {
        for o in list.as_arr().unwrap_or(&[]) {
            calls.push((o, false, None));
        }
    }
    let mut out = Vec::with_capacity(calls.len());
    for (c, (o, opening, t)) in calls.iter().enumerate() {
        let record = record_of(o, *opening, &arch.table);
        let part = part_in(&record);
        let key = match t {
            Some(t) => opening_key(o, *t, o.get("width").as_f64().unwrap_or(f64::NAN) * M, o.get("height").as_f64().unwrap_or(f64::NAN) * M, &arch.table),
            None => object_key(o, &arch.table),
        };
        let key_out = match &key {
            Some(k) => Tree::Str16(k.clone()),
            None => Tree::Null,
        };
        match runs.run_of(&part, key) {
            Ok(run) => {
                let frame = match frames.at(c) {
                    f @ Tree::Obj(_) => frame_of(f),
                    _ => default_frame(&record),
                };
                let bodies = match &run {
                    Some(r) => part_bodies_of(&r.bodies, Some(&r.materials), &frame, &looks),
                    None => Vec::new(),
                };
                let run_out = match &run {
                    Some(r) => part_run_tree(r),
                    None => Tree::Null,
                };
                out.push(Obj::new().set("key", key_out).set("run", run_out).set("bodies", Tree::Arr(bodies)).into());
            }
            Err(_) => out.push(Obj::new().set("handedOver", true).into()),
        }
    }
    Ok(Tree::Arr(out))
}

/// Probe operation 437: the key of each made-up record: { opening, o, t, width, height } (width and height in metres, as the
/// read's objects carry them).
fn keys_probe(input: &Tree) -> Tree {
    Tree::Arr(
        input
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|r| {
                let o = r.get("o");
                let key = if matches!(r.get("opening"), Tree::Bool(true)) {
                    opening_key(o, r.get("t").as_f64().unwrap_or(f64::NAN), o.get("width").as_f64().unwrap_or(f64::NAN) * M, o.get("height").as_f64().unwrap_or(f64::NAN) * M, &PartTable::default())
                } else {
                    object_key(o, &PartTable::default())
                };
                match key {
                    Some(k) => Tree::Str16(k),
                    None => Tree::Null,
                }
            })
            .collect(),
    )
}

/// Probe operation 438: gdlProperty of each made-up parameter (null where it gives none).
fn properties_probe(input: &Tree) -> Tree {
    Tree::Arr(input.as_arr().unwrap_or(&[]).iter().map(|p| gdl_property(p).unwrap_or(Tree::Null)).collect())
}

/// A made-up body from its Tree ({ closed, faces: [{ material, pts: [[x, y, z]…] }…] }).
pub(crate) fn body_of(t: &Tree) -> Body {
    let faces = arr(t.get("faces"))
        .iter()
        .map(|f| Face {
            material: f.get("material").as_f64().unwrap_or(f64::NAN),
            pts: arr(f.get("pts"))
                .iter()
                .map(|p| {
                    let v = p.nums().unwrap_or_default();
                    let at = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
                    [at(0), at(1), at(2)]
                })
                .collect(),
        })
        .collect();
    Body { faces, closed: truthy(t.get("closed")) }
}

fn arr(v: &Tree) -> &[Tree] {
    v.as_arr().unwrap_or(&[])
}

/// Probe operation 439: partBodiesOf of each made-up item in `items` ({ bodies, frame }), through the look table `looks` (as
/// 436's): the bodies each gives.
fn bodies_probe(input: &Tree) -> Tree {
    let looks = look_table(input.get("looks"));
    Tree::Arr(
        arr(input.get("items"))
            .iter()
            .map(|item| {
                let bodies: Vec<Body> = arr(item.get("bodies")).iter().map(body_of).collect();
                let frame = frame_of(item.get("frame"));
                Tree::Arr(part_bodies_of(&bodies, None, &frame, &looks))
            })
            .collect(),
    )
}

/// The operations of this file (see the module comment): 436 runOfParts, 437 runKeys, 438 gdlProperties, 439 bodiesOf.
pub fn call(op: u32, input: &Tree) -> R<Tree> {
    match op {
        436 => runs_of_probe(input),
        437 => Ok(keys_probe(input)),
        438 => Ok(properties_probe(input)),
        439 => Ok(bodies_probe(input)),
        _ => Err(format!("no operation {op}")),
    }
}
