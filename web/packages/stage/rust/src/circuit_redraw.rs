//! ConnectCAD's circuit redraw (circuitRedraw in ../../src/circuitRedraw.ts), step for step: module 15, op 8 (dispatched from
//! ccad_shapes.rs). It takes a circuit's ends, corners, nodes, last run, hops and frame as plain numbers, and answers its
//! run, dots, number and cable places, warnings and arrow stubs, the same float operations in the same order as the
//! TypeScript body (circuitRedrawTs). It uses ccad_shapes.rs's simplify, along, path length, crossings and hopped; the
//! numbers and hop refusals of hop_over.rs; route and its manhattan, numberPlaces, arrowEnd and warningTriangle are here.
//! A non-finite number, a count that runs past the numbers given, or a route the TypeScript would recurse on forever is
//! handed to the TypeScript (it throws there, as it does now).
//!
//! Input (numbers): arrow (1/0), pitch, origin x, y, frame x, y, angle, display index (Auto 0, Source 1, Destination 2,
//! Both 3, Mid 4, None 5), number (1/0), cable (1/0); then the source and the destination, each a flag then tip x, y and
//! out x, y (zeros when absent); then the box count (0 or 2) and two boxes of lo x, y, hi x, y; then the corners, the nodes
//! and the last run, each a count then x, y pairs (world); then the hop count and each hop: radius, down (1/0), its run's
//! count and x, y pairs (world).
//! Output (numbers): the world points, the frame's path, corners and nodes (each a count then x, y pairs); a run flag, and
//! when set the run's count, its x, y pairs and one kind code each (0 corner, 3 through); the dots' count, then 12 x, y pairs
//! each; the numbers' count, then x, y, hAlign, vAlign each; a cable flag, and when set its x, y; the warnings' count, then
//! side (0 source, 1 destination), three triangle points and the mark, each as x, y pairs; the arrows' count, then side,
//! two line points, three head points and the note's x, y, hAlign, vAlign.

use crate::ccad_shapes::{along_at, crossings_pts, hopped_pts, path_length_of, simplify_pts, Hop};
use crate::hop_over::P;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};

/// ccadShapes.ts's EPS
const EPS: f64 = 1e-6;
const NUMBER_DISPLAY_NONE: u8 = 5;

#[derive(Clone, Copy)]
struct End {
    tip: P,
    out: P,
}

#[derive(Clone, Copy)]
struct Bounds {
    lo: P,
    hi: P,
}

#[derive(Clone, Copy)]
struct Writing {
    at: P,
    h: f64,
    v: f64,
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// ccadShapes.ts's horizontal: |x| > |y|.
fn horizontal(d: P) -> bool {
    d.0.abs() > d.1.abs()
}

/// ccadShapes.ts's add(a, b, k): a plus b scaled by k.
fn add(a: P, b: P, k: f64) -> P {
    (a.0 + b.0 * k, a.1 + b.1 * k)
}

fn perp(d: P) -> P {
    (-d.1, d.0)
}

fn swap(v: P) -> P {
    (v.1, v.0)
}

/// Math.sign: 1, -1, or 0 for zero (and -0), which compare equal as Math.sign's do.
fn sgn(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        0.0
    }
}

/// circuitRedrawTs's turn: a point turned by deg degrees about the origin.
fn turn(p: P, deg: f64) -> P {
    let t = (deg * std::f64::consts::PI) / 180.0;
    (p.0 * js::cos(t) - p.1 * js::sin(t), p.0 * js::sin(t) + p.1 * js::cos(t))
}

/// ccadShapes.ts's manhattan. None where the TypeScript would recurse without end (both ways flat on a diagonal).
fn manhattan(p: P, dp: P, q: P, dq: P, stub: f64, boxes: &[Bounds]) -> Option<Vec<P>> {
    if !horizontal(dp) && !horizontal(dq) {
        let (sdp, sdq) = (swap(dp), swap(dq));
        if !horizontal(sdp) && !horizontal(sdq) {
            return None;
        }
        let sboxes: Vec<Bounds> = boxes.iter().map(|b| Bounds { lo: swap(b.lo), hi: swap(b.hi) }).collect();
        return manhattan(swap(p), sdp, swap(q), sdq, stub, &sboxes).map(|v| v.into_iter().map(swap).collect());
    }
    if horizontal(dp) && !horizontal(dq) {
        return Some(vec![p, (q.0, p.1), q]);
    }
    if !horizontal(dp) && horizontal(dq) {
        return Some(vec![p, (p.0, q.1), q]);
    }
    if sgn(dp.0) == sgn(dq.0) {
        let x = if dp.0 > 0.0 { js::max(p.0, q.0) } else { js::min(p.0, q.0) };
        let in_way: Vec<&Bounds> = boxes
            .iter()
            .filter(|b| q.1 > b.lo.1 && q.1 < b.hi.1 && js::min(x, q.0) < b.hi.0 && js::max(x, q.0) > b.lo.0)
            .collect();
        if in_way.is_empty() {
            return Some(vec![p, (x, p.1), (x, q.1), q]);
        }
        let above = in_way.iter().fold(f64::NEG_INFINITY, |m, b| js::max(m, b.hi.1)) + stub;
        let below = in_way.iter().fold(f64::INFINITY, |m, b| js::min(m, b.lo.1)) - stub;
        let y = if (above - p.1).abs() < (below - p.1).abs() { above } else { below };
        return Some(vec![p, (x, p.1), (x, y), (q.0, y), q]);
    }
    if (q.0 - p.0) * dp.0 >= 0.0 {
        let x = (p.0 + q.0) / 2.0;
        return Some(vec![p, (x, p.1), (x, q.1), q]);
    }
    let y = if (p.1 - q.1).abs() < EPS { p.1 - 2.0 * stub } else { (p.1 + q.1) / 2.0 };
    Some(vec![p, (p.0, y), (q.0, y), q])
}

/// ccadShapes.ts's route: a stub out of each end, then corners (or the manhattan way), simplified.
fn route(a: End, b: End, corners: &[P], stub: f64, boxes: &[Bounds]) -> Option<Vec<P>> {
    let s1 = add(a.tip, a.out, stub);
    let d1 = add(b.tip, b.out, stub);
    let middle = if !corners.is_empty() {
        let mut m = vec![s1];
        m.extend_from_slice(corners);
        m.push(d1);
        m
    } else {
        manhattan(s1, a.out, d1, b.out, stub, boxes)?
    };
    let mut all = vec![a.tip];
    all.extend(middle);
    all.push(b.tip);
    Some(simplify_pts(&all))
}

/// ccadShapes.ts's beside: the writing at distance d along a path, over a level run or to the side of an upright one.
fn beside(points: &[P], d: f64, gap: f64, centred: bool) -> Writing {
    let (at, dir) = along_at(points, d);
    if horizontal(dir) {
        let h = if centred { 2.0 } else if dir.0 > 0.0 { 1.0 } else { 3.0 };
        Writing { at: (at.0, at.1 + gap), h, v: 5.0 }
    } else {
        let v = if centred { 3.0 } else if dir.1 > 0.0 { 5.0 } else { 1.0 };
        Writing { at: (at.0 + gap, at.1), h: 1.0, v }
    }
}

/// ccadShapes.ts's numberPlaces: where a circuit writes its number, by its display index.
fn number_places(points: &[P], display: u8, pitch: f64) -> Vec<Writing> {
    let length = path_length_of(points);
    if display == NUMBER_DISPLAY_NONE || length < EPS {
        return Vec::new();
    }
    let gap = 0.15 * pitch;
    let near = js::min(0.35 * pitch, length / 4.0);
    let source = || beside(points, near, gap, false);
    let destination = || {
        let back: Vec<P> = points.iter().rev().copied().collect();
        beside(&back, near, gap, false)
    };
    let mid = || beside(points, length / 2.0, gap, true);
    match display {
        1 => vec![source()],
        2 => vec![destination()],
        4 => vec![mid()],
        3 => vec![source(), destination()],
        _ if length >= 8.0 * pitch => vec![source(), destination()],
        _ => vec![mid()],
    }
}

/// ccadShapes.ts's arrowEnd: the stub (line), its head and the note's place.
fn arrow_end(e: End, pitch: f64, source: bool) -> ([P; 2], [P; 3], Writing) {
    let length = 3.0 * pitch;
    let far = add(e.tip, e.out, length);
    let h = 0.35 * pitch;
    let side = perp(e.out);
    let apex = if source { far } else { add(e.tip, e.out, 0.15 * pitch) };
    let back = if source { -1.0 } else { 1.0 };
    let base = add(apex, e.out, back * h * 1.6);
    let head = [apex, add(base, side, h / 2.0), add(base, side, -h / 2.0)];
    let at = add(far, e.out, 0.2 * pitch);
    let note = if horizontal(e.out) {
        Writing { at, h: if e.out.0 > 0.0 { 1.0 } else { 3.0 }, v: 3.0 }
    } else {
        Writing { at, h: 2.0, v: if e.out.1 > 0.0 { 5.0 } else { 1.0 } }
    };
    ([e.tip, far], head, note)
}

/// ccadShapes.ts's warningTriangle.
fn warning_triangle(at: P, pitch: f64) -> [P; 3] {
    let r = 0.6 * pitch;
    [(at.0, at.1 + r), (at.0 - r * 0.9, at.1 - r * 0.55), (at.0 + r * 0.9, at.1 - r * 0.55)]
}

/// The input read in order; None when a count runs past the numbers or a flag is not 0 or 1.
struct Reader<'a> {
    v: &'a [f64],
    k: usize,
}

impl Reader<'_> {
    fn num(&mut self) -> Option<f64> {
        let x = *self.v.get(self.k)?;
        self.k += 1;
        Some(x)
    }
    fn flag(&mut self) -> Option<bool> {
        match self.num()? {
            x if x == 0.0 => Some(false),
            x if x == 1.0 => Some(true),
            _ => None,
        }
    }
    fn pt(&mut self) -> Option<P> {
        Some((self.num()?, self.num()?))
    }
    fn count(&mut self) -> Option<usize> {
        let x = self.num()?;
        if x < 0.0 || x.fract() != 0.0 || x > (self.v.len() / 2) as f64 {
            return None;
        }
        Some(x as usize)
    }
    fn points(&mut self) -> Option<Vec<P>> {
        let n = self.count()?;
        (0..n).map(|_| self.pt()).collect()
    }
}

/// Every answer: the points as x, y pairs in the order the layout gives.
struct Out(Vec<f64>);

impl Out {
    fn push_pts(&mut self, pts: &[P]) {
        self.0.push(pts.len() as f64);
        for p in pts {
            self.0.extend([p.0, p.1]);
        }
    }
    fn push_pt(&mut self, p: P) {
        self.0.extend([p.0, p.1]);
    }
}

/// circuitRedrawTs, step for step (the same order of float operations).
fn redraw(v: &[f64]) -> Option<Vec<f64>> {
    let mut r = Reader { v, k: 0 };
    let arrow = r.flag()?;
    let pitch = r.num()?;
    let origin = r.pt()?;
    let frame_at = r.pt()?;
    let frame_angle = r.num()?;
    let display = r.num()?;
    if display.fract() != 0.0 || !(0.0..=5.0).contains(&display) {
        return None;
    }
    let display = display as u8;
    let number = r.flag()?;
    let cable = r.flag()?;
    let mut ends: [Option<End>; 2] = [None, None];
    for e in ends.iter_mut() {
        if r.flag()? {
            *e = Some(End { tip: r.pt()?, out: r.pt()? });
        } else {
            r.pt()?;
            r.pt()?;
        }
    }
    let box_count = r.num()?;
    if box_count != 0.0 && box_count != 2.0 {
        return None;
    }
    let mut boxes: Vec<Bounds> = Vec::new();
    for i in 0..2 {
        let lo = r.pt()?;
        let hi = r.pt()?;
        if (i as f64) < box_count {
            boxes.push(Bounds { lo, hi });
        }
    }
    let corners = r.points()?;
    let nodes = r.points()?;
    let last = r.points()?;
    let hop_count = r.count()?;
    let mut hops: Vec<(f64, bool, Vec<P>)> = Vec::with_capacity(hop_count);
    for _ in 0..hop_count {
        let radius = r.num()?;
        let down = r.flag()?;
        hops.push((radius, down, r.points()?));
    }
    if r.k != v.len() {
        return None;
    }
    let local = |q: P| turn((q.0 - frame_at.0, q.1 - frame_at.1), -frame_angle);
    let (source, destination) = (ends[0], ends[1]);

    let points: Vec<P> = match (source, destination) {
        (Some(s), Some(d)) => {
            if arrow {
                vec![s.tip, d.tip]
            } else {
                route(s, d, &corners, pitch, &boxes)?
            }
        }
        _ => {
            let mut p: Vec<P> = if last.len() >= 2 { last.clone() } else { vec![origin, origin] };
            if let Some(s) = source {
                p[0] = s.tip;
            }
            if let Some(d) = destination {
                let n = p.len();
                p[n - 1] = d.tip;
            }
            p
        }
    };
    let path: Vec<P> = points.iter().map(|&p| local(p)).collect();
    let corners_l: Vec<P> = corners.iter().map(|&p| local(p)).collect();
    let nodes_l: Vec<P> = nodes.iter().map(|&p| local(p)).collect();

    let mut out = Out(Vec::new());
    out.push_pts(&points);
    out.push_pts(&path);
    out.push_pts(&corners_l);
    out.push_pts(&nodes_l);

    let mut run: Option<(Vec<P>, Vec<f64>)> = None;
    let mut dots: Vec<[P; 12]> = Vec::new();
    let mut numbers: Vec<Writing> = Vec::new();
    let mut cable_at: Option<P> = None;
    let mut arrows: Vec<(f64, [P; 2], [P; 3], Writing)> = Vec::new();
    if arrow {
        for (side, end, is_source) in [(0.0, source, true), (1.0, destination, false)] {
            let Some(j) = end else { continue };
            let e = End { tip: local(j.tip), out: turn(j.out, -frame_angle) };
            let (line, head, note) = arrow_end(e, pitch, is_source);
            arrows.push((side, line, head, note));
        }
    } else if path.len() >= 2 {
        let mut crossed: Vec<Hop> = Vec::new();
        for (radius, down, run_pts) in &hops {
            let found = crossings_pts(&points, run_pts);
            for c in found.chunks_exact(3) {
                crossed.push(Hop { piece: c[0], at: (c[1], c[2]), radius: *radius, down: *down });
            }
        }
        let (run_pts, kinds) = hopped_pts(&points, &crossed).ok()?;
        run = Some((run_pts.iter().map(|&p| local(p)).collect(), kinds));
        for n in &nodes_l {
            let mut ring = [(0.0, 0.0); 12];
            for (i, slot) in ring.iter_mut().enumerate() {
                let t = (i as f64 * std::f64::consts::PI) / 6.0;
                *slot = (n.0 + 0.15 * pitch * js::cos(t), n.1 + 0.15 * pitch * js::sin(t));
            }
            dots.push(ring);
        }
        if number {
            numbers = number_places(&path, display, pitch);
        }
        if cable {
            let (at, _) = along_at(&path, path_length_of(&path) / 2.0);
            cable_at = Some(at);
        }
    }

    // the run and its dots, numbers and cable (in that order), then the warnings and the arrows
    match &run {
        Some((pts, kinds)) => {
            out.0.push(1.0);
            out.push_pts(pts);
            out.0.extend(kinds.iter().copied());
        }
        None => out.0.push(0.0),
    }
    out.0.push(dots.len() as f64);
    for ring in &dots {
        for p in ring {
            out.push_pt(*p);
        }
    }
    out.0.push(numbers.len() as f64);
    for w in &numbers {
        out.push_pt(w.at);
        out.0.extend([w.h, w.v]);
    }
    match cable_at {
        Some(at) => {
            out.0.push(1.0);
            out.push_pt(at);
        }
        None => out.0.push(0.0),
    }

    let mut warnings: Vec<(f64, [P; 3], P)> = Vec::new();
    for (side, end, at) in [(0.0, source, path.first().copied()), (1.0, destination, path.last().copied())] {
        if end.is_some() {
            continue;
        }
        let Some(at) = at else { continue };
        warnings.push((side, warning_triangle(at, pitch), (at.0, at.1 - 0.05 * pitch)));
    }
    out.0.push(warnings.len() as f64);
    for (side, tri, mark) in &warnings {
        out.0.push(*side);
        for p in tri {
            out.push_pt(*p);
        }
        out.push_pt(*mark);
    }
    out.0.push(arrows.len() as f64);
    for (side, line, head, note) in &arrows {
        out.0.push(*side);
        for p in line {
            out.push_pt(*p);
        }
        for p in head {
            out.push_pt(*p);
        }
        out.push_pt(note.at);
        out.0.extend([note.h, note.v]);
    }
    Some(out.0)
}

/// circuitRedraw's operation (module 15, op 8).
pub fn redraw_op(input: &Value) -> Result<Value, String> {
    let v = input.nums().ok_or_else(|| hand("the redraw's numbers"))?;
    if v.iter().any(|x| !x.is_finite()) {
        return Err(hand("finite numbers"));
    }
    match redraw(&v) {
        Some(out) => Ok(Value::F64s(out)),
        None => Err(hand("a redraw the module does not take")),
    }
}

// circuitDrawn (module 15, op 17; ../../src/circuitDrawn.ts): the redraw above, then the shapes and looks drawCircuit adds,
// in drawing order. Its input is {redraw: the redraw's numbers, number, cable, arrowNames {source, destination}, height, ink};
// it answers {shapes, looks}: each shape an object as the editor's NewShape (line, polygon, polyline or text), each look
// {base, penFore, ...} with its colours as the hex the TypeScript gives. The redraw's answer is read here straight from
// redraw(), without leaving the module. Anything the TypeScript would read differently (a non-number, a non-string, a
// non-finite number, a count past the answer) is handed to it.

/// ccadShapes.ts's writing colour and the warning fill (circuitDrawn.ts's CIRCUIT_WRITING_INK and CIRCUIT_WARNING_INK)
const WRITING_INK: &str = "#1f2328";
const WARNING_INK: &str = "#f2c94c";
/// circuitDrawn.ts's CIRCUIT_MILS
const CIRCUIT_MILS: f64 = 7.0;

/// an object of the given keys and values, in order
fn o(fields: Vec<(&'static str, Value)>) -> Value {
    Value::Obj(fields.into_iter().map(|(k, v)| (Key::from(k), v)).collect())
}

fn s(text: &str) -> Value {
    Value::Str(text.to_string())
}

fn pt_v(p: P) -> Value {
    o(vec![("x", Value::Num(p.0)), ("y", Value::Num(p.1))])
}

fn pts_v(ps: &[P]) -> Value {
    Value::Arr(ps.iter().map(|p| pt_v(*p)).collect())
}

/// the text the module writes for a text value: a string or a string with unpaired surrogates
fn text_of(v: &Value) -> Result<Vec<u16>, String> {
    match v {
        Value::Str(t) => Ok(t.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(hand("a text")),
    }
}

/// [a, b].filter(Boolean).join("\r") over UTF-16 units
fn joined(parts: &[&[u16]]) -> Vec<u16> {
    let mut out: Vec<u16> = Vec::new();
    for p in parts.iter().filter(|p| !p.is_empty()) {
        if !out.is_empty() {
            out.push(13);
        }
        out.extend_from_slice(p);
    }
    out
}

fn text_shape(at: P, text: &[u16], height: f64, h_align: f64, v_align: f64) -> Value {
    o(vec![
        ("kind", s("text")),
        ("at", pt_v(at)),
        ("text", js::string_from_utf16(text)),
        ("height", Value::Num(height)),
        ("hAlign", Value::Num(h_align)),
        ("vAlign", Value::Num(v_align)),
        ("angle", Value::Num(0.0)),
    ])
}

/// the redraw's answer, read back out of redraw()'s numbers the way circuitRedraw.ts's decode reads them
struct Answer {
    path: Vec<P>,
    corners: Vec<P>,
    nodes: Vec<P>,
    run: Option<(Vec<P>, Vec<&'static str>)>,
    dots: Vec<Vec<P>>,
    numbers: Vec<(P, f64, f64)>,
    cable: Option<P>,
    warnings: Vec<([P; 3], P)>,
    arrows: Vec<(bool, [P; 2], [P; 3], (P, f64, f64))>,
}

struct Cursor<'a> {
    v: &'a [f64],
    k: usize,
}

impl Cursor<'_> {
    fn num(&mut self) -> Option<f64> {
        let x = *self.v.get(self.k)?;
        self.k += 1;
        Some(x)
    }
    fn count(&mut self) -> Option<usize> {
        let n = self.num()?;
        if n < 0.0 || n.fract() != 0.0 {
            return None;
        }
        Some(n as usize)
    }
    fn pt(&mut self) -> Option<P> {
        Some((self.num()?, self.num()?))
    }
    fn pts(&mut self, n: usize) -> Option<Vec<P>> {
        (0..n).map(|_| self.pt()).collect()
    }
    fn counted(&mut self) -> Option<Vec<P>> {
        let n = self.count()?;
        self.pts(n)
    }
    fn tri(&mut self) -> Option<[P; 3]> {
        let t = self.pts(3)?;
        Some([t[0], t[1], t[2]])
    }
}

fn read_answer(out: &[f64]) -> Option<Answer> {
    let mut c = Cursor { v: out, k: 0 };
    c.counted()?; // points
    let path = c.counted()?;
    let corners = c.counted()?;
    let nodes = c.counted()?;
    let run = if c.num()? == 1.0 {
        let rp = c.counted()?;
        let mut kinds = Vec::with_capacity(rp.len());
        for _ in 0..rp.len() {
            kinds.push(if c.num()? == 3.0 { "through" } else { "corner" });
        }
        Some((rp, kinds))
    } else {
        None
    };
    let mut dots = Vec::new();
    for _ in 0..c.count()? {
        dots.push(c.pts(12)?);
    }
    let mut numbers = Vec::new();
    for _ in 0..c.count()? {
        numbers.push((c.pt()?, c.num()?, c.num()?));
    }
    let cable = if c.num()? == 1.0 { Some(c.pt()?) } else { None };
    let mut warnings = Vec::new();
    for _ in 0..c.count()? {
        c.num()?; // side
        warnings.push((c.tri()?, c.pt()?));
    }
    let mut arrows = Vec::new();
    for _ in 0..c.count()? {
        let source = c.num()? == 0.0;
        let line = [c.pt()?, c.pt()?];
        let head = c.tri()?;
        arrows.push((source, line, head, (c.pt()?, c.num()?, c.num()?)));
    }
    Some(Answer { path, corners, nodes, run, dots, numbers, cable, warnings, arrows })
}

/// circuitDrawn's shapes and looks, in drawing order (assembleDrawn in ../../src/circuitDrawn.ts).
pub fn drawn_op(input: &Value) -> Result<Value, String> {
    let v = input.get("redraw").nums().ok_or_else(|| hand("the redraw's numbers"))?;
    if v.len() < 2 || v.iter().any(|x| !x.is_finite()) {
        return Err(hand("finite numbers"));
    }
    let number = text_of(input.get("number"))?;
    let cable = text_of(input.get("cable"))?;
    let names = input.get("arrowNames");
    let source_name = text_of(names.get("source"))?;
    let destination_name = text_of(names.get("destination"))?;
    let height = input.get("height").as_f64().filter(|h| h.is_finite()).ok_or_else(|| hand("a finite height"))?;
    let ink = match input.get("ink").as_str() {
        Some(t) if t.is_ascii() => t.to_string(),
        _ => return Err(hand("a colour")),
    };
    let out = redraw(&v).ok_or_else(|| hand("a redraw the module does not take"))?;
    let r = read_answer(&out).ok_or_else(|| hand("a redraw the module does not take"))?;
    let arrow = v[0] == 1.0;
    let pitch = v[1];

    let pen = || o(vec![("base", Value::Bool(true)), ("penFore", s(&ink)), ("fillPattern", Value::Num(0.0)), ("lineStyle", Value::Num(2.0)), ("lineWeight", Value::Num(CIRCUIT_MILS))]);
    let filled_pen = || {
        o(vec![
            ("base", Value::Bool(true)),
            ("penFore", s(&ink)),
            ("fillPattern", Value::Num(1.0)),
            ("lineStyle", Value::Num(2.0)),
            ("lineWeight", Value::Num(CIRCUIT_MILS)),
            ("fillFore", s(&ink)),
            ("fillBack", s(&ink)),
            ("fillOpacity", Value::Num(100.0)),
        ])
    };
    let writing = || o(vec![("base", Value::Bool(false)), ("penFore", s(WRITING_INK)), ("fillPattern", Value::Num(0.0))]);
    let warning = || {
        o(vec![
            ("base", Value::Bool(false)),
            ("penFore", s(WRITING_INK)),
            ("fillPattern", Value::Num(1.0)),
            ("fillFore", s(WARNING_INK)),
            ("fillBack", s(WARNING_INK)),
            ("fillOpacity", Value::Num(100.0)),
        ])
    };
    let polygon = |ps: &[P]| o(vec![("kind", s("polygon")), ("points", pts_v(ps)), ("closed", Value::Bool(true))]);

    let mut shapes: Vec<Value> = Vec::new();
    let mut looks: Vec<Value> = Vec::new();
    if arrow {
        for (source, line, head, (note_at, h_align, v_align)) in &r.arrows {
            let name: &[u16] = if *source { source_name.as_slice() } else { destination_name.as_slice() };
            shapes.push(o(vec![("kind", s("line")), ("a", pt_v(line[0])), ("b", pt_v(line[1]))]));
            looks.push(pen());
            shapes.push(polygon(head));
            looks.push(filled_pen());
            shapes.push(text_shape(*note_at, &joined(&[number.as_slice(), name]), height, *h_align, *v_align));
            looks.push(writing());
        }
    } else if let Some((rp, kinds)) = &r.run {
        shapes.push(o(vec![
            ("kind", s("polyline")),
            ("points", pts_v(rp)),
            ("closed", Value::Bool(false)),
            ("vertices", Value::Arr(kinds.iter().map(|k| s(k)).collect())),
            ("radii", Value::Arr(kinds.iter().map(|_| Value::Num(0.0)).collect())),
        ]));
        looks.push(pen());
        for ring in &r.dots {
            shapes.push(polygon(ring));
            looks.push(filled_pen());
        }
        for (at, h_align, v_align) in &r.numbers {
            shapes.push(text_shape(*at, &number, height, *h_align, *v_align));
            looks.push(writing());
        }
        if let Some(c) = r.cable {
            shapes.push(text_shape((c.0, c.1 - 0.15 * pitch), &cable, height, 2.0, 1.0));
            looks.push(writing());
        }
    }
    let bang: Vec<u16> = "!".encode_utf16().collect();
    for (tri, mark) in &r.warnings {
        shapes.push(polygon(tri));
        looks.push(warning());
        shapes.push(text_shape(*mark, &bang, height, 2.0, 3.0));
        looks.push(writing());
    }
    Ok(o(vec![("shapes", Value::Arr(shapes)), ("looks", Value::Arr(looks)), ("path", pts_v(&r.path)), ("corners", pts_v(&r.corners)), ("nodes", pts_v(&r.nodes))]))
}
