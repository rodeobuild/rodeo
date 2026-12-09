//! ast.rs: the GDL instruction set, the Rust form of ../../src/gdl/ast.ts. A compiled script is a flat list of
//! instructions with jumps (the parser compiles every block to them); names are upper-case ASCII, string text is
//! UTF-16 as JavaScript holds it. `to_value` gives the TypeScript's Program as data (the same keys, in the same order).

use rodeo_format::{js, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnOp {
    Minus,
    Plus,
    Not,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
    Pow,
    Mod,
    Eq,
    Ne,
    Lt,
    Gt,
    Le,
    Ge,
    And,
    Or,
    Exor,
}

impl BinOp {
    /// The operator as the TypeScript's ast writes it ("^" for ^ and **, "MOD" for % and MOD).
    pub fn text(self) -> &'static str {
        match self {
            BinOp::Add => "+",
            BinOp::Sub => "-",
            BinOp::Mul => "*",
            BinOp::Div => "/",
            BinOp::Pow => "^",
            BinOp::Mod => "MOD",
            BinOp::Eq => "=",
            BinOp::Ne => "<>",
            BinOp::Lt => "<",
            BinOp::Gt => ">",
            BinOp::Le => "<=",
            BinOp::Ge => ">=",
            BinOp::And => "AND",
            BinOp::Or => "OR",
            BinOp::Exor => "EXOR",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Expr {
    Num(f64),
    /// a string literal's text, UTF-16
    Str(Vec<u16>),
    Ref(LValue),
    Un(UnOp, Box<Expr>),
    Bin(BinOp, Box<Expr>, Box<Expr>),
    /// a function call: the upper-case name and its arguments
    Fn(String, Vec<Expr>),
}

/// A place a value is stored: a variable then any [indices] and .keys.
#[derive(Clone, Debug, PartialEq)]
pub struct LValue {
    pub name: String,
    pub path: Vec<Access>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Access {
    Idx(Vec<Expr>),
    Key(String),
}

/// One instruction's kind (ast.ts's Ins without its line).
#[derive(Clone, Debug, PartialEq)]
pub enum Ins {
    Assign { target: LValue, value: Expr },
    Jump { to: usize },
    JumpIfNot { cond: Expr, to: usize },
    Goto(Expr),
    Gosub(Expr),
    Return,
    For { v: LValue, from: Expr, to: Expr, step: Option<Expr>, exit: usize },
    Next { loop_at: usize },
    End(Vec<Expr>),
    Cmd { name: String, args: Vec<Expr> },
    Call { macro_: Expr, all: bool, named: Vec<(String, Expr)>, positional: Vec<Expr>, returned: Vec<LValue> },
    Parameters(Vec<(String, Expr)>),
    Dim(Vec<(String, Vec<Expr>)>),
    Dict(Vec<String>),
}

/// An instruction and the source line it came from.
#[derive(Clone, Debug, PartialEq)]
pub struct Instr {
    pub line: u32,
    pub ins: Ins,
}

/// A compiled script: its instructions, and its labels in the order the TypeScript's Map holds them (a label set twice
/// keeps its first place and takes the second value).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Program {
    pub ins: Vec<Instr>,
    pub labels: Vec<(Vec<u16>, usize)>,
}

fn s(text: &str) -> Value {
    Value::Str(text.to_string())
}

fn obj(kv: Vec<(&'static str, Value)>) -> Value {
    Value::Obj(kv.into_iter().map(|(k, v)| (k.into(), v)).collect())
}

fn expr_value(e: &Expr) -> Value {
    match e {
        Expr::Num(v) => obj(vec![("k", s("num")), ("v", Value::Num(*v))]),
        Expr::Str(t) => obj(vec![("k", s("str")), ("v", js::string_from_utf16(t))]),
        Expr::Ref(l) => obj(vec![("k", s("ref")), ("ref", lvalue_value(l))]),
        Expr::Un(op, x) => {
            let op = match op {
                UnOp::Minus => "-",
                UnOp::Plus => "+",
                UnOp::Not => "NOT",
            };
            obj(vec![("k", s("un")), ("op", s(op)), ("e", expr_value(x))])
        }
        Expr::Bin(op, a, b) => obj(vec![("k", s("bin")), ("op", s(op.text())), ("a", expr_value(a)), ("b", expr_value(b))]),
        Expr::Fn(name, args) => obj(vec![("k", s("fn")), ("name", s(name)), ("args", exprs_value(args))]),
    }
}

fn exprs_value(list: &[Expr]) -> Value {
    Value::Arr(list.iter().map(expr_value).collect())
}

fn lvalue_value(l: &LValue) -> Value {
    let path = l
        .path
        .iter()
        .map(|a| match a {
            Access::Idx(idx) => obj(vec![("idx", exprs_value(idx))]),
            Access::Key(k) => obj(vec![("key", s(k))]),
        })
        .collect();
    obj(vec![("name", s(&l.name)), ("path", Value::Arr(path))])
}

fn named_value(list: &[(String, Expr)]) -> Value {
    Value::Arr(list.iter().map(|(name, v)| obj(vec![("name", s(name)), ("value", expr_value(v))])).collect())
}

fn ins_value(i: &Instr) -> Value {
    let n = |x: usize| Value::Num(x as f64);
    let mut kv: Vec<(&'static str, Value)> = match &i.ins {
        Ins::Assign { target, value } => vec![("op", s("assign")), ("target", lvalue_value(target)), ("value", expr_value(value))],
        Ins::Jump { to } => vec![("op", s("jump")), ("to", n(*to))],
        Ins::JumpIfNot { cond, to } => vec![("op", s("jumpIfNot")), ("cond", expr_value(cond)), ("to", n(*to))],
        Ins::Goto(label) => vec![("op", s("goto")), ("label", expr_value(label))],
        Ins::Gosub(label) => vec![("op", s("gosub")), ("label", expr_value(label))],
        Ins::Return => vec![("op", s("return"))],
        Ins::For { v, from, to, step, exit } => vec![
            ("op", s("for")),
            ("v", lvalue_value(v)),
            ("from", expr_value(from)),
            ("to", expr_value(to)),
            ("step", step.as_ref().map_or(Value::Null, expr_value)),
            ("exit", n(*exit)),
        ],
        Ins::Next { loop_at } => vec![("op", s("next")), ("loop", n(*loop_at))],
        Ins::End(values) => vec![("op", s("end")), ("values", exprs_value(values))],
        Ins::Cmd { name, args } => vec![("op", s("cmd")), ("name", s(name)), ("args", exprs_value(args))],
        Ins::Call { macro_, all, named, positional, returned } => vec![
            ("op", s("call")),
            ("macro", expr_value(macro_)),
            ("all", Value::Bool(*all)),
            ("named", named_value(named)),
            ("positional", exprs_value(positional)),
            ("returned", Value::Arr(returned.iter().map(lvalue_value).collect())),
        ],
        Ins::Parameters(items) => vec![("op", s("parameters")), ("items", named_value(items))],
        Ins::Dim(items) => vec![
            ("op", s("dim")),
            ("items", Value::Arr(items.iter().map(|(name, dims)| obj(vec![("name", s(name)), ("dims", exprs_value(dims))])).collect())),
        ],
        Ins::Dict(names) => vec![("op", s("dict")), ("names", Value::Arr(names.iter().map(|x| s(x)).collect()))],
    };
    kv.push(("line", Value::Num(i.line as f64)));
    obj(kv)
}

impl Program {
    /// The TypeScript's Program: { ins, labels } with the instructions as ast.ts writes them.
    pub fn to_value(&self) -> Value {
        let labels = self.labels.iter().map(|(k, v)| (js::string_from_utf16(k), Value::Num(*v as f64))).collect();
        obj(vec![("ins", Value::Arr(self.ins.iter().map(ins_value).collect())), ("labels", Value::Map(labels))])
    }
}
