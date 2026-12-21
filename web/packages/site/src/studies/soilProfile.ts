// The Soil Profile's own geometry, moved from kinds/soilProfile.ts: the grass blades along the column's top, the depth scale's ticks,
// the water table's triangle, and the name leaders of the layers and the water table (each entry's label centre, top first, and its
// leader). columnFrame routes it to site.wasm (module 51, op 5101, ../../rust/src/soil_column.rs), one call a frame; columnFrameTs
// is its TypeScript body, which the module answers to the bit. The boundaries (soilBoundaries, routed in module 25) come in as the
// last height of each; the layer fills, the marks, the labels' words and the axis's name stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { unit } from "../soilBoundaries.ts";
import { fastKept } from "../wasm.ts";

/** A water table's triangle and line: its height on paper, and the triangle's radius. */
export interface ColumnInput {
  /** the column's width and paper mm per metre, the total depth in metres */
  readonly width: number;
  readonly mmPerMetre: number;
  readonly total: number;
  readonly axisX: number;
  /** the depth scale's tick length (majors) and the leader gap, mm */
  readonly tick: number;
  readonly labelX: number;
  readonly gap: number;
  readonly blockH: number;
  /** -H: the base the labels are lifted back to */
  readonly base: number;
  readonly grass: boolean;
  /** the ticks: each depth in metres and whether it is a major tick */
  readonly ticks: readonly { readonly depth: number; readonly major: boolean }[];
  /** the water table's height on paper, or null when it is not drawn */
  readonly water: { readonly y: number; readonly radius: number } | null;
  /** the last height on paper of each boundary, top first (layers + 1 of them) */
  readonly boundaryEnds: readonly number[];
}

export interface ColumnEntry {
  /** the layer's index, or null for the water table */
  readonly layer: number | null;
  readonly centre: number;
  readonly from: Pt;
  readonly to: Pt;
}

export interface ColumnFrame {
  /** the grass's strokes, two a blade */
  readonly grass: [Pt, Pt][];
  /** the depth scale's strokes */
  readonly depth: [Pt, Pt][];
  /** the water table's triangle, or null */
  readonly triangle: [Pt, Pt, Pt] | null;
  /** the names' label centres and leaders, top first */
  readonly entries: ColumnEntry[];
}

/** labelCentres: each label's centre top first, pushed down so none is closer than `spacing`; the set lifted back if the last is below `base`. */
function labelCentres(mids: readonly number[], spacing: number, base: number): number[] {
  const out: number[] = [];
  mids.forEach((m, i) => out.push(i === 0 ? m : Math.min(m, out[i - 1]! - spacing)));
  const low = out.length ? out[out.length - 1]! : 0;
  const lift = low < base ? base - low : 0;
  return out.map((y) => y + lift);
}

/** The grass's strokes across a column of this width (two a blade): the same strokes whatever else the column holds. */
function grassTs(width: number): [Pt, Pt][] {
  const grass: [Pt, Pt][] = [];
  const step = Math.max(1.1, width / 160);
  let n = 0;
  for (let x = step / 2; x < width; x += step, n++) {
    const h = 1.5 + 1.0 * unit(n, 3);
    const lean = (unit(n, 4) - 0.5) * 1.0;
    grass.push([pt(x, 0), pt(x + lean, h)]);
    grass.push([pt(x + step * 0.35, 0), pt(x + step * 0.35 + lean * 0.5, h * 0.7)]);
  }
  return grass;
}

/** The last grass made, by its column's width: the blades depend on the width alone, so a redraw at the same width keeps them. */
let grassWidth = NaN;
let grassKept: [Pt, Pt][] = [];
function grassOf(width: number): [Pt, Pt][] {
  if (width !== grassWidth) {
    grassKept = grassTs(width);
    grassWidth = width;
  }
  return grassKept;
}

/** The TypeScript body: the same values as the module's answer. */
export function columnFrameTs(s: ColumnInput): ColumnFrame {
  const grass: [Pt, Pt][] = s.grass ? grassTs(s.width) : [];
  const depth: [Pt, Pt][] = s.ticks.map((t) => {
    const y = -t.depth * s.mmPerMetre;
    return [pt(s.axisX, y), pt(s.axisX - (t.major ? s.tick : s.tick * 0.55), y)];
  });
  let triangle: [Pt, Pt, Pt] | null = null;
  if (s.water) {
    const cx = s.width / 3;
    const r = s.water.radius;
    const yw = s.water.y;
    triangle = [pt(cx - r, yw), pt(cx + r, yw), pt(cx, yw - r * 1.4)];
  }
  const mids = s.boundaryEnds.slice(0, -1).map((y, i) => (y + s.boundaryEnds[i + 1]!) / 2);
  const entries0: { y: number; layer: number | null }[] = mids.map((y, i) => ({ y, layer: i }));
  if (s.water) entries0.push({ y: s.water.y, layer: null });
  entries0.sort((a, b) => b.y - a.y);
  const centres = labelCentres(entries0.map((e) => e.y), s.blockH, s.base);
  const entries: ColumnEntry[] = entries0.map((e, j) => {
    const y = e.layer === null ? s.water!.y : mids[e.layer]!;
    return { layer: e.layer, centre: centres[j]!, from: pt(s.width, y), to: pt(s.labelX - s.gap, centres[j]!) };
  });
  return { grass, depth, triangle, entries };
}

/** The column's geometry: site.wasm's answer (module 51, op 5101), or columnFrameTs when the module is not in. */
export function columnFrame(s: ColumnInput): ColumnFrame {
  // the grass is kept on this side (grassOf, by width) and not sent: the module answers the rest, the same numbers
  const flat: number[] = [s.width, s.mmPerMetre, s.total, s.axisX, s.tick, s.labelX, s.gap, s.blockH, s.base, 0, s.ticks.length];
  for (const t of s.ticks) flat.push(t.depth, t.major ? 1 : 0);
  flat.push(s.water ? 1 : 0, s.water?.y ?? 0, s.water?.radius ?? 0, s.boundaryEnds.length - 1, ...s.boundaryEnds);
  const out = fastKept(5101, flat);
  if (out === NO_WASM) return columnFrameTs(s);
  const geo = decodeColumn(out, s);
  return { ...geo, grass: s.grass ? grassOf(s.width) : [] };
}

/** The module's answer, decoded (see soil_column.rs for the layout). */
export function decodeColumn(f: Float64Array, s: ColumnInput): ColumnFrame {
  // read by index, in the module's order (no closure per number: this runs once a frame)
  let at = 0;
  const grass: [Pt, Pt][] = [];
  const nGrass = f[at++]!;
  for (let i = 0; i < nGrass; i++, at += 4) grass.push([pt(f[at]!, f[at + 1]!), pt(f[at + 2]!, f[at + 3]!)]);
  const depth: [Pt, Pt][] = [];
  const nDepth = f[at++]!;
  for (let i = 0; i < nDepth; i++, at += 4) depth.push([pt(f[at]!, f[at + 1]!), pt(f[at + 2]!, f[at + 3]!)]);
  const triangle: [Pt, Pt, Pt] | null = s.water ? [pt(f[at]!, f[at + 1]!), pt(f[at + 2]!, f[at + 3]!), pt(f[at + 4]!, f[at + 5]!)] : null;
  at += 6;
  const entries: ColumnEntry[] = [];
  const nEntries = f[at++]!;
  for (let i = 0; i < nEntries; i++, at += 6) {
    const layer = f[at]!;
    entries.push({ layer: layer < 0 ? null : layer, centre: f[at + 1]!, from: pt(f[at + 2]!, f[at + 3]!), to: pt(f[at + 4]!, f[at + 5]!) });
  }
  return { grass, depth, triangle, entries };
}
