// The GDL parser: a script's text to the flat Program of ast.ts. Blocks (IF, FOR, WHILE, REPEAT, DO) are
// compiled to jumps as they are read: each opener pushes what it must patch, each closer patches it, so
// a NEXT may sit in a branch and a subroutine may sit after END, as the interpreter expects. Expressions
// follow the operator precedence of the GDL reference, with ^ binding tighter than a sign as in
// arithmetic (the reference does not place the unary operators).

import { GdlSyntaxError, type Access, type BinOp, type Expr, type Ins, type LValue, type Program } from "./ast";
import { lex, type Tok } from "./lexer";

/** Ins without its source line, which the parser adds. */
type Body = Ins extends infer U ? (U extends unknown ? Omit<U, "line"> : never) : never;

/** Words that end an argument list or a statement: they can follow an expression but never start one. */
const STOP_WORDS = new Set([
  "ELSE", "ENDIF", "ENDWHILE", "NEXT", "UNTIL", "THEN", "DO", "TO", "STEP", "GOTO", "GOSUB", "WHILE", "RETURNED_PARAMETERS",
]);

/** Words that close or divide a block: a statement may follow them on the same line (ELSE x = 1, ENDIF y = 2). */
const BLOCK_WORDS = new Set(["ELSE", "ENDIF", "ENDWHILE", "NEXT", "UNTIL"]);

/** Two-word statements: the second word is part of the command's name. DEL is one-word unless it is DEL TOP. */
const TWO_WORD_HEADS = new Set(["SET", "DEFINE"]);

/** Open blocks, innermost last, with what each one must patch when it closes. */
type Open =
  | { readonly kind: "if"; readonly line: number; readonly condJump: number; elseSeen: boolean; readonly endJumps: number[] }
  | { readonly kind: "for"; readonly line: number; readonly forIdx: number; readonly name: string }
  | { readonly kind: "while"; readonly line: number; readonly start: number; readonly jumpIdx: number }
  | { readonly kind: "repeat"; readonly line: number; readonly start: number }
  | { readonly kind: "do"; readonly line: number; readonly start: number };

const BINARY_LEVELS: readonly (readonly string[])[] = [
  ["EXOR", "@"],
  ["OR", "|"],
  ["AND", "&"],
  ["=", "<>", "#", "<", ">", "<=", ">="],
  ["+", "-"],
  ["*", "/", "MOD", "%"],
];

/** Maps the source spelling of a binary operator to its ast spelling. */
const BIN: Record<string, BinOp> = {
  "+": "+", "-": "-", "*": "*", "/": "/", "^": "^", "**": "^", MOD: "MOD", "%": "MOD",
  "=": "=", "<>": "<>", "#": "<>", "<": "<", ">": ">", "<=": "<=", ">=": ">=",
  AND: "AND", "&": "AND", OR: "OR", "|": "OR", EXOR: "EXOR", "@": "EXOR",
};

class Parser {
  private pos = 0;
  readonly ins: Ins[] = [];
  readonly labels = new Map<string, number>();
  private readonly open: Open[] = [];

  constructor(private readonly toks: readonly Tok[]) {}

  // ---- token access ----

  private peek(k = 0): Tok {
    return this.toks[Math.min(this.pos + k, this.toks.length - 1)];
  }
  private advance(): Tok {
    const t = this.peek();
    if (this.pos < this.toks.length - 1) this.pos++;
    return t;
  }
  private isOp(v: string, k = 0): boolean {
    const t = this.peek(k);
    return t.t === "op" && t.v === v;
  }
  private isWord(v: string, k = 0): boolean {
    const t = this.peek(k);
    return t.t === "id" && t.v.toUpperCase() === v;
  }
  private atEnd(k = 0): boolean {
    const t = this.peek(k);
    return t.t === "nl" || t.t === "colon" || t.t === "eof";
  }
  private fail(msg: string, t = this.peek()): never {
    throw new GdlSyntaxError(t.line, msg);
  }
  private describe(t: Tok): string {
    if (t.t === "eof") return "the end of the script";
    if (t.t === "nl") return "the end of the line";
    if (t.t === "colon") return "':'";
    if (t.t === "str") return `"${t.v}"`;
    return `'${t.v}'`;
  }
  /** The end of a [ ] or ( ) group; GDL intervals close with the other bracket too. */
  private expectClose(): void {
    if (!this.isOp("]") && !this.isOp(")")) this.fail(`expected ']' or ')' but found ${this.describe(this.peek())}`);
    this.advance();
  }
  private expectOp(v: string): void {
    if (!this.isOp(v)) this.fail(`expected '${v}' but found ${this.describe(this.peek())}`);
    this.advance();
  }
  private expectWord(v: string): void {
    if (!this.isWord(v)) this.fail(`expected ${v} but found ${this.describe(this.peek())}`);
    this.advance();
  }

  // ---- emitting ----

  private emit(body: Body, line: number): number {
    this.ins.push({ ...body, line } as Ins);
    return this.ins.length - 1;
  }
  private patch(idx: number, change: Partial<Ins>): void {
    this.ins[idx] = { ...this.ins[idx], ...change } as Ins;
  }
  private innermost<K extends Open["kind"]>(kind: K): Extract<Open, { kind: K }> | undefined {
    for (let i = this.open.length - 1; i >= 0; i--) {
      const o = this.open[i];
      if (o.kind === kind) {
        this.open.splice(i, 1);
        return o as Extract<Open, { kind: K }>;
      }
    }
    return undefined;
  }
  private peekInnermost<K extends Open["kind"]>(kind: K): Extract<Open, { kind: K }> | undefined {
    for (let i = this.open.length - 1; i >= 0; i--) {
      const o = this.open[i];
      if (o.kind === kind) return o as Extract<Open, { kind: K }>;
    }
    return undefined;
  }

  // ---- the script ----

  program(): Program {
    for (;;) {
      while (this.peek().t === "nl" || this.peek().t === "colon") this.advance();
      if (this.peek().t === "eof") break;
      // labels: 100: or "name": at the start of a statement, possibly with a statement after them
      while ((this.peek().t === "num" || this.peek().t === "str") && this.peek(1).t === "colon") {
        const t = this.advance();
        this.advance();
        // a number's value, as the expression reads it: 1" is 0.0254 (String(Number("1\"")) was "NaN")
        const key = t.t === "num" ? String(t.n) : t.v;
        this.labels.set(key, this.ins.length);
        while (this.peek().t === "colon") this.advance();
      }
      if (this.peek().t === "nl" || this.peek().t === "eof") continue;
      const block = this.peek().t === "id" && BLOCK_WORDS.has(this.peek().v.toUpperCase());
      this.statement();
      const after = this.peek();
      if (block && after.t !== "nl" && after.t !== "colon" && after.t !== "eof") continue;
      if (after.t !== "nl" && after.t !== "colon" && after.t !== "eof") this.fail(`unexpected ${this.describe(after)}`);
    }
    for (const o of this.open) {
      const what = o.kind === "if" ? "IF" : o.kind === "for" ? "FOR" : o.kind === "while" ? "WHILE" : o.kind === "repeat" ? "REPEAT" : "DO";
      this.fail(`${what} block is never closed`, { t: "eof", v: "", n: 0, line: o.line });
    }
    return { ins: this.ins, labels: this.labels };
  }

  /** A statement at the current token (not a separator, not the end). */
  private statement(): void {
    const t = this.peek();
    if (t.t !== "id") {
      if (this.tryAssign()) return;
      if (t.t === "str" || (t.t === "op" && (t.v === "-" || t.v === "+" || t.v === "(" || t.v === "NOT"))) return this.expressionStatement();
      this.fail(`expected a statement but found ${this.describe(t)}`);
    }
    const kw = t.v.toUpperCase();
    switch (kw) {
      case "IF":
        return this.ifStatement();
      case "ELSE": {
        // An ELSE belongs to the nearest open block IF, never to a one-line IF. A statement after it on the same
        // line is the whole else branch, and then that IF is complete: the corpus writes `else nx=0` this way,
        // with no ENDIF of its own.
        this.advance();
        const o = this.peekInnermost("if");
        if (!o || o.elseSeen) this.fail("ELSE without an open IF block", t);
        const k = this.emit({ op: "jump", to: -1 }, t.line);
        this.patch(o.condJump, { to: this.ins.length } as Partial<Ins>);
        o.endJumps.push(k);
        o.elseSeen = true;
        if (this.atEnd()) return;
        this.statement();
        // the else branch's statement may have closed this IF already (ELSE ENDIF): then there is nothing to remove
        const still = this.open.indexOf(o);
        if (still >= 0) this.open.splice(still, 1);
        for (const j of o.endJumps) this.patch(j, { to: this.ins.length } as Partial<Ins>);
        return;
      }
      case "ENDIF": {
        this.advance();
        const o = this.innermost("if");
        if (!o) this.fail("ENDIF without an IF block", t);
        if (!o.elseSeen) this.patch(o.condJump, { to: this.ins.length } as Partial<Ins>);
        for (const j of o.endJumps) this.patch(j, { to: this.ins.length } as Partial<Ins>);
        return;
      }
      case "FOR":
        return this.forStatement();
      case "NEXT": {
        this.advance();
        let name: string | undefined;
        if (this.peek().t === "id" && !STOP_WORDS.has(this.peek().v.toUpperCase())) name = this.advance().v.toUpperCase();
        const o = this.openFor(name, t);
        const n = this.emit({ op: "next", loop: o.forIdx }, t.line);
        this.patch(o.forIdx, { exit: n + 1 } as Partial<Ins>);
        return;
      }
      case "WHILE":
        return this.whileStatement();
      case "ENDWHILE": {
        this.advance();
        const o = this.innermost("while");
        if (!o) this.fail("ENDWHILE without a WHILE block", t);
        this.emit({ op: "jump", to: o.start }, t.line);
        this.patch(o.jumpIdx, { to: this.ins.length } as Partial<Ins>);
        return;
      }
      case "REPEAT":
        this.advance();
        this.open.push({ kind: "repeat", line: t.line, start: this.ins.length });
        return;
      case "UNTIL": {
        this.advance();
        const cond = this.expr();
        const o = this.innermost("repeat");
        if (!o) this.fail("UNTIL without a REPEAT block", t);
        this.emit({ op: "jumpIfNot", cond, to: o.start }, t.line);
        return;
      }
      case "DO":
        this.advance();
        if (!this.atEnd()) this.fail("DO must be alone on its line", t);
        this.open.push({ kind: "do", line: t.line, start: this.ins.length });
        return;
      case "GOTO":
        this.advance();
        this.emit({ op: "goto", label: this.expr() }, t.line);
        return;
      case "GOSUB":
        this.advance();
        this.emit({ op: "gosub", label: this.expr() }, t.line);
        return;
      case "RETURN":
        this.advance();
        this.emit({ op: "return" }, t.line);
        return;
      case "END":
      case "EXIT":
        this.advance();
        this.emit({ op: "end", values: this.argList() }, t.line);
        return;
      case "LET":
        this.advance();
        if (!this.tryAssign()) this.fail("LET must be followed by an assignment", t);
        return;
      case "CALL":
        return this.callStatement();
      case "PARAMETERS":
        return this.parametersStatement();
      case "DIM":
        return this.dimStatement();
      case "DICT":
        return this.dictStatement();
      case "PARAGRAPH":
        return this.paragraph();
      default:
        if (this.tryAssign()) return;
        if (this.isOp("[", 1) || this.isOp(".", 1)) return this.expressionStatement();
        return this.command();
    }
  }

  /**
   * A value alone on a line, such as the name in `style nameStyle[k]` followed by `_s[i]` on the next line:
   * the scripts write a command's last argument on its own line, so it is added to the command before it.
   * With no command before it, it is a statement of its own with an empty name, which does nothing.
   */
  private expressionStatement(): void {
    const t = this.peek();
    const e = this.expr();
    const prev = this.ins[this.ins.length - 1];
    if (prev && prev.op === "cmd" && prev.name !== "") {
      this.ins[this.ins.length - 1] = { ...prev, args: [...prev.args, e] } as Ins;
      return;
    }
    this.emit({ op: "cmd", name: "", args: [e] }, t.line);
  }

  private openFor(name: string | undefined, t: Tok): Extract<Open, { kind: "for" }> {
    for (let i = this.open.length - 1; i >= 0; i--) {
      const o = this.open[i];
      if (o.kind === "for" && (name === undefined || o.name === name)) {
        this.open.splice(i, 1);
        return o;
      }
    }
    this.fail(name ? `NEXT ${name} without a FOR loop` : "NEXT without a FOR loop", t);
  }

  private ifStatement(): void {
    const t = this.advance();
    const cond = this.expr();
    if (this.isWord("GOTO")) {
      this.advance();
      const j = this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line);
      this.emit({ op: "goto", label: this.expr() }, t.line);
      this.patch(j, { to: this.ins.length } as Partial<Ins>);
      return;
    }
    if (this.isWord("GOSUB")) {
      this.advance();
      const j = this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line);
      this.emit({ op: "gosub", label: this.expr() }, t.line);
      this.patch(j, { to: this.ins.length } as Partial<Ins>);
      return;
    }
    this.expectWord("THEN");
    if (this.atEnd()) {
      // a block: its body follows on the next lines, up to ELSE or ENDIF
      this.open.push({ kind: "if", line: t.line, condJump: this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line), elseSeen: false, endJumps: [] });
      return;
    }
    // a one-line IF: THEN statement [ELSE statement]
    const j = this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line);
    this.body();
    if (this.isWord("ELSE")) {
      this.advance();
      const k = this.emit({ op: "jump", to: -1 }, t.line);
      this.patch(j, { to: this.ins.length } as Partial<Ins>);
      this.body();
      this.patch(k, { to: this.ins.length } as Partial<Ins>);
    } else {
      this.patch(j, { to: this.ins.length } as Partial<Ins>);
    }
  }

  /** The statement after THEN, ELSE or GOTO-less IF: a bare number or string there is a GOTO label. */
  private body(): void {
    const t = this.peek();
    if ((t.t === "num" || t.t === "str") && (this.atEnd(1) || this.isWord("ELSE", 1))) {
      this.advance();
      this.emit({ op: "goto", label: t.t === "num" ? { k: "num", v: t.n } : { k: "str", v: t.v } }, t.line);
      return;
    }
    this.statement();
  }

  private forStatement(): void {
    const t = this.advance();
    const v = this.lvalue();
    this.expectOp("=");
    const from = this.expr();
    this.expectWord("TO");
    const to = this.expr();
    let step: Expr | null = null;
    if (this.isWord("STEP")) {
      this.advance();
      step = this.expr();
    }
    const forIdx = this.emit({ op: "for", v, from, to, step, exit: -1 }, t.line);
    this.open.push({ kind: "for", line: t.line, forIdx, name: v.name });
  }

  private whileStatement(): void {
    const t = this.advance();
    // a loop goes back to its condition, which is the first instruction of the loop
    const start = this.ins.length;
    const cond = this.expr();
    if (this.isWord("DO")) {
      this.advance();
      const jumpIdx = this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line);
      this.open.push({ kind: "while", line: t.line, start, jumpIdx });
      return;
    }
    // WHILE cond on its own line closes a DO block: the loop runs again while cond holds
    const o = this.peekInnermost("do");
    if (o && this.atEnd()) {
      this.open.splice(this.open.lastIndexOf(o), 1);
      const j = this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line);
      this.emit({ op: "jump", to: o.start }, t.line);
      this.patch(j, { to: this.ins.length } as Partial<Ins>);
      return;
    }
    // WHILE cond without DO: a loop like the others
    const jumpIdx = this.emit({ op: "jumpIfNot", cond, to: -1 }, t.line);
    this.open.push({ kind: "while", line: t.line, start, jumpIdx });
  }

  private callStatement(): void {
    const t = this.advance();
    const macro = this.expr();
    let comma = false;
    if (this.isOp(",")) {
      this.advance();
      comma = true;
    }
    const named: { name: string; value: Expr }[] = [];
    const positional: Expr[] = [];
    let all = false;
    if (this.isWord("PARAMETERS")) {
      this.advance();
      if (this.isWord("ALL")) {
        all = true;
        this.advance();
        if (this.isOp(",")) this.advance();
      }
      while (!this.isWord("RETURNED_PARAMETERS") && this.peek().t === "id" && this.isOp("=", 1)) {
        const name = this.advance().v.toUpperCase();
        this.advance();
        named.push({ name, value: this.expr() });
        if (!this.isOp(",")) break;
        this.advance();
      }
    } else if (comma || !(this.atEnd() || this.isWord("ELSE") || this.isWord("ENDIF") || this.isWord("RETURNED_PARAMETERS"))) {
      // the comma after the name may be left out: CALL "macro" x1, x2
      positional.push(...this.exprList());
    }
    const returned: LValue[] = [];
    if (this.isWord("RETURNED_PARAMETERS")) {
      this.advance();
      returned.push(this.lvalue());
      while (this.isOp(",")) {
        this.advance();
        returned.push(this.lvalue());
      }
    }
    this.emit({ op: "call", macro, all, named, positional, returned }, t.line);
  }

  /**
   * PARAMETERS name = value, ...: plain names set the part's parameters in one instruction. A target with
   * brackets or dots (PARAMETERS tallCabPos[n][1] = …) sets an element, which is an assignment.
   */
  private parametersStatement(): void {
    const t = this.advance();
    const items: { target: LValue; value: Expr }[] = [];
    do {
      if (items.length > 0) this.advance(); // the comma
      if (this.peek().t !== "id") this.fail("PARAMETERS expects name = value", t);
      const target = this.lvalue();
      this.expectOp("=");
      items.push({ target, value: this.expr() });
    } while (this.isOp(","));
    if (items.every((i) => i.target.path.length === 0)) {
      this.emit({ op: "parameters", items: items.map((i) => ({ name: i.target.name, value: i.value })) }, t.line);
      return;
    }
    for (const i of items) {
      if (i.target.path.length === 0) this.emit({ op: "parameters", items: [{ name: i.target.name, value: i.value }] }, t.line);
      else this.emit({ op: "assign", target: i.target, value: i.value }, t.line);
    }
  }

  private dimStatement(): void {
    const t = this.advance();
    const items: { name: string; dims: Expr[] }[] = [];
    do {
      if (items.length > 0) this.advance();
      if (this.peek().t !== "id") this.fail("DIM expects a name", t);
      const name = this.advance().v.toUpperCase();
      const dims: Expr[] = [];
      while (this.isOp("[")) {
        this.advance();
        if (this.isOp("]")) {
          // an empty bracket makes a dynamic dimension, written as a zero size
          dims.push({ k: "num", v: 0 });
        } else {
          dims.push(...this.exprList());
        }
        this.expectOp("]");
      }
      items.push({ name, dims });
    } while (this.isOp(","));
    this.emit({ op: "dim", items }, t.line);
  }

  private dictStatement(): void {
    const t = this.advance();
    const names: string[] = [];
    do {
      if (names.length > 0) this.advance();
      if (this.peek().t !== "id") this.fail("DICT expects a name", t);
      names.push(this.advance().v.toUpperCase());
    } while (this.isOp(","));
    this.emit({ op: "dict", names }, t.line);
  }

  /** NAME = expr, or LET NAME = expr: returns false, with nothing consumed, when no assignment follows. */
  private tryAssign(): boolean {
    if (this.peek().t !== "id") return false;
    const save = this.pos;
    const line = this.peek().line;
    try {
      const target = this.lvalue();
      if (this.isOp("=")) {
        this.advance();
        const value = this.expr();
        this.emit({ op: "assign", target, value }, line);
        return true;
      }
    } catch (e) {
      if (!(e instanceof GdlSyntaxError)) throw e;
    }
    this.pos = save;
    return false;
  }

  /**
   * PARAGRAPH name args, then up to ENDPARAGRAPH its contents: [SET] PEN, [SET] STYLE and [SET] MATERIAL,
   * which apply to the paragraph's text after them, and its text, a line of string expressions each. They
   * are emitted as commands of their own ("PARAGRAPH PEN", "PARAGRAPH TEXT"…), so a pen or style in a
   * paragraph doesn't change the part's own.
   */
  private paragraph(): void {
    const t = this.advance();
    this.emit({ op: "cmd", name: "PARAGRAPH", args: this.argList() }, t.line);
    for (;;) {
      while (this.peek().t === "nl" || this.peek().t === "colon") this.advance();
      const p = this.peek();
      if (p.t === "eof") this.fail("PARAGRAPH is never closed", t);
      if (p.t === "id") {
        const w = p.v.toUpperCase();
        if (w === "ENDPARAGRAPH") {
          this.advance();
          this.emit({ op: "cmd", name: "ENDPARAGRAPH", args: [] }, p.line);
          return;
        }
        const set = w === "SET" && this.peek(1).t === "id";
        const kw = set ? this.peek(1).v.toUpperCase() : w;
        if (kw === "PEN" || kw === "STYLE" || kw === "MATERIAL") {
          this.advance();
          if (set) this.advance();
          this.emit({ op: "cmd", name: `PARAGRAPH ${kw}`, args: this.argList() }, p.line);
          continue;
        }
      }
      const args = [this.expr()];
      for (;;) {
        if (this.isOp(",")) this.advance();
        else if (!this.startsExpr() || this.isWord("ENDPARAGRAPH")) break;
        args.push(this.expr());
      }
      this.emit({ op: "cmd", name: "PARAGRAPH TEXT", args }, p.line);
    }
  }

  /** A command: its name (one word, or SET/DEFINE with the word after, or DEL TOP) and its arguments. */
  private command(): void {
    const t = this.advance();
    let name = t.v.toUpperCase();
    if (TWO_WORD_HEADS.has(name) && this.peek().t === "id") name += " " + this.advance().v.toUpperCase();
    else if (name === "DEL" && this.isWord("TOP")) {
      this.advance();
      name = "DEL TOP";
    }
    this.emit({ op: "cmd", name, args: this.argList() }, t.line);
  }

  /**
   * Arguments up to the end of the statement: comma-separated, or side by side (DEFINE STYLE "s" "Arial", 2
   * has five arguments). Stops at a separator or a word that ends the statement.
   */
  private argList(): Expr[] {
    const args: Expr[] = [];
    if (this.atEnd() || this.stopsHere()) return args;
    for (;;) {
      args.push(this.expr());
      if (this.isOp(",")) {
        this.advance();
        continue;
      }
      if (this.startsExpr()) continue;
      break;
    }
    return args;
  }

  private exprList(): Expr[] {
    const empty = (): boolean => this.isOp(",") || this.isOp("]") || this.isOp(")");
    const list: Expr[] = [empty() ? { k: "str", v: "" } : this.expr()];
    while (this.isOp(",")) {
      this.advance();
      list.push(empty() ? { k: "str", v: "" } : this.expr());
    }
    return list;
  }

  private stopsHere(): boolean {
    const t = this.peek();
    return t.t === "id" && STOP_WORDS.has(t.v.toUpperCase());
  }

  private startsExpr(): boolean {
    const t = this.peek();
    if (t.t === "num" || t.t === "str") return true;
    if (t.t === "id") return !STOP_WORDS.has(t.v.toUpperCase());
    return t.t === "op" && t.v === "(";
  }

  // ---- expressions ----

  private expr(): Expr {
    return this.binary(0);
  }

  /** The binary levels, from the lowest (EXOR) to the highest (*, /, MOD). Power and unary operators sit below. */
  private binary(level: number): Expr {
    if (level >= BINARY_LEVELS.length) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const t = this.peek();
      if (t.t !== "op" || !BINARY_LEVELS[level].includes(t.v)) break;
      this.advance();
      const right = this.binary(level + 1);
      left = { k: "bin", op: BIN[t.v], a: left, b: right };
    }
    return left;
  }

  /**
   * ^ and ** bind tighter than * and / and than a sign, as in arithmetic (-x^2 is -(x^2)), and
   * associate to the right; the exponent may carry its own sign (2^-1).
   */
  private power(): Expr {
    const base = this.primary();
    if (this.isOp("^") || this.isOp("**")) {
      this.advance();
      return { k: "bin", op: "^", a: base, b: this.unary() };
    }
    return base;
  }

  private unary(): Expr {
    const t = this.peek();
    if (t.t === "op" && (t.v === "-" || t.v === "+")) {
      this.advance();
      return { k: "un", op: t.v, e: this.unary() };
    }
    if (t.t === "op" && t.v === "NOT") {
      this.advance();
      return { k: "un", op: "NOT", e: this.unary() };
    }
    return this.power();
  }

  private primary(): Expr {
    const t = this.peek();
    if (t.t === "num") {
      this.advance();
      return { k: "num", v: t.n };
    }
    if (t.t === "str") {
      this.advance();
      return { k: "str", v: t.v };
    }
    if (this.isOp("(")) {
      this.advance();
      const e = this.expr();
      this.expectOp(")");
      return e;
    }
    if (t.t === "id") {
      if (this.isOp("(", 1)) {
        this.advance();
        this.advance();
        const args: Expr[] = [];
        if (!this.isOp(")") && !this.isOp("]")) args.push(...this.exprList());
        this.expectClose();
        return { k: "fn", name: t.v.toUpperCase(), args };
      }
      return { k: "ref", ref: this.lvalue() };
    }
    this.fail(`expected a value but found ${this.describe(t)}`);
  }

  /** A variable, then any [index] or .key steps. */
  private lvalue(): LValue {
    const t = this.peek();
    if (t.t !== "id") this.fail(`expected a name but found ${this.describe(t)}`);
    this.advance();
    const path: Access[] = [];
    for (;;) {
      if (this.isOp("[")) {
        this.advance();
        const idx = this.exprList();
        this.expectClose();
        path.push({ idx });
      } else if (this.isOp(".") && this.peek(1).t === "id") {
        this.advance();
        path.push({ key: this.advance().v.toUpperCase() });
      } else {
        break;
      }
    }
    return { name: t.v.toUpperCase(), path };
  }
}

/** Compiles a GDL script to its flat instruction list. Throws GdlSyntaxError at the first text it cannot read. */
export function parse(text: string): Program {
  return new Parser(lex(text)).program();
}
