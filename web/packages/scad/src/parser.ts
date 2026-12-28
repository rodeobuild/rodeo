// OpenSCAD tokens into a syntax tree: the declarative layer (statements that build geometry) and the expressions.
// Recursive descent after SketchCraft's parser (MIT, see ../NOTICES.md), with a limit on nesting.

import { ScadError } from "./errors.ts";
import { lex, type Token } from "./lexer.ts";

export interface Param {
  readonly name: string;
  readonly value: Expr | null;
}
export interface Arg {
  /** null for a positional argument */
  readonly name: string | null;
  readonly value: Expr;
}
export type Binds = readonly (readonly [string, Expr])[];

export type Expr =
  | { readonly t: "lit"; readonly v: number | string | boolean | undefined }
  | { readonly t: "var"; readonly name: string }
  | { readonly t: "vec"; readonly items: readonly Expr[] }
  | { readonly t: "range"; readonly from: Expr; readonly step: Expr | null; readonly to: Expr }
  | { readonly t: "un"; readonly op: string; readonly x: Expr }
  | { readonly t: "bin"; readonly op: string; readonly a: Expr; readonly b: Expr }
  | { readonly t: "cond"; readonly c: Expr; readonly a: Expr; readonly b: Expr }
  | { readonly t: "index"; readonly on: Expr; readonly at: Expr }
  | { readonly t: "call"; readonly name: string; readonly args: readonly Arg[]; readonly line: number }
  | { readonly t: "apply"; readonly on: Expr; readonly args: readonly Arg[]; readonly line: number }
  | { readonly t: "let"; readonly binds: Binds; readonly body: Expr }
  | { readonly t: "lambda"; readonly params: readonly Param[]; readonly body: Expr }
  | { readonly t: "assert" | "echo"; readonly args: readonly Arg[]; readonly body: Expr; readonly line: number }
  // the generators of a list comprehension, which give any number of elements
  | { readonly t: "for"; readonly binds: Binds; readonly body: Expr }
  | { readonly t: "cfor"; readonly init: Binds; readonly c: Expr; readonly next: Binds; readonly body: Expr }
  | { readonly t: "iflist"; readonly c: Expr; readonly a: Expr; readonly b: Expr | null }
  | { readonly t: "letlist"; readonly binds: Binds; readonly body: Expr }
  | { readonly t: "each"; readonly x: Expr };

export type Stmt =
  | { readonly t: "assign"; readonly name: string; readonly value: Expr }
  | { readonly t: "function"; readonly name: string; readonly params: readonly Param[]; readonly body: Expr }
  | { readonly t: "module"; readonly name: string; readonly params: readonly Param[]; readonly body: readonly Stmt[] }
  | { readonly t: "call"; readonly name: string; readonly args: readonly Arg[]; readonly children: readonly Stmt[]; readonly line: number }
  | { readonly t: "if"; readonly c: Expr; readonly a: readonly Stmt[]; readonly b: readonly Stmt[] }
  | { readonly t: "for"; readonly binds: Binds; readonly body: readonly Stmt[]; readonly intersect: boolean; readonly line: number }
  | { readonly t: "cfor"; readonly init: Binds; readonly c: Expr; readonly next: Binds; readonly body: readonly Stmt[] }
  | { readonly t: "let"; readonly binds: Binds; readonly body: readonly Stmt[] }
  /** an include or use */
  | { readonly t: "file"; readonly what: string }
  /** `*` disable, `!` this alone, `#` highlight, `%` background */
  | { readonly t: "mod"; readonly mod: string; readonly s: Stmt }
  | { readonly t: "empty" };

const MAX_NESTING = 600;
/** binary operators, loosest first */
const LEVELS: readonly (readonly string[])[] = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/", "%"]];

export function parse(src: string): Stmt[] {
  const toks = lex(src);
  let pos = 0;
  let depth = 0;
  const peek = (ahead = 0): Token => toks[Math.min(pos + ahead, toks.length - 1)]!;
  const fail = (message: string): never => {
    // a missing ; or ) is reported where it belongs: after the token before it
    const at = message.startsWith("expected ';'") || message.startsWith("expected ')'") ? (toks[pos - 1] ?? peek()) : peek();
    throw new ScadError(message, at.line);
  };
  const is = (t: string): boolean => peek().t === t;
  const isWord = (w: string): boolean => peek().t === "id" && peek().text === w;
  const eat = (t: string): boolean => {
    if (!is(t)) return false;
    pos++;
    return true;
  };
  const expect = (t: string, what = `'${t}'`): void => {
    if (!eat(t)) fail(`expected ${what}`);
  };
  const ident = (): string => {
    if (!is("id")) fail("expected a name");
    return toks[pos++]!.text;
  };
  const deeper = <T>(f: () => T): T => {
    if (++depth > MAX_NESTING) fail("this nests too deeply");
    const out = f();
    depth--;
    return out;
  };

  // ---- statements ----
  const stmt = (): Stmt => deeper(statement);
  function statement(): Stmt {
    const tok = peek();
    if ("*!#%".includes(tok.t) && tok.t.length === 1) {
      pos++;
      return { t: "mod", mod: tok.t, s: stmt() };
    }
    if (eat(";")) return { t: "empty" };
    if (is("{")) return { t: "let", binds: [], body: block() };
    if (is("file")) {
      pos++;
      return { t: "file", what: tok.text };
    }
    if (!is("id")) fail("expected a statement");
    switch (tok.text) {
      case "module": {
        pos++;
        const name = ident();
        return { t: "module", name, params: params(), body: asBlock() };
      }
      case "function": {
        pos++;
        const name = ident();
        const p = params();
        expect("=", "'=' in a function");
        const body = expr();
        expect(";", "';' after a function");
        return { t: "function", name, params: p, body };
      }
      case "if": {
        pos++;
        expect("(");
        const c = expr();
        expect(")");
        const a = asBlock();
        if (!isWord("else")) return { t: "if", c, a, b: [] };
        pos++;
        return { t: "if", c, a, b: asBlock() };
      }
      case "for":
      case "intersection_for": {
        pos++;
        expect("(");
        const init = binds();
        if (eat(";")) {
          const c = expr();
          expect(";");
          const next = binds();
          expect(")");
          return { t: "cfor", init, c, next, body: asBlock() };
        }
        expect(")");
        return { t: "for", binds: init, body: asBlock(), intersect: tok.text === "intersection_for", line: tok.line };
      }
      case "let": {
        pos++;
        expect("(");
        const b = binds();
        expect(")");
        return { t: "let", binds: b, body: asBlock() };
      }
    }
    if (peek(1).t === "=") {
      pos += 2;
      const value = expr();
      expect(";", "';' after an assignment");
      return { t: "assign", name: tok.text, value };
    }
    pos++;
    if (!is("(")) fail(`expected '(' or '=' after ${tok.text}`);
    const a = args();
    // what follows a call: nothing, one statement, or a block
    if (eat(";")) return { t: "call", name: tok.text, args: a, children: [], line: tok.line };
    if (is("}") || is("end")) fail("expected ';'");
    // another statement on a later line is a forgotten ';' only when it is an assignment, which can't be a child
    if (is("id") && peek(1).t === "=") fail("expected ';'");
    return { t: "call", name: tok.text, args: a, children: asBlock(), line: tok.line };
  }
  function asBlock(): readonly Stmt[] {
    if (is("{")) return block();
    return [stmt()];
  }
  function block(): Stmt[] {
    expect("{");
    const out: Stmt[] = [];
    while (!eat("}")) {
      if (is("end")) fail("a '{' is never closed");
      out.push(stmt());
    }
    return out;
  }
  function binds(): Binds {
    const out: [string, Expr][] = [];
    while (!is(")") && !is(";")) {
      const name = ident();
      expect("=", "'=' after a name");
      out.push([name, expr()]);
      if (!eat(",")) break;
    }
    return out;
  }
  function params(): Param[] {
    expect("(");
    const out: Param[] = [];
    while (!eat(")")) {
      const name = ident();
      out.push({ name, value: eat("=") ? expr() : null });
      if (!eat(",")) {
        expect(")");
        break;
      }
    }
    return out;
  }
  function args(): Arg[] {
    expect("(");
    const out: Arg[] = [];
    while (!eat(")")) {
      let name: string | null = null;
      if (is("id") && peek(1).t === "=") {
        name = ident();
        pos++;
      }
      out.push({ name, value: expr() });
      if (!eat(",")) {
        expect(")");
        break;
      }
    }
    return out;
  }

  // ---- expressions ----
  const expr = (): Expr => deeper(ternary);
  function ternary(): Expr {
    const c = binary(0);
    if (!eat("?")) return c;
    const a = expr();
    expect(":", "':' in a ?: expression");
    return { t: "cond", c, a, b: expr() };
  }
  function binary(level: number): Expr {
    if (level === LEVELS.length) return unary();
    let e = binary(level + 1);
    while (LEVELS[level]!.includes(peek().t)) {
      const op = toks[pos++]!.t;
      e = { t: "bin", op, a: e, b: binary(level + 1) };
    }
    return e;
  }
  function unary(): Expr {
    if (is("-") || is("+") || is("!")) {
      const op = toks[pos++]!.t;
      return { t: "un", op, x: deeper(unary) };
    }
    const base = postfix();
    // ^ binds tighter than a sign in front and is right-associative
    return eat("^") ? { t: "bin", op: "^", a: base, b: deeper(unary) } : base;
  }
  function postfix(): Expr {
    let e = primary();
    for (;;) {
      const line = peek().line;
      if (eat("[")) {
        const at = expr();
        expect("]");
        e = { t: "index", on: e, at };
      } else if (eat(".")) {
        const i = "xyz".indexOf(ident());
        if (i < 0) fail("only .x, .y and .z name a part of a vector");
        e = { t: "index", on: e, at: { t: "lit", v: i } };
      } else if (is("(")) e = { t: "apply", on: e, args: args(), line };
      else return e;
    }
  }
  function primary(): Expr {
    const tok = peek();
    if (eat("num")) return { t: "lit", v: tok.num };
    if (eat("str")) return { t: "lit", v: tok.text };
    if (eat("(")) {
      const e = expr();
      expect(")");
      return e;
    }
    if (eat("[")) return bracket();
    if (!eat("id")) fail("expected a value");
    switch (tok.text) {
      case "true":
        return { t: "lit", v: true };
      case "false":
        return { t: "lit", v: false };
      case "undef":
        return { t: "lit", v: undefined };
      case "let": {
        expect("(");
        const b = binds();
        expect(")");
        return { t: "let", binds: b, body: expr() };
      }
      case "function": {
        const p = params();
        return { t: "lambda", params: p, body: expr() };
      }
      case "echo":
      case "assert": {
        const a = args();
        const more = !is(";") && !is(")") && !is("]") && !is(",") && !is(":");
        return { t: tok.text, args: a, body: more ? expr() : { t: "lit", v: undefined }, line: tok.line };
      }
    }
    return is("(") ? { t: "call", name: tok.text, args: args(), line: tok.line } : { t: "var", name: tok.text };
  }
  /** after `[`: a vector, a range, or a list built by comprehension */
  function bracket(): Expr {
    const items: Expr[] = [];
    while (!eat("]")) {
      items.push(element());
      if (items.length === 1 && eat(":")) {
        let step: Expr | null = null;
        let to = expr();
        if (eat(":")) [step, to] = [to, expr()];
        expect("]");
        return { t: "range", from: items[0]!, step, to };
      }
      if (!eat(",")) {
        expect("]");
        break;
      }
    }
    return { t: "vec", items };
  }
  const element = (): Expr => deeper(comprehension);
  function comprehension(): Expr {
    // a generator may be wrapped in parentheses
    if (is("(") && peek(1).t === "id" && ["for", "each", "if"].includes(peek(1).text)) {
      pos++;
      const e = element();
      expect(")");
      return e;
    }
    if (isWord("for")) {
      pos++;
      expect("(");
      const init = binds();
      if (eat(";")) {
        const c = expr();
        expect(";");
        const next = binds();
        expect(")");
        return { t: "cfor", init, c, next, body: element() };
      }
      expect(")");
      return { t: "for", binds: init, body: element() };
    }
    if (isWord("let")) {
      pos++;
      expect("(");
      const b = binds();
      expect(")");
      return { t: "letlist", binds: b, body: element() };
    }
    if (isWord("if")) {
      pos++;
      expect("(");
      const c = expr();
      expect(")");
      const a = element();
      if (!isWord("else")) return { t: "iflist", c, a, b: null };
      pos++;
      return { t: "iflist", c, a, b: element() };
    }
    if (isWord("each")) {
      pos++;
      return { t: "each", x: element() };
    }
    return expr();
  }

  const out: Stmt[] = [];
  while (!is("end")) out.push(stmt());
  return out;
}
