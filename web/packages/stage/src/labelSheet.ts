// The sums behind ConnectCAD's label sheets (connectcad/labelShapes.ts and labels.ts): where each label of a worksheet
// goes on its page, whether a sheet's labels run off the page or overlap, and the outlines Create Labels draws for each
// page and label cell. Pure: the formats and rows stay in the editor. The module (stage.wasm module 59, ops 5901, 5902 and 5904,
// rust/src/label_sheet.rs) takes the sheet's numbers; the ...Ts functions are the bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A label sheet's geometry, mm: the page, the labels across and down, the margins and offsets, the labels' size and pitch, and copies. */
export interface SheetGeometry {
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly across: number;
  readonly down: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly left: number;
  readonly top: number;
  readonly labelWidth: number;
  readonly labelHeight: number;
  readonly hPitch: number;
  readonly vPitch: number;
  readonly copies: number;
}

/** A count taken as a whole number of at least 1 (1 when it isn't finite). */
export function whole(n: number): number {
  return Math.max(1, Math.round(Number.isFinite(n) ? n : 1));
}

/** One label's place: its row of the worksheet, its page, and its top left on the page (mm, y down). */
export interface LabelPlace {
  readonly row: number;
  readonly page: number;
  readonly x: number;
  readonly y: number;
}

/** The places of the labels of `count` rows, each row's copies in turn, filling a page before the next. */
export function labelPlaces(s: SheetGeometry, count: number): LabelPlace[] {
  const table = Float64Array.of(s.across, s.down, s.copies, s.left, s.offsetX, s.top, s.offsetY, s.hPitch, s.vPitch, count);
  const got = wasm.call(5901, [table]);
  if (got === NO_WASM) return labelPlacesTs(s, count);
  const f = got as Float64Array;
  const out: LabelPlace[] = [];
  for (let e = 0; e < f.length; e += 4) out.push({ row: f[e], page: f[e + 1], x: f[e + 2], y: f[e + 3] });
  return out;
}

export function labelPlacesTs(s: SheetGeometry, count: number): LabelPlace[] {
  const copies = whole(s.copies);
  const across = whole(s.across);
  const n = whole(s.across) * whole(s.down);
  return Array.from({ length: count * copies }, (_, i) => {
    const j = i % n;
    const col = j % across;
    const line = Math.floor(j / across);
    return { row: Math.floor(i / copies), page: Math.floor(i / n), x: s.left + s.offsetX + col * s.hPitch, y: s.top + s.offsetY + line * s.vPitch };
  });
}

/** Whether a sheet's labels run off its page, and whether two of them overlap (the editor words each). */
export function sheetFlags(s: SheetGeometry): { offPage: boolean; overlap: boolean } {
  const got = wasm.call(5902, [Float64Array.of(s.across, s.down, s.left, s.offsetX, s.top, s.offsetY, s.hPitch, s.vPitch, s.labelWidth, s.labelHeight, s.pageWidth, s.pageHeight)]);
  const f = got === NO_WASM ? sheetFlagsTs(s) : (got as Float64Array);
  return { offPage: f[0] === 1, overlap: f[1] === 1 };
}

export function sheetFlagsTs(s: SheetGeometry): number[] {
  const right = s.left + s.offsetX + (whole(s.across) - 1) * s.hPitch + s.labelWidth;
  const bottom = s.top + s.offsetY + (whole(s.down) - 1) * s.vPitch + s.labelHeight;
  const off = right > s.pageWidth + 0.01 || bottom > s.pageHeight + 0.01;
  const overlap = (whole(s.across) > 1 && s.hPitch < s.labelWidth - 0.01) || (whole(s.down) > 1 && s.vPitch < s.labelHeight - 0.01);
  return [off ? 1 : 0, overlap ? 1 : 0];
}

/** A page's outline: its four corners, and each label cell's four corners, from the page's origin (mm, y up is negative). */
export interface PageOutline {
  readonly page: readonly { x: number; y: number }[];
  readonly cells: readonly (readonly { x: number; y: number }[])[];
}

/** The outlines of `origins.length` pages, each from its origin (x, y), in the order Create Labels draws them. */
// pageOutlines' axis tables (module 59, op 5904), kept between calls: a whole-numbered sheet's column offsets then its line
// offsets. The module answers only these; each page's corners are objects the caller hands to the drawing, so they are
// built here, with the origin added in the TypeScript body's order (bit for bit).
let outlineIn = new Float64Array(8);
let outlineAxes = new Float64Array(64);

export function pageOutlines(s: SheetGeometry, origins: readonly { x: number; y: number }[]): PageOutline[] {
  const across = s.across;
  const down = s.down;
  if (!(Number.isInteger(across) && across >= 1 && Number.isInteger(down) && down >= 1 && across * down <= 1e6)) return pageOutlinesTs(s, origins);
  outlineIn[0] = across;
  outlineIn[1] = down;
  outlineIn[2] = s.left;
  outlineIn[3] = s.offsetX;
  outlineIn[4] = s.top;
  outlineIn[5] = s.offsetY;
  outlineIn[6] = s.hPitch;
  outlineIn[7] = s.vPitch;
  let got = wasm.fastInto(5904, outlineIn, outlineAxes);
  if (got < 0) return pageOutlinesTs(s, origins);
  if (got > outlineAxes.length) {
    outlineAxes = new Float64Array(got);
    got = wasm.fastInto(5904, outlineIn, outlineAxes);
    if (got < 0) return pageOutlinesTs(s, origins);
  }
  const axes = outlineAxes;
  const out: PageOutline[] = [];
  for (const o of origins) {
    // the same sums as pageOutlinesTs: (o.x + left + offsetX) + column offset; o.y - (top + offsetY + line offset)
    const bx = o.x + s.left + s.offsetX;
    const cells: { x: number; y: number }[][] = [];
    for (let l = 0; l < down; l++) {
      const y = o.y - axes[across + l]!;
      for (let c = 0; c < across; c++) {
        const x = bx + axes[c]!;
        cells.push(rect(x, y, x + s.labelWidth, y - s.labelHeight));
      }
    }
    out.push({ page: rect(o.x, o.y, o.x + s.pageWidth, o.y - s.pageHeight), cells });
  }
  return out;
}

/** rect in drawLabels: the corners top left, top right, bottom right, bottom left */
const rect = (x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

export function pageOutlinesTs(s: SheetGeometry, origins: readonly { x: number; y: number }[]): PageOutline[] {
  return origins.map((o) => {
    const page = rect(o.x, o.y, o.x + s.pageWidth, o.y - s.pageHeight);
    const cells: { x: number; y: number }[][] = [];
    for (let j = 0; j < s.across * s.down; j++) {
      const x = o.x + s.left + s.offsetX + (j % s.across) * s.hPitch;
      const y = o.y - (s.top + s.offsetY + Math.floor(j / s.across) * s.vPitch);
      cells.push(rect(x, y, x + s.labelWidth, y - s.labelHeight));
    }
    return { page, cells };
  });
}
