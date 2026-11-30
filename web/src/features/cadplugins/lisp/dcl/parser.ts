// Dialog Control Language text as a tree. Pure TypeScript: no DOM, runs under Node.
//
// A file holds named definitions, `name : kind { attributes and child tiles }`, where kind is a tile
// type (dialog, edit_box, row, …) or a name defined earlier (a prototype: the new tile takes its
// attributes and children, then its own). Inside a tile a child is `: kind { … }` (anonymous),
// `name : kind { … }` (named, also kept as a prototype), or `name;` (a reference to a prototype).
// `@include "file.dcl"` at the top level brings in another file's definitions.
//
// Errors are DclError (an Error with the line number in its message and in `line`). Attributes the
// tile types do not know are kept as written and are not errors: the model reads only what it knows.

/** A parse or resolve error: the message starts "line N:". */
export class DclError extends Error {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.name = "DclError";
    this.line = line;
  }
}

/** An attribute value as written: a quoted string (escapes done), a number (kept as written too), or a reserved word. */
export type DclValue =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "number"; readonly value: number; readonly text: string }
  | { readonly kind: "word"; readonly word: string };

/** The value as the file wrote it: a string's text, a number's digits, a word. */
export function valueText(v: DclValue): string {
  if (v.kind === "word") return v.word;
  return v.text;
}

/** Is the value a true flag: the word true, a non-zero number, or the text "1" or "true". */
export function valueFlag(v: DclValue | undefined): boolean {
  if (v === undefined) return false;
  if (v.kind === "word") return v.word === "true";
  if (v.kind === "number") return v.value !== 0;
  return v.text === "1" || v.text === "true";
}

export interface DclAttr {
  readonly name: string;
  readonly value: DclValue;
  readonly line: number;
}

/** A tile written out in the file: its base is a tile type or a prototype's name. */
export interface DclDef {
  readonly kind: "def";
  readonly name?: string;
  readonly base: string;
  readonly attrs: readonly DclAttr[];
  readonly children: readonly DclChild[];
  readonly line: number;
}

/** `name;` inside a tile: the prototype named. */
export interface DclRef {
  readonly kind: "ref";
  readonly name: string;
  readonly line: number;
}

export type DclChild = DclDef | DclRef;

/** A parsed file: every named definition (top level, and named children kept as prototypes), and the top-level names in order. */
export interface DclFile {
  readonly defs: ReadonlyMap<string, DclDef>;
  readonly order: readonly string[];
}

/** A tile with its prototype applied: the type, the attributes it ends with, and its children likewise. */
export interface Tile {
  readonly type: string;
  readonly name?: string;
  readonly attrs: ReadonlyMap<string, DclValue>;
  readonly children: readonly Tile[];
  readonly line: number;
}

/** The tile types the dialog code draws itself. Anything else must be defined in a file (base.dcl or the program's own). */
export const PRIMITIVE_KINDS: ReadonlySet<string> = new Set([
  "dialog",
  "row",
  "column",
  "boxed_row",
  "boxed_column",
  "radio_row",
  "radio_column",
  "boxed_radio_row",
  "boxed_radio_column",
  "text",
  "text_part",
  "paragraph",
  "concatenation",
  "edit_box",
  "button",
  "image_button",
  "image",
  "radio_button",
  "popup_list",
  "list_box",
  "toggle",
  "slider",
  "spacer",
]);

export interface ParseOptions {
  /** The text of a file named by @include, or null when there is none. */
  readonly include?: (name: string) => string | null;
  /** Definitions every file starts with (the predefined tiles, see base.ts). */
  readonly base?: DclFile;
}

type TokKind = "ident" | "string" | "number" | "punct";

interface Tok {
  readonly kind: TokKind;
  readonly text: string;
  readonly value: string | number;
  readonly line: number;
}

function describe(t: Tok | undefined): string {
  if (t === undefined) return "the end of the file";
  if (t.kind === "string") return "a string";
  if (t.kind === "number") return `the number ${t.text}`;
  return `"${t.text}"`;
}

function lex(text: string): Tok[] {
  const out: Tok[] = [];
  let line = 1;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const start = line;
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new DclError(start, "a /* comment is never closed");
      for (let k = i; k < end; k++) if (text[k] === "\n") line++;
      i = end + 2;
      continue;
    }
    if (c === '"') {
      const start = line;
      let s = "";
      i++;
      for (;;) {
        if (i >= n) throw new DclError(start, "a string is never closed");
        const d = text[i];
        if (d === '"') {
          i++;
          break;
        }
        if (d === "\\" && i + 1 < n) {
          const e = text[i + 1];
          s += e === "n" ? "\n" : e === "t" ? "\t" : e;
          if (e === "\n") line++;
          i += 2;
          continue;
        }
        if (d === "\n") line++;
        s += d;
        i++;
      }
      out.push({ kind: "string", text: s, value: s, line: start });
      continue;
    }
    if ((c >= "0" && c <= "9") || (c === "-" && text[i + 1] >= "0" && text[i + 1] <= "9")) {
      const m = /^-?\d+(\.\d+)?/.exec(text.slice(i, i + 40));
      const word = m ? m[0] : c;
      out.push({ kind: "number", text: word, value: Number(word), line });
      i += word.length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(text[j])) j++;
      const word = text.slice(i, j);
      out.push({ kind: "ident", text: word, value: word, line });
      i = j;
      continue;
    }
    if (":;{}=@".includes(c)) {
      out.push({ kind: "punct", text: c, value: c, line });
      i++;
      continue;
    }
    throw new DclError(line, `unexpected character "${c}"`);
  }
  return out;
}

const MAX_INCLUDE_DEPTH = 16;

class Parser {
  private i = 0;
  private readonly defs: Map<string, DclDef>;
  private readonly order: string[];

  constructor(
    private readonly toks: Tok[],
    private readonly opts: ParseOptions,
    defs: Map<string, DclDef>,
    order: string[],
    private readonly depth: number,
  ) {
    this.defs = defs;
    this.order = order;
  }

  private peek(o = 0): Tok | undefined {
    return this.toks[this.i + o];
  }

  private isPunct(t: Tok | undefined, p: string): boolean {
    return t !== undefined && t.kind === "punct" && t.text === p;
  }

  private line(): number {
    const t = this.peek() ?? this.toks[this.toks.length - 1];
    return t ? t.line : 1;
  }

  private take(): Tok {
    const t = this.toks[this.i];
    if (t === undefined) throw new DclError(this.line(), "the file ends too soon");
    this.i++;
    return t;
  }

  private expectPunct(p: string, after: string): void {
    const t = this.peek();
    if (!this.isPunct(t, p)) throw new DclError(t?.line ?? this.line(), `expected "${p}" ${after}, found ${describe(t)}`);
    this.i++;
  }

  private expectIdent(what: string): Tok {
    const t = this.peek();
    if (t === undefined || t.kind !== "ident") throw new DclError(t?.line ?? this.line(), `expected ${what}, found ${describe(t)}`);
    this.i++;
    return t;
  }

  /** The whole file: definitions and @include lines. */
  parseFile(): void {
    while (this.peek() !== undefined) {
      const t = this.peek() as Tok;
      if (this.isPunct(t, "@")) {
        this.parseInclude();
        continue;
      }
      if (t.kind !== "ident") throw new DclError(t.line, `expected a tile definition such as "name : dialog { … }", found ${describe(t)}`);
      const name = this.take();
      this.expectPunct(":", `after "${name.text}"`);
      const kind = this.expectIdent(`a tile type after "${name.text} :"`);
      this.expectPunct("{", `after "${kind.text}"`);
      const def = this.parseDef(name.text, kind.text, name.line);
      if (!this.order.includes(name.text)) this.order.push(name.text);
      this.defs.set(name.text, def);
    }
  }

  private parseInclude(): void {
    const at = this.take();
    const word = this.expectIdent('"include" after "@"');
    if (word.text !== "include") throw new DclError(at.line, `unknown directive "@${word.text}"`);
    const str = this.peek();
    if (str === undefined || str.kind !== "string") throw new DclError(str?.line ?? at.line, `expected a file name in quotes after "@include", found ${describe(str)}`);
    this.i++;
    if (this.isPunct(this.peek(), ";")) this.i++;
    if (this.opts.include === undefined) throw new DclError(at.line, "@include is not available here");
    if (this.depth >= MAX_INCLUDE_DEPTH) throw new DclError(at.line, "@include files nest too deeply");
    const text = this.opts.include(str.text);
    if (text === null) throw new DclError(at.line, `cannot find the included file "${str.text}"`);
    const sub = new Parser(lex(text), this.opts, this.defs, this.order, this.depth + 1);
    sub.parseFile();
  }

  /** The body of a tile, after its "{", up to and including its "}". */
  private parseDef(name: string | undefined, base: string, line: number): DclDef {
    const attrs: DclAttr[] = [];
    const children: DclChild[] = [];
    for (;;) {
      const t = this.peek();
      if (t === undefined) throw new DclError(line, `the tile "${name ?? base}" is never closed`);
      if (this.isPunct(t, "}")) {
        this.i++;
        break;
      }
      if (this.isPunct(t, ":")) {
        this.i++;
        const kind = this.expectIdent("a tile type after ':'");
        this.expectPunct("{", `after "${kind.text}"`);
        children.push(this.parseDef(undefined, kind.text, kind.line));
        continue;
      }
      if (t.kind !== "ident") throw new DclError(t.line, `expected an attribute, a tile or "}", found ${describe(t)}`);
      const next = this.peek(1);
      if (this.isPunct(next, "=")) {
        this.i += 2;
        const value = this.parseValue(t.text);
        this.expectPunct(";", `after the value of "${t.text}"`);
        attrs.push({ name: t.text, value, line: t.line });
        continue;
      }
      if (this.isPunct(next, ";")) {
        this.i += 2;
        children.push({ kind: "ref", name: t.text, line: t.line });
        continue;
      }
      if (this.isPunct(next, ":")) {
        this.i += 2;
        const kind = this.expectIdent(`a tile type after "${t.text} :"`);
        this.expectPunct("{", `after "${kind.text}"`);
        const def = this.parseDef(t.text, kind.text, t.line);
        this.defs.set(t.text, def);
        children.push(def);
        continue;
      }
      throw new DclError(t.line, `expected "=", ";" or ":" after "${t.text}", found ${describe(next)}`);
    }
    return { kind: "def", name, base, attrs, children, line };
  }

  private parseValue(attr: string): DclValue {
    const t = this.peek();
    if (t === undefined) throw new DclError(this.line(), `expected a value for "${attr}"`);
    if (t.kind === "string") {
      this.i++;
      return { kind: "text", text: t.text };
    }
    if (t.kind === "number") {
      this.i++;
      return { kind: "number", value: t.value as number, text: t.text };
    }
    if (t.kind === "ident") {
      this.i++;
      return { kind: "word", word: t.text };
    }
    throw new DclError(t.line, `expected a value for "${attr}", found ${describe(t)}`);
  }
}

/** Parses DCL text. Throws DclError on bad syntax. */
export function parseDcl(text: string, opts: ParseOptions = {}): DclFile {
  const defs = new Map<string, DclDef>(opts.base ? opts.base.defs : []);
  const order: string[] = [];
  new Parser(lex(text), opts, defs, order, 0).parseFile();
  return { defs, order };
}

/**
 * A named definition with its prototype applied. `stack` holds the names being expanded, so a
 * tile that inherits or refers to itself is an error and not a loop.
 */
function expand(file: DclFile, def: DclDef, stack: readonly string[]): Tile {
  const here = def.name !== undefined ? [...stack, def.name] : [...stack];
  let type: string;
  const attrs = new Map<string, DclValue>();
  const children: Tile[] = [];
  if (PRIMITIVE_KINDS.has(def.base) && !file.defs.has(def.base)) {
    type = def.base;
  } else {
    const proto = file.defs.get(def.base);
    if (proto === undefined) throw new DclError(def.line, `"${def.base}" is not a tile type or a defined tile`);
    if (here.includes(def.base)) throw new DclError(def.line, `"${def.base}" is defined in terms of itself`);
    const base = expand(file, proto, here);
    type = base.type;
    for (const [k, v] of base.attrs) attrs.set(k, v);
    children.push(...base.children);
  }
  for (const a of def.attrs) attrs.set(a.name, a.value);
  for (const c of def.children) {
    if (c.kind === "ref") {
      const target = file.defs.get(c.name);
      if (target === undefined) throw new DclError(c.line, `no tile named "${c.name}" has been defined`);
      if (here.includes(c.name)) throw new DclError(c.line, `"${c.name}" contains itself`);
      children.push(expand(file, target, here));
    } else {
      children.push(expand(file, c, here));
    }
  }
  return { type, name: def.name, attrs, children, line: def.line };
}

/** The tile a named top-level definition makes (its prototype applied). Throws DclError when it is not defined or is wrong. */
export function resolveTile(file: DclFile, name: string): Tile {
  const def = file.defs.get(name);
  if (def === undefined) throw new DclError(0, `no tile named "${name}" has been defined`);
  return expand(file, def, []);
}

/** Every top-level definition of a file, resolved: the check a file passes before it is loaded. */
export function resolveAll(file: DclFile): Map<string, Tile> {
  const out = new Map<string, Tile>();
  for (const name of file.order) out.set(name, resolveTile(file, name));
  return out;
}
