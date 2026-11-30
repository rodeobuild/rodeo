// Strings: joining, cutting, searching and trimming; text to number and number to text (atoi, atof, rtos, angtos,
// distof, angtof, cvunit); wcmatch's pattern language. Strings are counted in UTF-16 code units.

import { LispError, T, checkArgs, int, num, str, type Val } from "../types.ts";
import { prin1, princ } from "../printer.ts";
import { sysvar } from "../host.ts";
import type { Interp } from "../eval.ts";

/** Wraps an INT to 32 bits. */
const wrap = (x: bigint): bigint => BigInt.asIntN(32, x);

/** AutoCAD keeps LUPREC, AUPREC and the other precisions between 0 and 8. */
const MAX_PREC = 8;

function clampPrec(p: number): number {
  return Math.min(MAX_PREC, Math.max(0, Math.trunc(p)));
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** A system variable's number, or the fallback when it is missing or not a number. */
function sysNum(it: Interp, name: string, fallback: number): number {
  const v = sysvar(it, name, null);
  return typeof v === "bigint" || typeof v === "number" ? Number(v) : fallback;
}

/** DIMZIN bit 8 (value 8) suppresses trailing zeros. */
function suppressTrailing(it: Interp): boolean {
  return (Math.trunc(sysNum(it, "DIMZIN", 0)) & 8) !== 0;
}

/** Removes trailing zeros after a decimal point, and the point when nothing follows it. */
function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** A non-negative whole number `total` read as itself divided by 10^p, with p decimal places. */
function scaledDecimal(total: number, p: number, trim: boolean): string {
  const k = 10 ** p;
  const whole = Math.floor(total / k);
  if (p === 0) return String(whole);
  let frac = String(total - whole * k).padStart(p, "0");
  if (trim) frac = frac.replace(/0+$/, "");
  return frac === "" ? String(whole) : `${whole}.${frac}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Number to text: rtos (length) and angtos (angle). Lengths are in drawing units; modes as AutoCAD numbers them.

/** The text rtos gives: mode 1 scientific, 2 decimal, 3 feet and inches (decimal inches), 4 architectural, 5 fractional. */
export function rtosText(x: number, mode: number, p: number, trim: boolean): string {
  const neg = x < 0;
  const abs = Math.abs(x);
  switch (mode) {
    case 1: {
      const [mant, ex] = abs.toExponential(p).split("e");
      const e = Number(ex);
      const m = trim ? trimZeros(mant) : mant;
      return `${neg ? "-" : ""}${m}E${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
    }
    case 2: {
      const total = Math.round(abs * 10 ** p);
      return (neg && total > 0 ? "-" : "") + scaledDecimal(total, p, trim);
    }
    case 3: {
      const k = 10 ** p;
      const total = Math.round(abs * k);
      const sign = neg && total > 0 ? "-" : "";
      const feet = Math.floor(total / (12 * k));
      const rem = total - feet * 12 * k;
      return `${sign}${feet}'-${scaledDecimal(rem, p, trim)}"`;
    }
    case 4: {
      const d = 2 ** p;
      const total = Math.round(abs * d);
      const sign = neg && total > 0 ? "-" : "";
      const feet = Math.floor(total / (12 * d));
      const rem = total - feet * 12 * d;
      const inches = Math.floor(rem / d);
      const top = rem - inches * d;
      if (top === 0) return `${sign}${feet}'-${inches}"`;
      const g = gcd(top, d);
      return `${sign}${feet}'-${inches} ${top / g}/${d / g}"`;
    }
    case 5: {
      const d = 2 ** p;
      const total = Math.round(abs * d);
      const sign = neg && total > 0 ? "-" : "";
      const whole = Math.floor(total / d);
      const top = total - whole * d;
      if (top === 0) return `${sign}${whole}`;
      const g = gcd(top, d);
      const frac = `${top / g}/${d / g}`;
      return whole === 0 ? `${sign}${frac}` : `${sign}${whole} ${frac}`;
    }
    default:
      throw new LispError(`rtos: mode ${mode} is not 1 to 5`);
  }
}

/** Degrees, minutes and seconds for an angle in [0, 360): 45d30'0", with p places on the seconds. */
function dmsText(deg: number, p: number, trim: boolean): string {
  const k = 10 ** p;
  const total = Math.round(deg * 3600 * k) % (1296000 * k);
  const d = Math.floor(total / (3600 * k));
  const rem = total - d * 3600 * k;
  const m = Math.floor(rem / (60 * k));
  const secs = scaledDecimal(rem - m * 60 * k, p, trim);
  return `${d}d${m}'${secs}"`;
}

/** The text angtos gives. The angle is in radians; ANGBASE and ANGDIR move the zero and the direction. */
export function angtosText(it: Interp, rad: number, mode: number, p: number, trim: boolean): string {
  if (mode < 0 || mode > 4) throw new LispError(`angtos: mode ${mode} is not 0 to 4`);
  const base = sysNum(it, "ANGBASE", 0);
  const clockwise = sysNum(it, "ANGDIR", 0) === 1;
  let a = rad - base;
  if (clockwise) a = -a;
  // Normalised to [0, 2pi), with the rounding noise of the division taken out.
  const full = 2 * Math.PI;
  a = ((a % full) + full) % full;
  let deg = (a * 180) / Math.PI;
  deg = Math.round(deg * 1e9) / 1e9;
  if (deg >= 360) deg = 0;
  const k = 10 ** p;
  switch (mode) {
    case 0:
      return scaledDecimal(Math.round(deg * k), p, trim);
    case 1:
      return dmsText(deg, p, trim);
    case 2: {
      const grads = (deg * 400) / 360;
      return `${scaledDecimal(Math.round((grads % 400) * k), p, trim)}g`;
    }
    case 3:
      return `${scaledDecimal(Math.round(a * k), p, trim)}r`;
    default: {
      // Surveyor's bearing: north or south, the angle from it, then east or west.
      let ns: string;
      let ew: string;
      let ang: number;
      if (deg <= 90) {
        ns = "N";
        ew = "E";
        ang = 90 - deg;
      } else if (deg <= 180) {
        ns = "N";
        ew = "W";
        ang = deg - 90;
      } else if (deg <= 270) {
        ns = "S";
        ew = "W";
        ang = 270 - deg;
      } else {
        ns = "S";
        ew = "E";
        ang = deg - 270;
      }
      return `${ns} ${dmsText(ang, p, trim)} ${ew}`;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Text to number: distof (length) and angtof (angle).

const PLAIN_NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** A number with no sign handling beyond its own: the whole text must be the number. */
function parseReal(t: string): number | null {
  return PLAIN_NUMBER.test(t) ? Number(t) : null;
}

/** Inches as "N", "N.N", "N/D" or "N N/D" (no sign, no quote mark). */
function parseInchFraction(t: string): number | null {
  let m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t);
  if (m) {
    const d = Number(m[3]);
    return d === 0 ? null : Number(m[1]) + Number(m[2]) / d;
  }
  m = /^(\d+)\/(\d+)$/.exec(t);
  if (m) {
    const d = Number(m[2]);
    return d === 0 ? null : Number(m[1]) / d;
  }
  if (/^(\d+\.?\d*|\.\d+)$/.test(t)) return Number(t);
  return null;
}

/** Feet and inches as 1'-6 1/2" (any part may be left out). The result is in inches. */
function parseFeetInches(text: string): number | null {
  let t = text.trim();
  let neg = false;
  if (t.startsWith("-")) {
    neg = true;
    t = t.slice(1).trim();
  }
  let feet = 0;
  let any = false;
  const fm = /^(\d+(?:\.\d*)?)'/.exec(t);
  if (fm) {
    feet = Number(fm[1]);
    any = true;
    t = t.slice(fm[0].length).trim();
    if (t.startsWith("-")) t = t.slice(1).trim();
  }
  if (t.endsWith('"')) t = t.slice(0, -1).trim();
  let inches = 0;
  if (t !== "") {
    const v = parseInchFraction(t);
    if (v === null) return null;
    inches = v;
    any = true;
  }
  if (!any) return null;
  const value = feet * 12 + inches;
  return neg ? -value : value;
}

/** A fraction such as 1 1/2 or -3/4 (a plain decimal also). */
function parseFraction(text: string): number | null {
  const t = text.trim();
  const neg = t.startsWith("-");
  const v = parseInchFraction(neg ? t.slice(1).trim() : t);
  if (v === null) return null;
  return neg ? -v : v;
}

/** distof: the text as a real for a mode; nil when it does not parse. */
export function distofValue(text: string, mode: number): number | null {
  switch (mode) {
    case 1:
    case 2:
      return parseReal(text.trim());
    case 3:
    case 4:
      return parseFeetInches(text);
    case 5:
      return parseFraction(text);
    default:
      throw new LispError(`distof: mode ${mode} is not 1 to 5`);
  }
}

/** Degrees, minutes and seconds: 45, 45d30, 45d30'0" (with a leading minus sign for a negative angle). */
function parseDms(text: string): number | null {
  const t = text.trim().replace(/"$/, "");
  const m = /^([-+]?\d+(?:\.\d*)?)(?:d\s*(\d+(?:\.\d*)?)?\s*'?\s*(\d+(?:\.\d*)?)?\s*)?$/i.exec(t);
  if (!m) return null;
  const neg = m[1].startsWith("-");
  const d = Math.abs(Number(m[1]));
  const min = m[2] === undefined ? 0 : Number(m[2]);
  const sec = m[3] === undefined ? 0 : Number(m[3]);
  const v = d + min / 60 + sec / 3600;
  return neg ? -v : v;
}

/** The angle in the display frame (what angtos would print, in radians), or null when it does not parse. */
function angtofDisplay(text: string, mode: number): number | null {
  const t = text.trim();
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  switch (mode) {
    case 0: {
      const v = parseReal(t);
      return v === null ? null : toRad(v);
    }
    case 1: {
      const v = parseDms(t);
      return v === null ? null : toRad(v);
    }
    case 2: {
      const v = parseReal(t.replace(/g$/i, ""));
      return v === null ? null : toRad((v * 360) / 400);
    }
    case 3: {
      const v = parseReal(t.replace(/r$/i, ""));
      return v;
    }
    case 4: {
      const m = /^([NS])\s*(.+?)\s*([EW])$/i.exec(t);
      if (!m) return null;
      const ang = parseDms(m[2]);
      if (ang === null || ang < 0) return null;
      const ns = m[1].toUpperCase();
      const ew = m[3].toUpperCase();
      let deg: number;
      if (ns === "N" && ew === "E") deg = 90 - ang;
      else if (ns === "N") deg = 90 + ang;
      else if (ew === "W") deg = 270 - ang;
      else deg = 270 + ang;
      return toRad(deg);
    }
    default:
      throw new LispError(`angtof: mode ${mode} is not 0 to 4`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Units for cvunit: lengths in millimetres, angles in radians.

const UNITS = new Map<string, { family: "length" | "angle"; factor: number }>([
  ["inch", { family: "length", factor: 25.4 }],
  ["inches", { family: "length", factor: 25.4 }],
  ["foot", { family: "length", factor: 304.8 }],
  ["feet", { family: "length", factor: 304.8 }],
  ["mm", { family: "length", factor: 1 }],
  ["millimeter", { family: "length", factor: 1 }],
  ["millimeters", { family: "length", factor: 1 }],
  ["cm", { family: "length", factor: 10 }],
  ["centimeter", { family: "length", factor: 10 }],
  ["centimeters", { family: "length", factor: 10 }],
  ["m", { family: "length", factor: 1000 }],
  ["meter", { family: "length", factor: 1000 }],
  ["meters", { family: "length", factor: 1000 }],
  ["degree", { family: "angle", factor: Math.PI / 180 }],
  ["degrees", { family: "angle", factor: Math.PI / 180 }],
  ["radian", { family: "angle", factor: 1 }],
  ["radians", { family: "angle", factor: 1 }],
]);

// ---------------------------------------------------------------------------------------------------------------
// wcmatch: AutoCAD's wildcard patterns, turned into a regular expression once per call.

function escapeRe(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeClass(ch: string): string {
  return ch.replace(/[\\\]\[^-]/g, "\\$&");
}

/** The body of a [...] set: ranges with -, a leading ~ for "not one of these". */
function setSource(body: string): string {
  let b = body;
  let neg = false;
  if (b.startsWith("~")) {
    neg = true;
    b = b.slice(1);
  }
  if (b === "") return neg ? "[\\s\\S]" : "(?!)";
  let cls = "";
  for (let j = 0; j < b.length; j++) {
    if (j + 2 < b.length && b[j + 1] === "-") {
      if (b[j] > b[j + 2]) throw new LispError("wcmatch: range out of order in pattern");
      cls += `${escapeClass(b[j])}-${escapeClass(b[j + 2])}`;
      j += 2;
    } else {
      cls += escapeClass(b[j]);
    }
  }
  return `[${neg ? "^" : ""}${cls}]`;
}

/** Splits a pattern at its commas, which separate alternatives (not inside a set, not escaped). */
function splitAlternatives(p: string): string[] {
  const out: string[] = [];
  let cur = "";
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === "`") {
      cur += p.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "[") {
      const end = p.indexOf("]", i + 1);
      if (end > i) {
        cur += p.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    if (c === ",") {
      out.push(cur);
      cur = "";
      i++;
      continue;
    }
    cur += c;
    i++;
  }
  out.push(cur);
  return out;
}

/** One alternative. A leading ~ means: any string that the rest of the alternative does not match. */
function alternativeSource(alt: string): string {
  let i = 0;
  let negate = false;
  if (alt.startsWith("~")) {
    negate = true;
    i = 1;
  }
  let src = "";
  while (i < alt.length) {
    const c = alt[i];
    if (c === "`") {
      if (i + 1 < alt.length) {
        src += escapeRe(alt[i + 1]);
        i += 2;
      } else {
        src += escapeRe(c);
        i++;
      }
      continue;
    }
    switch (c) {
      case "*":
        src += "[\\s\\S]*";
        break;
      case "?":
        src += "[\\s\\S]";
        break;
      case "#":
        src += "[0-9]";
        break;
      case "@":
        src += "[A-Za-z]";
        break;
      case ".":
        src += "[^A-Za-z0-9]";
        break;
      case "[": {
        const end = alt.indexOf("]", i + 1);
        if (end < 0) {
          src += "\\[";
        } else {
          src += setSource(alt.slice(i + 1, end));
          i = end;
        }
        break;
      }
      default:
        src += escapeRe(c);
    }
    i++;
  }
  return negate ? `(?!(?:${src})$)[\\s\\S]*` : src;
}

/** The regular expression a wcmatch pattern stands for (case-sensitive, whole string). */
export function wildcardRegex(pattern: string): RegExp {
  const alts = splitAlternatives(pattern).map(alternativeSource);
  return new RegExp(`^(?:${alts.join("|")})$`);
}

// ---------------------------------------------------------------------------------------------------------------

/** strcase and xstrcase: upper case, or lower case when the flag is not nil. */
function caseOf(a: Val[], fn: string): string {
  checkArgs(a, 1, 2);
  const s = str(a[0], fn);
  return a.length > 1 && a[1] !== null ? s.toLowerCase() : s.toUpperCase();
}

/** The part of a string after its leading spaces and characters from `set` have been removed. */
function trimLeft(set: string, s: string): string {
  let i = 0;
  while (i < s.length && set.includes(s[i])) i++;
  return s.slice(i);
}

function trimRight(set: string, s: string): string {
  let j = s.length;
  while (j > 0 && set.includes(s[j - 1])) j--;
  return s.slice(0, j);
}

/** The character for a code from 0 to 255 (chr, write-char). */
export function charOfCode(code: bigint, fn: string): string {
  const n = Number(code);
  if (n < 0 || n > 255) throw new LispError(`${fn}: character code ${n} is not 0 to 255`);
  return String.fromCharCode(n);
}

export function install(it: Interp): void {
  it.def("STRCAT", (a) => a.map((v) => str(v, "strcat")).join(""));

  it.def("STRLEN", (a) => BigInt(a.reduce((n: number, v) => n + str(v, "strlen").length, 0)));

  it.def("SUBSTR", (a) => {
    checkArgs(a, 2, 3);
    const s = str(a[0], "substr");
    const start = Number(int(a[1], "substr"));
    if (start < 1) throw new LispError("substr: start must be 1 or more");
    if (a.length < 3 || a[2] === null) return s.slice(start - 1);
    const len = Number(int(a[2], "substr"));
    if (len < 0) throw new LispError("substr: length must not be negative");
    return s.slice(start - 1, start - 1 + len);
  });

  it.def("STRCASE", (a) => caseOf(a, "strcase"));
  it.def("XSTRCASE", (a) => caseOf(a, "xstrcase"));

  it.def("ASCII", (a) => {
    checkArgs(a, 1);
    const s = str(a[0], "ascii");
    return s.length === 0 ? 0n : BigInt(s.charCodeAt(0));
  });

  it.def("CHR", (a) => {
    checkArgs(a, 1);
    return charOfCode(int(a[0], "chr"), "chr");
  });

  it.def("ATOI", (a) => {
    checkArgs(a, 1);
    const m = /^\s*[-+]?\d+/.exec(str(a[0], "atoi"));
    return m ? wrap(BigInt(m[0].trim())) : 0n;
  });

  it.def("ATOF", (a) => {
    checkArgs(a, 1);
    const m = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(str(a[0], "atof"));
    return m ? Number(m[0].trim()) : 0;
  });

  it.def("ITOA", (a) => {
    checkArgs(a, 1);
    return int(a[0], "itoa").toString();
  });

  it.def("VL-STRING-SEARCH", (a) => {
    checkArgs(a, 2, 3);
    const pattern = str(a[0], "vl-string-search");
    const s = str(a[1], "vl-string-search");
    const start = a.length > 2 ? Number(int(a[2], "vl-string-search")) : 0;
    if (start < 0) throw new LispError("vl-string-search: start must not be negative");
    const at = s.indexOf(pattern, start);
    return at < 0 ? null : BigInt(at);
  });

  it.def("VL-STRING-SUBST", (a) => {
    checkArgs(a, 3, 4);
    const repl = str(a[0], "vl-string-subst");
    const pattern = str(a[1], "vl-string-subst");
    const s = str(a[2], "vl-string-subst");
    const start = a.length > 3 ? Number(int(a[3], "vl-string-subst")) : 0;
    const at = pattern === "" ? -1 : s.indexOf(pattern, start);
    if (at < 0) return s;
    return s.slice(0, at) + repl + s.slice(at + pattern.length);
  });

  it.def("VL-STRING-TRIM", (a) => {
    checkArgs(a, 2);
    const set = str(a[0], "vl-string-trim");
    return trimRight(set, trimLeft(set, str(a[1], "vl-string-trim")));
  });

  it.def("VL-STRING-LEFT-TRIM", (a) => {
    checkArgs(a, 2);
    return trimLeft(str(a[0], "vl-string-left-trim"), str(a[1], "vl-string-left-trim"));
  });

  it.def("VL-STRING-RIGHT-TRIM", (a) => {
    checkArgs(a, 2);
    return trimRight(str(a[0], "vl-string-right-trim"), str(a[1], "vl-string-right-trim"));
  });

  it.def("VL-STRING-POSITION", (a) => {
    checkArgs(a, 2, 4);
    const ch = charOfCode(int(a[0], "vl-string-position"), "vl-string-position");
    const s = str(a[1], "vl-string-position");
    const start = a.length > 2 && a[2] !== null ? Number(int(a[2], "vl-string-position")) : 0;
    const fromEnd = a.length > 3 && a[3] !== null;
    const at = fromEnd ? s.lastIndexOf(ch) : s.indexOf(ch, start);
    if (at < 0 || (fromEnd && at < start)) return null;
    return BigInt(at);
  });

  it.def("VL-STRING-TRANSLATE", (a) => {
    checkArgs(a, 3);
    const from = str(a[0], "vl-string-translate");
    const to = str(a[1], "vl-string-translate");
    const s = str(a[2], "vl-string-translate");
    if (from.length !== to.length) throw new LispError("vl-string-translate: the two character lists differ in length");
    let out = "";
    for (const ch of s) {
      const at = from.indexOf(ch);
      out += at < 0 ? ch : to[at];
    }
    return out;
  });

  it.def("VL-STRING-ELT", (a) => {
    checkArgs(a, 2);
    const s = str(a[0], "vl-string-elt");
    const i = Number(int(a[1], "vl-string-elt"));
    if (i < 0 || i >= s.length) throw new LispError("vl-string-elt: index out of range");
    return BigInt(s.charCodeAt(i));
  });

  it.def("VL-STRING-MISMATCH", (a) => {
    checkArgs(a, 2, 4);
    const s1 = str(a[0], "vl-string-mismatch");
    const s2 = str(a[1], "vl-string-mismatch");
    const start1 = a.length > 2 && a[2] !== null ? Number(int(a[2], "vl-string-mismatch")) : 0;
    const start2 = a.length > 3 && a[3] !== null ? Number(int(a[3], "vl-string-mismatch")) : 0;
    let k = 0;
    while (start1 + k < s1.length && start2 + k < s2.length && s1[start1 + k] === s2[start2 + k]) k++;
    return BigInt(start1 + k);
  });

  it.def("VL-PRINC-TO-STRING", (a) => {
    checkArgs(a, 1);
    return princ(a[0]);
  });

  it.def("VL-PRIN1-TO-STRING", (a) => {
    checkArgs(a, 1);
    return prin1(a[0]);
  });

  it.def("WCMATCH", (a) => {
    checkArgs(a, 2);
    return wildcardRegex(str(a[1], "wcmatch")).test(str(a[0], "wcmatch")) ? T : null;
  });

  it.def("RTOS", (a, me) => {
    checkArgs(a, 1, 3);
    const x = num(a[0], "rtos");
    const mode = a.length > 1 && a[1] !== null ? Number(int(a[1], "rtos")) : sysNum(me, "LUNITS", 2);
    const prec = a.length > 2 && a[2] !== null ? Number(int(a[2], "rtos")) : sysNum(me, "LUPREC", 4);
    return rtosText(x, mode, clampPrec(prec), suppressTrailing(me));
  });

  it.def("ANGTOS", (a, me) => {
    checkArgs(a, 1, 3);
    const rad = num(a[0], "angtos");
    const mode = a.length > 1 && a[1] !== null ? Number(int(a[1], "angtos")) : sysNum(me, "AUNITS", 0);
    const prec = a.length > 2 && a[2] !== null ? Number(int(a[2], "angtos")) : sysNum(me, "AUPREC", 0);
    return angtosText(me, rad, mode, clampPrec(prec), suppressTrailing(me));
  });

  it.def("DISTOF", (a, me) => {
    checkArgs(a, 1, 2);
    const text = str(a[0], "distof");
    const mode = a.length > 1 && a[1] !== null ? Number(int(a[1], "distof")) : sysNum(me, "LUNITS", 2);
    return distofValue(text, mode);
  });

  it.def("ANGTOF", (a, me) => {
    checkArgs(a, 1, 2);
    const text = str(a[0], "angtof");
    const mode = a.length > 1 && a[1] !== null ? Number(int(a[1], "angtof")) : sysNum(me, "AUNITS", 0);
    const shown = angtofDisplay(text, mode);
    if (shown === null) return null;
    // Undo ANGBASE and ANGDIR: the angle as a program means it.
    const base = sysNum(me, "ANGBASE", 0);
    return sysNum(me, "ANGDIR", 0) === 1 ? base - shown : base + shown;
  });

  it.def("CVUNIT", (a) => {
    checkArgs(a, 3);
    const value = num(a[0], "cvunit");
    const from = UNITS.get(str(a[1], "cvunit").toLowerCase());
    const to = UNITS.get(str(a[2], "cvunit").toLowerCase());
    if (!from || !to || from.family !== to.family) return null;
    return (value * from.factor) / to.factor;
  });
}
