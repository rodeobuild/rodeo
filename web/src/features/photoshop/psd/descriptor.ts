// Reads a text layer's words from its 'TySh' block, which holds an Adobe action descriptor. Only
// the value types a text layer uses are read; any other type throws and the caller keeps no text.
// No DOM here.

import { Reader, unicodeChars } from "./bytes.ts";

/** A descriptor's items by key. */
type Descriptor = Map<string, unknown>;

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
    case "Descr":
    case "GlbO":
      return descriptor(r);
    case "TEXT":
      return uniString(r);
    case "long":
      return r.i32("a number");
    case "doub":
      return r.f64("a number");
    case "UntF":
    case "UnFl":
      r.sig("a unit");
      return r.f64("a number");
    case "bool":
      return r.u8("a flag") !== 0;
    case "enum":
      idOf(r);
      return idOf(r);
    case "GlbC":
    case "type":
      uniString(r);
      return idOf(r);
    case "alis":
    case "tdta":
    case "Pth ": {
      const n = r.u32("data");
      r.skip(n, "data");
      return undefined;
    }
    case "comp":
      r.u64("a number");
      return undefined;
    default:
      throw new Error(`a text value type ${type} is not read`);
  }
}

/** A descriptor: its name, class, then items (key, type, value). */
function descriptor(r: Reader): Descriptor {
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

/**
 * The text of a 'TySh' block: the words in its 'Txt ' key, or undefined when they cannot be read.
 * \r (Photoshop's paragraph break) becomes \n.
 */
export function textOfTySh(data: Uint8Array): string | undefined {
  try {
    const r = new Reader(data);
    r.u16("text version");
    r.skip(48, "text transform");
    r.u16("text version");
    r.u32("descriptor version");
    const d = descriptor(r);
    const t = d.get("Txt ");
    return typeof t === "string" ? t.replace(/\r/g, "\n") : undefined;
  } catch {
    return undefined;
  }
}
