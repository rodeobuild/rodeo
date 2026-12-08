// The layers of a style: the type-69 aux child of a slab style (102), a slab plug-in style (107) and a
// wall style (127). Each style keeps one block per layer, in order, after a u16 count at +0x50.
//
// Three block layouts are read, by the child's length (the file's year is in yearExport.ts):
//   2022:       blocks start at +0x52 and are 284 (0x11c) bytes long; the two edges are at +0x8e and
//               +0x96 in the block (checked on the four public 2022 default styles, one layer each).
//   2023-2025:  blocks start at +0x52 and are 294 (0x126) bytes long; the edges are at +0x98 and +0xa0,
//               the fill slots at +0xf4 and +0xf8, the u16 number at +0x80.
//   2026-2027:  blocks start at +0x54 and are 296 bytes long. The fields sit where the 2023 block's do
//               (checked on the public wall and slab styles of 2027); the two bytes more per block are
//               not known.
//
// In a block the 128-byte name is at +0x00 (empty in every public style, so the layers are unnamed, and its
// encoding is a guess: it is read as UTF-16 until a file with a named layer settles it).
// The two edges are the layer's start and end, measured from the style's reference line in the
// drawing's units (mm in the public files). A layer's end is the next layer's start, so the layers
// make one stack: the wall style's first layer starts at offset 100 and its two layers total 200.

import { f64, u16 } from "./bytes.ts";
import type { Rec } from "./records.ts";

/** the aux child that holds a style's layers */
export const STYLE_LAYERS = 69;
const COUNT_AT = 0x50;
const NAME_SIZE = 0x80;

/** where a block starts, how long it is, and where its fields sit inside it (null where not located) */
interface Layout {
  head: number;
  stride: number;
  edges: [number, number];
  number: number | null;
  fills: [number, number] | null;
}
const LAYOUTS: readonly Layout[] = [
  { head: 0x52, stride: 0x11c, edges: [0x8e, 0x96], number: null, fills: null },
  { head: 0x52, stride: 0x126, edges: [0x98, 0xa0], number: 0x80, fills: [0xf4, 0xf8] },
  { head: 0x54, stride: 0x128, edges: [0x98, 0xa0], number: 0x80, fills: [0xf4, 0xf8] },
];

/** One layer of a style. */
export interface StyleLayer {
  /** the name in the block's 128 bytes (empty in every public file) */
  name: string;
  /** the u16 at +0x80 (2023 to 2027 only; its order is not settled: 1 then 0 in 2023, 0 then 1 in 2027) */
  number: number | null;
  /** where the layer starts and ends, from the style's reference line */
  start: number;
  end: number;
  /** start - end: the layer's thickness */
  thickness: number;
  /** the fill slots (u16 each, 2023 to 2027 only) */
  fills: [number, number] | null;
}

/** The layout a child of `length` bytes holding `count` layers has, or null when it has none known. */
export function styleLayout(length: number, count: number): Layout | null {
  for (const layout of LAYOUTS) if (length === layout.head + count * layout.stride) return layout;
  return null;
}

/** The layers in a type-69 child's data, or null when its length is not a known layout or an edge doesn't read. */
export function readStyleLayers(d: Uint8Array): StyleLayer[] | null {
  if (d.length < COUNT_AT + 2) return null;
  const count = u16(d, COUNT_AT);
  const layout = styleLayout(d.length, count);
  if (!layout) return null;
  const out: StyleLayer[] = [];
  for (let i = 0; i < count; i++) {
    const at = layout.head + i * layout.stride;
    const start = f64(d, at + layout.edges[0]);
    const end = f64(d, at + layout.edges[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    out.push({
      name: blockName(d, at),
      number: layout.number === null ? null : u16(d, at + layout.number),
      start,
      end,
      thickness: start - end,
      fills: layout.fills === null ? null : [u16(d, at + layout.fills[0]), u16(d, at + layout.fills[1])],
    });
  }
  return out;
}

/** The layers of a style record (102, 107 or 127), from its type-69 child, or null when it has none it can read. */
export function styleLayersOf(rec: Rec): StyleLayer[] | null {
  const child = rec.children.find((c) => c.type === STYLE_LAYERS);
  return child ? readStyleLayers(child.data) : null;
}

/** True when each layer ends where the next starts: the layers make one solid stack. */
export function layersChain(layers: readonly StyleLayer[]): boolean {
  return layers.every((l, i) => i === 0 || layers[i - 1].end === l.start);
}

/** The total thickness of a stack of layers. */
export function stackThickness(layers: readonly StyleLayer[]): number {
  return layers.reduce((sum, l) => sum + l.thickness, 0);
}

/** The 128-byte name at a block's start, read as UTF-16 (unchecked: no public layer is named) to the first zero character. */
function blockName(d: Uint8Array, at: number): string {
  let s = "";
  for (let k = 0; k < NAME_SIZE && at + k + 2 <= d.length; k += 2) {
    const c = d[at + k] | (d[at + k + 1] << 8);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}
