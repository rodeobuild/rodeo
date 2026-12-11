//! names.ts in Rust: the worksheet formula tokens' names (functions, criteria keywords, operators) and the unsettled
//! ones Rodeo works out but no file holds a token for (negative ids). Step for step from ../../src/formula/names.ts.
//!
//! The TypeScript's lookups upper-case the name with String.prototype.toUpperCase, which maps some non-ASCII letters
//! to ASCII ones (long s to S, dotless i to I): a non-ASCII name is handed back to the TypeScript (to_typescript).
//! The parser only ever looks up ASCII names.

use rodeo_format::wasm::to_typescript;

pub const END: f64 = 0x0690 as f64;
pub const NUMBER: f64 = 0x065a as f64;
pub const INT: f64 = 0x0295 as f64;
pub const STRING: f64 = 0x065b as f64;
pub const OPTION_STRING: f64 = 0x0695 as f64;
pub const KEYWORD_STRING: f64 = 0x0696 as f64;
pub const WORD: f64 = 0x029b as f64;
pub const TRUE: f64 = 0x0291 as f64;
pub const RECORD: f64 = 0x029c as f64;
pub const RECORD_QUOTED: f64 = 0x029d as f64;
pub const FIELD: f64 = 0x029e as f64;
pub const FIELD_QUOTED: f64 = 0x029f as f64;
pub const SHEET: f64 = 0x0299 as f64;
pub const MARK: f64 = 0x0296 as f64;
pub const SET: f64 = 0x0661 as f64;
pub const IN: f64 = 0x0641 as f64;
pub const PAREN: f64 = 0x0665 as f64;
pub const ARGS: f64 = 0x02a5 as f64;
pub const NO_ARGS: f64 = 0x02a6 as f64;
pub const IF: f64 = 0x0682 as f64;
pub const POST: f64 = 0x00e4 as f64;
pub const EQ: f64 = 0x0647 as f64;
pub const NE: f64 = 0x0646 as f64;
pub const AND: f64 = 0x064f as f64;
pub const OR: f64 = 0x0648 as f64;
pub const MUL: f64 = 0x0654 as f64;
pub const STRING_0348: f64 = 0x0348 as f64;
pub const CELL_STRING: f64 = 0x0696 as f64;

/// Functions: the name token comes before its arguments (FUNCTIONS).
pub const FUNCTIONS: &[(u32, &str)] = &[
    (0x029a, "DATABASE"),
    (0x02c7, "COUNT"),
    (0x02e8, "AREA"),
    (0x02f3, "VOLUME"),
    (0x02ee, "LENGTH"),
    (0x02c2, "F02C2"),
    (0x01ef, "F01EF"),
    (0x01e8, "OBJECTDATA"),
    (0x039b, "F039B"),
    (0x00f3, "CONCAT"),
    (0x01e0, "F01E0"),
    (0x01af, "F01AF"),
];

/// Criteria keywords (KEYWORDS).
pub const KEYWORDS: &[(u32, &str)] = &[
    (0x0308, "R"),
    (0x0305, "L"),
    (0x0328, "PON"),
    (0x031e, "NOTINDLVP"),
    (0x0319, "NOTINREFDLVP"),
    (0x031d, "K031D"),
    (0x0345, "K0345"),
    (0x0346, "K0346"),
    (0x0348, "K0348"),
    (0x034d, "K034D"),
    (0x0350, "K0350"),
];

/// Operators by the symbol the text shows them with (OPERATORS).
pub const OPERATORS: &[(u32, &str)] = &[
    (0x0647, "="),
    (0x0646, "<>"),
    (0x064f, "&"),
    (0x0648, "|"),
    (0x0654, "*"),
    (0x0641, "IN"),
    (0x0682, "IF"),
    (0x00e4, "{00E4}"),
];

/// Binary operators (BINARY).
pub const BINARY: &[u32] = &[0x0647, 0x0646, 0x064f, 0x0648, 0x0654];

/// Unsettled binary operators (OP), negative ids.
pub const OP_ADD: f64 = -1.0;
pub const OP_SUB: f64 = -2.0;
pub const OP_DIV: f64 = -3.0;
pub const OP_POW: f64 = -4.0;
pub const OP_LT: f64 = -5.0;
pub const OP_GT: f64 = -6.0;
pub const OP_LE: f64 = -7.0;
pub const OP_GE: f64 = -8.0;

/// Unsettled functions (FN), negative ids, in the TypeScript's order.
pub const FN: &[(f64, &str)] = &[
    (-101.0, "SUM"),
    (-102.0, "AVERAGE"),
    (-103.0, "MIN"),
    (-104.0, "MAX"),
    (-105.0, "ABS"),
    (-106.0, "INT"),
    (-107.0, "ROUND"),
    (-108.0, "SQRT"),
    (-109.0, "SIN"),
    (-110.0, "COS"),
    (-111.0, "TAN"),
    (-112.0, "ASIN"),
    (-113.0, "ACOS"),
    (-114.0, "ATAN"),
    (-115.0, "DEG2RAD"),
    (-116.0, "RAD2DEG"),
    (-117.0, "EXP"),
    (-118.0, "LN"),
    (-119.0, "LOG"),
    (-120.0, "VALUE"),
    (-121.0, "SUBSTRING"),
];

/// Unsettled operators (UNSETTLED_OPERATORS).
pub const UNSETTLED_OPERATORS: &[(f64, &str)] = &[
    (OP_ADD, "+"),
    (OP_SUB, "-"),
    (OP_DIV, "/"),
    (OP_POW, "^"),
    (OP_LT, "<"),
    (OP_GT, ">"),
    (OP_LE, "<="),
    (OP_GE, ">="),
];

/// A token id as a Map keyed by number finds it: the same number (-0 is 0), NaN never.
fn find_f64(table: &[(f64, &'static str)], t: f64) -> Option<&'static str> {
    table.iter().find(|(k, _)| *k == t).map(|(_, n)| *n)
}

fn find_u32(table: &[(u32, &'static str)], t: f64) -> Option<&'static str> {
    table.iter().find(|(k, _)| *k as f64 == t).map(|(_, n)| *n)
}

/// `name.toUpperCase()` for a name the TypeScript looks up: ASCII only (other names are the TypeScript's).
fn upper(name: &str) -> Result<String, String> {
    if !name.is_ascii() {
        return Err(to_typescript("a name with a non-ASCII letter is upper-cased by the engine"));
    }
    Ok(name.to_ascii_uppercase())
}

fn token_u32(table: &[(u32, &'static str)], name: &str) -> Result<Option<f64>, String> {
    let up = upper(name)?;
    Ok(table.iter().find(|(_, n)| *n == up).map(|(k, _)| *k as f64))
}

pub fn function_name(token: f64) -> Option<&'static str> {
    find_u32(FUNCTIONS, token)
}
pub fn function_token(name: &str) -> Result<Option<f64>, String> {
    token_u32(FUNCTIONS, name)
}
pub fn keyword_name(token: f64) -> Option<&'static str> {
    find_u32(KEYWORDS, token)
}
pub fn keyword_token(name: &str) -> Result<Option<f64>, String> {
    token_u32(KEYWORDS, name)
}
pub fn operator_symbol(token: f64) -> Option<&'static str> {
    find_u32(OPERATORS, token)
}
pub fn operator_token(symbol: &str) -> Result<Option<f64>, String> {
    token_u32(OPERATORS, symbol)
}
pub fn is_binary(token: f64) -> bool {
    BINARY.iter().any(|b| *b as f64 == token)
}

/// anyOperatorSymbol: a settled or unsettled operator's symbol.
pub fn any_operator_symbol(id: f64) -> Option<&'static str> {
    operator_symbol(id).or_else(|| find_f64(UNSETTLED_OPERATORS, id))
}

/// anyOperatorToken: the id for a symbol, settled (upper-cased) or unsettled (matched as written).
pub fn any_operator_token(symbol: &str) -> Result<Option<f64>, String> {
    if let Some(t) = operator_token(symbol)? {
        return Ok(Some(t));
    }
    Ok(UNSETTLED_OPERATORS.iter().find(|(_, n)| *n == symbol).map(|(k, _)| *k))
}

/// anyFunctionName: a function's name, settled or unsettled.
pub fn any_function_name(id: f64) -> Option<&'static str> {
    function_name(id).or_else(|| find_f64(FN, id))
}

/// anyFunctionToken: a function's id by its name, settled or unsettled.
pub fn any_function_token(name: &str) -> Result<Option<f64>, String> {
    if let Some(t) = function_token(name)? {
        return Ok(Some(t));
    }
    let up = upper(name)?;
    Ok(FN.iter().find(|(_, n)| *n == up).map(|(k, _)| *k))
}

/// hex4: the token as upper-case hex, at least four digits (toString(16) then padStart(4, "0")). Whole numbers only;
/// a fractional token's hex is the engine's to write, so it is handed back.
pub fn hex4(token: f64) -> Result<String, String> {
    if !token.is_finite() || token.fract() != 0.0 {
        return Err(to_typescript("a token that is not a whole number is spelled by the engine"));
    }
    let digits = format!("{:X}", token.abs() as u64);
    let s = if token < 0.0 { format!("-{digits}") } else { digits };
    Ok(format!("{s:0>4}"))
}
