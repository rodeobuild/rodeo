// The AutoLISP reader: text to values. read() reads a whole file; readOne() reads the first form (the read function).

import { LispError, fromArray, list, sym, type Val } from "./types.ts";

const QUOTE = sym("QUOTE");
const INT_MIN = -2147483648n;
const INT_MAX = 2147483647n;
const INT_RE = /^[+-]?\d+$/;
const REAL_RE = /^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/;

function isDelim(c: string | undefined): boolean {
  return c === undefined || /[\s()";']/.test(c);
}

class Reader {
  readonly src: string;
  pos = 0;
  line = 1;

  constructor(src: string) {
    this.src = src;
  }

  /** Skips blank space and comments, counting lines. */
  skipSpace(): void {
    const src = this.src;
    for (;;) {
      const c = src[this.pos];
      if (c === undefined) return;
      if (c === "\n") {
        this.line++;
        this.pos++;
      } else if (/\s/.test(c)) {
        this.pos++;
      } else if (c === ";" && src[this.pos + 1] === "|") {
        const end = src.indexOf("|;", this.pos + 2);
        if (end < 0) throw new LispError("malformed list on input", this.line);
        for (let i = this.pos; i < end; i++) if (src[i] === "\n") this.line++;
        this.pos = end + 2;
      } else if (c === ";") {
        while (this.pos < src.length && src[this.pos] !== "\n") this.pos++;
      } else {
        return;
      }
    }
  }

  readForm(): Val {
    this.skipSpace();
    const c = this.src[this.pos];
    if (c === undefined) throw new LispError("malformed list on input", this.line);
    if (c === "(") {
      this.pos++;
      return this.readList();
    }
    if (c === ")") throw new LispError("syntax error", this.line);
    if (c === "'") {
      this.pos++;
      return list(QUOTE, this.readForm());
    }
    if (c === '"') return this.readString();
    return this.readAtom();
  }

  readList(): Val {
    const startLine = this.line;
    const items: Val[] = [];
    let tail: Val = null;
    for (;;) {
      this.skipSpace();
      const c = this.src[this.pos];
      if (c === undefined) throw new LispError("malformed list on input", startLine);
      if (c === ")") {
        this.pos++;
        break;
      }
      if (c === "." && isDelim(this.src[this.pos + 1])) {
        this.pos++;
        if (items.length === 0) throw new LispError("syntax error", this.line);
        tail = this.readForm();
        this.skipSpace();
        const close = this.src[this.pos];
        if (close === undefined) throw new LispError("malformed list on input", startLine);
        if (close !== ")") throw new LispError("syntax error", this.line);
        this.pos++;
        break;
      }
      items.push(this.readForm());
    }
    return fromArray(items, tail);
  }

  readString(): string {
    const startLine = this.line;
    const src = this.src;
    this.pos++;
    let out = "";
    for (;;) {
      const ch = src[this.pos++];
      if (ch === undefined) throw new LispError("malformed list on input", startLine);
      if (ch === '"') break;
      if (ch === "\n") this.line++;
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      const n = src[this.pos++];
      if (n === undefined) throw new LispError("malformed list on input", startLine);
      switch (n) {
        case "\\":
        case '"':
          out += n;
          break;
        case "n":
          out += "\n";
          break;
        case "r":
          out += "\r";
          break;
        case "t":
          out += "\t";
          break;
        case "e":
          out += "\x1b";
          break;
        case "\n":
          this.line++;
          break;
        default:
          if (n >= "0" && n <= "7") {
            let digits = n;
            while (digits.length < 3 && src[this.pos] !== undefined && src[this.pos] >= "0" && src[this.pos] <= "7") {
              digits += src[this.pos++];
            }
            out += String.fromCharCode(parseInt(digits, 8));
          } else {
            out += n;
          }
      }
    }
    return out;
  }

  readAtom(): Val {
    const start = this.pos;
    while (this.pos < this.src.length && !isDelim(this.src[this.pos])) this.pos++;
    if (this.pos === start) {
      // Only a quote or a string delimiter can reach here empty; skip it so the caller does not loop.
      this.pos++;
      throw new LispError("syntax error", this.line);
    }
    return parseAtom(this.src.slice(start, this.pos));
  }
}

/** The value of one token that is not a list, string or quote. */
function parseAtom(tok: string): Val {
  if (INT_RE.test(tok)) {
    const n = BigInt(tok.replace(/^\+/, ""));
    if (n >= INT_MIN && n <= INT_MAX) return n;
    return Number(tok);
  }
  if (REAL_RE.test(tok) && (tok.includes(".") || /[eE]/.test(tok))) return Number(tok);
  if (tok.toUpperCase() === "NIL") return null;
  return sym(tok);
}

/** Reads a whole text. Each top-level form comes with the line it starts on. */
export function read(text: string): { forms: Val[]; lines: number[] } {
  const r = new Reader(text);
  const forms: Val[] = [];
  const lines: number[] = [];
  for (;;) {
    r.skipSpace();
    if (r.pos >= text.length) break;
    if (text[r.pos] === ")") throw new LispError("extra right paren on input", r.line);
    const line = r.line;
    forms.push(r.readForm());
    lines.push(line);
  }
  return { forms, lines };
}

/** Reads the first form of a text, or returns nil when the text is blank. */
export function readOne(text: string): Val {
  const r = new Reader(text);
  r.skipSpace();
  if (r.pos >= text.length) return null;
  return r.readForm();
}
