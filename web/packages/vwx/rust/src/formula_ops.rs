//! The formula probe operations (340 to 419): each exported function of formula/names.ts, text.ts, tokens.ts (and the
//! engine and database, when ported) put to the check (src/vwxFormulaWasm.check.ts). The input is an array, its items
//! the function's arguments in order, as lib.rs's list above.
//!
//!  340  functionName(t)                 names.ts  -> string | undefined
//!  341  functionToken(name)             names.ts  -> number | undefined
//!  342  keywordName(t)                  names.ts  -> string | undefined
//!  343  keywordToken(name)              names.ts  -> number | undefined
//!  344  operatorSymbol(t)               names.ts  -> string | undefined
//!  345  operatorToken(sym)              names.ts  -> number | undefined
//!  346  anyOperatorSymbol(t)            names.ts  -> string | undefined
//!  347  anyOperatorToken(sym)           names.ts  -> number | undefined
//!  348  anyFunctionName(t)              names.ts  -> string | undefined
//!  349  anyFunctionToken(name)          names.ts  -> number | undefined
//!  350  hex4(t)                         names.ts  -> string
//!  351  cellText(row, col, absR, absC)  text.ts   -> string
//!  352  fromExtended(bytes)             tokens.ts -> number
//!  360  parse(text, ctx)                text.ts   -> node tree (ctx: {names, fields, at})
//!  361  toText(tree, at)                text.ts   -> string
//!  362  decode(bytes)                   tokens.ts -> node tree
//!  363  encode(tree)                    tokens.ts -> Uint8Array
//!  364  unwritable(tree)                tokens.ts -> string | null

use crate::formula_ast::{text_value, units_of, Node, ParseCtx};
use crate::formula_names as n;
use crate::formula_text::{cell_text, parse, to_text};
use crate::formula_tokens::{decode, encode, from_extended, unwritable};
use rodeo_format::Value;

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn opt_str(s: Option<&str>) -> Value {
    match s {
        Some(s) => Value::Str(s.to_string()),
        None => Value::Undefined,
    }
}

fn opt_num(t: Option<f64>) -> Value {
    match t {
        Some(t) => Value::Num(t),
        None => Value::Undefined,
    }
}

fn name_arg(v: &Value) -> Result<String, String> {
    let u = units_of(v);
    String::from_utf16(&u).map_err(|_| rodeo_format::wasm::to_typescript("a name with a lone surrogate"))
}

fn ctx_of(v: &Value) -> ParseCtx {
    let mut ctx = ParseCtx::default();
    if let Value::Arr(names) = v.get("names") {
        for pair in names {
            if let Value::Arr(p) = pair {
                ctx.names.insert(units_of(&p[0]), num(&p[1]));
            }
        }
    }
    if let Value::Arr(fields) = v.get("fields") {
        for f in fields {
            if let Value::Arr(p) = f {
                ctx.fields.insert((units_of(&p[0]), units_of(&p[1])), (num(&p[2]), num(&p[3])));
            }
        }
    }
    // a plain number[] crosses packed
    if let Some(at) = v.get("at").nums() {
        if at.len() >= 2 {
            ctx.at = Some((at[0], at[1]));
        }
    }
    ctx
}

/// the cell a print is for: {row, col} (undefined when the print has none)
fn at_of(v: &Value) -> Option<(f64, f64)> {
    match v {
        Value::Obj(_) => Some((num(v.get("row")), num(v.get("col")))),
        _ => None,
    }
}

/// The module's formula operations (see the list above).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        340 => opt_str(n::function_name(num(arg(input, 0)))),
        341 => opt_num(n::function_token(&name_arg(arg(input, 0))?)?),
        342 => opt_str(n::keyword_name(num(arg(input, 0)))),
        343 => opt_num(n::keyword_token(&name_arg(arg(input, 0))?)?),
        344 => opt_str(n::operator_symbol(num(arg(input, 0)))),
        345 => opt_num(n::operator_token(&name_arg(arg(input, 0))?)?),
        346 => opt_str(n::any_operator_symbol(num(arg(input, 0)))),
        347 => opt_num(n::any_operator_token(&name_arg(arg(input, 0))?)?),
        348 => opt_str(n::any_function_name(num(arg(input, 0)))),
        349 => opt_num(n::any_function_token(&name_arg(arg(input, 0))?)?),
        350 => Value::Str(n::hex4(num(arg(input, 0)))?),
        351 => text_value(&cell_text(
            num(arg(input, 0)),
            num(arg(input, 1)),
            matches!(arg(input, 2), Value::Bool(true)),
            matches!(arg(input, 3), Value::Bool(true)),
        )?),
        352 => Value::Num(from_extended(arg(input, 0).as_bytes().ok_or("argument 0 is not bytes")?)?),
        360 => {
            let text = units_of(arg(input, 0));
            let ctx = ctx_of(arg(input, 1));
            parse(&text, &ctx)?.to_value()
        }
        361 => text_value(&to_text(&Node::from_value(arg(input, 0))?, at_of(arg(input, 1)))?),
        362 => decode(arg(input, 0).as_bytes().ok_or("argument 0 is not bytes")?)?.to_value(),
        363 => Value::Bytes(encode(&Node::from_value(arg(input, 0))?)?),
        364 => match unwritable(&Node::from_value(arg(input, 0))?)? {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
        _ => return Err(format!("no formula operation {op}")),
    })
}
