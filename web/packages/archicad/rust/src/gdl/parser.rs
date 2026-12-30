//! parser.rs: the script's tokens to the flat Program of ast.rs, step for step as ../../src/gdl/parser.ts. Blocks are
//! compiled to jumps as they are read (each opener pushes a block, each closer patches it). The nesting of expressions
//! and statements is bounded: past NEST_LIMIT the module hands the script to the TypeScript (Fail::Hand), which has no
//! bound of its own and reads it, as the wasm stack could not take the recursion.

use super::ast::{Access, BinOp, CallSpec, CmdSpec, Expr, FnCall, ForSpec, Ins, Instr, LValue, Name, Program, UnOp};
use std::rc::Rc;
use super::lexer::{is_text, is_upper_text, lex, syntax, text, upper, Tok, TokType};
use rodeo_format::js;
use std::collections::HashMap;

/// How deep expressions and statements may nest in the module before it hands the script to the TypeScript.
pub const NEST_LIMIT: u32 = 200;

/// A failure: a GdlSyntaxError's message ("line N: …"), or the module's hand-off to the TypeScript.
#[derive(Debug, PartialEq)]
pub enum Fail {
    Syntax(String),
    Hand,
}

type R<T> = Result<T, Fail>;

const STOP_WORDS: [&str; 13] = ["ELSE", "ENDIF", "ENDWHILE", "NEXT", "UNTIL", "THEN", "DO", "TO", "STEP", "GOTO", "GOSUB", "WHILE", "RETURNED_PARAMETERS"];
const BLOCK_WORDS: [&str; 5] = ["ELSE", "ENDIF", "ENDWHILE", "NEXT", "UNTIL"];
const BINARY_LEVELS: [&[&str]; 6] = [&["EXOR", "@"], &["OR", "|"], &["AND", "&"], &["=", "<>", "#", "<", ">", "<=", ">="], &["+", "-"], &["*", "/", "MOD", "%"]];
/// A source operator and its expression operator (BIN in parser.ts).
const BIN: [(&str, BinOp); 19] = [
    ("+", BinOp::Add),
    ("-", BinOp::Sub),
    ("*", BinOp::Mul),
    ("/", BinOp::Div),
    ("^", BinOp::Pow),
    ("**", BinOp::Pow),
    ("MOD", BinOp::Mod),
    ("%", BinOp::Mod),
    ("=", BinOp::Eq),
    ("<>", BinOp::Ne),
    ("#", BinOp::Ne),
    ("<", BinOp::Lt),
    (">", BinOp::Gt),
    ("<=", BinOp::Le),
    (">=", BinOp::Ge),
    ("AND", BinOp::And),
    ("&", BinOp::And),
    ("OR", BinOp::Or),
    ("|", BinOp::Or),
];

/// The expression operator of a source operator token (one of BINARY_LEVELS's).
fn bin_op(src: &[u16], t: &Tok) -> BinOp {
    for (s, op) in BIN {
        if is_text(src, t, s) {
            return op;
        }
    }
    if is_text(src, t, "EXOR") || is_text(src, t, "@") {
        BinOp::Exor
    } else {
        unreachable!("bin_op is only given the operators of BINARY_LEVELS")
    }
}

/// The token as the TypeScript's describe() names it in a message.
fn describe(src: &[u16], t: &Tok) -> String {
    match t.t {
        TokType::Eof => "the end of the script".to_string(),
        TokType::Nl => "the end of the line".to_string(),
        TokType::Colon => "':'".to_string(),
        TokType::Str => format!("\"{}\"", text(src, t)),
        _ => format!("'{}'", text(src, t)),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum BKind {
    If,
    For,
    While,
    Repeat,
    Do,
}

/// An open block: what it must patch when it closes (parser.ts's Open).
struct Block {
    kind: BKind,
    line: u32,
    /// the loop's first instruction (WHILE, REPEAT, DO)
    start: usize,
    /// IF: the conditional jump; WHILE: its exit jump
    jump: usize,
    /// FOR: its instruction
    for_idx: usize,
    else_seen: bool,
    end_jumps: Vec<usize>,
    /// FOR: the loop's name
    name: String,
}

impl Block {
    fn new(kind: BKind, line: u32, start: usize) -> Block {
        Block { kind, line, start, jump: usize::MAX, for_idx: usize::MAX, else_seen: false, end_jumps: Vec::new(), name: String::new() }
    }
}

struct Parser<'a> {
    src: &'a [u16],
    toks: Vec<Tok>,
    pos: usize,
    ins: Vec<Instr>,
    labels: Vec<(Vec<u16>, usize)>,
    label_at: HashMap<Vec<u16>, usize>,
    blocks: Vec<Block>,
    open: Vec<usize>,
    depth: u32,
    /// the script's names, each spelled once: the nodes that repeat a name share it
    names: HashMap<String, Name>,
}

impl<'a> Parser<'a> {
    fn new(src: &'a [u16], toks: Vec<Tok>) -> Parser<'a> {
        Parser { src, toks, pos: 0, ins: Vec::new(), labels: Vec::new(), label_at: HashMap::new(), blocks: Vec::new(), open: Vec::new(), depth: 0, names: HashMap::new() }
    }

    /// The shared Name for a spelling (the same text gives the same Rc).
    fn intern(&mut self, text: String) -> Name {
        if let Some(n) = self.names.get(&text) {
            return n.clone();
        }
        let n: Name = Rc::from(text.as_str());
        self.names.insert(text, n.clone());
        n
    }

    // ---- token access ----

    fn peek_at(&self, k: usize) -> &Tok {
        &self.toks[(self.pos + k).min(self.toks.len() - 1)]
    }

    fn peek(&self) -> &Tok {
        self.peek_at(0)
    }

    fn advance(&mut self) -> usize {
        let at = self.pos;
        if self.pos < self.toks.len() - 1 {
            self.pos += 1;
        }
        at
    }

    fn is_op(&self, k: usize, v: &str) -> bool {
        let t = self.peek_at(k);
        t.t == TokType::Op && is_text(self.src, t, v)
    }

    fn is_word(&self, k: usize, v: &str) -> bool {
        let t = self.peek_at(k);
        t.t == TokType::Id && is_upper_text(self.src, t, v)
    }

    fn at_end(&self, k: usize) -> bool {
        matches!(self.peek_at(k).t, TokType::Nl | TokType::Colon | TokType::Eof)
    }

    /// The text of the token at index i, as a string (a name, upper-cased).
    fn name_at(&self, i: usize) -> String {
        upper(self.src, &self.toks[i])
    }

    fn fail<T>(&self, msg: &str, line: u32) -> R<T> {
        Err(Fail::Syntax(syntax(line, msg)))
    }

    fn expect_close(&mut self) -> R<()> {
        if !self.is_op(0, "]") && !self.is_op(0, ")") {
            let d = describe(self.src, self.peek());
            return self.fail(&format!("expected ']' or ')' but found {d}"), self.peek().line);
        }
        self.advance();
        Ok(())
    }

    fn expect_op(&mut self, v: &str) -> R<()> {
        if !self.is_op(0, v) {
            let d = describe(self.src, self.peek());
            return self.fail(&format!("expected '{v}' but found {d}"), self.peek().line);
        }
        self.advance();
        Ok(())
    }

    fn expect_word(&mut self, v: &str) -> R<()> {
        if !self.is_word(0, v) {
            let d = describe(self.src, self.peek());
            return self.fail(&format!("expected {v} but found {d}"), self.peek().line);
        }
        self.advance();
        Ok(())
    }

    // ---- emitting ----

    fn emit_cmd(&mut self, name: String, args: Vec<Expr>, line: u32) -> usize {
        let name = self.intern(name);
        self.emit(Ins::Cmd(Box::new(CmdSpec { name, args })), line)
    }

    fn emit(&mut self, ins: Ins, line: u32) -> usize {
        self.ins.push(Instr { line, ins });
        self.ins.len() - 1
    }

    fn set_to(&mut self, idx: usize, to: usize) {
        if let Ins::Jump { to: t } | Ins::JumpIfNot { to: t, .. } = &mut self.ins[idx].ins {
            *t = to;
        }
    }

    fn set_exit(&mut self, idx: usize, exit: usize) {
        if let Ins::For(f) = &mut self.ins[idx].ins {
            f.exit = exit;
        }
    }

    fn set_label(&mut self, key: Vec<u16>, at: usize) {
        match self.label_at.get(&key) {
            Some(&p) => self.labels[p].1 = at,
            None => {
                self.label_at.insert(key.clone(), self.labels.len());
                self.labels.push((key, at));
            }
        }
    }

    fn push_block(&mut self, b: Block) {
        self.blocks.push(b);
        self.open.push(self.blocks.len() - 1);
    }

    /// The innermost open block of a kind, closed (removed from the open list).
    fn innermost(&mut self, kind: BKind) -> Option<usize> {
        let p = self.open.iter().rposition(|&o| self.blocks[o].kind == kind)?;
        Some(self.open.remove(p))
    }

    fn peek_innermost(&self, kind: BKind) -> Option<usize> {
        self.open.iter().rev().copied().find(|&o| self.blocks[o].kind == kind)
    }

    /// The innermost FOR (of that name, when one is given), closed.
    fn open_for(&mut self, name: Option<&str>) -> Option<usize> {
        let p = self.open.iter().rposition(|&o| self.blocks[o].kind == BKind::For && name.map_or(true, |n| self.blocks[o].name == n))?;
        Some(self.open.remove(p))
    }

    /// Bounds the nesting: every expression level and statement takes one (released by the wrappers below).
    fn nest(&mut self) -> R<()> {
        if self.depth >= NEST_LIMIT {
            return Err(Fail::Hand);
        }
        self.depth += 1;
        Ok(())
    }

    // ---- the script ----

    fn program(&mut self) -> R<()> {
        loop {
            while matches!(self.peek().t, TokType::Nl | TokType::Colon) {
                self.advance();
            }
            if self.peek().t == TokType::Eof {
                break;
            }
            // labels: 100: or "name": at the start of a statement, possibly with a statement after them
            while matches!(self.peek().t, TokType::Num | TokType::Str) && self.peek_at(1).t == TokType::Colon {
                let t = self.advance();
                self.advance();
                let tk = self.toks[t];
                let key: Vec<u16> = if tk.t == TokType::Num {
                    js::num_to_string(tk.n).encode_utf16().collect()
                } else {
                    self.src[tk.s..tk.e].to_vec()
                };
                let at = self.ins.len();
                self.set_label(key, at);
                while self.peek().t == TokType::Colon {
                    self.advance();
                }
            }
            if matches!(self.peek().t, TokType::Nl | TokType::Eof) {
                continue;
            }
            let block = self.peek().t == TokType::Id && BLOCK_WORDS.iter().any(|w| is_upper_text(self.src, self.peek(), w));
            self.statement()?;
            let after = *self.peek();
            let after_end = matches!(after.t, TokType::Nl | TokType::Colon | TokType::Eof);
            if block && !after_end {
                continue;
            }
            if !after_end {
                let d = describe(self.src, &after);
                return self.fail(&format!("unexpected {d}"), after.line);
            }
        }
        if let Some(&o) = self.open.first() {
            let b = &self.blocks[o];
            let what = match b.kind {
                BKind::If => "IF",
                BKind::For => "FOR",
                BKind::While => "WHILE",
                BKind::Repeat => "REPEAT",
                BKind::Do => "DO",
            };
            let line = b.line;
            return self.fail(&format!("{what} block is never closed"), line);
        }
        Ok(())
    }

    /// A statement at the current token (not a separator, not the end).
    fn statement(&mut self) -> R<()> {
        self.nest()?;
        let r = self.statement_inner();
        self.depth -= 1;
        r
    }

    fn statement_inner(&mut self) -> R<()> {
        let t = self.pos;
        let tk = self.toks[t];
        let line = tk.line;
        if tk.t != TokType::Id {
            if self.try_assign()? {
                return Ok(());
            }
            if tk.t == TokType::Str || (tk.t == TokType::Op && ["-", "+", "(", "NOT"].iter().any(|s| is_text(self.src, &tk, s))) {
                return self.expression_statement();
            }
            let d = describe(self.src, &tk);
            return self.fail(&format!("expected a statement but found {d}"), line);
        }
        let kw = self.name_at(t);
        match kw.as_str() {
            "IF" => self.if_statement(),
            "ELSE" => {
                // An ELSE belongs to the nearest open block IF, never to a one-line IF. A statement after it on the same
                // line is the whole else branch, and then that IF is complete: the corpus writes `else nx=0` this way,
                // with no ENDIF of its own.
                self.advance();
                let o = match self.peek_innermost(BKind::If) {
                    Some(o) if !self.blocks[o].else_seen => o,
                    _ => return self.fail("ELSE without an open IF block", line),
                };
                let k = self.emit(Ins::Jump { to: usize::MAX }, line);
                let at = self.ins.len();
                let cond = self.blocks[o].jump;
                self.set_to(cond, at);
                self.blocks[o].end_jumps.push(k);
                self.blocks[o].else_seen = true;
                if self.at_end(0) {
                    return Ok(());
                }
                self.statement()?;
                // the else branch's statement may have closed this IF already (ELSE ENDIF): then there is nothing to remove
                if let Some(p) = self.open.iter().position(|&x| x == o) {
                    self.open.remove(p);
                }
                let at = self.ins.len();
                for j in self.blocks[o].end_jumps.clone() {
                    self.set_to(j, at);
                }
                Ok(())
            }
            "ENDIF" => {
                self.advance();
                let Some(o) = self.innermost(BKind::If) else {
                    return self.fail("ENDIF without an IF block", line);
                };
                let at = self.ins.len();
                if !self.blocks[o].else_seen {
                    let cond = self.blocks[o].jump;
                    self.set_to(cond, at);
                }
                for j in self.blocks[o].end_jumps.clone() {
                    self.set_to(j, at);
                }
                Ok(())
            }
            "FOR" => self.for_statement(),
            "NEXT" => {
                self.advance();
                let mut name = None;
                if self.peek().t == TokType::Id && !STOP_WORDS.iter().any(|w| is_upper_text(self.src, self.peek(), w)) {
                    let k = self.advance();
                    name = Some(self.name_at(k));
                }
                let Some(o) = self.open_for(name.as_deref()) else {
                    return match &name {
                        Some(n) => self.fail(&format!("NEXT {n} without a FOR loop"), line),
                        None => self.fail("NEXT without a FOR loop", line),
                    };
                };
                let for_idx = self.blocks[o].for_idx;
                let n = self.emit(Ins::Next { loop_at: for_idx }, line);
                self.set_exit(for_idx, n + 1);
                Ok(())
            }
            "WHILE" => self.while_statement(),
            "ENDWHILE" => {
                self.advance();
                let Some(o) = self.innermost(BKind::While) else {
                    return self.fail("ENDWHILE without a WHILE block", line);
                };
                let start = self.blocks[o].start;
                self.emit(Ins::Jump { to: start }, line);
                let at = self.ins.len();
                let jump = self.blocks[o].jump;
                self.set_to(jump, at);
                Ok(())
            }
            "REPEAT" => {
                self.advance();
                let start = self.ins.len();
                self.push_block(Block::new(BKind::Repeat, line, start));
                Ok(())
            }
            "UNTIL" => {
                self.advance();
                let cond = self.expr()?;
                let Some(o) = self.innermost(BKind::Repeat) else {
                    return self.fail("UNTIL without a REPEAT block", line);
                };
                let start = self.blocks[o].start;
                self.emit(Ins::JumpIfNot { cond, to: start }, line);
                Ok(())
            }
            "DO" => {
                self.advance();
                if !self.at_end(0) {
                    return self.fail("DO must be alone on its line", line);
                }
                let start = self.ins.len();
                self.push_block(Block::new(BKind::Do, line, start));
                Ok(())
            }
            "GOTO" => {
                self.advance();
                let label = self.expr()?;
                self.emit(Ins::Goto(label), line);
                Ok(())
            }
            "GOSUB" => {
                self.advance();
                let label = self.expr()?;
                self.emit(Ins::Gosub(label), line);
                Ok(())
            }
            "RETURN" => {
                self.advance();
                self.emit(Ins::Return, line);
                Ok(())
            }
            "END" | "EXIT" => {
                self.advance();
                let values = self.arg_list()?;
                self.emit(Ins::End(values), line);
                Ok(())
            }
            "LET" => {
                self.advance();
                if !self.try_assign()? {
                    return self.fail("LET must be followed by an assignment", line);
                }
                Ok(())
            }
            "CALL" => self.call_statement(),
            "PARAMETERS" => self.parameters_statement(),
            "DIM" => self.dim_statement(),
            "DICT" => self.dict_statement(),
            "PARAGRAPH" => self.paragraph(),
            _ => {
                if self.try_assign()? {
                    return Ok(());
                }
                if self.is_op(1, "[") || self.is_op(1, ".") {
                    return self.expression_statement();
                }
                self.command()
            }
        }
    }

    /// A value alone on a line, such as the name in `style nameStyle[k]` followed by `_s[i]` on the next line:
    /// the scripts write a command's last argument on its own line, so it is added to the command before it.
    /// With no command before it, it is a statement of its own with an empty name, which does nothing.
    fn expression_statement(&mut self) -> R<()> {
        let line = self.peek().line;
        let e = self.expr()?;
        if let Some(last) = self.ins.last_mut() {
            if let Ins::Cmd(c) = &mut last.ins {
                if !c.name.is_empty() {
                    c.args.push(e);
                    return Ok(());
                }
            }
        }
        let name = self.intern(String::new());
        self.emit(Ins::Cmd(Box::new(CmdSpec { name, args: vec![e] })), line);
        Ok(())
    }

    fn if_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let cond = self.expr()?;
        if self.is_word(0, "GOTO") || self.is_word(0, "GOSUB") {
            let gosub = self.is_word(0, "GOSUB");
            self.advance();
            let j = self.emit(Ins::JumpIfNot { cond, to: usize::MAX }, line);
            let label = self.expr()?;
            self.emit(if gosub { Ins::Gosub(label) } else { Ins::Goto(label) }, line);
            let at = self.ins.len();
            self.set_to(j, at);
            return Ok(());
        }
        self.expect_word("THEN")?;
        if self.at_end(0) {
            // a block: its body follows on the next lines, up to ELSE or ENDIF
            let jump = self.emit(Ins::JumpIfNot { cond, to: usize::MAX }, line);
            let mut b = Block::new(BKind::If, line, 0);
            b.jump = jump;
            self.push_block(b);
            return Ok(());
        }
        // a one-line IF: THEN statement [ELSE statement]
        let j = self.emit(Ins::JumpIfNot { cond, to: usize::MAX }, line);
        self.body()?;
        if self.is_word(0, "ELSE") {
            self.advance();
            let k = self.emit(Ins::Jump { to: usize::MAX }, line);
            let at = self.ins.len();
            self.set_to(j, at);
            self.body()?;
            let at = self.ins.len();
            self.set_to(k, at);
        } else {
            let at = self.ins.len();
            self.set_to(j, at);
        }
        Ok(())
    }

    /// The statement after THEN, ELSE or GOTO-less IF: a bare number or string there is a GOTO label.
    fn body(&mut self) -> R<()> {
        let t = self.pos;
        let tk = self.toks[t];
        if (tk.t == TokType::Num || tk.t == TokType::Str) && (self.at_end(1) || self.is_word(1, "ELSE")) {
            let label = if tk.t == TokType::Num { Expr::Num(tk.n) } else { Expr::Str(Box::new(self.src[tk.s..tk.e].to_vec())) };
            self.advance();
            self.emit(Ins::Goto(label), tk.line);
            return Ok(());
        }
        self.statement()
    }

    fn for_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let v = self.lvalue()?;
        self.expect_op("=")?;
        let from = self.expr()?;
        self.expect_word("TO")?;
        let to = self.expr()?;
        let mut step = None;
        if self.is_word(0, "STEP") {
            self.advance();
            step = Some(self.expr()?);
        }
        let name = v.name.to_string();
        let for_idx = self.emit(Ins::For(Box::new(ForSpec { v, from, to, step, exit: usize::MAX })), line);
        let mut b = Block::new(BKind::For, line, 0);
        b.for_idx = for_idx;
        b.name = name;
        self.push_block(b);
        Ok(())
    }

    fn while_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        // a loop goes back to its condition, which is the first instruction of the loop
        let start = self.ins.len();
        let cond = self.expr()?;
        if self.is_word(0, "DO") {
            self.advance();
            let jump = self.emit(Ins::JumpIfNot { cond, to: usize::MAX }, line);
            let mut b = Block::new(BKind::While, line, start);
            b.jump = jump;
            self.push_block(b);
            return Ok(());
        }
        // WHILE cond on its own line closes a DO block: the loop runs again while cond holds
        if let Some(o) = self.peek_innermost(BKind::Do) {
            if self.at_end(0) {
                let p = self.open.iter().rposition(|&x| x == o).unwrap_or(0);
                self.open.remove(p);
                let j = self.emit(Ins::JumpIfNot { cond, to: usize::MAX }, line);
                let back = self.blocks[o].start;
                self.emit(Ins::Jump { to: back }, line);
                let at = self.ins.len();
                self.set_to(j, at);
                return Ok(());
            }
        }
        // WHILE cond without DO: a loop like the others
        let jump = self.emit(Ins::JumpIfNot { cond, to: usize::MAX }, line);
        let mut b = Block::new(BKind::While, line, start);
        b.jump = jump;
        self.push_block(b);
        Ok(())
    }

    fn call_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let macro_ = self.expr()?;
        let mut comma = false;
        if self.is_op(0, ",") {
            self.advance();
            comma = true;
        }
        let mut named: Vec<(String, Expr)> = Vec::new();
        let mut positional: Vec<Expr> = Vec::new();
        let mut all = false;
        if self.is_word(0, "PARAMETERS") {
            self.advance();
            if self.is_word(0, "ALL") {
                all = true;
                self.advance();
                if self.is_op(0, ",") {
                    self.advance();
                }
            }
            while !self.is_word(0, "RETURNED_PARAMETERS") && self.peek().t == TokType::Id && self.is_op(1, "=") {
                let k = self.advance();
                let name = self.name_at(k);
                self.advance();
                let value = self.expr()?;
                named.push((name, value));
                if !self.is_op(0, ",") {
                    break;
                }
                self.advance();
            }
        } else if comma || !(self.at_end(0) || self.is_word(0, "ELSE") || self.is_word(0, "ENDIF") || self.is_word(0, "RETURNED_PARAMETERS")) {
            // the comma after the name may be left out: CALL "macro" x1, x2
            positional.extend(self.expr_list()?);
        }
        let mut returned: Vec<LValue> = Vec::new();
        if self.is_word(0, "RETURNED_PARAMETERS") {
            self.advance();
            returned.push(self.lvalue()?);
            while self.is_op(0, ",") {
                self.advance();
                returned.push(self.lvalue()?);
            }
        }
        let named = named.into_iter().map(|(k, v)| (self.intern(k), v)).collect();
        self.emit(Ins::Call(Box::new(CallSpec { macro_, all, named, positional, returned })), line);
        Ok(())
    }

    /// PARAMETERS name = value, ...: plain names set the part's parameters in one instruction. A target with
    /// brackets or dots (PARAMETERS tallCabPos[n][1] = …) sets an element, which is an assignment.
    fn parameters_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let mut items: Vec<(LValue, Expr)> = Vec::new();
        loop {
            if !items.is_empty() {
                self.advance(); // the comma
            }
            if self.peek().t != TokType::Id {
                return self.fail("PARAMETERS expects name = value", line);
            }
            let target = self.lvalue()?;
            self.expect_op("=")?;
            let value = self.expr()?;
            items.push((target, value));
            if !self.is_op(0, ",") {
                break;
            }
        }
        if items.iter().all(|(target, _)| target.path.is_empty()) {
            let list = items.into_iter().map(|(target, value)| (target.name, value)).collect();
            self.emit(Ins::Parameters(list), line);
            return Ok(());
        }
        for (target, value) in items {
            if target.path.is_empty() {
                self.emit(Ins::Parameters(vec![(target.name, value)]), line);
            } else {
                self.emit(Ins::Assign { target: Box::new(target), value }, line);
            }
        }
        Ok(())
    }

    fn dim_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let mut items: Vec<(String, Vec<Expr>)> = Vec::new();
        loop {
            if !items.is_empty() {
                self.advance();
            }
            if self.peek().t != TokType::Id {
                return self.fail("DIM expects a name", line);
            }
            let k = self.advance();
            let name = self.name_at(k);
            let mut dims: Vec<Expr> = Vec::new();
            while self.is_op(0, "[") {
                self.advance();
                if self.is_op(0, "]") {
                    // an empty bracket makes a dynamic dimension, written as a zero size
                    dims.push(Expr::Num(0.0));
                } else {
                    dims.extend(self.expr_list()?);
                }
                self.expect_op("]")?;
            }
            items.push((name, dims));
            if !self.is_op(0, ",") {
                break;
            }
        }
        let items = items.into_iter().map(|(k, dims)| (self.intern(k), dims)).collect();
        self.emit(Ins::Dim(items), line);
        Ok(())
    }

    fn dict_statement(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let mut names: Vec<Name> = Vec::new();
        loop {
            if !names.is_empty() {
                self.advance();
            }
            if self.peek().t != TokType::Id {
                return self.fail("DICT expects a name", line);
            }
            let k = self.advance();
            let text = self.name_at(k);
            names.push(self.intern(text));
            if !self.is_op(0, ",") {
                break;
            }
        }
        self.emit(Ins::Dict(names), line);
        Ok(())
    }

    /// NAME = expr, or LET NAME = expr: returns false, with nothing consumed, when no assignment follows.
    fn try_assign(&mut self) -> R<bool> {
        if self.peek().t != TokType::Id {
            return Ok(false);
        }
        let save = self.pos;
        let line = self.peek().line;
        match self.lvalue() {
            Ok(target) => {
                if self.is_op(0, "=") {
                    self.advance();
                    match self.expr() {
                        Ok(value) => {
                            self.emit(Ins::Assign { target: Box::new(target), value }, line);
                            return Ok(true);
                        }
                        Err(Fail::Syntax(_)) => {}
                        Err(Fail::Hand) => return Err(Fail::Hand),
                    }
                }
            }
            Err(Fail::Syntax(_)) => {}
            Err(Fail::Hand) => return Err(Fail::Hand),
        }
        self.pos = save;
        Ok(false)
    }

    /// PARAGRAPH name args, then up to ENDPARAGRAPH its contents: [SET] PEN, [SET] STYLE and [SET] MATERIAL,
    /// which apply to the paragraph's text after them, and its text, a line of string expressions each.
    fn paragraph(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let args = self.arg_list()?;
        self.emit_cmd("PARAGRAPH".to_string(), args, line);
        loop {
            while matches!(self.peek().t, TokType::Nl | TokType::Colon) {
                self.advance();
            }
            let p = self.pos;
            let pline = self.toks[p].line;
            if self.toks[p].t == TokType::Eof {
                return self.fail("PARAGRAPH is never closed", line);
            }
            if self.toks[p].t == TokType::Id {
                let w = self.name_at(p);
                if w == "ENDPARAGRAPH" {
                    self.advance();
                    self.emit_cmd("ENDPARAGRAPH".to_string(), Vec::new(), pline);
                    return Ok(());
                }
                let set = w == "SET" && self.peek_at(1).t == TokType::Id;
                let kw = if set { upper(self.src, self.peek_at(1)) } else { w };
                if kw == "PEN" || kw == "STYLE" || kw == "MATERIAL" {
                    self.advance();
                    if set {
                        self.advance();
                    }
                    let args = self.arg_list()?;
                    self.emit_cmd(format!("PARAGRAPH {kw}"), args, pline);
                    continue;
                }
            }
            let mut args = vec![self.expr()?];
            loop {
                if self.is_op(0, ",") {
                    self.advance();
                } else if !self.starts_expr() || self.is_word(0, "ENDPARAGRAPH") {
                    break;
                }
                args.push(self.expr()?);
            }
            self.emit_cmd("PARAGRAPH TEXT".to_string(), args, pline);
        }
    }

    /// A command: its name (one word, or SET/DEFINE with the word after, or DEL TOP) and its arguments.
    fn command(&mut self) -> R<()> {
        let t = self.advance();
        let line = self.toks[t].line;
        let mut name = self.name_at(t);
        if (name == "SET" || name == "DEFINE") && self.peek().t == TokType::Id {
            let k = self.advance();
            name.push(' ');
            name.push_str(&self.name_at(k));
        } else if name == "DEL" && self.is_word(0, "TOP") {
            self.advance();
            name = "DEL TOP".to_string();
        }
        let args = self.arg_list()?;
        self.emit_cmd(name, args, line);
        Ok(())
    }

    /// Arguments up to the end of the statement: comma-separated, or side by side (DEFINE STYLE "s" "Arial", 2
    /// has five arguments). Stops at a separator or a word that ends the statement.
    fn arg_list(&mut self) -> R<Vec<Expr>> {
        let mut args = Vec::new();
        if self.at_end(0) || self.stops_here() {
            return Ok(args);
        }
        loop {
            args.push(self.expr()?);
            if self.is_op(0, ",") {
                self.advance();
                continue;
            }
            if self.starts_expr() {
                continue;
            }
            break;
        }
        Ok(args)
    }

    fn empty_item(&self) -> bool {
        self.is_op(0, ",") || self.is_op(0, "]") || self.is_op(0, ")")
    }

    fn expr_list(&mut self) -> R<Vec<Expr>> {
        let first = if self.empty_item() { Expr::Str(Box::new(Vec::new())) } else { self.expr()? };
        let mut list = vec![first];
        while self.is_op(0, ",") {
            self.advance();
            let next = if self.empty_item() { Expr::Str(Box::new(Vec::new())) } else { self.expr()? };
            list.push(next);
        }
        Ok(list)
    }

    fn stops_here(&self) -> bool {
        let t = self.peek();
        t.t == TokType::Id && STOP_WORDS.iter().any(|w| is_upper_text(self.src, t, w))
    }

    fn starts_expr(&self) -> bool {
        let t = self.peek();
        match t.t {
            TokType::Num | TokType::Str => true,
            TokType::Id => !STOP_WORDS.iter().any(|w| is_upper_text(self.src, t, w)),
            TokType::Op => is_text(self.src, t, "("),
            _ => false,
        }
    }

    // ---- expressions ----

    fn expr(&mut self) -> R<Expr> {
        self.binary(0)
    }

    /// The binary levels, from the lowest (EXOR) to the highest (*, /, MOD). Power and unary operators sit below.
    fn binary(&mut self, level: usize) -> R<Expr> {
        if level >= BINARY_LEVELS.len() {
            return self.unary();
        }
        let mut left = self.binary(level + 1)?;
        loop {
            let t = *self.peek();
            if t.t != TokType::Op || !BINARY_LEVELS[level].iter().any(|s| is_text(self.src, &t, s)) {
                break;
            }
            let op = bin_op(self.src, &t);
            self.advance();
            let right = self.binary(level + 1)?;
            left = Expr::Bin(op, Box::new((left, right)));
        }
        Ok(left)
    }

    /// ^ and ** bind tighter than * and / and than a sign, as in arithmetic (-x^2 is -(x^2)), and
    /// associate to the right; the exponent may carry its own sign (2^-1).
    fn power(&mut self) -> R<Expr> {
        let base = self.primary()?;
        if self.is_op(0, "^") || self.is_op(0, "**") {
            self.advance();
            let exponent = self.unary()?;
            return Ok(Expr::Bin(BinOp::Pow, Box::new((base, exponent))));
        }
        Ok(base)
    }

    fn unary(&mut self) -> R<Expr> {
        self.nest()?;
        let r = self.unary_inner();
        self.depth -= 1;
        r
    }

    fn unary_inner(&mut self) -> R<Expr> {
        if self.is_op(0, "-") || self.is_op(0, "+") {
            let op = if self.is_op(0, "-") { UnOp::Minus } else { UnOp::Plus };
            self.advance();
            let e = self.unary()?;
            return Ok(Expr::Un(op, Box::new(e)));
        }
        if self.is_op(0, "NOT") {
            self.advance();
            let e = self.unary()?;
            return Ok(Expr::Un(UnOp::Not, Box::new(e)));
        }
        self.power()
    }

    fn primary(&mut self) -> R<Expr> {
        self.nest()?;
        let r = self.primary_inner();
        self.depth -= 1;
        r
    }

    fn primary_inner(&mut self) -> R<Expr> {
        let t = self.pos;
        let tk = self.toks[t];
        if tk.t == TokType::Num {
            self.advance();
            return Ok(Expr::Num(tk.n));
        }
        if tk.t == TokType::Str {
            self.advance();
            return Ok(Expr::Str(Box::new(self.src[tk.s..tk.e].to_vec())));
        }
        if self.is_op(0, "(") {
            self.advance();
            let e = self.expr()?;
            self.expect_op(")")?;
            return Ok(e);
        }
        if tk.t == TokType::Id {
            if self.is_op(1, "(") {
                let name = self.name_at(t);
                self.advance();
                self.advance();
                let mut args = Vec::new();
                if !self.is_op(0, ")") && !self.is_op(0, "]") {
                    args.extend(self.expr_list()?);
                }
                self.expect_close()?;
                return Ok(Expr::Fn(Box::new(FnCall { name: self.intern(name), args })));
            }
            return Ok(Expr::Ref(Box::new(self.lvalue()?)));
        }
        let d = describe(self.src, &tk);
        self.fail(&format!("expected a value but found {d}"), tk.line)
    }

    /// A variable, then any [index] or .key steps.
    fn lvalue(&mut self) -> R<LValue> {
        if self.peek().t != TokType::Id {
            let d = describe(self.src, self.peek());
            return self.fail(&format!("expected a name but found {d}"), self.peek().line);
        }
        let t = self.advance();
        let text = self.name_at(t);
        let name = self.intern(text);
        let mut path = Vec::new();
        loop {
            if self.is_op(0, "[") {
                self.advance();
                let idx = self.expr_list()?;
                self.expect_close()?;
                path.push(Access::Idx(idx.into_boxed_slice()));
            } else if self.is_op(0, ".") && self.peek_at(1).t == TokType::Id {
                self.advance();
                let k = self.advance();
                path.push(Access::Key(self.intern(self.name_at(k))));
            } else {
                break;
            }
        }
        Ok(LValue { name, path: path.into_boxed_slice() })
    }
}

/// Compiles a GDL script to its flat instruction list: the lexer's tokens, then the parser. Fail::Syntax is the first
/// text that is not GDL the parser reads; Fail::Hand is a script nested past NEST_LIMIT.
pub fn parse(src: &[u16]) -> Result<Program, Fail> {
    let toks = lex(src).map_err(Fail::Syntax)?;
    let mut p = Parser::new(src, toks);
    p.program()?;
    let mut ins = p.ins;
    ins.shrink_to_fit();
    Ok(Program { ins, labels: p.labels })
}
