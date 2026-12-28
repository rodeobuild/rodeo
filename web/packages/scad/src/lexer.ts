// OpenSCAD source as tokens, each with the line it starts on. After SketchCraft's lexer (MIT, see ../NOTICES.md).

import { ScadError } from "./errors.ts";

export interface Token {
  /** "num", "str", "id", "file" (an include or use, `text` its path), "end", or the punctuation itself */
  readonly t: string;
  readonly text: string;
  readonly num: number;
  readonly line: number;
}

const PUNCT = new Set("()[]{};,:.=+-*/%^!#<>?");
const PAIRS = new Set(["<=", ">=", "==", "!=", "&&", "||"]);
const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", n: "\n", t: "\t", r: "\r" };

export function lex(src: string): Token[] {
  const out: Token[] = [];
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;
  const add = (t: string, text: string, num = 0, at = line): void => void out.push({ t, text, num, line: at });
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\n") {
      line++;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (c === "/" && src[i + 1] === "/") while (i < src.length && src[i] !== "\n") i++;
    else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) throw new ScadError("a /* comment is never closed", line);
      for (; i < end + 2; i++) if (src[i] === "\n") line++;
    } else if (c === '"') {
      const start = line;
      let s = "";
      for (i++; ; i++) {
        const d = src[i];
        if (d === undefined) throw new ScadError("a string is never closed", start);
        if (d === '"') break;
        if (d === "\n") line++;
        if (d !== "\\") {
          s += d;
          continue;
        }
        const e = src[++i] ?? "";
        const hex = e === "x" ? 2 : e === "u" ? 4 : e === "U" ? 6 : 0;
        const code = hex ? parseInt(src.slice(i + 1, i + 1 + hex), 16) : NaN;
        if (hex && code <= 0x10ffff) {
          s += String.fromCodePoint(code);
          i += hex;
        } else s += ESCAPES[e] ?? "\\" + e;
      }
      i++;
      add("str", s, 0, start);
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i, i + 400))!;
      add("num", m[0], Number(m[0]));
      i += m[0].length;
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /\w/.test(src[j]!)) j++;
      const word = src.slice(i, j);
      i = j;
      if (word === "include" || word === "use") {
        const m = /^[ \t\r\n]*<([^>\n]*)>/.exec(src.slice(i, i + 2000));
        if (m) {
          add("file", `${word} <${m[1]}>`);
          line += m[0].split("\n").length - 1;
          i += m[0].length;
          continue;
        }
      }
      add("id", word);
    } else if (PAIRS.has(src.slice(i, i + 2))) {
      add(src.slice(i, i + 2), "");
      i += 2;
    } else if (PUNCT.has(c)) {
      add(c, "");
      i++;
    } else throw new ScadError(`'${c}' has no meaning here`, line);
  }
  add("end", "");
  return out;
}
