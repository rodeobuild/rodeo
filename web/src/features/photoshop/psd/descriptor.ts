// Reads Adobe action descriptors, the typed name-and-value trees in a text layer's 'TySh' block and
// a layer effects block ('lfx2'). Only the value types Photoshop writes are read; any other type
// throws, and the caller keeps what it had before. No DOM here.

import { Reader, unicodeChars } from "./bytes.ts";

/** A descriptor's items by key. */
export type Descriptor = Map<string, unknown>;

/** A class, key or enum id: 4 letters, or a length and a string when the length is not 0. */
function idOf(r: Reader): string {
  const n = r.u32("an id");
  if (n === 0) return r.sig("an id");
  const b = r.take(n, "an id");
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[i]);
  return s;
}

/** A unicode string: a count of characters, then UTF-16 (trailing NULs dropped). */
function uniString(r: Reader): string {
  const n = r.u32("a string");
  return unicodeChars(r, n, "a string").replace(/\0+$/, "");
}

/** A reference item (the 'obj ' type). */
function skipRef(r: Reader): void {
  const count = r.u32("a reference");
  for (let i = 0; i < count; i++) {
    const t = r.sig("a reference item");
    switch (t) {
      case "prop":
        uniString(r);
        idOf(r);
        idOf(r);
        break;
      case "Clss":
        uniString(r);
        idOf(r);
        break;
      case "Enmr":
        uniString(r);
        idOf(r);
        idOf(r);
        idOf(r);
        break;
      case "rele":
        uniString(r);
        idOf(r);
        r.u32("a reference");
        break;
      case "Idnt":
      case "indx":
        r.u32("a reference");
        break;
      case "name":
        uniString(r);
        idOf(r);
        uniString(r);
        break;
      default:
        throw new Error(`a text reference type ${t} is not read`);
    }
  }
}

/** One value of the given type. Unknown types throw. */
function value(r: Reader, type: string): unknown {
  switch (type) {
    case "obj ":
      skipRef(r);
      return undefined;
    case "VlLs": {
      const n = r.u32("a list");
      const items: unknown[] = [];
      for (let i = 0; i < n; i++) items.push(value(r, r.sig("a list item")));
      return items;
    }
    case "Objc":
    case "GlbO":
      return descriptor(r);
    case "ObAr": {
      // an object array: a count, then a descriptor body (name, class and items)
      r.u32("an object array count");
      return descriptor(r);
    }
    case "TEXT":
      return uniString(r);
    case "long":
      return r.i32("a number");
    case "comp":
      return r.u64("a number");
    case "doub":
      return r.f64("a number");
    case "UntF":
      // a unit (four letters, such as '#Pxl' or '#Pnt') and one number
      r.sig("a unit");
      return r.f64("a number");
    case "UnFl": {
      // a unit, a count and that many numbers
      r.sig("a unit");
      const n = r.u32("a number count");
      const out: number[] = [];
      for (let i = 0; i < n; i++) out.push(r.f64("a number"));
      return out;
    }
    case "bool":
      return r.u8("a flag") !== 0;
    case "enum":
      idOf(r);
      return idOf(r);
    case "GlbC":
    case "type":
      uniString(r);
      return idOf(r);
    case "Clss":
      uniString(r);
      idOf(r);
      return undefined;
    case "tdta": {
      // raw data: a length and the bytes (a text layer's engine data is this)
      const n = r.u32("data");
      return r.take(n, "data");
    }
    case "alis":
    case "Pth ": {
      const n = r.u32("data");
      r.skip(n, "data");
      return undefined;
    }
    default:
      throw new Error(`a text value type ${type} is not read`);
  }
}

/** A descriptor: its name, class, then items (key, type, value). */
export function descriptor(r: Reader): Descriptor {
  uniString(r);
  idOf(r);
  const count = r.u32("a descriptor");
  const map: Descriptor = new Map();
  for (let i = 0; i < count; i++) {
    const key = idOf(r);
    const type = r.sig("a descriptor item");
    map.set(key, value(r, type));
  }
  return map;
}

/** The text of a 'TySh' block's descriptor ('Txt ') with \r (Photoshop's paragraph break) as \n. */
export function textOfDescriptor(d: Descriptor): string | undefined {
  const t = d.get("Txt ");
  return typeof t === "string" ? t.replace(/\r/g, "\n") : undefined;
}

/**
 * The text of a 'TySh' block: the words in its 'Txt ' key, or undefined when they cannot be read.
 * \r (Photoshop's paragraph break) becomes \n.
 */
export function textOfTySh(data: Uint8Array): string | undefined {
  const t = readTySh(data);
  return t?.text;
}

/** A text layer's settings from its 'TySh' block. */
export interface TySh {
  /** the words (\r as \n) */
  readonly text?: string;
  /** the 2 × 3 transform: xx, xy, yx, yy, tx, ty */
  readonly transform?: readonly number[];
  /** the text's bounds from the file (its box for paragraph text; all 0 in the public files, which are point text) */
  readonly bounds?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  /** the engine data's first run, its size in points and the font's PostScript name */
  readonly fontSize?: number;
  readonly fontName?: string;
}

/**
 * A text layer's TySh block: the descriptor's text, the transform, the bounds after the warp and
 * the font from the engine data. A part that cannot be read is left out; undefined when the
 * block's first part (the text) cannot be read at all.
 */
export function readTySh(data: Uint8Array): TySh | undefined {
  let text: string | undefined;
  let transform: number[] | undefined;
  let d: Descriptor;
  try {
    const r = new Reader(data);
    r.u16("text version");
    transform = [];
    for (let i = 0; i < 6; i++) transform.push(r.f64("text transform"));
    r.u16("text version");
    r.u32("descriptor version");
    d = descriptor(r);
    text = textOfDescriptor(d);
    // the warp, then the text's bounds (four 32-bit numbers: left, top, right, bottom)
    let bounds: TySh["bounds"];
    try {
      r.u16("warp version");
      r.u32("warp descriptor version");
      descriptor(r);
      if (r.left() >= 16) {
        bounds = { left: r.i32("text bounds"), top: r.i32("text bounds"), right: r.i32("text bounds"), bottom: r.i32("text bounds") };
      }
    } catch {
      bounds = undefined;
    }
    const engine = d.get("EngineData");
    const font = engine instanceof Uint8Array ? fontOfEngineData(engine) : {};
    return { text, transform, bounds, fontSize: font.size, fontName: font.name };
  } catch {
    return text === undefined ? undefined : { text, transform };
  }
}

/** The first run's font size and the font's name from an engine data block (a PostScript-like text). */
export function fontOfEngineData(bytes: Uint8Array): { size?: number; name?: string } {
  const s = latin(bytes);
  // the first run of the style runs holds the font the text starts with
  const run = s.indexOf("/RunArray", s.indexOf("/StyleRun"));
  const from = run >= 0 ? run : 0;
  const size = /\/FontSize\s+(-?[0-9.]+)/g;
  size.lastIndex = from;
  const index = /\/Font\s+(\d+)/g;
  index.lastIndex = from;
  const sz = size.exec(s);
  const ix = index.exec(s);
  const out: { size?: number; name?: string } = {};
  if (sz) out.size = Number(sz[1]);
  if (ix) {
    const names = fontNames(s);
    const n = names[Number(ix[1])];
    if (n !== undefined) out.name = n;
  }
  return out;
}

/** The font names of an engine data's FontSet, in order. */
function fontNames(s: string): string[] {
  const start = s.indexOf("/FontSet");
  if (start < 0) return [];
  const names: string[] = [];
  const re = /\/Name\s*\(/g;
  re.lastIndex = start;
  let m: RegExpExecArray | null;
  const end = s.indexOf("/ResourceDict", start + 1);
  while ((m = re.exec(s)) !== null && (end < 0 || m.index < end)) {
    const str = readString(s, m.index + m[0].length);
    names.push(str);
  }
  return names;
}

/** A PostScript string's text at `i` (up to the closing parenthesis, with a UTF-16 byte-order mark decoded). */
function readString(s: string, i: number): string {
  let depth = 1;
  let out = "";
  for (; i < s.length && depth > 0; i++) {
    const c = s[i];
    if (c === "\\") {
      out += s[++i] ?? "";
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) break;
    }
    if (depth > 0) out += c;
  }
  if (out.startsWith("þÿ")) {
    let u = "";
    for (let k = 2; k + 1 < out.length; k += 2) u += String.fromCharCode((out.charCodeAt(k) << 8) | out.charCodeAt(k + 1));
    return u;
  }
  return out;
}

/** Bytes as Latin-1 text (one character per byte). */
function latin(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}
