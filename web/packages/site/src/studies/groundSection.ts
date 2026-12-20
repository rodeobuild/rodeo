// The ground section's geometry, moved from kinds/groundSection.ts: the water table's line and its mark, the tree beside the
// building, the building's outline, its foundation blocks and toe, the horizontal scale bar and the depth scale's ticks. The
// surface is surfaceAt (groundSection.ts); the strata's boundaries stay in boundaryMetres (module 27). sectionFrame is one
// module call a frame (site.wasm module 38, op 3801, ../../rust/src/section_frame.rs); sectionFrameTs is the body it answers to
// the bit. The labels, colours, the layers' names and the words stay in the editor's kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { wasm } from "../wasm.ts";
import { surfaceAt, type Geo } from "../groundSection.ts";

/** One block of a foundation: its tag (1 concrete, 2 the basement's ground) and its rectangle x0, y0, x1, y1. */
export interface FoundationBlock {
  readonly tag: 1 | 2;
  readonly r: readonly [number, number, number, number];
}

export interface SectionInput {
  readonly geo: Geo;
  /** the section's total thickness (the layers' sum): the water table shows above it */
  readonly total: number;
  /** the drawing's scale: metres to paper, and the text sizes */
  readonly k: number;
  readonly text: number;
  readonly small: number;
  readonly waterTable: number;
  readonly building: "none" | "pad" | "basement" | "piles";
  readonly foundDepth: number;
  readonly tree: boolean;
  /** the base and the surface's first point, on paper (mm) */
  readonly base: number;
  readonly s0: number;
  /** the scale bar's length in metres, and the depth scale's step in metres */
  readonly barLength: number;
  readonly depthStep: number;
}

export interface SectionFrame {
  /** the water table's line, sixty points from the left edge; empty when none is shown */
  readonly water: readonly Pt[];
  /** the mark on the water table: a triangle, and the label's anchor */
  readonly waterMark: { readonly triangle: readonly Pt[]; readonly label: Pt };
  readonly tree: { readonly trunk: readonly [number, number, number, number]; readonly crown: { readonly centre: Pt; readonly radius: number }; readonly roots: readonly (readonly [Pt, Pt])[] } | null;
  readonly building: { readonly outline: readonly [number, number, number, number]; readonly toe: Pt; readonly blocks: readonly FoundationBlock[] } | null;
  readonly bar: { readonly yb: number; readonly tick: number; readonly line: readonly [Pt, Pt]; readonly ticks: readonly (readonly [Pt, Pt])[] };
  readonly depth: { readonly axis: readonly [Pt, Pt]; readonly ticks: readonly { readonly metres: number; readonly seg: readonly [Pt, Pt]; readonly label: Pt }[] };
}

const kindCode = (b: SectionInput["building"]): number => (b === "pad" ? 1 : b === "basement" ? 2 : b === "piles" ? 3 : 0);

/** The section's geometry in TypeScript: the same values as the module's answer. */
export function sectionFrameTs(s: SectionInput): SectionFrame {
  const { geo: g, k, text, small, base, s0 } = s;
  const Wm = g.width;
  const waterAt = (x: number): number => g.relief / 2 + 0.3 * (surfaceAt(g, x) - g.relief / 2) - s.waterTable;
  const showWater = s.waterTable > 0 && s.waterTable < s.total;
  const xs = Array.from({ length: 60 }, (_, i) => (Wm * i) / 59);
  const water = showWater ? xs.map((x) => pt(x * k, waterAt(x) * k)) : [];
  const tx = Wm / 3;
  const cx = tx * k;
  const yw = waterAt(tx) * k;
  const r = Math.max(1.2, text * 0.7);
  const triangle = [pt(cx - r, yw), pt(cx + r, yw), pt(cx, yw - r * 1.4)];
  const waterMark = { triangle, label: pt(cx, yw + r + small * 0.4) };

  const xc = Wm / 2;
  const gl = surfaceAt(g, xc);
  const bw = Math.min(9, 0.3 * Wm);
  const bx0 = xc - bw / 2;
  const bx1 = xc + bw / 2;
  const txTree = 0.2 * Wm;
  const hasBuilding = s.building !== "none";
  const treeOn = s.tree && Wm >= 8 && Wm <= 150 && (!hasBuilding || txTree + 2.7 < bx0);
  let tree: SectionFrame["tree"] = null;
  if (treeOn) {
    const gt = surfaceAt(g, txTree);
    tree = {
      trunk: [(txTree - 0.175) * k, gt * k, (txTree + 0.175) * k, (gt + 3) * k],
      crown: { centre: pt(txTree * k, (gt + 3 + 2.2) * k), radius: 2.2 * k },
      roots: [-1, -0.5, 0.5, 1].map((dx) => [pt(txTree * k, gt * k), pt((txTree + dx) * k, (gt - 1.2) * k)] as const),
    };
  }

  let building: SectionFrame["building"] = null;
  if (hasBuilding) {
    const fd = s.foundDepth;
    const kind = kindCode(s.building);
    const blocks: FoundationBlock[] = [];
    if (kind === 1) {
      for (const x of [bx0, bx1]) blocks.push({ tag: 1, r: [(x - 0.6) * k, (gl - fd) * k, (x + 0.6) * k, gl * k] });
    } else if (kind === 2) {
      blocks.push({ tag: 1, r: [bx0 * k, (gl - fd) * k, bx1 * k, gl * k] });
      blocks.push({ tag: 2, r: [(bx0 + 0.4) * k, (gl - fd + 0.4) * k, (bx1 - 0.4) * k, (gl - 0.4) * k] });
    } else if (kind === 3) {
      blocks.push({ tag: 1, r: [bx0 * k, (gl - 0.6) * k, bx1 * k, gl * k] });
      for (let i = 0; i < 4; i++) {
        const xp = bx0 + (bw * (i + 0.5)) / 4;
        blocks.push({ tag: 1, r: [(xp - 0.3) * k, (gl - fd) * k, (xp + 0.3) * k, (gl - 0.6) * k] });
      }
    }
    const xT = kind === 3 ? bx0 + (bw * 7) / 8 : bx1;
    building = { outline: [bx0 * k, gl * k, bx1 * k, (gl + 7) * k], toe: pt(xT * k, (gl - fd) * k), blocks };
  }

  const yb = base - text * 2.2;
  const tk = text * 0.5;
  const bar = {
    yb,
    tick: tk,
    line: [pt(0, yb), pt(s.barLength * k, yb)] as const,
    ticks: [0, s.barLength / 2, s.barLength].map((d) => [pt(d * k, yb), pt(d * k, yb - tk)] as const),
  };

  const axisX = -text * 1.2;
  const tick = text * 0.5;
  const deep = (s0 - base) / k;
  const ticks: { metres: number; seg: readonly [Pt, Pt]; label: Pt }[] = [];
  for (let j = 0; j * s.depthStep <= deep + 1e-9; j++) {
    const d = j * s.depthStep;
    const y = s0 - d * k;
    ticks.push({ metres: d, seg: [pt(axisX, y), pt(axisX - tick, y)], label: pt(axisX - tick - small * 0.6, y) });
  }
  return { water, waterMark, tree, building, bar, depth: { axis: [pt(axisX, s0), pt(axisX, base)], ticks } };
}

/** The section's geometry: site.wasm's answer (module 38, op 3801), or sectionFrameTs when the module is not in. */
export function sectionFrame(s: SectionInput): SectionFrame {
  const { geo: g, k, text, small, base, s0 } = s;
  const flat = Float64Array.of(
    k,
    g.width,
    g.relief,
    g.seed,
    s.waterTable,
    text,
    small,
    kindCode(s.building),
    s.foundDepth,
    s.tree ? 1 : 0,
    base,
    s0,
    s.barLength,
    s.depthStep,
    s.total,
    0,
    0,
    0,
    0,
  );
  const out = wasm.call(3801, [flat]);
  if (out === NO_WASM) return sectionFrameTs(s);
  return decodeSection(out as Float64Array, s);
}

/** The module's answer, decoded (see section_frame.rs for the layout). */
export function decodeSection(f: Float64Array, s: SectionInput): SectionFrame {
  let at = 0;
  const next = (): number => f[at++]!;
  const point = (): Pt => {
    const x = next();
    return pt(x, next());
  };
  const rect4 = (): [number, number, number, number] => [next(), next(), next(), next()];
  const seg = (): [Pt, Pt] => {
    const a = point();
    return [a, point()];
  };
  const waterCount = next();
  const water: Pt[] = [];
  for (let i = 0; i < waterCount; i++) water.push(point());
  const triangle = [point(), point(), point()];
  const waterMark = { triangle, label: point() };
  let tree: SectionFrame["tree"] = null;
  if (next() === 1) {
    const trunk = rect4();
    const centre = point();
    const radius = next();
    const roots = [seg(), seg(), seg(), seg()];
    tree = { trunk, crown: { centre, radius }, roots };
  }
  let building: SectionFrame["building"] = null;
  if (next() === 1) {
    const outline = rect4();
    const toe = point();
    const count = next();
    const blocks: FoundationBlock[] = [];
    for (let i = 0; i < count; i++) {
      const tag = next() as 1 | 2;
      blocks.push({ tag, r: rect4() });
    }
    building = { outline, toe, blocks };
  }
  const yb = next();
  const tick = next();
  const line = seg();
  const ticks = [seg(), seg(), seg()];
  const depthCount = next();
  const axis = seg();
  const depthTicks: { metres: number; seg: readonly [Pt, Pt]; label: Pt }[] = [];
  for (let j = 0; j < depthCount; j++) {
    next(); // the tick's height: its segment and label carry it
    const sg = seg();
    const label = point();
    depthTicks.push({ metres: j * s.depthStep, seg: sg, label });
  }
  return { water, waterMark, tree, building, bar: { yb, tick, line, ticks }, depth: { axis, ticks: depthTicks } };
}
