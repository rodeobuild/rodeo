//! functions.ts in Rust, step for step (slice F2a): GDL's built-in functions (ABS, STR, REQUEST, IND…), truthy, copy_value,
//! and the seeded random (RND, seed_random) drawn exactly as the TypeScript draws. Each function takes the interpreter's
//! `Rt` and its argument expressions (some fill out-arguments, REQUEST and SPLIT; some read a bare word as a keyword).
//! Angles are degrees, as in GDL. The fixes the TypeScript got in this slice (MIN and MAX reduce, STR's width capped at
//! MAX_FORMAT_WIDTH) are made here too.

use super::ast::Expr;
use super::runtime::{new_array, num, num_text, str_of, text, AttrKind, GdlArray, GdlDict, Rt, Units, Value};
use crate::jsx;
use rodeo_format::js;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

/// The widest a formatted number is padded to (functions.ts's MAX_FORMAT_WIDTH).
pub const MAX_FORMAT_WIDTH: f64 = 65536.0;

/// The host's answers to REQUEST: the outputs and the input of one request, as functions.ts's RequestIo.
pub trait RequestIo {
    /// fills the out-arguments in order; a None leaves that one as it is
    fn outs(&mut self, values: &[Option<Value>]);
    /// the i-th argument after the request's name and input (the request's own inputs), read when the host asks
    fn input(&mut self, i: usize) -> Value;
}

/// The host's answer to a REQUEST, or None to fall back to the built-in table.
pub trait RequestHost {
    fn answer(&self, name: &[u16], arg: &Value, io: &mut dyn RequestIo) -> Option<f64>;
}

/// A library part's parameter with its value, for LIBRARYGLOBAL.
pub struct Param {
    pub name: Units,
    pub value: Value,
}

/// What a function needs beyond the Runtime: the part's globals, the host's REQUEST answers and the parameters of a library
/// part. `globals` is read by the interpreter, not by a function.
pub struct FnEnv<'a> {
    pub globals: &'a HashMap<Units, Value>,
    pub request: Option<&'a dyn RequestHost>,
    /// a library part's parameters with their defaults, for LIBRARYGLOBAL (None when the part isn't known)
    pub params: Option<&'a dyn Fn(&[u16]) -> Option<Vec<Param>>>,
}

/// GDL's truth: a number is true unless 0 (or NaN), a string unless empty; arrays and dictionaries are true.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// A copy of a value for assignment: arrays and dictionaries are copied member by member, so a copy never shares storage.
pub fn copy_value(v: &Value) -> Value {
    match v {
        Value::Num(_) | Value::Str(_) => v.clone(),
        Value::Arr(a) => {
            let a = a.borrow();
            let data: Vec<Value> = a.data.iter().map(copy_value).collect();
            Value::Arr(Rc::new(RefCell::new(GdlArray { rows: a.rows, cols: a.cols, data, dynamic: a.dynamic })))
        }
        Value::Dict(d) => {
            let d = d.borrow();
            let mut out = GdlDict::default();
            for (k, x) in d.map.entries() {
                out.map.set(k.clone(), copy_value(x));
            }
            Value::Dict(Rc::new(RefCell::new(out)))
        }
    }
}

/// A numeric result, with NaN and infinities given as 0.
fn finite(x: f64) -> f64 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

const D: f64 = std::f64::consts::PI / 180.0;

/// Stores a value into an out-argument when the argument is a variable, an element or a member; others are left alone.
fn store(rt: &mut dyn Rt, e: Option<&Expr>, v: Value) {
    if let Some(Expr::Ref(lv)) = e {
        rt.assign(lv, v);
    }
}

fn arg_num(rt: &mut dyn Rt, args: &[Expr], i: usize, dflt: f64) -> f64 {
    if i < args.len() {
        rt.number(&args[i])
    } else {
        dflt
    }
}

fn arg_str(rt: &mut dyn Rt, args: &[Expr], i: usize) -> Units {
    if i < args.len() {
        rt.string(&args[i])
    } else {
        Vec::new()
    }
}

/// A number with its width (padded on the left) and fraction digits, as STR gives it.
fn format_number(x: f64, width: Option<f64>, precision: Option<f64>, zero_pad: bool) -> Units {
    let mut s: Units = match precision {
        None => jsx::ascii(&num_text(x)),
        Some(p) => {
            // toFixed(min(20, max(0, round(p)))): a NaN digit count is 0
            let r = js::round(p);
            let digits = if r.is_nan() { 0.0 } else { js::min(20.0, js::max(0.0, r)) };
            jsx::ascii(&js::to_fixed(x, digits as u32))
        }
    };
    if let Some(w) = width {
        if (s.len() as f64) < w {
            let target = js::min(MAX_FORMAT_WIDTH, js::round(w)) as usize;
            if target > s.len() {
                let fill = if zero_pad { b'0' as u16 } else { b' ' as u16 };
                let mut padded = vec![fill; target - s.len()];
                padded.append(&mut s);
                s = padded;
            }
        }
    }
    s
}

/// The requests the host need not answer: sensible defaults for an ArchiCAD session with nothing selected.
/// (name, the value, the out-arguments)
const BUILTIN_REQUESTS: &[(&str, f64, &[Lit])] = &[
    ("NAME_OF_PROGRAM", 1.0, &[Lit::S("ArchiCAD")]),
    ("PROGRAM_VERSION", 2700.0, &[]),
    ("ARCHICAD_VERSION", 2700.0, &[]),
    ("NAME_OF_LISTED", 1.0, &[Lit::S("")]),
    ("STORY", 0.0, &[]),
    ("HOME_STORY", 0.0, &[]),
    ("WINDOW_DOOR_SHOW_DIM", 0.0, &[]),
    ("CONSTR_FILLS_DISPLAY", 6.0, &[]),
    ("VIEW_ROTANGLE", 0.0, &[]),
    ("HEIGHT_OF_STYLE", 0.1, &[]),
    ("NAME_OF_MATERIAL", 1.0, &[Lit::S("")]),
    ("NAME_OF_FILL", 1.0, &[Lit::S("")]),
    ("LINETYPE_NAME", 1.0, &[Lit::S("")]),
    ("PEN_OF_RGB", 1.0, &[]),
    ("RGB_OF_MATERIAL", 1.0, &[Lit::N(0.0), Lit::N(0.0), Lit::N(0.0)]),
    ("ASSOCLP_PARVALUE", 0.0, &[]),
    ("ASSOCLP_NAME", 1.0, &[Lit::S("")]),
    ("ZONE_RELATIONS", 0.0, &[]),
    ("MATCHING_PROPERTIES", 0.0, &[]),
    ("NAME_OF_PLAN", 1.0, &[Lit::S("")]),
    ("NAME_OF_MAIN", 1.0, &[Lit::S("")]),
    ("MODEL_VIEW_OPTION", 0.0, &[]),
    // the project's unit formats, as STR takes them: metric, two decimals
    ("AREA_DIMENSION", 1.0, &[Lit::S("%.2sqm")]),
    ("CALC_AREA_UNIT", 1.0, &[Lit::S("%.2sqm")]),
    ("CALC_LENGTH_UNIT", 1.0, &[Lit::S("%.2m")]),
    ("CALC_VOLUME_UNIT", 1.0, &[Lit::S("%.2cum")]),
    ("LINEAR_DIMENSION", 1.0, &[Lit::S("%.2m")]),
    ("LEVEL_DIMENSION", 1.0, &[Lit::S("%.2m")]),
];

#[derive(Clone, Copy)]
enum Lit {
    N(f64),
    S(&'static str),
}

fn lit_value(l: &Lit) -> Value {
    match l {
        Lit::N(n) => Value::Num(*n),
        Lit::S(s) => text(jsx::ascii(s)),
    }
}

/// REQUEST(name, arg, outs…): the host answers first; then the built-in table; anything else is 0 with a warning.
fn request(rt: &mut dyn Rt, args: &[Expr], env: &FnEnv) -> Value {
    let name = arg_str(rt, args, 0);
    // The second argument is the input, and the rest are the out-arguments. A lone second argument that is a variable is
    // taken as an out-argument, as in REQUEST("Name_of_program", n).
    let lone = args.len() == 2 && matches!(args[1], Expr::Ref(_));
    let arg = if args.len() >= 2 && !lone { rt.value(&args[1]) } else { Value::Num(0.0) };
    let outs_exprs: &[Expr] = if lone {
        &args[1..2]
    } else if args.len() > 2 {
        &args[2..]
    } else {
        &[]
    };
    let mut io = ReqIo { rt, outs: outs_exprs };
    // TEXTBLOCK_INFO (block; out width, height): the size of a text block the part defined, in mm on paper
    if jsx::is_ascii(&jsx::to_upper(&name), "TEXTBLOCK_INFO") {
        let key = jsx::to_upper(&str_of(&arg));
        let size = io.rt.rt().plan.text_blocks.get(&key).copied();
        if let Some(size) = size {
            io.outs(&[Some(Value::Num(size.width)), Some(Value::Num(size.height))]);
            return Value::Num(2.0);
        }
    }
    if let Some(host) = env.request {
        if let Some(answer) = host.answer(&name, &arg, &mut io) {
            return Value::Num(answer);
        }
    }
    let upper = jsx::to_upper(&name);
    if let Some((_, value, outs)) = BUILTIN_REQUESTS.iter().find(|(k, _, _)| jsx::is_ascii(&upper, k)) {
        io.outs(&outs.iter().map(|l| Some(lit_value(l))).collect::<Vec<_>>());
        return Value::Num(*value);
    }
    let mut what = jsx::ascii("request ");
    what.extend_from_slice(&name);
    io.rt.warn(&what);
    Value::Num(0.0)
}

/// The REQUEST's out-arguments and inputs, as the interpreter's expressions give them.
struct ReqIo<'a> {
    rt: &'a mut dyn Rt,
    outs: &'a [Expr],
}

impl RequestIo for ReqIo<'_> {
    fn outs(&mut self, values: &[Option<Value>]) {
        for (i, e) in self.outs.iter().enumerate() {
            if let Some(Some(v)) = values.get(i) {
                store(self.rt, Some(e), v.clone());
            }
        }
    }
    fn input(&mut self, i: usize) -> Value {
        if i < self.outs.len() {
            self.rt.value(&self.outs[i])
        } else {
            Value::Num(0.0)
        }
    }
}

/// SPLIT(text, separator, outs…): fills the out-arguments with the pieces (or a dynamic array with them) and returns their count.
fn split(rt: &mut dyn Rt, args: &[Expr]) -> Value {
    let text_u = arg_str(rt, args, 0);
    let sep = arg_str(rt, args, 1);
    let pieces: Vec<Units> = if sep.is_empty() { jsx::code_points(&text_u) } else { jsx::split_str(&text_u, &sep) };
    let outs = if args.len() > 2 { &args[2..] } else { &[] };
    // A lone array variable takes all the pieces as its elements, the way GDL fills an array argument.
    if outs.len() == 1 {
        if let Expr::Ref(lv) = &outs[0] {
            if lv.path.is_empty() {
                let cur = rt.value(&outs[0]);
                if let Value::Arr(a) = &cur {
                    let dynamic = a.borrow().dynamic;
                    let n = pieces.len();
                    let arr = new_array(pieces.into_iter().map(text).collect(), dynamic);
                    rt.assign(lv, arr);
                    return Value::Num(n as f64);
                }
            }
        }
    }
    for (i, e) in outs.iter().enumerate() {
        let v = if i < pieces.len() { pieces[i].clone() } else { Vec::new() };
        store(rt, Some(e), text(v));
    }
    Value::Num(pieces.len() as f64)
}

/// VARDIM1/VARDIM2: the sizes of an array's rows and columns; 0 for anything that is not an array.
fn var_dim(rt: &mut dyn Rt, args: &[Expr], which: u8) -> Value {
    if args.is_empty() {
        return Value::Num(0.0);
    }
    let v = rt.value(&args[0]);
    let Value::Arr(a) = &v else { return Value::Num(0.0) };
    let a = a.borrow();
    Value::Num(if which == 1 {
        if a.cols > 0.0 {
            a.rows
        } else {
            a.data.len() as f64
        }
    } else {
        a.cols
    })
}

/// The function's name without its {n} version suffix: the last `{...}` when nothing after the previous `}` but it.
pub fn strip_version(name: &str) -> &str {
    if !name.ends_with('}') {
        return name;
    }
    let body = &name[..name.len() - 1];
    let start = body.rfind('}').map_or(0, |i| i + 1);
    match body[start..].find('{') {
        Some(p) => &name[..start + p],
        None => name,
    }
}

/// The names the table has, as functions.ts registers them (a version's own name where it has one).
const NAMES: &[&str] = &[
    "ABS", "CEIL", "INT", "FRA", "ROUND_INT", "SGN", "SQR", "EXP", "LOG", "LGT", "SIN", "COS", "TAN", "ASN", "ACS", "ATN", "PI", "RND",
    "MIN", "MAX", "BITTEST", "BITSET", "STR", "STR{2}", "STRLEN", "_", "STRSTR", "STRSUB", "STRTOLOWER", "STRTOUPPER", "SPLIT", "STW",
    "VARDIM1", "VARDIM2", "VARTYPE", "HASKEY", "NTR", "NSP", "GET", "USE", "IND", "REQUEST", "REQUEST{2}", "LIBRARYGLOBAL",
    "APPLICATION_QUERY", "REFERENCE_COLLISION_DETECTION", "PARVALUE_DESCRIPTION",
];

/// Calls a built-in function by name; None when there is none. The name is looked up as given, then without its version.
pub fn call_function(name: &str, rt: &mut dyn Rt, args: &[Expr], env: &FnEnv) -> Option<Value> {
    let key = if NAMES.contains(&name) { name } else { strip_version(name) };
    // the group functions (cuts.rs) come first: they are the names the cut module owns
    if let Some(v) = super::cuts::group_function(key, rt, args) {
        return Some(v);
    }
    Some(match key {
        "ABS" => math_one(rt, args, |x| x.abs()),
        "CEIL" => math_one(rt, args, |x| x.ceil()),
        // INT takes the floor, so INT(-1.23) is -2, as the reference gives it.
        "INT" => math_one(rt, args, |x| x.floor()),
        "FRA" => math_one(rt, args, |x| x - x.floor()),
        "ROUND_INT" => math_one(rt, args, js::round),
        "SGN" => math_one(rt, args, js::sign),
        "SQR" => math_one(rt, args, |x| x.sqrt()),
        "EXP" => math_one(rt, args, js::exp),
        "LOG" => math_one(rt, args, js::log),
        "LGT" => math_one(rt, args, js::log10),
        "SIN" => math_one(rt, args, |x| js::sin(x * D)),
        "COS" => math_one(rt, args, |x| js::cos(x * D)),
        "TAN" => math_one(rt, args, |x| js::tan(x * D)),
        "ASN" => math_one(rt, args, |x| js::asin(x) / D),
        "ACS" => math_one(rt, args, |x| js::acos(x) / D),
        "ATN" => math_one(rt, args, |x| js::atan(x) / D),
        "PI" => Value::Num(std::f64::consts::PI),
        "RND" => {
            // the draw comes before the argument, as `random() * argNum(...)` evaluates
            let r = random();
            Value::Num(r * arg_num(rt, args, 0, 0.0))
        }
        "MIN" | "MAX" => {
            let xs = rt.numbers(args, 0);
            if xs.is_empty() {
                Value::Num(0.0)
            } else if key == "MIN" {
                Value::Num(xs[1..].iter().fold(xs[0], |a, &b| js::min(a, b)))
            } else {
                Value::Num(xs[1..].iter().fold(xs[0], |a, &b| js::max(a, b)))
            }
        }
        // Bits are counted from 0 (the reference's examples do not settle the numbering).
        "BITTEST" => {
            let a = js::to_int32(arg_num(rt, args, 0, 0.0).floor());
            let b = js::to_uint32(arg_num(rt, args, 1, 0.0).floor()) & 31;
            Value::Num(if (a >> b) & 1 == 1 { 1.0 } else { 0.0 })
        }
        "BITSET" => {
            let x = arg_num(rt, args, 0, 0.0).floor();
            let bit = 1i32.wrapping_shl(js::to_uint32(arg_num(rt, args, 1, 0.0).floor()) & 31);
            // the third argument picks the bit's value: 0 clears it, anything else (the default) sets it
            let on = args.len() < 3 || arg_num(rt, args, 2, 0.0) != 0.0;
            let x = js::to_int32(x);
            Value::Num(if on { (x | bit) as f64 } else { (x & !bit) as f64 })
        }
        "STR" | "STR{2}" => str_fn(rt, args),
        "STRLEN" => Value::Num(arg_str(rt, args, 0).len() as f64),
        // a text of the part that Archicad 29 shows in the user's language; here it is the text as the script has it
        "_" => match args.first() {
            Some(a) => rt.value(a),
            None => text(Vec::new()),
        },
        "STRSTR" => {
            let t = arg_str(rt, args, 0);
            let sub = arg_str(rt, args, 1);
            // the third argument is 1 for a case-insensitive search, and 0 or unset for a case-sensitive one
            let ci = args.len() >= 3 && arg_num(rt, args, 2, 0.0) != 0.0;
            let at = if ci { jsx::index_of(&jsx::to_lower(&t), &jsx::to_lower(&sub)) } else { jsx::index_of(&t, &sub) };
            Value::Num(if at < 0.0 { 0.0 } else { at + 1.0 })
        }
        "STRSUB" => {
            let t = arg_str(rt, args, 0);
            let start = js::max(1.0, arg_num(rt, args, 1, 1.0).floor());
            let len = if args.len() >= 3 { js::max(0.0, arg_num(rt, args, 2, 0.0).floor()) } else { t.len() as f64 };
            text(jsx::substr(&t, start - 1.0, len))
        }
        "STRTOLOWER" => text(jsx::to_lower(&arg_str(rt, args, 0))),
        "STRTOUPPER" => text(jsx::to_upper(&arg_str(rt, args, 0))),
        "SPLIT" => split(rt, args),
        // STW: the width of a text in metres, approximated as 0.6 of the height per character, at the 0.1 m height.
        "STW" => Value::Num(arg_str(rt, args, 0).len() as f64 * 0.6 * 0.1),
        "VARDIM1" => var_dim(rt, args, 1),
        "VARDIM2" => var_dim(rt, args, 2),
        // VARTYPE: 1 for a number, 2 for a string, 3 for an array, 4 for a dictionary (no argument is the number 0).
        "VARTYPE" => {
            let v = if args.is_empty() { Value::Num(0.0) } else { rt.value(&args[0]) };
            Value::Num(match v {
                Value::Num(_) => 1.0,
                Value::Str(_) => 2.0,
                Value::Arr(_) => 3.0,
                Value::Dict(_) => 4.0,
            })
        }
        // HASKEY(dictionary.key): whether the key is there; or the dictionary, then the key as text.
        "HASKEY" if args.len() == 1 => Value::Num(if rt.has(&args[0]) { 1.0 } else { 0.0 }),
        "HASKEY" => {
            let v = if args.is_empty() { Value::Num(0.0) } else { rt.value(&args[0]) };
            match v {
                Value::Dict(d) if args.len() >= 2 => {
                    let k = jsx::to_upper(&arg_str(rt, args, 1));
                    Value::Num(if d.borrow().map.has(&k) { 1.0 } else { 0.0 })
                }
                _ => Value::Num(0.0),
            }
        }
        "NTR" => Value::Num(rt.rt().space.ntr()),
        // NSP: how many values the PUT buffer holds.
        "NSP" => Value::Num(rt.rt().buffer.len() as f64),
        // GET(n) and USE(n): the first n values of the PUT buffer, as an array an argument list spreads. GET takes them out.
        "GET" => buffered(rt, args, true),
        "USE" => buffered(rt, args, false),
        "IND" => ind(rt, args),
        "REQUEST" | "REQUEST{2}" => request(rt, args, env),
        "LIBRARYGLOBAL" => {
            // the host's parameters are read (and the first argument evaluated) only when there is a resolver
            let params = match env.params {
                Some(f) => {
                    let part = arg_str(rt, args, 0);
                    f(&part)
                }
                None => None,
            };
            let name = jsx::to_lower(&arg_str(rt, args, 1));
            match params.and_then(|ps| ps.into_iter().find(|p| jsx::to_lower(&p.name) == name)) {
                None => Value::Num(0.0),
                Some(p) => {
                    store(rt, args.get(2), p.value);
                    Value::Num(1.0)
                }
            }
        }
        "APPLICATION_QUERY" | "REFERENCE_COLLISION_DETECTION" => Value::Num(0.0),
        "PARVALUE_DESCRIPTION" => text(Vec::new()),
        _ => return None,
    })
}

fn math_one(rt: &mut dyn Rt, args: &[Expr], f: impl Fn(f64) -> f64) -> Value {
    let x = arg_num(rt, args, 0, 0.0);
    Value::Num(finite(f(x)))
}

/// STR(x), STR(x, width, precision), and STR("%…", x) with a format whose conversion letters are read past.
fn str_fn(rt: &mut dyn Rt, args: &[Expr]) -> Value {
    if args.is_empty() {
        return text(Vec::new());
    }
    let first = rt.value(&args[0]);
    if let Value::Str(f) = &first {
        if f.first() == Some(&(b'%' as u16)) && args.len() >= 2 {
            let v = rt.value(&args[1]);
            if let Value::Str(_) = v {
                return v;
            }
            let (zero, width, precision) = parse_format(f);
            return text(format_number(num(&v), width, precision, zero));
        }
        return first.clone();
    }
    let width = if args.len() >= 2 { Some(rt.number(&args[1])) } else { None };
    let precision = if args.len() >= 3 { Some(rt.number(&args[2])) } else { None };
    text(format_number(num(&first), width, precision, false))
}

/// The /^%(0?)(\d*)(?:\.(\d*))?/ of a format: whether it pads with zeros, its width and its precision (None where absent).
fn parse_format(f: &[u16]) -> (bool, Option<f64>, Option<f64>) {
    let digit = |c: u16| (b'0' as u16..=b'9' as u16).contains(&c);
    let mut i = 1;
    let zero = f.get(i) == Some(&(b'0' as u16));
    if zero {
        i += 1;
    }
    let w_start = i;
    while i < f.len() && digit(f[i]) {
        i += 1;
    }
    let width = if i > w_start { Some(js::to_number(&String::from_utf16_lossy(&f[w_start..i]))) } else { None };
    let precision = if f.get(i) == Some(&(b'.' as u16)) {
        i += 1;
        let p_start = i;
        while i < f.len() && digit(f[i]) {
            i += 1;
        }
        Some(if i > p_start { js::to_number(&String::from_utf16_lossy(&f[p_start..i])) } else { 0.0 })
    } else {
        None
    };
    (zero, width, precision)
}

/// IND(kind, name): the attribute's index by its kind keyword and name; a texture is one the part's scripts defined.
fn ind(rt: &mut dyn Rt, args: &[Expr]) -> Value {
    let kind_word = if args.is_empty() {
        Vec::new()
    } else {
        let k = match rt.keyword(&args[0]) {
            Some(k) => k,
            None => rt.string(&args[0]),
        };
        jsx::to_upper(&k)
    };
    let name = if args.len() >= 2 { rt.string(&args[1]) } else { Vec::new() };
    let kind = [
        ("MATERIAL", AttrKind::Material),
        ("TEXTURE", AttrKind::Texture),
        ("FILL", AttrKind::Fill),
        ("LINE_TYPE", AttrKind::LineType),
        ("STYLE", AttrKind::Style),
        ("PEN", AttrKind::Pen),
        ("PROFILE", AttrKind::Profile),
        ("BUILDING_MATERIAL", AttrKind::BuildingMaterial),
    ]
    .iter()
    .find(|(k, _)| jsx::is_ascii(&kind_word, k))
    .map(|(_, kind)| *kind);
    match kind {
        Some(kind) => Value::Num(rt.attribute_index(kind, &name)),
        None => Value::Num(0.0),
    }
}

/// GET(n) and USE(n): the first n values of the PUT buffer (one value is the value itself).
fn buffered(rt: &mut dyn Rt, args: &[Expr], take: bool) -> Value {
    // the length is read before the argument is evaluated, as the TypeScript's Math.min reads it
    let len = rt.rt().buffer.len() as f64;
    let want = arg_num(rt, args, 0, len).floor();
    // NaN takes none, as splice(0, NaN) and slice(0, NaN) do
    let n = if want.is_nan() { 0.0 } else { js::max(0.0, js::min(len, want)) };
    let buf = &mut rt.rt().buffer;
    let n = (n as usize).min(buf.len());
    let data: Vec<Value> = if take { buf.drain(0..n).collect() } else { buf[0..n].to_vec() };
    if data.len() == 1 {
        return data.into_iter().next().unwrap_or(Value::Num(0.0));
    }
    new_array(data, true)
}

thread_local! {
    // RND draws from a generator seeded per run (seed_random): the module-level state of functions.ts.
    static RNG_STATE: Cell<u32> = const { Cell::new(0x9e37_79b9) };
    static RNG_DRAWS: Cell<u64> = const { Cell::new(0) };
}

/// How many numbers RND has drawn so far.
pub fn random_draws() -> f64 {
    RNG_DRAWS.with(|d| d.get() as f64)
}

/// Seeds RND from a string (a part's GUID and drawing): FNV-1a over the UTF-16 units.
pub fn seed_random(seed: &[u16]) {
    let mut h: u32 = 2166136261;
    for &c in seed {
        h = (h ^ c as u32).wrapping_mul(16777619);
    }
    RNG_STATE.with(|s| s.set(if h == 0 { 1 } else { h }));
}

/// The next number in [0, 1) (mulberry32).
fn random() -> f64 {
    RNG_DRAWS.with(|d| d.set(d.get() + 1));
    RNG_STATE.with(|s| {
        let state = s.get().wrapping_add(0x6d2b_79f5);
        s.set(state);
        let mut t = state;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    })
}
