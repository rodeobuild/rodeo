//! tokens.ts in Rust: a worksheet formula's binary tokens (u16 little-endian, postfix, ending 0x0690) read to the tree
//! (decode) and written back (encode), step for step from ../../src/formula/tokens.ts. Strings are UTF-16 units; a
//! read past the end of the stream is the DataView's RangeError message (js::dataview_u16), as the TypeScript's is.

use crate::formula_ast::{CellRef, Node, Units};
use crate::formula_names::{
    any_function_name, any_operator_symbol, function_name, hex4, is_binary, keyword_name, ARGS, FIELD, FIELD_QUOTED, IF, IN, MARK,
    NO_ARGS, PAREN, POST, RECORD, RECORD_QUOTED, SET, SHEET, TRUE, WORD, END, INT, NUMBER, STRING, OPTION_STRING, KEYWORD_STRING,
};
use crate::formula_text::cell_text;
use crate::worksheet::extended;
use rodeo_format::js;

/// An 80-bit x87 extended float as a number (a double, rounded when the mantissa has more bits).
pub fn from_extended(b: &[u8]) -> Result<f64, String> {
    if b.len() < 10 {
        return Err("a number is cut short".to_string());
    }
    let mantissa = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
    let se = u16::from_le_bytes([b[8], b[9]]);
    let e = (se & 0x7fff) as i64;
    if mantissa == 0 {
        return Ok(0.0);
    }
    if e == 0x7fff {
        return Err("a number is infinite or not a number".to_string());
    }
    let sign = if se & 0x8000 != 0 { -1.0 } else { 1.0 };
    // value = mantissa * 2^(e - 16383 - 63), scaled in steps so that neither factor under- nor overflows
    let mut k = (e - 16383 - 63) as f64;
    let mut r = mantissa as f64;
    while k > 1000.0 {
        r *= pow2(1000.0);
        k -= 1000.0;
    }
    while k < -1000.0 {
        r *= pow2(-1000.0);
        k += 1000.0;
    }
    Ok(sign * r * pow2(k))
}

/// 2 ** k for an integer k in the normal range (exact: the power of two's own bits).
fn pow2(k: f64) -> f64 {
    f64::from_bits((((k as i64) + 1023) as u64) << 52)
}

/// Stream writer: u16 tokens and their payloads, little-endian (the TypeScript's Writer).
#[derive(Default)]
struct Writer {
    buf: Vec<u8>,
}

impl Writer {
    /// v & 0xff, (v >>> 8) & 0xff: the low 16 bits of ToInt32(v)
    fn u16(&mut self, v: f64) {
        let bits = js::to_int32(v) as u32;
        self.buf.push((bits & 0xff) as u8);
        self.buf.push(((bits >> 8) & 0xff) as u8);
    }
    /// the 32 bits of ToUint32(v), low half first
    fn u32(&mut self, v: f64) {
        let bits = js::to_uint32(v);
        self.buf.extend_from_slice(&bits.to_le_bytes());
    }
    fn utf16z(&mut self, s: &[u16]) {
        for &c in s {
            self.u16(c as f64);
        }
        self.u16(0.0);
    }
}

enum Entry {
    Node(Node),
    Fn(f64),
    Set(bool),
}

fn fail_at<T>(msg: &str, at: usize) -> Result<T, String> {
    Err(format!("{msg} at byte {at}"))
}

fn u16_at(b: &[u8], at: usize) -> Result<u16, String> {
    js::dataview_u16(b, at as f64)
}

fn u32_at(b: &[u8], at: usize) -> Result<u32, String> {
    js::dataview_u32(b, at as f64)
}

/// the zero-terminated UTF-16 string at `at`: its units and the offset after its terminator
fn text_at(b: &[u8], at: usize) -> Result<(Units, usize), String> {
    let len = b.len();
    let mut p = at;
    let mut s: Units = Vec::new();
    loop {
        if p + 2 > len {
            return fail_at("a string has no terminator", at);
        }
        let c = u16_at(b, p)?;
        p += 2;
        if c == 0 {
            return Ok((s, p));
        }
        s.push(c);
    }
}

fn i16_at(b: &[u8], at: usize) -> Result<f64, String> {
    Ok(u16_at(b, at)? as i16 as f64)
}

fn i32_at(b: &[u8], at: usize) -> Result<f64, String> {
    Ok(u32_at(b, at)? as i32 as f64)
}

/// Reads one whole stream (through its 0x0690) into a tree (decode).
pub fn decode(bytes: &[u8]) -> Result<Node, String> {
    let len = bytes.len();
    let mut stack: Vec<Entry> = Vec::new();
    let mut off = 0usize;
    let mut mark = false;

    let need = |k: usize, at: usize| -> Result<(), String> {
        if at + k > len {
            return fail_at("the stream ends inside a token", at);
        }
        Ok(())
    };
    let take_mark = |mark: &mut bool| -> bool {
        let m = *mark;
        *mark = false;
        m
    };
    let pop = |stack: &mut Vec<Entry>, at: usize| -> Result<Node, String> {
        match stack.pop() {
            Some(Entry::Node(n)) => Ok(n),
            _ => fail_at("an operator has no operand", at),
        }
    };

    loop {
        if off + 2 > len {
            return fail_at("the stream has no end token", off);
        }
        let at = off;
        let t = u16_at(bytes, off)? as f64;
        off += 2;
        if t == END {
            if off != len {
                return fail_at("bytes follow the end token", at);
            }
            if mark {
                return fail_at("0x0296 has nothing after it", at);
            }
            if stack.len() != 1 {
                return fail_at("the stream does not reduce to one formula", at);
            }
            return match stack.pop() {
                Some(Entry::Node(n)) => Ok(n),
                _ => fail_at("the stream does not reduce to one formula", at),
            };
        }
        if function_name(t).is_some() {
            if off + 2 <= len && u16_at(bytes, off)? as f64 == NO_ARGS {
                off += 2;
                stack.push(Entry::Node(Node::Call { fnid: t, args: Vec::new(), empty: None }));
            } else {
                stack.push(Entry::Fn(t));
            }
            continue;
        }
        if keyword_name(t).is_some() {
            let m = take_mark(&mut mark);
            stack.push(Entry::Node(Node::Kw { id: t, mark: if m { Some(true) } else { None } }));
            continue;
        }
        if t == NUMBER {
            need(10, off)?;
            let v = from_extended(&bytes[off..off + 10])?;
            stack.push(Entry::Node(Node::Num { v }));
            off += 10;
        } else if t == INT {
            need(4, off)?;
            let v = i32_at(bytes, off)?;
            stack.push(Entry::Node(Node::Int { v }));
            off += 4;
        } else if t == STRING || t == OPTION_STRING || t == KEYWORD_STRING {
            need(4, off)?;
            let rf = u32_at(bytes, off)? as f64;
            let (v, next) = text_at(bytes, off + 4)?;
            off = next;
            stack.push(Entry::Node(Node::Str { v, rf, tok: t }));
        } else if t == WORD {
            let (v, next) = text_at(bytes, off)?;
            off = next;
            stack.push(Entry::Node(Node::Word { v }));
        } else if t == TRUE {
            stack.push(Entry::Node(Node::Bool { v: true }));
        } else if t == RECORD || t == RECORD_QUOTED {
            need(4, off)?;
            let rec_ref = u32_at(bytes, off)? as f64;
            let (rec, after) = text_at(bytes, off + 4)?;
            off = after;
            need(4, off)?;
            let field_tok = u16_at(bytes, off)? as f64;
            if field_tok != FIELD && field_tok != FIELD_QUOTED {
                return fail_at("a record name is not followed by a field name", off);
            }
            let ty = u16_at(bytes, off + 2)? as f64;
            let offset = u16_at(bytes, off + 4)? as f64;
            let (field, next) = text_at(bytes, off + 6)?;
            off = next;
            stack.push(Entry::Node(Node::Field {
                rec,
                rec_ref,
                rec_quoted: t == RECORD_QUOTED,
                field,
                ty,
                offset,
                field_quoted: field_tok == FIELD_QUOTED,
            }));
        } else if t == FIELD || t == FIELD_QUOTED {
            return fail_at("a field name has no record name before it", at);
        } else if t == SHEET {
            need(4, off)?;
            let rf = u32_at(bytes, off)? as f64;
            let (sheet, after) = text_at(bytes, off + 4)?;
            off = after;
            need(4, off)?;
            let d_row = i16_at(bytes, off)?;
            let d_col = i16_at(bytes, off + 2)?;
            off += 4;
            stack.push(Entry::Node(Node::Sheet { sheet, rf, d_row, d_col }));
        } else if t == MARK {
            mark = true;
        } else if t == SET {
            let m = take_mark(&mut mark);
            stack.push(Entry::Set(m));
        } else if t == IN {
            let b = pop(&mut stack, at)?;
            if !matches!(b, Node::Kw { .. }) {
                return fail_at("IN has no keyword before it", at);
            }
            let mut items: Vec<Node> = Vec::new();
            let set_mark: bool;
            loop {
                match stack.pop() {
                    None => return fail_at("IN has no set before it", at),
                    Some(Entry::Set(m)) => {
                        set_mark = m;
                        break;
                    }
                    Some(Entry::Fn(_)) => return fail_at("IN's set holds a function", at),
                    Some(Entry::Node(n)) => items.insert(0, n),
                }
            }
            let set = Node::Set { items, mark: if set_mark { Some(true) } else { None } };
            stack.push(Entry::Node(Node::Op { op: IN, a: Box::new(set), b: Box::new(b) }));
        } else if t == ARGS {
            let mut i = stack.len();
            while i > 0 && matches!(stack[i - 1], Entry::Node(_)) {
                i -= 1;
            }
            let fn_id = match i.checked_sub(1).map(|k| &stack[k]) {
                Some(Entry::Fn(f)) => *f,
                _ => return fail_at("0x02a5 has no function to close", at),
            };
            let fn_index = i - 1;
            let mut args: Vec<Node> = Vec::new();
            for e in stack.drain(i..) {
                if let Entry::Node(n) = e {
                    args.push(n);
                }
            }
            stack.truncate(fn_index);
            let empty = if args.is_empty() { Some(true) } else { None };
            stack.push(Entry::Node(Node::Call { fnid: fn_id, args, empty }));
        } else if t == NO_ARGS {
            return fail_at("0x02a6 does not follow a function name", at);
        } else if t == PAREN {
            let a = pop(&mut stack, at)?;
            stack.push(Entry::Node(Node::Paren { a: Box::new(a) }));
        } else if t == POST {
            let a = pop(&mut stack, at)?;
            stack.push(Entry::Node(Node::Post { op: POST, a: Box::new(a) }));
        } else if t == IF {
            let els = pop(&mut stack, at)?;
            let thn = pop(&mut stack, at)?;
            let test = pop(&mut stack, at)?;
            stack.push(Entry::Node(Node::If { test: Box::new(test), then: Box::new(thn), els: Box::new(els) }));
        } else if is_binary(t) {
            let b = pop(&mut stack, at)?;
            let a = pop(&mut stack, at)?;
            stack.push(Entry::Node(Node::Op { op: t, a: Box::new(a), b: Box::new(b) }));
        } else {
            return fail_at(&format!("token 0x{} is not one the formula reader knows", hex4(t)?), at);
        }
    }
}

fn no(what: &str) -> String {
    format!("{what} can't be saved as a Vectorworks formula yet (its token isn't known)")
}

fn cell_str(c: &CellRef) -> Result<String, String> {
    String::from_utf16(&cell_text(c.row, c.col, c.abs_row, c.abs_col)?)
        .map_err(|_| rodeo_format::wasm::to_typescript("a cell name with a lone surrogate"))
}

/// The first part of the list the tree can't be written for, or None (all of them can be written).
fn all_unwritable(ns: &[&Node]) -> Result<Option<String>, String> {
    for n in ns {
        if let Some(why) = unwritable(n)? {
            return Ok(Some(why));
        }
    }
    Ok(None)
}

/// What in the tree no token is known for, named in plain words, or None when the whole tree can be written (unwritable).
pub fn unwritable(node: &Node) -> Result<Option<String>, String> {
    Ok(match node {
        Node::Num { v } => {
            if v.is_finite() {
                None
            } else {
                Some("a number that is infinite or not a number can't be saved as a Vectorworks formula".to_string())
            }
        }
        Node::Int { v } => {
            if v.fract() == 0.0 && *v >= -(2f64.powi(31)) && *v < 2f64.powi(31) {
                None
            } else {
                Some("a whole number out of range can't be saved as a Vectorworks formula".to_string())
            }
        }
        Node::Str { .. } | Node::Word { .. } | Node::Field { .. } | Node::Sheet { .. } => None,
        Node::Bool { v } => {
            if *v {
                None
            } else {
                Some(no("\"FALSE\""))
            }
        }
        Node::Kw { id, .. } => {
            if keyword_name(*id).is_some() {
                None
            } else {
                Some(no(&format!("the keyword 0x{}", hex4(*id)?)))
            }
        }
        Node::Cell(c) => Some(no(&format!("\"{}\"", cell_str(c)?))),
        Node::Range { a, b } => Some(no(&format!("\"{}..{}\"", cell_str(a)?, cell_str(b)?))),
        Node::Neg { .. } => Some(no("\"-\" (negation)")),
        Node::If { test, then, els } => all_unwritable(&[test, then, els])?,
        Node::Op { op, a, b } => {
            let operands = all_unwritable(&[a, b])?;
            if operands.is_some() || *op == IN {
                operands
            } else if !is_binary(*op) {
                let sym = match any_operator_symbol(*op) {
                    Some(s) => s.to_string(),
                    None => format!("token 0x{}", hex4(*op)?),
                };
                Some(no(&format!("\"{sym}\"")))
            } else {
                None
            }
        }
        Node::Post { a, .. } | Node::Paren { a } => unwritable(a)?,
        Node::Set { items, .. } => all_unwritable(&items.iter().collect::<Vec<_>>())?,
        Node::Call { fnid, args, .. } => {
            if function_name(*fnid).is_none() {
                let name = match any_function_name(*fnid) {
                    Some(s) => s.to_string(),
                    None => format!("function 0x{}", hex4(*fnid)?),
                };
                Some(no(&format!("\"{name}\"")))
            } else {
                all_unwritable(&args.iter().collect::<Vec<_>>())?
            }
        }
    })
}

/// Writes a tree as its stream, ending 0x0690 (encode). Errors name the part with no token.
pub fn encode(node: &Node) -> Result<Vec<u8>, String> {
    if let Some(why) = unwritable(node)? {
        return Err(why);
    }
    let mut w = Writer::default();
    emit(&mut w, node)?;
    w.u16(END);
    Ok(w.buf)
}

fn emit(w: &mut Writer, n: &Node) -> Result<(), String> {
    match n {
        Node::Neg { .. } | Node::Cell(_) | Node::Range { .. } => {
            Err(unwritable(n)?.unwrap_or_else(|| "a part of the formula can't be saved yet".to_string()))
        }
        Node::Num { v } => {
            if !v.is_finite() {
                return Err("a number is infinite or not a number".to_string());
            }
            w.u16(NUMBER);
            w.buf.extend_from_slice(&extended(*v)?);
            Ok(())
        }
        Node::Int { v } => {
            if v.fract() != 0.0 || *v < -(2f64.powi(31)) || *v >= 2f64.powi(31) {
                return Err("a whole number is out of range".to_string());
            }
            w.u16(INT);
            w.u32(*v);
            Ok(())
        }
        Node::Str { v, rf, tok } => {
            w.u16(*tok);
            w.u32(*rf);
            w.utf16z(v);
            Ok(())
        }
        Node::Word { v } => {
            w.u16(WORD);
            w.utf16z(v);
            Ok(())
        }
        Node::Bool { v } => {
            if !*v {
                return Err(unwritable(n)?.unwrap_or_else(|| "FALSE can't be saved yet".to_string()));
            }
            w.u16(TRUE);
            Ok(())
        }
        Node::Field { rec, rec_ref, rec_quoted, field, ty, offset, field_quoted } => {
            w.u16(if *rec_quoted { RECORD_QUOTED } else { RECORD });
            w.u32(*rec_ref);
            w.utf16z(rec);
            w.u16(if *field_quoted { FIELD_QUOTED } else { FIELD });
            w.u16(*ty);
            w.u16(*offset);
            w.utf16z(field);
            Ok(())
        }
        Node::Sheet { sheet, rf, d_row, d_col } => {
            w.u16(SHEET);
            w.u32(*rf);
            w.utf16z(sheet);
            w.u16(*d_row);
            w.u16(*d_col);
            Ok(())
        }
        Node::Call { fnid, args, empty } => {
            if function_name(*fnid).is_none() {
                return Err(format!("function token 0x{} can't be written yet: its token isn't known", hex4(*fnid)?));
            }
            w.u16(*fnid);
            if args.is_empty() && *empty != Some(true) {
                w.u16(NO_ARGS);
                return Ok(());
            }
            for a in args {
                emit(w, a)?;
            }
            w.u16(ARGS);
            Ok(())
        }
        Node::If { test, then, els } => {
            emit(w, test)?;
            emit(w, then)?;
            emit(w, els)?;
            w.u16(IF);
            Ok(())
        }
        Node::Op { op, a, b } => {
            if *op == IN {
                if !matches!(**a, Node::Set { .. }) || !matches!(**b, Node::Kw { .. }) {
                    return Err("IN is a set and a keyword".to_string());
                }
                emit(w, a)?;
                emit(w, b)?;
                w.u16(IN);
                return Ok(());
            }
            if !is_binary(*op) {
                return Err(format!("operator token 0x{} can't be written yet: its token isn't known", hex4(*op)?));
            }
            emit(w, a)?;
            emit(w, b)?;
            w.u16(*op);
            Ok(())
        }
        Node::Post { a, .. } => {
            emit(w, a)?;
            w.u16(POST);
            Ok(())
        }
        Node::Paren { a } => {
            emit(w, a)?;
            w.u16(PAREN);
            Ok(())
        }
        Node::Set { items, mark } => {
            if *mark == Some(true) {
                w.u16(MARK);
            }
            w.u16(SET);
            for it in items {
                emit(w, it)?;
            }
            Ok(())
        }
        Node::Kw { id, mark } => {
            if keyword_name(*id).is_none() {
                return Err(format!("keyword token 0x{} can't be written yet: its token isn't known", hex4(*id)?));
            }
            if *mark == Some(true) {
                w.u16(MARK);
            }
            w.u16(*id);
            Ok(())
        }
    }
}
