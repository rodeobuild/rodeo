// A curved wall's solids and plan from plain numbers: each layer's pieces between its openings (and above and below them), the plan
// of each layer's band with its outline and paler fill (broken at doorways), each opening's sides and glass, and the mark's anchor.
// The editor's curved wall kind (features/building/kinds/curvedWall.ts) reads its Values, parses the openings and the layers, and
// sets the info. building.wasm's op 2801 (rust/src/curved_wall.rs, module 28) builds a whole wall in one call; the TypeScript below
// is what runs when the module is not in use or hands the wall over.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { planLine, planPoly, planText, prism, pt, type Face, type PlanItem } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** An opening: its middle along the centre line, its width and height, its sill above the wall's foot (mm). */
export interface CurvedOpening {
  readonly at: number;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
}

/** A piece of the centre line between two marks, from `sa` to `sb` along it (mm), and the index of the opening it is in (-1 for none). */
export interface CurvedInterval {
  readonly sa: number;
  readonly sb: number;
  readonly cut: number;
}

/** One layer: its name and material, its paler plan fill (#rrggbb), its thickness and its top and bottom offsets (mm). */
export interface CurvedLayer {
  readonly name: string;
  readonly material: string;
  readonly fill: string;
  readonly thickness: number;
  readonly topOffset: number;
  readonly bottomOffset: number;
}

/** A curved wall's worked-out settings: its arc (centre, radius, start angle, sweep), its length, its thickness, height and foot. */
export interface CurvedWallInput {
  readonly c: Pt;
  readonly r: number;
  readonly a0: number;
  readonly sweep: number;
  readonly len: number;
  readonly thickness: number;
  readonly height: number;
  readonly bottom: number;
  /** +1 when the first layer is on the outside of the arc, -1 when it is on the inside */
  readonly side: number;
  readonly layers: readonly CurvedLayer[];
  readonly openings: readonly CurvedOpening[];
  readonly intervals: readonly CurvedInterval[];
  readonly scale: number;
  /** the mark's text, trimmed (blank for none) */
  readonly mark: string;
}

/** The solids by layer (one list of faces each), and the plan. */
export interface CurvedWallGeometry {
  readonly solids: Face[][];
  readonly plan: PlanItem[];
}

/** The centre line cut into pieces: evenly spaced pieces no longer than `smooth` (8 to 128 of them), and the sides of every opening. */
export function curvedMarks(len: number, smooth: number, openings: readonly CurvedOpening[]): CurvedInterval[] {
  const n = Math.min(128, Math.max(8, Math.ceil(len / smooth)));
  const raw = [0, len];
  for (let i = 1; i < n; i++) raw.push((len * i) / n);
  for (const o of openings) raw.push(o.at - o.width / 2, o.at + o.width / 2);
  const clampd = raw.map((s) => Math.min(len, Math.max(0, s))).sort((a, b) => a - b);
  const marks: number[] = [];
  for (const s of clampd) if (!marks.length || s - marks[marks.length - 1] > 0.01) marks.push(s);
  if (marks[marks.length - 1] < len) marks.push(len);
  const intervals: CurvedInterval[] = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const [sa, sb] = [marks[i], marks[i + 1]];
    const mid = (sa + sb) / 2;
    const cut = openings.findIndex((o) => mid > o.at - o.width / 2 && mid < o.at + o.width / 2);
    intervals.push({ sa, sb, cut });
  }
  return intervals;
}

/** The radius `u` mm across the wall from the first layer's face (u = 0); the centre line is at half the thickness. */
const radiusAt = (w: CurvedWallInput, u: number): number => w.r + w.side * (w.thickness / 2 - u);

/** The point at radius `r` on the arc `s` mm along the centre line from the start. */
function pointAt(w: CurvedWallInput, r: number, s: number): Pt {
  const a = w.a0 + (w.sweep * s) / w.len;
  return pt(w.c.x + r * Math.cos(a), w.c.y + r * Math.sin(a));
}

/** Each layer's band between its two radii, from the outside (ro) to the inside (ri). */
function bandOf(w: CurvedWallInput, layerIndex: number): { ro: number; ri: number } {
  let u = 0;
  for (let i = 0; i < layerIndex; i++) u += w.layers[i].thickness;
  const a = radiusAt(w, u);
  const b = radiusAt(w, u + w.layers[layerIndex].thickness);
  return { ro: Math.max(a, b), ri: Math.min(a, b) };
}

/** A curved wall's solids and plan, in TypeScript. The module (op 2801) gives the same values to the bit. */
export function curvedWallGeometryTs(w: CurvedWallInput): CurvedWallGeometry {
  const solids: Face[][] = w.layers.map((layer, li) => {
    const zb = w.bottom + layer.bottomOffset;
    const zt = w.bottom + w.height - layer.topOffset;
    const { ro, ri } = bandOf(w, li);
    const faces: Face[] = [];
    for (const iv of w.intervals) {
      const ring = [pointAt(w, ro, iv.sa), pointAt(w, ro, iv.sb), pointAt(w, ri, iv.sb), pointAt(w, ri, iv.sa)];
      if (iv.cut < 0) {
        faces.push(...prism(ring, zb, zt));
        continue;
      }
      // the layer is left out from the sill to the head of the opening: what is below and above it stays
      const cut = w.openings[iv.cut];
      const sill = w.bottom + cut.sill;
      const head = sill + cut.height;
      const lowTop = Math.min(zt, sill);
      if (lowTop > zb) faces.push(...prism(ring, zb, lowTop));
      const highBottom = Math.max(zb, head);
      if (zt > highBottom) faces.push(...prism(ring, highBottom, zt));
    }
    return faces;
  });

  const plan: PlanItem[] = [];
  w.layers.forEach((layer, li) => {
    const { ro, ri } = bandOf(w, li);
    const ink = { weight: 0.25, fill: layer.fill };
    const runs: number[][] = [];
    let run: number[] | null = null;
    for (const iv of w.intervals) {
      if (iv.cut >= 0 && w.openings[iv.cut].sill === 0) {
        if (run) runs.push(run);
        run = null;
        continue;
      }
      if (!run) run = [iv.sa];
      run.push(iv.sb);
    }
    if (run) runs.push(run);
    for (const marks of runs) {
      const ring = [...marks.map((s) => pointAt(w, ro, s)), ...[...marks].reverse().map((s) => pointAt(w, ri, s))];
      plan.push(planPoly(ring, true, ink));
    }
  });
  const wallOuter = Math.max(radiusAt(w, 0), radiusAt(w, w.thickness));
  const wallInner = Math.min(radiusAt(w, 0), radiusAt(w, w.thickness));
  for (const o of w.openings) {
    if (o.sill === 0) continue;
    const [s1, s2] = [o.at - o.width / 2, o.at + o.width / 2];
    plan.push(planLine(pointAt(w, wallInner, s1), pointAt(w, wallOuter, s1), { weight: 0.13 }));
    plan.push(planLine(pointAt(w, wallInner, s2), pointAt(w, wallOuter, s2), { weight: 0.13 }));
    const glass = [...new Set(w.intervals.flatMap((iv) => [iv.sa, iv.sb]))].filter((s) => s >= s1 - 1e-6 && s <= s2 + 1e-6).sort((a, b) => a - b);
    plan.push(planPoly(glass.map((s) => pointAt(w, w.r, s)), false, { weight: 0.13 }));
  }
  if (w.mark) plan.push(planText(pointAt(w, wallOuter + 5 * w.scale, w.len / 2), w.mark, 2.5 * w.scale));
  return { solids, plan };
}

/** The numbers the module reads (see rust/src/curved_wall.rs). */
export function curvedWallNumbers(w: CurvedWallInput): Float64Array {
  const head = [w.c.x, w.c.y, w.r, w.a0, w.sweep, w.len, w.thickness, w.height, w.bottom, w.side, w.scale, w.layers.length];
  for (const l of w.layers) head.push(l.thickness, l.topOffset, l.bottomOffset);
  head.push(w.openings.length);
  for (const o of w.openings) head.push(o.at, o.width, o.height, o.sill);
  head.push(w.intervals.length);
  for (const iv of w.intervals) head.push(iv.sa, iv.sb, iv.cut);
  return Float64Array.from(head);
}

/** The module's answer (op 2801), as the wire gives it. */
interface WireCurvedWall {
  readonly counts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly {
    readonly op: number;
    readonly pts?: ArrayLike<number>;
    readonly closed?: boolean;
    readonly weight?: number;
    readonly fill?: number;
  }[];
  readonly markAt: ArrayLike<number>;
}

/** A curved wall's solids and plan from the module's answer. */
function curvedFromWire(o: WireCurvedWall, w: CurvedWallInput): CurvedWallGeometry {
  const coords = Float64Array.from(o.coords);
  const lens = Float64Array.from(o.faceLens);
  let face = 0;
  let at = 0;
  const solids: Face[][] = [];
  for (let li = 0; li < w.layers.length; li++) {
    const faces: Face[] = [];
    for (let j = 0; j < o.counts[li]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    solids.push(faces);
  }
  const plan: PlanItem[] = [];
  for (const p0 of o.plan) {
    const p: Pt[] = [];
    if (p0.pts) for (let k = 0; k < p0.pts.length; k += 2) p.push({ x: p0.pts[k], y: p0.pts[k + 1] });
    if (p0.op === 0) {
      const ink = p0.fill === undefined || p0.fill < 0 ? { weight: p0.weight! } : { weight: p0.weight!, fill: w.layers[p0.fill].fill };
      plan.push(planPoly(p, p0.closed!, ink));
    } else {
      plan.push(planLine(p[0], p[1], { weight: p0.weight! }));
    }
  }
  if (w.mark) plan.push(planText(pt(o.markAt[0], o.markAt[1]), w.mark, 2.5 * w.scale));
  return { solids, plan };
}

/** A curved wall's geometry: building.wasm's op 2801 when it is in use, else (or when it hands the wall over) curvedWallGeometryTs. */
export function curvedWallGeometry(w: CurvedWallInput): CurvedWallGeometry {
  const out = wasm.call(2801, [curvedWallNumbers(w)]);
  if (out === NO_WASM) return curvedWallGeometryTs(w);
  return curvedFromWire(out as WireCurvedWall, w);
}

/** The module's wall, strictly: throws where the module would hand the wall to the TypeScript (for the check). */
export function curvedWallGeometryWasm(w: CurvedWallInput): CurvedWallGeometry {
  return curvedFromWire(wasm.strict(2801, [curvedWallNumbers(w)]) as WireCurvedWall, w);
}
