// Made-up drawings holding a placed PDF page, for placedPdf.check.ts and the application's placedPages.check.ts: nothing in them
// comes from a file. The block is laid out as Vectorworks lays it out (docs/formats/vwx-objects.md, "Placed PDF pages").

import { blankDrawing } from "./blank.ts";
import { setF64, setU16, setU32 } from "./bytes.ts";
import { openVwx } from "./index.ts";
import type { EditSession, Pt } from "./types.ts";

/** One value array of the block: its key, type (1 bytes, 8 i32, 0x13 f64) and values. */
export type BlockEntry = readonly [key: number, type: number, values: Uint8Array | readonly number[]];

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** A PDF of one page, `w` by `h` points, whose content is `content`. */
export function madeUpPdf(content = "1 0 0 rg 10 10 50 20 re f", w = 200, h = 100): Uint8Array {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Contents 4 0 R/Resources<<>>>>`,
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`,
  ];
  let s = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const from = s.length;
    s += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const xref = s.length;
  s += `xref\n0 5\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return ascii(s);
}

/** The body (after the record's header) of a `_fdp` block holding `entries`. */
export function blockBody(entries: readonly BlockEntry[]): Uint8Array {
  const parts = entries.map(([key, type, values]) => {
    const size = type === 1 ? 1 : type === 8 ? 4 : 8;
    const d = new Uint8Array(6 + values.length * size);
    setU16(d, 0, type);
    setU32(d, 2, values.length);
    for (let i = 0; i < values.length; i++) {
      if (size === 1) d[6 + i] = values[i];
      else if (size === 4) setU32(d, 6 + 4 * i, values[i]);
      else setF64(d, 6 + 8 * i, values[i]);
    }
    return { key, d };
  });
  const table = 6 * parts.length;
  const total = table + parts.reduce((n, p) => n + p.d.length, 0);
  // the tag, u16 5, the kind, the count and the length, then the entries and 6 bytes of 0
  const out = new Uint8Array(16 + total + 6);
  out.set(ascii("TDMD"), 0);
  setU16(out, 4, 5);
  out.set(ascii("_fdp"), 6);
  setU16(out, 10, parts.length);
  setU32(out, 12, total);
  let at = table;
  parts.forEach(({ key, d }, i) => {
    setU16(out, 16 + 6 * i, key);
    setU32(out, 16 + 6 * i + 2, at);
    out.set(d, 16 + at);
    at += d.length;
  });
  return out;
}

/** The block Vectorworks 2022 writes for `file`. */
export const usualBlock = (file: Uint8Array): BlockEntry[] => [
  [1, 1, file],
  [4, 8, [1]],
  [5, 8, [1]],
];

export interface MadeUp {
  /** the page's size in the drawing, mm */
  readonly width: number;
  readonly height: number;
  readonly at: Pt;
  /** degrees */
  readonly angle?: number;
  readonly block?: Uint8Array;
  /** the crop's corners in the object's own frame (x from its left edge, y from its middle) */
  readonly crop?: readonly Pt[];
}

/** Adds a placed PDF to `layer`; its id. */
export function addPlacedPdf(s: EditSession, layer: string, p: MadeUp): string {
  // the parts of the session a check needs that its type leaves out
  const x = s as unknown as {
    batch<T>(fn: () => T): T;
    plan(): unknown;
    object(id: string): unknown;
    newAux(type: number, body: Uint8Array): Uint8Array;
    addAux(plan: unknown, rec: unknown, aux: Uint8Array): void;
    commit(plan: unknown, scope: "objects", ids: string[], list: boolean): void;
  };
  const mark = (id: string, body: Uint8Array): void => {
    const plan = x.plan();
    x.addAux(plan, x.object(id), x.newAux(76, body));
    x.commit(plan, "objects", [id], true);
  };
  return x.batch(() => {
    const fields = [
      { name: "LineLength", type: 3, value: 1 },
      { name: "BoxWidth", type: 3, value: 1 },
    ] as const;
    const id = s.addPluginObject(layer, "__PDF", fields, { LineLength: p.width, BoxWidth: p.height }, p.at, p.angle ?? 0);
    const parts: string[] = [];
    if (p.crop) {
      const group = s.groupObjects([s.addObject(layer, { kind: "polygon", points: [...p.crop], closed: true })]);
      mark(group, ascii("rcll"));
      parts.push(group);
    }
    parts.push(s.addObject(layer, { kind: "rect", x0: 0, y0: -p.height / 2, x1: p.width, y1: p.height / 2 }));
    s.setPluginDrawing(id, parts);
    mark(id, p.block ?? blockBody(usualBlock(madeUpPdf())));
    return id;
  });
}

/** A drawing with one design layer at 1:50, for addPlacedPdf. */
export function pdfDrawing(): { s: EditSession; layer: string } {
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  return { s, layer: s.createLayer("Site", "design", 50) };
}
