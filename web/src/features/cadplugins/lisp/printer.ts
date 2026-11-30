// princ and prin1, printed the way AutoCAD prints AutoLISP values.

import {
  CatchAllError,
  Cons,
  Ename,
  FileDesc,
  PickSet,
  SafeArray,
  Subr,
  Sym,
  Usubr,
  Variant,
  VlaObject,
  type Val,
} from "./types.ts";

/**
 * A real with up to six significant digits. It always has a decimal point or an exponent:
 * 0.5, 0.333333, 123457.0, 1.0e+20, 1.23457e+06.
 */
export function formatReal(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return "0.0";
  const [mant, expText] = x.toExponential(5).split("e");
  const ex = Number(expText);
  if (ex < -4 || ex >= 6) {
    let m = mant.replace(/0+$/, "");
    if (m.endsWith(".")) m += "0";
    const digits = String(Math.abs(ex)).padStart(2, "0");
    return `${m}e${ex < 0 ? "-" : "+"}${digits}`;
  }
  let f = x.toFixed(Math.max(0, 5 - ex));
  if (f.includes(".")) {
    f = f.replace(/0+$/, "");
    if (f.endsWith(".")) f += "0";
  } else {
    f += ".0";
  }
  return f;
}

function fnv(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Twelve stable hex digits for an entity name. */
function enameHex(id: string): string {
  return fnv(id, 0x811c9dc5).toString(16).padStart(8, "0") + (fnv(id, 0x9e3779b9) & 0xffff).toString(16).padStart(4, "0");
}

function quoteString(s: string): string {
  let out = '"';
  for (const ch of s) {
    switch (ch) {
      case "\\":
        out += "\\\\";
        break;
      case '"':
        out += '\\"';
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      case "\x1b":
        out += "\\e";
        break;
      default:
        out += ch;
    }
  }
  return out + '"';
}

function render(v: Val, quoted: boolean): string {
  if (v === null) return "nil";
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") return formatReal(v);
  if (typeof v === "string") return quoted ? quoteString(v) : v;
  if (v instanceof Sym) return v.name;
  if (v instanceof Cons) {
    let out = "(";
    let cur: Val = v;
    let first = true;
    while (cur instanceof Cons) {
      if (!first) out += " ";
      out += render(cur.car, quoted);
      first = false;
      cur = cur.cdr;
    }
    if (cur !== null) out += ` . ${render(cur, quoted)}`;
    return out + ")";
  }
  if (v instanceof Subr) return `#<SUBR @0000 ${v.name}>`;
  if (v instanceof Usubr) return `#<USUBR @0000 ${v.name}>`;
  if (v instanceof Ename) return `<Entity name: ${enameHex(v.id)}>`;
  if (v instanceof PickSet) return `<Selection set: ${fnv(v.ids.join(","), 0x811c9dc5).toString(16)}>`;
  if (v instanceof FileDesc) return `#<file "${v.name}">`;
  if (v instanceof VlaObject) return `#<VLA-OBJECT ${v.kind} 0000>`;
  if (v instanceof Variant) return `#<variant ${v.vt} ${render(v.value, true)}>`;
  if (v instanceof SafeArray) return `#<safearray ${v.vt} ${v.items.length}>`;
  if (v instanceof CatchAllError) return `#<VLA-ERROR ${quoteString(v.message)}>`;
  return "#<unknown>";
}

/** The text princ prints for a value: strings bare. */
export function princ(v: Val): string {
  return render(v, false);
}

/** The text prin1 prints for a value: strings quoted with escapes. */
export function prin1(v: Val): string {
  return render(v, true);
}
