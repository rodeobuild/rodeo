//! ast.ts in Rust: a worksheet formula as a tree, and the name table and records a parse reads (ParseContext).
//!
//! The tree's numbers are f64 and its strings are UTF-16 code units (Vec<u16>), as the TypeScript's are: a string
//! with a lone surrogate round-trips, and positions in the parser's messages are UTF-16 indexes. Each object key the
//! TypeScript writes only sometimes (`mark`, `empty`) is an Option, so an absent key stays absent.
//! to_value / from_value give the TypeScript's plain objects, keys in the order its literals set them.

use rodeo_format::{js, Obj, Value};

pub type Units = Vec<u16>;

/// A cell of the worksheet, 0-based (the `cell` node and a range's ends).
#[derive(Clone, Debug, PartialEq)]
pub struct CellRef {
    pub row: f64,
    pub col: f64,
    pub abs_row: bool,
    pub abs_col: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Node {
    Num { v: f64 },
    Int { v: f64 },
    Str { v: Units, rf: f64, tok: f64 },
    Word { v: Units },
    Bool { v: bool },
    Field { rec: Units, rec_ref: f64, rec_quoted: bool, field: Units, ty: f64, offset: f64, field_quoted: bool },
    Sheet { sheet: Units, rf: f64, d_row: f64, d_col: f64 },
    Call { fnid: f64, args: Vec<Node>, empty: Option<bool> },
    Cell(CellRef),
    Range { a: CellRef, b: CellRef },
    Neg { a: Box<Node> },
    If { test: Box<Node>, then: Box<Node>, els: Box<Node> },
    Op { op: f64, a: Box<Node>, b: Box<Node> },
    Post { op: f64, a: Box<Node> },
    Paren { a: Box<Node> },
    Set { items: Vec<Node>, mark: Option<bool> },
    Kw { id: f64, mark: Option<bool> },
}

/// What a parse looks up: a name's index in the name table (0 when absent), a record format's field, and the cell the
/// formula sits in (for 'Sheet':C2). Built from the probe's plain data, so the same lookups as the TypeScript's.
#[derive(Default)]
pub struct ParseCtx {
    pub names: crate::fast_map::FxHashMap<Units, f64>,
    pub fields: crate::fast_map::FxHashMap<(Units, Units), (f64, f64)>,
    pub at: Option<(f64, f64)>,
}

impl ParseCtx {
    pub fn name_index(&self, name: &[u16]) -> f64 {
        self.names.get(name).copied().unwrap_or(0.0)
    }
    pub fn field(&self, rec: &[u16], field: &[u16]) -> Option<(f64, f64)> {
        self.fields.get(&(rec.to_vec(), field.to_vec())).copied()
    }
}

/// A JavaScript string as its code units (a Str or a Str16 crosses either way).
pub fn units_of(v: &Value) -> Units {
    match v {
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// A string made of code units, as a Value.
pub fn text_value(u: &[u16]) -> Value {
    js::string_from_utf16(u)
}

fn num_of(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn bool_of(v: &Value) -> bool {
    matches!(v, Value::Bool(true))
}

fn opt_bool(v: &Value) -> Option<bool> {
    match v {
        Value::Undefined => None,
        Value::Bool(b) => Some(*b),
        other => Some(other.as_bool().unwrap_or(false)),
    }
}

fn cell_value(c: &CellRef) -> Value {
    Obj::new()
        .set("k", "cell")
        .set("row", c.row)
        .set("col", c.col)
        .set("absRow", c.abs_row)
        .set("absCol", c.abs_col)
        .into()
}

fn cell_from(v: &Value) -> CellRef {
    CellRef {
        row: num_of(v.get("row")),
        col: num_of(v.get("col")),
        abs_row: bool_of(v.get("absRow")),
        abs_col: bool_of(v.get("absCol")),
    }
}

impl CellRef {
    pub fn to_value(&self) -> Value {
        cell_value(self)
    }
}

impl Node {
    /// The TypeScript's object for this node, its keys in the order the TypeScript's literal sets them.
    pub fn to_value(&self) -> Value {
        match self {
            Node::Num { v } => Obj::new().set("k", "num").set("v", *v).into(),
            Node::Int { v } => Obj::new().set("k", "int").set("v", *v).into(),
            Node::Str { v, rf, tok } => Obj::new().set("k", "str").set("v", text_value(v)).set("ref", *rf).set("tok", *tok).into(),
            Node::Word { v } => Obj::new().set("k", "word").set("v", text_value(v)).into(),
            Node::Bool { v } => Obj::new().set("k", "bool").set("v", *v).into(),
            Node::Field { rec, rec_ref, rec_quoted, field, ty, offset, field_quoted } => Obj::new()
                .set("k", "field")
                .set("rec", text_value(rec))
                .set("recRef", *rec_ref)
                .set("recQuoted", *rec_quoted)
                .set("field", text_value(field))
                .set("type", *ty)
                .set("offset", *offset)
                .set("fieldQuoted", *field_quoted)
                .into(),
            Node::Sheet { sheet, rf, d_row, d_col } => Obj::new()
                .set("k", "sheet")
                .set("sheet", text_value(sheet))
                .set("ref", *rf)
                .set("dRow", *d_row)
                .set("dCol", *d_col)
                .into(),
            Node::Call { fnid, args, empty } => Obj::new()
                .set("k", "call")
                .set("fn", *fnid)
                .set("args", Value::Arr(args.iter().map(Node::to_value).collect()))
                .set_opt("empty", *empty)
                .into(),
            Node::Cell(c) => c.to_value(),
            Node::Range { a, b } => Obj::new().set("k", "range").set("a", a.to_value()).set("b", b.to_value()).into(),
            Node::Neg { a } => Obj::new().set("k", "neg").set("a", a.to_value()).into(),
            Node::If { test, then, els } => Obj::new()
                .set("k", "if")
                .set("test", test.to_value())
                .set("then", then.to_value())
                .set("else", els.to_value())
                .into(),
            Node::Op { op, a, b } => Obj::new().set("k", "op").set("op", *op).set("a", a.to_value()).set("b", b.to_value()).into(),
            Node::Post { op, a } => Obj::new().set("k", "post").set("op", *op).set("a", a.to_value()).into(),
            Node::Paren { a } => Obj::new().set("k", "paren").set("a", a.to_value()).into(),
            Node::Set { items, mark } => Obj::new()
                .set("k", "set")
                .set("items", Value::Arr(items.iter().map(Node::to_value).collect()))
                .set_opt("mark", *mark)
                .into(),
            Node::Kw { id, mark } => Obj::new().set("k", "kw").set("id", *id).set_opt("mark", *mark).into(),
        }
    }

    /// The node a TypeScript object is (the shape to_value writes). Anything else is handed back to the TypeScript.
    pub fn from_value(v: &Value) -> Result<Node, String> {
        let kind = match v.get("k") {
            Value::Str(s) => s.clone(),
            _ => return Err(rodeo_format::wasm::to_typescript("a formula node without its kind")),
        };
        let kid = |key: &str| -> Result<Box<Node>, String> { Ok(Box::new(Node::from_value(v.get(key))?)) };
        let list = |key: &str| -> Result<Vec<Node>, String> {
            match v.get(key) {
                Value::Arr(items) => items.iter().map(Node::from_value).collect(),
                _ => Err(rodeo_format::wasm::to_typescript("a formula node's list is not an array")),
            }
        };
        Ok(match kind.as_str() {
            "num" => Node::Num { v: num_of(v.get("v")) },
            "int" => Node::Int { v: num_of(v.get("v")) },
            "str" => Node::Str { v: units_of(v.get("v")), rf: num_of(v.get("ref")), tok: num_of(v.get("tok")) },
            "word" => Node::Word { v: units_of(v.get("v")) },
            "bool" => Node::Bool { v: bool_of(v.get("v")) },
            "field" => Node::Field {
                rec: units_of(v.get("rec")),
                rec_ref: num_of(v.get("recRef")),
                rec_quoted: bool_of(v.get("recQuoted")),
                field: units_of(v.get("field")),
                ty: num_of(v.get("type")),
                offset: num_of(v.get("offset")),
                field_quoted: bool_of(v.get("fieldQuoted")),
            },
            "sheet" => Node::Sheet {
                sheet: units_of(v.get("sheet")),
                rf: num_of(v.get("ref")),
                d_row: num_of(v.get("dRow")),
                d_col: num_of(v.get("dCol")),
            },
            "call" => Node::Call { fnid: num_of(v.get("fn")), args: list("args")?, empty: opt_bool(v.get("empty")) },
            "cell" => Node::Cell(cell_from(v)),
            "range" => Node::Range { a: cell_from(v.get("a")), b: cell_from(v.get("b")) },
            "neg" => Node::Neg { a: kid("a")? },
            "if" => Node::If { test: kid("test")?, then: kid("then")?, els: kid("else")? },
            "op" => Node::Op { op: num_of(v.get("op")), a: kid("a")?, b: kid("b")? },
            "post" => Node::Post { op: num_of(v.get("op")), a: kid("a")? },
            "paren" => Node::Paren { a: kid("a")? },
            "set" => Node::Set { items: list("items")?, mark: opt_bool(v.get("mark")) },
            "kw" => Node::Kw { id: num_of(v.get("id")), mark: opt_bool(v.get("mark")) },
            _ => return Err(rodeo_format::wasm::to_typescript("a formula node of a kind the module does not know")),
        })
    }
}
