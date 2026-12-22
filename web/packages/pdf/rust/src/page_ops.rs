//! pageOps.ts's reading of the content operators a page drew (tokens, arrayNumbers, stringText, stateAlpha, onWhite), step
//! for step. A JavaScript string is UTF-16 units, so the content is read as units, and the regular expressions' character
//! classes are the same sets (\s is js::is_space). Probes 83 to 87 are routed here from slice_probes.rs.
//!
//! One TypeScript accident is fixed here and in pageOps.ts: an array operand with no closing "]" made tokens() read from
//! the start again, forever. Such an array now runs to the end of the content.

use rodeo_format::js;
use rodeo_format::{Obj as VObj, Value};

/// A content token (pageOps.ts's Token), its text where the content has it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Token<'a> {
    Num { v: f64, raw: &'a [u16] },
    Name { v: &'a [u16] },
    Str { raw: &'a [u16] },
    Arr { raw: &'a [u16] },
    Op { v: &'a [u16] },
}

const SLASH: u16 = 0x2f;
const PERCENT: u16 = 0x25;
const LBRACKET: u16 = 0x5b;
const RBRACKET: u16 = 0x5d;
const LPAREN: u16 = 0x28;
const RPAREN: u16 = 0x29;
const LT: u16 = 0x3c;
const GT: u16 = 0x3e;
const BACKSLASH: u16 = 0x5c;

/// /\s/ on one UTF-16 unit.
#[inline]
fn is_ws(u: u16) -> bool {
    if u < 0x80 {
        return u == 0x20 || (0x09..=0x0d).contains(&u);
    }
    char::from_u32(u as u32).is_some_and(js::is_space)
}

/// The characters that end a name: /[\s/[\]()<>]/.
#[inline]
fn is_name_end(u: u16) -> bool {
    is_ws(u) || matches!(u, SLASH | LBRACKET | RBRACKET | LPAREN | RPAREN | LT | GT)
}

/// The characters that end a word: /[\s/[\]()<>%]/.
#[inline]
fn is_word_end(u: u16) -> bool {
    // numbers and operators are almost all of a page: no ending is above "]" in ASCII, nor one of 0 to 9
    if (0x2a..=0x2e).contains(&u) || is_digit(u) || (0x5e..0x80).contains(&u) {
        return false;
    }
    is_name_end(u) || u == PERCENT
}

fn is_digit(u: u16) -> bool {
    (0x30..=0x39).contains(&u)
}

/// Number(word) for a string of units (a lone surrogate is never a number, so the lossy form gives the same NaN).
fn to_number(units: &[u16]) -> f64 {
    // a number's text is short and ASCII: read without a string of its own
    let mut buf = [0u8; 40];
    if units.len() <= buf.len() && units.iter().all(|&u| u < 0x80) {
        for (b, &u) in buf.iter_mut().zip(units) {
            *b = u as u8;
        }
        if let Ok(t) = std::str::from_utf8(&buf[..units.len()]) {
            return js::to_number(t);
        }
    }
    js::to_number(&String::from_utf16_lossy(units))
}

/// /^[+-]?(\d|\.\d)/ on a word.
fn number_shape(word: &[u16]) -> bool {
    let k = if matches!(word.first(), Some(&0x2b) | Some(&0x2d)) { 1 } else { 0 };
    match word.get(k) {
        Some(&u) if is_digit(u) => true,
        Some(&0x2e) => word.get(k + 1).is_some_and(|&d| is_digit(d)),
        _ => false,
    }
}

/// An operator's name for a match: its text when it is ASCII of 4 units or fewer (every operator a page draws with is), else
/// nothing, which is no operator either.
pub fn op_name<'b>(v: &[u16], buf: &'b mut [u8; 4]) -> &'b str {
    if v.len() > buf.len() || v.iter().any(|&u| u >= 0x80) {
        return "";
    }
    for (b, &u) in buf.iter_mut().zip(v) {
        *b = u as u8;
    }
    std::str::from_utf8(&buf[..v.len()]).unwrap_or("")
}

/// The tokens of a PDF content stream (pageOps.ts's tokens), read as they are asked for: a big page has millions.
pub fn tokens(c: &[u16]) -> Tokens<'_> {
    Tokens { c, i: 0 }
}

pub struct Tokens<'a> {
    c: &'a [u16],
    i: usize,
}

impl<'a> Iterator for Tokens<'a> {
    type Item = Token<'a>;

    fn next(&mut self) -> Option<Token<'a>> {
        let mut i = self.i;
        let token = next_token(self.c, &mut i);
        self.i = i;
        token
    }
}

/// The next token from `at` on, which moves past it; None at the end of the content.
fn next_token<'a>(c: &'a [u16], at: &mut usize) -> Option<Token<'a>> {
    let n = c.len();
    let mut i = *at;
    while i < n {
        let ch = c[i];
        if is_ws(ch) {
            i += 1;
        } else if ch == PERCENT {
            while i < n && c[i] != 0x0a {
                i += 1;
            }
        } else if ch == LPAREN {
            // a literal string: balanced parentheses, backslash escapes
            let mut depth: i64 = 0;
            let mut j = i;
            while j < n {
                let d = c[j];
                if d == BACKSLASH {
                    j += 1;
                } else if d == LPAREN {
                    depth += 1;
                } else if d == RPAREN {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                j += 1;
            }
            let end = (j + 1).min(n);
            *at = j + 1;
            return Some(Token::Str { raw: &c[i..end] });
        } else if ch == LBRACKET {
            // an array runs to its "]", or to the end of the content when there is none
            let end = match c[i..].iter().position(|&u| u == RBRACKET) {
                Some(k) => i + k + 1,
                None => n,
            };
            *at = end;
            return Some(Token::Arr { raw: &c[i..end] });
        } else if ch == SLASH {
            let mut j = i + 1;
            while j < n && !is_name_end(c[j]) {
                j += 1;
            }
            *at = j;
            return Some(Token::Name { v: &c[i + 1..j] });
        } else if ch == LT && i + 1 < n && c[i + 1] == LT {
            // a dictionary operand (inline images): not written by pdf.ts content
            let found = (i..n.saturating_sub(1)).find(|&k| c[k] == GT && c[k + 1] == GT);
            i = match found {
                Some(k) => k + 2,
                None => n,
            };
        } else {
            let mut j = i;
            while j < n && !is_word_end(c[j]) {
                j += 1;
            }
            let end = if j > i { j } else { i + 1 };
            let word = &c[i..end];
            *at = end;
            if number_shape(word) {
                let v = to_number(word);
                if v.is_finite() {
                    return Some(Token::Num { v, raw: word });
                }
            }
            return Some(Token::Op { v: word });
        }
    }
    *at = n;
    None
}

/// The numbers of an array operand ("[3 2]"), as a dash pattern gives them (pageOps.ts's arrayNumbers).
pub fn array_numbers(raw: &[u16]) -> Vec<f64> {
    raw.split(|&u| is_ws(u) || u == LBRACKET || u == RBRACKET)
        .filter(|part| !part.is_empty())
        .map(to_number)
        .filter(|v| v.is_finite())
        .collect()
}

/// The text of a literal string as pdf.ts writes them: Latin-1, octal escapes for the rest (pageOps.ts's stringText).
pub fn string_text(raw: &[u16]) -> Vec<u16> {
    let s: &[u16] = if raw.len() >= 2 { &raw[1..raw.len() - 1] } else { &[] };
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if c != BACKSLASH {
            out.push(c);
            i += 1;
            continue;
        }
        // up to three octal digits after the backslash
        let mut k = 0;
        while k < 3 && i + 1 + k < s.len() && (0x30..=0x37).contains(&s[i + 1 + k]) {
            k += 1;
        }
        if k >= 1 {
            let mut val: u32 = 0;
            for d in 0..k {
                val = val * 8 + (s[i + 1 + d] - 0x30) as u32;
            }
            out.push((val & 0xffff) as u16);
            i += k + 1;
            continue;
        }
        // any other escape is the unit after the backslash (n, r, t, b and f are control characters); none past the end
        i += 1;
        if let Some(&e) = s.get(i) {
            out.push(match e {
                0x6e => 0x0a,
                0x72 => 0x0d,
                0x74 => 0x09,
                0x62 => 0x08,
                0x66 => 0x0c,
                other => other,
            });
        }
        i += 1;
    }
    out
}

/// The opacity an ExtGState dictionary sets under `key` ("ca" or "CA"): the first `/key` followed by a number, clamped
/// to 0 to 1; 1 when it sets none (pageOps.ts's stateAlpha, reading /key\s+([0-9.]+)).
fn alpha_of(dict: &[u16], key: &[u16]) -> f64 {
    let len = dict.len();
    for i in 0..len {
        if dict[i] != SLASH || !dict[i + 1..].starts_with(key) {
            continue;
        }
        let mut k = i + 1 + key.len();
        let ws_start = k;
        while k < len && is_ws(dict[k]) {
            k += 1;
        }
        if k == ws_start {
            continue;
        }
        let run_start = k;
        while k < len && (is_digit(dict[k]) || dict[k] == 0x2e) {
            k += 1;
        }
        if k == run_start {
            continue;
        }
        let v = to_number(&dict[run_start..k]);
        return js::max(0.0, js::min(1.0, v));
    }
    1.0
}

/// The fill (ca) and stroke (CA) opacity an ExtGState dictionary sets (pageOps.ts's stateAlpha).
pub fn state_alpha(dict: Option<&[u16]>) -> (f64, f64) {
    let d = dict.unwrap_or(&[]);
    let ca: Vec<u16> = "ca".encode_utf16().collect();
    let cap_ca: Vec<u16> = "CA".encode_utf16().collect();
    (alpha_of(d, &ca), alpha_of(d, &cap_ca))
}

/// A colour (0 to 1 a channel) drawn at `alpha` over the white page (pageOps.ts's onWhite).
pub fn on_white(rgb: &[f64], alpha: f64) -> Vec<f64> {
    rgb.iter().map(|c| c * alpha + (1.0 - alpha)).collect()
}

// ---- probes ----------------------------------------------------------------------------------------

fn units_arg(v: &Value) -> Result<Vec<u16>, String> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(crate::util::handed()),
    }
}

fn str_value(units: &[u16]) -> Value {
    js::string_from_utf16(units)
}

fn token_value(t: &Token) -> Value {
    match t {
        Token::Num { v, raw } => Value::Obj(VObj::new().set("kind", "num").set("v", *v).set("raw", str_value(raw)).0),
        Token::Name { v } => Value::Obj(VObj::new().set("kind", "name").set("v", str_value(v)).0),
        Token::Str { raw } => Value::Obj(VObj::new().set("kind", "str").set("raw", str_value(raw)).0),
        Token::Arr { raw } => Value::Obj(VObj::new().set("kind", "arr").set("raw", str_value(raw)).0),
        Token::Op { v } => Value::Obj(VObj::new().set("kind", "op").set("v", str_value(v)).0),
    }
}

/// Operations 83 to 87 (lib.rs routes them through slice_probes.rs):
///   83 [content]                 tokens: a list of {kind, v | raw}
///   84 [raw]                     arrayNumbers
///   85 [raw]                     stringText
///   86 [dict or null]            stateAlpha: {fill, stroke}
///   87 [rgb, alpha]              onWhite
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        83 => {
            let c = units_arg(input.at(0))?;
            Ok(Value::Arr(tokens(&c).map(|t| token_value(&t)).collect()))
        }
        84 => {
            let raw = units_arg(input.at(0))?;
            Ok(Value::Nums(array_numbers(&raw)))
        }
        85 => {
            let raw = units_arg(input.at(0))?;
            Ok(str_value(&string_text(&raw)))
        }
        86 => {
            let dict = match input.at(0) {
                Value::Null | Value::Undefined => None,
                v => Some(units_arg(v)?),
            };
            let (fill, stroke) = state_alpha(dict.as_deref());
            Ok(Value::Obj(VObj::new().set("fill", fill).set("stroke", stroke).0))
        }
        87 => {
            let rgb = match input.at(0) {
                Value::Nums(n) => n.clone(),
                Value::Arr(a) => a
                    .iter()
                    .map(|x| match x {
                        Value::Num(n) => Ok(*n),
                        _ => Err(crate::util::handed()),
                    })
                    .collect::<Result<Vec<f64>, String>>()?,
                _ => return Err(crate::util::handed()),
            };
            let alpha = crate::util::num(input.at(1))?;
            Ok(Value::Nums(on_white(&rgb, alpha)))
        }
        _ => Err(format!("no operation {op}")),
    }
}
