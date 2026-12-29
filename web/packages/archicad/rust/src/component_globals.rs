//! componentGlobals.ts, step for step: the globals a stair component part gets (STAIR_TREAD_GEOMETRY and its flags,
//! TREAD_THICKNESS, STAIR_RISER_GEOMETRY, RISER_HEIGHT and the rest, the stair's own constants on every part, and the
//! stringers' STAIR_STRUCTURE_GEOMETRY), plus componentAngle (the plan angle of a part's frame) and unusedStairSlot.
//! Slice G2 of the archicad port: probe ops 420 to 422 (host_inputs.rs routes them here), each over a batch of parts.
//!
//! The read is what the TypeScript's ArchicadRead gives these functions: the stairs (with the fields they read) and the
//! library parts placed (owner, position and angle). The check picks those fields (archicadHostInputsWasm.check.ts); the
//! Map componentGlobals returns crosses as [key, value] pairs in the Map's order.
//!
//! The TypeScript's accidents, fixed in componentGlobals.ts with this crate (well-formed files read as before): the
//! stair's per-GUID records are read with Object.hasOwn, so a GUID that names an Object.prototype member gives nothing
//! (rule 8), and the tread levels that go into the typical rise drop a level that is not finite before the sort, whose
//! comparator gave NaN for it, so one bad tread could move the rises of every other one.

use crate::bodies::P;
use crate::libparts_read::PartTable;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// Tolerance for "on the step line" and "ahead of it", in metres.
const EPS: f64 = 0.02;

/// A stair's record of numbers by GUID: lookups are Object.hasOwn's; `order` is the record's own order (Object.values).
#[derive(Default)]
pub struct Rec {
    pub order: Vec<f64>,
    pub map: HashMap<String, f64>,
}

impl Rec {
    pub fn get(&self, key: &str) -> Option<f64> {
        self.map.get(key).copied()
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Pos3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

pub struct Placement {
    pub origin: Pos3,
    /// the 3 x 3 rotation, row-major as stored; an entry past the end reads as NaN, as `m[i]` does
    pub m: Vec<f64>,
}

impl Placement {
    fn m(&self, i: usize) -> f64 {
        self.m.get(i).copied().unwrap_or(f64::NAN)
    }
}

/// A straight flight's stringer (structure.ts's FlightStringer).
pub struct Stringer {
    pub side: f64,
    pub from: P,
    pub to: P,
    pub first: String,
    pub last: String,
    pub thickness: f64,
    pub width: f64,
    pub offset: f64,
    pub start: f64,
    pub end: f64,
    pub drop: f64,
}

pub struct Stair {
    pub placement: Option<Placement>,
    pub step_lines: Vec<(P, P)>,
    pub treads: HashSet<String>,
    pub risers: HashSet<String>,
    pub structures: HashSet<String>,
    /// Stair.stringers: its straight flights' stringers, by structure GUID
    pub stringers: HashMap<String, Stringer>,
    /// Stair.treadOutlines: None when the stair has none (undefined); a None entry is null
    pub tread_outlines: Option<Vec<Option<Vec<P>>>>,
    pub tread_thickness: Rec,
    pub riser_thickness: Rec,
    pub riser_slant: Rec,
}

pub struct Placed {
    /// (kind, guid) of the element that generated the part, when it has one
    pub owner: Option<(String, String)>,
    pub pos: Pos3,
    pub angle: f64,
    /// libPart?.fileName (None when the part has no library part; stairParts.ts reads "" then)
    pub lib_file: Option<String>,
    /// libPart?.subtype?.toUpperCase()
    pub lib_subtype: Option<String>,
    /// the part's parameters in order, by name, each as its number when it is a finite number (stairParts.ts's numOf).
    /// The names are shared: the same parameter names repeat across the objects of one library part (ParamNames).
    pub params: Vec<(Rc<str>, Option<f64>)>,
}

/// The parameter names of a placed list, each name kept once and shared by every part that has it. The parts of one library
/// part list their parameters in the same order, so the name at each position is usually the one the last part had there
/// (checked by its text, then looked up by text).
#[derive(Default)]
pub struct ParamNames {
    by_text: HashMap<String, Rc<str>>,
    last: Vec<Rc<str>>,
}

impl ParamNames {
    /// The shared name for the parameter at position `i` of its part, whose text is `raw`.
    fn name_at(&mut self, i: usize, raw: &str) -> Rc<str> {
        if let Some(r) = self.last.get(i) {
            if &**r == raw {
                return r.clone();
            }
        }
        let shared = match self.by_text.get(raw) {
            Some(r) => r.clone(),
            None => {
                let r: Rc<str> = Rc::from(raw);
                self.by_text.insert(raw.to_string(), r.clone());
                r
            }
        };
        if i < self.last.len() {
            self.last[i] = shared.clone();
        } else {
            self.last.push(shared.clone());
        }
        shared
    }
}

/// The stair parts of one stair: the placed treads and risers (indices into the read's objects, in the read's order).
pub struct Parts {
    pub treads: Vec<usize>,
    pub risers: Vec<usize>,
}

pub struct Read {
    pub stairs: Vec<Stair>,
    /// the read's placed objects (shared with the railing read where a stage reads both: placed_list_of)
    pub objects: Rc<[Placed]>,
    pub parts: Vec<Parts>,
    /// attributes.buildingMaterials as (index, surface), in order; a None surface is undefined
    pub materials: Vec<(f64, Option<f64>)>,
}

impl Read {
    /// partsOfStair for every stair: the objects whose owner is a stair part, kept by each stair's tread and riser GUIDs.
    pub fn new(stairs: Vec<Stair>, objects: Rc<[Placed]>) -> Read {
        let of_stair: Vec<usize> = (0..objects.len()).filter(|&i| owner_kind(&objects[i]) == Some("stair part")).collect();
        let parts = stairs
            .iter()
            .map(|s| Parts {
                treads: of_stair.iter().copied().filter(|&i| s.treads.contains(owner_guid(&objects[i]))).collect(),
                risers: of_stair.iter().copied().filter(|&i| s.risers.contains(owner_guid(&objects[i]))).collect(),
            })
            .collect();
        Read { stairs, objects, parts, materials: Vec::new() }
    }
}

fn owner_kind(o: &Placed) -> Option<&str> {
    o.owner.as_ref().map(|(k, _)| k.as_str())
}

fn owner_guid(o: &Placed) -> &str {
    o.owner.as_ref().map(|(_, g)| g.as_str()).unwrap_or("")
}

/// A GdlArray {kind, rows, cols, data, dynamic} with its data as a number[].
pub fn table(rows: usize, cols: usize, data: Vec<f64>) -> Value {
    Value::from(
        Obj::new()
            .set("kind", "array")
            .set("rows", rows as f64)
            .set("cols", cols as f64)
            .set("data", Value::Nums(data))
            .set("dynamic", false),
    )
}

/// The globals in the order the TypeScript's Map holds them: a key set again keeps its first place.
#[derive(Default)]
pub struct Out(pub Vec<(&'static str, Value)>);

impl Out {
    pub fn set(&mut self, key: &'static str, v: Value) {
        match self.0.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = v,
            None => self.0.push((key, v)),
        }
    }
}

fn dot(p: P, q: P) -> f64 {
    p.x * q.x + p.y * q.y
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn mid(a: P, b: P) -> P {
    P { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 }
}

fn unit(p: P) -> P {
    let l = js::hypot2(p.x, p.y);
    P { x: p.x / l, y: p.y / l }
}

/// The distance from p to the segment a b.
fn to_segment(p: P, a: P, b: P) -> f64 {
    let ab = sub(b, a);
    let l2 = dot(ab, ab);
    let t = if l2 > 0.0 { js::max(0.0, js::min(1.0, dot(sub(p, a), ab) / l2)) } else { 0.0 };
    js::hypot2(a.x + t * ab.x - p.x, a.y + t * ab.y - p.y)
}

fn median(v: &[f64]) -> f64 {
    let mut s = v.to_vec();
    js::sort_by(&mut s, |a, b| a - b);
    let m = s.len() >> 1;
    if s.len() % 2 == 1 {
        s[m]
    } else {
        (s[m - 1] + s[m]) / 2.0
    }
}

/// The stair an element belongs to: a tread, riser or structure object of it (the first such stair).
fn stair_of(read: &Read, guid: &str) -> Option<usize> {
    read.stairs.iter().position(|s| s.treads.contains(guid) || s.risers.contains(guid) || s.structures.contains(guid))
}

/// A point of a stair's local plan in the plan (plan = origin + [[m0, m3], [m1, m4]] · local).
fn to_plan(stair: &Stair, p: P) -> P {
    let pl = stair.placement.as_ref().expect("the callers check the placement");
    P { x: pl.origin.x + pl.m(0) * p.x + pl.m(3) * p.y, y: pl.origin.y + pl.m(1) * p.x + pl.m(4) * p.y }
}

/// The stair's step lines in plan.
fn steps_in_plan(stair: &Stair) -> Vec<(P, P)> {
    stair.step_lines.iter().map(|&(a, b)| (to_plan(stair, a), to_plan(stair, b))).collect()
}

/// StringerBand: a stringer as a flat band, its outline along the flight and up, at `at` from the part's origin in plan.
pub struct Band {
    pub at: P,
    pub dir: P,
    pub side: f64,
    pub width: f64,
    pub outline: Vec<[f64; 2]>,
}

/// STRINGER_CUT: how a stringer's end is cut.
const CUT_HORIZONTAL: f64 = 1.0;
const CUT_LEVEL: f64 = 4.0;
const CUT_UPRIGHT: f64 = 6.0;

/// stringerBand: the band of a straight flight's stringer, or None for a part that isn't one.
pub fn stringer_band(read: &Read, part: &Placed) -> Option<Band> {
    let (kind, guid) = part.owner.as_ref()?;
    if kind != "stair part" {
        return None;
    }
    let si = stair_of(read, guid)?;
    let stair = &read.stairs[si];
    stair.placement.as_ref()?;
    let s = stair.stringers.get(guid)?;
    let tread = |g: &str| read.parts[si].treads.iter().map(|&i| &read.objects[i]).find(|t| owner_guid(t) == g);
    let first = tread(&s.first)?;
    let last = tread(&s.last)?;
    let a = to_plan(stair, s.from);
    let b = to_plan(stair, s.to);
    let len = js::hypot2(b.x - a.x, b.y - a.y);
    if !(len > EPS) {
        return None;
    }
    let dir = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    // along the flight from its first tread's front edge
    let along = |p: P| -> f64 { dot(P { x: p.x - first.pos.x, y: p.y - first.pos.y }, dir) };
    let s0 = along(a);
    let s1 = along(b);
    let run = along(P { x: last.pos.x, y: last.pos.y });
    let rise = last.pos.z - first.pos.z;
    if !(run > EPS && rise > EPS) {
        return None;
    }
    let k = rise / run;
    let c = js::hypot2(1.0, k);
    let z0 = first.pos.z - part.pos.z + s.offset * c;
    let depth = s.thickness * c;
    let upper = |t: f64| -> f64 { z0 + k * t };
    let lower = |t: f64| -> f64 { z0 + k * t - depth };
    let upper_at = |z: f64| -> f64 { (z - z0) / k };
    let lower_at = |z: f64| -> f64 { (z - z0 + depth) / k };

    let mut outline: Vec<[f64; 2]> = Vec::new();
    let steps = steps_in_plan(stair);
    let step = stair_defaults(&steps, &tread_symbols(read, si, &steps)).map(|(rise, _)| rise);
    let floor = step.map(|step| first.pos.z - part.pos.z - step - s.drop);
    match floor {
        Some(floor) if s.start == CUT_HORIZONTAL => outline.extend([[upper_at(floor), floor], [lower_at(floor), floor]]),
        Some(floor) if s.start == CUT_UPRIGHT && lower(s0 + s.thickness) > floor => {
            outline.extend([[s0, upper(s0)], [s0, floor], [s0 + s.thickness, floor], [s0 + s.thickness, lower(s0 + s.thickness)]])
        }
        _ => outline.extend([[s0, upper(s0)], [s0, lower(s0)]]),
    }
    let top = last.pos.z - part.pos.z;
    if s.end == CUT_LEVEL && upper_at(top) < s1 && lower_at(top - s.thickness) < s1 {
        outline.extend([[lower_at(top - s.thickness), top - s.thickness], [s1, top - s.thickness], [s1, top], [upper_at(top), top]]);
    } else if s.end == CUT_HORIZONTAL {
        outline.extend([[lower_at(top), top], [upper_at(top), top]]);
    } else {
        outline.extend([[s1, lower(s1)], [s1, upper(s1)]]);
    }
    // the path's own line, at the first tread's front edge
    let at = P { x: a.x - dir.x * s0 - part.pos.x, y: a.y - dir.y * s0 - part.pos.y };
    Some(Band { at, dir, side: s.side, width: s.width, outline })
}

/// The part's frame in plan: x along its step line, y ahead (treadFrame); None when no step line lies under it.
#[derive(Clone, Copy)]
pub struct Frame {
    pub ux: P,
    pub uy: P,
}

fn tread_frame(steps: &[(P, P)], origin: P, symbol_angle: f64) -> Option<Frame> {
    let mids: Vec<P> = steps.iter().map(|&(a, b)| mid(a, b)).collect();
    let mut k: isize = -1;
    let mut best = f64::INFINITY;
    for (i, m) in mids.iter().enumerate() {
        let d = js::hypot2(m.x - origin.x, m.y - origin.y);
        let (a, b) = steps[i];
        if d < best && js::hypot2(b.x - a.x, b.y - a.y) >= EPS {
            best = d;
            k = i as isize;
        }
    }
    if k < 0 || best > 0.6 {
        let on = line_under(steps, origin);
        if on < 0 {
            return None;
        }
        let (a, b) = steps[on as usize];
        if js::hypot2(b.x - a.x, b.y - a.y) < EPS {
            return None;
        }
        k = on;
        best = 0.0;
    }
    let k = k as usize;
    let dir = unit(sub(steps[k].1, steps[k].0));
    let normal = P { x: -dir.y, y: dir.x };
    let parallel = |i: usize| -> bool {
        let other = unit(sub(steps[i].1, steps[i].0));
        dot(other, dir).abs() > 0.99
    };
    let mut side = 0.0;
    if best >= EPS {
        side = js::sign(dot(sub(mids[k], origin), normal));
    } else if k + 1 < steps.len() && parallel(k + 1) {
        side = js::sign(dot(sub(mids[k + 1], mids[k]), normal));
    } else if k >= 1 && parallel(k - 1) {
        side = -js::sign(dot(sub(mids[k - 1], mids[k]), normal));
    }
    if side == 0.0 {
        side = if dot(normal, P { x: -js::sin(symbol_angle), y: js::cos(symbol_angle) }) >= 0.0 { 1.0 } else { -1.0 };
    }
    let uy = P { x: side * normal.x, y: side * normal.y };
    let ux = P { x: uy.y, y: -uy.x };
    Some(Frame { ux, uy })
}

/// A step line seen from a part: how far ahead (along uy), across (along ux) and its length.
#[derive(Clone, Copy)]
pub struct Line {
    pub ahead: f64,
    pub across: f64,
    pub width: f64,
}

fn lines_from(steps: &[(P, P)], origin: P, frame: Frame) -> Vec<Line> {
    let mut out = Vec::new();
    for &(a, b) in steps {
        let len = js::hypot2(b.x - a.x, b.y - a.y);
        if len < EPS {
            continue;
        }
        let dir = unit(sub(b, a));
        if dot(dir, frame.ux).abs() < 0.99 {
            continue;
        }
        let m = P { x: (a.x + b.x) / 2.0 - origin.x, y: (a.y + b.y) / 2.0 - origin.y };
        out.push(Line { ahead: dot(m, frame.uy), across: dot(m, frame.ux), width: len });
    }
    out
}

/// frontFrom: the line the part stands on (its middle at the origin), or the run's own width where the scheme has none.
fn front_from(lines: &[Line]) -> Option<Line> {
    let mut front: Option<Line> = None;
    for l in lines {
        if l.ahead.abs() > EPS || l.across.abs() > EPS {
            continue;
        }
        let better = match front {
            None => true,
            Some(f) => l.ahead.abs() + l.across.abs() < f.ahead.abs() + f.across.abs(),
        };
        if better {
            front = Some(*l);
        }
    }
    let run: Vec<Line> = lines.iter().copied().filter(|l| l.across.abs() < EPS).collect();
    if front.is_none() && !run.is_empty() {
        let aheads: Vec<f64> = run.iter().map(|l| l.ahead).collect();
        let min_ahead = js::min_of(&aheads);
        let max_ahead = js::max_of(&aheads);
        if min_ahead - 0.5 <= 0.0 && 0.0 <= max_ahead + 0.5 {
            let total = run.iter().fold(0.0, |t, l| t + l.width);
            front = Some(Line { ahead: 0.0, across: 0.0, width: total / run.len() as f64 });
        }
    }
    front
}

/// The tread Symbs of a stair that stand on one of its step lines.
fn tread_symbols<'a>(read: &'a Read, si: usize, steps: &[(P, P)]) -> Vec<&'a Placed> {
    let mids: Vec<P> = steps.iter().map(|&(a, b)| mid(a, b)).collect();
    read.parts[si]
        .treads
        .iter()
        .map(|&i| &read.objects[i])
        .filter(|o| mids.iter().any(|m| js::hypot2(m.x - o.pos.x, m.y - o.pos.y) < EPS))
        .collect()
}

/// stairDefaults: the typical rise (between distinct tread levels) and going (between step lines); None when there is none.
fn stair_defaults(steps: &[(P, P)], treads: &[&Placed]) -> Option<(f64, f64)> {
    // A level that is not finite is dropped before the sort: its comparator gave NaN and moved the others (rule 8).
    // Set semantics: a level once (0 and -0 are one level).
    let mut seen: HashSet<u64> = HashSet::new();
    let mut levels: Vec<f64> = Vec::new();
    for t in treads {
        let r = js::round(t.pos.z * 1e4);
        if !r.is_finite() {
            continue;
        }
        let key = if r == 0.0 { 0.0f64.to_bits() } else { r.to_bits() };
        if seen.insert(key) {
            levels.push(r);
        }
    }
    js::sort_by(&mut levels, |a, b| a - b);
    let levels: Vec<f64> = levels.iter().map(|v| v / 1e4).collect();
    let rises: Vec<f64> = (1..levels.len()).map(|i| levels[i] - levels[i - 1]).filter(|&d| d > 0.01).collect();
    let mids: Vec<P> = steps.iter().map(|&(a, b)| mid(a, b)).collect();
    let spacing: Vec<f64> = (1..mids.len())
        .map(|i| js::hypot2(mids[i].x - mids[i - 1].x, mids[i].y - mids[i - 1].y))
        .filter(|&d| d > EPS)
        .collect();
    if rises.is_empty() || spacing.is_empty() {
        return None;
    }
    Some((median(&rises), median(&spacing)))
}

/// riserRise: the rise from the tread on the step line below a riser's to the riser's own tread; None when either is missing.
fn riser_rise(treads: &[&Placed], steps: &[(P, P)], origin: P) -> Option<f64> {
    let mids: Vec<P> = steps.iter().map(|&(a, b)| mid(a, b)).collect();
    let mut k: isize = -1;
    let mut bd = f64::INFINITY;
    for (i, m) in mids.iter().enumerate() {
        let d = js::hypot2(m.x - origin.x, m.y - origin.y);
        if d < bd {
            bd = d;
            k = i as isize;
        }
    }
    if k < 1 || bd > EPS {
        return None;
    }
    let k = k as usize;
    let on_line = |p: P| treads.iter().find(|t| js::hypot2(t.pos.x - p.x, t.pos.y - p.y) < EPS).copied();
    let own = on_line(mids[k])?;
    let below = on_line(mids[k - 1])?;
    let rise = own.pos.z - below.pos.z;
    if rise > 0.01 {
        Some(rise)
    } else {
        None
    }
}

/// unusedStairSlot: a tread or riser Symb at the plan origin, on none of its stair's step lines.
pub fn unused_stair_slot(read: &Read, part: &Placed) -> bool {
    let Some((kind, guid)) = &part.owner else { return false };
    if kind != "stair part" || js::hypot2(part.pos.x, part.pos.y) > 1e-9 {
        return false;
    }
    let Some(si) = stair_of(read, guid) else { return false };
    let stair = &read.stairs[si];
    if stair.placement.is_none() || !(stair.treads.contains(guid.as_str()) || stair.risers.contains(guid.as_str())) {
        return false;
    }
    tread_frame(&steps_in_plan(stair), P { x: 0.0, y: 0.0 }, part.angle).is_none()
}

/// componentAngle: the plan angle of a stair part's frame (x along the step lines, y ahead); None for a part we don't place.
pub fn component_angle(read: &Read, part: &Placed) -> Option<f64> {
    let (kind, guid) = part.owner.as_ref()?;
    if kind != "stair part" {
        return None;
    }
    let si = stair_of(read, guid)?;
    let stair = &read.stairs[si];
    stair.placement.as_ref()?;
    let frame = tread_frame(&steps_in_plan(stair), P { x: part.pos.x, y: part.pos.y }, part.angle)?;
    Some(js::atan2(frame.ux.y, frame.ux.x))
}

/// componentGlobals: the globals of a stair part; None for a part that isn't of a stair we read.
pub fn component_globals(read: &Read, part: &Placed) -> Option<Out> {
    let (kind, guid) = part.owner.as_ref()?;
    if kind != "stair part" {
        return None;
    }
    let si = stair_of(read, guid)?;
    let stair = &read.stairs[si];
    stair.placement.as_ref()?;

    let steps = steps_in_plan(stair);
    let origin = P { x: part.pos.x, y: part.pos.y };
    let treads = tread_symbols(read, si, &steps);
    let risers: Vec<&Placed> = read.parts[si].risers.iter().map(|&i| &read.objects[i]).collect();
    let mut out = Out::default();

    out.set("STAIR_NR_OF_RISERS", Value::Num(stair.risers.len() as f64));
    // the treads' levels give the rise, else the risers' own (a winding stair's treads stand off its step lines' middles)
    let off_origin: Vec<&Placed> = risers.iter().copied().filter(|o| js::hypot2(o.pos.x, o.pos.y) > 1e-9).collect();
    let defaults = stair_defaults(&steps, &treads).or_else(|| stair_defaults(&steps, &off_origin));
    if let Some((rise, going)) = defaults {
        out.set("STAIR_DEFAULT_RISER_HEIGHT", Value::Num(rise));
        out.set("STAIR_DEFAULT_GOING_DEPTH", Value::Num(going));
    }
    // Segment flags, 1 = flight, 2 = landing: a stair with treads or risers on its step lines has them in flights.
    let on_line = |k: isize, list: &[&Placed]| -> bool {
        if k < 0 || k as usize >= steps.len() {
            return false;
        }
        let m = mid(steps[k as usize].0, steps[k as usize].1);
        list.iter().any(|o| js::hypot2(o.pos.x - m.x, o.pos.y - m.y) < EPS)
    };
    let tread_flag = if treads.is_empty() { 0.0 } else { 1.0 };
    let riser_flag = if risers.is_empty() { 0.0 } else { 1.0 };
    out.set("STAIR_TREAD_EXIST", table(2, 0, vec![tread_flag, 0.0]));
    out.set("STAIR_NOSING_EXIST", table(2, 0, vec![tread_flag, 0.0]));
    out.set("STAIR_RISER_EXIST", table(2, 0, vec![riser_flag, 0.0]));
    out.set("STAIR_START_WITH_RISER", Value::Num(if on_line(0, &risers) { 1.0 } else { 0.0 }));
    out.set("STAIR_END_WITH_RISER", Value::Num(if on_line(steps.len() as isize - 1, &risers) { 1.0 } else { 0.0 }));

    if stair.treads.contains(guid.as_str()) {
        tread_globals(stair, guid, &steps, origin, part.angle, &mut out);
    } else if stair.risers.contains(guid.as_str()) {
        riser_globals(stair, guid, &steps, origin, part.angle, &treads, defaults, &mut out);
    } else if stair.structures.contains(guid.as_str()) {
        stringer_globals(stair, &steps, part, &treads, &mut out);
    }
    Some(out)
}

fn placeholder_tread(out: &mut Out) {
    out.set("STAIR_TREAD_GEOMETRY", table(5, 3, vec![0.0; 15]));
    out.set("STAIR_TREAD_FLAGS", table(5, 1, vec![0.0; 5]));
}

fn tread_globals(stair: &Stair, guid: &str, steps: &[(P, P)], origin: P, angle: f64, out: &mut Out) {
    let Some(frame) = tread_frame(steps, origin, angle) else {
        return placeholder_tread(out);
    };
    if let Some(t) = stair.tread_thickness.get(guid) {
        out.set("TREAD_THICKNESS", Value::Num(t));
    }
    if scheme_tread(stair, steps, origin, frame, out) {
        return;
    }
    let lines = lines_from(steps, origin, frame);
    let Some(front) = front_from(&lines) else {
        if on_line_tread(steps, origin, frame, &lines, out) || winder_tread(steps, origin, frame, out) {
            return;
        }
        return placeholder_tread(out);
    };

    // The going is the distance to the next step line ahead; a top tread with none ahead takes the spacing behind it.
    let mut aheads: Vec<Line> = lines.iter().copied().filter(|l| l.ahead > EPS).collect();
    js::sort_by(&mut aheads, |p, q| p.ahead - q.ahead);
    let ahead = aheads.first().copied();
    let mut behinds: Vec<Line> = lines.iter().copied().filter(|l| l.ahead < -EPS).collect();
    js::sort_by(&mut behinds, |p, q| q.ahead - p.ahead);
    let behind = behinds.first().copied();
    // A winder, whose next line turns: the polygon between the two lines.
    if ahead.is_none() && winder_tread(steps, origin, frame, out) {
        return;
    }
    let going = match (ahead, behind) {
        (Some(a), _) => Some(a.ahead - front.ahead),
        (None, Some(b)) => Some(front.ahead - b.ahead),
        _ => None,
    };
    let Some(going) = going else {
        return placeholder_tread(out);
    };
    if going < EPS {
        return placeholder_tread(out);
    }

    let w = front.width / 2.0;
    let g = going;
    // Vertices (x, y, arc): right-back, left-back, left-front, right-front, closed.
    out.set("STAIR_TREAD_GEOMETRY", table(5, 3, vec![w, g, 0.0, -w, g, 0.0, -w, 0.0, 0.0, w, 0.0, 0.0, w, g, 0.0]));
    // Edge types: 1 trailing (back), 2 left (-x), 0 leading (front), 3 right (+x), and an unread fifth row.
    out.set("STAIR_TREAD_FLAGS", table(5, 1, vec![1.0, 2.0, 0.0, 3.0, 0.0]));
}

/// A tread on its step line but off the line's middle, with no outline in the scheme: the rectangle between the line's ends.
fn on_line_tread(steps: &[(P, P)], origin: P, frame: Frame, lines: &[Line], out: &mut Out) -> bool {
    let k = line_under(steps, origin);
    if k < 0 {
        return false;
    }
    let (a, b) = steps[k as usize];
    let mut ends = vec![dot(sub(a, origin), frame.ux), dot(sub(b, origin), frame.ux)];
    js::sort_by(&mut ends, |p, q| p - q);
    let (x0, x1) = (ends[0], ends[1]);
    let mut aheads: Vec<Line> = lines.iter().copied().filter(|l| l.ahead > EPS).collect();
    js::sort_by(&mut aheads, |p, q| p.ahead - q.ahead);
    let ahead = aheads.first().copied();
    let mut behinds: Vec<Line> = lines.iter().copied().filter(|l| l.ahead < -EPS).collect();
    js::sort_by(&mut behinds, |p, q| q.ahead - p.ahead);
    let behind = behinds.first().copied();
    let g = match (ahead, behind) {
        (Some(a), _) => a.ahead,
        (None, Some(b)) => -b.ahead,
        _ => 0.0,
    };
    if !(g > EPS) || !(x1 - x0 > EPS) {
        return false;
    }
    out.set("STAIR_TREAD_GEOMETRY", table(5, 3, vec![x1, g, 0.0, x0, g, 0.0, x0, 0.0, 0.0, x1, 0.0, 0.0, x1, g, 0.0]));
    out.set("STAIR_TREAD_FLAGS", table(5, 1, vec![1.0, 2.0, 0.0, 3.0, 0.0]));
    true
}

/// lineUnder: the step line a part stands on (its middle, or a point along it, at the origin); -1 for none.
fn line_under(steps: &[(P, P)], origin: P) -> isize {
    let mut k: isize = -1;
    let mut best = EPS;
    for (i, &(a, b)) in steps.iter().enumerate() {
        let d = to_segment(origin, a, b);
        if d < best {
            best = d;
            k = i as isize;
        }
    }
    k
}

/// schemeTread: the tread on a step line whose outline the scheme stores (Stair.treadOutlines), in the part's frame.
fn scheme_tread(stair: &Stair, steps: &[(P, P)], origin: P, frame: Frame, out: &mut Out) -> bool {
    let k = line_under(steps, origin);
    if k < 0 {
        return false;
    }
    let local = match stair.tread_outlines.as_ref().and_then(|o| o.get(k as usize)) {
        Some(Some(v)) => v,
        _ => return false,
    };
    if local.len() < 3 || k as usize + 1 >= steps.len() {
        return false;
    }
    let pl = stair.placement.as_ref().expect("the callers check the placement");
    let plan: Vec<P> = local
        .iter()
        .map(|p| P { x: pl.origin.x + pl.m(0) * p.x + pl.m(3) * p.y, y: pl.origin.y + pl.m(1) * p.x + pl.m(4) * p.y })
        .collect();
    polygon_tread(&plan, steps, k as usize, origin, frame, out)
}

/// winderTread: a winder's tread with no outline in the scheme, its ends joined along the stair's sides.
fn winder_tread(steps: &[(P, P)], origin: P, frame: Frame, out: &mut Out) -> bool {
    let k = line_under(steps, origin);
    if k < 0 || k as usize + 1 >= steps.len() {
        return false;
    }
    let k = k as usize;
    let corner = |end: usize| -> Vec<P> {
        let pick = |s: (P, P)| if end == 0 { s.0 } else { s.1 };
        let p = if k >= 1 { Some(pick(steps[k - 1])) } else { None };
        let q = pick(steps[k]);
        let r = pick(steps[k + 1]);
        let t = if k + 2 < steps.len() { Some(pick(steps[k + 2])) } else { None };
        let (Some(p), Some(t)) = (p, t) else { return Vec::new() };
        let d1 = P { x: q.x - p.x, y: q.y - p.y };
        let d2 = P { x: r.x - t.x, y: r.y - t.y };
        let den = d1.x * d2.y - d1.y * d2.x;
        if den.abs() < 1e-9 * js::hypot2(d1.x, d1.y) * js::hypot2(d2.x, d2.y) {
            return Vec::new();
        }
        let u = ((t.x - p.x) * d2.y - (t.y - p.y) * d2.x) / den;
        let v = ((t.x - p.x) * d1.y - (t.y - p.y) * d1.x) / den;
        let c = P { x: p.x + u * d1.x, y: p.y + u * d1.y };
        // beyond this line's end going on, and beyond the next line's end coming back, and near them
        if u > 1.0 + 1e-6 && v > 1.0 + 1e-6 && js::hypot2(c.x - q.x, c.y - q.y) < 2.0 * js::hypot2(r.x - q.x, r.y - q.y) + 0.5 {
            vec![c]
        } else {
            Vec::new()
        }
    };
    let (l, n) = (steps[k], steps[k + 1]);
    let mut plan = vec![l.0];
    plan.extend(corner(0));
    plan.push(n.0);
    plan.push(n.1);
    plan.extend(corner(1));
    plan.push(l.1);
    polygon_tread(&plan, steps, k, origin, frame, out)
}

/// A tread from line k to line k + 1 as a polygon in plan (see scheme_tread).
fn polygon_tread(plan: &[P], steps: &[(P, P)], k: usize, origin: P, frame: Frame, out: &mut Out) -> bool {
    let from_plan = |p: P| -> P {
        let d = P { x: p.x - origin.x, y: p.y - origin.y };
        P { x: dot(d, frame.ux), y: dot(d, frame.uy) }
    };
    let mapped: Vec<P> = plan.iter().map(|&p| from_plan(p)).collect();
    let n = mapped.len();
    // a point the next one (wrapping) repeats is dropped; the next is read from the mapped list, as the TypeScript's `all`
    let mut pts: Vec<P> = Vec::with_capacity(n);
    for i in 0..n {
        let next = mapped[(i + 1) % n];
        if js::hypot2(mapped[i].x - next.x, mapped[i].y - next.y) > 1e-6 {
            pts.push(mapped[i]);
        }
    }
    if pts.len() < 3 {
        return false;
    }
    let mut area = 0.0;
    let m = pts.len();
    for i in 0..m {
        area += pts[i].x * pts[(i + 1) % m].y - pts[(i + 1) % m].x * pts[i].y;
    }
    if area.abs() < 1e-9 {
        return false;
    }
    if area < 0.0 {
        pts.reverse();
    }
    let ends = |l: (P, P)| [from_plan(l.0), from_plan(l.1)];
    let front = ends(steps[k]);
    let back = ends(steps[k + 1]);
    let at = |p: P, line: &[P; 2]| line.iter().any(|e| js::hypot2(p.x - e.x, p.y - e.y) < 1e-3);
    let kind = |ps: &[P], i: usize| -> u8 {
        let p = ps[i];
        let q = ps[(i + 1) % ps.len()];
        if at(p, &front) && at(q, &front) {
            return 0;
        }
        if at(p, &back) && at(q, &back) {
            return 1;
        }
        if (p.x + q.x) / 2.0 < 0.0 {
            2
        } else {
            3
        }
    };
    let start = (0..m).find(|&i| kind(&pts, i) == 1).unwrap_or(0);
    pts.rotate_left(start);
    let mut flags: Vec<f64> = (0..m).map(|i| kind(&pts, i) as f64).collect();
    let mut geometry: Vec<f64> = Vec::with_capacity(3 * (m + 1));
    for p in pts.iter().chain(std::iter::once(&pts[0])) {
        geometry.extend_from_slice(&[p.x, p.y, 0.0]);
    }
    flags.push(0.0);
    out.set("STAIR_TREAD_GEOMETRY", table(m + 1, 3, geometry));
    out.set("STAIR_TREAD_FLAGS", table(m + 1, 1, flags));
    true
}

#[allow(clippy::too_many_arguments)]
fn riser_globals(stair: &Stair, guid: &str, steps: &[(P, P)], origin: P, angle: f64, treads: &[&Placed], defaults: Option<(f64, f64)>, out: &mut Out) {
    let frame = tread_frame(steps, origin, angle);
    let front = frame.and_then(|f| front_from(&lines_from(steps, origin, f)));
    // a riser on its line but off the line's middle runs between that line's own ends
    let on = if frame.is_some() && front.is_none() { line_under(steps, origin) } else { -1 };
    if let (Some(f), Some(_)) = (front, frame) {
        let w = f.width / 2.0;
        out.set("STAIR_RISER_GEOMETRY", table(2, 3, vec![-w, 0.0, 0.0, w, 0.0, 0.0]));
    } else if let (Some(fr), true) = (frame, on >= 0) {
        let (a, b) = steps[on as usize];
        let mut ends = vec![dot(sub(a, origin), fr.ux), dot(sub(b, origin), fr.ux)];
        js::sort_by(&mut ends, |p, q| p - q);
        out.set("STAIR_RISER_GEOMETRY", table(2, 3, vec![ends[0], 0.0, 0.0, ends[1], 0.0, 0.0]));
    } else {
        // A riser Archicad doesn't draw: one point repeated, which the Riser script takes as no riser.
        out.set("STAIR_RISER_GEOMETRY", table(2, 3, vec![0.0; 6]));
    }
    let rise = riser_rise(treads, steps, origin);
    let height = rise.or(defaults.map(|d| d.0));
    if let Some(h) = height {
        out.set("RISER_HEIGHT", Value::Num(h));
    }
    if let Some(t) = stair.riser_thickness.get(guid) {
        out.set("RISER_THICKNESS", Value::Num(t));
    }
    if let Some(s) = stair.riser_slant.get(guid) {
        out.set("RISER_SLANT_ANGLE", Value::Num(s));
    }
}

/// stringerGlobals: a stringer's path, one vertex per step line, in the stringer Symb's own frame.
fn stringer_globals(stair: &Stair, steps: &[(P, P)], part: &Placed, treads: &[&Placed], out: &mut Out) {
    if steps.len() < 2 {
        return;
    }
    let origin = P { x: part.pos.x, y: part.pos.y };
    let dist = |ps: &[P]| -> f64 { ps.iter().fold(0.0, |t, p| t + js::hypot2(p.x - origin.x, p.y - origin.y)) / ps.len() as f64 };
    let a_ends: Vec<P> = steps.iter().map(|s| s.0).collect();
    let b_ends: Vec<P> = steps.iter().map(|s| s.1).collect();
    let ends = if dist(&a_ends) <= dist(&b_ends) { a_ends } else { b_ends };

    // The level at each step line: the tread on it, else the nearest line that has one.
    let tread_at: Vec<Option<&Placed>> = steps
        .iter()
        .map(|&(a, b)| {
            let m = mid(a, b);
            treads.iter().find(|tt| js::hypot2(tt.pos.x - m.x, tt.pos.y - m.y) < EPS).copied()
        })
        .collect();
    let levels: Vec<Option<f64>> = tread_at.iter().map(|t| t.map(|t| t.pos.z)).collect();
    let known: Vec<usize> = (0..levels.len()).filter(|&i| levels[i].is_some()).collect();
    // A stair with no tread on any line gets a flat path at the stringer's own level.
    let filled: Vec<f64> = if known.is_empty() {
        levels.iter().map(|_| part.pos.z).collect()
    } else {
        (0..levels.len())
            .map(|i| match levels[i] {
                Some(z) => z,
                None => {
                    let near = known.iter().fold(known[0], |best, &k| {
                        if (k as f64 - i as f64).abs() < (best as f64 - i as f64).abs() {
                            k
                        } else {
                            best
                        }
                    });
                    levels[near].unwrap_or(f64::NAN)
                }
            })
            .collect()
    };

    // Into the stringer's frame: x and y along and across its Symb, z above it.
    let c = js::cos(part.angle);
    let sn = js::sin(part.angle);
    let local: Vec<Pos3> = ends
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let dx = p.x - origin.x;
            let dy = p.y - origin.y;
            Pos3 { x: c * dx + sn * dy, y: (-sn) * dx + c * dy, z: filled[i] - part.pos.z }
        })
        .collect();
    let riser_slant = stair.riser_slant.order.first().copied().unwrap_or(std::f64::consts::PI / 2.0);
    let mut geometry: Vec<f64> = Vec::with_capacity(9 * local.len());
    for (i, p) in local.iter().enumerate() {
        let rise = if i + 1 < local.len() {
            local[i + 1].z - p.z
        } else if i > 0 {
            p.z - local[i - 1].z
        } else {
            0.0
        };
        // stair.treadThickness[tread.owner.guid] ?? 0, for a tread with an owner
        let thick = match tread_at[i].and_then(|t| t.owner.as_ref()) {
            Some((_, g)) => stair.tread_thickness.get(g).unwrap_or(0.0),
            None => 0.0,
        };
        geometry.extend_from_slice(&[p.x, p.y, p.z, 0.0, riser_slant, 0.0, js::max(0.0, rise), thick, 0.0]);
    }
    let n = local.len();
    let mut flags: Vec<f64> = Vec::with_capacity(3 * n);
    for i in 0..n {
        flags.extend_from_slice(&[0.0, 0.0, if i == n - 1 { 1.0 } else { 0.0 }]);
    }
    out.set("STAIR_STRUCTURE_GEOMETRY", table(n, 9, geometry));
    out.set("STAIR_STRUCTURE_FLAGS", table(n, 3, flags));
    out.set("STAIR_STRUCTURE_CONN_FLAGS", table(2, 3, vec![0.0; 6]));
    out.set("STAIR_STRUCTURE_CONN_OFFSETS", table(2, 6, vec![0.0; 12]));
    out.set("STAIR_STRINGER_PATH_OFFSET", Value::Num(0.0));
}

/// The pairs of an Out, as the probe returns a Map: [key, value] in the Map's order.
pub fn out_value(out: &Out) -> Value {
    Value::Arr(out.0.iter().map(|(k, v)| Value::Arr(vec![Value::Str(k.to_string()), v.clone()])).collect())
}

fn num_of(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// A position as the probe sends it: [x, y, z] (a number list; an entry past its end is NaN, as JavaScript reads it).
pub fn pos_of(v: &Value) -> Pos3 {
    let n = v.nums().unwrap_or_default();
    let at = |i: usize| n.get(i).copied().unwrap_or(f64::NAN);
    Pos3 { x: at(0), y: at(1), z: at(2) }
}

/// Plan points as the probe sends them: x, y pairs in one number list.
fn points_of(v: &Value) -> Vec<P> {
    let n = v.nums().unwrap_or_default();
    n.chunks(2).map(|c| P { x: c[0], y: c.get(1).copied().unwrap_or(f64::NAN) }).collect()
}

/// A list of numbers the probe sends as one number list (or an empty array).
fn numbers_ok(v: &Value) -> bool {
    matches!(v, Value::Nums(_) | Value::F64s(_)) || matches!(v, Value::Arr(a) if a.is_empty())
}

fn strings_of(v: &Value) -> HashSet<String> {
    v.as_arr().unwrap_or(&[]).iter().filter_map(|s| s.as_str().map(|s| s.to_string())).collect()
}

/// A record of numbers by GUID, from an object's keys in their order.
fn rec_of(v: &Value) -> Rec {
    let mut rec = Rec::default();
    if let Value::Obj(kv) = v {
        for (k, val) in kv {
            let n = num_of(val);
            rec.order.push(n);
            rec.map.entry(k.as_str().to_string()).or_insert(n);
        }
    }
    rec
}

/// A placed part as the probe sends it: {owner: [kind, guid] or null, pos: [x, y, z], angle, and for the stair
/// parts' bodies lib: {fileName, subtype} or null, params: [[name, number or null], ...]}.
pub fn placed_of_value(v: &Value) -> Placed {
    placed_of_value_with(v, &mut ParamNames::default())
}

/// placed_of_value, sharing the parameter names with the list being made (names).
fn placed_of_value_with(v: &Value, names: &mut ParamNames) -> Placed {
    let owner = match v.get("owner") {
        Value::Arr(o) => Some((o[0].as_str().unwrap_or("").to_string(), o[1].as_str().unwrap_or("").to_string())),
        _ => None,
    };
    let (lib_file, lib_subtype) = match v.get("lib") {
        Value::Obj(_) => (v.get("lib").get("fileName").as_str().map(|s| s.to_string()), v.get("lib").get("subtype").as_str().map(|s| crate::jsx::upper_str(&s))),
        _ => (None, None),
    };
    let params = v
        .get("params")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .enumerate()
        .map(|(i, p)| (names.name_at(i, p.at(0).as_str().unwrap_or("")), p.at(1).as_f64().filter(|x| x.is_finite())))
        .collect();
    Placed { owner, pos: pos_of(v.get("pos")), angle: num_of(v.get("angle")), lib_file, lib_subtype, params }
}

/// placed_of_value(object_pick(o)) read straight from a placed element (the same Placed, with no picked tree built): the owner's
/// kind and GUID (text, "" when not text), the library part's file and upper-case subtype, the position and angle as numbers
/// (NaN when not), and the parameters' names with each value as its number when it is finite.
pub fn placed_of_part(o: &Value, table: &PartTable) -> Placed {
    let owner_v = o.get("owner");
    let owner = if crate::structure_stairs::truthy(owner_v) {
        Some((owner_v.get("kind").as_str().unwrap_or("").to_string(), owner_v.get("guid").as_str().unwrap_or("").to_string()))
    } else {
        None
    };
    let lib = table.lib_part(o);
    let (lib_file, lib_subtype) = if crate::structure_stairs::truthy(lib) {
        (lib.get("fileName").as_str().map(|s| s.to_string()), lib.get("subtype").as_str().map(|s| crate::jsx::upper_str(&s)))
    } else {
        (None, None)
    };
    let pos = o.get("position");
    let params = match table.param_list(o) {
        Some(list) => (0..list.len()).map(|i| (Rc::from(list.name(i)), list.num(i).filter(|x| x.is_finite()))).collect(),
        None => table
            .params(o)
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|p| (Rc::from(p.get("name").as_str().unwrap_or("")), match p.get("value") {
                Value::Num(x) if x.is_finite() => Some(*x),
                _ => None,
            }))
            .collect(),
    };
    Placed {
        owner,
        pos: Pos3 { x: pos.get("x").as_f64().unwrap_or(f64::NAN), y: pos.get("y").as_f64().unwrap_or(f64::NAN), z: pos.get("z").as_f64().unwrap_or(f64::NAN) },
        angle: num_of(o.get("angle")),
        lib_file,
        lib_subtype,
        params,
    }
}

/// The read the probe sends: {stairs, objects, materials: [[index, surface or null], ...]} (materials optional).
pub fn read_of(read_v: &Value) -> Read {
    read_with_objects(read_v, placed_list_of(read_v))
}

/// The read's placed objects, converted once: a stage that reads the stair and the railing reads hands the same list to both
/// (read_with_objects) rather than converting the objects twice.
pub fn placed_list_of(read_v: &Value) -> Rc<[Placed]> {
    let mut names = ParamNames::default();
    read_v.get("objects").as_arr().unwrap_or(&[]).iter().map(|v| placed_of_value_with(v, &mut names)).collect()
}

/// placed_list_of for a read the caller gives up: the read's "objects" are taken out of it (left undefined) and each object is
/// made into its Placed as it is taken, so its Value is freed then rather than after the whole list is made.
pub fn placed_list_take(read_v: &mut Value) -> Rc<[Placed]> {
    let objects = match read_v {
        Value::Obj(kv) => kv.iter_mut().find(|(k, _)| k.as_str() == "objects").map(|(_, v)| v.take()),
        _ => None,
    };
    let mut names = ParamNames::default();
    match objects {
        Some(Value::Arr(list)) => list.into_iter().map(|v| placed_of_value_with(&v, &mut names)).collect(),
        _ => Rc::from(Vec::new()),
    }
}

/// placed_list_take for the objects the doors-stage read leaves out (host_read_without_objects): the file's library-part objects
/// are picked one at a time and made into their Placed as they are picked (object_pick, then placed_of_value_with, in order),
/// so no list of picked Values is held. The same Placed list as placed_list_take gives from the picked objects.
pub fn placed_list_picked(objects: &[Value], table: &PartTable) -> Rc<[Placed]> {
    let mut names = ParamNames::default();
    objects.iter().map(|o| placed_of_value_with(&crate::host_read::object_pick(o, table), &mut names)).collect()
}

/// read_of with the objects given (placed_list_of(read_v)).
pub fn read_with_objects(read_v: &Value, objects: Rc<[Placed]>) -> Read {
    let stairs: Vec<Stair> = read_v.get("stairs").as_arr().unwrap_or(&[]).iter().map(stair_of_value).collect();
    let mut read = Read::new(stairs, objects);
    read.materials = read_v.get("materials").as_arr().unwrap_or(&[]).iter().map(material_of).collect();
    read
}

/// A material pair [index, surface]: a pair of numbers crosses packed (a number list), a pair with an undefined surface
/// as an array; either way the surface is None when it is not a number.
pub fn material_of(m: &Value) -> (f64, Option<f64>) {
    match m {
        Value::Nums(n) => (n.first().copied().unwrap_or(f64::NAN), n.get(1).copied()),
        _ => (m.at(0).as_f64().unwrap_or(f64::NAN), m.at(1).as_f64()),
    }
}

fn stringer_of_value(v: &Value) -> Stringer {
    let num = |k: &str| v.get(k).as_f64().unwrap_or(f64::NAN);
    let point = |k: &str| P { x: v.get(k).get("x").as_f64().unwrap_or(f64::NAN), y: v.get(k).get("y").as_f64().unwrap_or(f64::NAN) };
    let text = |k: &str| v.get(k).as_str().unwrap_or("").to_string();
    Stringer {
        side: num("side"),
        from: point("from"),
        to: point("to"),
        first: text("first"),
        last: text("last"),
        thickness: num("thickness"),
        width: num("width"),
        offset: num("offset"),
        start: num("start"),
        end: num("end"),
        drop: num("drop"),
    }
}

fn stair_of_value(v: &Value) -> Stair {
    let placement = match v.get("placement") {
        Value::Obj(_) => {
            let pl = v.get("placement");
            Some(Placement { origin: pos_of(pl.get("origin")), m: pl.get("matrix").nums().unwrap_or_default() })
        }
        _ => None,
    };
    // stepLines: each line's a and b ends as four numbers (ax, ay, bx, by)
    let step_lines = v
        .get("stepLines")
        .nums()
        .unwrap_or_default()
        .chunks(4)
        .map(|c| (P { x: c[0], y: c[1] }, P { x: c[2], y: c[3] }))
        .collect();
    // treadOutlines: each tread's polygon as x, y pairs, or null
    let tread_outlines = match v.get("treadOutlines") {
        Value::Arr(list) => Some(list.iter().map(|o| if matches!(o, Value::Null | Value::Undefined) { None } else { Some(points_of(o)) }).collect()),
        _ => None,
    };
    Stair {
        placement,
        step_lines,
        treads: strings_of(v.get("treads")),
        risers: strings_of(v.get("risers")),
        structures: strings_of(v.get("structures")),
        stringers: match v.get("stringers") {
            Value::Obj(kv) => kv.iter().map(|(k, s)| (k.as_str().to_string(), stringer_of_value(s))).collect(),
            _ => HashMap::new(),
        },
        tread_outlines,
        tread_thickness: rec_of(v.get("treadThickness")),
        riser_thickness: rec_of(v.get("riserThickness")),
        riser_slant: rec_of(v.get("riserSlant")),
    }
}

fn is_obj(v: &Value) -> bool {
    matches!(v, Value::Obj(_))
}

/// The read's stairs and placed objects, all of them readable as above.
fn well_formed(read: &Value) -> bool {
    let stairs_ok = match read.get("stairs") {
        Value::Arr(list) => list.iter().all(stair_ok),
        _ => false,
    };
    let objects_ok = match read.get("objects") {
        Value::Arr(list) => list.iter().all(placed_ok),
        _ => false,
    };
    stairs_ok && objects_ok
}

/// A placed part the TypeScript can read: a position object, and an owner (when there is one) with a kind and a guid.
fn placed_ok(v: &Value) -> bool {
    numbers_ok(v.get("pos"))
        && match v.get("owner") {
            Value::Undefined | Value::Null => true,
            Value::Arr(o) => o.len() == 2 && o[0].as_str().is_some() && o[1].as_str().is_some(),
            _ => false,
        }
}

/// A stair the TypeScript reads without throwing: step line ends, a placement's origin and matrix, outline points,
/// the GUID lists and the records. A missing one is a TypeError there, which the TypeScript gives, not this crate.
fn stair_ok(v: &Value) -> bool {
    let lines_ok = numbers_ok(v.get("stepLines")) && v.get("stepLines").nums().is_some_and(|n| n.len() % 4 == 0);
    let placement_ok = match v.get("placement") {
        Value::Undefined | Value::Null => true,
        p @ Value::Obj(_) => numbers_ok(p.get("origin")) && matches!(p.get("matrix"), Value::Arr(_) | Value::Nums(_) | Value::F64s(_)),
        _ => false,
    };
    let outlines_ok = match v.get("treadOutlines") {
        Value::Undefined | Value::Null => true,
        Value::Arr(list) => list.iter().all(|o| match o {
            Value::Undefined | Value::Null => true,
            _ => numbers_ok(o) && o.nums().is_some_and(|n| n.len() % 2 == 0),
        }),
        _ => false,
    };
    let lists_ok = ["treads", "risers", "structures"].iter().all(|k| matches!(v.get(k), Value::Arr(_)));
    let records_ok = ["treadThickness", "riserThickness", "riserSlant"].iter().all(|k| is_obj(v.get(k)));
    let stringers_ok = match v.get("stringers") {
        Value::Undefined => true,
        Value::Obj(kv) => kv.iter().all(|(_, s)| is_obj(s.get("from")) && is_obj(s.get("to"))),
        _ => false,
    };
    lines_ok && placement_ok && outlines_ok && lists_ok && records_ok && stringers_ok
}

/// The probe operations (420 to 422, routed by host_inputs.rs). Each input is {read: {stairs, objects}, parts}, and
/// each gives one result per part: 420 componentGlobals (pairs, or null), 421 componentAngle (a number or null),
/// 422 unusedStairSlot (a boolean).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let read_v = input.get("read");
    // a field the TypeScript reads as an object is missing (or a shape this crate does not read): the TypeScript
    // gives the answer, its own TypeError included
    let indices = input.get("parts").nums().unwrap_or_default();
    let objects_len = read_v.get("objects").as_arr().map_or(0, |o| o.len());
    if !well_formed(read_v) || !numbers_ok(input.get("parts")) || indices.iter().any(|&i| !(i >= 0.0 && (i as usize) < objects_len && i.fract() == 0.0)) {
        return Err(rodeo_format::wasm::to_typescript("a stair or placed part's field is missing or not a list of numbers"));
    }
    let read = read_of(read_v);
    // the parts are the read's own objects, by index (the editor's parts are in its library parts)
    let parts: Vec<&Placed> = indices.iter().map(|&i| &read.objects[i as usize]).collect();
    Ok(match op {
        420 => Value::Arr(parts.iter().map(|p| component_globals(&read, p).map(|o| out_value(&o)).unwrap_or(Value::Null)).collect()),
        421 => Value::Arr(parts.iter().map(|p| component_angle(&read, p).map(Value::Num).unwrap_or(Value::Null)).collect()),
        422 => Value::Arr(parts.iter().map(|p| Value::Bool(unused_stair_slot(&read, p))).collect()),
        _ => return Err(format!("no operation {op}")),
    })
}
