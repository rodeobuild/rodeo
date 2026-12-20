// Packing for the Scene Shop's cut lists (the pure part of shop/cutlist.ts, moved here). Lengths of solid stock go into
// the sticks it comes in, first fit with the longest cut first, a saw kerf between cuts on a stick and the shortest
// stick that holds the first cut. Sheets are nested on shelves, longest side first, each piece turned if that fits.
// Pure: lengths in mm, and prices are the caller's. Leaves out grain, knots, and offcuts kept for later. From
// stage.wasm when it is in use (cutStock, nestSheets and costOf each in one call, cutListOf for the whole list);
// the functions named ...Ts are the TypeScript bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A piece to cut: `qty` of them, each `lengthMm` long from a stick of `material`. */
export interface CutPiece {
  readonly mark: string;
  readonly material: string;
  readonly lengthMm: number;
  readonly qty: number;
}

export interface Cut {
  readonly mark: string;
  readonly lengthMm: number;
}

/** One stick bought: what is cut from it, and what is left over. */
export interface Stick {
  readonly material: string;
  readonly stockMm: number;
  readonly cuts: readonly Cut[];
  readonly offcutMm: number;
}

export interface CutResult {
  readonly sticks: readonly Stick[];
  /** pieces longer than the longest stick, one entry each */
  readonly tooLong: readonly CutPiece[];
  /** how many sticks of each length of each material */
  readonly byLength: readonly { readonly material: string; readonly stockMm: number; readonly count: number }[];
  /** the offcuts as a share of all the stick, 0 to 100 */
  readonly wastePct: number;
}

/** A rectangle to nest on a sheet: its size as drawn, the mark it's known by. */
export interface NestRect {
  readonly mark: string;
  readonly widthMm: number;
  readonly heightMm: number;
}

/** Where a rectangle sits on its sheet, from the sheet's bottom left corner, and whether it's turned. */
export interface Placed {
  readonly mark: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly turned: boolean;
}

export interface NestResult {
  readonly sheets: readonly (readonly Placed[])[];
  /** rectangles that don't fit a sheet either way round */
  readonly tooBig: readonly NestRect[];
  readonly wastePct: number;
}

/** A line of counts with a unit price each. */
export interface CostLine {
  readonly count: number;
  readonly unit: number;
}

/** The whole cut list: the sticks, the sheets (null when no sheet size was given) and the cost of the lines given. */
export interface CutList {
  readonly cut: CutResult;
  readonly nest: NestResult | null;
  readonly cost: number;
}

/** A sheet size and the rectangles to nest on it. */
export interface SheetJob {
  readonly rects: readonly NestRect[];
  readonly widthMm: number;
  readonly heightMm: number;
}

/** What stage.wasm answers for a cut, by index into the pieces and materials it was given. */
interface CutOut {
  readonly sticks: ArrayLike<number>;
  readonly tooLong: ArrayLike<number>;
  readonly byLength: ArrayLike<number>;
  readonly wastePct: number;
}

/** What stage.wasm answers for a nest: per sheet its count, then six numbers a piece. */
interface NestOut {
  readonly sheets: ArrayLike<number>;
  readonly tooBig: ArrayLike<number>;
  readonly wastePct: number;
}

/** The pieces as stage.wasm takes them: each material's index, length and count, with the materials' names. */
function cutInput(pieces: readonly CutPiece[], stockLengths: readonly number[], kerfMm: number) {
  const materials = [...new Set(pieces.map((p) => p.material))];
  const index = new Map(materials.map((m, i) => [m, i] as const));
  const flat = new Float64Array(3 * pieces.length);
  pieces.forEach((p, k) => {
    flat[3 * k] = index.get(p.material) ?? 0;
    flat[3 * k + 1] = p.lengthMm;
    flat[3 * k + 2] = p.qty;
  });
  return { materials, input: { materials, pieces: flat, stocks: Float64Array.from(stockLengths), kerfMm } };
}

/** The nest's rectangles as stage.wasm takes them: width and height, flat. */
function rectsOf(rects: readonly NestRect[]): Float64Array {
  const flat = new Float64Array(2 * rects.length);
  rects.forEach((r, k) => {
    flat[2 * k] = r.widthMm;
    flat[2 * k + 1] = r.heightMm;
  });
  return flat;
}

/** A cut from stage.wasm's answer, the pieces and materials it was given rebuilt as the objects they are. */
function cutResultOf(out: CutOut, pieces: readonly CutPiece[], materials: readonly string[]): CutResult {
  const sticks: Stick[] = [];
  const s = out.sticks;
  for (let at = 0; at < s.length; ) {
    const n = s[at + 3];
    const cuts: Cut[] = [];
    for (let k = 0; k < n; k++) {
      const p = pieces[s[at + 4 + k]];
      cuts.push({ mark: p.mark, lengthMm: p.lengthMm });
    }
    sticks.push({ material: materials[s[at]], stockMm: s[at + 1], cuts, offcutMm: s[at + 2] });
    at += 4 + n;
  }
  const tooLong: CutPiece[] = [];
  for (let k = 0; k < out.tooLong.length; k++) {
    const p = pieces[out.tooLong[k]];
    tooLong.push({ mark: p.mark, material: p.material, lengthMm: p.lengthMm, qty: 1 });
  }
  const byLength: { material: string; stockMm: number; count: number }[] = [];
  for (let k = 0; k < out.byLength.length; k += 3) {
    byLength.push({ material: materials[out.byLength[k]], stockMm: out.byLength[k + 1], count: out.byLength[k + 2] });
  }
  return { sticks, tooLong, byLength, wastePct: out.wastePct };
}

/** A nest from stage.wasm's answer, the rectangles rebuilt as the objects they were. */
function nestResultOf(out: NestOut, rects: readonly NestRect[]): NestResult {
  const sheets: (readonly Placed[])[] = [];
  const s = out.sheets;
  for (let at = 0; at < s.length; ) {
    const n = s[at];
    const placed: Placed[] = [];
    for (let k = 0; k < n; k++) {
      const b = at + 1 + 6 * k;
      const r = rects[s[b]];
      placed.push({ mark: r.mark, xMm: s[b + 1], yMm: s[b + 2], widthMm: s[b + 3], heightMm: s[b + 4], turned: s[b + 5] === 1 });
    }
    sheets.push(placed);
    at += 1 + 6 * n;
  }
  const tooBig: NestRect[] = [];
  for (let k = 0; k < out.tooBig.length; k++) tooBig.push(rects[out.tooBig[k]]);
  return { sheets, tooBig, wastePct: out.wastePct };
}

/**
 * Packs the pieces into sticks of the lengths given, by material. Each piece goes on the first stick with room
 * (a kerf between cuts counts against it); a new stick is the shortest length that holds the piece. From stage.wasm
 * when it is in use, in one call.
 */
export function cutStock(pieces: readonly CutPiece[], stockLengths: readonly number[], kerfMm: number): CutResult {
  const { materials, input } = cutInput(pieces, stockLengths, kerfMm);
  const out = wasm.call(5201, [input]);
  return out === NO_WASM ? cutStockTs(pieces, stockLengths, kerfMm) : cutResultOf(out as CutOut, pieces, materials);
}

/** cutStock's TypeScript body (the one that runs without stage.wasm). */
export function cutStockTs(pieces: readonly CutPiece[], stockLengths: readonly number[], kerfMm: number): CutResult {
  const stocks = [...new Set(stockLengths.map((n) => Math.round(n)).filter((n) => n > 0))].sort((a, b) => a - b);
  const longest = stocks.at(-1) ?? 0;
  const materials = [...new Set(pieces.map((p) => p.material))];
  const sticks: Stick[] = [];
  const tooLong: CutPiece[] = [];
  for (const material of materials) {
    const list: Cut[] = [];
    for (const p of pieces) {
      // a qty that isn't finite gives no pieces (it would never end)
      if (p.material !== material || !(p.lengthMm > 0) || !Number.isFinite(p.qty)) continue;
      for (let i = 0; i < p.qty; i++) list.push({ mark: p.mark, lengthMm: p.lengthMm });
    }
    // longest first; the sort is stable, so equal pieces keep their order
    list.sort((a, b) => b.lengthMm - a.lengthMm);
    const open: { stockMm: number; used: number; cuts: Cut[] }[] = [];
    for (const c of list) {
      if (c.lengthMm > longest) {
        tooLong.push({ mark: c.mark, material, lengthMm: c.lengthMm, qty: 1 });
        continue;
      }
      const home = open.find((s) => s.used + (s.cuts.length ? kerfMm : 0) + c.lengthMm <= s.stockMm);
      if (home) {
        home.used += (home.cuts.length ? kerfMm : 0) + c.lengthMm;
        home.cuts.push(c);
        continue;
      }
      const stockMm = stocks.find((s) => s >= c.lengthMm) ?? longest;
      open.push({ stockMm, used: c.lengthMm, cuts: [c] });
    }
    for (const s of open) sticks.push({ material, stockMm: s.stockMm, cuts: s.cuts, offcutMm: s.stockMm - s.used });
  }
  const totalStock = sticks.reduce((sum, s) => sum + s.stockMm, 0);
  const totalOffcut = sticks.reduce((sum, s) => sum + s.offcutMm, 0);
  const counts = new Map<string, { material: string; stockMm: number; count: number }>();
  for (const s of sticks) {
    const key = `${s.material}|${s.stockMm}`;
    const found = counts.get(key);
    if (found) found.count++;
    else counts.set(key, { material: s.material, stockMm: s.stockMm, count: 1 });
  }
  return {
    sticks,
    tooLong,
    byLength: [...counts.values()].sort((a, b) => (a.material < b.material ? -1 : a.material > b.material ? 1 : a.stockMm - b.stockMm)),
    wastePct: totalStock > 0 ? (totalOffcut / totalStock) * 100 : 0,
  };
}

/**
 * Nests rectangles on sheets in shelves: each takes the first shelf with room, else a new shelf on a sheet with
 * room above, else a new sheet. Longest side first; a rectangle turns when the turn fits. A kerf sits between
 * neighbours (not at the sheet's edge), so a row that needs the kerf too can't take a second piece. From stage.wasm
 * when it is in use, in one call.
 */
export function nestSheets(rects: readonly NestRect[], sheetW: number, sheetH: number, kerfMm: number): NestResult {
  const out = wasm.call(5202, [{ rects: rectsOf(rects), sheetW, sheetH, kerfMm }]);
  return out === NO_WASM ? nestSheetsTs(rects, sheetW, sheetH, kerfMm) : nestResultOf(out as NestOut, rects);
}

/** nestSheets' TypeScript body (the one that runs without stage.wasm). */
export function nestSheetsTs(rects: readonly NestRect[], sheetW: number, sheetH: number, kerfMm: number): NestResult {
  const tooBig: NestRect[] = [];
  const todo: NestRect[] = [];
  for (const r of rects) {
    const fits = (r.widthMm <= sheetW && r.heightMm <= sheetH) || (r.heightMm <= sheetW && r.widthMm <= sheetH);
    if (fits) todo.push(r);
    else tooBig.push(r);
  }
  todo.sort((a, b) => Math.max(b.widthMm, b.heightMm) - Math.max(a.widthMm, a.heightMm));
  const sheets: { shelves: { y: number; h: number; x: number }[]; placed: Placed[] }[] = [];
  const place = (sh: (typeof sheets)[number], shelf: { y: number; h: number; x: number }, r: NestRect, turned: boolean, x: number): void => {
    const w = turned ? r.heightMm : r.widthMm;
    const h = turned ? r.widthMm : r.heightMm;
    sh.placed.push({ mark: r.mark, xMm: x, yMm: shelf.y, widthMm: w, heightMm: h, turned });
    shelf.x = x + w + kerfMm;
  };
  for (const r of todo) {
    const options = [
      { turned: false, w: r.widthMm, h: r.heightMm },
      { turned: true, w: r.heightMm, h: r.widthMm },
    ];
    let done = false;
    // an existing shelf, first sheet first
    for (const sh of sheets) {
      for (const shelf of sh.shelves) {
        const o = options.find((opt) => opt.h <= shelf.h && shelf.x + opt.w <= sheetW);
        if (o) {
          place(sh, shelf, r, o.turned, shelf.x);
          done = true;
          break;
        }
      }
      if (done) break;
    }
    if (done) continue;
    // a new shelf on a sheet, the shorter turn first
    const byHeight = [...options].sort((a, b) => a.h - b.h);
    for (const sh of sheets) {
      const last = sh.shelves.at(-1);
      const y = last ? last.y + last.h + kerfMm : 0;
      const o = byHeight.find((opt) => opt.w <= sheetW && y + opt.h <= sheetH);
      if (o) {
        const shelf = { y, h: o.h, x: 0 };
        sh.shelves.push(shelf);
        place(sh, shelf, r, o.turned, 0);
        done = true;
        break;
      }
    }
    if (done) continue;
    const o = byHeight.find((opt) => opt.w <= sheetW && opt.h <= sheetH) as (typeof options)[number];
    const sh = { shelves: [] as { y: number; h: number; x: number }[], placed: [] as Placed[] };
    const shelf = { y: 0, h: o.h, x: 0 };
    sh.shelves.push(shelf);
    sheets.push(sh);
    place(sh, shelf, r, o.turned, 0);
  }
  const sheetArea = sheetW * sheetH;
  const used = todo.reduce((sum, r) => sum + r.widthMm * r.heightMm, 0);
  const total = sheets.length * sheetArea;
  return {
    sheets: sheets.map((s) => s.placed),
    tooBig,
    wastePct: total > 0 ? ((total - used) / total) * 100 : 0,
  };
}

/** A line of counts with a unit price each: the total (stage.wasm in one call, costOfTs without it). */
export function costOf(lines: readonly CostLine[]): number {
  const out = wasm.call(5203, [Float64Array.from(lines.flatMap((l) => [l.count, l.unit]))]);
  return out === NO_WASM ? costOfTs(lines) : (out as number);
}

/** costOf's TypeScript body (the one that runs without stage.wasm). */
export function costOfTs(lines: readonly CostLine[]): number {
  return lines.reduce((sum, l) => sum + l.count * l.unit, 0);
}

/**
 * The whole cut list in one call: the sticks for the pieces, the sheets for the rectangles (null when no sheet is
 * given), and the cost of the lines. From stage.wasm when it is in use.
 */
export function cutListOf(pieces: readonly CutPiece[], stockLengths: readonly number[], kerfMm: number, sheet: SheetJob | null, costs: readonly CostLine[]): CutList {
  const { materials, input } = cutInput(pieces, stockLengths, kerfMm);
  const out = wasm.call(5204, [
    {
      ...input,
      rects: sheet ? rectsOf(sheet.rects) : null,
      sheetW: sheet?.widthMm ?? 0,
      sheetH: sheet?.heightMm ?? 0,
      costs: Float64Array.from(costs.flatMap((l) => [l.count, l.unit])),
    },
  ]);
  if (out === NO_WASM) return cutListOfTs(pieces, stockLengths, kerfMm, sheet, costs);
  const o = out as { cut: CutOut; nest: NestOut | null; cost: number };
  return {
    cut: cutResultOf(o.cut, pieces, materials),
    nest: sheet && o.nest ? nestResultOf(o.nest, sheet.rects) : null,
    cost: o.cost,
  };
}

/** cutListOf's TypeScript body (the one that runs without stage.wasm). */
export function cutListOfTs(pieces: readonly CutPiece[], stockLengths: readonly number[], kerfMm: number, sheet: SheetJob | null, costs: readonly CostLine[]): CutList {
  return {
    cut: cutStockTs(pieces, stockLengths, kerfMm),
    nest: sheet ? nestSheetsTs(sheet.rects, sheet.widthMm, sheet.heightMm, kerfMm) : null,
    cost: costOfTs(costs),
  };
}
