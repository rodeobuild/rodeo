//! interp.ts in Rust, step for step (slice F2b of the GDL port): runs a compiled script. The expression evaluator (every operator
//! with GDL's EPS equality, MOD, ^, strings and arrays), variables, arrays and dictionaries (places, reads and writes), exec (the
//! program counter, GOSUB, FOR and NEXT, END, CALL of a library macro, DIM, dictionaries), the commands the interpreter owns (the
//! coordinate stack, the pen, material and resolution settings, DEFINE MATERIAL and TEXTURE, PUT and the no-ops), the instruction
//! budget and the macro depth. A command this slice doesn't have (the geometry, F3) hands the whole run to the TypeScript, and so
//! does a value nested past MAX_VALUE_DEPTH (copies recurse on it) or a script the parser hands over.
//!
//! Operation 320 (run_op) takes the script's text, the script kind, the variables, the globals, the macros by name (each its
//! scripts' text and its parameters), the REQUEST answers, the attribute indices and the budget, and gives what run leaves: the
//! values END returned, the variables, the Space, the DrawState, the PUT buffer, the PartMaterials, the warnings, and the model's
//! bodies and the plan's items (both empty: no geometry runs here).

use super::ast::{Access, BinOp, Expr, Ins, LValue, Name, Program, UnOp};
use super::functions::{call_function, truthy, FnEnv, Param, RequestHost, RequestIo};
use super::parser::{parse, Fail};
use super::runtime::{
    num, rotation_axis, rotation_x, rotation_y, rotation_z, scaling, str_of, text, translation, AttrKind, Body, Command,
    DefinedMaterial, DefinedPicture, Face, GdlArray, GdlDict, Mat, ModelKind, PartMaterials, PlanItem, Rt, Runtime, ScriptKind, Units, Value,
    IDENTITY,
};
use crate::jsx;
use rodeo_format::{js, wasm, Value as Tree};
use std::borrow::Cow;
use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use std::hash::Hash;
use std::rc::Rc;

/// The instructions a run may take (the TypeScript's DEFAULT_BUDGET).
const DEFAULT_BUDGET: i64 = 50_000_000;
/// Macro nesting: a CALL past this is counted, not made.
const MAX_DEPTH: usize = 64;
/// The most elements one array may hold.
const MAX_ELEMS: f64 = 10_000_000.0;
/// GDL treats numbers this close as equal.
const EPS: f64 = 1e-5;
/// A FOR loop's end is reached when the variable passes it by less than this.
const LOOP_EPS: f64 = 1e-7;
/// The deepest nesting a value may have when it is copied (copyValue recurses on it): deeper goes to the TypeScript.
/// Matches functions.ts's MAX_VALUE_DEPTH (100).
pub const MAX_VALUE_DEPTH: usize = 100;

/// A run the TypeScript must do, and why.
#[derive(Debug)]
pub struct Hand(pub String);

fn hand<T>(why: &str) -> Result<T, Hand> {
    Err(Hand(why.to_string()))
}

// ---- ordered maps: insertion order, as the TypeScript's Map ------------------------------------------

/// A map that keeps its keys in the order they were first set (a JavaScript Map).
pub struct OrdMap<K: Hash + Eq + Clone, V> {
    index: HashMap<K, usize>,
    entries: Vec<(K, V)>,
}

impl<K: Hash + Eq + Clone, V> OrdMap<K, V> {
    pub fn new() -> Self {
        OrdMap { index: HashMap::new(), entries: Vec::new() }
    }
    pub fn get<Q: ?Sized + Hash + Eq>(&self, k: &Q) -> Option<&V>
    where
        K: std::borrow::Borrow<Q>,
    {
        self.index.get(k).map(|&i| &self.entries[i].1)
    }
    pub fn contains<Q: ?Sized + Hash + Eq>(&self, k: &Q) -> bool
    where
        K: std::borrow::Borrow<Q>,
    {
        self.index.contains_key(k)
    }
    pub fn set<Q: ?Sized + Hash + Eq + ToOwned<Owned = K>>(&mut self, k: &Q, v: V)
    where
        K: std::borrow::Borrow<Q>,
    {
        if let Some(&i) = self.index.get(k) {
            self.entries[i].1 = v;
            return;
        }
        let owned = k.to_owned();
        self.index.insert(owned.clone(), self.entries.len());
        self.entries.push((owned, v));
    }
    pub fn iter(&self) -> impl Iterator<Item = (&K, &V)> {
        self.entries.iter().map(|(k, v)| (k, v))
    }
}

// ---- the run's shared state -----------------------------------------------------------------------------

/// A part's binary 3D model as a run is given it, for BINARY: None where the caller doesn't say (the TypeScript draws it then),
/// Some(None) for a part known to have none.
pub type PartBinary = Option<Option<Rc<super::binary::Binary3d>>>;

/// A library part's macro as the caller gives it: its scripts' text (each already with the master in front, as Archicad runs
/// it; None where the part has no such script) and its parameters with their defaults.
pub struct MacroSrc {
    pub params: Vec<Param>,
    pub master: Option<Rc<Units>>,
    pub script2d: Option<Rc<Units>>,
    pub script3d: Option<Rc<Units>>,
    /// its binary 3D model (its file's 3DBN section), as Machine's `binary` has it
    pub binary: PartBinary,
    /// the scripts compiled once for this source (what every run that calls the macro gets): the text parses once per
    /// library, as the TypeScript's scriptsOf does, not once per run that calls it. The error is a hand-over's reason.
    compiled: OnceCell<Result<Rc<Compiled>, String>>,
}

impl MacroSrc {
    pub fn new(params: Vec<Param>, master: Option<Rc<Units>>, script2d: Option<Rc<Units>>, script3d: Option<Rc<Units>>, binary: PartBinary) -> MacroSrc {
        MacroSrc { params, master, script2d, script3d, binary, compiled: OnceCell::new() }
    }

    /// The macro's compiled scripts, compiled on first use (compile_macro's result, kept: a hand-over is kept too).
    fn compiled(&self) -> Result<Rc<Compiled>, Hand> {
        match self.compiled.get_or_init(|| compile_macro(self).map(Rc::new).map_err(|h| h.0)) {
            Ok(c) => Ok(c.clone()),
            Err(why) => Err(Hand(why.clone())),
        }
    }
}

/// A macro with its scripts compiled (a script that doesn't parse is None, as the host compiles it).
struct Compiled {
    params: Vec<Param>,
    master: Option<Program>,
    script2d: Option<Program>,
    script3d: Option<Program>,
    binary: PartBinary,
}

/// What a run keeps while it goes: the runtime, the budget, the warnings, the globals, the macros, the attribute indices, the
/// REQUEST host, and the macro nesting.
pub struct Machine<'a> {
    pub rt: &'a mut Runtime,
    budget: i64,
    warnings: OrdMap<Units, f64>,
    globals: &'a HashMap<Units, Value>,
    /// the macro a name gives (resolveMacro's forms are tried through it), by the host
    macros: &'a dyn Fn(&[u16]) -> Option<&'a MacroSrc>,
    /// the attribute index a kind and name give, by the host (0 when none)
    attrs: &'a dyn Fn(AttrKind, &[u16]) -> f64,
    request: Option<&'a dyn RequestHost>,
    /// the part's 3D for PROJECT2, given by the host (None where the run has no 3D source): run again for each call
    project: Option<&'a dyn Fn() -> Result<(Vec<Body>, OrdMap<Units, f64>), Hand>>,
    /// the binary 3D model of the part or macro whose script is running
    binary: PartBinary,
    cache: HashMap<Units, Option<Rc<Compiled>>>,
    depth: usize,
    too_deep: Option<String>,
}

impl<'a> Machine<'a> {
    /// The notes the cut hook left (cuts.rs), applied in the order they were made: warnings, budget charges and the run's
    /// hand-over. Drained after each command and before the budget is read.
    fn drain_notes(&mut self) {
        for note in std::mem::take(&mut self.rt.model.cutting.notes) {
            match note {
                super::cuts::Note::Warn(w) => self.warn(&w),
                super::cuts::Note::Spend(n) => {
                    if n.is_finite() {
                        self.budget -= n as i64;
                    }
                }
                super::cuts::Note::Hand(why) => {
                    if self.too_deep.is_none() {
                        self.too_deep = Some(why);
                    }
                }
            }
        }
    }

    fn warn(&mut self, what: &[u16]) {
        let n = self.warnings.get(what).copied().unwrap_or(0.0);
        self.warnings.set(what, n + 1.0);
    }

    /// PROJECT2's 3D: the host's source runs now, its warnings join this run's as they come (the TypeScript's shared map), and
    /// a hand-over of that run is this run's.
    fn project_bodies(&mut self) -> Vec<Body> {
        let Some(source) = self.project else { return Vec::new() };
        match source() {
            Ok((bodies, warnings)) => {
                for (k, v) in warnings.iter() {
                    let n = self.warnings.get(k).copied().unwrap_or(0.0);
                    self.warnings.set(k, n + v);
                }
                bodies
            }
            Err(Hand(why)) => {
                if self.too_deep.is_none() {
                    self.too_deep = Some(why);
                }
                Vec::new()
            }
        }
    }

    fn attribute_index(&mut self, kind: AttrKind, name: &[u16]) -> f64 {
        if kind == AttrKind::Material {
            if let Some(own) = self.rt.materials.index(name) {
                return own;
            }
        }
        if kind == AttrKind::Texture {
            return self.rt.materials.texture_index(name).unwrap_or(0.0);
        }
        (self.attrs)(kind, name)
    }

    /// resolveMacro: the macro a name gives, by the forms the TypeScript tries, compiled once per name.
    fn resolve_macro(&mut self, name: &[u16]) -> Result<Option<Rc<Compiled>>, Hand> {
        if let Some(c) = self.cache.get(name) {
            return Ok(c.clone());
        }
        let base: Units = if ends_with_gsm(name) { name[..name.len() - 4].to_vec() } else { name.to_vec() };
        let with_gsm = |u: &Units| {
            let mut v = u.clone();
            v.extend(jsx::ascii(".gsm"));
            v
        };
        let lower = jsx::to_lower(&base);
        let upper = jsx::to_upper(&base);
        let forms: Vec<Units> = vec![
            name.to_vec(),
            base.clone(),
            with_gsm(&base),
            lower.clone(),
            upper.clone(),
            with_gsm(&lower),
            with_gsm(&upper),
        ];
        let mut found: Option<&'a MacroSrc> = None;
        let macros = self.macros;
        for f in &forms {
            if let Some(src) = macros(f.as_slice()) {
                found = Some(src);
                break;
            }
        }
        let compiled = match found {
            None => None,
            Some(src) => Some(src.compiled()?),
        };
        self.cache.insert(name.to_vec(), compiled.clone());
        Ok(compiled)
    }
}

/// /\.gsm$/i on a name, for the ASCII suffix.
fn ends_with_gsm(name: &[u16]) -> bool {
    if name.len() < 4 {
        return false;
    }
    let tail = &name[name.len() - 4..];
    tail.iter().zip(".gsm".bytes()).all(|(&a, b)| a < 128 && (a as u8).to_ascii_lowercase() == b)
}

fn compile_macro(src: &MacroSrc) -> Result<Compiled, Hand> {
    let comp = |t: &Option<Rc<Units>>| -> Result<Option<Program>, Hand> {
        match t {
            None => Ok(None),
            Some(u) => match parse(u) {
                Ok(p) => Ok(Some(p)),
                Err(Fail::Syntax(_)) => Ok(None),
                Err(Fail::Hand) => hand("GDL script nested past the module's limit"),
            },
        }
    };
    Ok(Compiled {
        params: src.params.iter().map(|p| Param { name: p.name.clone(), value: p.value.clone() }).collect(),
        master: comp(&src.master)?,
        script2d: comp(&src.script2d)?,
        script3d: comp(&src.script3d)?,
        binary: src.binary.clone(),
    })
}

// ---- the frame: one script's variables over the run ---------------------------------------------------

/// The variables of a script run, in order (a JavaScript Map of names to values).
pub type VarMap = OrdMap<String, Value>;

/// One script being run: the run's machine, its variables and its kind. It is what the commands see as their Runtime.
pub struct Frame<'f, 'a> {
    m: &'f mut Machine<'a>,
    vars: &'f mut VarMap,
    kind: ScriptKind,
}

/// A name as the TypeScript's upper-case key (toUpperCase; GDL names are ASCII).
fn vkey(name: &str) -> Cow<'_, str> {
    if name.bytes().any(|b| b.is_ascii_lowercase()) {
        Cow::Owned(name.to_ascii_uppercase())
    } else {
        Cow::Borrowed(name)
    }
}

/// A dictionary key, upper-cased as the TypeScript keys its Map.
fn ukey(name: &str) -> Units {
    jsx::ascii(&name.to_ascii_uppercase())
}

/// A variable name as a String key (a name with a lone surrogate can't be one: the TypeScript does it).
fn string_key(u: &[u16]) -> Result<String, Hand> {
    match String::from_utf16(u) {
        Ok(s) => Ok(s),
        Err(_) => hand("a variable name with a lone surrogate"),
    }
}

fn new_dict() -> Rc<RefCell<GdlDict>> {
    Rc::new(RefCell::new(GdlDict::default()))
}

fn new_array(rows: f64, cols: f64, data: Vec<Value>, dynamic: bool) -> Rc<RefCell<GdlArray>> {
    Rc::new(RefCell::new(GdlArray { rows, cols, data, dynamic }))
}

/// Whether a value nests deeper than `level` levels (copyValue recurses on the nesting).
fn too_deep(v: &Value, level: usize) -> bool {
    match v {
        Value::Num(_) | Value::Str(_) => false,
        Value::Arr(a) => level >= MAX_VALUE_DEPTH || a.borrow().data.iter().any(|x| too_deep(x, level + 1)),
        Value::Dict(d) => level >= MAX_VALUE_DEPTH || d.borrow().map.entries().any(|(_, x)| too_deep(x, level + 1)),
    }
}

/// interp.ts's weight: the work a value costs when a script reads or copies it whole (each character, each element and member,
/// and what those hold).
fn weight(v: &Value) -> i64 {
    match v {
        Value::Num(_) => 0,
        Value::Str(s) => s.len() as i64,
        Value::Arr(a) => {
            let a = a.borrow();
            a.data.len() as i64 + a.data.iter().map(weight).sum::<i64>()
        }
        Value::Dict(d) => {
            let d = d.borrow();
            d.map.len() as i64 + d.map.entries().map(|(_, x)| weight(x)).sum::<i64>()
        }
    }
}

impl<'f, 'a> Frame<'f, 'a> {
    /// copyValue, as PUT uses it (no charge): a value nested too deep is not copied; the run is handed over instead.
    fn copy(&mut self, v: &Value) -> Value {
        if too_deep(v, 0) {
            if self.m.too_deep.is_none() {
                self.m.too_deep = Some("a value nested past the module's limit".to_string());
            }
            return Value::Num(0.0);
        }
        super::functions::copy_value(v)
    }

    /// copyFor: an assignment, a parameter, a returned value, charged what it copies (weight) against the budget.
    fn copy_for(&mut self, v: &Value) -> Value {
        if too_deep(v, 0) {
            return self.copy(v);
        }
        self.m.budget -= weight(v);
        super::functions::copy_value(v)
    }

    /// spend: work beyond an instruction, charged to the budget.
    fn spend(&mut self, n: i64) {
        self.m.budget -= n;
    }

    fn warn(&mut self, what: &str) {
        self.m.warn(&jsx::ascii(what));
    }
}

impl<'f, 'a> Rt for Frame<'f, 'a> {
    fn rt(&mut self) -> &mut Runtime {
        &mut *self.m.rt
    }
    fn value(&mut self, e: &Expr) -> Value {
        eval(self, e)
    }
    fn has(&mut self, e: &Expr) -> bool {
        matches!(e, Expr::Ref(lv) if find_lv(self, lv).is_some())
    }
    fn assign(&mut self, target: &LValue, v: Value) {
        assign_to(self, target, v)
    }
    fn attribute_index(&mut self, kind: AttrKind, name: &[u16]) -> f64 {
        self.m.attribute_index(kind, name)
    }
    fn warn(&mut self, what: &[u16]) {
        self.m.warn(what)
    }
    fn spend(&mut self, n: f64) {
        if n.is_finite() {
            self.m.budget -= n as i64;
        }
    }
    fn room(&mut self) -> f64 {
        self.m.drain_notes();
        self.m.budget as f64
    }
    fn hand(&mut self, why: &str) {
        if self.m.too_deep.is_none() {
            self.m.too_deep = Some(why.to_string());
        }
    }
    fn copy_for_assign(&mut self, v: &Value) -> Value {
        self.copy(v)
    }
    fn has_project(&mut self) -> bool {
        self.m.project.is_some()
    }
    fn project_bodies(&mut self) -> Vec<Body> {
        self.m.project_bodies()
    }
    fn binary(&mut self) -> PartBinary {
        self.m.binary.clone()
    }
}

/// A call of a built-in function with this frame as its Runtime; LIBRARYGLOBAL reads the macros' parameters.
fn call_fn(f: &mut Frame<'_, '_>, name: &str, args: &[Expr]) -> Option<Value> {
    let globals: &HashMap<Units, Value> = f.m.globals;
    let request: Option<&dyn RequestHost> = f.m.request;
    let macros = f.m.macros;
    let params = move |n: &[u16]| -> Option<Vec<Param>> {
        macros(n).map(|s| s.params.iter().map(|p| Param { name: p.name.clone(), value: p.value.clone() }).collect())
    };
    let params_fn: &dyn Fn(&[u16]) -> Option<Vec<Param>> = &params;
    let env = FnEnv { globals, request, params: Some(params_fn) };
    call_function(name, f, args, &env)
}

// ---- places: variables, dictionary members and array elements ----------------------------------------

enum Place {
    Var(String),
    Member(Rc<RefCell<GdlDict>>, Units),
    Elem(Rc<RefCell<GdlArray>>, f64),
}

fn elem_get(a: &GdlArray, i: f64) -> Option<Value> {
    if i >= 1.0 && i <= a.data.len() as f64 {
        Some(a.data[(i - 1.0) as usize].clone())
    } else {
        None
    }
}

fn place_get(f: &Frame<'_, '_>, p: &Place) -> Option<Value> {
    match p {
        Place::Var(n) => f.vars.get(n.as_str()).cloned(),
        Place::Member(d, k) => d.borrow().map.get(k),
        Place::Elem(a, i) => elem_get(&a.borrow(), *i),
    }
}

fn place_set(f: &mut Frame<'_, '_>, p: &Place, v: Value) {
    match p {
        Place::Var(n) => f.vars.set(n.as_str(), v),
        Place::Member(d, k) => d.borrow_mut().map.set(k.clone(), v),
        Place::Elem(a, i) => elem_set(f, a, *i, v),
    }
}

/// elemCell's set: a write past a dynamic array's end grows it (charged the elements it adds); a NaN index is refused like a low one.
fn elem_set(f: &mut Frame<'_, '_>, a: &Rc<RefCell<GdlArray>>, i: f64, v: Value) {
    // not (i >= 1): a NaN index is refused like a low one (interp.ts)
    if !(i >= 1.0) {
        f.warn("array index");
        return;
    }
    let len = a.borrow().data.len() as f64;
    if i > len {
        if !a.borrow().dynamic {
            f.warn("array index");
            return;
        }
        if i > MAX_ELEMS {
            f.warn("array too big");
            return;
        }
        f.spend((i - len) as i64);
        let mut arr = a.borrow_mut();
        while (arr.data.len() as f64) < i {
            arr.data.push(Value::Num(0.0));
        }
    }
    let mut arr = a.borrow_mut();
    arr.data[(i - 1.0) as usize] = v;
    let n = arr.data.len() as f64;
    arr.rows = if arr.cols == 0.0 { n } else { (n / arr.cols).ceil() };
}

fn is_empty(v: &Option<Value>) -> bool {
    match v {
        None => true,
        Some(Value::Num(n)) => *n == 0.0,
        Some(Value::Str(s)) => s.is_empty(),
        _ => false,
    }
}

/// The 1-based place an a[i], a[i, j] or a[i][j] names (flatIndex). `next` is the access after the one resolved, read ahead for
/// a[i][j]. None where a two-dimensional array is given no column, or a row or column is out of range.
fn flat_index(f: &mut Frame<'_, '_>, arr: &Rc<RefCell<GdlArray>>, idx: &[f64], next: Option<&Access>) -> Option<f64> {
    let cols = arr.borrow().cols;
    if cols == 0.0 {
        return Some(idx.first().copied().unwrap_or(0.0));
    }
    let (r, c) = if idx.len() >= 2 {
        (idx[0], idx[1])
    } else if idx.len() == 1 {
        match next {
            Some(Access::Idx(n)) if n.len() == 1 => {
                let c = num(&eval(f, &n[0])).floor();
                (idx[0], c)
            }
            _ => return None,
        }
    } else {
        return None;
    };
    if r < 1.0 || c < 1.0 || c > cols {
        return None;
    }
    Some((r - 1.0) * cols + c)
}

/// resolve: the place a left-hand side names, making the containers a write needs. None where it can't be (a number isn't an
/// array).
fn resolve(f: &mut Frame<'_, '_>, lv: &LValue) -> Option<Place> {
    let mut place = Place::Var(vkey(&lv.name).into_owned());
    let path = &lv.path;
    let mut k = 0;
    while k < path.len() {
        let cur = place_get(f, &place);
        match &path[k] {
            Access::Key(key) => {
                let d = match cur {
                    Some(Value::Dict(d)) => d,
                    c if is_empty(&c) => {
                        let d = new_dict();
                        place_set(f, &place, Value::Dict(d.clone()));
                        d
                    }
                    _ => return None,
                };
                place = Place::Member(d, ukey(key));
            }
            Access::Idx(idx) => {
                let a = match cur {
                    Some(Value::Arr(a)) => a,
                    c if is_empty(&c) => {
                        let a = new_array(0.0, 0.0, Vec::new(), true);
                        place_set(f, &place, Value::Arr(a.clone()));
                        a
                    }
                    _ => return None,
                };
                let idxs: Vec<f64> = idx.iter().map(|e| num(&eval(f, e)).floor()).collect();
                let flat = flat_index(f, &a, &idxs, path.get(k + 1))?;
                if a.borrow().cols > 0.0 && idxs.len() < 2 {
                    k += 1;
                }
                place = Place::Elem(a, flat);
            }
        }
        k += 1;
    }
    Some(place)
}

/// readLV: a variable's value, or an element's or member's; 0 where a read finds nothing.
fn read_lv(f: &mut Frame<'_, '_>, lv: &LValue) -> Value {
    find_lv(f, lv).unwrap_or(Value::Num(0.0))
}

/// findLV: what a variable, element or member holds, None where there is none (HASKEY's question).
fn find_lv(f: &mut Frame<'_, '_>, lv: &LValue) -> Option<Value> {
    let key = vkey(&lv.name).into_owned();
    let path = &lv.path;
    if path.is_empty() && (key == "NSP" || key == "PI") && !f.vars.contains(key.as_str()) {
        return Some(call_fn(f, &key, &[]).unwrap_or(Value::Num(0.0)));
    }
    let mut cur: Option<Value> = match f.vars.get(key.as_str()) {
        Some(v) => Some(v.clone()),
        None => f.m.globals.get(jsx::ascii(&key).as_slice()).cloned(),
    };
    let mut k = 0;
    while k < path.len() {
        match &path[k] {
            Access::Key(name) => {
                let d = match &cur {
                    Some(Value::Dict(d)) => d.clone(),
                    _ => return None,
                };
                let found = d.borrow().map.get(&ukey(name));
                cur = found;
            }
            Access::Idx(idx) => {
                let a = match &cur {
                    Some(Value::Arr(a)) => a.clone(),
                    _ => return None,
                };
                let idxs: Vec<f64> = idx.iter().map(|e| num(&eval(f, e)).floor()).collect();
                let flat = match flat_index(f, &a, &idxs, path.get(k + 1)) {
                    Some(x) => x,
                    None => return None,
                };
                if a.borrow().cols > 0.0 && idxs.len() < 2 {
                    k += 1;
                }
                cur = elem_get(&a.borrow(), flat);
            }
        }
        k += 1;
    }
    cur
}

/// assignTo: stores a value; a whole array or dictionary is copied, so two names never share storage.
fn assign_to(f: &mut Frame<'_, '_>, lv: &LValue, v: Value) {
    if lv.path.is_empty() {
        let c = f.copy_for(&v);
        f.vars.set(vkey(&lv.name).as_ref(), c);
        return;
    }
    match resolve(f, lv) {
        None => {
            let msg = format!("bad assignment to {}", vkey(&lv.name));
            f.warn(&msg);
        }
        Some(p) => {
            let c = f.copy_for(&v);
            place_set(f, &p, c);
        }
    }
}

// ---- expressions ---------------------------------------------------------------------------------------

fn compare(op: BinOp, a: &Value, b: &Value) -> Value {
    let c: i32 = match (a, b) {
        (Value::Str(x), Value::Str(y)) => match x.as_slice().cmp(y.as_slice()) {
            std::cmp::Ordering::Less => -1,
            std::cmp::Ordering::Greater => 1,
            std::cmp::Ordering::Equal => 0,
        },
        _ => {
            let x = num(a);
            let y = num(b);
            if (x - y).abs() < EPS {
                0
            } else if x < y {
                -1
            } else {
                1
            }
        }
    };
    let r = match op {
        BinOp::Eq => c == 0,
        BinOp::Ne => c != 0,
        BinOp::Lt => c < 0,
        BinOp::Gt => c > 0,
        BinOp::Le => c <= 0,
        _ => c >= 0,
    };
    Value::Num(if r { 1.0 } else { 0.0 })
}

fn binary(f: &mut Frame<'_, '_>, op: BinOp, a: &Value, b: &Value) -> Value {
    match op {
        BinOp::Add => {
            if matches!(a, Value::Str(_)) || matches!(b, Value::Str(_)) {
                let mut s = str_of(a);
                s.extend(str_of(b));
                f.spend(s.len() as i64);
                text(s)
            } else {
                Value::Num(num(a) + num(b))
            }
        }
        BinOp::Sub => Value::Num(num(a) - num(b)),
        BinOp::Mul => Value::Num(num(a) * num(b)),
        BinOp::Div => {
            let d = num(b);
            if d == 0.0 {
                f.warn("division by zero");
                Value::Num(0.0)
            } else {
                Value::Num(num(a) / d)
            }
        }
        BinOp::Pow => {
            let r = js::pow(num(a), num(b));
            Value::Num(if r.is_finite() { r } else { 0.0 })
        }
        BinOp::Mod => {
            let d = num(b);
            if d == 0.0 {
                f.warn("division by zero");
                Value::Num(0.0)
            } else {
                Value::Num(num(a) % d)
            }
        }
        BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Gt | BinOp::Le | BinOp::Ge => compare(op, a, b),
        BinOp::And => Value::Num(if truthy(a) && truthy(b) { 1.0 } else { 0.0 }),
        BinOp::Or => Value::Num(if truthy(a) || truthy(b) { 1.0 } else { 0.0 }),
        BinOp::Exor => Value::Num(if truthy(a) != truthy(b) { 1.0 } else { 0.0 }),
    }
}

/// compared: one side of a comparison, None for a dictionary key that isn't there (no comparison with one holds; interp.ts).
fn compared(f: &mut Frame<'_, '_>, e: &Expr) -> Option<Value> {
    match e {
        Expr::Ref(lv) if matches!(lv.path.last(), Some(Access::Key(_))) => {
            let v = find_lv(f, lv);
            f.spend(v.as_ref().map_or(0, weight));
            v
        }
        _ => Some(eval(f, e)),
    }
}

fn eval(f: &mut Frame<'_, '_>, e: &Expr) -> Value {
    match e {
        Expr::Num(v) => Value::Num(*v),
        Expr::Str(t) => text((**t).clone()),
        Expr::Ref(lv) => {
            let v = read_lv(f, lv);
            f.spend(weight(&v));
            v
        }
        Expr::Un(op, x) => {
            let v = eval(f, x);
            match op {
                UnOp::Not => Value::Num(if truthy(&v) { 0.0 } else { 1.0 }),
                UnOp::Minus => Value::Num(-num(&v)),
                UnOp::Plus => Value::Num(num(&v)),
            }
        }
        Expr::Bin(op @ (BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Gt | BinOp::Le | BinOp::Ge), ab) => {
            let va = compared(f, &ab.0);
            let vb = compared(f, &ab.1);
            match (va, vb) {
                (Some(a), Some(b)) => compare(*op, &a, &b),
                _ => Value::Num(0.0),
            }
        }
        Expr::Bin(op, ab) => {
            let va = eval(f, &ab.0);
            let vb = eval(f, &ab.1);
            binary(f, *op, &va, &vb)
        }
        Expr::Fn(fc) => match call_fn(f, &fc.name, &fc.args) {
            Some(v) => {
                f.spend(weight(&v));
                v
            }
            None => {
                f.warn(&format!("unknown function {}", fc.name));
                Value::Num(0.0)
            }
        },
    }
}

// ---- macros ----------------------------------------------------------------------------------------------

/// callMacro: the macro's own variables (its defaults, the caller's of its parameter names with ALL, the named values, then the
/// positional ones), its script of the caller's kind run with its own transformations and a fresh PUT buffer; what it leaves in
/// the buffer comes back after the caller's, and its END values go to the returned l-values.
fn call_macro(
    f: &mut Frame<'_, '_>,
    name_e: &Expr,
    all: bool,
    named: &[(Name, Expr)],
    positional: &[Expr],
    returned: &[LValue],
) -> Result<(), Hand> {
    let name = str_of(&eval(f, name_e));
    let part = match f.m.resolve_macro(&name)? {
        Some(p) => p,
        None => {
            let mut what = jsx::ascii("no macro ");
            what.extend(name.iter().copied());
            f.m.warn(&what);
            return Ok(());
        }
    };
    if f.m.depth >= MAX_DEPTH {
        f.warn("macro depth");
        return Ok(());
    }
    let mut vars: VarMap = OrdMap::new();
    for p in &part.params {
        let k = string_key(&jsx::to_upper(&p.name))?;
        let c = f.copy_for(&p.value);
        vars.set(k.as_str(), c);
    }
    if all {
        for p in &part.params {
            let k = string_key(&jsx::to_upper(&p.name))?;
            if let Some(v) = f.vars.get(k.as_str()).cloned() {
                let c = f.copy_for(&v);
                vars.set(k.as_str(), c);
            }
        }
    }
    for (n, e) in named {
        let v = eval(f, e);
        let c = f.copy_for(&v);
        vars.set(vkey(n).as_ref(), c);
    }
    // by position, past the parameters Archicad gives every part of its own accord (interp.ts's ADDED_PARAMS)
    let added = ["ZZYZX", "AC_SHOW2DHOTSPOTSIN3D", "AC_BOTTOMLEVEL", "AC_TOPLEVEL"].map(jsx::ascii);
    let mut own = part.params.iter().filter(|p| !added.contains(&jsx::to_upper(&p.name)));
    for e in positional {
        if let Some(p) = own.next() {
            let k = string_key(&jsx::to_upper(&p.name))?;
            let v = eval(f, e);
            let c = f.copy_for(&v);
            vars.set(k.as_str(), c);
        }
    }

    let saved_state = f.m.rt.state.clone();
    let depth = f.m.rt.space.depth();
    let base = f.m.rt.space.base;
    f.m.rt.space.base = depth;
    let callers: Vec<Value> = std::mem::take(&mut f.m.rt.buffer);
    let (prog, kind) = if f.kind == ScriptKind::ThreeD && part.script3d.is_some() {
        (part.script3d.as_ref(), ScriptKind::ThreeD)
    } else if f.kind == ScriptKind::TwoD && part.script2d.is_some() {
        (part.script2d.as_ref(), ScriptKind::TwoD)
    } else {
        (part.master.as_ref(), ScriptKind::Master)
    };
    f.m.depth += 1;
    f.m.rt.materials.macros += 1;
    let callers_binary = std::mem::replace(&mut f.m.binary, part.binary.clone());
    let ran = match prog {
        Some(p) => run_frame(&mut *f.m, &mut vars, p, kind),
        None => Ok(Vec::new()),
    };
    f.m.depth -= 1;
    f.m.rt.materials.macros -= 1;
    f.m.binary = callers_binary;
    f.m.rt.space.restore(depth);
    f.m.rt.space.base = base;
    f.m.rt.state = saved_state;
    let leftover = std::mem::take(&mut f.m.rt.buffer);
    f.m.rt.buffer = callers;
    f.m.rt.buffer.extend(leftover);
    let rets = ran?;
    for (i, lv) in returned.iter().enumerate() {
        if let Some(v) = rets.get(i) {
            assign_to(f, lv, v.clone());
        }
    }
    Ok(())
}

// ---- the program counter -------------------------------------------------------------------------------

fn label_key(v: &Value) -> Units {
    match v {
        Value::Num(n) => jsx::ascii(&js::num_to_string(*n)),
        Value::Str(s) => s.as_ref().clone(),
        _ => Vec::new(),
    }
}

/// labelIndex: a label as written, then in upper case, then the first label whose upper case matches.
fn label_at(prog: &Program, key: &[u16]) -> Option<usize> {
    let find = |k: &[u16]| prog.labels.iter().find(|(l, _)| l.as_slice() == k).map(|(_, v)| *v);
    if let Some(v) = find(key) {
        return Some(v);
    }
    let up = jsx::to_upper(key);
    if let Some(v) = find(&up) {
        return Some(v);
    }
    prog.labels.iter().find(|(l, _)| jsx::to_upper(l) == up).map(|(_, v)| *v)
}

/// makeArray: DIM a[] (dynamic), a[n] (static), a[r][c] (static two-dimensional): zeros, or a dynamic array with nothing in it.
/// A NaN size is 0 (interp.ts); the zeros made are charged to the budget.
fn make_array(f: &mut Frame<'_, '_>, dims: &[Expr]) -> Value {
    let sizes: Vec<f64> = dims
        .iter()
        .map(|d| {
            let n = num(&eval(f, d)).floor();
            if n.is_nan() {
                0.0
            } else {
                js::max(0.0, n)
            }
        })
        .collect();
    if sizes.is_empty() || sizes[0] == 0.0 {
        if sizes.len() == 2 {
            return Value::Arr(new_array(0.0, sizes[1], Vec::new(), true));
        }
        return Value::Arr(new_array(0.0, 0.0, Vec::new(), true));
    }
    let rows = sizes[0];
    let cols = if sizes.len() >= 2 { sizes[1] } else { 0.0 };
    let count = rows * js::max(1.0, cols);
    if !(count <= MAX_ELEMS) {
        f.warn("array too big");
        return Value::Arr(new_array(0.0, 0.0, Vec::new(), true));
    }
    f.spend(count as i64);
    Value::Arr(new_array(rows, cols, vec![Value::Num(0.0); count as usize], false))
}

/// The command a name runs: the name as written, then with its {n} suffix taken off (commandOf).
fn lookup_command(name: &str) -> Option<Command> {
    command_of(name).or_else(|| {
        if name.contains('{') {
            command_of(&strip_suffix_braces(name))
        } else {
            None
        }
    })
}

/// name.replace(/\{[^}]*\}$/, "").
fn strip_suffix_braces(name: &str) -> String {
    if let Some(stripped) = name.strip_suffix('}') {
        if let Some(open) = stripped.rfind('{') {
            if !stripped[open + 1..].contains('}') {
                return stripped[..open].to_string();
            }
        }
    }
    name.to_string()
}

fn exec(f: &mut Frame<'_, '_>, prog: &Program) -> Result<Vec<Value>, Hand> {
    let ins = &prog.ins;
    let mut gosub: Vec<usize> = Vec::new();
    let mut loops: HashMap<usize, (f64, f64)> = HashMap::new();
    let mut returned: Vec<Value> = Vec::new();
    let mut ip = 0usize;
    while ip < ins.len() {
        if f.m.budget <= 0 {
            f.warn("budget");
            break;
        }
        f.m.budget -= 1;
        let mut next = ip + 1;
        match &ins[ip].ins {
            Ins::Assign { target, value } => {
                let v = eval(f, value);
                assign_to(f, target, v);
            }
            Ins::Jump { to } => next = *to,
            Ins::JumpIfNot { cond, to } => {
                if !truthy(&eval(f, cond)) {
                    next = *to;
                }
            }
            Ins::Goto(label) | Ins::Gosub(label) => {
                let is_gosub = matches!(ins[ip].ins, Ins::Gosub(_));
                let lv = eval(f, label);
                let key = label_key(&lv);
                match label_at(prog, &key) {
                    None => {
                        let mut what = jsx::ascii("unknown label ");
                        what.extend(key.iter().copied());
                        f.m.warn(&what);
                        next = ins.len();
                    }
                    Some(at) => {
                        if is_gosub {
                            gosub.push(ip + 1);
                        }
                        next = at;
                    }
                }
            }
            Ins::Return => next = gosub.pop().unwrap_or(ins.len()),
            Ins::For(fs) => {
                let (v, from, to, step, exit) = (&fs.v, &fs.from, &fs.to, &fs.step, &fs.exit);
                let from_n = num(&eval(f, from));
                let to_n = num(&eval(f, to));
                let mut st = match step {
                    Some(s) => num(&eval(f, s)),
                    None => 1.0,
                };
                if st == 0.0 {
                    f.warn("FOR step 0");
                    st = 1.0;
                }
                assign_to(f, v, Value::Num(from_n));
                let runs = if st > 0.0 { from_n <= to_n + LOOP_EPS } else { from_n >= to_n - LOOP_EPS };
                if runs {
                    loops.insert(ip, (to_n, st));
                } else {
                    next = *exit;
                }
            }
            Ins::Next { loop_at } => {
                let st = loops.get(loop_at).copied();
                let for_v = match ins.get(*loop_at).map(|x| &x.ins) {
                    Some(Ins::For(fs)) => Some(&fs.v),
                    _ => None,
                };
                match (st, for_v) {
                    (Some((to_n, step)), Some(v)) => {
                        let cur = num(&read_lv(f, v));
                        let nv = cur + step;
                        assign_to(f, v, Value::Num(nv));
                        let again = if step > 0.0 { nv <= to_n + LOOP_EPS } else { nv >= to_n - LOOP_EPS };
                        if again {
                            next = loop_at + 1;
                        }
                    }
                    _ => f.warn("NEXT without FOR"),
                }
            }
            Ins::End(values) => {
                let mut out = Vec::with_capacity(values.len());
                for e in values {
                    let v = eval(f, e);
                    out.push(f.copy_for(&v));
                }
                returned = out;
                next = ins.len();
            }
            Ins::Cmd(c) => match lookup_command(&c.name) {
                Some(cmd) => {
                    cmd(f, &c.args);
                    f.m.drain_notes();
                }
                None => {
                    // as interp.ts runs it: a command the TypeScript registers (one this port doesn't own yet) is the TypeScript's;
                    // any other is counted as unknown, unless it is one of the interface's or the definitions' (silent)
                    let name = &c.name;
                    if super::ts_commands::is_ts_command(name) {
                        return hand(&format!("command {name}"));
                    }
                    if !(name.starts_with("UI_") || name.starts_with("DEFINE")) {
                        f.m.warn(&format!("unknown command {name}").encode_utf16().collect::<Vec<u16>>());
                    }
                }
            },
            Ins::Call(c) => {
                call_macro(f, &c.macro_, c.all, &c.named, &c.positional, &c.returned)?;
            }
            Ins::Parameters(items) => {
                for (name, e) in items {
                    let v = eval(f, e);
                    let c = f.copy_for(&v);
                    f.vars.set(vkey(name).as_ref(), c);
                }
            }
            Ins::Dim(items) => {
                for (name, dims) in items {
                    let v = make_array(f, dims);
                    f.vars.set(vkey(name).as_ref(), v);
                }
            }
            Ins::Dict(names) => {
                for n in names {
                    f.vars.set(vkey(n).as_ref(), Value::Dict(new_dict()));
                }
            }
        }
        if let Some(why) = f.m.too_deep.take() {
            return hand(&why);
        }
        ip = next;
    }
    Ok(returned)
}

/// Runs a script of a kind over the variables with the run's machine; the runtime's kind is restored after.
fn run_frame(m: &mut Machine<'_>, vars: &mut VarMap, prog: &Program, kind: ScriptKind) -> Result<Vec<Value>, Hand> {
    let saved = m.rt.script;
    m.rt.script = kind;
    let mut f = Frame { m, vars, kind };
    let r = exec(&mut f, prog);
    f.m.rt.script = saved;
    r
}

// ---- the commands the interpreter owns -----------------------------------------------------------------

fn at(n: &[f64], i: usize, dflt: f64) -> f64 {
    n.get(i).copied().unwrap_or(dflt)
}

/// A material, fill, line type or pen given as its index or as its name.
fn index_or_name(rt: &mut dyn Rt, e: &Expr, kind: AttrKind) -> f64 {
    let v = rt.value(e);
    if let Value::Str(s) = &v {
        if !jsx::trim(s).is_empty() && js::to_number(&String::from_utf16_lossy(s)).is_nan() {
            return rt.attribute_index(kind, s);
        }
    }
    js::round(num(&v))
}

fn kw_is(k: &Option<Units>, word: &str) -> bool {
    match k {
        Some(u) => u.iter().copied().eq(word.encode_utf16()),
        None => false,
    }
}

fn cmd_add(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(translation(at(&n, 0, 0.0), at(&n, 1, 0.0), at(&n, 2, 0.0)));
}
fn cmd_addx(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(translation(at(&n, 0, 0.0), 0.0, 0.0));
}
fn cmd_addy(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(translation(0.0, at(&n, 0, 0.0), 0.0));
}
fn cmd_addz(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(translation(0.0, 0.0, at(&n, 0, 0.0)));
}
fn cmd_add2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(translation(at(&n, 0, 0.0), at(&n, 1, 0.0), 0.0));
}
fn cmd_rot(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(rotation_axis(at(&n, 0, 0.0), at(&n, 1, 0.0), at(&n, 2, 0.0), at(&n, 3, 0.0)));
}
fn cmd_rotx(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(rotation_x(at(&n, 0, 0.0)));
}
fn cmd_roty(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(rotation_y(at(&n, 0, 0.0)));
}
fn cmd_rotz(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(rotation_z(at(&n, 0, 0.0)));
}
fn cmd_rot2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(rotation_z(at(&n, 0, 0.0)));
}
fn cmd_mul(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(scaling(at(&n, 0, 1.0), at(&n, 1, 1.0), at(&n, 2, 1.0)));
}
fn cmd_mulx(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(scaling(at(&n, 0, 1.0), 1.0, 1.0));
}
fn cmd_muly(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(scaling(1.0, at(&n, 0, 1.0), 1.0));
}
fn cmd_mulz(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(scaling(1.0, 1.0, at(&n, 0, 1.0)));
}
fn cmd_mul2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    rt.rt().space.push(scaling(at(&n, 0, 1.0), at(&n, 1, 1.0), 1.0));
}
/// XFORM: the twelve numbers of a 3x4 matrix, row by row; missing ones are the identity's.
fn cmd_xform(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    if n.len() < 12 {
        rt.warn(&jsx::ascii("XFORM"));
    }
    let mut m: Mat = [0.0; 12];
    for (k, slot) in m.iter_mut().enumerate() {
        *slot = n.get(k).copied().unwrap_or(IDENTITY[k]);
    }
    rt.rt().space.push(m);
}
fn cmd_del(rt: &mut dyn Rt, args: &[Expr]) {
    let n = if args.is_empty() { 1.0 } else { rt.number(&args[0]) };
    let begin = if args.len() > 1 { Some(rt.number(&args[1])) } else { None };
    rt.rt().space.del(n, begin);
}
fn cmd_del_top(rt: &mut dyn Rt, _args: &[Expr]) {
    rt.rt().space.del_top();
}
fn cmd_pen(rt: &mut dyn Rt, args: &[Expr]) {
    if let Some(e) = args.first() {
        let v = index_or_name(rt, e, AttrKind::Pen);
        rt.rt().state.pen = v;
    }
}
fn cmd_material(rt: &mut dyn Rt, args: &[Expr]) {
    if let Some(e) = args.first() {
        let v = index_or_name(rt, e, AttrKind::Material);
        rt.rt().state.material = v;
    }
}
fn cmd_building_material(rt: &mut dyn Rt, args: &[Expr]) {
    let Some(e) = args.first() else { return };
    let v = rt.value(e);
    let name: Units = match &v {
        Value::Str(s) => s.as_ref().clone(),
        _ => jsx::ascii(&js::num_to_string(num(&v))),
    };
    let surface = rt.attribute_index(AttrKind::BuildingMaterialSurface, &name);
    if surface > 0.0 {
        rt.rt().state.material = surface;
    }
}
/// DEFINE MATERIAL name type, surface red, green, blue, ...: a material of the part's own (ADDITIONAL_DATA ends the list).
fn cmd_define_material(rt: &mut dyn Rt, args: &[Expr]) {
    if args.len() < 2 {
        return;
    }
    let name = rt.string(&args[0]);
    let ty = rt.number(&args[1]);
    let rest = &args[2..];
    let stop = rest.iter().position(|e| kw_is(&rt.keyword(e), "ADDITIONAL_DATA"));
    let v = rt.numbers(stop.map_or(rest, |s| &rest[..s]), 0);
    let clamp = |x: Option<f64>| -> f64 {
        match x {
            Some(x) if x.is_finite() => js::min(1.0, js::max(0.0, x)),
            _ => 0.0,
        }
    };
    let kind = ty % 10.0;
    let general = kind == 0.0;
    let texture: Option<f64> = if general {
        if ty >= 10.0 {
            v.get(18).copied()
        } else {
            None
        }
    } else if ty >= 10.0 {
        v.get(5).copied()
    } else {
        None
    };
    let mask = match texture {
        Some(t) if t > 0.0 => rt.rt().materials.texture_mask(t),
        _ => None,
    };
    let transparency = if general {
        clamp(v.get(6).copied())
    } else if kind == 4.0 {
        0.7
    } else {
        0.0
    };
    let picture = match (mask, texture) {
        (Some(_), Some(t)) => rt.rt().materials.texture_picture(t).cloned(),
        _ => None,
    };
    let m = DefinedMaterial {
        rgb: [clamp(v.first().copied()), clamp(v.get(1).copied()), clamp(v.get(2).copied())],
        transparency,
        textured: mask.is_some(),
        cut_out: mask.is_some_and(|mk| (js::to_int32(mk) & 1) == 1),
        picture,
    };
    rt.rt().materials.define(&name, m);
}
/// A defined picture as the TypeScript's DefinedPicture.
pub fn picture_tree(p: &DefinedPicture) -> Tree {
    Tree::Obj(vec![("key".into(), Tree::Str16(p.key.clone())), ("width".into(), Tree::Num(p.width)), ("height".into(), Tree::Num(p.height))])
}
/// DEFINE TEXTURE name picture, width, height, mask, angle: a picture a material can be painted with.
fn cmd_define_texture(rt: &mut dyn Rt, args: &[Expr]) {
    if args.is_empty() {
        return;
    }
    let name = rt.string(&args[0]);
    let mask = if args.len() > 4 { rt.number(&args[4]) } else { 0.0 };
    if args.len() < 4 {
        rt.rt().materials.define_texture(&name, mask, None);
        return;
    }
    let shown = rt.value(&args[1]);
    let width = rt.number(&args[2]);
    let height = rt.number(&args[3]);
    let materials = &mut rt.rt().materials;
    let key: Units = match &shown {
        Value::Str(s) => jsx::trim(s).to_vec(),
        Value::Num(n) if n.is_finite() && n.fract() == 0.0 && *n > 0.0 && !materials.file.is_empty() && materials.macros == 0 => {
            let mut k = materials.file.clone();
            k.push(b'#' as u16);
            k.extend(js::num_to_string(*n).encode_utf16());
            k
        }
        _ => Vec::new(),
    };
    let sized = |v: f64| v > 0.0 && v < 1e6;
    let picture = (!key.is_empty() && sized(width) && sized(height)).then_some(DefinedPicture { key, width, height });
    materials.define_texture(&name, mask, picture);
}
/// RESOL, TOLER and RADIUS each replace the others.
fn cmd_resol(rt: &mut dyn Rt, args: &[Expr]) {
    let v = match args.first() {
        Some(e) => rt.number(e),
        None => 36.0,
    };
    let s = &mut rt.rt().state;
    s.resol = v;
    s.toler = None;
    s.radius = None;
}
fn cmd_toler(rt: &mut dyn Rt, args: &[Expr]) {
    let v = match args.first() {
        Some(e) => rt.number(e),
        None => 0.0,
    };
    let s = &mut rt.rt().state;
    s.toler = Some(v);
    s.radius = None;
}
fn cmd_radius(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    let min = at(&n, 0, 0.0);
    let max = at(&n, 1, min);
    let s = &mut rt.rt().state;
    s.radius = Some((min, max));
    s.toler = None;
}
fn cmd_model(rt: &mut dyn Rt, args: &[Expr]) {
    let k = match args.first() {
        Some(e) => rt.keyword(e),
        None => None,
    };
    if kw_is(&k, "SOLID") {
        rt.rt().state.model = ModelKind::Solid;
    } else if kw_is(&k, "SURFACE") {
        rt.rt().state.model = ModelKind::Surface;
    } else if kw_is(&k, "WIRE") {
        rt.rt().state.model = ModelKind::Wire;
    } else {
        rt.warn(&jsx::ascii("MODEL"));
    }
}
fn cmd_shadow(rt: &mut dyn Rt, args: &[Expr]) {
    let k = match args.first() {
        Some(e) => rt.keyword(e),
        None => None,
    };
    let on = if kw_is(&k, "ON") {
        true
    } else if kw_is(&k, "OFF") {
        false
    } else {
        match args.first() {
            Some(e) => truthy(&rt.value(e)),
            None => true,
        }
    };
    rt.rt().state.shadow = on;
}
/// PUT: an array puts its values one by one.
fn cmd_put(rt: &mut dyn Rt, args: &[Expr]) {
    for a in args {
        let v = rt.value(a);
        match &v {
            Value::Arr(arr) => {
                let items: Vec<Value> = arr.borrow().data.clone();
                for x in &items {
                    let c = rt.copy_for_assign(x);
                    rt.rt().buffer.push(c);
                }
            }
            _ => {
                let c = rt.copy_for_assign(&v);
                rt.rt().buffer.push(c);
            }
        }
    }
}
fn cmd_noop(_rt: &mut dyn Rt, _args: &[Expr]) {}

/// The commands the interpreter owns, by name (interp.ts's registerCommands).
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "ADD" => cmd_add as Command,
        "ADDX" => cmd_addx,
        "ADDY" => cmd_addy,
        "ADDZ" => cmd_addz,
        "ADD2" => cmd_add2,
        "ROT" => cmd_rot,
        "ROTX" => cmd_rotx,
        "ROTY" => cmd_roty,
        "ROTZ" => cmd_rotz,
        "ROT2" => cmd_rot2,
        "MUL" => cmd_mul,
        "MULX" => cmd_mulx,
        "MULY" => cmd_muly,
        "MULZ" => cmd_mulz,
        "MUL2" => cmd_mul2,
        "XFORM" => cmd_xform,
        "DEL" => cmd_del,
        "DEL TOP" => cmd_del_top,
        "PEN" => cmd_pen,
        "MATERIAL" | "SET MATERIAL" => cmd_material,
        "BUILDING_MATERIAL" | "SET BUILDING_MATERIAL" => cmd_building_material,
        "DEFINE MATERIAL" => cmd_define_material,
        "DEFINE TEXTURE" => cmd_define_texture,
        "RESOL" => cmd_resol,
        "TOLER" => cmd_toler,
        "RADIUS" => cmd_radius,
        "MODEL" => cmd_model,
        "SHADOW" => cmd_shadow,
        "PUT" => cmd_put,
        "PRINT" | "HOTSPOT" | "HOTLINE" | "HOTARC" | "VALUES" | "VALUES{2}" | "LOCK" | "HIDEPARAMETER" | "FILE_DEPENDENCE"
        | "RICHTEXT" | "SECT_FILL" | "SECT_ATTRS" | "WALLNICHE" => cmd_noop as Command,
        // the 2D commands (prims2d.rs) come after the interpreter's own, as commands.ts's import order has them
        // the prism and 3D commands (prisms.rs, prims3d.rs), then the 2D ones (prims2d.rs), as commands.ts's import order has them
        _ => {
            return super::cuts::command_of(name).or_else(|| super::prisms::command_of(name)).or_else(|| super::prims3d::command_of(name)).or_else(|| super::sweeps::command_of(name)).or_else(|| super::primitives::command_of(name)).or_else(|| super::binary::command_of(name)).or_else(|| super::prims2d::command_of(name))
        }
    })
}

// ---- operation 320: the run, as the TypeScript's run leaves it ----------------------------------------

/// The REQUEST answers a run replays: for each request name, its value (None falls back to the built-in table) and its outs.
struct Replay {
    answers: HashMap<Units, (Option<f64>, Vec<Option<Value>>)>,
}

impl RequestHost for Replay {
    fn answer(&self, name: &[u16], _arg: &Value, io: &mut dyn RequestIo) -> Option<f64> {
        let (value, outs) = self.answers.get(name)?;
        let v = (*value)?;
        io.outs(outs);
        Some(v)
    }
}

fn units_of(t: &Tree) -> Units {
    match t {
        Tree::Str(s) => jsx::ascii(s),
        Tree::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// A list of values: an array, or a packed number[] as its numbers.
fn list(t: &Tree) -> Vec<Tree> {
    match t {
        Tree::Arr(v) => v.clone(),
        Tree::Nums(v) | Tree::F64s(v) => v.iter().map(|&x| Tree::Num(x)).collect(),
        _ => Vec::new(),
    }
}

/// A Map's pairs (a JavaScript Map crosses as a Map).
fn pairs(t: &Tree) -> Vec<(Tree, Tree)> {
    match t {
        Tree::Map(p) => p.clone(),
        _ => Vec::new(),
    }
}

/// The bodies a run's input gives for PROJECT2: [{ closed, faces: [{ pts: [[x, y, z]…], material }…] }…].
fn bodies_in(t: &Tree) -> Vec<Body> {
    list(t)
        .iter()
        .map(|b| Body {
            closed: b.get("closed").as_bool().unwrap_or(false),
            faces: list(b.get("faces"))
                .iter()
                .map(|f| Face {
                    pts: list(f.get("pts"))
                        .iter()
                        .map(|p| {
                            let n = p.nums().unwrap_or_default();
                            [at(&n, 0, 0.0), at(&n, 1, 0.0), at(&n, 2, 0.0)]
                        })
                        .collect(),
                    material: f.get("material").as_f64().unwrap_or(0.0),
                })
                .collect(),
        })
        .collect()
}

fn kind_of(s: &Units) -> Option<ScriptKind> {
    Some(match String::from_utf16_lossy(s).as_str() {
        "master" => ScriptKind::Master,
        "2d" => ScriptKind::TwoD,
        "3d" => ScriptKind::ThreeD,
        "parameter" => ScriptKind::Parameter,
        _ => return None,
    })
}

fn attr_kind_of(s: &Units) -> Option<AttrKind> {
    Some(match String::from_utf16_lossy(s).as_str() {
        "material" => AttrKind::Material,
        "texture" => AttrKind::Texture,
        "fill" => AttrKind::Fill,
        "lineType" => AttrKind::LineType,
        "pen" => AttrKind::Pen,
        "style" => AttrKind::Style,
        "profile" => AttrKind::Profile,
        "buildingMaterial" => AttrKind::BuildingMaterial,
        "buildingMaterialSurface" => AttrKind::BuildingMaterialSurface,
        _ => return None,
    })
}

fn text_opt(t: &Tree) -> Option<Rc<Units>> {
    match t {
        Tree::Str(_) | Tree::Str16(_) => Some(Rc::new(units_of(t))),
        _ => None,
    }
}

fn to_tree(v: &Value) -> Tree {
    super::runtime_probes::to_tree(v)
}

fn from_tree(t: &Tree) -> Value {
    super::runtime_probes::from_tree(t)
}

fn js_string(u: &[u16]) -> Tree {
    js::string_from_utf16(u)
}

/// Operation 320: runs a script the way the TypeScript's run does. The input: { text, script, vars (a Map), globals (a Map),
/// macros (a Map of name to { master, script2d, script3d (texts or null), params: [[name, value]…] }), requests ([[name, value
/// or null, outs]…]), attributes ([[kind, name, index]…]), budget }. The output: { returned, vars, space {base, stack, products},
/// state, buffer, materials {list, names, textures, masks}, warnings, bodies, plan }. A run the TypeScript must do comes back as
/// to_typescript.
pub fn run_op(input: &Tree) -> Result<Tree, String> {
    let script_text = units_of(input.get("text"));
    let program = match parse(&script_text) {
        Ok(p) => p,
        Err(_) => return Err(wasm::to_typescript("GDL script the interpreter doesn't take")),
    };
    let kind = match kind_of(&units_of(input.get("script"))) {
        Some(k) => k,
        None => return Err(wasm::to_typescript("GDL script kind")),
    };
    let mut vars: VarMap = OrdMap::new();
    for (k, v) in pairs(input.get("vars")) {
        match String::from_utf16(&units_of(&k)) {
            Ok(key) => vars.set(key.as_str(), from_tree(&v)),
            Err(_) => return Err(wasm::to_typescript("a variable name with a lone surrogate")),
        }
    }
    let mut globals: HashMap<Units, Value> = HashMap::new();
    for (k, v) in pairs(input.get("globals")) {
        globals.insert(units_of(&k), from_tree(&v));
    }
    let mut macros: HashMap<Units, MacroSrc> = HashMap::new();
    for (k, v) in pairs(input.get("macros")) {
        let params = list(v.get("params"))
            .iter()
            .map(|p| {
                let items = list(p);
                let name = units_of(items.first().unwrap_or(&Tree::Undefined));
                let value = from_tree(items.get(1).unwrap_or(&Tree::Undefined));
                Param { name, value }
            })
            .collect();
        macros.insert(units_of(&k), MacroSrc::new(params, text_opt(v.get("master")), text_opt(v.get("script2d")), text_opt(v.get("script3d")), None));
    }
    let mut answers: HashMap<Units, (Option<f64>, Vec<Option<Value>>)> = HashMap::new();
    for item in list(input.get("requests")) {
        let parts = list(&item);
        let name = units_of(parts.first().unwrap_or(&Tree::Undefined));
        let value = parts.get(1).and_then(|t| t.as_f64());
        let outs = list(parts.get(2).unwrap_or(&Tree::Undefined))
            .iter()
            .map(|t| if matches!(t, Tree::Null | Tree::Undefined) { None } else { Some(from_tree(t)) })
            .collect();
        answers.insert(name, (value, outs));
    }
    let mut attrs: Vec<(AttrKind, Units, f64)> = Vec::new();
    for item in list(input.get("attributes")) {
        let parts = list(&item);
        let kind = attr_kind_of(&units_of(parts.first().unwrap_or(&Tree::Undefined)));
        let name = units_of(parts.get(1).unwrap_or(&Tree::Undefined));
        let index = parts.get(2).and_then(|t| t.as_f64()).unwrap_or(0.0);
        if let Some(k) = kind {
            attrs.push((k, name, index));
        }
    }
    let budget = input.get("budget").as_f64().unwrap_or(DEFAULT_BUDGET as f64) as i64;
    let replay = Replay { answers };
    let macro_of = |n: &[u16]| macros.get(n);
    let attr_of = |kind: AttrKind, n: &[u16]| attrs.iter().find(|(k, name, _)| *k == kind && name.as_slice() == n).map(|x| x.2).unwrap_or(0.0);

    // the part's 3D for PROJECT2 (the check's bodies): given fixed, as the TypeScript's setProjectSource gives them
    let fixed_bodies: Option<Vec<Body>> = if input.get("projectBodies").is_undefined() { None } else { Some(bodies_in(input.get("projectBodies"))) };
    let fixed = || -> Result<(Vec<Body>, OrdMap<Units, f64>), Hand> { Ok((fixed_bodies.clone().unwrap_or_default(), OrdMap::new())) };
    let project: Option<&dyn Fn() -> Result<(Vec<Body>, OrdMap<Units, f64>), Hand>> = if fixed_bodies.is_some() { Some(&fixed) } else { None };
    let mut rt = Runtime::new(kind);
    let mut m = Machine {
        rt: &mut rt,
        budget,
        warnings: OrdMap::new(),
        globals: &globals,
        macros: &macro_of,
        attrs: &attr_of,
        request: Some(&replay),
        project,
        binary: None,
        cache: HashMap::new(),
        depth: 0,
        too_deep: None,
    };
    let returned = match run_frame(&mut m, &mut vars, &program, kind) {
        Ok(r) => r,
        Err(Hand(why)) => return Err(wasm::to_typescript(&why)),
    };
    let warnings: Vec<(Tree, Tree)> = m.warnings.iter().map(|(k, v)| (js_string(k), Tree::Num(*v))).collect();
    let rt: &Runtime = &*m.rt;
    Ok(output(&returned, &vars, rt, warnings))
}

/// The lines drawn in 3D as the TypeScript's: { pts, pen } each.
pub fn wires_tree(wires: &[super::runtime::Wire]) -> Tree {
    Tree::Arr(wires.iter().map(|w| Tree::Obj(vec![("pts".into(), Tree::Arr(w.pts.iter().map(|p| Tree::Nums(p.to_vec())).collect())), ("pen".into(), Tree::Num(w.pen))])).collect())
}

/// The model's bodies as the TypeScript's Model3.out has them: { faces: [{ pts: [[x, y, z]…], material }…], closed }, in
/// the order the TypeScript's body() sets its keys.
fn bodies_tree(bodies: &[super::runtime::Body]) -> Tree {
    Tree::Arr(
        bodies
            .iter()
            .map(|b| {
                let faces = b
                    .faces
                    .iter()
                    .map(|f| {
                        Tree::Obj(vec![
                            ("pts".into(), Tree::Arr(f.pts.iter().map(|p| Tree::Nums(p.to_vec())).collect())),
                            ("material".into(), Tree::Num(f.material)),
                        ])
                    })
                    .collect();
                Tree::Obj(vec![("faces".into(), Tree::Arr(faces)), ("closed".into(), Tree::Bool(b.closed))])
            })
            .collect(),
    )
}

/// The plan's items as the TypeScript's objects: the same keys, in the order the TypeScript sets them (a text's anchor and
/// size are left out where the TypeScript leaves them out).
pub fn plan_tree(items: &[PlanItem]) -> Tree {
    let pt = |p: &[f64; 2]| Tree::Nums(p.to_vec());
    let num = |x: f64| Tree::Num(x);
    Tree::Arr(
        items
            .iter()
            .map(|item| match item {
                PlanItem::Line { a, b, pen, line_type } => Tree::Obj(vec![
                    ("k".into(), Tree::Str("line".into())),
                    ("a".into(), pt(a)),
                    ("b".into(), pt(b)),
                    ("pen".into(), num(*pen)),
                    ("lineType".into(), num(*line_type)),
                ]),
                PlanItem::Arc { c, r, from, to, pen, line_type } => Tree::Obj(vec![
                    ("k".into(), Tree::Str("arc".into())),
                    ("c".into(), pt(c)),
                    ("r".into(), num(*r)),
                    ("from".into(), num(*from)),
                    ("to".into(), num(*to)),
                    ("pen".into(), num(*pen)),
                    ("lineType".into(), num(*line_type)),
                ]),
                PlanItem::Poly { contours, edges, pen, line_type, fill } => Tree::Obj(vec![
                    ("k".into(), Tree::Str("poly".into())),
                    ("contours".into(), Tree::Arr(contours.iter().map(|c| Tree::Arr(c.iter().map(pt).collect())).collect())),
                    (
                        "edges".into(),
                        Tree::Arr(edges.iter().map(|e| Tree::Arr(e.iter().map(|&b| Tree::Bool(b)).collect())).collect()),
                    ),
                    ("pen".into(), num(*pen)),
                    ("lineType".into(), num(*line_type)),
                    (
                        "fill".into(),
                        match fill {
                            Some(f) => Tree::Obj(vec![
                                ("pattern".into(), num(f.pattern)),
                                ("pen".into(), num(f.pen)),
                                ("background".into(), num(f.background)),
                            ]),
                            None => Tree::Null,
                        },
                    ),
                ]),
                PlanItem::Text { at, text, angle, style, pen, anchor, size } => {
                    let mut v = vec![
                        ("k".into(), Tree::Str("text".into())),
                        ("at".into(), pt(at)),
                        ("text".into(), js_string(text)),
                        ("angle".into(), num(*angle)),
                        ("style".into(), js_string(style)),
                        ("pen".into(), num(*pen)),
                    ];
                    if let Some(a) = anchor {
                        v.push(("anchor".into(), num(*a)));
                    }
                    if let Some(s) = size {
                        v.push(("size".into(), num(*s)));
                    }
                    Tree::Obj(v)
                }
            })
            .collect(),
    )
}

fn output(returned: &[Value], vars: &VarMap, rt: &Runtime, warnings: Vec<(Tree, Tree)>) -> Tree {
    let mat = |m: &Mat| Tree::Nums(m.to_vec());
    let space = Tree::Obj(vec![
        ("base".into(), Tree::Num(rt.space.base as f64)),
        ("stack".into(), Tree::Arr(rt.space.stack_mats().iter().map(mat).collect())),
        ("products".into(), Tree::Arr(rt.space.product_mats().iter().map(mat).collect())),
    ]);
    let s = &rt.state;
    let model = match s.model {
        ModelKind::Solid => "solid",
        ModelKind::Surface => "surface",
        ModelKind::Wire => "wire",
    };
    let state = Tree::Obj(vec![
        ("pen".into(), Tree::Num(s.pen)),
        ("material".into(), Tree::Num(s.material)),
        ("lineType".into(), Tree::Num(s.line_type)),
        ("fill".into(), Tree::Num(s.fill)),
        ("resol".into(), Tree::Num(s.resol)),
        ("toler".into(), s.toler.map_or(Tree::Null, Tree::Num)),
        ("radius".into(), s.radius.map_or(Tree::Null, |(a, b)| Tree::Arr(vec![Tree::Num(a), Tree::Num(b)]))),
        ("model".into(), Tree::Str(model.to_string())),
        ("shadow".into(), Tree::Bool(s.shadow)),
        ("style".into(), js_string(&s.style)),
    ]);
    let mats: &PartMaterials = &rt.materials;
    let materials = Tree::Obj(vec![
        (
            "list".into(),
            Tree::Arr(
                mats.defined()
                    .iter()
                    .map(|d| {
                        let mut look = vec![
                            ("rgb".into(), Tree::Nums(d.rgb.to_vec())),
                            ("transparency".into(), Tree::Num(d.transparency)),
                            ("textured".into(), Tree::Bool(d.textured)),
                            ("cutOut".into(), Tree::Bool(d.cut_out)),
                        ];
                        if let Some(p) = &d.picture {
                            look.push(("picture".into(), picture_tree(p)));
                        }
                        Tree::Obj(look)
                    })
                    .collect(),
            ),
        ),
        (
            "names".into(),
            Tree::Arr(mats.names_sorted().iter().map(|(k, i)| Tree::Arr(vec![js_string(k), Tree::Num(*i)])).collect()),
        ),
        (
            "textures".into(),
            Tree::Arr(
                mats.textures_sorted()
                    .iter()
                    .map(|(k, i, mk)| Tree::Arr(vec![js_string(k), Tree::Num(*i), Tree::Num(*mk)]))
                    .collect(),
            ),
        ),
        ("masks".into(), Tree::Nums(mats.mask_list().to_vec())),
    ]);
    let var_pairs: Vec<(Tree, Tree)> = vars.iter().map(|(k, v)| (Tree::Str(k.clone()), to_tree(v))).collect();
    Tree::Obj(vec![
        ("returned".into(), Tree::Arr(returned.iter().map(to_tree).collect())),
        ("vars".into(), Tree::Map(var_pairs)),
        ("space".into(), space),
        ("state".into(), state),
        ("buffer".into(), Tree::Arr(rt.buffer.iter().map(to_tree).collect())),
        ("materials".into(), materials),
        ("warnings".into(), Tree::Map(warnings)),
        ("bodies".into(), bodies_tree(&rt.model.out)),
        ("wires".into(), wires_tree(&rt.model.wires)),
        ("plan".into(), plan_tree(&rt.plan.out)),
    ])
}

/// The host's run of one script (gdl_host.rs, runPart's drawing): `rt` is the drawing's Runtime, `vars` the script's variables
/// (updated in place), and the globals, macros and attribute indices come from the host. Gives the warnings the run counted, in
/// the order it counted them; Err(Hand) where the TypeScript must do the run.
pub fn run_host<'a>(
    rt: &'a mut Runtime,
    prog: &Program,
    kind: ScriptKind,
    vars: &mut VarMap,
    globals: &'a HashMap<Units, Value>,
    macros: &'a dyn Fn(&[u16]) -> Option<&'a MacroSrc>,
    attrs: &'a dyn Fn(AttrKind, &[u16]) -> f64,
    request: Option<&'a dyn RequestHost>,
    budget: i64,
) -> Result<OrdMap<Units, f64>, Hand> {
    run_host_project(rt, prog, kind, vars, globals, macros, attrs, request, None, None, budget)
}

/// run_host with the part's 3D source for PROJECT2 (`project`: None where the run has none) and its binary 3D model for BINARY.
#[allow(clippy::too_many_arguments)]
pub fn run_host_project<'a>(
    rt: &'a mut Runtime,
    prog: &Program,
    kind: ScriptKind,
    vars: &mut VarMap,
    globals: &'a HashMap<Units, Value>,
    macros: &'a dyn Fn(&[u16]) -> Option<&'a MacroSrc>,
    attrs: &'a dyn Fn(AttrKind, &[u16]) -> f64,
    request: Option<&'a dyn RequestHost>,
    project: Option<&'a dyn Fn() -> Result<(Vec<Body>, OrdMap<Units, f64>), Hand>>,
    binary: PartBinary,
    budget: i64,
) -> Result<OrdMap<Units, f64>, Hand> {
    let mut m = Machine {
        rt,
        budget,
        warnings: OrdMap::new(),
        globals,
        macros,
        attrs,
        request,
        project,
        binary,
        cache: HashMap::new(),
        depth: 0,
        too_deep: None,
    };
    run_frame(&mut m, vars, prog, kind)?;
    Ok(m.warnings)
}
