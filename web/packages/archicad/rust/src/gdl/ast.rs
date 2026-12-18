//! ast.rs: the GDL instruction set, the Rust form of ../../src/gdl/ast.ts. A compiled script is a flat list of
//! instructions with jumps (the parser compiles every block to them); names are upper-case ASCII, string text is
//! UTF-16 as JavaScript holds it. `to_value` gives the TypeScript's Program as data (the same keys, in the same order).
//!
//! The layout is kept small, since a part's compiled scripts stay cached for the whole run: an Expr is 16 bytes and an
//! Instr 40 (they were 56 and 232). The big payloads sit behind a Box (a reference, a call, a loop), a name is an Rc<str>
//! shared by every node of one script that spells it the same way (the parser interns them), and the lists are exact-size.

use rodeo_format::{js, Value};
use std::rc::Rc;

/// An upper-case name, shared by the nodes of one script that spell it alike.
pub type Name = Rc<str>;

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
    /// a string literal's text, UTF-16 (boxed so that the common nodes stay 16 bytes)
    Str(Box<Vec<u16>>),
    Ref(Box<LValue>),
    Un(UnOp, Box<Expr>),
    /// the operator and its two operands
    Bin(BinOp, Box<(Expr, Expr)>),
    Fn(Box<FnCall>),
}

/// A function call: the upper-case name and its arguments.
#[derive(Clone, Debug, PartialEq)]
pub struct FnCall {
    pub name: Name,
    pub args: Vec<Expr>,
}

/// A place a value is stored: a variable then any [indices] and .keys.
#[derive(Clone, Debug, PartialEq)]
pub struct LValue {
    pub name: Name,
    pub path: Box<[Access]>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Access {
    Idx(Box<[Expr]>),
    Key(Name),
}

/// A FOR loop's parts (boxed in Ins::For: the loop's header is rare next to the statements).
#[derive(Clone, Debug, PartialEq)]
pub struct ForSpec {
    pub v: LValue,
    pub from: Expr,
    pub to: Expr,
    pub step: Option<Expr>,
    pub exit: usize,
}

/// A command with its arguments (boxed in Ins::Cmd).
#[derive(Clone, Debug, PartialEq)]
pub struct CmdSpec {
    pub name: Name,
    pub args: Vec<Expr>,
}

/// A macro call (boxed in Ins::Call).
#[derive(Clone, Debug, PartialEq)]
pub struct CallSpec {
    pub macro_: Expr,
    pub all: bool,
    pub named: Vec<(Name, Expr)>,
    pub positional: Vec<Expr>,
    pub returned: Vec<LValue>,
}

/// One instruction's kind (ast.ts's Ins without its line).
#[derive(Clone, Debug, PartialEq)]
pub enum Ins {
    Assign { target: Box<LValue>, value: Expr },
    Jump { to: usize },
    JumpIfNot { cond: Expr, to: usize },
    Goto(Expr),
    Gosub(Expr),
    Return,
    For(Box<ForSpec>),
    Next { loop_at: usize },
    End(Vec<Expr>),
    Cmd(Box<CmdSpec>),
    Call(Box<CallSpec>),
    Parameters(Vec<(Name, Expr)>),
    Dim(Vec<(Name, Vec<Expr>)>),
    Dict(Vec<Name>),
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
        Expr::Bin(op, ab) => obj(vec![("k", s("bin")), ("op", s(op.text())), ("a", expr_value(&ab.0)), ("b", expr_value(&ab.1))]),
        Expr::Fn(f) => obj(vec![("k", s("fn")), ("name", s(&f.name)), ("args", exprs_value(&f.args))]),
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

fn named_value(list: &[(Name, Expr)]) -> Value {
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
        Ins::For(f) => vec![
            ("op", s("for")),
            ("v", lvalue_value(&f.v)),
            ("from", expr_value(&f.from)),
            ("to", expr_value(&f.to)),
            ("step", f.step.as_ref().map_or(Value::Null, expr_value)),
            ("exit", n(f.exit)),
        ],
        Ins::Next { loop_at } => vec![("op", s("next")), ("loop", n(*loop_at))],
        Ins::End(values) => vec![("op", s("end")), ("values", exprs_value(values))],
        Ins::Cmd(c) => vec![("op", s("cmd")), ("name", s(&c.name)), ("args", exprs_value(&c.args))],
        Ins::Call(c) => vec![
            ("op", s("call")),
            ("macro", expr_value(&c.macro_)),
            ("all", Value::Bool(c.all)),
            ("named", named_value(&c.named)),
            ("positional", exprs_value(&c.positional)),
            ("returned", Value::Arr(c.returned.iter().map(lvalue_value).collect())),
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
