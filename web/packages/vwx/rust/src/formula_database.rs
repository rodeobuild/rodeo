//! database.ts in Rust: which objects a database row's criteria select, what each column shows for them, how they are
//! summarized and sorted, and the header row's totals.
//!
//! The drawing comes in as a plain `Index` (database.ts's `ObjectIndex`): each object's layer name and records, each
//! record's fields with their kind, value and field type code (database.ts's `code`, which the TypeScript reads from the
//! record formats it has decoded: the caller passes it), and the units and name table. The object's position in the
//! list is its `ord`. Object access (`ObjectAccess`) is the one database.ts builds for a subrow.
//!
//! Errors: a JavaScript throw is `Err(message)` (NotSettled's message is ""), a hand-off is `Err(to_typescript(..))`. The
//! criteria's own unsupported messages are the TypeScript's text, returned as `Matched::unsupported`.
//!
//! Text compared or case-changed by the TypeScript (toLowerCase, localeCompare) is ASCII here, or the call is handed to
//! the TypeScript. localeCompare with { numeric, sensitivity: "base" } on ASCII letters, digits and spaces is the order
//! of the collation's primary weights (space, then digits by value, then letters without case); the check compares it
//! with Intl.Collator on made-up strings.

use crate::formula_ast::{Node, Units};
use crate::formula_engine::{self as eng, ObjectAccess, Val};
use crate::formula_names as n;
use crate::unit_size::millimetres_per_unit;
use rodeo_format::js;
use rodeo_format::wasm::{is_to_typescript, to_typescript};
use std::collections::HashMap;

const FIELD_OBJECT_DATABASE: f64 = 0x029a as f64;
const COUNT: f64 = 0x02c7 as f64;
const CONCAT: f64 = 0x00f3 as f64;
const KW_R: f64 = 0x0308 as f64;
const KW_L: f64 = 0x0305 as f64;
const KW_PON: f64 = 0x0328 as f64;
const KW_NOT_DLVP: f64 = 0x031e as f64;
const KW_NOT_REF_DLVP: f64 = 0x0319 as f64;
const UNNAMED_KEYWORDS: [f64; 6] = [0x031d as f64, 0x0345 as f64, 0x0346 as f64, 0x0348 as f64, 0x034d as f64, 0x0350 as f64];
const UNNAMED_TRUE: [f64; 1] = [0x0345 as f64];
const POPUP_TYPES: [f64; 2] = [8.0, 9.0];
const NAME_REF_TYPES: [f64; 1] = [24.0];

/// A record field as read: its name, kind (database.ts's FieldKind, None when it has none), value and type code.
#[derive(Clone, Debug)]
pub struct FieldIn {
    pub name: String,
    pub kind: Option<String>,
    pub value: Val,
    pub code: f64,
}

#[derive(Clone, Debug)]
pub struct RecIn {
    pub name: String,
    pub parametric: bool,
    pub fields: Vec<FieldIn>,
}

/// One object of the index: its layer's name and its records.
#[derive(Clone, Debug)]
pub struct ObjIn {
    pub layer_name: String,
    pub records: Vec<RecIn>,
}

/// The index: the objects in order, the document's units, and the name table (name index to name).
#[derive(Clone, Debug, Default)]
pub struct Index {
    pub objects: Vec<ObjIn>,
    pub units: String,
    pub names: Vec<(f64, String)>,
}

/// The options of a criteria (`unnamedKeyword`: the value of each unnamed keyword, when a hypothesis test gives one)
/// and of a row (`rank`: the file's rank of a subrow, by its objects' ords).
#[derive(Default)]
pub struct CriteriaOpt {
    pub unnamed: Option<Vec<(f64, bool)>>,
}

#[derive(Default)]
pub struct RowOpt {
    pub rank: Option<Vec<(Vec<f64>, f64)>>,
}

/// The criteria's result: the ords of the objects it selects, and why it isn't worked out (then no objects).
pub struct Matched {
    pub objects: Vec<usize>,
    pub unsupported: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Sort {
    None,
    Ascending,
    Descending,
}

/// A column of a row: its formula, whether it summarizes, how it sorts, its precedence, and whether it sums.
#[derive(Clone, Debug)]
pub struct ColumnDef {
    pub formula: Node,
    pub summarize: bool,
    pub sort: Sort,
    pub precedence: f64,
    pub sum: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Subrow {
    pub values: Vec<Val>,
    pub objects: Vec<usize>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DbRow {
    pub subrows: Vec<Subrow>,
    pub order: Vec<usize>,
    pub order_known: bool,
    pub header: Vec<Val>,
    pub unsupported: Vec<Option<String>>,
}

fn text(u: &[u16]) -> Result<String, String> {
    String::from_utf16(u).map_err(|_| to_typescript("a name with a lone surrogate"))
}

/// database.ts's sameName: equal ignoring case, ASCII only (another case is the TypeScript's).
fn same_name(a: &str, b: &str) -> Result<bool, String> {
    if !a.is_ascii() || !b.is_ascii() {
        return Err(to_typescript("a name that isn't ASCII in a lookup"));
    }
    Ok(a.eq_ignore_ascii_case(b))
}

/// `toLowerCase()` of an ASCII name.
fn lower(s: &str) -> Result<String, String> {
    if !s.is_ascii() {
        return Err(to_typescript("text that isn't ASCII in a case comparison"));
    }
    Ok(s.to_ascii_lowercase())
}

fn hex4(x: f64) -> Result<String, String> {
    n::hex4(x)
}

/// The field a record field lookup finds: the first record of that name, then its first field of that name.
fn field_of<'a>(o: &'a ObjIn, rec: &str, field: &str) -> Result<Option<&'a FieldIn>, String> {
    for r in &o.records {
        if same_name(&r.name, rec)? {
            for f in &r.fields {
                if same_name(&f.name, field)? {
                    return Ok(Some(f));
                }
            }
            return Ok(None);
        }
    }
    Ok(None)
}

/// database.ts's plugin(): the name of the object's first parametric record.
fn plugin_of(o: &ObjIn) -> Option<&str> {
    o.records.iter().find(|r| r.parametric).map(|r| r.name.as_str())
}

/// fieldValue: a record field's value in the document's units. A name-table reference shows its name, a popup whose
/// value is a number (or a number written as text) is NotSettled (Err("")), and an unknown kind gives undefined (None).
pub fn field_value(f: &FieldIn, units: &str, names: &[(f64, String)]) -> Result<Option<Val>, String> {
    let v = &f.value;
    let per_unit = millimetres_per_unit(units)?;
    if !units.is_ascii() {
        return Err(to_typescript("a unit name that isn't ASCII"));
    }
    let units_lower = units.to_ascii_lowercase();
    let shown = if units_lower.contains("feet") || units_lower.contains("foot") || units_lower.contains("inch") {
        304.8
    } else {
        1000.0
    };
    if POPUP_TYPES.contains(&f.code) {
        let numbered = match v {
            Val::Num(_) => true,
            Val::Text(u) => !u.is_empty() && u.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c)),
            _ => false,
        };
        if numbered {
            return Err("this popup's choices are numbered and their names aren't in the file".to_string());
        }
    }
    if NAME_REF_TYPES.contains(&f.code) {
        if let Val::Num(x) = v {
            let name = names.iter().find(|(k, _)| same_number(*k, *x)).map(|(_, s)| s.clone()).unwrap_or_default();
            return Ok(Some(Val::Text(name.encode_utf16().collect())));
        }
    }
    let kind = match f.kind.as_deref() {
        Some(k) => k,
        None => return Ok(None),
    };
    Ok(Some(match kind {
        "boolean" => match v {
            Val::Bool(b) => Val::Bool(*b),
            Val::Num(x) => Val::Bool(*x != 0.0),
            _ => Val::Null,
        },
        "integer" | "number" | "angle" | "color" => match v {
            Val::Num(x) => Val::Num(*x),
            _ => Val::Null,
        },
        "dimension" => match v {
            Val::Num(x) => Val::Num(x / per_unit),
            _ => Val::Null,
        },
        "area" => match v {
            Val::Num(x) => Val::Num(x / (shown * shown)),
            _ => Val::Null,
        },
        "volume" => match v {
            Val::Num(x) => Val::Num(x / (shown * shown * shown)),
            _ => Val::Null,
        },
        "text" | "choice" | "class" | "layer" => match v {
            Val::Text(u) => Val::Text(u.clone()),
            _ => Val::Null,
        },
        _ => return Ok(None),
    }))
}

/// SameValue for numbers as a Map keys them: NaN is one key, -0 is 0.
fn same_number(a: f64, b: f64) -> bool {
    a == b || (a.is_nan() && b.is_nan())
}

// ---- criteria ------------------------------------------------------------------------------------------------

enum Side {
    Field(String, String),
    Plugin,
    Layer,
}

#[derive(Clone)]
enum Lit {
    Bool(bool),
    Num(f64),
    Text(String),
    Pattern(String),
}

enum Pred {
    Const(bool),
    And(Box<Pred>, Box<Pred>),
    Or(Box<Pred>, Box<Pred>),
    Cmp(Side, Lit, bool),
    Member(Vec<String>),
}

enum SideOrLit {
    Side(Side),
    Lit(Lit),
}

fn unwrap_database(n: &Node) -> &Node {
    if let Node::Call { fnid, args, .. } = n {
        if *fnid == FIELD_OBJECT_DATABASE && args.len() == 1 {
            return &args[0];
        }
    }
    n
}

/// A criteria literal: a bool, a number, text, or a pattern when the word has a wildcard.
fn literal(n: &Node) -> Result<Option<Lit>, String> {
    Ok(match n {
        Node::Bool { v } => Some(Lit::Bool(*v)),
        Node::Int { v } | Node::Num { v } => Some(Lit::Num(*v)),
        Node::Str { v, .. } => Some(Lit::Text(text(v)?)),
        Node::Word { v } => {
            let s = text(v)?;
            if s.contains('*') || s.contains('?') {
                Some(Lit::Pattern(s))
            } else {
                Some(Lit::Text(s))
            }
        }
        _ => None,
    })
}

fn side(n: &Node) -> Result<SideOrLit, String> {
    match n {
        Node::Field { rec, field, .. } => return Ok(SideOrLit::Side(Side::Field(text(rec)?, text(field)?))),
        Node::Paren { a } => return side(a),
        Node::Kw { id, .. } if *id == KW_PON => return Ok(SideOrLit::Side(Side::Plugin)),
        Node::Kw { id, .. } if *id == KW_L => return Ok(SideOrLit::Side(Side::Layer)),
        _ => {}
    }
    if let Some(lit) = literal(n)? {
        return Ok(SideOrLit::Lit(lit));
    }
    if let Node::Kw { id, .. } = n {
        return Err(format!("keyword 0x{} in a comparison isn't worked out", hex4(*id)?));
    }
    Err("a comparison side isn't worked out".to_string())
}

fn comparison(a: &Node, b: &Node, equal: bool) -> Result<Pred, String> {
    let sa = side(a)?;
    let sb = side(b)?;
    let (s, lit) = match (sa, sb) {
        (SideOrLit::Side(s), SideOrLit::Lit(l)) => (s, l),
        (SideOrLit::Lit(l), SideOrLit::Side(s)) => (s, l),
        _ => return Err("a comparison needs one field or keyword and one literal".to_string()),
    };
    if let Lit::Text(t) | Lit::Pattern(t) = &lit {
        if !t.is_ascii() {
            return Err(to_typescript("a criteria text that isn't ASCII"));
        }
    }
    Ok(Pred::Cmp(s, lit, equal))
}

fn keyword(id: f64, opt: &CriteriaOpt) -> Result<Pred, String> {
    if id == KW_NOT_DLVP || id == KW_NOT_REF_DLVP {
        return Ok(Pred::Const(true));
    }
    if UNNAMED_KEYWORDS.contains(&id) {
        let given = opt.unnamed.as_ref().and_then(|t| t.iter().find(|(k, _)| same_number(*k, id)).map(|(_, v)| *v));
        let v = match given {
            Some(v) => v,
            None if UNNAMED_TRUE.contains(&id) => true,
            None => return Err(format!("keyword 0x{} isn't named, so its meaning isn't known", hex4(id)?)),
        };
        return Ok(Pred::Const(v));
    }
    Err("a criteria keyword is used on its own".to_string())
}

fn membership(set: &Node, kw: &Node) -> Result<Pred, String> {
    let ok_kw = matches!(kw, Node::Kw { id, .. } if *id == KW_R);
    let items = match set {
        Node::Set { items, .. } if ok_kw => items,
        _ => return Err("an IN test isn't worked out".to_string()),
    };
    let mut names = Vec::with_capacity(items.len());
    for it in items {
        match it {
            Node::Str { v, .. } => {
                let s = text(v)?;
                if !s.is_ascii() {
                    return Err(to_typescript("an IN name that isn't ASCII"));
                }
                names.push(s.to_ascii_lowercase());
            }
            _ => return Err("an IN list item isn't text".to_string()),
        }
    }
    Ok(Pred::Member(names))
}

fn compile(n: &Node, opt: &CriteriaOpt) -> Result<Pred, String> {
    match n {
        Node::Paren { a } => compile(a, opt),
        Node::Bool { v } => Ok(Pred::Const(*v)),
        Node::Kw { id, .. } => keyword(*id, opt),
        Node::Op { op, a, b, .. } => {
            if *op == n::AND {
                let x = compile(a, opt)?;
                let y = compile(b, opt)?;
                return Ok(Pred::And(Box::new(x), Box::new(y)));
            }
            if *op == n::OR {
                let x = compile(a, opt)?;
                let y = compile(b, opt)?;
                return Ok(Pred::Or(Box::new(x), Box::new(y)));
            }
            if *op == n::EQ || *op == n::NE {
                return comparison(a, b, *op == n::EQ);
            }
            if *op == n::IN {
                return membership(a, b);
            }
            Err("an operator in the criteria isn't worked out".to_string())
        }
        _ => Err("a criteria term isn't worked out".to_string()),
    }
}

/// Whether a criteria's predicate holds for one object (Err: a throw, or a hand-off).
fn holds(p: &Pred, o: &ObjIn, index: &Index) -> Result<bool, String> {
    match p {
        Pred::Const(b) => Ok(*b),
        Pred::And(a, b) => Ok(holds(a, o, index)? && holds(b, o, index)?),
        Pred::Or(a, b) => Ok(holds(a, o, index)? || holds(b, o, index)?),
        Pred::Cmp(s, lit, equal) => {
            let v = match s {
                Side::Field(rec, field) => match field_of(o, rec, field)? {
                    None => None,
                    Some(f) => field_value(f, &index.units, &index.names)?,
                },
                Side::Plugin => plugin_of(o).map(|name| Val::Text(name.encode_utf16().collect())),
                Side::Layer => Some(Val::Text(o.layer_name.encode_utf16().collect())),
            };
            match v {
                None => Ok(false),
                Some(v) => {
                    let hit = matches_lit(&v, lit)?;
                    Ok(if *equal { hit } else { !hit })
                }
            }
        }
        Pred::Member(names) => {
            for r in &o.records {
                if names.contains(&lower(&r.name)?) {
                    return Ok(true);
                }
            }
            Ok(false)
        }
    }
}

/// database.ts's matches: a value against a literal (text by its lower case, ASCII only).
fn matches_lit(v: &Val, lit: &Lit) -> Result<bool, String> {
    Ok(match lit {
        Lit::Bool(b) => matches!(v, Val::Bool(x) if x == b),
        Lit::Num(x) => match v {
            Val::Num(y) => (y - x).abs() <= 1e-9 * js::max(1.0, x.abs()),
            _ => false,
        },
        Lit::Text(t) => match v {
            Val::Text(u) => {
                let s = String::from_utf16(u).map_err(|_| to_typescript("text that isn't ASCII in a case comparison"))?;
                same_name(&s, t)?
            }
            _ => false,
        },
        Lit::Pattern(p) => match v {
            Val::Text(u) => eng::wildcard_match(&p.encode_utf16().collect::<Vec<u16>>(), u)?,
            _ => false,
        },
    })
}

/// matchCriteria: the objects the criteria select, in index order. A criteria it can't work out gives no objects and
/// the reason; a throw while selecting is the same (its message is the reason, "" for NotSettled).
pub fn match_criteria(index: &Index, criteria: &Node, opt: &CriteriaOpt) -> Result<Matched, String> {
    let run = || -> Result<Vec<usize>, String> {
        let p = compile(unwrap_database(criteria), opt)?;
        let mut out = Vec::new();
        for (i, o) in index.objects.iter().enumerate() {
            if holds(&p, o, index)? {
                out.push(i);
            }
        }
        Ok(out)
    };
    match run() {
        Ok(objects) => Ok(Matched { objects, unsupported: None }),
        Err(e) if is_to_typescript(&e) => Err(e),
        Err(e) => Ok(Matched { objects: Vec::new(), unsupported: Some(e) }),
    }
}

// ---- columns -------------------------------------------------------------------------------------------------

/// The engine's claim on a column formula: why it isn't worked out, or None (database.ts's claimed).
fn claimed(n: &Node) -> Result<Option<String>, String> {
    Ok(match n {
        Node::Int { .. } | Node::Num { .. } | Node::Str { .. } | Node::Bool { .. } | Node::Field { .. } => None,
        Node::Paren { a } => claimed(a)?,
        Node::If { test, then, els } => {
            let mut first = claimed(test)?;
            if first.is_none() {
                first = claimed(then)?;
            }
            if first.is_none() {
                first = claimed(els)?;
            }
            first
        }
        Node::Post { op, .. } => {
            if *op == n::POST {
                Some("0x00e4 (whole number of an area): the cells differ from the rounded area in some rooms, not explained".to_string())
            } else {
                eng::unsupported(n, true, &|_: f64, _: bool| false)?
            }
        }
        Node::Op { op, a, b } => {
            if *op == n::EQ || *op == n::NE || *op == n::MUL {
                match claimed(a)? {
                    Some(r) => Some(r),
                    None => claimed(b)?,
                }
            } else {
                eng::unsupported(n, true, &|_: f64, _: bool| false)?
            }
        }
        Node::Call { fnid, args, .. } => {
            if *fnid == COUNT && args.is_empty() {
                None
            } else if *fnid == CONCAT {
                let mut found = None;
                for a in args {
                    let r = claimed(a)?;
                    if found.is_none() {
                        found = r;
                    }
                }
                found
            } else {
                eng::unsupported(n, true, &|_: f64, _: bool| false)?
            }
        }
        _ => eng::unsupported(n, true, &|_: f64, _: bool| false)?,
    })
}

/// An object's access for one subrow (database.ts's accessFor): its fields, the subrow's count, and no functions.
struct Acc<'a> {
    o: &'a ObjIn,
    count: f64,
    units: &'a str,
    index: &'a Index,
}

impl<'a> Acc<'a> {
    fn field_str(&self, rec: &str, field: &str) -> Result<Option<Val>, String> {
        match field_of(self.o, rec, field)? {
            None => Ok(None),
            Some(f) => field_value(f, self.units, &self.index.names),
        }
    }
}

impl<'a> ObjectAccess for Acc<'a> {
    fn field(&self, rec: &[u16], field: &[u16]) -> Result<Option<Val>, String> {
        self.field_str(&text(rec)?, &text(field)?)
    }
    fn count(&self) -> f64 {
        self.count
    }
    fn call(&self, _fun: f64, _args: &[Val]) -> Result<Option<Val>, String> {
        Ok(None)
    }
}

/// database.ts's equalValues: text by lower case (ASCII), numbers and truth values by value.
fn equal_values(a: &Val, b: &Val) -> Result<bool, String> {
    Ok(match (a, b) {
        (Val::Text(x), Val::Text(y)) => {
            let xs = String::from_utf16(x).map_err(|_| to_typescript("text that isn't ASCII in a comparison"))?;
            let ys = String::from_utf16(y).map_err(|_| to_typescript("text that isn't ASCII in a comparison"))?;
            lower(&xs)? == lower(&ys)?
        }
        (Val::Num(x), Val::Num(y)) => x == y,
        (Val::Bool(x), Val::Bool(y)) => x == y,
        _ => false,
    })
}

fn round_half_up(v: f64) -> f64 {
    js::sign(v) * js::round(v.abs())
}

/// The value of a column formula for one subrow's object (database.ts's valueOf). A throw is Err(message).
fn value_of(n: &Node, cx: &Acc<'_>) -> Result<Val, String> {
    match n {
        Node::Int { v } | Node::Num { v } => return Ok(Val::Num(*v)),
        Node::Str { v, .. } => return Ok(Val::Text(v.clone())),
        Node::Bool { v } => return Ok(Val::Bool(*v)),
        Node::Field { rec, field, .. } => return Ok(cx.field_str(&text(rec)?, &text(field)?)?.unwrap_or(Val::Null)),
        Node::Paren { a } => return value_of(a, cx),
        Node::If { test, then, els } => {
            let t = value_of(test, cx)?;
            let Val::Bool(b) = t else {
                return Err("an IF test that isn't TRUE or FALSE".to_string());
            };
            return if b { value_of(then, cx) } else { value_of(els, cx) };
        }
        Node::Post { op, a } if *op == n::POST => {
            let v = value_of(a, cx)?;
            let Val::Num(x) = v else {
                return Err("0x00e4 on a non-number".to_string());
            };
            return Ok(Val::Num(round_half_up(x)));
        }
        Node::Op { op, a, b } if *op == n::EQ || *op == n::NE => {
            let x = value_of(a, cx)?;
            let y = value_of(b, cx)?;
            let eq = equal_values(&x, &y)?;
            return Ok(Val::Bool(if *op == n::EQ { eq } else { !eq }));
        }
        Node::Op { op, a, b } if *op == n::MUL => {
            let x = value_of(a, cx)?;
            let y = value_of(b, cx)?;
            let (Val::Num(p), Val::Num(q)) = (x, y) else {
                return Err("a product of non-numbers".to_string());
            };
            return Ok(Val::Num(p * q));
        }
        Node::Call { fnid, args, .. } if *fnid == COUNT && args.is_empty() => return Ok(Val::Num(cx.count)),
        Node::Call { fnid, args, .. } if *fnid == CONCAT => {
            let mut out: Units = Vec::new();
            for a in args {
                match value_of(a, cx)? {
                    Val::Text(u) => out.extend(u),
                    Val::Null => {}
                    _ => return Err("CONCAT of a value whose text form isn't settled".to_string()),
                }
            }
            return Ok(Val::Text(out));
        }
        _ => {}
    }
    eng::evaluate(n, None, None, None, Some(cx as &dyn ObjectAccess), None)
}

/// database.ts's aggregate: one object's value, the sum for a Sum column, or the value they all share; else NotSettled.
fn aggregate(vals: &[Val], sum: bool) -> Result<Val, String> {
    if vals.len() == 1 {
        return Ok(vals[0].clone());
    }
    if sum && vals.iter().all(|v| matches!(v, Val::Num(_))) {
        return Ok(Val::Num(vals.iter().fold(0.0, |t, v| t + if let Val::Num(x) = v { *x } else { f64::NAN })));
    }
    for v in vals {
        if !equal_values(v, &vals[0])? {
            return Err("a Summarize column without Sum over objects whose values differ".to_string());
        }
    }
    Ok(vals.first().cloned().unwrap_or(Val::Null))
}

/// A summarized value's key: JSON.stringify's equality (NaN and infinities are null, -0 is 0, text by its units).
#[derive(Clone, PartialEq, Eq, Hash)]
enum GKey {
    Null,
    Num(u64),
    Text(Units),
    Bool(bool),
    Error(String),
}

fn gkey(v: &Val) -> GKey {
    match v {
        Val::Null => GKey::Null,
        Val::Bool(b) => GKey::Bool(*b),
        Val::Num(x) if x.is_finite() => GKey::Num(if *x == 0.0 { 0 } else { x.to_bits() }),
        Val::Num(_) => GKey::Null,
        Val::Text(u) => GKey::Text(u.clone()),
        Val::Err(e) => GKey::Error(e.clone()),
    }
}

/// The natural order of two values (database.ts's compareValues): blanks last, numbers by value, text as localeCompare.
pub fn compare_natural(a: &Val, b: &Val) -> Result<f64, String> {
    let ea = is_empty(a);
    let eb = is_empty(b);
    if ea || eb {
        return Ok(if ea == eb {
            0.0
        } else if ea {
            1.0
        } else {
            -1.0
        });
    }
    if let (Val::Num(x), Val::Num(y)) = (a, b) {
        return Ok(x - y);
    }
    let sa = string_of(a)?;
    let sb = string_of(b)?;
    Ok(collate(&sa, &sb) as f64)
}

fn is_empty(v: &Val) -> bool {
    matches!(v, Val::Null) || matches!(v, Val::Text(u) if u.is_empty())
}

/// String(v) for a value the collation handles: ASCII letters, digits and spaces only.
fn string_of(v: &Val) -> Result<String, String> {
    let s = match v {
        Val::Num(x) => js::num_to_string(*x),
        Val::Bool(b) => (if *b { "true" } else { "false" }).to_string(),
        Val::Text(u) => String::from_utf16(u).map_err(|_| to_typescript("text the collation doesn't handle"))?,
        Val::Null => String::new(),
        Val::Err(_) => return Err(to_typescript("an error value in a sort")),
    };
    if s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b' ') {
        Ok(s)
    } else {
        Err(to_typescript("text the collation doesn't handle"))
    }
}

#[derive(PartialEq, PartialOrd)]
enum Tok<'a> {
    Space,
    Digits(&'a [u8]),
    Letter(u8),
}

fn tokens(s: &str) -> Vec<Tok<'_>> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b' ' {
            out.push(Tok::Space);
            i += 1;
        } else if c.is_ascii_digit() {
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            let mut digits = &b[start..i];
            while let [b'0', rest @ ..] = digits {
                digits = rest;
            }
            out.push(Tok::Digits(digits));
        } else {
            out.push(Tok::Letter(c.to_ascii_lowercase()));
            i += 1;
        }
    }
    out
}

/// The collation's primary order: spaces, then digit runs by value, then letters without case; -1, 0 or 1.
fn collate(a: &str, b: &str) -> i32 {
    let (ta, tb) = (tokens(a), tokens(b));
    let class = |t: &Tok| match t {
        Tok::Space => 0,
        Tok::Digits(_) => 1,
        Tok::Letter(_) => 2,
    };
    for (x, y) in ta.iter().zip(tb.iter()) {
        let (cx, cy) = (class(x), class(y));
        if cx != cy {
            return if cx < cy { -1 } else { 1 };
        }
        let ord = match (x, y) {
            (Tok::Digits(p), Tok::Digits(q)) => p.len().cmp(&q.len()).then(p.cmp(q)),
            (Tok::Letter(p), Tok::Letter(q)) => p.cmp(q),
            _ => std::cmp::Ordering::Equal,
        };
        if ord != std::cmp::Ordering::Equal {
            return if ord == std::cmp::Ordering::Less { -1 } else { 1 };
        }
    }
    match ta.len().cmp(&tb.len()) {
        std::cmp::Ordering::Less => -1,
        std::cmp::Ordering::Equal => 0,
        std::cmp::Ordering::Greater => 1,
    }
}

/// The rank of a subrow's objects in the file's table (`opt.rank`), if the table has them.
fn rank_of(table: &[(Vec<f64>, f64)], objects: &[usize]) -> Option<f64> {
    let key: Vec<f64> = objects.iter().map(|&o| o as f64).collect();
    table.iter().find(|(k, _)| *k == key).map(|(_, r)| *r)
}

/// databaseRow: a row's subrows (one per object, or one per distinct Summarize values), their display order, and the
/// header row's totals. `units` is the drawing's, as the row's fields are read in it.
pub fn database_row(index: &Index, criteria: &Node, columns: &[Option<ColumnDef>], units: &str, opt: &RowOpt) -> Result<DbRow, String> {
    let reasons: Vec<Option<String>> = columns
        .iter()
        .map(|c| match c {
            Some(c) => claimed(&c.formula),
            None => Ok(None),
        })
        .collect::<Result<_, _>>()?;
    let empty = |why: Option<String>| DbRow {
        subrows: Vec::new(),
        order: Vec::new(),
        order_known: false,
        header: vec![Val::Null; columns.len()],
        unsupported: columns
            .iter()
            .enumerate()
            .map(|(i, c)| if c.is_none() { None } else { why.clone().or_else(|| reasons[i].clone()) })
            .collect(),
    };
    let m = match_criteria(index, criteria, &CriteriaOpt::default())?;
    if let Some(u) = &m.unsupported {
        if !u.is_empty() {
            return Ok(empty(Some(format!("criteria: {u}"))));
        }
    }

    let summary_cols: Vec<usize> = columns.iter().enumerate().filter_map(|(i, c)| c.as_ref().filter(|c| c.summarize).map(|_| i)).collect();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    if summary_cols.is_empty() {
        for &o in &m.objects {
            groups.push(vec![o]);
        }
    } else {
        let mut by_key: HashMap<Vec<GKey>, usize> = HashMap::new();
        for &o in &m.objects {
            let cx = Acc { o: &index.objects[o], count: 1.0, units, index };
            let vals: Result<Vec<Val>, String> = summary_cols.iter().map(|&i| value_of(&columns[i].as_ref().unwrap().formula, &cx)).collect();
            let vals = match vals {
                Ok(v) => v,
                Err(e) if is_to_typescript(&e) => return Err(e),
                Err(e) => return Ok(empty(Some(format!("a Summarize column: {e}")))),
            };
            let key: Vec<GKey> = vals.iter().map(gkey).collect();
            match by_key.get(&key) {
                Some(&g) => groups[g].push(o),
                None => {
                    by_key.insert(key, groups.len());
                    groups.push(vec![o]);
                }
            }
        }
    }

    let mut col_why: Vec<Option<String>> = reasons.clone();
    let mut subrows: Vec<Subrow> = Vec::with_capacity(groups.len());
    for objs in &groups {
        let mut values = Vec::with_capacity(columns.len());
        for (i, c) in columns.iter().enumerate() {
            let val = match c {
                Some(c) if col_why[i].is_none() => {
                    let r = (|| -> Result<Val, String> {
                        let mut vals = Vec::with_capacity(objs.len());
                        for &o in objs {
                            let cx = Acc { o: &index.objects[o], count: objs.len() as f64, units, index };
                            vals.push(value_of(&c.formula, &cx)?);
                        }
                        aggregate(&vals, c.sum)
                    })();
                    match r {
                        Ok(v) => v,
                        Err(e) if is_to_typescript(&e) => return Err(e),
                        Err(e) => {
                            col_why[i] = Some(e);
                            Val::Null
                        }
                    }
                }
                _ => Val::Null,
            };
            values.push(val);
        }
        subrows.push(Subrow { values, objects: objs.clone() });
    }

    let mut sort_cols: Vec<(usize, Sort, f64)> = columns
        .iter()
        .enumerate()
        .filter_map(|(i, c)| c.as_ref().filter(|c| c.sort != Sort::None).map(|c| (i, c.sort, c.precedence)))
        .collect();
    js::sort_by(&mut sort_cols, |a, b| a.2 - b.2);
    let mut order: Vec<usize> = (0..subrows.len()).collect();
    let order_known = sort_cols.iter().all(|x| col_why[x.0].is_none());
    if !sort_cols.is_empty() && order_known {
        let ranks: Option<Vec<Option<f64>>> = opt.rank.as_ref().map(|table| subrows.iter().map(|s| rank_of(table, &s.objects)).collect());
        let mut failed: Option<String> = None;
        js::sort_by(&mut order, |&x, &y| {
            for &(i, sort, _) in &sort_cols {
                match compare_natural(&subrows[x].values[i], &subrows[y].values[i]) {
                    Ok(r) => {
                        let r = r * if sort == Sort::Descending { -1.0 } else { 1.0 };
                        if r != 0.0 {
                            return r;
                        }
                    }
                    Err(e) => {
                        failed.get_or_insert(e);
                        return 0.0;
                    }
                }
            }
            if let Some(rk) = &ranks {
                let (rx, ry) = (rk[x], rk[y]);
                if let (Some(a), Some(b)) = (rx, ry) {
                    if a != b {
                        return a - b;
                    }
                }
                if rx.is_none() != ry.is_none() {
                    return if rx.is_none() { 1.0 } else { -1.0 };
                }
            }
            x as f64 - y as f64
        });
        if let Some(e) = failed {
            return Err(e);
        }
    }

    let header: Vec<Val> = columns
        .iter()
        .enumerate()
        .map(|(i, c)| {
            if c.is_none() || col_why[i].is_some() {
                return Val::Null;
            }
            let all_num = !subrows.is_empty() && subrows.iter().all(|s| matches!(s.values[i], Val::Num(_)));
            if all_num {
                Val::Num(subrows.iter().fold(0.0, |t, s| t + if let Val::Num(x) = s.values[i] { x } else { f64::NAN }))
            } else {
                Val::Null
            }
        })
        .collect();

    let subrows: Vec<Subrow> = subrows
        .into_iter()
        .map(|s| Subrow {
            values: s.values.into_iter().enumerate().map(|(i, v)| if col_why[i].is_some() { Val::Null } else { v }).collect(),
            objects: s.objects,
        })
        .collect();

    Ok(DbRow {
        subrows,
        order,
        order_known,
        header,
        unsupported: columns.iter().enumerate().map(|(i, c)| if c.is_none() { None } else { col_why[i].clone() }).collect(),
    })
}
