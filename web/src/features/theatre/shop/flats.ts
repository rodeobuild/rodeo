// Scene Shop flats and platforms, worked out as parts: each piece's cut list of framing and skin (or lid), its front
// and back views (a platform's front and side) as lines and labels in a local frame, and its plan mark. A Hollywood
// flat has its stock on edge, its face the flat's depth; a Broadway flat has it flat, its face in the flat's plane.
// Pure: sizes in mm, and labels are written by the caller's `format`. The cut lists (flatParts, platformParts and
// their helpers) are in @rodeo.build/stage's shopFlats.ts, which stage.wasm runs when it is in use; the joinery
// (halving, dados, screws, cleats), the skin's grain and the stock's waste (cutlist.ts packs these) are left out.

import type { MarkerDrawing } from "@rodeo.build/stage/markerShapes";
import {
  BRACE_OVER_MM,
  CENTRE_STILE_OVER_MM,
  JOIST_MAX_MM,
  LID_MM,
  SHEET_LENGTH_MM,
  SHEET_WIDTH_MM,
  TOGGLE_MAX_MM,
  joistCount,
  legLength,
  legPositions,
  sheetPieces,
  togglesIn,
  type FlatSpec,
  type PlatformSpec,
  type ShopPart,
} from "@rodeo.build/stage/shopFlats";
import type { Pt } from "@rodeo.build/vwx";

export { flatParts, joistCount, legPositions, platformParts, sheetPieces, STOCK, stockText } from "@rodeo.build/stage/shopFlats";
export type { FlatSpec, PlatformSpec, ShopPart, Stock } from "@rodeo.build/stage/shopFlats";

export type ShopSpec = FlatSpec | PlatformSpec;

export const isFlat = (s: ShopSpec): s is FlatSpec => "style" in s;

/** A guard rail is normally required from 760 mm (30 in) up. */
const GUARD_RAIL_MM = 760;

/** What a platform needs a warning for: a guard rail's height, and a stand too low for legs. */
export function platformWarnings(spec: PlatformSpec): string[] {
  const warnings: string[] = [];
  if (spec.standMm >= GUARD_RAIL_MM) warnings.push(`The top is ${Math.round(spec.standMm)} mm high. Guard rails are normally needed from 760 mm (30 in).`);
  if (legLength(spec) <= 0) warnings.push("The stand is too low, so the platform has no legs.");
  return warnings;
}

/** A flat's framing members as boxes [x0, y0, x1, y1], from its bottom left corner. */
export function framing(s: FlatSpec): number[][] {
  const W = s.widthMm;
  const H = s.heightMm;
  const hollywood = s.style === "hollywood";
  const m = hollywood ? s.stock.thickMm : s.stock.faceMm;
  const clear = H - 2 * m;
  const T = togglesIn(clear, s.toggleMaxMm ?? TOGGLE_MAX_MM);
  const gap = (clear - T * m) / (T + 1);
  // toggle k's bottom edge, counting up from the bottom rail
  const toggleY = (k: number): number => m + k * gap + (k - 1) * m;
  const out: number[][] = [];
  if (hollywood) {
    out.push([0, 0, m, H], [W - m, 0, W, H], [m, 0, W - m, m], [m, H - m, W - m, H]);
    for (let k = 1; k <= T; k++) out.push([m, toggleY(k), W - m, toggleY(k) + m]);
    if (W > CENTRE_STILE_OVER_MM) {
      // the centre stile in pieces: from rail to toggle, toggle to toggle, toggle to rail
      let from = m;
      for (let k = 1; k <= T + 1; k++) {
        const to = k <= T ? toggleY(k) : H - m;
        out.push([W / 2 - m / 2, from, W / 2 + m / 2, to]);
        from = k <= T ? to + m : to;
      }
    }
  } else {
    out.push([0, 0, W, m], [0, H - m, W, H], [0, m, m, H - m], [W - m, m, W, H - m]);
    for (let k = 1; k <= T; k++) out.push([m, toggleY(k), W - m, toggleY(k) + m]);
  }
  return out;
}

/** Each drawing is lines, outlines and labels in its own frame, y up, mm. */
function empty(): MarkerDrawing {
  return { outlines: [], lines: [], circles: [], filled: [], texts: [] };
}

function box(d: MarkerDrawing, x0: number, y0: number, x1: number, y1: number): void {
  d.outlines.push([
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]);
}

function label(d: MarkerDrawing, at: Pt, text: string, height: number, angle?: number): void {
  d.texts.push({ at, text, height, justify: "centre", angle });
}

/** The overall width along the bottom and the height up the left, in `format`'s words. */
function overall(d: MarkerDrawing, w: number, h: number, labelMm: number, format: (mm: number) => string): void {
  label(d, { x: w / 2, y: -labelMm * 1.6 }, format(w), labelMm);
  label(d, { x: -labelMm * 1.6, y: h / 2 }, format(h), labelMm, 90);
}

/** Lines where a skin's sheets join, when it takes more than one sheet. */
function seams(d: MarkerDrawing, W: number, H: number): void {
  if (sheetPieces(W, H).length <= 1) return;
  for (let x = SHEET_WIDTH_MM; x < W; x += SHEET_WIDTH_MM) d.lines.push([{ x, y: 0 }, { x, y: H }]);
  for (let y = SHEET_LENGTH_MM; y < H; y += SHEET_LENGTH_MM) d.lines.push([{ x: 0, y }, { x: W, y }]);
}

/**
 * A piece's two views in a local frame, its bottom left corner at 0,0: for a flat its front (the skin, or the
 * framing when it has none) and back (the framing); for a platform its front (the end, with its corner legs)
 * and side (the long side, with its legs and braces). Each is titled and has its overall size, in `format`.
 */
export function elevation(spec: ShopSpec, labelMm: number, format: (mm: number) => string): { front: MarkerDrawing; back: MarkerDrawing } {
  if (isFlat(spec)) return flatElevation(spec, labelMm, format);
  return platformElevation(spec, labelMm, format);
}

function flatElevation(s: FlatSpec, labelMm: number, format: (mm: number) => string): { front: MarkerDrawing; back: MarkerDrawing } {
  const W = s.widthMm;
  const H = s.heightMm;
  const front = empty();
  const back = empty();
  const members = framing(s);
  for (const [x0, y0, x1, y1] of members) box(back, x0, y0, x1, y1);
  if (s.skin === "lauan") {
    box(front, 0, 0, W, H);
    seams(front, W, H);
  } else {
    for (const [x0, y0, x1, y1] of members) box(front, x0, y0, x1, y1);
  }
  overall(front, W, H, labelMm, format);
  overall(back, W, H, labelMm, format);
  label(front, { x: W / 2, y: H + labelMm * 1.6 }, "Front", labelMm);
  label(back, { x: W / 2, y: H + labelMm * 1.6 }, "Back", labelMm);
  return { front, back };
}

function platformElevation(s: PlatformSpec, labelMm: number, format: (mm: number) => string): { front: MarkerDrawing; back: MarkerDrawing } {
  const W = s.widthMm;
  const D = s.depthMm;
  const stand = s.standMm;
  const lid = s.lidThickMm ?? LID_MM;
  const legLen = legLength(s);
  const top = legLen + s.frameStock.faceMm;
  const front = empty();
  const side = empty();
  box(front, 0, top, W, top + lid);
  box(front, 0, legLen, W, top);
  box(side, 0, top, D, top + lid);
  box(side, 0, legLen, D, top);
  if (legLen > 0) {
    const legW = s.legStock.thickMm;
    box(front, 0, 0, legW, legLen);
    box(front, W - legW, 0, W, legLen);
    const legF = s.legStock.faceMm;
    const at = legPositions(s.legsPer, D, joistCount(D, s.joistMaxMm ?? JOIST_MAX_MM));
    const centres = at.map((p) => Math.min(Math.max(p - legF / 2, 0), D - legF) + legF / 2);
    for (const c of centres) box(side, c - legF / 2, 0, c + legF / 2, legLen);
    if (stand > BRACE_OVER_MM) {
      for (let i = 1; i < centres.length; i++) side.lines.push([{ x: centres[i - 1], y: legLen }, { x: centres[i], y: 0 }]);
    }
  }
  overall(front, W, stand, labelMm, format);
  overall(side, D, stand, labelMm, format);
  label(front, { x: W / 2, y: stand + labelMm * 1.6 }, "Front", labelMm);
  label(side, { x: D / 2, y: stand + labelMm * 1.6 }, "Side", labelMm);
  return { front, back: side };
}

/** A piece's plan mark: its footprint as a double line (two long sides and two ends), its name below. */
export function planMark(spec: ShopSpec, labelMm: number): MarkerDrawing {
  const d = empty();
  const W = spec.widthMm;
  const depth = isFlat(spec) ? (spec.style === "hollywood" ? spec.stock.faceMm : spec.stock.thickMm) : spec.depthMm;
  box(d, 0, 0, W, depth);
  label(d, { x: W / 2, y: -labelMm * 1.6 }, spec.name, labelMm);
  return d;
}

/** The notes that go with a piece's drawing: each part as a line of its mark, count, name, length and material. */
export function noteLines(parts: readonly ShopPart[], format: (mm: number) => string): string[] {
  return parts.map((p) => `${p.mark}  ${p.qty} x ${p.name}, ${format(p.lengthMm)}${p.widthMm ? ` x ${format(p.widthMm)}` : ""}, ${p.material}`);
}

/** A drawing moved by (dx, dy): its points and label anchors. */
export function moved(d: MarkerDrawing, dx: number, dy: number): MarkerDrawing {
  const p = (q: Pt): Pt => ({ x: q.x + dx, y: q.y + dy });
  return {
    outlines: d.outlines.map((o) => o.map(p)),
    lines: d.lines.map((l) => l.map(p)),
    circles: d.circles.map((c) => ({ center: p(c.center), radius: c.radius })),
    filled: d.filled.map((o) => o.map(p)),
    texts: d.texts.map((t) => ({ at: p(t.at), text: t.text, height: t.height, justify: t.justify, angle: t.angle })),
  };
}
