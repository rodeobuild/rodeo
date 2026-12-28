// A TrueType font embedded in a PDF: a WOFF or TrueType file opened as its tables, and the subset of it that a
// drawing's glyphs need. The subset keeps every glyph's number (so the PDF maps CIDs to glyphs with /Identity),
// leaves the outlines of glyphs nothing draws empty, and ends at the last one used. A composite glyph keeps the
// glyphs it is made of. From the OpenType and WOFF 1.0 specifications.

import { inflate } from "@rodeo.build/codecs";

/** A font's tables by tag, and what its widths and descriptor need. */
export interface EmbedFont {
  readonly tables: ReadonlyMap<string, Uint8Array>;
  readonly unitsPerEm: number;
  readonly numGlyphs: number;
  /** font units */
  readonly bbox: readonly [number, number, number, number];
  readonly ascent: number;
  readonly descent: number;
  /** a glyph's advance width in font units */
  width(gid: number): number;
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
const tagAt = (b: Uint8Array, at: number): string => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/** The tables of a WOFF 1.0 file or of a TrueType font file. */
function tablesOf(file: Uint8Array): Map<string, Uint8Array> {
  const v = view(file);
  const woff = tagAt(file, 0) === "wOFF";
  const count = v.getUint16(woff ? 12 : 4);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    const at = woff ? 44 + 20 * i : 12 + 16 * i;
    if (woff) {
      const from = v.getUint32(at + 4);
      const stored = v.getUint32(at + 8);
      const length = v.getUint32(at + 12);
      const bytes = file.subarray(from, from + stored);
      out.set(tagAt(file, at), stored < length ? inflate(bytes) : bytes);
    } else {
      const from = v.getUint32(at + 8);
      out.set(tagAt(file, at), file.subarray(from, from + v.getUint32(at + 12)));
    }
  }
  return out;
}

/** A font file of these tables (a TrueType sfnt: what HarfBuzz reads and what a PDF embeds). */
export function sfnt(tables: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort();
  const pad = (n: number): number => (n + 3) & ~3;
  const head = 12 + 16 * tags.length;
  const out = new Uint8Array(tags.reduce((n, t) => n + pad(tables.get(t)!.length), head));
  const v = view(out);
  v.setUint32(0, 0x00010000);
  const power = 2 ** Math.floor(Math.log2(tags.length || 1));
  v.setUint16(4, tags.length);
  v.setUint16(6, power * 16);
  v.setUint16(8, Math.log2(power));
  v.setUint16(10, tags.length * 16 - power * 16);
  let at = head;
  tags.forEach((tag, i) => {
    const data = tables.get(tag)!;
    out.set(data, at);
    let sum = 0;
    for (let k = 0; k < pad(data.length); k += 4) sum = (sum + v.getUint32(at + k)) >>> 0;
    const row = 12 + 16 * i;
    for (let k = 0; k < 4; k++) out[row + k] = tag.charCodeAt(k);
    v.setUint32(row + 4, sum);
    v.setUint32(row + 8, at);
    v.setUint32(row + 12, data.length);
    at += pad(data.length);
  });
  return out;
}

/** Opens a WOFF or TrueType file with TrueType (glyf) outlines; throws for one without. */
export function embedFont(file: Uint8Array): EmbedFont {
  const tables = tablesOf(file);
  const need = (tag: string): Uint8Array => {
    const t = tables.get(tag);
    if (!t) throw new Error(`the font has no ${tag} table`);
    return t;
  };
  need("glyf");
  need("loca");
  const head = view(need("head"));
  const hhea = view(need("hhea"));
  const hmtx = view(need("hmtx"));
  const numGlyphs = view(need("maxp")).getUint16(4);
  const metrics = hhea.getUint16(34);
  return {
    tables,
    numGlyphs,
    unitsPerEm: head.getUint16(18),
    bbox: [head.getInt16(36), head.getInt16(38), head.getInt16(40), head.getInt16(42)],
    ascent: hhea.getInt16(4),
    descent: hhea.getInt16(6),
    width: (gid) => hmtx.getUint16(4 * Math.min(gid, metrics - 1)),
  };
}

/** The font with the outlines of `gids` (and of what they are made of), as a TrueType file. */
export function subsetFont(font: EmbedFont, gids: Iterable<number>): Uint8Array {
  const glyf = font.tables.get("glyf")!;
  const loca = view(font.tables.get("loca")!);
  const long = view(font.tables.get("head")!).getInt16(50) !== 0;
  const offset = (gid: number): number => (long ? loca.getUint32(4 * gid) : 2 * loca.getUint16(2 * gid));
  const outline = (gid: number): Uint8Array => glyf.subarray(offset(gid), offset(gid + 1));

  const used = new Set<number>([0]);
  const todo = [...gids];
  while (todo.length > 0) {
    const gid = todo.pop()!;
    if (used.has(gid) || gid >= font.numGlyphs) continue;
    used.add(gid);
    const g = outline(gid);
    if (g.length < 10 || view(g).getInt16(0) >= 0) continue;
    // a composite glyph: its parts, each a flags word, a glyph number, two offsets and a transform
    const v = view(g);
    for (let at = 10, flags = 0x20; flags & 0x20; ) {
      flags = v.getUint16(at);
      todo.push(v.getUint16(at + 2));
      at += 4 + (flags & 0x1 ? 4 : 2) + (flags & 0x8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
    }
  }

  const count = Math.max(...used) + 1;
  const pad = (n: number): number => (n + 3) & ~3;
  let size = 0;
  for (const gid of used) size += pad(outline(gid).length);
  const newGlyf = new Uint8Array(size);
  const newLoca = new Uint8Array(4 * (count + 1));
  const newHmtx = new Uint8Array(4 * count);
  const hmtx = view(font.tables.get("hmtx")!);
  const metrics = view(font.tables.get("hhea")!).getUint16(34);
  let at = 0;
  for (let gid = 0; gid < count; gid++) {
    view(newLoca).setUint32(4 * gid, at);
    if (used.has(gid)) {
      newGlyf.set(outline(gid), at);
      at += pad(outline(gid).length);
    }
    view(newHmtx).setUint16(4 * gid, font.width(gid));
    const bearing = gid < metrics ? 4 * gid + 2 : 4 * metrics + 2 * (gid - metrics);
    view(newHmtx).setInt16(4 * gid + 2, bearing + 2 <= hmtx.byteLength ? hmtx.getInt16(bearing) : 0);
  }
  view(newLoca).setUint32(4 * count, at);

  const out = new Map<string, Uint8Array>([["glyf", newGlyf], ["loca", newLoca], ["hmtx", newHmtx]]);
  const copy = (tag: string, change?: (v: DataView) => void): void => {
    const t = font.tables.get(tag);
    if (!t) return;
    // a copy: slice() of a Node Buffer would share the font's own bytes
    const c = new Uint8Array(t);
    change?.(view(c));
    out.set(tag, c);
  };
  copy("head", (v) => {
    v.setUint32(8, 0); // checkSumAdjustment: readers don't check an embedded font's
    v.setInt16(50, 1); // long loca offsets
  });
  copy("hhea", (v) => v.setUint16(34, count));
  copy("maxp", (v) => v.setUint16(4, count));
  copy("cvt ");
  copy("fpgm");
  copy("prep");
  return sfnt(out);
}
