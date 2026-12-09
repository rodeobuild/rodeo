// The GDL lexer: script text to tokens. GDL is line-oriented, so the lexer keeps the newlines that end
// a statement and drops the ones that do not: a newline after a comma, an operator, an open bracket or a
// backslash continues the statement onto the next line, as the GDL reference describes.

import { GdlSyntaxError } from "./ast";

export type TokType = "num" | "str" | "id" | "op" | "nl" | "colon" | "eof";

export interface Tok {
  readonly t: TokType;
  /** the identifier as written (with any {n} suffix), the operator, the string's text, or the number's text */
  readonly v: string;
  readonly n: number;
  readonly line: number;
}

/** Operators that end a line without ending its statement: a newline after one continues the statement. */
const CONTINUING = new Set([",", "+", "-", "*", "/", "^", "**", "%", "=", "<>", "#", "<", ">", "<=", ">=", "&", "|", "@", "(", "["]);

/** Words that are operators in GDL, written as words. */
const WORD_OPS = new Set(["AND", "OR", "EXOR", "MOD", "NOT"]);

/** Closing quote for each opening quote character: the typographic quotes some parts use. */
const CLOSE_QUOTE: Record<string, string> = { '"': '"', "'": "'", "`": "`", "“": "”", "‘": "’" };

// Matched at a position (sticky), against the whole text: a window cut a literal or a unit short.
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const FRACTION = /\/(\d+)"/y;
const MIXED = /\s+(\d+)\/(\d+)"/y;
const INCHES = /-?(?:(\d+(?:\.\d*)?)(?:\s+(\d+)\/(\d+))?|(\d+)\/(\d+))"/y;
const VERSION = /\{\d+\}/y;
/** The match of a sticky pattern at index i (null when it does not match there). */
function at(re: RegExp, text: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(text);
}
const INCH = 0.0254;
const FOOT = 0.3048;
const IDENT_START = /[A-Za-z_]/;
const IDENT_CHAR = /[A-Za-z0-9_~]/;

export function lex(text: string): Tok[] {
  const toks: Tok[] = [];
  let line = 1;
  let i = 0;
  let depth = 0; // inside ( or [ a newline does not end the statement
  // after a backslash the statement goes on past any blank lines, up to the next token
  let joined = false;
  const n = text.length;

  const pushNl = (): void => {
    const p = toks[toks.length - 1];
    if (!p || p.t === "nl" || p.t === "colon") return;
    if (depth > 0 || joined) return;
    if (p.t === "op" && CONTINUING.has(p.v)) return;
    toks.push({ t: "nl", v: "\n", n: 0, line });
  };

  while (i < n) {
    const c = text[i];
    if (c !== "\n" && !/\s/.test(c) && c !== "!" && c !== "\\") joined = false;
    if (c === "\n") {
      pushNl();
      line++;
      i++;
      continue;
    }
    // any white space, including the non-breaking spaces some scripts carry, separates tokens
    if (c !== "\n" && /\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "!") {
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    if (c === "\\") {
      // A backslash at the end of a line joins it to the next one; a comment may follow it.
      let j = i + 1;
      while (j < n && (text[j] === " " || text[j] === "\t" || text[j] === "\r")) j++;
      if (j < n && text[j] === "!") while (j < n && text[j] !== "\n") j++;
      if (j < n && text[j] === "\n") {
        line++;
        joined = true;
        i = j + 1;
        continue;
      }
      if (j >= n) {
        i = j;
        continue;
      }
      throw new GdlSyntaxError(line, "a backslash that is not at the end of a line");
    }
    if (c in CLOSE_QUOTE) {
      const close = CLOSE_QUOTE[c];
      let j = i + 1;
      while (j < n && text[j] !== close && text[j] !== c && text[j] !== "\n") j++;
      if (j >= n || text[j] === "\n") throw new GdlSyntaxError(line, `unclosed string starting with ${c}`);
      toks.push({ t: "str", v: text.slice(i + 1, j), n: 0, line });
      i = j + 1;
      continue;
    }
    if (c === ":") {
      toks.push({ t: "colon", v: ":", n: 0, line });
      i++;
      continue;
    }
    if (/\d/.test(c) || (c === "." && /\d/.test(text[i + 1] ?? ""))) {
      const num = at(NUMBER, text, i);
      if (num) {
        // Scripts write lengths in inches with a quote mark, 1", the mixed 1 3/4" or a fraction 3/4"
        // (Graphisoft's own parts size knobs so: gz=1/4" is a quarter inch, not 1 over 4 inches): the
        // value is converted to metres, the unit GDL works in.
        let value = Number(num[0]);
        let len = num[0].length;
        // ... and feet with an apostrophe, 4': the same kind of length
        const mixed = at(MIXED, text, i + len);
        const fraction = /^\d+$/.test(num[0]) ? at(FRACTION, text, i + len) : null;
        let unit = 1;
        if (fraction && Number(fraction[1]) > 0) {
          value /= Number(fraction[1]);
          len += fraction[0].length;
          unit = INCH;
        } else if (mixed) {
          value += Number(mixed[1]) / Number(mixed[2]);
          len += mixed[0].length;
          unit = INCH;
        } else if (text[i + len] === '"') {
          len += 1;
          unit = INCH;
        } else if (text[i + len] === "'") {
          len += 1;
          unit = FOOT;
          // feet and inches in one length, as Archicad writes them in imperial scripts: 1'-6", 0'-7.3272", 1'-6 1/2",
          // 2'-3/4" or 1'6" (the dash joins them; it is not a minus: 0'-7.3272" is 7.3272 inches, Apple's iMac stand)
          const inches = at(INCHES, text, i + len);
          if (inches) {
            const v = inches[1] !== undefined ? Number(inches[1]) + (inches[2] ? Number(inches[2]) / Number(inches[3]) : 0) : Number(inches[4]) / Number(inches[5]);
            if (Number.isFinite(v)) {
              value += (v * INCH) / FOOT;
              len += inches[0].length;
            }
          }
        }
        if (unit === 1) {
          toks.push({ t: "num", v: num[0], n: value, line });
          i += len;
          continue;
        }
        toks.push({ t: "num", v: text.slice(i, i + len), n: value * unit, line });
        i += len;
        joined = false;
        continue;
      }
    }
    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < n && IDENT_CHAR.test(text[j])) j++;
      // a version suffix such as PRISM_{2} or CUTPLANE{3} is part of the name
      const suffix = at(VERSION, text, j);
      if (suffix) j += suffix[0].length;
      const word = text.slice(i, j);
      if (WORD_OPS.has(word.toUpperCase())) toks.push({ t: "op", v: word.toUpperCase(), n: 0, line });
      else toks.push({ t: "id", v: word, n: 0, line });
      i = j;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (two === "**" || two === "<>" || two === "<=" || two === ">=") {
      toks.push({ t: "op", v: two, n: 0, line });
      i += 2;
      continue;
    }
    if ("+-*/^%=<>#&|@,.[](){}".includes(c)) {
      if (c === "(" || c === "[") depth++;
      if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
      toks.push({ t: "op", v: c, n: 0, line });
      i++;
      continue;
    }
    throw new GdlSyntaxError(line, `unexpected character ${JSON.stringify(c)}`);
  }
  pushNl();
  toks.push({ t: "eof", v: "", n: 0, line });
  return toks;
}
