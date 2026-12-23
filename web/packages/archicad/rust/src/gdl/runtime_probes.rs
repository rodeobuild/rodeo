//! The probes of the runtime slice (F2a), operations 302 to 312, for src/archicadGdlRuntimeWasm.check.ts: each takes a list of
//! cases and gives the TypeScript's answer for each, in the tree form the check decodes back. 302 the matrices; 303 Space's
//! operations (push, DEL n, DEL n, begin, DEL TOP, base, restore, snapshot and reset) after each step; 304 arcSegments;
//! 305 Model3 bodies; 306 Plan2 points and turns; 307 PartMaterials; 308 every built-in function on literal arguments
//! (its value, the warnings it raised, the variables it left); 309 truthy, copyValue, num and str; 310 the seeded RND;
//! 311 contourPoints; 312 the attribute REQUESTs (attribute_requests.rs) over an attributes object.
//! The interpreter's own variables are not in this slice: a probe's variables are the ones a case names (Literal below).

use super::ast::{Expr, LValue, UnOp};
use super::attribute_requests::{attribute_requests, contour_points, Arc, Attributes, Contour, Point};
use super::functions::{call_function, copy_value, random_draws, seed_random, truthy, FnEnv, RequestIo};
use super::runtime::{
    apply, apply_dir, arc_segments, det, mul, num, rotation_axis, rotation_x, rotation_y, rotation_z, scaling,
    str_of, text, translation, DefinedMaterial, DrawState, Face, GdlArray, GdlDict, LocalFace, Rt, Runtime, ScriptKind,
    Space, Units, Value, IDENTITY,
};
use crate::jsx;
use rodeo_format::js;
use rodeo_format::Value as Tree;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// The numbers of a tree list (a plain number[] crosses packed, an array of numbers as its items).
fn nums(t: &Tree) -> Vec<f64> {
    match t {
        Tree::Nums(v) | Tree::F64s(v) => v.clone(),
        Tree::Arr(items) => items.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

/// The items of a list: an array's items, or a packed number[]'s numbers as trees.
fn items(t: &Tree) -> Vec<Tree> {
    match t {
        Tree::Arr(v) => v.clone(),
        Tree::Nums(v) | Tree::F64s(v) => v.iter().map(|&x| Tree::Num(x)).collect(),
        _ => Vec::new(),
    }
}

fn units_of(t: &Tree) -> Units {
    match t {
        Tree::Str(s) => jsx::ascii(s),
        Tree::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// A JavaScript flag: a boolean as it is, a number by its being other than 0.
fn bool_num(t: &Tree) -> bool {
    match t {
        Tree::Bool(b) => *b,
        _ => t.as_f64().unwrap_or(0.0) != 0.0,
    }
}

/// The tree form of a GDL value, as the check's TypeScript builds it (an array {kind, rows, cols, data, dynamic}, a dict
/// {kind, map}); a string as the tree holds a JavaScript string.
pub fn to_tree(v: &Value) -> Tree {
    match v {
        Value::Num(n) => Tree::Num(*n),
        Value::Str(s) => js::string_from_utf16(s),
        Value::Arr(a) => {
            let a = a.borrow();
            Tree::Obj(vec![
                ("kind".into(), Tree::Str("array".into())),
                ("rows".into(), Tree::Num(a.rows)),
                ("cols".into(), Tree::Num(a.cols)),
                ("data".into(), Tree::Arr(a.data.iter().map(to_tree).collect())),
                ("dynamic".into(), Tree::Bool(a.dynamic)),
            ])
        }
        Value::Dict(d) => {
            let d = d.borrow();
            let pairs = d.map.entries().map(|(k, x)| (js::string_from_utf16(k), to_tree(x))).collect();
            Tree::Obj(vec![("kind".into(), Tree::Str("dict".into())), ("map".into(), Tree::Map(pairs))])
        }
    }
}

/// A GDL value from its tree form (the inverse of to_tree); anything else reads as 0.
pub fn from_tree(t: &Tree) -> Value {
    match t {
        Tree::Num(n) => Value::Num(*n),
        Tree::Str(_) | Tree::Str16(_) => text(units_of(t)),
        Tree::Obj(_) => match t.get("kind") {
            Tree::Str(k) if k == "array" => {
                let data: Vec<Value> = items(t.get("data")).iter().map(from_tree).collect();
                let a = GdlArray {
                    rows: t.get("rows").as_f64().unwrap_or(0.0),
                    cols: t.get("cols").as_f64().unwrap_or(0.0),
                    data,
                    dynamic: bool_num(t.get("dynamic")),
                };
                Value::Arr(Rc::new(RefCell::new(a)))
            }
            Tree::Str(k) if k == "dict" => {
                let mut d = GdlDict::default();
                if let Tree::Map(pairs) = t.get("map") {
                    for (k, v) in pairs {
                        d.map.set(units_of(k), from_tree(v));
                    }
                }
                Value::Dict(Rc::new(RefCell::new(d)))
            }
            _ => Value::Num(0.0),
        },
        _ => Value::Num(0.0),
    }
}

/// The tree a list of numbers is (a plain number[] as the TypeScript sends it).
fn nums_tree(v: &[f64]) -> Tree {
    Tree::Nums(v.to_vec())
}

// ---- the literal evaluator: a probe's arguments are literals and the variables its case names ---------------

/// The interpreter's side for a probe: the literal arguments, the variables a case names, and the warnings the built-ins
/// raise. The TypeScript's literal Runtime (the check) does the same, so the two warn and store alike.
pub struct Literal {
    rt: Runtime,
    pub vars: Vec<(String, Value)>,
    pub warnings: Vec<(Units, f64)>,
}

impl Literal {
    pub fn new(vars: Vec<(String, Value)>) -> Literal {
        Literal { rt: Runtime::new(ScriptKind::TwoD), vars, warnings: Vec::new() }
    }
}

impl Rt for Literal {
    fn rt(&mut self) -> &mut Runtime {
        &mut self.rt
    }
    fn value(&mut self, e: &Expr) -> Value {
        match e {
            Expr::Num(n) => Value::Num(*n),
            Expr::Str(u) => text((**u).clone()),
            Expr::Ref(lv) if lv.path.is_empty() => match self.vars.iter().find(|(n, _)| n.as_str() == &*lv.name) {
                Some((_, v)) => v.clone(),
                None => Value::Num(0.0),
            },
            Expr::Un(op, x) => {
                let v = self.value(x);
                match op {
                    UnOp::Minus => Value::Num(-num(&v)),
                    UnOp::Plus => Value::Num(num(&v)),
                    UnOp::Not => Value::Num(if truthy(&v) { 0.0 } else { 1.0 }),
                }
            }
            _ => Value::Num(0.0),
        }
    }
    fn assign(&mut self, target: &LValue, v: Value) {
        if !target.path.is_empty() {
            return;
        }
        let v = copy_value(&v);
        match self.vars.iter().position(|(n, _)| n.as_str() == &*target.name) {
            Some(i) => self.vars[i].1 = v,
            None => self.vars.push((target.name.to_string(), v)),
        }
    }
    fn attribute_index(&mut self, _kind: super::runtime::AttrKind, _name: &[u16]) -> f64 {
        0.0
    }
    fn warn(&mut self, what: &[u16]) {
        match self.warnings.iter().position(|(w, _)| w == what) {
            Some(i) => self.warnings[i].1 += 1.0,
            None => self.warnings.push((what.to_vec(), 1.0)),
        }
    }
    /// the probes run no budget: a charge is nothing here
    fn spend(&mut self, _n: f64) {}
    fn room(&mut self) -> f64 {
        f64::INFINITY
    }
    fn hand(&mut self, _why: &str) {}
}

/// A literal argument from its tree: a number, a string, a variable ({ref}) or a negated number ({neg}).
fn literal_arg(t: &Tree) -> Expr {
    match t {
        Tree::Num(n) => Expr::Num(*n),
        Tree::Str(_) | Tree::Str16(_) => Expr::Str(Box::new(units_of(t))),
        Tree::Obj(_) => {
            if let Tree::Str(name) = t.get("ref") {
                Expr::Ref(Box::new(LValue { name: name.as_str().into(), path: Vec::new().into_boxed_slice() }))
            } else {
                Expr::Un(UnOp::Minus, Box::new(Expr::Num(t.get("neg").as_f64().unwrap_or(0.0))))
            }
        }
        _ => Expr::Num(0.0),
    }
}

// ---- the probes ---------------------------------------------------------------------------------------

fn mat_of(v: &[f64]) -> super::runtime::Mat {
    let mut m = [0.0; 12];
    for (i, x) in m.iter_mut().enumerate() {
        *x = v.get(i).copied().unwrap_or(f64::NAN);
    }
    m
}

/// 302: the matrices. Each case: [op, numbers…]: 0 translation(x, y, z), 1 scaling, 2 rotationX(deg), 3 rotationY, 4 rotationZ,
/// 5 rotationAxis(x, y, z, deg), 6 mul(a, b), 7 apply(m, p…), 8 applyDir(m, p…), 9 det(m).
fn probe_matrices(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let v = nums(case);
                let a = &v[1.min(v.len())..];
                let at = |i: usize| a.get(i).copied().unwrap_or(f64::NAN);
                match v.first().copied().unwrap_or(-1.0) as i64 {
                    0 => nums_tree(&translation(at(0), at(1), at(2)).to_vec()),
                    1 => nums_tree(&scaling(at(0), at(1), at(2)).to_vec()),
                    2 => nums_tree(&rotation_x(at(0)).to_vec()),
                    3 => nums_tree(&rotation_y(at(0)).to_vec()),
                    4 => nums_tree(&rotation_z(at(0)).to_vec()),
                    5 => nums_tree(&rotation_axis(at(0), at(1), at(2), at(3)).to_vec()),
                    6 => nums_tree(&mul(&mat_of(&a[..12.min(a.len())]), &mat_of(a.get(12..).unwrap_or(&[]))).to_vec()),
                    7 => nums_tree(&apply(&mat_of(a), a.get(12..).unwrap_or(&[])).to_vec()),
                    8 => nums_tree(&apply_dir(&mat_of(a), a.get(12..).unwrap_or(&[])).to_vec()),
                    _ => Tree::Num(det(&mat_of(a))),
                }
            })
            .collect(),
    )
}

/// Applies a mat to a Space's ops and records what the TypeScript's Space shows after each step.
fn probe_space(input: &Tree) -> Tree {
    Tree::Arr(items(input).iter().map(space_run).collect())
}

/// One case of 303: a sequence of Space operations, its state after each step.
fn space_run(case: &Tree) -> Tree {
    let mut sp = Space::new(IDENTITY);
    let mut snap = None;
    let mut out = Vec::new();
    for op in items(case) {
        let v = nums(&op);
        let code = v.first().copied().unwrap_or(-1.0) as i64;
        let a = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
        match code {
            0 => sp.push(mat_of(&v[1.min(v.len())..])),
            1 => sp.del(a(1), None),
            2 => sp.del(a(1), Some(a(2))),
            3 => sp.del_top(),
            4 => sp.base = a(1).max(0.0) as usize,
            5 => sp.restore(a(1).max(0.0) as usize),
            6 => snap = Some(sp.snapshot()),
            _ => {
                if let Some(s) = &snap {
                    sp.reset(s);
                }
            }
        }
        let mut row = vec![sp.ntr(), sp.depth() as f64];
        row.extend_from_slice(&sp.current());
        out.push(nums_tree(&row));
    }
    Tree::Arr(out)
}

/// 304: arcSegments. Each case: [resol, tolerSet, toler, radiusSet, radiusMin, radiusMax, radius, angle].
fn probe_arc(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let v = nums(case);
                let a = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
                let state = DrawState {
                    resol: a(0),
                    toler: if a(1) != 0.0 { Some(a(2)) } else { None },
                    radius: if a(3) != 0.0 { Some((a(4), a(5))) } else { None },
                    ..super::runtime::default_state()
                };
                Tree::Num(arc_segments(&state, a(6), a(7)))
            })
            .collect(),
    )
}

/// 305: Model3. Each case: [matrices (12 numbers each, pushed in order), faces, closed]; a face is [material, points],
/// each point its numbers. Gives the bodies the case's faces make, with the coordinate stack applied.
fn probe_model(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let parts = items(case);
                let mut rt = Runtime::new(ScriptKind::ThreeD);
                for m in nums(parts.first().unwrap_or(&Tree::Undefined)).chunks(12) {
                    if m.len() == 12 {
                        rt.space.push(mat_of(m));
                    }
                }
                let faces: Vec<LocalFace> = items(parts.get(1).unwrap_or(&Tree::Undefined))
                    .iter()
                    .map(|f| {
                        let fi = items(f);
                        LocalFace {
                            material: fi.first().and_then(|m| m.as_f64()).unwrap_or(f64::NAN),
                            pts: fi.get(1).map(items).unwrap_or_default().iter().map(nums).collect(),
                        }
                    })
                    .collect();
                let closed = bool_num(parts.get(2).unwrap_or(&Tree::Undefined));
                rt.model.body(&rt.space, &faces, closed);
                Tree::Arr(rt.model.out.iter().map(body_tree).collect())
            })
            .collect(),
    )
}

fn body_tree(b: &super::runtime::Body) -> Tree {
    let faces = b
        .faces
        .iter()
        .map(|f: &Face| {
            Tree::Obj(vec![
                ("pts".into(), Tree::Arr(f.pts.iter().map(|p| nums_tree(p)).collect())),
                ("material".into(), Tree::Num(f.material)),
            ])
        })
        .collect();
    Tree::Obj(vec![("faces".into(), Tree::Arr(faces)), ("closed".into(), Tree::Bool(b.closed))])
}

/// 306: Plan2. Each case: [matrices, ops]; an op is [0, x, y] for at (gives the point) or [1] for turn (angle, mirrored, scale).
fn probe_plan(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let parts = items(case);
                let mut sp = Space::new(IDENTITY);
                for m in nums(parts.first().unwrap_or(&Tree::Undefined)).chunks(12) {
                    if m.len() == 12 {
                        sp.push(mat_of(m));
                    }
                }
                let plan = super::runtime::Plan2::default();
                let mut out = Vec::new();
                for op in items(parts.get(1).unwrap_or(&Tree::Undefined)) {
                    let v = nums(&op);
                    if v.first().copied() == Some(0.0) {
                        let p = plan.at(&sp, v.get(1).copied().unwrap_or(f64::NAN), v.get(2).copied().unwrap_or(f64::NAN));
                        out.push(nums_tree(&p));
                    } else {
                        let (angle, mirrored, scale) = plan.turn(&sp);
                        out.push(nums_tree(&[angle, if mirrored { 1.0 } else { 0.0 }, scale]));
                    }
                }
                Tree::Arr(out)
            })
            .collect(),
    )
}

/// 307: PartMaterials. Each op: ["define", name, rgb, transparency, textured, cutOut], ["index", name], ["get", index],
/// ["defineTexture", name, mask], ["textureIndex", name], ["textureMask", index].
fn probe_materials(input: &Tree) -> Tree {
    Tree::Arr(items(input).iter().map(materials_run).collect())
}

/// One case of 307: a sequence of PartMaterials operations on fresh materials, the result of each.
fn materials_run(case: &Tree) -> Tree {
    let mut pm = super::runtime::PartMaterials::new();
    Tree::Arr(
        items(case)
            .iter()
            .map(|op| {
                let parts = items(op);
                let kind = units_of(parts.first().unwrap_or(&Tree::Undefined));
                let arg = |i: usize| parts.get(i).cloned().unwrap_or(Tree::Undefined);
                match String::from_utf16_lossy(&kind).as_str() {
                    "define" => {
                        let r = nums(&arg(2));
                        let m = DefinedMaterial {
                            rgb: [r.first().copied().unwrap_or(f64::NAN), r.get(1).copied().unwrap_or(f64::NAN), r.get(2).copied().unwrap_or(f64::NAN)],
                            transparency: arg(3).as_f64().unwrap_or(f64::NAN),
                            textured: bool_num(&arg(4)),
                            cut_out: bool_num(&arg(5)),
                            picture: None,
                        };
                        Tree::Num(pm.define(&units_of(&arg(1)), m))
                    }
                    "index" => pm.index(&units_of(&arg(1))).map_or(Tree::Undefined, Tree::Num),
                    "get" => match pm.get(arg(1).as_f64().unwrap_or(f64::NAN)) {
                        Some(m) => Tree::Obj(vec![
                            ("rgb".into(), nums_tree(&m.rgb)),
                            ("transparency".into(), Tree::Num(m.transparency)),
                            ("textured".into(), Tree::Bool(m.textured)),
                            ("cutOut".into(), Tree::Bool(m.cut_out)),
                        ]),
                        None => Tree::Undefined,
                    },
                    "defineTexture" => Tree::Num(pm.define_texture(&units_of(&arg(1)), arg(2).as_f64().unwrap_or(f64::NAN), None)),
                    "textureIndex" => pm.texture_index(&units_of(&arg(1))).map_or(Tree::Undefined, Tree::Num),
                    _ => pm.texture_mask(arg(1).as_f64().unwrap_or(f64::NAN)).map_or(Tree::Undefined, Tree::Num),
                }
            })
            .collect(),
    )
}

/// 308: the built-in functions on literal arguments. Each case: {name, args, vars: [[name, value]…]}; gives {value, warnings,
/// vars} as the call left them (value Undefined for a name there is no function of).
fn probe_functions(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let name = units_of(case.get("name"));
                let name = String::from_utf16_lossy(&name);
                // a seed, when the case has one, is given to RND before the call (each case's draws are its own)
                if matches!(case.get("seed"), Tree::Str(_) | Tree::Str16(_)) {
                    seed_random(&units_of(case.get("seed")));
                }
                let args: Vec<Expr> = items(case.get("args")).iter().map(literal_arg).collect();
                let vars: Vec<(String, Value)> = items(case.get("vars"))
                    .iter()
                    .map(|p| {
                        let kv = items(p);
                        (String::from_utf16_lossy(&units_of(kv.first().unwrap_or(&Tree::Undefined))), from_tree(kv.get(1).unwrap_or(&Tree::Undefined)))
                    })
                    .collect();
                let mut lit = Literal::new(vars);
                let env = FnEnv { globals: &HashMap::new(), request: None, params: None };
                let value = call_function(&name, &mut lit, &args, &env);
                Tree::Obj(vec![
                    ("value".into(), value.as_ref().map_or(Tree::Undefined, to_tree)),
                    (
                        "warnings".into(),
                        Tree::Arr(lit.warnings.iter().map(|(w, n)| Tree::Arr(vec![js::string_from_utf16(w), Tree::Num(*n)])).collect()),
                    ),
                    (
                        "vars".into(),
                        Tree::Arr(lit.vars.iter().map(|(n, v)| Tree::Arr(vec![js::string_from_utf16(&jsx::ascii(n)), to_tree(v)])).collect()),
                    ),
                ])
            })
            .collect(),
    )
}

/// 309: truthy, copyValue, num and str. Each case is a value: gives [truthy, copy, num, str].
fn probe_helpers(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let v = from_tree(case);
                Tree::Arr(vec![
                    Tree::Bool(truthy(&v)),
                    to_tree(&copy_value(&v)),
                    Tree::Num(num(&v)),
                    js::string_from_utf16(&str_of(&v)),
                ])
            })
            .collect(),
    )
}

/// 310: the seeded RND. Each case: [seed, n]: seeds RND with the string, draws n numbers with RND(1); gives them and the
/// number of draws they made.
fn probe_random(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let parts = items(case);
                seed_random(&units_of(parts.first().unwrap_or(&Tree::Undefined)));
                let n = parts.get(1).and_then(|t| t.as_f64()).unwrap_or(0.0).max(0.0) as usize;
                let before = random_draws();
                let mut lit = Literal::new(Vec::new());
                let env = FnEnv { globals: &HashMap::new(), request: None, params: None };
                let mut out = Vec::with_capacity(n + 1);
                for _ in 0..n {
                    let v = call_function("RND", &mut lit, &[Expr::Num(1.0)], &env);
                    out.push(match v {
                        Some(Value::Num(x)) => x,
                        _ => f64::NAN,
                    });
                }
                out.push(random_draws() - before);
                nums_tree(&out)
            })
            .collect(),
    )
}

/// 311: contourPoints. Each case: [points as x, y pairs, arcs as from, angle pairs]; gives the points, x and y pairs.
fn probe_contours(input: &Tree) -> Tree {
    Tree::Arr(
        items(input)
            .iter()
            .map(|case| {
                let parts = items(case);
                let pts = nums(parts.first().unwrap_or(&Tree::Undefined));
                let arcs = nums(parts.get(1).unwrap_or(&Tree::Undefined));
                let c = Contour {
                    points: pts.chunks(2).map(|p| Point { x: p[0], y: p.get(1).copied().unwrap_or(f64::NAN) }).collect(),
                    arcs: arcs.chunks(2).map(|a| Arc { from: a[0], angle: a.get(1).copied().unwrap_or(f64::NAN) }).collect(),
                };
                let mut out = Vec::new();
                for p in contour_points(&c) {
                    out.push(p.x);
                    out.push(p.y);
                }
                nums_tree(&out)
            })
            .collect(),
    )
}

/// 312: the attribute REQUESTs. Input: {attributes, cases: [{name, arg, inputs}…]}; each case gives {answer, outs} where
/// outs holds what the host gave each out-argument (Undefined where it gave none).
fn probe_requests(input: &Tree) -> Tree {
    let attrs = Attributes::from_tree(input.get("attributes"));
    let host = attribute_requests(attrs);
    let cases = items(input.get("cases"));
    Tree::Arr(
        cases
            .iter()
            .map(|case| {
                let name = units_of(case.get("name"));
                let arg = from_tree(case.get("arg"));
                let inputs: Vec<Value> = items(case.get("inputs")).iter().map(from_tree).collect();
                let mut io = ProbeIo { inputs, outs: Vec::new() };
                use super::functions::RequestHost;
                let answer = host.answer(&name, &arg, &mut io);
                let outs = io.outs.iter().map(|v| v.as_ref().map_or(Tree::Undefined, to_tree)).collect();
                Tree::Obj(vec![("answer".into(), answer.map_or(Tree::Null, Tree::Num)), ("outs".into(), Tree::Arr(outs))])
            })
            .collect(),
    )
}

/// The inputs a request's host reads, and the outs it fills, for a probe.
struct ProbeIo {
    inputs: Vec<Value>,
    outs: Vec<Option<Value>>,
}

impl RequestIo for ProbeIo {
    fn outs(&mut self, values: &[Option<Value>]) {
        self.outs = values.to_vec();
    }
    fn input(&mut self, i: usize) -> Value {
        self.inputs.get(i).cloned().unwrap_or(Value::Num(0.0))
    }
}

/// The runtime operations: 302 to 312 (see the module's list).
pub fn probe(op: u32, input: &Tree) -> Result<Tree, String> {
    Ok(match op {
        302 => probe_matrices(input),
        303 => probe_space(input),
        304 => probe_arc(input),
        305 => probe_model(input),
        306 => probe_plan(input),
        307 => probe_materials(input),
        308 => probe_functions(input),
        309 => probe_helpers(input),
        310 => probe_random(input),
        311 => probe_contours(input),
        312 => probe_requests(input),
        _ => return Err(format!("no GDL runtime operation {op}")),
    })
}

