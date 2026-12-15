//! rvtOpenings.ts in Rust: the IFC STEP text rvt-rs writes is read entity by entity (parseStep), its openings found with
//! their hosts and fillings (ifcOpenings), and the hole tests of a wall drawn as a body (wallFrameOf, openingBoxIn,
//! outlineIn, triangulate, signedVolume, isClosed, boxTriangles, holeRays). Lines and arguments are read in UTF-16 units,
//! as the TypeScript's regular expressions and string indexes read them. The csg cut (cutBodyWall, subtractFrom) is
//! ported in building.rs (cut_body_wall), on rodeo-csg's subtract.

use crate::ids::Ids;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

type Vec3 = [f64; 3];

/// One STEP argument: a number, a string, $ (null), an entity reference (#n), an enumeration (.NAME.), a list, or a typed
/// value such as IFCLENGTHMEASURE(0.8) (its type and its value, null when the parentheses are empty).
#[derive(Clone, Debug)]
pub enum Arg {
    Num(f64),
    Str(Vec<u16>),
    Null,
    Ref(f64),
    Enum(Vec<u16>),
    List(Vec<Arg>),
    Typed(Vec<u16>, Box<Arg>),
}

#[derive(Clone, Debug)]
pub struct Entity {
    pub ty: String,
    pub args: Vec<Arg>,
}

/// The entities of a STEP text, in the order their numbers were first set (a number read again replaces its entity in place).
pub struct Step {
    pub list: Vec<(f64, Entity)>,
    index: HashMap<u64, usize>,
}

impl Step {
    fn get(&self, id: f64) -> Option<&Entity> {
        self.index.get(&js::map_key(id)).map(|&i| &self.list[i].1)
    }

    fn set(&mut self, id: f64, e: Entity) {
        match self.index.get(&js::map_key(id)) {
            Some(&i) => self.list[i].1 = e,
            None => {
                self.index.insert(js::map_key(id), self.list.len());
                self.list.push((id, e));
            }
        }
    }
}

const NO_CLOSE: &str = "STEP argument not read";

fn is_ws(u: u16) -> bool {
    char::from_u32(u as u32).is_some_and(js::is_space)
}

fn is_digit(u: u16) -> bool {
    (b'0' as u16..=b'9' as u16).contains(&u)
}

fn is_type_char(u: u16) -> bool {
    (b'A' as u16..=b'Z' as u16).contains(&u) || is_digit(u) || u == b'_' as u16
}

fn is_number_char(u: u16) -> bool {
    is_digit(u) || u == b'.' as u16 || u == b'E' as u16 || u == b'e' as u16 || u == b'+' as u16 || u == b'-' as u16
}

fn units_of(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn string_of(u: &[u16]) -> String {
    String::from_utf16_lossy(u)
}

/// Number(s) of a run of UTF-16 units: an ASCII run of up to 64 units goes through a stack buffer (no String), anything else
/// through string_of. The same js::to_number either way.
fn num_of_units(u: &[u16]) -> f64 {
    // an integer of up to 15 digits, with an optional minus: exact in a double, so Number() gives the same value
    // (-0 for "-0", as Number does)
    let (neg, digits) = match u.first() {
        Some(&c) if c == b'-' as u16 => (true, &u[1..]),
        _ => (false, u),
    };
    if !digits.is_empty() && digits.len() <= 15 && digits.iter().all(|&c| is_digit(c)) {
        let n = digits.iter().fold(0u64, |acc, &c| acc * 10 + (c - b'0' as u16) as u64) as f64;
        return if neg { -n } else { n };
    }
    let mut buf = [0u8; 64];
    if u.len() <= buf.len() && u.iter().all(|&c| c < 128) {
        for (k, &c) in u.iter().enumerate() {
            buf[k] = c as u8;
        }
        if let Ok(s) = std::str::from_utf8(&buf[..u.len()]) {
            return js::to_number(s);
        }
    }
    js::to_number(&string_of(u))
}

/// argList: the arguments from `i`, the list inside parentheses when `nested` (its opening one is passed over first).
fn arg_list(s: &[u16], i: &mut usize, nested: bool) -> Result<Vec<Arg>, String> {
    let mut out = Vec::new();
    if nested {
        *i += 1;
    }
    while *i < s.len() {
        skip_space(s, i);
        let c = s.get(*i).copied();
        if c == Some(b')' as u16) {
            *i += 1;
            return Ok(out);
        }
        if c == Some(b',' as u16) {
            *i += 1;
            continue;
        }
        out.push(arg_value(s, i)?);
    }
    Ok(out)
}

fn skip_space(s: &[u16], i: &mut usize) {
    while *i < s.len() && s[*i] == b' ' as u16 {
        *i += 1;
    }
}

/// argValue: one argument at `i`.
fn arg_value(s: &[u16], i: &mut usize) -> Result<Arg, String> {
    skip_space(s, i);
    let c = s.get(*i).copied();
    if c == Some(b'(' as u16) {
        return Ok(Arg::List(arg_list(s, i, true)?));
    }
    if c == Some(b'$' as u16) || c == Some(b'*' as u16) {
        *i += 1;
        return Ok(Arg::Null);
    }
    if c == Some(b'\'' as u16) {
        // a quote inside a string is written twice
        let mut value = Vec::new();
        let mut j = *i + 1;
        loop {
            let end = (j..s.len()).find(|&k| s[k] == b'\'' as u16).ok_or_else(|| "STEP string not closed".to_string())?;
            value.extend_from_slice(&s[j..end]);
            if s.get(end + 1) == Some(&(b'\'' as u16)) {
                value.push(b'\'' as u16);
                j = end + 2;
                continue;
            }
            *i = end + 1;
            return Ok(Arg::Str(value));
        }
    }
    if c == Some(b'#' as u16) {
        let start = *i + 1;
        let mut end = start;
        while end < s.len() && is_digit(s[end]) {
            end += 1;
        }
        if end == start {
            return Err("STEP reference not read".into());
        }
        *i = end;
        return Ok(Arg::Ref(num_of_units(&s[start..end])));
    }
    if c == Some(b'.' as u16) {
        let end = (*i + 1..s.len()).find(|&k| s[k] == b'.' as u16).ok_or_else(|| "STEP enumeration not closed".to_string())?;
        let value = s[*i + 1..end].to_vec();
        *i = end + 1;
        return Ok(Arg::Enum(value));
    }
    // a number: /^-?[0-9.Ee+-]+/, or a typed value: /^[A-Z][A-Z0-9_]*\(/
    let mut end = *i;
    while end < s.len() && is_number_char(s[end]) {
        end += 1;
    }
    if end > *i {
        let v = num_of_units(&s[*i..end]);
        *i = end;
        return Ok(Arg::Num(v));
    }
    if c.is_some_and(|u| (b'A' as u16..=b'Z' as u16).contains(&u)) {
        let mut name_end = *i + 1;
        while name_end < s.len() && is_type_char(s[name_end]) {
            name_end += 1;
        }
        if s.get(name_end) == Some(&(b'(' as u16)) {
            let name = s[*i..name_end].to_vec();
            *i = name_end;
            let first = arg_list(s, i, true)?.into_iter().next().unwrap_or(Arg::Null);
            return Ok(Arg::Typed(name, Box::new(first)));
        }
    }
    Err(format!("{NO_CLOSE} at {}", *i))
}

/// One line of the STEP text: `#n=TYPE(args);` with nothing but whitespace after the `;`. None when the line is not one
/// (or its arguments can't be read, which leaves the entity out).
fn parse_line(line: &[u16]) -> Option<(f64, Entity)> {
    if line.first() != Some(&(b'#' as u16)) {
        return None;
    }
    let mut i = 1;
    while i < line.len() && is_digit(line[i]) {
        i += 1;
    }
    if i == 1 || line.get(i) != Some(&(b'=' as u16)) {
        return None;
    }
    let id = num_of_units(&line[1..i]);
    i += 1;
    let ts = i;
    while i < line.len() && is_type_char(line[i]) {
        i += 1;
    }
    if i == ts || line.get(i) != Some(&(b'(' as u16)) {
        return None;
    }
    let ty = string_of(&line[ts..i]);
    let bpos = i + 1;
    let mut te = line.len();
    while te > 0 && is_ws(line[te - 1]) {
        te -= 1;
    }
    if te < bpos + 2 || line[te - 2] != b')' as u16 || line[te - 1] != b';' as u16 {
        return None;
    }
    let body = &line[bpos..te - 2];
    // `.` in the expression takes no line terminator
    if body.iter().any(|&u| u == 0x0d || u == 0x2028 || u == 0x2029) {
        return None;
    }
    let mut j = 0;
    match arg_list(body, &mut j, false) {
        Ok(args) => Some((id, Entity { ty, args })),
        Err(_) => None,
    }
}

/// parseStep: the entities of a STEP text by their numbers.
pub fn parse_step(text: &str) -> Step {
    let units = units_of(text);
    let mut step = Step { list: Vec::new(), index: HashMap::new() };
    for line in units.split(|&u| u == 0x0a) {
        if let Some((id, e)) = parse_line(line) {
            step.set(id, e);
        }
    }
    step
}

/// get: the entity an argument refers to (of the type named, when given); an error when it doesn't.
fn get<'a>(step: &'a Step, arg: Option<&Arg>, want: &str) -> Result<&'a Entity, String> {
    let Some(Arg::Ref(r)) = arg else {
        return Err("STEP reference expected".into());
    };
    let e = step.get(*r).ok_or_else(|| "STEP entity missing".to_string())?;
    if e.ty != want {
        return Err(format!("STEP is not {want}"));
    }
    Ok(e)
}

/// JavaScript's truth for a STEP argument.
fn truthy(a: Option<&Arg>) -> bool {
    match a {
        None | Some(Arg::Null) => false,
        Some(Arg::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(Arg::Str(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `Array.join(",")` of the arguments as JavaScript's String gives each (null as "", an entity as "[object Object]").
fn join_of(items: &[Arg]) -> String {
    items
        .iter()
        .map(|a| match a {
            Arg::Null => String::new(),
            Arg::List(v) => join_of(v),
            other => str_of(other),
        })
        .collect::<Vec<_>>()
        .join(",")
}

fn str_of(a: &Arg) -> String {
    match a {
        Arg::Num(n) => js::num_to_string(*n),
        Arg::Str(s) => string_of(s),
        Arg::Null => "null".into(),
        Arg::List(v) => join_of(v),
        _ => "[object Object]".into(),
    }
}

/// Number(argument): a number, a string read as Number reads it, $ as 0, a list as its text, an entity as NaN.
fn number_of(a: Option<&Arg>) -> f64 {
    match a {
        None => f64::NAN,
        Some(Arg::Num(n)) => *n,
        Some(Arg::Str(s)) => js::to_number(&string_of(s)),
        Some(Arg::Null) => 0.0,
        Some(Arg::List(v)) => js::to_number(&join_of(v)),
        Some(_) => f64::NAN,
    }
}

/// nums(a): `a.map(Number)` for a list, [] for anything else.
fn nums(a: Option<&Arg>) -> Vec<f64> {
    match a {
        Some(Arg::List(v)) => v.iter().map(|x| number_of(Some(x))).collect(),
        _ => Vec::new(),
    }
}

fn at_or(v: &[f64], i: usize, default: f64) -> f64 {
    v.get(i).copied().unwrap_or(default)
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: Vec3, k: f64) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// unit: a / Math.hypot(a) (or 1 when that is 0 or NaN).
fn unit(a: Vec3) -> Vec3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    scale(a, 1.0 / l)
}

#[derive(Clone, Copy)]
struct Frame {
    o: Vec3,
    x: Vec3,
    y: Vec3,
    z: Vec3,
}

const WORLD: Frame = Frame { o: [0.0; 3], x: [1.0, 0.0, 0.0], y: [0.0, 1.0, 0.0], z: [0.0, 0.0, 1.0] };

fn to_world(f: &Frame, p: Vec3) -> Vec3 {
    add(f.o, add(add(scale(f.x, p[0]), scale(f.y, p[1])), scale(f.z, p[2])))
}

/// framePoints: a child frame given in its parent's coordinates, as a frame in the coordinates the parent is in.
fn frame_points(parent: &Frame, child: &Frame) -> Frame {
    let o = to_world(parent, child.o);
    let axis = |a: Vec3| unit(sub(to_world(parent, add(child.o, a)), o));
    Frame { o, x: axis(child.x), y: axis(child.y), z: axis(child.z) }
}

/// point: a cartesian point's coordinates (0 where missing).
fn point(step: &Step, arg: Option<&Arg>) -> Result<Vec3, String> {
    let e = get(step, arg, "IFCCARTESIANPOINT")?;
    let v = nums(e.args.first());
    Ok([at_or(&v, 0, 0.0), at_or(&v, 1, 0.0), at_or(&v, 2, 0.0)])
}

fn direction(step: &Step, arg: Option<&Arg>) -> Result<Vec3, String> {
    let e = get(step, arg, "IFCDIRECTION")?;
    let v = nums(e.args.first());
    Ok(unit([at_or(&v, 0, 0.0), at_or(&v, 1, 0.0), at_or(&v, 2, 0.0)]))
}

/// placement3: a 3D placement (location, axis, ref direction) as a frame in its parent's coordinates.
fn placement3(step: &Step, arg: Option<&Arg>) -> Result<Frame, String> {
    let e = get(step, arg, "IFCAXIS2PLACEMENT3D")?;
    let o = point(step, e.args.first())?;
    let z = if truthy(e.args.get(1)) { direction(step, e.args.get(1))? } else { [0.0, 0.0, 1.0] };
    let mut x = if truthy(e.args.get(2)) { direction(step, e.args.get(2))? } else { [1.0, 0.0, 0.0] };
    x = unit(sub(x, scale(z, dot(x, z))));
    Ok(Frame { o, x, y: cross(z, x), z })
}

/// placement2: a 2D placement's location and its x axis.
fn placement2(step: &Step, arg: Option<&Arg>) -> Result<([f64; 2], [f64; 2]), String> {
    let e = get(step, arg, "IFCAXIS2PLACEMENT2D")?;
    let ov = nums(get(step, e.args.first(), "IFCCARTESIANPOINT")?.args.first());
    let r = if truthy(e.args.get(1)) { nums(get(step, e.args.get(1), "IFCDIRECTION")?.args.first()) } else { vec![1.0, 0.0] };
    let (r0, r1) = (at_or(&r, 0, f64::NAN), at_or(&r, 1, f64::NAN));
    let l = js::hypot2(r0, r1);
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    Ok(([at_or(&ov, 0, 0.0), at_or(&ov, 1, 0.0)], [r0 / l, r1 / l]))
}

/// The nesting a local placement's chain may have before the reading gives up (a loop of references never ends).
const MAX_PLACEMENT_DEPTH: usize = 500;

/// localFrame: the frame of a local placement, its own placement in its parent's, up to the building's.
fn local_frame(step: &Step, arg: Option<&Arg>, memo: &mut HashMap<u64, Frame>, depth: usize) -> Result<Frame, String> {
    let Some(Arg::Ref(r)) = arg else {
        return Ok(WORLD);
    };
    if let Some(f) = memo.get(&js::map_key(*r)) {
        return Ok(*f);
    }
    if depth > MAX_PLACEMENT_DEPTH {
        return Err("IFC placements nest too deep".into());
    }
    let e = get(step, arg, "IFCLOCALPLACEMENT")?;
    let parent = local_frame(step, e.args.first(), memo, depth + 1)?;
    let own = placement3(step, e.args.get(1))?;
    let f = frame_points(&parent, &own);
    memo.insert(js::map_key(*r), f);
    Ok(f)
}

/// One IFC opening: its outline in world mm, its filled door or window and the wall it cuts.
#[derive(Clone, Debug)]
pub struct IfcOpening {
    pub step: f64,
    pub element: String,
    pub host: String,
    pub filling: String,
    pub x_dim: f64,
    pub y_dim: f64,
    pub depth: f64,
    pub x_axis: Vec3,
    pub y_axis: Vec3,
    pub z_axis: Vec3,
    pub centre: Vec3,
    pub corners: Vec<Vec3>,
}

/// elementOf: the number a name ends with (after its last colon), or "".
fn element_of(name: &str) -> String {
    let last = name.rsplit(':').next().unwrap_or("");
    let t = js::trim(last);
    if !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()) {
        t.to_string()
    } else {
        String::new()
    }
}

/// The element ID a named entity carries (its name is its third argument), or "".
fn name_of(step: &Step, id: Option<f64>) -> String {
    let Some(id) = id else {
        return String::new();
    };
    match step.get(id).and_then(|e| e.args.get(2)) {
        Some(Arg::Str(s)) => element_of(&string_of(s)),
        _ => String::new(),
    }
}

fn ref_of(a: Option<&Arg>) -> Option<f64> {
    match a {
        Some(Arg::Ref(r)) => Some(*r),
        _ => None,
    }
}

/// ifcOpenings: the IFC openings of a STEP text, each with its host and its filling, and how many were not read (an
/// opening whose shape is not a rectangle extruded, or whose references are missing). Mm, world z up.
pub fn if_openings(text: &str) -> (Vec<IfcOpening>, usize) {
    let step = parse_step(text);
    let mut memo: HashMap<u64, Frame> = HashMap::new();
    let mut host_of: HashMap<u64, f64> = HashMap::new();
    let mut fill_of: HashMap<u64, f64> = HashMap::new();
    for (_, e) in &step.list {
        if e.ty == "IFCRELVOIDSELEMENT" {
            if let (Some(a4), Some(a5)) = (ref_of(e.args.get(4)), ref_of(e.args.get(5))) {
                host_of.insert(js::map_key(a5), a4);
            }
        }
        if e.ty == "IFCRELFILLSELEMENT" {
            if let (Some(a4), Some(a5)) = (ref_of(e.args.get(4)), ref_of(e.args.get(5))) {
                fill_of.insert(js::map_key(a4), a5);
            }
        }
    }
    let mut out = Vec::new();
    let mut skipped = 0;
    for (step_no, e) in &step.list {
        if e.ty != "IFCOPENINGELEMENT" {
            continue;
        }
        match opening(&step, *step_no, e, &mut memo) {
            Ok(found) => out.push(IfcOpening {
                element: name_of(&step, Some(*step_no)),
                host: name_of(&step, host_of.get(&js::map_key(*step_no)).copied()),
                filling: name_of(&step, fill_of.get(&js::map_key(*step_no)).copied()),
                ..found
            }),
            Err(_) => skipped += 1,
        }
    }
    (out, skipped)
}

/// One opening's outline, from its shape, as ifcOpenings reads it (without its names).
fn opening(step: &Step, step_no: f64, e: &Entity, memo: &mut HashMap<u64, Frame>) -> Result<IfcOpening, String> {
    let shape = get(step, e.args.get(6), "IFCPRODUCTDEFINITIONSHAPE")?;
    let rep_arg = match shape.args.get(2) {
        Some(Arg::List(v)) => v.first(),
        _ => None,
    };
    let rep = get(step, rep_arg, "IFCSHAPEREPRESENTATION")?;
    let item_arg = match rep.args.get(3) {
        Some(Arg::List(v)) => v.first(),
        _ => None,
    };
    let item = get(step, item_arg, "IFCEXTRUDEDAREASOLID")?;
    let profile = get(step, item.args.first(), "IFCRECTANGLEPROFILEDEF")?;
    let x_dim = number_of(profile.args.get(3));
    let y_dim = number_of(profile.args.get(4));
    let depth = number_of(item.args.get(3));
    let object_frame = local_frame(step, e.args.get(5), memo, 0)?;
    let solid = frame_points(&object_frame, &placement3(step, item.args.get(1))?);
    let (p2o, p2x) = if truthy(profile.args.get(2)) { placement2(step, profile.args.get(2))? } else { ([0.0, 0.0], [1.0, 0.0]) };
    let extrude = direction(step, item.args.get(2))?;
    let dir = unit(to_world(&Frame { o: [0.0; 3], ..solid }, extrude));
    let x_axis = unit(add(scale(solid.x, p2x[0]), scale(solid.y, p2x[1])));
    let y_axis = unit(cross(dir, x_axis));
    let centre0 = to_world(&solid, [p2o[0], p2o[1], 0.0]);
    Ok(build_opening(step_no, x_dim, y_dim, depth, x_axis, y_axis, dir, centre0))
}

#[allow(clippy::too_many_arguments)]
fn build_opening(step_no: f64, x_dim: f64, y_dim: f64, depth: f64, x_axis: Vec3, y_axis: Vec3, dir: Vec3, centre0: Vec3) -> IfcOpening {
    let mut corners: Vec<Vec3> = Vec::with_capacity(8);
    for sx in [-1.0, 1.0] {
        for sy in [-1.0, 1.0] {
            for h in [0.0, 1.0] {
                let base = add(centre0, add(scale(x_axis, (sx * x_dim) / 2.0), scale(y_axis, (sy * y_dim) / 2.0)));
                corners.push(scale(add(base, scale(dir, h * depth)), 1000.0));
            }
        }
    }
    let mean = corners.iter().fold([0.0, 0.0, 0.0], |s, &c| add(s, c));
    IfcOpening {
        step: step_no,
        element: String::new(),
        host: String::new(),
        filling: String::new(),
        x_dim: x_dim * 1000.0,
        y_dim: y_dim * 1000.0,
        depth: depth * 1000.0,
        x_axis,
        y_axis,
        z_axis: dir,
        centre: scale(mean, 0.125),
        corners,
    }
}

fn vec3_value(v: Vec3) -> Value {
    Value::Nums(v.to_vec())
}

impl IfcOpening {
    pub fn to_value(&self) -> Value {
        Obj::new()
            .set("step", self.step)
            .set("element", self.element.as_str())
            .set("host", self.host.as_str())
            .set("filling", self.filling.as_str())
            .set("xDim", self.x_dim)
            .set("yDim", self.y_dim)
            .set("depth", self.depth)
            .set("xAxis", vec3_value(self.x_axis))
            .set("yAxis", vec3_value(self.y_axis))
            .set("zAxis", vec3_value(self.z_axis))
            .set("centre", vec3_value(self.centre))
            .set("corners", Value::Arr(self.corners.iter().map(|&c| vec3_value(c)).collect()))
            .into()
    }
}

/// ifcOpenings as the module returns it: { openings, skipped }.
pub fn if_openings_value(text: &str) -> Value {
    let (openings, skipped) = if_openings(text);
    Obj::new().set("openings", Value::Arr(openings.iter().map(|o| o.to_value()).collect())).set("skipped", skipped as f64).into()
}

/// The entities as parseStep's Map gives them: each number, its type and its arguments (the probe's form).
pub fn step_value(step: &Step) -> Value {
    Value::Map(
        step.list
            .iter()
            .map(|(id, e)| {
                (
                    Value::Num(*id),
                    Obj::new().set("type", e.ty.as_str()).set("args", Value::Arr(e.args.iter().map(arg_to_value).collect())).into(),
                )
            })
            .collect(),
    )
}

fn arg_to_value(a: &Arg) -> Value {
    match a {
        Arg::Num(n) => Value::Num(*n),
        Arg::Str(s) => js::string_from_utf16(s),
        Arg::Null => Value::Null,
        Arg::Ref(r) => Obj::new().set("ref", *r).into(),
        Arg::Enum(s) => Obj::new().set("enum", js::string_from_utf16(s)).into(),
        Arg::List(v) => Value::Arr(v.iter().map(arg_to_value).collect()),
        Arg::Typed(t, v) => Obj::new().set("typed", js::string_from_utf16(t)).set("value", arg_to_value(v)).into(),
    }
}

// ---- holes in wall bodies ----------------------------------------------------------------------------------------------

const FT: f64 = 304.8;
const CUT_MARGIN: f64 = 10.0;
const RAYS: [[f64; 2]; 5] = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];

#[derive(Clone, Copy, Debug)]
pub struct WallFrame {
    pub start: [f64; 2],
    pub u: [f64; 2],
    pub n: [f64; 2],
    pub len: f64,
    pub thickness: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct WallBox {
    pub a0: f64,
    pub a1: f64,
    pub n0: f64,
    pub n1: f64,
    pub z0: f64,
    pub z1: f64,
}

/// A JavaScript value's number (Number of it; undefined and null read as NaN and 0 as Number reads them).
fn num_of(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Null => 0.0,
        Value::Str(s) => js::to_number(s),
        _ => f64::NAN,
    }
}

/// JavaScript's truth for a value.
fn value_truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// The numbers of a Value list (a number list, a float array or an array of numbers), each as Number gives it.
pub fn nums_of(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(ns) => ns.clone(),
        Value::F64s(ns) => ns.clone(),
        Value::F32s(ns) => ns.iter().map(|&x| f64::from(x)).collect(),
        Value::Arr(items) => items.iter().map(num_of).collect(),
        _ => Vec::new(),
    }
}

/// wallFrameOf: the frame of a wall rvt-rs gives a box and a location (the frame rvtBuilding.ts draws a Rodeo wall on).
pub fn wall_frame_of(e: &Value) -> Option<WallFrame> {
    let ex = e.get("extrusion");
    let loc = e.get("location_feet");
    if !value_truthy(ex) || !value_truthy(loc) {
        return None;
    }
    let turn = match e.get("rotation_radians") {
        Value::Undefined | Value::Null => 0.0,
        v => num_of(v),
    };
    let width = num_of(ex.get("width_feet"));
    let depth = num_of(ex.get("depth_feet"));
    let along_x = width >= depth;
    let len = js::max(width, depth) * FT;
    let own = match e.get("property_set") {
        Value::Undefined | Value::Null => Value::Undefined,
        ps => match ps.get("properties") {
            Value::Arr(props) => props.iter().find(|p| matches!(p.get("name"), Value::Str(s) if s == "Thickness")).map_or(Value::Undefined, |p| p.get("value").get("value").clone()),
            _ => Value::Undefined,
        },
    };
    let thickness_feet = match own {
        Value::Num(n) if n > 0.0 => n,
        _ => js::min(width, depth),
    };
    let thickness = thickness_feet * FT;
    let u = if along_x { [js::cos(turn), js::sin(turn)] } else { [-js::sin(turn), js::cos(turn)] };
    let location = nums_of(loc);
    let cx = at_or(&location, 0, f64::NAN) * FT;
    let cy = at_or(&location, 1, f64::NAN) * FT;
    Some(WallFrame { start: [cx - (u[0] * len) / 2.0, cy - (u[1] * len) / 2.0], u, n: [-u[1], u[0]], len, thickness })
}

/// openingBoxIn: the box a door or window stands in, in its wall's frame, from the faces' corners within the thickness.
pub fn opening_box_in(frame: &WallFrame, faces: &[Vec<f64>]) -> Option<WallBox> {
    opening_box_in_faces(frame, faces.iter().map(|f| f.as_slice()))
}

/// openingBoxIn for faces given as slices (a flat body's faces, or one array a face).
pub fn opening_box_in_faces<'a>(frame: &WallFrame, faces: impl Iterator<Item = &'a [f64]>) -> Option<WallBox> {
    let (mut a0, mut a1, mut z0, mut z1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for f in faces {
        let at = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
        let mut k = 0;
        while k < f.len() {
            let dx = at(k) - frame.start[0];
            let dy = at(k + 1) - frame.start[1];
            let along = dx * frame.u[0] + dy * frame.u[1];
            let across = dx * frame.n[0] + dy * frame.n[1];
            if across.abs() <= frame.thickness / 2.0 + 1.0 {
                a0 = js::min(a0, along);
                a1 = js::max(a1, along);
                z0 = js::min(z0, at(k + 2));
                z1 = js::max(z1, at(k + 2));
            }
            k += 3;
        }
    }
    if !(a1 > a0 && z1 > z0) {
        return None;
    }
    let h = frame.thickness / 2.0 + CUT_MARGIN;
    Some(WallBox { a0, a1, n0: -h, n1: h, z0, z1 })
}

/// outlineIn: the box an IFC opening cuts in its wall, from its corners (a deep opening cuts across the whole wall).
pub fn outline_in(frame: &WallFrame, corners: &[Vec3]) -> WallBox {
    let (mut a0, mut a1, mut n0, mut n1, mut z0, mut z1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for c in corners {
        let dx = c[0] - frame.start[0];
        let dy = c[1] - frame.start[1];
        let along = dx * frame.u[0] + dy * frame.u[1];
        let across = dx * frame.n[0] + dy * frame.n[1];
        a0 = js::min(a0, along);
        a1 = js::max(a1, along);
        n0 = js::min(n0, across);
        n1 = js::max(n1, across);
        z0 = js::min(z0, c[2]);
        z1 = js::max(z1, c[2]);
    }
    let h = frame.thickness / 2.0 + CUT_MARGIN;
    if n1 - n0 >= frame.thickness - 1.0 {
        n0 = -h;
        n1 = h;
    }
    WallBox { a0, a1, n0, n1, z0, z1 }
}

/// triangulate: each face fanned from its first corner, nine numbers a triangle. A face whose length isn't a whole
/// number of corners is left out (the TypeScript pushed undefined for its missing numbers).
pub fn triangulate(faces: &[Vec<f64>]) -> Vec<f64> {
    triangulate_faces(faces.iter().map(|f| f.as_slice()))
}

/// The faces of a body held flat: face i is `xyz[starts[i]..starts[i + 1]]`, so `starts` has one more entry than there are faces.
pub fn face_slices<'a>(xyz: &'a [f64], starts: &'a [u32]) -> impl Iterator<Item = &'a [f64]> + 'a {
    starts.windows(2).map(move |w| &xyz[w[0] as usize..w[1] as usize])
}

/// triangulate for faces given as slices (a flat body's, or one array a face).
pub fn triangulate_faces<'a>(faces: impl Iterator<Item = &'a [f64]>) -> Vec<f64> {
    let mut out = Vec::new();
    for f in faces {
        if f.len() % 3 != 0 {
            continue;
        }
        let n = f.len() / 3;
        for k in 1..n.saturating_sub(1) {
            out.extend_from_slice(&[f[0], f[1], f[2], f[3 * k], f[3 * k + 1], f[3 * k + 2], f[3 * k + 3], f[3 * k + 4], f[3 * k + 5]]);
        }
    }
    out
}

/// signedVolume: the volume a triangle soup encloses, mm³ (negative when its faces point inward).
pub fn signed_volume(t: &[f64]) -> f64 {
    let mut v = 0.0;
    let mut k = 0;
    while k + 8 < t.len() {
        v += (t[k] * (t[k + 4] * t[k + 8] - t[k + 5] * t[k + 7]) - t[k + 1] * (t[k + 3] * t[k + 8] - t[k + 5] * t[k + 6]) + t[k + 2] * (t[k + 3] * t[k + 7] - t[k + 4] * t[k + 6])) / 6.0;
        k += 9;
    }
    v
}

/// isClosed: every edge is shared by an even number of triangles, and there is one.
pub fn is_closed(t: &[f64]) -> bool {
    let key = |a: &[f64], b: &[f64]| -> String {
        let p = a.iter().map(|&x| js::num_to_string(js::round(x))).collect::<Vec<_>>().join(",");
        let q = b.iter().map(|&x| js::num_to_string(js::round(x))).collect::<Vec<_>>().join(",");
        if p < q {
            format!("{p}|{q}")
        } else {
            format!("{q}|{p}")
        }
    };
    let mut edges: HashMap<String, u32> = HashMap::new();
    let mut k = 0;
    while k + 8 < t.len() {
        for (a, b) in [(0, 3), (3, 6), (6, 0)] {
            let id = key(&t[k + a..k + a + 3], &t[k + b..k + b + 3]);
            *edges.entry(id).or_insert(0) += 1;
        }
        k += 9;
    }
    if edges.values().any(|&n| n % 2 != 0) {
        return false;
    }
    !edges.is_empty()
}

/// boxTriangles: the wall box as twelve triangles, nine numbers each, in the wall's plan and up.
pub fn box_triangles(frame: &WallFrame, b: &WallBox) -> Vec<f64> {
    let at = |a: f64, nn: f64, z: f64| -> Vec3 { [frame.start[0] + frame.u[0] * a + frame.n[0] * nn, frame.start[1] + frame.u[1] * a + frame.n[1] * nn, z] };
    let c = [
        at(b.a0, b.n0, b.z0),
        at(b.a1, b.n0, b.z0),
        at(b.a1, b.n1, b.z0),
        at(b.a0, b.n1, b.z0),
        at(b.a0, b.n0, b.z1),
        at(b.a1, b.n0, b.z1),
        at(b.a1, b.n1, b.z1),
        at(b.a0, b.n1, b.z1),
    ];
    let quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    let mut out = Vec::new();
    for [p, q, r, s] in quads {
        for [i, j, k] in [[p, q, r], [p, r, s]] {
            for idx in [i, j, k] {
                out.extend_from_slice(&c[idx]);
            }
        }
    }
    out
}

/// holeRays: the wall triangles each of the five rays through the opening's box crosses (0 where a hole lets it through).
pub fn hole_rays(t: &[f64], frame: &WallFrame, b: &WallBox) -> Vec<f64> {
    let [start, u, n] = [frame.start, frame.u, frame.n];
    let thickness = frame.thickness;
    RAYS.iter()
        .map(|&[fa, fz]| {
            let a = b.a0 + (b.a1 - b.a0) * fa;
            let z = b.z0 + (b.z1 - b.z0) * fz;
            let o = [start[0] + u[0] * a - n[0] * 2.0 * thickness, start[1] + u[1] * a - n[1] * 2.0 * thickness, z];
            crossings(t, o, [n[0], n[1], 0.0], 4.0 * thickness) as f64
        })
        .collect()
}

/// crossings: how many triangles a ray from `o` along `d` crosses between 0 and `tmax` (Moller-Trumbore).
fn crossings(t: &[f64], o: Vec3, d: Vec3, tmax: f64) -> u32 {
    let mut count = 0;
    let mut k = 0;
    while k + 8 < t.len() {
        let e1 = [t[k + 3] - t[k], t[k + 4] - t[k + 1], t[k + 5] - t[k + 2]];
        let e2 = [t[k + 6] - t[k], t[k + 7] - t[k + 1], t[k + 8] - t[k + 2]];
        let p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
        let det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
        if det.abs() < 1e-12 {
            k += 9;
            continue;
        }
        let s = [o[0] - t[k], o[1] - t[k + 1], o[2] - t[k + 2]];
        let uu = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
        if uu < 0.0 || uu > 1.0 {
            k += 9;
            continue;
        }
        let q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
        let v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
        if v < 0.0 || uu + v > 1.0 {
            k += 9;
            continue;
        }
        let tt = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
        if tt > 1e-6 && tt < tmax {
            count += 1;
        }
        k += 9;
    }
    count
}

fn vec3_of(v: &Value) -> Vec3 {
    let n = nums_of(v);
    [at_or(&n, 0, f64::NAN), at_or(&n, 1, f64::NAN), at_or(&n, 2, f64::NAN)]
}

fn frame_of(v: &Value) -> WallFrame {
    let start = nums_of(v.get("start"));
    let u = nums_of(v.get("u"));
    let n = nums_of(v.get("n"));
    WallFrame {
        start: [at_or(&start, 0, f64::NAN), at_or(&start, 1, f64::NAN)],
        u: [at_or(&u, 0, f64::NAN), at_or(&u, 1, f64::NAN)],
        n: [at_or(&n, 0, f64::NAN), at_or(&n, 1, f64::NAN)],
        len: num_of(v.get("len")),
        thickness: num_of(v.get("thickness")),
    }
}

fn box_of(v: &Value) -> WallBox {
    WallBox {
        a0: num_of(v.get("a0")),
        a1: num_of(v.get("a1")),
        n0: num_of(v.get("n0")),
        n1: num_of(v.get("n1")),
        z0: num_of(v.get("z0")),
        z1: num_of(v.get("z1")),
    }
}

pub fn wall_frame_value(f: &WallFrame) -> Value {
    Obj::new()
        .set("start", vec![f.start[0], f.start[1]])
        .set("u", vec![f.u[0], f.u[1]])
        .set("n", vec![f.n[0], f.n[1]])
        .set("len", f.len)
        .set("thickness", f.thickness)
        .into()
}

pub fn box_value(b: &WallBox) -> Value {
    Obj::new().set("a0", b.a0).set("a1", b.a1).set("n0", b.n0).set("n1", b.n1).set("z0", b.z0).set("z1", b.z1).into()
}

/// The faces of a Value list, each as its numbers.
pub fn faces_of(v: &Value) -> Vec<Vec<f64>> {
    match v {
        Value::Arr(items) => items.iter().map(nums_of).collect(),
        _ => Vec::new(),
    }
}

/// The probes of the hole helpers, by their names (the module's operations from 54).
pub fn probe_wall_frame_of(e: &Value) -> Value {
    wall_frame_of(e).as_ref().map_or(Value::Null, wall_frame_value)
}

pub fn probe_opening_box_in(frame: &Value, faces: &Value) -> Value {
    opening_box_in(&frame_of(frame), &faces_of(faces)).as_ref().map_or(Value::Null, box_value)
}

pub fn probe_outline_in(frame: &Value, o: &Value) -> Value {
    let corners: Vec<Vec3> = match o.get("corners") {
        Value::Arr(items) => items.iter().map(vec3_of).collect(),
        _ => Vec::new(),
    };
    box_value(&outline_in(&frame_of(frame), &corners))
}

pub fn probe_box_triangles(frame: &Value, b: &Value) -> Value {
    Value::Nums(box_triangles(&frame_of(frame), &box_of(b)))
}

pub fn probe_hole_rays(t: &Value, frame: &Value, b: &Value) -> Value {
    Value::Nums(hole_rays(&nums_of(t), &frame_of(frame), &box_of(b)))
}

/// Ids of a Value list (the census ids), as the family readers take them.
pub fn ids_of(v: &Value) -> Ids {
    Ids::from_value(v)
}
