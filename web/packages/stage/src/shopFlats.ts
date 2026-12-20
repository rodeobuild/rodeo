// Scene Shop flats and platforms as cut lists (the cut-list part of shop/flats.ts, moved here): each piece's parts of
// framing and skin (or lid), and where its legs and joists go. Pure: sizes in mm; the stock's names are written here.
// Leaves out joinery (halving, dados, screws, cleats), the skin's grain, and the stock's waste (shopCutlist.ts packs
// these). From stage.wasm when it is in use (flatParts, platformParts, legPositions, joistCount and sheetPieces, each
// in one call); the ...Ts functions are the TypeScript bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Solid stock, mm: its thickness and its face (the wider side). A 1x3 is 19 x 64. */
export interface Stock {
  readonly thickMm: number;
  readonly faceMm: number;
}

/** The stock a shop offers, by the name it's sold under. */
export const STOCK: Readonly<Record<string, Stock>> = {
  "1x3": { thickMm: 19, faceMm: 64 },
  "1x4": { thickMm: 19, faceMm: 89 },
  "2x4": { thickMm: 38, faceMm: 89 },
  "4x4": { thickMm: 89, faceMm: 89 },
};

/** A stock's name and size as a cut list writes it: "1x3 (19 x 64 mm)". */
export function stockText(s: Stock): string {
  const name = Object.keys(STOCK).find((k) => STOCK[k].thickMm === s.thickMm && STOCK[k].faceMm === s.faceMm);
  const size = `${s.thickMm} x ${s.faceMm} mm`;
  return name ? `${name} (${size})` : size;
}

/** A sheet of ply or lauan, mm: 4 by 8 feet. */
export const SHEET_WIDTH_MM = 1219;
export const SHEET_LENGTH_MM = 2438;
/** Toggles keep at most 4 feet between them; a Hollywood flat wider than that gets a centre stile. */
export const TOGGLE_MAX_MM = 1219;
export const CENTRE_STILE_OVER_MM = 1219;
/** A platform's joists are at most 406 mm (16 in) apart, its legs at most 2438 mm (8 ft), and it has braces over 600 mm high. */
export const JOIST_MAX_MM = 406;
export const LEG_SPAN_MAX_MM = 2438;
export const BRACE_OVER_MM = 600;
export const LID_MM = 19;

export interface FlatSpec {
  readonly name: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly style: "hollywood" | "broadway";
  readonly stock: Stock;
  readonly skin: "lauan" | "none";
  readonly skinThickMm: number;
  /** the most the toggles may be apart, mm (1219 when not set) */
  readonly toggleMaxMm?: number;
}

export interface PlatformSpec {
  readonly name: string;
  /** along the front */
  readonly widthMm: number;
  /** front to back */
  readonly depthMm: number;
  /** the lid's top above the floor */
  readonly standMm: number;
  /** mm (406 when not set) */
  readonly joistMaxMm?: number;
  /** mm (19 when not set) */
  readonly lidThickMm?: number;
  readonly frameStock: Stock;
  readonly legStock: Stock;
  readonly legsPer: "corners" | "grid";
}

/** One line of a cut list: `qty` pieces of one length. A sheet part also has a width; its length is its height. */
export interface ShopPart {
  readonly mark: string;
  readonly name: string;
  readonly material: string;
  readonly lengthMm: number;
  readonly widthMm?: number;
  readonly qty: number;
}

/** Adds a stock line when it has pieces and a length. */
function line(out: ShopPart[], mark: string, name: string, material: string, lengthMm: number, qty: number): void {
  if (qty > 0 && lengthMm > 0) out.push({ mark, name, material, lengthMm: Math.round(lengthMm), qty });
}

/** Sheets a w x h panel needs: one sheet where it fits either way round, else pieces no bigger than a sheet. */
export function sheetPieces(w: number, h: number): { widthMm: number; lengthMm: number }[] {
  const flat = wasm.call(5209, [Float64Array.of(w, h)]);
  if (flat === NO_WASM) return sheetPiecesTs(w, h);
  const f = flat as Float64Array;
  const out: { widthMm: number; lengthMm: number }[] = [];
  for (let k = 0; k < f.length; k += 2) out.push({ widthMm: f[k], lengthMm: f[k + 1] });
  return out;
}

/** sheetPieces' TypeScript body (the one that runs without stage.wasm). */
export function sheetPiecesTs(w: number, h: number): { widthMm: number; lengthMm: number }[] {
  // a panel that isn't a finite size gives no sheets (the loops below would never end on it)
  if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) return [];
  const fits = (a: number, b: number): boolean => a <= SHEET_WIDTH_MM && b <= SHEET_LENGTH_MM;
  if (fits(w, h) || fits(h, w)) return [{ widthMm: w, lengthMm: h }];
  const out: { widthMm: number; lengthMm: number }[] = [];
  for (let x = 0; x < w; x += SHEET_WIDTH_MM) {
    for (let y = 0; y < h; y += SHEET_LENGTH_MM) out.push({ widthMm: Math.min(SHEET_WIDTH_MM, w - x), lengthMm: Math.min(SHEET_LENGTH_MM, h - y) });
  }
  return out;
}

/** Adds the sheets a panel needs, one line per size; the marks number the sizes when there are several. */
function sheetLines(out: ShopPart[], mark: string, name: string, material: string, w: number, h: number): void {
  const sizes = new Map<string, { widthMm: number; lengthMm: number; qty: number }>();
  for (const p of sheetPiecesTs(w, h)) {
    const widthMm = Math.round(p.widthMm);
    const lengthMm = Math.round(p.lengthMm);
    const key = `${widthMm}x${lengthMm}`;
    const found = sizes.get(key);
    if (found) found.qty++;
    else sizes.set(key, { widthMm, lengthMm, qty: 1 });
  }
  const many = sizes.size > 1;
  let n = 0;
  for (const s of sizes.values()) {
    n++;
    out.push({ mark: many ? `${mark}${n}` : mark, name, material, lengthMm: s.lengthMm, widthMm: s.widthMm, qty: s.qty });
  }
}

/** Toggles that keep the clear height's spaces at most `max` apart: the spaces are one more than the toggles. */
export function togglesIn(clearMm: number, maxMm: number): number {
  return Math.max(0, Math.ceil(clearMm / maxMm) - 1);
}

/** The height of a platform's legs: the stand less its lid and its frame's depth. */
export function legLength(s: PlatformSpec): number {
  return s.standMm - (s.lidThickMm ?? LID_MM) - s.frameStock.faceMm;
}

/** Joists between the long rails, spaced at most `maxMm` apart along the depth. From stage.wasm when it is in use. */
export function joistCount(depthMm: number, maxMm: number): number {
  const out = wasm.call(5208, [Float64Array.of(depthMm, maxMm)]);
  return out === NO_WASM ? joistCountTs(depthMm, maxMm) : (out as number);
}

/** joistCount's TypeScript body (the one that runs without stage.wasm). */
export function joistCountTs(depthMm: number, maxMm: number): number {
  return Math.max(0, Math.ceil(depthMm / maxMm) - 1);
}

/** Where the legs stand along a long rail, from its front end: the corners, the spans cut to at most 2438 mm, and (on a grid) under each joist. From stage.wasm when it is in use. */
export function legPositions(legsPer: "corners" | "grid", depthMm: number, joists: number): number[] {
  const out = wasm.call(5207, [Float64Array.of(legsPer === "grid" ? 1 : 0, depthMm, joists)]);
  return out === NO_WASM ? legPositionsTs(legsPer, depthMm, joists) : Array.from(out as Float64Array);
}

/** legPositions' TypeScript body (the one that runs without stage.wasm). */
export function legPositionsTs(legsPer: "corners" | "grid", depthMm: number, joists: number): number[] {
  // a depth that isn't a finite length gives no legs (the loops below would never end on it)
  if (!(depthMm > 0) || !Number.isFinite(depthMm)) return [];
  const n = Number.isFinite(joists) ? joists : 0;
  const at = new Set<number>([0, depthMm]);
  const spans = Math.max(1, Math.ceil(depthMm / LEG_SPAN_MAX_MM));
  for (let k = 1; k < spans; k++) at.add((depthMm * k) / spans);
  if (legsPer === "grid") for (let k = 1; k <= n; k++) at.add((depthMm * k) / (n + 1));
  return [...at].sort((a, b) => a - b);
}

/**
 * A flat's cut list. Hollywood (stock on edge): two stiles the full height, two rails between them, toggles
 * between the rails, and over 1219 mm wide a centre stile cut in pieces between the toggles. Broadway (stock
 * flat, face out): two rails the full width, two stiles between them, toggles between the stiles, and four
 * corner blocks. A lauan skin covers the face, in sheets. From stage.wasm when it is in use, in one call.
 */
export function flatParts(spec: FlatSpec): ShopPart[] {
  const input = {
    hollywood: spec.style === "hollywood" ? 1 : 0,
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    thickMm: spec.stock.thickMm,
    faceMm: spec.stock.faceMm,
    toggleMaxMm: spec.toggleMaxMm ?? TOGGLE_MAX_MM,
    material: stockText(spec.stock),
    skin: spec.skin === "lauan" ? 1 : 0,
    skinMaterial: `lauan ${spec.skinThickMm} mm`,
  };
  const out = wasm.call(5205, [input]);
  return out === NO_WASM ? flatPartsTs(spec) : (out as ShopPart[]);
}

/** flatParts' TypeScript body (the one that runs without stage.wasm). */
export function flatPartsTs(spec: FlatSpec): ShopPart[] {
  const W = spec.widthMm;
  const H = spec.heightMm;
  const { thickMm: t, faceMm: f } = spec.stock;
  const material = stockText(spec.stock);
  const max = spec.toggleMaxMm ?? TOGGLE_MAX_MM;
  const out: ShopPart[] = [];
  if (spec.style === "hollywood") {
    const clear = H - 2 * t;
    const toggles = togglesIn(clear, max);
    line(out, "S", "Stile", material, H, 2);
    line(out, "R", "Rail", material, W - 2 * t, 2);
    line(out, "T", "Toggle", material, W - 2 * t, toggles);
    if (W > CENTRE_STILE_OVER_MM) line(out, "C", "Centre stile piece", material, (clear - toggles * t) / (toggles + 1), toggles + 1);
  } else {
    const clear = H - 2 * f;
    line(out, "R", "Rail", material, W, 2);
    line(out, "S", "Stile", material, clear, 2);
    line(out, "T", "Toggle", material, W - 2 * f, togglesIn(clear, max));
    line(out, "B", "Corner block", material, f, 4);
  }
  if (spec.skin === "lauan") sheetLines(out, "K", "Skin sheet", `lauan ${spec.skinThickMm} mm`, W, H);
  return out;
}

/**
 * A platform's cut list. The long rails run the depth at each side; the end rails and the joists run across
 * between them, the joists spaced along the depth. The lid is sheets; the legs stand under the long rails at
 * the corners and wherever a span would pass 2438 mm (or under each joist on a grid). Over 600 mm high, one
 * diagonal brace per bay on each long side. From stage.wasm when it is in use, in one call.
 */
export function platformParts(spec: PlatformSpec): ShopPart[] {
  const input = {
    widthMm: spec.widthMm,
    depthMm: spec.depthMm,
    standMm: spec.standMm,
    joistMaxMm: spec.joistMaxMm ?? JOIST_MAX_MM,
    lidThickMm: spec.lidThickMm ?? LID_MM,
    frameThickMm: spec.frameStock.thickMm,
    frameFaceMm: spec.frameStock.faceMm,
    grid: spec.legsPer === "grid" ? 1 : 0,
    frameMaterial: stockText(spec.frameStock),
    legMaterial: stockText(spec.legStock),
    lidMaterial: `plywood ${spec.lidThickMm ?? LID_MM} mm`,
  };
  const out = wasm.call(5206, [input]);
  return out === NO_WASM ? platformPartsTs(spec) : (out as ShopPart[]);
}

/** platformParts' TypeScript body (the one that runs without stage.wasm). */
export function platformPartsTs(spec: PlatformSpec): ShopPart[] {
  const W = spec.widthMm;
  const D = spec.depthMm;
  const frame = stockText(spec.frameStock);
  const legs = stockText(spec.legStock);
  const legLen = legLength(spec);
  const joists = joistCountTs(D, spec.joistMaxMm ?? JOIST_MAX_MM);
  const across = W - 2 * spec.frameStock.thickMm;
  const out: ShopPart[] = [];
  line(out, "LR", "Long rail", frame, D, 2);
  line(out, "ER", "End rail", frame, across, 2);
  line(out, "J", "Joist", frame, across, joists);
  sheetLines(out, "LID", "Lid sheet", `plywood ${spec.lidThickMm ?? LID_MM} mm`, W, D);
  const at = legPositionsTs(spec.legsPer, D, joists);
  line(out, "L", "Leg", legs, legLen, 2 * at.length);
  if (spec.standMm > BRACE_OVER_MM) {
    const lengths = new Map<number, number>();
    for (let i = 1; i < at.length; i++) {
      const len = Math.round(Math.hypot(at[i] - at[i - 1], legLen));
      lengths.set(len, (lengths.get(len) ?? 0) + 2);
    }
    for (const [len, qty] of lengths) line(out, "B", "Diagonal brace", legs, len, qty);
  }
  return out;
}
