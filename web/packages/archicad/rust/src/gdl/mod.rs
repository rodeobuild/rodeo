//! The GDL front end in Rust (../../src/gdl: lexer.ts, parser.ts, ast.ts): the lexer and the parser, slice F1 of the
//! port. Operations: 300 lex(text) → the tokens as lexer.ts gives them; 301 parse(text) → the Program as ast.ts gives
//! it, or the GdlSyntaxError's message. The interpreter (interp.ts) will run the Program directly (ast.rs's types).

pub mod ast;
pub mod attribute_requests;
pub mod binary;
pub mod cuts;
pub mod functions;
pub mod interp;
pub mod lexer;
pub mod parser;
pub mod polygon;
pub mod prims2d;
pub mod prims3d;
pub mod prisms;
pub mod primitives;
pub mod runtime;
pub mod runtime_probes;
pub mod sweeps;
pub mod ts_commands;

use ast::Program;
use lexer::{lex, Tok};
use parser::{parse, Fail};
use rodeo_format::{js, wasm, Value};

/// The script's text as UTF-16 units: a string as JavaScript holds it.
fn text_units(input: &Value) -> Result<Vec<u16>, String> {
    match input {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err("GDL: the script is not text".to_string()),
    }
}

fn token_value(src: &[u16], t: &Tok) -> Value {
    let v = match t.stat {
        Some(x) => Value::Str(x.to_string()),
        None => js::string_from_utf16(&src[t.s..t.e]),
    };
    Value::Obj(vec![
        ("t".into(), Value::Str(t.t.name().to_string())),
        ("v".into(), v),
        ("n".into(), Value::Num(t.n)),
        ("line".into(), Value::Num(t.line as f64)),
    ])
}

/// The GDL operations: 300 and 301 take the script's text (the input itself); 302 to 312 are the runtime's probes
/// (runtime_probes.rs).
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    if op == 320 {
        return interp::run_op(input);
    }
    if (302..=312).contains(&op) {
        return runtime_probes::probe(op, input);
    }
    if (321..=323).contains(&op) {
        return polygon::probe(op, input);
    }
    if op == 324 {
        return prisms::probe_signed_volume(input);
    }
    if op == 325 {
        return primitives::probe(op, input);
    }
    if (326..=327).contains(&op) {
        return binary::probe(op, input);
    }
    if (328..=335).contains(&op) {
        return cuts::probe(op, input);
    }
    let units = text_units(input)?;
    match op {
        300 => Ok(Value::Arr(lex(&units)?.iter().map(|t| token_value(&units, t)).collect())),
        301 => match parse(&units) {
            Ok(p) => Ok(program_value(&p)),
            Err(Fail::Syntax(message)) => Err(message),
            Err(Fail::Hand) => Err(wasm::to_typescript("GDL script nested past the module's limit")),
        },
        _ => Err(format!("no GDL operation {op}")),
    }
}

fn program_value(p: &Program) -> Value {
    p.to_value()
}
