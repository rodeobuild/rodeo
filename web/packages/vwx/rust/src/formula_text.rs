//! text.ts in Rust: a formula's text parsed to its tree (parse) and printed back (to_text), step for step from
//! ../../src/formula/text.ts. Strings are UTF-16 code units, as the TypeScript's are, and every position in a message
//! is a UTF-16 index. Messages are the TypeScript's, word for word.
//!
//! Where the TypeScript uses a JavaScript regular expression or String method on a short run of text, the same
//! test is written out by hand: \s and trim are JavaScript's white space (js::is_space), [A-Za-z] is ASCII, and
//! toUpperCase on a run (a keyword's IN, a suffix) is js_upper_eq, which knows the two non-ASCII letters that
//! upper-case to ASCII (dotless i and long s).

use crate::formula_ast::{CellRef, Node, ParseCtx, Units};
use crate::formula_names::{
    any_function_name, any_function_token, any_operator_symbol, any_operator_token, hex4, keyword_name, keyword_token, EQ, IN, NE, OP_ADD, OP_DIV,
    OP_GE, OP_GT, OP_LE, OP_LT, OP_POW, OP_SUB, OR, AND, MUL, POST, OPTION_STRING, STRING,
};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;

/// A FormulaError's message, from the text it names (a message with a lone surrogate is the TypeScript's to print).
fn s_of(u: &[u16]) -> Result<String, String> {
    String::from_utf16(u).map_err(|_| to_typescript("a message with a lone surrogate is the TypeScript's"))
}

fn ascii(s: &str) -> Units {
    s.encode_utf16().collect()
}

fn is_ws(u: u16) -> bool {
    js::is_space(char::from_u32(u as u32).unwrap_or('\u{0}'))
}

fn is_digit(u: u16) -> bool {
    (0x30..=0x39).contains(&u)
}

fn is_letter(u: u16) -> bool {
    (0x41..=0x5a).contains(&u) || (0x61..=0x7a).contains(&u)
}

fn is_word_char(u: u16) -> bool {
    is_letter(u) || is_digit(u) || u == 0x5f
}

/// `a.toUpperCase() === target` for a run of text and an ASCII target: a non-ASCII letter counts only where its upper
/// case is one ASCII letter (dotless i to I, long s to S); no other non-ASCII unit upper-cases to ASCII alone.
pub fn js_upper_eq(run: &[u16], target: &str) -> bool {
    let t = target.as_bytes();
    if run.len() != t.len() {
        return false;
    }
    run.iter().zip(t).all(|(&u, &c)| {
        let up = match u {
            0x61..=0x7a => u - 0x20,
            0x131 => 0x49,
            0x17f => 0x53,
            _ => u,
        };
        up == c as u16
    })
}

/// a column letter run from a 0-based column: 0 is A, 26 is AA (columnLetters)
fn column_letters(col: f64) -> Units {
    let mut s: Units = Vec::new();
    let mut c = col + 1.0;
    while c > 0.0 {
        let code = 65.0 + js::rem(c - 1.0, 26.0);
        // String.fromCharCode: ToUint16 of the number
        let unit = (js::to_uint32(code) & 0xffff) as u16;
        s.insert(0, unit);
        c = (c - 1.0) / 26.0;
        c = c.floor();
    }
    s
}

/// A cell as the formula text writes it: A1, $A$1 (cellText)
pub fn cell_text(row: f64, col: f64, abs_row: bool, abs_col: bool) -> Result<Units, String> {
    // an infinite column has no letters (column_letters would never end): it is off the sheet too
    if row < 0.0 || col < 0.0 || col == f64::INFINITY {
        return Err("a sheet reference points off the sheet".to_string());
    }
    let mut out: Units = Vec::new();
    if abs_col {
        out.push(0x24);
    }
    out.extend(column_letters(col));
    if abs_row {
        out.push(0x24);
    }
    out.extend(ascii(&js::num_to_string(row + 1.0)));
    Ok(out)
}

fn quote_if(name: &[u16], quoted: bool) -> Units {
    if !quoted {
        return name.to_vec();
    }
    let mut out = vec![0x27];
    push_escaped(&mut out, name);
    out.push(0x27);
    out
}

/// name.replace(/'/g, "''")
fn push_escaped(out: &mut Units, name: &[u16]) {
    for &u in name {
        out.push(u);
        if u == 0x27 {
            out.push(0x27);
        }
    }
}

/// binding strength of each binary operator (PREC); None when the table has no entry
fn prec_of_op(op: f64) -> Option<f64> {
    let p = match op {
        x if x == OR => 1.0,
        x if x == AND => 2.0,
        x if x == EQ || x == NE || x == IN => 3.0,
        x if x == OP_LT || x == OP_GT || x == OP_LE || x == OP_GE => 3.0,
        x if x == OP_ADD || x == OP_SUB => 4.0,
        x if x == MUL || x == OP_DIV => 5.0,
        x if x == OP_POW => 6.0,
        _ => return None,
    };
    Some(p)
}
const NEG: f64 = 7.0;
const ATOM: f64 = 9.0;

fn prec_of(n: &Node) -> f64 {
    match n {
        Node::Op { op, .. } => prec_of_op(*op).unwrap_or(ATOM),
        Node::Neg { .. } => NEG,
        _ => ATOM,
    }
}

fn cell_units(c: &CellRef) -> Result<Units, String> {
    cell_text(c.row, c.col, c.abs_row, c.abs_col)
}

fn num_text(v: f64) -> Result<Units, String> {
    if !v.is_finite() {
        return Err("a number is infinite or not a number".to_string());
    }
    // a decimal point keeps it a number on the way back
    let s = if v.fract() == 0.0 && v.abs() < 1e15 { format!("{}.0", js::num_to_string(v)) } else { js::num_to_string(v) };
    Ok(ascii(&s))
}

fn body(n: &Node, at: Option<(f64, f64)>) -> Result<Units, String> {
    Ok(match n {
        Node::Num { v } => num_text(*v)?,
        Node::Int { v } => ascii(&js::num_to_string(*v)),
        Node::Str { v, .. } => {
            let mut out = vec![0x27];
            push_escaped(&mut out, v);
            out.push(0x27);
            out
        }
        Node::Word { v } => v.clone(),
        Node::Bool { v } => ascii(if *v { "TRUE" } else { "FALSE" }),
        Node::Field { rec, rec_quoted, field, field_quoted, .. } => {
            let mut out = quote_if(rec, *rec_quoted);
            out.push(0x2e);
            out.extend(quote_if(field, *field_quoted));
            out
        }
        Node::Sheet { sheet, d_row, d_col, .. } => {
            let cell = match at {
                Some((r, c)) => cell_text(r + d_row, c + d_col, false, false)?,
                None => ascii(&format!("R[{}]C[{}]", js::num_to_string(*d_row), js::num_to_string(*d_col))),
            };
            let mut out = vec![0x27];
            push_escaped(&mut out, sheet);
            out.push(0x27);
            out.push(0x3a);
            out.extend(cell);
            out
        }
        Node::Cell(c) => cell_units(c)?,
        Node::Range { a, b } => {
            let mut out = cell_units(a)?;
            out.extend(ascii(".."));
            out.extend(cell_units(b)?);
            out
        }
        Node::Neg { a } => {
            let inner = body(a, at)?;
            let mut out = Vec::new();
            if prec_of(a) < NEG {
                out.extend(ascii("-("));
                out.extend(inner);
                out.push(0x29);
            } else {
                out.push(0x2d);
                out.extend(inner);
            }
            out
        }
        Node::Call { fnid, args, empty } => {
            let name = match any_function_name(*fnid) {
                Some(name) => name,
                None => {
                    return Err(format!("function token 0x{} can't be written yet: its token isn't known", hex4(*fnid)?));
                }
            };
            if !args.is_empty() || *empty == Some(true) {
                let mut out = ascii(name);
                out.push(0x28);
                for (i, a) in args.iter().enumerate() {
                    if i > 0 {
                        out.extend(ascii(", "));
                    }
                    out.extend(body(a, at)?);
                }
                out.push(0x29);
                out
            } else {
                ascii(name)
            }
        }
        Node::If { test, then, els } => {
            let mut out = ascii("IF(");
            out.extend(body(test, at)?);
            out.extend(ascii(", "));
            out.extend(body(then, at)?);
            out.extend(ascii(", "));
            out.extend(body(els, at)?);
            out.push(0x29);
            out
        }
        Node::Op { op, a, b } => {
            if *op == IN {
                let mut out = body(b, at)?;
                out.extend(ascii(" IN "));
                out.extend(body(a, at)?);
                return Ok(out);
            }
            let p = prec_of_op(*op);
            let sym = any_operator_symbol(*op);
            let (p, sym) = match (p, sym) {
                (Some(p), Some(sym)) => (p, sym),
                _ => return Err(format!("operator token 0x{} can't be written yet: its token isn't known", hex4(*op)?)),
            };
            let l = wrap(a, p, false, at)?;
            let r = wrap(b, p, true, at)?;
            let pad = if *op == AND || *op == OR || *op == OP_ADD || *op == OP_SUB { " " } else { "" };
            let mut out = l;
            out.extend(ascii(pad));
            out.extend(ascii(sym));
            out.extend(ascii(pad));
            out.extend(r);
            out
        }
        Node::Post { a, .. } => {
            let inner = if let Node::Op { .. } = **a {
                let mut t = vec![0x28];
                t.extend(body(a, at)?);
                t.push(0x29);
                t
            } else {
                body(a, at)?
            };
            let mut out = inner;
            out.extend(ascii(" {00E4}"));
            out
        }
        Node::Paren { a } => {
            let mut out = vec![0x28];
            out.extend(body(a, at)?);
            out.push(0x29);
            out
        }
        Node::Set { items, .. } => {
            let mut out = vec![0x5b];
            for (i, it) in items.iter().enumerate() {
                if i > 0 {
                    out.extend(ascii(", "));
                }
                out.extend(body(it, at)?);
            }
            out.push(0x5d);
            out
        }
        Node::Kw { id, .. } => match keyword_name(*id) {
            Some(name) => ascii(name),
            None => return Err(format!("keyword token 0x{} can't be written yet: its token isn't known", hex4(*id)?)),
        },
    })
}

/// a child operand, bracketed when it binds looser than its parent (or equally, on the right)
fn wrap(child: &Node, p: f64, right: bool, at: Option<(f64, f64)>) -> Result<Units, String> {
    let cp = prec_of(child);
    let needs = if right { cp <= p } else { cp < p };
    if let Node::Op { .. } = child {
        if needs {
            let mut out = vec![0x28];
            out.extend(body(child, at)?);
            out.push(0x29);
            return Ok(out);
        }
    }
    body(child, at)
}

/// The formula as Vectorworks writes it, starting with "=" (toText)
pub fn to_text(node: &Node, at: Option<(f64, f64)>) -> Result<Units, String> {
    let mut out = vec![0x3d];
    out.extend(body(node, at)?);
    Ok(out)
}

// ---- parsing ----

const NO_OPTION_STRING: [f64; 3] = [0x00f3 as f64, 0x01e0 as f64, 0x01af as f64];
/// the comparison symbols, longest first so that <= is not read as <
const COMPARISONS: [&str; 6] = ["<=", ">=", "<>", "=", "<", ">"];

struct Parser<'a> {
    s: &'a [u16],
    i: usize,
    ctx: &'a ParseCtx,
}

fn starts_at(s: &[u16], at: usize, sym: &str) -> bool {
    let b = sym.as_bytes();
    at + b.len() <= s.len() && b.iter().enumerate().all(|(k, &c)| s[at + k] == c as u16)
}

impl<'a> Parser<'a> {
    fn at_end(&mut self) -> bool {
        self.ws();
        self.i == self.s.len()
    }

    fn fail<T>(&self, what: &str) -> Result<T, String> {
        Err(format!("{what} at position {}", self.i))
    }

    fn ws(&mut self) {
        while self.i < self.s.len() && is_ws(self.s[self.i]) {
            self.i += 1;
        }
    }

    fn peek(&mut self, sym: &str) -> bool {
        self.ws();
        starts_at(self.s, self.i, sym)
    }

    fn eat(&mut self, sym: &str) -> bool {
        if !self.peek(sym) {
            return false;
        }
        self.i += sym.len();
        true
    }

    fn expect(&mut self, sym: &str) -> Result<(), String> {
        if !self.eat(sym) {
            return self.fail(&format!("expected \"{sym}\""));
        }
        Ok(())
    }

    /// an argument or set item separator: a comma or a semicolon
    fn sep(&mut self) -> bool {
        self.eat(",") || self.eat(";")
    }

    /// a quoted string: its text, '' inside it standing for one quote
    fn quoted(&mut self) -> Result<Units, String> {
        self.i += 1; // the opening quote
        let mut out: Units = Vec::new();
        loop {
            if self.i >= self.s.len() {
                return self.fail("a string is not closed");
            }
            let c = self.s[self.i];
            self.i += 1;
            if c == 0x27 {
                if self.s.get(self.i) == Some(&0x27) {
                    out.push(0x27);
                    self.i += 1;
                    continue;
                }
                return Ok(out);
            }
            out.push(c);
        }
    }

    /// a bare identifier or wildcard word (EF_*): its text and whether it is the wildcard kind
    fn bare(&mut self) -> Option<(Units, bool)> {
        self.ws();
        let rest = &self.s[self.i..];
        // /^[A-Za-z0-9_*?]+/
        let mut m = 0;
        while m < rest.len() && (is_word_char(rest[m]) || rest[m] == 0x2a || rest[m] == 0x3f) {
            m += 1;
        }
        if m > 0 && (rest[m - 1] == 0x2a || rest[m - 1] == 0x3f) {
            // after = rest.slice(m).trimStart()
            let mut k = m;
            while k < rest.len() && is_ws(rest[k]) {
                k += 1;
            }
            let ok = k == rest.len() || matches!(rest[k], 0x3d | 0x3c | 0x3e | 0x26 | 0x7c | 0x29 | 0x2c | 0x3b | 0x5d);
            if ok {
                let text = rest[..m].to_vec();
                self.i += m;
                return Some((text, true));
            }
        }
        // /^[A-Za-z_][A-Za-z0-9_]*/
        if rest.is_empty() || !(is_letter(rest[0]) || rest[0] == 0x5f) {
            return None;
        }
        let mut n = 1;
        while n < rest.len() && is_word_char(rest[n]) {
            n += 1;
        }
        let text = rest[..n].to_vec();
        self.i += n;
        Some((text, false))
    }

    /// a field name after its '.': quoted or bare
    fn field_name(&mut self) -> Result<(Units, bool), String> {
        self.ws();
        if self.s.get(self.i) == Some(&0x27) {
            return Ok((self.quoted()?, true));
        }
        match self.bare() {
            Some((text, false)) => Ok((text, false)),
            _ => self.fail("a field name is expected"),
        }
    }

    /// A1, $A$1, a$1 at the cursor: a cell of this worksheet, consumed. None (nothing consumed) when the text is not
    /// one: a keyword (K0348), a function call (LOG10(...)), a longer name, or a record's field (A1.Field).
    fn cell_ahead(&mut self) -> Result<Option<CellRef>, String> {
        self.ws();
        let s = self.s;
        let mut p = self.i;
        let abs_col = s.get(p) == Some(&0x24);
        if abs_col {
            p += 1;
        }
        let l0 = p;
        while p < s.len() && p - l0 < 4 && is_letter(s[p]) {
            p += 1;
        }
        let letters = p - l0;
        if letters == 0 || letters > 3 {
            return Ok(None);
        }
        let abs_row = s.get(p) == Some(&0x24);
        if abs_row {
            p += 1;
        }
        let d0 = p;
        while p < s.len() && is_digit(s[p]) {
            p += 1;
        }
        if p == d0 {
            return Ok(None);
        }
        // the text after the match
        let after = p;
        if after < s.len() && is_word_char(s[after]) {
            return Ok(None);
        }
        let mut k = after;
        while k < s.len() && is_ws(s[k]) {
            k += 1;
        }
        if k < s.len() && s[k] == 0x28 {
            return Ok(None);
        }
        if after < s.len() && s[after] == 0x2e && !starts_at(s, after, "..") {
            return Ok(None);
        }
        let letter_units = &s[l0..l0 + letters];
        let digit_units = &s[d0..p];
        if !abs_col && !abs_row {
            let mut name: Units = letter_units.to_vec();
            name.extend_from_slice(digit_units);
            if keyword_token(&s_of(&name)?)?.is_some() {
                return Ok(None);
            }
        }
        let row = js::to_number(&s_of(digit_units)?);
        if row < 1.0 {
            return Err("rows start at 1".to_string());
        }
        let mut col = 0.0;
        for &u in letter_units {
            let up = if (0x61..=0x7a).contains(&u) { u - 0x20 } else { u };
            col = col * 26.0 + (up as f64 - 64.0);
        }
        self.i = p;
        Ok(Some(CellRef { row: row - 1.0, col: col - 1.0, abs_row, abs_col }))
    }

    /// A1..B5 as an argument of a function: consumed when it is followed by , ; or ), else nothing is consumed
    fn try_range(&mut self) -> Result<Option<Node>, String> {
        let save = self.i;
        if let Some(a) = self.cell_ahead()? {
            if starts_at(self.s, self.i, "..") {
                self.i += 2;
                if let Some(b) = self.cell_ahead()? {
                    if self.peek(",") || self.peek(";") || self.peek(")") {
                        return Ok(Some(Node::Range { a, b }));
                    }
                }
            }
        }
        self.i = save;
        Ok(None)
    }

    fn field(&mut self, rec: Units, rec_quoted: bool) -> Result<Node, String> {
        self.expect(".")?;
        let (f, fquoted) = self.field_name()?;
        let rec_ref = self.ctx.name_index(&rec);
        let found = if rec_ref == 0.0 { None } else { self.ctx.field(&rec, &f) };
        let Some((ty, offset)) = found else {
            return Err(format!("\"{}\".\"{}\" is not a field of a record format in this drawing", s_of(&rec)?, s_of(&f)?));
        };
        Ok(Node::Field { rec, rec_ref, rec_quoted, field: f, ty, offset, field_quoted: fquoted })
    }

    fn expr(&mut self) -> Result<Node, String> {
        let mut a = self.and()?;
        while self.eat("|") {
            let b = self.and()?;
            a = Node::Op { op: OR, a: Box::new(a), b: Box::new(b) };
        }
        Ok(a)
    }

    fn and(&mut self) -> Result<Node, String> {
        let mut a = self.cmp()?;
        while self.eat("&") {
            let b = self.cmp()?;
            a = Node::Op { op: AND, a: Box::new(a), b: Box::new(b) };
        }
        Ok(a)
    }

    fn cmp(&mut self) -> Result<Node, String> {
        let mut left = self.add()?;
        let mut ops = 0;
        loop {
            let mut found = None;
            for sym in COMPARISONS {
                if self.peek(sym) {
                    found = Some(sym);
                    break;
                }
            }
            if let Some(sym) = found {
                self.i += sym.len();
                let op = any_operator_token(sym)?.unwrap_or(f64::NAN);
                let right = self.add()?;
                left = self.compare(op, left, right)?;
            } else if self.keyword_ahead("IN") {
                self.i += 2;
                self.expect("[")?;
                let mut items = Vec::new();
                if !self.eat("]") {
                    loop {
                        items.push(self.expr()?);
                        if !self.sep() {
                            break;
                        }
                    }
                    self.expect("]")?;
                }
                if !matches!(left, Node::Kw { .. }) {
                    return self.fail("IN needs a keyword before it");
                }
                left = Node::Op { op: IN, a: Box::new(Node::Set { items, mark: None }), b: Box::new(left) };
            } else {
                break;
            }
            ops += 1;
        }
        if ops == 0 {
            if let Node::Kw { id, .. } = left {
                return Ok(Node::Kw { id, mark: Some(true) });
            }
        }
        Ok(left)
    }

    /// the word IN, at the cursor
    fn keyword_ahead(&mut self, word: &str) -> bool {
        self.ws();
        let end = self.i + word.len();
        let run = &self.s[self.i.min(self.s.len())..end.min(self.s.len())];
        let after = self.s.get(end);
        js_upper_eq(run, word) && !matches!(after, Some(&u) if is_word_char(u))
    }

    fn compare(&mut self, op: f64, left: Node, right: Node) -> Result<Node, String> {
        let mut left = left;
        let mut right = right;
        let is_word = |n: &Node| matches!(n, Node::Word { .. });
        let is_kw = |n: &Node| matches!(n, Node::Kw { .. });
        if is_word(&left) || is_word(&right) {
            let ok = is_word(&left) != is_word(&right) && (is_kw(&left) || is_kw(&right));
            if !ok {
                // Vectorworks' criteria by type, class, symbol, name and the rest: read as words here, since no file
                // seen holds their tokens
                let word = if is_word(&left) { &left } else { &right };
                if let Node::Word { v } = word {
                    let up = s_of(v)?.to_ascii_uppercase();
                    if UNSETTLED_CRITERIA.contains(&up.as_str()) {
                        return Err(format!("criteria by {up} can't be used yet: its code in the file isn't known"));
                    }
                }
                return Err("a bare word can only be compared with a keyword".to_string());
            }
        }
        if op == EQ || op == NE {
            // a string compared with keyword K0348 is written with its own token
            if let Node::Kw { id, .. } = left {
                if id == 0x0348 as f64 {
                    if let Node::Str { v, .. } = right {
                        right = Node::Str { v, rf: 0.0, tok: 0x0696 as f64 };
                    }
                }
            }
            if let Node::Kw { id, .. } = right {
                if id == 0x0348 as f64 {
                    if let Node::Str { v, .. } = left {
                        left = Node::Str { v, rf: 0.0, tok: 0x0696 as f64 };
                    }
                }
            }
        }
        Ok(Node::Op { op, a: Box::new(left), b: Box::new(right) })
    }

    fn add(&mut self) -> Result<Node, String> {
        let mut a = self.mul()?;
        loop {
            if self.eat("+") {
                let b = self.mul()?;
                a = self.arith(OP_ADD, a, b)?;
            } else if self.eat("-") {
                let b = self.mul()?;
                a = self.arith(OP_SUB, a, b)?;
            } else {
                return Ok(a);
            }
        }
    }

    fn mul(&mut self) -> Result<Node, String> {
        let mut a = self.pow()?;
        loop {
            if self.eat("*") {
                let b = self.pow()?;
                a = self.arith(MUL, a, b)?;
            } else if self.eat("/") {
                let b = self.pow()?;
                a = self.arith(OP_DIV, a, b)?;
            } else {
                return Ok(a);
            }
        }
    }

    fn pow(&mut self) -> Result<Node, String> {
        let mut a = self.unary()?;
        while self.eat("^") {
            let b = self.unary()?;
            a = self.arith(OP_POW, a, b)?;
        }
        Ok(a)
    }

    /// an arithmetic operator: a keyword or a bare word can't be a number
    fn arith(&mut self, op: f64, a: Node, b: Node) -> Result<Node, String> {
        for x in [&a, &b] {
            match x {
                Node::Word { v } => return Err(format!("\"{}\" can't be used in arithmetic", s_of(v)?)),
                Node::Kw { id, .. } => {
                    let name = keyword_name(*id).unwrap_or("a keyword");
                    return Err(format!("\"{name}\" can't be used in arithmetic"));
                }
                _ => {}
            }
        }
        Ok(Node::Op { op, a: Box::new(a), b: Box::new(b) })
    }

    fn unary(&mut self) -> Result<Node, String> {
        if self.eat("-") {
            return Ok(Node::Neg { a: Box::new(self.unary()?) });
        }
        self.postfix()
    }

    fn postfix(&mut self) -> Result<Node, String> {
        let mut a = self.primary()?;
        while self.peek("{") {
            let end = (self.i + 6).min(self.s.len());
            if !js_upper_eq(&self.s[self.i..end], "{00E4}") {
                return self.fail("an unknown suffix");
            }
            self.i += 6;
            a = Node::Post { op: POST, a: Box::new(a) };
        }
        Ok(a)
    }

    fn primary(&mut self) -> Result<Node, String> {
        self.ws();
        let Some(&c) = self.s.get(self.i) else {
            return self.fail("the formula ends too soon");
        };
        if c == 0x28 {
            self.i += 1;
            let a = self.expr()?;
            self.expect(")")?;
            return Ok(Node::Paren { a: Box::new(a) });
        }
        if c == 0x5b {
            return self.fail("[ ] can only follow IN");
        }
        if c == 0x27 {
            return self.quoted_operand();
        }
        if is_digit(c) || (c == 0x2e && self.s.get(self.i + 1).is_some_and(|&d| is_digit(d))) {
            return Ok(self.number());
        }
        if let Some(cell) = self.cell_ahead()? {
            if starts_at(self.s, self.i, "..") {
                return Err("a range (A1..B5) can only be a function's argument".to_string());
            }
            return Ok(Node::Cell(cell));
        }
        let Some((name, wild)) = self.bare() else {
            return self.fail("an operand is expected");
        };
        if wild {
            return Ok(Node::Word { v: name });
        }
        let upper = s_of(&name)?.to_ascii_uppercase();
        if upper == "TRUE" {
            return Ok(Node::Bool { v: true });
        }
        if upper == "FALSE" {
            return Ok(Node::Bool { v: false });
        }
        if upper == "IN" {
            return self.fail("IN needs a keyword before it");
        }
        if upper == "IF" {
            self.expect("(")?;
            let args = self.args()?;
            if args.len() != 3 {
                return Err("IF takes three arguments".to_string());
            }
            let mut it = args.into_iter();
            let (test, then, els) = (it.next().unwrap(), it.next().unwrap(), it.next().unwrap());
            return Ok(Node::If { test: Box::new(test), then: Box::new(then), els: Box::new(els) });
        }
        let name_s = s_of(&name)?;
        if self.peek("(") {
            return self.call(&name_s, true);
        }
        if self.peek(".") {
            return self.field(name, false);
        }
        if let Some(kw) = keyword_token(&name_s)? {
            return Ok(Node::Kw { id: kw, mark: None });
        }
        if any_function_token(&name_s)?.is_some() {
            return self.call(&name_s, false);
        }
        if self.s.get(self.i) == Some(&0x3a) {
            self.i += 1;
            return self.sheet(name);
        }
        Ok(Node::Word { v: name })
    }

    /// arguments after an opening bracket, through the closing one
    fn args(&mut self) -> Result<Vec<Node>, String> {
        if self.eat(")") {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        loop {
            let item = match self.try_range()? {
                Some(r) => r,
                None => self.expr()?,
            };
            out.push(item);
            if !self.sep() {
                break;
            }
        }
        self.expect(")")?;
        Ok(out)
    }

    /// a function call: with its brackets, or a bare name (no arguments)
    fn call(&mut self, name: &str, bracketed: bool) -> Result<Node, String> {
        let Some(fn_id) = any_function_token(name)? else {
            return Err(format!("\"{name}\" isn't a function Rodeo knows"));
        };
        let mut args = if bracketed {
            self.expect("(")?;
            self.args()?
        } else {
            Vec::new()
        };
        // the first argument, a string with no name-table index, is an option name (0x0695)
        if fn_id > 0.0 {
            if let Some(Node::Str { rf, tok, .. }) = args.first_mut() {
                if *rf == 0.0 && *tok == STRING && !NO_OPTION_STRING.contains(&fn_id) {
                    *tok = OPTION_STRING;
                }
            }
        }
        let empty = if bracketed && args.is_empty() { Some(true) } else { None };
        Ok(Node::Call { fnid: fn_id, args, empty })
    }

    fn quoted_operand(&mut self) -> Result<Node, String> {
        let v = self.quoted()?;
        let save = self.i;
        self.ws();
        if self.s.get(self.i) == Some(&0x2e) {
            return self.field(v, true);
        }
        if self.s.get(self.i) == Some(&0x3a) {
            self.i += 1;
            return self.sheet(v);
        }
        self.i = save;
        let rf = self.ctx.name_index(&v);
        Ok(Node::Str { v, rf, tok: STRING })
    }

    /// 'Sheet':C2, Sheet:C2 (relative to the formula's own cell) or 'Sheet':R[-1]C[1]: the cursor is after the colon
    fn sheet(&mut self, name: Units) -> Result<Node, String> {
        let rf = self.ctx.name_index(&name);
        if rf == 0.0 {
            return Err(format!("\"{}\" is not a worksheet in this drawing", s_of(&name)?));
        }
        self.ws();
        let s = self.s;
        // /^R\[(-?\d+)\]C\[(-?\d+)\]/
        if let Some((d_row, d_col, len)) = relative_cell(&s[self.i..]) {
            self.i += len;
            return Ok(Node::Sheet { sheet: name, rf, d_row, d_col });
        }
        // /^\$?([A-Za-z]{1,3})\$?([0-9]+)(?![A-Za-z0-9_])/
        let mut p = self.i;
        if s.get(p) == Some(&0x24) {
            p += 1;
        }
        let l0 = p;
        while p < s.len() && p - l0 < 4 && is_letter(s[p]) {
            p += 1;
        }
        let letters = p - l0;
        if letters == 0 || letters > 3 {
            return self.fail("a cell is expected after the sheet name");
        }
        if s.get(p) == Some(&0x24) {
            p += 1;
        }
        let d0 = p;
        while p < s.len() && is_digit(s[p]) {
            p += 1;
        }
        if p == d0 || (p < s.len() && is_word_char(s[p])) {
            return self.fail("a cell is expected after the sheet name");
        }
        let letter_units = &s[l0..l0 + letters];
        self.i = p;
        let Some((at_row, at_col)) = self.ctx.at else {
            return Err("a cell on another worksheet needs the formula's own cell".to_string());
        };
        let mut col = 0.0;
        for &u in letter_units {
            let up = if (0x61..=0x7a).contains(&u) { u - 0x20 } else { u };
            col = col * 26.0 + (up as f64 - 64.0);
        }
        let row = js::to_number(&s_of(&s[d0..p])?) - 1.0;
        if row < 0.0 {
            return Err("rows start at 1".to_string());
        }
        Ok(Node::Sheet { sheet: name, rf, d_row: row - at_row, d_col: col - 1.0 - at_col })
    }

    fn number(&mut self) -> Node {
        let s = self.s;
        let start = self.i;
        let mut p = start;
        while p < s.len() && is_digit(s[p]) {
            p += 1;
        }
        if p > start {
            if p + 1 < s.len() && s[p] == 0x2e && is_digit(s[p + 1]) {
                p += 1;
                while p < s.len() && is_digit(s[p]) {
                    p += 1;
                }
            }
        } else {
            // \.[0-9]+
            p += 1;
            while p < s.len() && is_digit(s[p]) {
                p += 1;
            }
        }
        if p < s.len() && (s[p] == 0x65 || s[p] == 0x45) {
            let mut q = p + 1;
            if q < s.len() && (s[q] == 0x2b || s[q] == 0x2d) {
                q += 1;
            }
            if q < s.len() && is_digit(s[q]) {
                while q < s.len() && is_digit(s[q]) {
                    q += 1;
                }
                p = q;
            }
        }
        let text: String = s[start..p].iter().map(|&u| u as u8 as char).collect();
        self.i = p;
        let v = js::to_number(&text);
        let whole = !text.contains(['.', 'e', 'E']);
        if whole && v < 2f64.powi(31) {
            return Node::Int { v };
        }
        Node::Num { v }
    }
}

/// /^R\[(-?\d+)\]C\[(-?\d+)\]/ on the text at the cursor: the two offsets and the text's length
fn relative_cell(s: &[u16]) -> Option<(f64, f64, usize)> {
    let mut p = 0;
    let take = |p: &mut usize, lit: &[u8]| -> bool {
        if s.len() < *p + lit.len() || lit.iter().enumerate().any(|(k, &c)| s[*p + k] != c as u16) {
            return false;
        }
        *p += lit.len();
        true
    };
    if !take(&mut p, b"R[") {
        return None;
    }
    let d_row = signed_int(s, &mut p)?;
    if !take(&mut p, b"]C[") {
        return None;
    }
    let d_col = signed_int(s, &mut p)?;
    if !take(&mut p, b"]") {
        return None;
    }
    Some((d_row, d_col, p))
}

/// -?\d+ at the cursor, as a number (Number(text)), moving the cursor past it
fn signed_int(s: &[u16], p: &mut usize) -> Option<f64> {
    let start = *p;
    let mut q = *p;
    if q < s.len() && s[q] == 0x2d {
        q += 1;
    }
    let digits = q;
    while q < s.len() && is_digit(s[q]) {
        q += 1;
    }
    if q == digits {
        return None;
    }
    let text: String = s[start..q].iter().map(|&u| u as u8 as char).collect();
    *p = q;
    Some(js::to_number(&text))
}

/// Names the TypeScript's checks say can't be used yet (UNSETTLED_CRITERIA).
const UNSETTLED_CRITERIA: [&str; 19] = [
    "T", "C", "S", "N", "V", "ST", "SEL", "ALL", "LW", "LS", "PF", "PB", "FF", "FB", "FP", "AR", "INSYMBOL", "INOBJECT", "INVIEWPORT",
];

/// A bare word is only a criteria word compared with = or <> (checked on the whole tree).
fn check_words(n: &Node) -> Result<(), String> {
    match n {
        Node::Word { v } => Err(format!("\"{}\" can't be written: a bare word needs a comparison with a keyword", s_of(v)?)),
        Node::Op { op, a, b } => {
            for c in [a, b] {
                if matches!(**c, Node::Word { .. }) && (*op == EQ || *op == NE) {
                    continue;
                }
                check_words(c)?;
            }
            Ok(())
        }
        Node::Call { args, .. } => args.iter().try_for_each(check_words),
        Node::If { test, then, els } => {
            check_words(test)?;
            check_words(then)?;
            check_words(els)
        }
        Node::Neg { a } | Node::Post { a, .. } | Node::Paren { a } => check_words(a),
        Node::Set { items, .. } => items.iter().try_for_each(check_words),
        _ => Ok(()),
    }
}

/// The tree for a formula's text (a leading "=" optional), in the context's name table and records (parse).
pub fn parse(text: &[u16], ctx: &ParseCtx) -> Result<Node, String> {
    let mut start = 0;
    while start < text.len() && is_ws(text[start]) {
        start += 1;
    }
    let body_units: &[u16] = if text.get(start) == Some(&0x3d) { &text[start + 1..] } else { text };
    let mut p = Parser { s: body_units, i: 0, ctx };
    let node = p.expr()?;
    if !p.at_end() {
        return p.fail("unexpected text");
    }
    check_words(&node)?;
    Ok(node)
}
