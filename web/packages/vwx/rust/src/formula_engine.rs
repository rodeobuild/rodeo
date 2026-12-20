//! engine.ts in Rust: works a worksheet formula's tree out to its value, and says why a tree isn't worked out (`unsupported`).
//!
//! Values are `Val`: a number, text (UTF-16 units, as the TypeScript's strings are), a truth value, null, or a formula
//! error (`Val::Err`, the message the TypeScript's `{ error }` carries). A JavaScript throw is an `Err(String)` of the
//! same message; a hand-off to the TypeScript is `Err(to_typescript(..))`.
//!
//! What the engine reads comes in as plain tables, because the TypeScript's callbacks can't cross:
//! - `Universe`: the cells of a worksheet (`cell(row, col)`), a sparse table; a cell it doesn't hold is null. Keys
//!   are the TypeScript's own `"row,col"` keys, so -0 is 0 and NaN is one key.
//! - `Sheets`: the other worksheets' universes by name (`sheetCell`).
//! - `ObjectAccess` (`object`) and `CriteriaAccess` (`criteriaCall`): traits the caller implements. The probe
//!   implements them over tables, the check over the same tables in TypeScript.
//!
//! Where the TypeScript compares or changes the case of text (toUpperCase, the `i` flag), the text is ASCII or the
//! module hands the call to the TypeScript: the case rules of JavaScript and Rust agree on ASCII, and nothing else is
//! proven. A range is read over the cells the universe holds (a range's other cells are null, and a null cell
//! neither counts nor errors), in the TypeScript's row-major order, so the first error is the same one.

use crate::formula_ast::{Node, Units};
use crate::formula_names as n;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use std::collections::{HashMap, HashSet};

pub const ERR_VALUE: &str = "#VALUE!";
pub const ERR_DIV0: &str = "#DIV 0!";
pub const ERR_NAME: &str = "#NAME?";
pub const ERR_CVAL: &str = "#CVAL?";
pub const ERR_OPCODE: &str = "#OPCODE?";

const DATABASE: f64 = 0x029a as f64;
const CONCAT: f64 = 0x00f3 as f64;

const FN_SUM: f64 = -101.0;
const FN_AVERAGE: f64 = -102.0;
const FN_MIN: f64 = -103.0;
const FN_MAX: f64 = -104.0;
const FN_ABS: f64 = -105.0;
const FN_INT: f64 = -106.0;
const FN_ROUND: f64 = -107.0;
const FN_SQRT: f64 = -108.0;
const FN_SIN: f64 = -109.0;
const FN_COS: f64 = -110.0;
const FN_TAN: f64 = -111.0;
const FN_ASIN: f64 = -112.0;
const FN_ACOS: f64 = -113.0;
const FN_ATAN: f64 = -114.0;
const FN_DEG2RAD: f64 = -115.0;
const FN_RAD2DEG: f64 = -116.0;
const FN_EXP: f64 = -117.0;
const FN_LN: f64 = -118.0;
const FN_LOG: f64 = -119.0;
const FN_VALUE: f64 = -120.0;
const FN_SUBSTRING: f64 = -121.0;

/// The `FN` table of names.ts (settled and unsettled function ids are all in names.ts; these are the unsettled ones).
pub const UNSETTLED: &[f64] = &[
    FN_SUM, FN_AVERAGE, FN_MIN, FN_MAX, FN_ABS, FN_INT, FN_ROUND, FN_SQRT, FN_SIN, FN_COS, FN_TAN, FN_ASIN, FN_ACOS, FN_ATAN,
    FN_DEG2RAD, FN_RAD2DEG, FN_EXP, FN_LN, FN_LOG, FN_VALUE, FN_SUBSTRING,
];

/// A value the engine works with (`Value` in ast.ts): a number, text, a truth value, null, or a formula error.
#[derive(Clone, Debug, PartialEq)]
pub enum Val {
    Null,
    Bool(bool),
    Num(f64),
    Text(Units),
    Err(String),
}

fn err(e: &str) -> Val {
    Val::Err(e.to_string())
}

/// A formula error value, as the TypeScript's `{ error }` (for a caller giving the value of a missing sheet).
pub fn err_value(e: &str) -> Val {
    err(e)
}

fn is_err(v: &Val) -> bool {
    matches!(v, Val::Err(_))
}

/// The key a cell is held under: the TypeScript's `${row},${col}` identifies a number by its value (-0 is 0, NaN is one).
pub type Key = (u64, u64);

fn bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        f64::NAN.to_bits()
    } else {
        x.to_bits()
    }
}

pub fn key_of(row: f64, col: f64) -> Key {
    (bits(row), bits(col))
}

/// The cells a table holds: each position's value, by key, and the positions in the table's order.
#[derive(Default)]
pub struct Universe {
    pub cells: HashMap<Key, Val>,
    pub positions: Vec<(f64, f64)>,
}

impl Universe {
    pub fn set(&mut self, row: f64, col: f64, v: Val) {
        let k = key_of(row, col);
        if self.cells.insert(k, v).is_none() {
            self.positions.push((row, col));
        }
    }
    pub fn get(&self, row: f64, col: f64) -> Val {
        self.cells.get(&key_of(row, col)).cloned().unwrap_or(Val::Null)
    }
}

/// The other worksheets' cells, by sheet name.
pub type Sheets = HashMap<Units, Universe>;

/// The object a database column (or the engine's test) reads: its fields, its count, and its functions. Ok(None) is
/// undefined in the TypeScript; Err is a throw.
pub trait ObjectAccess {
    fn field(&self, rec: &[u16], field: &[u16]) -> Result<Option<Val>, String>;
    fn count(&self) -> f64;
    fn call(&self, fun: f64, args: &[Val]) -> Result<Option<Val>, String>;
}

/// What a plain cell's `criteriaCall` is: a function over the objects the criteria select.
pub trait CriteriaAccess {
    fn call(&self, fun: f64, args: &[Node]) -> Result<Option<Val>, String>;
}

// ---- conversions ---------------------------------------------------------------------------------------------

/// `numberOf` in engine.ts: null is 0, a truth value 1 or 0, a text that is a decimal number (after trim) is that number.
pub fn number_of(v: &Val) -> Option<f64> {
    match v {
        Val::Num(x) => Some(*x),
        Val::Null => Some(0.0),
        Val::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        Val::Text(u) => {
            // a lone surrogate is never a digit, and trim removes no surrogate, so such text is not a number
            let s = String::from_utf16(u).ok()?;
            let t = js::trim(&s);
            if numeric_text(t) {
                Some(js::to_number(t))
            } else {
                None
            }
        }
        Val::Err(_) => None,
    }
}

/// /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/
fn numeric_text(t: &str) -> bool {
    let b = t.as_bytes();
    let len = b.len();
    let mut i = 0;
    if i < len && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let digits = |i: &mut usize| {
        let s = *i;
        while *i < len && b[*i].is_ascii_digit() {
            *i += 1;
        }
        *i - s
    };
    if digits(&mut i) > 0 {
        if i < len && b[i] == b'.' {
            i += 1;
            digits(&mut i);
        }
    } else {
        if !(i < len && b[i] == b'.') {
            return false;
        }
        i += 1;
        if digits(&mut i) == 0 {
            return false;
        }
    }
    if i < len && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < len && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        if digits(&mut i) == 0 {
            return false;
        }
    }
    i == len
}

/// `textOf`: null is "", a number its shortest text, a truth value TRUE or FALSE (ASCII, so as bytes).
fn text_of_ascii(v: &Val) -> Result<Vec<u8>, String> {
    Ok(match v {
        Val::Text(u) => {
            if u.iter().any(|&c| c >= 0x80) {
                return Err(to_typescript("text that isn't ASCII in a case comparison"));
            }
            u.iter().map(|&c| c as u8).collect()
        }
        Val::Num(x) => js::num_to_string(*x).into_bytes(),
        Val::Bool(b) => (if *b { "TRUE" } else { "FALSE" }).as_bytes().to_vec(),
        Val::Null | Val::Err(_) => Vec::new(),
    })
}

fn upper_ascii(mut b: Vec<u8>) -> Vec<u8> {
    b.make_ascii_uppercase();
    b
}

/// `truthOf`: a truth value, a number not 0, null false, TRUE or FALSE (as text, trimmed), a numeric text not 0.
fn truth_of(v: &Val) -> Result<Option<bool>, String> {
    Ok(match v {
        Val::Bool(b) => Some(*b),
        Val::Null => Some(false),
        Val::Num(x) => Some(*x != 0.0),
        Val::Text(u) => {
            if u.iter().any(|&c| c >= 0x80) {
                return Err(to_typescript("text that isn't ASCII in TRUE or FALSE"));
            }
            let s = String::from_utf16(u).map_err(|_| to_typescript("text that isn't ASCII in TRUE or FALSE"))?;
            let up = js::trim(&s).to_ascii_uppercase();
            if up == "TRUE" {
                Some(true)
            } else if up == "FALSE" {
                Some(false)
            } else {
                number_of(v).map(|x| x != 0.0)
            }
        }
        Val::Err(_) => None,
    })
}

/// `compareValues`: -1, 0 or 1; numbers by value where both read as numbers, else texts case-insensitively.
pub fn compare_values(a: &Val, b: &Val) -> Result<i32, String> {
    if !(matches!(a, Val::Text(_)) && matches!(b, Val::Text(_))) {
        if let (Some(x), Some(y)) = (number_of(a), number_of(b)) {
            return Ok(if x < y {
                -1
            } else if x > y {
                1
            } else {
                0
            });
        }
    }
    let s = upper_ascii(text_of_ascii(a)?);
    let t = upper_ascii(text_of_ascii(b)?);
    Ok(match s.cmp(&t) {
        std::cmp::Ordering::Less => -1,
        std::cmp::Ordering::Equal => 0,
        std::cmp::Ordering::Greater => 1,
    })
}

/// A criteria word's pattern (`*` any run, `?` one character) matched against the text, the whole text, case-insensitively.
/// ASCII only: non-ASCII in either hands the call to the TypeScript.
pub fn wildcard_match(pattern: &[u16], text: &[u16]) -> Result<bool, String> {
    if pattern.iter().chain(text.iter()).any(|&c| c >= 0x80) {
        return Err(to_typescript("a wildcard with text that isn't ASCII"));
    }
    let p: Vec<u8> = pattern.iter().map(|&c| c as u8).collect();
    let t: Vec<u8> = text.iter().map(|&c| c as u8).collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star: Option<usize> = None;
    let mut mark = 0usize;
    while ti < t.len() {
        if pi < p.len() && p[pi] == b'*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if pi < p.len() && (p[pi] == b'?' || p[pi].to_ascii_uppercase() == t[ti].to_ascii_uppercase()) {
            pi += 1;
            ti += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return Ok(false);
        }
    }
    while pi < p.len() && p[pi] == b'*' {
        pi += 1;
    }
    Ok(pi == p.len())
}

fn word_text(n: &Node) -> Option<&Units> {
    match n {
        Node::Word { v } => Some(v),
        _ => None,
    }
}

/// The arithmetic of `arith`: + - * / ^ on two values, text that reads as a number counting as that number.
fn arith(op: f64, a: &Val, b: &Val) -> Val {
    let (Some(x), Some(y)) = (number_of(a), number_of(b)) else {
        return err(ERR_VALUE);
    };
    let r = if op == n::OP_ADD {
        x + y
    } else if op == n::OP_SUB {
        x - y
    } else if op == n::MUL {
        x * y
    } else if op == n::OP_DIV {
        if y == 0.0 {
            return err(ERR_DIV0);
        }
        x / y
    } else if op == n::OP_POW {
        if x == 0.0 && y < 0.0 {
            return err(ERR_DIV0);
        }
        js::pow(x, y)
    } else {
        return err(ERR_OPCODE);
    };
    if r.is_finite() {
        Val::Num(r)
    } else {
        err(ERR_VALUE)
    }
}

/// `Val` as the TypeScript's Value (for a probe's output).
pub fn to_value(v: &Val) -> rodeo_format::Value {
    use rodeo_format::Value;
    match v {
        Val::Null => Value::Null,
        Val::Bool(b) => Value::Bool(*b),
        Val::Num(x) => Value::Num(*x),
        Val::Text(u) => crate::formula_ast::text_value(u),
        Val::Err(e) => rodeo_format::Obj::new().set("error", e.as_str()).into(),
    }
}

/// A TypeScript Value as `Val`; None for undefined (what a lookup that finds nothing gives).
pub fn from_value(v: &rodeo_format::Value) -> Option<Val> {
    use rodeo_format::Value;
    match v {
        Value::Undefined => None,
        Value::Null => Some(Val::Null),
        Value::Bool(b) => Some(Val::Bool(*b)),
        Value::Num(x) => Some(Val::Num(*x)),
        Value::Str(_) | Value::Str16(_) => Some(Val::Text(crate::formula_ast::units_of(v))),
        Value::Obj(_) => match v.get("error") {
            Value::Str(e) => Some(Val::Err(e.clone())),
            _ => None,
        },
        _ => None,
    }
}

// ---- evaluation ----------------------------------------------------------------------------------------------

/// What a tree is evaluated against: the cells (plain, or a worksheet's formula cells worked out through `value_at`), the
/// other sheets, the position of the formula, the object and the criteria provider. Also the memo of `evaluateSheet`.
pub struct Ctx<'a> {
    /// the plain cells (the base): read for a cell that isn't a formula; None with `formulas` None: no cell reads
    pub base: Option<&'a Universe>,
    /// evaluateSheet's formula cells by key, read through `value_at`
    pub formulas: Option<&'a HashMap<Key, (f64, f64, &'a Node)>>,
    pub sheets: Option<&'a Sheets>,
    pub at: Option<(f64, f64)>,
    pub object: Option<&'a dyn ObjectAccess>,
    pub criteria: Option<&'a dyn CriteriaAccess>,
    /// every position a range can hold a value at (the base's and the formula cells'), for the range reads
    pub positions: Vec<(f64, f64)>,
    /// what a sheet reference to a worksheet not in `sheets` gives (the editor's sheetCell says #OBJ!); None: null
    pub missing_sheet: Option<Val>,
    done: HashMap<Key, Val>,
    /// evaluateSheet's results in the order each was worked out (the TypeScript's Map order)
    pub order: Vec<((f64, f64), Val)>,
    active: HashSet<Key>,
    depth: usize,
}

/// How deep a tree the engine works out itself (see `Ctx::eval`).
pub const MAX_DEPTH: usize = 400;

impl<'a> Ctx<'a> {
    pub fn new(base: Option<&'a Universe>) -> Ctx<'a> {
        let positions = base.map(|b| b.positions.clone()).unwrap_or_default();
        Ctx {
            base,
            formulas: None,
            sheets: None,
            at: None,
            object: None,
            criteria: None,
            positions,
            missing_sheet: None,
            done: HashMap::new(),
            order: Vec::new(),
            active: HashSet::new(),
            depth: 0,
        }
    }

    /// The value of a cell: a formula cell's worked out value in evaluateSheet, else the base's (null when it holds none).
    fn cell(&mut self, row: f64, col: f64) -> Result<Val, String> {
        if self.formulas.is_some() {
            return self.value_at(row, col);
        }
        Ok(self.base.map(|b| b.get(row, col)).unwrap_or(Val::Null))
    }

    fn has_cells(&self) -> bool {
        self.formulas.is_some() || self.base.is_some()
    }

    /// `valueAt` in evaluateSheet: a formula cell is worked out once, a cycle gives #CVAL?.
    fn value_at(&mut self, row: f64, col: f64) -> Result<Val, String> {
        let key = key_of(row, col);
        if let Some(v) = self.done.get(&key) {
            return Ok(v.clone());
        }
        let node = match self.formulas.and_then(|f| f.get(&key)) {
            Some((_, _, node)) => *node,
            None => return Ok(self.base.map(|b| b.get(row, col)).unwrap_or(Val::Null)),
        };
        if self.active.contains(&key) {
            return Ok(err(ERR_CVAL));
        }
        self.active.insert(key);
        let saved = self.at.replace((row, col));
        let v = self.eval(node)?;
        self.at = saved;
        self.active.remove(&key);
        self.done.insert(key, v.clone());
        self.order.push(((row, col), v.clone()));
        Ok(v)
    }

    /// `evaluate`: the value of `node`. A formula's own faults are values (`Val::Err`); `Err` is a throw or a hand-off.
    /// A tree nested deeper than MAX_DEPTH is handed to the TypeScript (the check measures that the stack holds this depth).
    pub fn eval(&mut self, node: &Node) -> Result<Val, String> {
        self.depth += 1;
        let r = if self.depth > MAX_DEPTH {
            Err(to_typescript("a formula nested deeper than the module works"))
        } else {
            self.eval_node(node)
        };
        self.depth -= 1;
        r
    }

    fn eval_node(&mut self, node: &Node) -> Result<Val, String> {
        Ok(match node {
            Node::Num { v } | Node::Int { v } => Val::Num(*v),
            Node::Str { v, .. } => Val::Text(v.clone()),
            Node::Bool { v } => Val::Bool(*v),
            Node::Word { .. } => err(ERR_NAME),
            Node::Paren { a } => self.eval(a)?,
            Node::Field { rec, field, .. } => {
                let Some(obj) = self.object else {
                    return Ok(err(ERR_OPCODE));
                };
                match obj.field(rec, field)? {
                    Some(v) => v,
                    None => err(ERR_NAME),
                }
            }
            Node::Cell(c) => {
                if !self.has_cells() {
                    return Ok(err(ERR_OPCODE));
                }
                self.cell(c.row, c.col)?
            }
            Node::Sheet { sheet, d_row, d_col, .. } => {
                let (Some(sheets), Some((ar, ac))) = (self.sheets, self.at) else {
                    return Ok(err(ERR_OPCODE));
                };
                let row = ar + d_row;
                let col = ac + d_col;
                if row < 0.0 || col < 0.0 {
                    return Ok(err(ERR_VALUE));
                }
                match sheets.get(sheet) {
                    Some(u) => u.get(row, col),
                    None => self.missing_sheet.clone().unwrap_or(Val::Null),
                }
            }
            Node::Range { .. } => err(ERR_VALUE),
            Node::Neg { a } => {
                let v = self.eval(a)?;
                if is_err(&v) {
                    return Ok(v);
                }
                match number_of(&v) {
                    Some(x) => Val::Num(0.0 - x),
                    None => err(ERR_VALUE),
                }
            }
            Node::If { test, then, els } => {
                let t = self.eval(test)?;
                if is_err(&t) {
                    return Ok(t);
                }
                match truth_of(&t)? {
                    Some(b) => self.eval(if b { then } else { els })?,
                    None => err(ERR_VALUE),
                }
            }
            Node::Set { .. } | Node::Kw { .. } => err(ERR_OPCODE),
            Node::Post { a, .. } => {
                let a = self.eval(a)?;
                if is_err(&a) {
                    return Ok(a);
                }
                match self.object {
                    Some(obj) => obj.call(n::POST, &[a])?.unwrap_or(err(ERR_OPCODE)),
                    None => err(ERR_OPCODE),
                }
            }
            Node::Op { op, a, b } => self.eval_op(*op, a, b)?,
            Node::Call { fnid, args, .. } => self.eval_call(*fnid, args)?,
        })
    }

    fn eval_op(&mut self, op: f64, a: &Node, b: &Node) -> Result<Val, String> {
        if op == n::IN {
            return Ok(err(ERR_OPCODE));
        }
        if op == n::EQ || op == n::NE {
            let pa = word_text(a);
            let pb = word_text(b);
            if let Some(pattern) = pa.or(pb) {
                let other = if pa.is_some() { b } else { a };
                let v = self.eval(other)?;
                if is_err(&v) {
                    return Ok(v);
                }
                let text = text_units(&v);
                let hit = wildcard_match(pattern, &text)?;
                return Ok(Val::Bool(if op == n::EQ { hit } else { !hit }));
            }
        }
        let av = self.eval(a)?;
        if is_err(&av) {
            return Ok(av);
        }
        let bv = self.eval(b)?;
        if is_err(&bv) {
            return Ok(bv);
        }
        Ok(if op == n::AND || op == n::OR {
            let (Some(x), Some(y)) = (truth_of(&av)?, truth_of(&bv)?) else {
                return Ok(err(ERR_VALUE));
            };
            Val::Bool(if op == n::AND { x && y } else { x || y })
        } else if op == n::EQ {
            Val::Bool(compare_values(&av, &bv)? == 0)
        } else if op == n::NE {
            Val::Bool(compare_values(&av, &bv)? != 0)
        } else if op == n::OP_LT {
            Val::Bool(compare_values(&av, &bv)? < 0)
        } else if op == n::OP_GT {
            Val::Bool(compare_values(&av, &bv)? > 0)
        } else if op == n::OP_LE {
            Val::Bool(compare_values(&av, &bv)? <= 0)
        } else if op == n::OP_GE {
            Val::Bool(compare_values(&av, &bv)? >= 0)
        } else if op == n::MUL || op == n::OP_ADD || op == n::OP_SUB || op == n::OP_DIV || op == n::OP_POW {
            arith(op, &av, &bv)
        } else {
            err(ERR_OPCODE)
        })
    }

    fn eval_call(&mut self, fun: f64, args: &[Node]) -> Result<Val, String> {
        if fun == DATABASE {
            return Ok(err(ERR_OPCODE));
        }
        if fun == CONCAT {
            return self.concat(args);
        }
        if fun > 0.0 {
            if let Some(obj) = self.object {
                let mut vals = Vec::with_capacity(args.len());
                for a in args {
                    let v = self.eval(a)?;
                    if is_err(&v) {
                        return Ok(v);
                    }
                    vals.push(v);
                }
                return Ok(obj.call(fun, &vals)?.unwrap_or(err(ERR_OPCODE)));
            }
            return Ok(match self.criteria {
                Some(c) => c.call(fun, args)?.unwrap_or(err(ERR_OPCODE)),
                None => err(ERR_OPCODE),
            });
        }
        self.unsettled(fun, args)
    }

    fn concat(&mut self, args: &[Node]) -> Result<Val, String> {
        let mut out: Units = Vec::new();
        for a in args {
            let v = self.eval(a)?;
            if is_err(&v) {
                return Ok(v);
            }
            out.extend(text_units(&v));
        }
        Ok(Val::Text(out))
    }

    /// The cells a range reads, in the TypeScript's row-major order: the universe's positions inside it.
    fn range_positions(&self, a: (f64, f64), b: (f64, f64)) -> Vec<(f64, f64)> {
        let r0 = js::min(a.0, b.0);
        let r1 = js::max(a.0, b.0);
        let c0 = js::min(a.1, b.1);
        let c1 = js::max(a.1, b.1);
        let mut out: Vec<(f64, f64)> = self.positions.iter().copied().filter(|&(r, c)| r >= r0 && r <= r1 && c >= c0 && c <= c1).collect();
        out.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.total_cmp(&y.1)));
        out
    }

    /// SUM, AVERAGE, MIN, MAX: over numbers, ranges (whose nulls and text are skipped) and nested values.
    fn aggregate(&mut self, fun: f64, args: &[Node]) -> Result<Val, String> {
        let mut nums: Vec<f64> = Vec::new();
        for a in args {
            if let Node::Range { a: ca, b: cb } = a {
                if !self.has_cells() {
                    return Ok(err(ERR_OPCODE));
                }
                for (r, c) in self.range_positions((ca.row, ca.col), (cb.row, cb.col)) {
                    let v = self.cell(r, c)?;
                    if is_err(&v) {
                        return Ok(v);
                    }
                    if let Val::Num(x) = v {
                        nums.push(x);
                    }
                }
            } else {
                let v = self.eval(a)?;
                if is_err(&v) {
                    return Ok(v);
                }
                match number_of(&v) {
                    Some(x) => nums.push(x),
                    None => return Ok(err(ERR_VALUE)),
                }
            }
        }
        Ok(match fun {
            FN_SUM => {
                let total = nums.iter().fold(0.0, |s, x| s + x);
                if total.is_finite() {
                    Val::Num(total)
                } else {
                    err(ERR_VALUE)
                }
            }
            FN_AVERAGE => {
                if nums.is_empty() {
                    err(ERR_DIV0)
                } else {
                    let mean = nums.iter().fold(0.0, |s, x| s + x) / nums.len() as f64;
                    if mean.is_finite() {
                        Val::Num(mean)
                    } else {
                        err(ERR_VALUE)
                    }
                }
            }
            FN_MIN => match nums.split_first() {
                None => Val::Num(0.0),
                Some((first, rest)) => Val::Num(rest.iter().fold(*first, |m, &x| js::min(m, x))),
            },
            FN_MAX => match nums.split_first() {
                None => Val::Num(0.0),
                Some((first, rest)) => Val::Num(rest.iter().fold(*first, |m, &x| js::max(m, x))),
            },
            _ => err(ERR_OPCODE),
        })
    }

    /// The functions with negative ids, over their argument values (names.ts's FN).
    fn unsettled(&mut self, fun: f64, args: &[Node]) -> Result<Val, String> {
        if [FN_SUM, FN_AVERAGE, FN_MIN, FN_MAX].contains(&fun) {
            return self.aggregate(fun, args);
        }
        let mut vals: Vec<Val> = Vec::with_capacity(args.len());
        for a in args {
            let v = self.eval(a)?;
            if is_err(&v) {
                return Ok(v);
            }
            vals.push(v);
        }
        Ok(match fun {
            FN_ABS => one(&vals, |x| x.abs(), |_| true),
            FN_INT => one(&vals, js::trunc, |_| true),
            FN_ROUND => round(&vals),
            FN_SQRT => one(&vals, f64::sqrt, |x| x >= 0.0),
            FN_SIN => one(&vals, js::sin, |_| true),
            FN_COS => one(&vals, js::cos, |_| true),
            FN_TAN => one(&vals, js::tan, |_| true),
            FN_ASIN => one(&vals, js::asin, |x| x >= -1.0 && x <= 1.0),
            FN_ACOS => one(&vals, js::acos, |x| x >= -1.0 && x <= 1.0),
            FN_ATAN => one(&vals, js::atan, |_| true),
            FN_DEG2RAD => one(&vals, |x| (x * std::f64::consts::PI) / 180.0, |_| true),
            FN_RAD2DEG => one(&vals, |x| (x * 180.0) / std::f64::consts::PI, |_| true),
            FN_EXP => one(&vals, js::exp, |_| true),
            FN_LN => one(&vals, js::log, |x| x > 0.0),
            FN_LOG => one(&vals, js::log10, |x| x > 0.0),
            FN_VALUE => {
                if vals.len() != 1 || matches!(vals[0], Val::Bool(_)) {
                    err(ERR_VALUE)
                } else {
                    match number_of(&vals[0]) {
                        Some(x) => Val::Num(x),
                        None => err(ERR_VALUE),
                    }
                }
            }
            FN_SUBSTRING => substring(&vals)?,
            _ => err(ERR_OPCODE),
        })
    }
}

/// `textOf` as units (for the concatenation and the wildcard match; numbers and truth values are ASCII).
fn text_units(v: &Val) -> Units {
    match v {
        Val::Text(u) => u.clone(),
        Val::Num(x) => js::num_to_string(*x).encode_utf16().collect(),
        Val::Bool(b) => (if *b { "TRUE" } else { "FALSE" }).encode_utf16().collect(),
        Val::Null | Val::Err(_) => Vec::new(),
    }
}

/// A one-argument function: its argument as a number, the test on it, the function, and a finite result.
fn one(vals: &[Val], f: impl Fn(f64) -> f64, ok: impl Fn(f64) -> bool) -> Val {
    if vals.len() != 1 {
        return err(ERR_VALUE);
    }
    let Some(x) = number_of(&vals[0]) else {
        return err(ERR_VALUE);
    };
    if !ok(x) {
        return err(ERR_VALUE);
    }
    let r = f(x);
    if r.is_finite() {
        Val::Num(r)
    } else {
        err(ERR_VALUE)
    }
}

/// ROUND(number) or ROUND(number, places): to the nearest, halves away from zero.
fn round(vals: &[Val]) -> Val {
    if vals.is_empty() || vals.len() > 2 {
        return err(ERR_VALUE);
    }
    let x = number_of(&vals[0]);
    let places = if vals.len() == 2 { number_of(&vals[1]) } else { Some(0.0) };
    let (Some(x), Some(places)) = (x, places) else {
        return err(ERR_VALUE);
    };
    let f = js::pow(10.0, js::trunc(places));
    let r = (js::sign(x) * js::round(x.abs() * f)) / f;
    if r.is_finite() {
        Val::Num(r)
    } else {
        err(ERR_VALUE)
    }
}

/// SUBSTRING(text, delimiter, index): the index-th part (from 1) of text split at the delimiter; "" past the end.
fn substring(vals: &[Val]) -> Result<Val, String> {
    if vals.len() != 3 {
        return Ok(err(ERR_VALUE));
    }
    let text = text_units(&vals[0]);
    let delim = text_units(&vals[1]);
    let Some(index) = number_of(&vals[2]) else {
        return Ok(err(ERR_VALUE));
    };
    if index.fract() != 0.0 || !index.is_finite() || index < 1.0 || delim.is_empty() {
        return Ok(err(ERR_VALUE));
    }
    let part = nth_split(&text, &delim, (index - 1.0) as usize);
    Ok(Val::Text(part.unwrap_or_default()))
}

/// The `k`-th piece of `text.split(delim)` (JavaScript's split on a string: non-overlapping matches, left to right), None past the end.
fn nth_split(text: &[u16], delim: &[u16], k: usize) -> Option<Units> {
    let mut piece = 0usize;
    let mut start = 0usize;
    let mut i = 0usize;
    while i + delim.len() <= text.len() {
        if text[i..i + delim.len()] == *delim {
            if piece == k {
                return Some(text[start..i].to_vec());
            }
            piece += 1;
            i += delim.len();
            start = i;
        } else {
            i += 1;
        }
    }
    if piece == k {
        Some(text[start..].to_vec())
    } else {
        None
    }
}

/// `evaluate(node, env)` for a plain node: the value of `node` against the cells in `base` (absent: no cell reads), the
/// sheets, the position `at`, and the object and criteria providers.
pub fn evaluate(node: &Node, base: Option<&Universe>, sheets: Option<&Sheets>, at: Option<(f64, f64)>, object: Option<&dyn ObjectAccess>, criteria: Option<&dyn CriteriaAccess>) -> Result<Val, String> {
    let mut cx = Ctx::new(base);
    cx.sheets = sheets;
    cx.at = at;
    cx.object = object;
    cx.criteria = criteria;
    cx.eval(node)
}

/// `evaluateSheet`: every formula cell of one worksheet worked out, in the order each was done (the TypeScript's Map).
/// `cells` are the formula cells in the order the TypeScript's Map holds them; `base` gives every other cell's value.
/// A reference to another formula cell takes that cell's result; a cycle gives #CVAL?.
pub fn evaluate_sheet(
    cells: &[((f64, f64), &Node)],
    base: &Universe,
    sheets: Option<&Sheets>,
    object: Option<&dyn ObjectAccess>,
    criteria: Option<&dyn CriteriaAccess>,
) -> Result<Vec<((f64, f64), Val)>, String> {
    evaluate_sheet_with(cells, base, sheets, object, criteria, None)
}

/// `evaluate_sheet` with what a sheet reference to a missing worksheet gives (`missing`; None: null).
pub fn evaluate_sheet_with(
    cells: &[((f64, f64), &Node)],
    base: &Universe,
    sheets: Option<&Sheets>,
    object: Option<&dyn ObjectAccess>,
    criteria: Option<&dyn CriteriaAccess>,
    missing: Option<Val>,
) -> Result<Vec<((f64, f64), Val)>, String> {
    let mut formulas: HashMap<Key, (f64, f64, &Node)> = HashMap::new();
    let mut positions: Vec<(f64, f64)> = base.positions.clone();
    let mut seen: HashSet<Key> = base.cells.keys().copied().collect();
    for &((r, c), node) in cells {
        formulas.insert(key_of(r, c), (r, c, node));
        if seen.insert(key_of(r, c)) {
            positions.push((r, c));
        }
    }
    let mut cx = Ctx::new(Some(base));
    cx.formulas = Some(&formulas);
    cx.positions = positions;
    cx.sheets = sheets;
    cx.object = object;
    cx.criteria = criteria;
    cx.missing_sheet = missing;
    for &((r, c), _) in cells {
        cx.value_at(r, c)?;
    }
    Ok(cx.order)
}

/// `unsupported` in engine.ts: why `node` isn't worked out, or None when it is. `provides` (fn, where) says whether
/// the object or criteria provider works out a settled function (or the post token 0x00e4) in `where`.
pub fn unsupported(node: &Node, column: bool, provides: &dyn Fn(f64, bool) -> bool) -> Result<Option<String>, String> {
    let sub = |x: &Node| unsupported(x, column, provides);
    Ok(match node {
        Node::Num { .. } | Node::Int { .. } | Node::Str { .. } | Node::Bool { .. } | Node::Cell(_) | Node::Sheet { .. } => None,
        Node::Word { v } => Some(format!("\"{}\" is a bare word: it is only worked out beside = or <>", units_text(v)?)),
        Node::Field { .. } => {
            if column {
                None
            } else {
                Some("a record field needs a database row".to_string())
            }
        }
        Node::Range { .. } => Some("a range is only worked out as an argument of SUM, AVERAGE, MIN or MAX".to_string()),
        Node::Neg { a } | Node::Paren { a } => sub(a)?,
        Node::If { test, then, els } => first(&[sub(test)?, sub(then)?, sub(els)?]),
        Node::Set { .. } => Some("a criteria set (R IN […]) isn't worked out here".to_string()),
        Node::Kw { id, .. } => Some(format!("{} is a criteria keyword and isn't worked out here", n::keyword_name(*id).unwrap_or("a keyword"))),
        Node::Post { a, .. } => {
            if !provides(n::POST, column) {
                Some("the {00E4} after an area field isn't worked out by Rodeo yet".to_string())
            } else {
                sub(a)?
            }
        }
        Node::Op { op, a, b } => {
            let op = *op;
            if op == n::IN {
                return Ok(Some("IN isn't worked out by Rodeo yet".to_string()));
            }
            if !KNOWN_OPERATORS.contains(&op) {
                let sym = match n::any_operator_symbol(op) {
                    Some(s) => s.to_string(),
                    None => format!("0x{}", n::hex4(op)?),
                };
                return Ok(Some(format!("the operator {sym} isn't worked out by Rodeo yet")));
            }
            let word_ok = op == n::EQ || op == n::NE;
            let mut found = None;
            for x in [a.as_ref(), b.as_ref()] {
                if word_ok && matches!(x, Node::Word { .. }) {
                    continue;
                }
                if let Some(r) = sub(x)? {
                    found = Some(r);
                    break;
                }
            }
            found
        }
        Node::Call { fnid, args, .. } => {
            let fun = *fnid;
            if fun == DATABASE {
                return Ok(Some("DATABASE isn't worked out by Rodeo yet".to_string()));
            }
            if fun == CONCAT {
                let mut reasons = Vec::with_capacity(args.len());
                for x in args {
                    reasons.push(sub(x)?);
                }
                return Ok(first(&reasons));
            }
            if fun > 0.0 {
                if provides(fun, column) {
                    return Ok(None);
                }
                let name = match n::any_function_name(fun) {
                    Some(s) => s.to_string(),
                    None => format!("function 0x{}", n::hex4(fun)?),
                };
                return Ok(Some(format!("{name} isn't worked out by Rodeo yet")));
            }
            if !UNSETTLED.contains(&fun) {
                return Ok(Some(format!("function 0x{} isn't worked out by Rodeo yet", n::hex4(fun)?)));
            }
            let range = [FN_SUM, FN_AVERAGE, FN_MIN, FN_MAX].contains(&fun);
            let mut reasons = Vec::with_capacity(args.len());
            for x in args {
                reasons.push(if range && matches!(x, Node::Range { .. }) { None } else { sub(x)? });
            }
            first(&reasons)
        }
    })
}

const KNOWN_OPERATORS: [f64; 13] = [
    n::EQ,
    n::NE,
    n::AND,
    n::OR,
    n::MUL,
    n::OP_ADD,
    n::OP_SUB,
    n::OP_DIV,
    n::OP_POW,
    n::OP_LT,
    n::OP_GT,
    n::OP_LE,
    n::OP_GE,
];

fn first(reasons: &[Option<String>]) -> Option<String> {
    reasons.iter().find_map(|r| r.clone())
}

/// A name as text for a message; a lone surrogate can't be one, so the TypeScript says it.
fn units_text(u: &[u16]) -> Result<String, String> {
    String::from_utf16(u).map_err(|_| to_typescript("a name with a lone surrogate in a message"))
}
