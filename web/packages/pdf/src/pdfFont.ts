// Embedded font programs, read for the names and metrics of their glyphs: what a font with no ToUnicode
// map shows as text, and the widths of a font with no /Widths. Three kinds are read: a TrueType (FontFile2,
// or an OpenType with glyf outlines) through its cmap and hmtx tables; a Type 1 font (FontFile) through
// the encoding in its cleartext part; and a CFF font (FontFile3, Type1C or an OpenType with CFF outlines)
// through its charset and its encoding. No outlines are read. A program that doesn't parse gives null,
// and nothing here throws on a damaged file.

import { CFF_STANDARD_STRINGS, DINGBAT_LIST, GLYPH_LIST } from "./pdfGlyphs.ts";
import { STANDARD_ENCODINGS } from "./pdfStandard.ts";

/** A TrueType font's character maps and advances, read from its cmap and hmtx tables. */
export interface TrueTypeProgram {
  /** font units per em (head) */
  readonly unitsPerEm: number;
  /** whether the font has a Unicode character map, which is what its text comes from */
  readonly hasUnicode: boolean;
  /** the glyph a character code maps to through the font's own maps, 0 when none */
  glyph(code: number): number;
  /** a glyph's advance in font units (hmtx), null when the font has none */
  advance(glyph: number): number | null;
  /** the Unicode code point the glyph stands for, from the Unicode map, or null */
  unicode(glyph: number): number | null;
}

/**
 * An embedded font program's glyph names by code, or its TrueType maps. A CFF program also gives its
 * names by glyph number (`glyphs`, null for a CID-keyed font, whose glyphs are named by CID only), and an
 * OpenType program with CFF outlines its cmap and advances (`font`), which are read as a TrueType's are.
 */
export type FontProgram =
  | { kind: "truetype"; font: TrueTypeProgram }
  | { kind: "type1"; names: (string | null)[] | null }
  | { kind: "cff"; names: (string | null)[] | null; glyphs: (string | null)[] | null; font: TrueTypeProgram | null };

const STANDARD_NAMES: (string | null)[] = STANDARD_ENCODINGS.StandardEncoding.join(" ")
  .split(" ")
  .map((n) => (n === "-" ? null : n));

let agl: Map<string, number> | null = null;
let dingbats: Map<string, number> | null = null;

/** The Unicode code point of a glyph name in the Adobe Glyph List, or undefined. */
export function aglCodePoint(name: string): number | undefined {
  if (!agl) agl = pairsOf(GLYPH_LIST);
  return agl.get(name);
}

/** The Unicode code point of a ZapfDingbats glyph name (a1 to a191), or undefined. */
export function dingbatCodePoint(name: string): number | undefined {
  if (!dingbats) dingbats = pairsOf(DINGBAT_LIST);
  return dingbats.get(name);
}

function pairsOf(list: string): Map<string, number> {
  const out = new Map<string, number>();
  const parts = list.split(" ");
  for (let i = 0; i + 1 < parts.length; i += 2) out.set(parts[i], parseInt(parts[i + 1], 16));
  return out;
}

/** Reads a font program's bytes by what they start with; null for a kind not read here or one that doesn't parse. */
export function parseFontProgram(b: Uint8Array): FontProgram | null {
  try {
    const magic = String.fromCharCode(...b.subarray(0, 4));
    if (magic.startsWith("%!") || (b[0] === 0x80 && b[1] === 1)) return { kind: "type1", names: type1Names(b) };
    if (b[0] === 1 && b[1] === 0) {
      const face = cffNames(b);
      return face === undefined ? null : { kind: "cff", names: face.names, glyphs: face.glyphs, font: null };
    }
    if (magic === "OTTO") {
      const cff = sfntTable(b, "CFF ");
      const face = cff ? cffNames(cff) : undefined;
      if (face === undefined) return null;
      return { kind: "cff", names: face.names, glyphs: face.glyphs, font: readTrueType(b) };
    }
    if ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || magic === "true") {
      const font = readTrueType(b);
      return font ? { kind: "truetype", font } : null;
    }
    return null;
  } catch {
    return null;
  }
}

// ---- Type 1 ------------------------------------------------------------------------------------

/** A Type 1 font's encoding, from the cleartext part before `eexec`; null when it names none. */
function type1Names(b: Uint8Array): (string | null)[] | null {
  const all = latin1Of(b.subarray(0, Math.min(b.length, 1 << 20)));
  const clear = all.slice(0, Math.max(0, all.indexOf("eexec")) || all.length);
  const at = clear.indexOf("/Encoding");
  if (at < 0) return null;
  const rest = clear.slice(at);
  if (/^\/Encoding\s+StandardEncoding/.test(rest)) return STANDARD_NAMES.slice();
  const names: (string | null)[] = Array.from({ length: 256 }, () => null);
  let any = false;
  for (const m of rest.matchAll(/dup\s+(\d+)\s*\/([^\s/[\]{}()<>]+)\s+put/g)) {
    const c = Number(m[1]);
    if (c < 256) {
      names[c] = m[2];
      any = true;
    }
  }
  return any ? names : null;
}

// ---- CFF ---------------------------------------------------------------------------------------

/** The Latin-1 text of some bytes, in pieces: one call taking every byte as an argument throws past about 110,000 of them. */
function latin1Of(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

/** A CFF INDEX at `off`: its items and the offset just past it. */
function cffIndex(b: Uint8Array, off: number): { items: Uint8Array[]; end: number } {
  const count = (b[off] << 8) | b[off + 1];
  if (count === 0) return { items: [], end: off + 2 };
  const size = b[off + 2];
  const at = (i: number): number => {
    let x = 0;
    for (let k = 0; k < size; k++) x = x * 256 + b[off + 3 + i * size + k];
    return x;
  };
  const base = off + 3 + (count + 1) * size - 1;
  const items: Uint8Array[] = [];
  for (let i = 0; i < count; i++) items.push(b.subarray(base + at(i), base + at(i + 1)));
  return { items, end: base + at(count) };
}

/** A CFF DICT: each operator (12 x as 1200 + x) with its operands. */
function cffDict(d: Uint8Array): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let ops: number[] = [];
  let i = 0;
  while (i < d.length) {
    const c = d[i];
    if (c <= 21) {
      let key = c;
      i++;
      if (c === 12) {
        key = 1200 + d[i];
        i++;
      }
      out.set(key, ops);
      ops = [];
    } else if (c === 28) {
      const x = (d[i + 1] << 8) | d[i + 2];
      ops.push(x > 32767 ? x - 65536 : x);
      i += 3;
    } else if (c === 29) {
      ops.push((d[i + 1] << 24) | (d[i + 2] << 16) | (d[i + 3] << 8) | d[i + 4]);
      i += 5;
    } else if (c === 30) {
      // a real: nibbles to the one that ends it; its value is not needed here
      i++;
      while (i < d.length && ((d[i] & 0x0f) !== 0x0f) && ((d[i] >> 4) !== 0x0f)) i++;
      i++;
      ops.push(0);
    } else if (c >= 32 && c <= 246) {
      ops.push(c - 139);
      i++;
    } else if (c >= 247 && c <= 250) {
      ops.push((c - 247) * 256 + d[i + 1] + 108);
      i += 2;
    } else if (c >= 251 && c <= 254) {
      ops.push(-(c - 251) * 256 - d[i + 1] - 108);
      i += 2;
    } else i++;
  }
  return out;
}

/**
 * A CFF font's names: `names` by code (through its encoding) and `glyphs` by glyph number (through its
 * charset). Either is null when the font gives none, as a CID-keyed font names its glyphs by CID only, or
 * an expert charset or encoding is used. Undefined when the bytes are no CFF font at all.
 */
function cffNames(b: Uint8Array): { names: (string | null)[] | null; glyphs: (string | null)[] | null } | undefined {
  if (b.length < 4) return undefined;
  const name = cffIndex(b, b[2]);
  const top = cffIndex(b, name.end);
  const strings = cffIndex(b, top.end);
  if (top.items.length === 0) return undefined;
  const dict = cffDict(top.items[0]);
  const sidName = (sid: number): string | null => {
    if (sid < CFF_STANDARD_STRINGS.length) return CFF_STANDARD_STRINGS[sid];
    const s = strings.items[sid - CFF_STANDARD_STRINGS.length];
    return s ? latin1Of(s) : null;
  };
  const csOff = dict.get(17)?.[0] ?? 0;
  const glyphCount = cffIndex(b, csOff).items.length;
  // the glyph's string id, by glyph number: the charset, ISOAdobe (0) when none is given
  const sids: number[] = [0];
  const charset = dict.get(15)?.[0] ?? 0;
  // a CID-keyed font names its glyphs by CID, not by name, and an expert charset names none
  const cidKeyed = dict.has(1230);
  if (charset === 1 || charset === 2 || cidKeyed) return { names: null, glyphs: null };
  if (charset === 0) for (let g = 1; g < glyphCount; g++) sids.push(g);
  else {
    const format = b[charset];
    let p = charset + 1;
    if (format === 0) {
      for (let g = 1; g < glyphCount; g++, p += 2) sids.push((b[p] << 8) | b[p + 1]);
    } else {
      while (sids.length < glyphCount && p + 3 <= b.length) {
        const first = (b[p] << 8) | b[p + 1];
        const left = format === 1 ? b[p + 2] : (b[p + 2] << 8) | b[p + 3];
        for (let k = 0; k <= left && sids.length < glyphCount; k++) sids.push(first + k);
        p += format === 1 ? 3 : 4;
      }
    }
  }
  const glyphs: (string | null)[] = Array.from({ length: glyphCount }, (_, g) => (g < sids.length ? sidName(sids[g]) : null));
  const glyphName = (g: number): string | null => (g < sids.length ? sidName(sids[g]) : null);
  const encoding = dict.get(16)?.[0] ?? 0;
  if (encoding === 0) return { names: STANDARD_NAMES.slice(), glyphs };
  if (encoding === 1) return { names: null, glyphs };
  const names: (string | null)[] = Array.from({ length: 256 }, () => null);
  const format = b[encoding];
  let p = encoding + 1;
  if ((format & 0x7f) === 0) {
    const n = b[p];
    for (let i = 0; i < n; i++) names[b[p + 1 + i]] = glyphName(i + 1);
    p += 1 + n;
  } else if ((format & 0x7f) === 1) {
    const ranges = b[p];
    let g = 1;
    for (let r = 0; r < ranges; r++) {
      const first = b[p + 1 + 2 * r];
      const left = b[p + 2 + 2 * r];
      for (let k = 0; k <= left; k++) names[first + k] = glyphName(g++);
    }
    p += 1 + 2 * ranges;
  } else return { names: null, glyphs };
  if (format & 0x80) {
    // supplements: a code with a name of its own, as a string id
    const n = b[p];
    for (let i = 0; i < n; i++) {
      const q = p + 1 + 3 * i;
      names[b[q]] = sidName((b[q + 1] << 8) | b[q + 2]);
    }
  }
  return { names, glyphs };
}

// ---- TrueType ----------------------------------------------------------------------------------

/** The bytes of one table of an sfnt file (TrueType or OpenType), or null when it has none. */
function sfntTable(b: Uint8Array, tag: string): Uint8Array | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = v.getUint16(4);
  for (let i = 0; i < n; i++) {
    const rec = 12 + 16 * i;
    if (String.fromCharCode(...b.subarray(rec, rec + 4)) === tag) {
      const off = v.getUint32(rec + 8);
      return b.subarray(off, off + v.getUint32(rec + 12));
    }
  }
  return null;
}

/** A cmap subtable as code to glyph, for the formats a font uses; null for any other. */
function cmapMap(t: Uint8Array, off: number): Map<number, number> | null {
  const v = new DataView(t.buffer, t.byteOffset + off, t.byteLength - off);
  const map = new Map<number, number>();
  const format = v.getUint16(0);
  if (format === 0) {
    for (let c = 0; c < 256 && 6 + c < t.length - off; c++) if (t[off + 6 + c]) map.set(c, t[off + 6 + c]);
  } else if (format === 4) {
    const segs = v.getUint16(6) / 2;
    const ends = 14;
    const starts = ends + 2 * segs + 2;
    const deltas = starts + 2 * segs;
    const ranges = deltas + 2 * segs;
    // a valid table maps each code once, so 0x10000 steps cover it: a corrupt one that overlaps its segments stops there
    let steps = 0;
    for (let s = 0; s < segs; s++) {
      const end = v.getUint16(ends + 2 * s);
      const start = v.getUint16(starts + 2 * s);
      const delta = v.getInt16(deltas + 2 * s);
      const ro = v.getUint16(ranges + 2 * s);
      for (let c = start; c <= end && c < 0xffff && steps < 0x10000; c++) {
        steps++;
        let g: number;
        if (ro === 0) g = (c + delta) & 0xffff;
        else {
          const at = ranges + 2 * s + ro + 2 * (c - start);
          g = at + 2 <= v.byteLength ? v.getUint16(at) : 0;
          if (g) g = (g + delta) & 0xffff;
        }
        if (g) map.set(c, g);
      }
    }
  } else if (format === 6) {
    const first = v.getUint16(6);
    const count = v.getUint16(8);
    for (let i = 0; i < count; i++) {
      const g = v.getUint16(10 + 2 * i);
      if (g) map.set(first + i, g);
    }
  } else if (format === 12) {
    const groups = v.getUint32(12);
    // a valid table maps each code once, so its steps are the map's size and this cap is the one above; a corrupt one
    // whose groups overlap (steps that set no new code) stops after as many steps
    let steps = 0;
    for (let i = 0; i < groups && map.size < 0x20000; i++) {
      const start = v.getUint32(16 + 12 * i);
      const end = v.getUint32(20 + 12 * i);
      const g = v.getUint32(24 + 12 * i);
      for (let c = start; c <= end && map.size < 0x20000 && steps < 0x20000; c++) {
        steps++;
        map.set(c, g + c - start);
      }
    }
  } else return null;
  return map;
}

/** A TrueType program from its tables: cmap, hmtx, hhea and head. Null when a table is missing. */
function readTrueType(b: Uint8Array): TrueTypeProgram | null {
  const head = sfntTable(b, "head");
  const hhea = sfntTable(b, "hhea");
  const hmtx = sfntTable(b, "hmtx");
  const cmap = sfntTable(b, "cmap");
  if (!head || !hhea || !hmtx || !cmap) return null;
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const unitsPerEm = hv.getUint16(18) || 1000;
  const numHM = new DataView(hhea.buffer, hhea.byteOffset, hhea.byteLength).getUint16(34);
  const mv = new DataView(hmtx.buffer, hmtx.byteOffset, hmtx.byteLength);
  const cv = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
  // the subtables by platform and encoding: symbol (3,0), Macintosh Roman (1,0), Unicode (3,1 or 3,10, or platform 0)
  const subs = new Map<string, number>();
  const count = cv.getUint16(2);
  for (let i = 0; i < count; i++) {
    const rec = 4 + 8 * i;
    if (rec + 8 > cmap.length) break;
    const key = `${cv.getUint16(rec)},${cv.getUint16(rec + 2)}`;
    if (!subs.has(key)) subs.set(key, cv.getUint32(rec + 4));
  }
  const map = (key: string): Map<number, number> | undefined => {
    const off = subs.get(key);
    return off === undefined ? undefined : (cmapMap(cmap, off) ?? undefined);
  };
  const symbol = map("3,0");
  const mac = map("1,0");
  const unicodeKey = ["3,10", "3,1", "0,3", "0,4", "0,0", "0,1", "0,2"].find((k) => subs.has(k));
  const uni = unicodeKey ? map(unicodeKey) : undefined;
  let back: Map<number, number> | null = null;
  return {
    unitsPerEm,
    hasUnicode: uni !== undefined,
    glyph(code) {
      return symbol?.get(code) ?? symbol?.get(0xf000 + code) ?? mac?.get(code) ?? uni?.get(code) ?? 0;
    },
    advance(g) {
      if (numHM === 0) return null;
      const i = Math.min(g, numHM - 1);
      return i * 4 + 2 <= hmtx.length ? mv.getUint16(i * 4) : null;
    },
    unicode(g) {
      if (!uni) return null;
      if (!back) {
        back = new Map();
        for (const [c, gl] of uni) if (!back.has(gl) || c < (back.get(gl) ?? Infinity)) back.set(gl, c);
      }
      return back.get(g) ?? null;
    },
  };
}
