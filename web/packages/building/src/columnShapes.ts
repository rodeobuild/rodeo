// A column's geometry from plain numbers and labels: the parts (the solids of its foot, shaft and capital) and the plan
// (the section, what is wider than the shaft dashed, the centre cross and the mark) and the section's area. The editor's
// column kind (features/building/kinds/column.ts) reads its Values, sets the info and the problems; this file builds the
// rest. building.wasm's op 3701 (rust/src/column.rs) gives the same values to the bit, one call per redraw, and the
// TypeScript below is what runs when the module is not in use or hands the column over.
//
// A column stands with its origin at the centre of its foot. Classical builds its own base and capital (a plinth, a base
// ring, a tapering shaft, a capital with an abacus); the others are a prism of their section from Bottom to the top, with an
// optional plinth under and capital over (the sizes given already resolved to 0 where switched off).

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { faceAt, arcPoints, boundsOfTs, box, circleRing, cylinder, planDashes, planLine, planPoly, planText, prism, pt, rectRing, ringArea, type Face, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** The shapes, in the order the kind lists them (a shape's index is the number the module reads); a shape it does not know is built as Rectangular. */
export const COLUMN_SHAPES = ["Rectangular", "Round", "Steel I-Section", "Steel Box", "Classical"] as const;
/** the roles of the parts, in the order the module numbers them */
export const COLUMN_ROLES = ["Plinth", "Base", "Shaft", "Capital"] as const;

/** The settings the geometry reads. The base and capital sizes are 0 where they are switched off. */
export interface ColumnInput {
  readonly shape: string;
  readonly bottom: number;
  readonly height: number;
  readonly width: number;
  readonly depth: number;
  readonly diameter: number;
  readonly sides: number;
  readonly web: number;
  readonly flange: number;
  readonly baseHeight: number;
  readonly baseSize: number;
  readonly capHeight: number;
  readonly capSize: number;
  readonly scale: number;
  readonly mark: string;
  /** the material's label (every part is that material) and its tint (the section's fill) */
  readonly material: string;
  readonly tint: string;
}

export interface ColumnGeometry {
  readonly plan: PlanItem[];
  readonly solids: SolidPart[];
  /** the section's area, mm² */
  readonly area: number;
}

/** A part as the geometry builds it: its role code and its faces. */
interface Part {
  readonly role: number;
  readonly faces: Face[];
}

/** The outline of a steel I-section, counter-clockwise: flanges of width `w`, the web `tw` thick. */
export function iRing(w: number, d: number, tf: number, tw: number): Pt[] {
  const [hw, hd, hv] = [w / 2, d / 2, tw / 2];
  return [
    pt(-hw, -hd), pt(hw, -hd), pt(hw, -hd + tf), pt(hv, -hd + tf),
    pt(hv, hd - tf), pt(hw, hd - tf), pt(hw, hd), pt(-hw, hd),
    pt(-hw, hd - tf), pt(-hv, hd - tf), pt(-hv, -hd + tf), pt(-hw, -hd + tf),
  ];
}

/** The solid between two rings of the same corners, one at each height: a tapering shaft. */
function loft(bottom: readonly Pt[], top: readonly Pt[], z0: number, z1: number): Face[] {
  const faces: Face[] = [];
  const n = bottom.length;
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    faces.push([bottom[k].x, bottom[k].y, z0, bottom[m].x, bottom[m].y, z0, top[m].x, top[m].y, z1, top[k].x, top[k].y, z1]);
  }
  faces.push(top.flatMap((p) => [p.x, p.y, z1]), [...bottom].reverse().flatMap((p) => [p.x, p.y, z0]));
  return faces;
}

/** The inks of the section's outline and of the hole in it (kind's sectionInk, the white hole). */
const sectionInk = (tint: string) => ({ weight: 0.35, fill: tint, opacity: 0.25 });
const HOLE_INK = { weight: 0.35, fill: "#ffffff", opacity: 1 };
/** a dashed outline's ink */
const DASH_INK = { weight: 0.18 };

/** The parts, the plan items (without the cross and the mark) and the area, built in TypeScript. */
function partsTs(i: ColumnInput): { parts: Part[]; items: PlanItem[]; area: number } {
  const shape = i.shape;
  const b = i.bottom;
  const H = i.height;
  const n = Math.round(i.sides);
  const scale = i.scale;
  const origin = pt(0, 0);
  const parts: Part[] = [];
  const items: PlanItem[] = [];
  const part = (role: number, faces: Face[]): void => {
    if (faces.length) parts.push({ role, faces });
  };
  // a dashed outline (its points closed by the caller): what is wider than the shaft
  const dashed = (points: readonly Pt[]): PlanItem => planDashes(points, 3 * scale, 1.5 * scale, DASH_INK);
  let area: number;

  if (shape === "Classical") {
    const d = i.diameter;
    const plinthTop = b + 0.4 * d;
    const baseMid = plinthTop + 0.15 * d;
    const shaft0 = baseMid + 0.15 * d;
    const cap0 = b + H - 0.22 * d;
    const echinusTop = cap0 + 0.12 * d;
    const plinthSide = 1.6 * d;
    const abacus = 1.35 * d;
    part(0, box(-plinthSide / 2, -plinthSide / 2, b, plinthSide / 2, plinthSide / 2, plinthTop));
    part(1, [...cylinder(origin, 0.65 * d, plinthTop, baseMid, n), ...cylinder(origin, 0.575 * d, baseMid, shaft0, n)]);
    part(2, loft(circleRing(origin, d / 2, n), circleRing(origin, 0.425 * d, n), shaft0, cap0));
    part(3, [...cylinder(origin, 0.575 * d, cap0, echinusTop, n), ...box(-abacus / 2, -abacus / 2, echinusTop, abacus / 2, abacus / 2, b + H)]);
    // the shaft as it stands 1.2 m up (clamped to the shaft), and what is wider than it dashed
    const cutZ = Math.min(Math.max(b + 1200, shaft0), cap0);
    const t = (cutZ - shaft0) / (cap0 - shaft0);
    items.push(planPoly(circleRing(origin, (d / 2) * (1 - t) + 0.425 * d * t, n), true, sectionInk(i.tint)));
    items.push(dashed(arcPoints(origin, 0.65 * d, 0, 360, 48)), dashed(arcPoints(origin, 0.575 * d, 0, 360, 48)));
    const plinthRing = rectRing(-plinthSide / 2, -plinthSide / 2, plinthSide / 2, plinthSide / 2);
    items.push(dashed([...plinthRing, plinthRing[0]]));
    const abacusRing = rectRing(-abacus / 2, -abacus / 2, abacus / 2, abacus / 2);
    items.push(dashed([...abacusRing, abacusRing[0]]));
    area = Math.abs(ringArea(circleRing(origin, d / 2, n)));
  } else {
    const W = i.width;
    const D = i.depth;
    const d = i.diameter;
    const web = i.web;
    const flange = i.flange;
    const bH = i.baseHeight;
    const bs = i.baseSize;
    const cH = i.capHeight;
    const cs = i.capSize;
    const shaft0 = b + bH;
    const shaft1 = b + H - cH;
    let outline: Pt[];
    let hole: Pt[] | null = null;
    let extent: number;
    if (shape === "Round") {
      outline = circleRing(origin, d / 2, n);
      extent = d;
    } else if (shape === "Steel I-Section") {
      outline = iRing(W, D, flange, web);
      extent = Math.max(W, D);
    } else {
      outline = rectRing(-W / 2, -D / 2, W / 2, D / 2);
      if (shape === "Steel Box") hole = rectRing(-W / 2 + web, -D / 2 + web, W / 2 - web, D / 2 - web);
      extent = Math.max(W, D);
    }
    if (bH > 0) part(0, box(-bs / 2, -bs / 2, b, bs / 2, bs / 2, shaft0));
    part(2, prism(outline, shaft0, shaft1, hole ? [hole] : []));
    if (cH > 0) part(3, box(-cs / 2, -cs / 2, shaft1, cs / 2, cs / 2, b + H));
    items.push(planPoly(outline, true, sectionInk(i.tint)));
    if (hole) items.push(planPoly(hole, true, HOLE_INK));
    if (bH > 0 && bs > extent) {
      const ring = rectRing(-bs / 2, -bs / 2, bs / 2, bs / 2);
      items.push(dashed([...ring, ring[0]]));
    }
    if (cH > 0 && cs > extent) {
      const ring = rectRing(-cs / 2, -cs / 2, cs / 2, cs / 2);
      items.push(dashed([...ring, ring[0]]));
    }
    area = Math.abs(ringArea(outline)) - (hole ? Math.abs(ringArea(hole)) : 0);
  }
  return { parts, items, area };
}

/** The solids, the plan (with the centre cross and the mark) from the parts and the plan items. */
/** The box round a column's solids (kit.ts's boundsOf), or null with none. */
type Bounds = { min: [number, number, number]; max: [number, number, number] };
/** The solids, the plan (with the centre cross and the mark) from the parts and the plan items; bb is the box round the solids. */
function finish(i: ColumnInput, parts: readonly Part[], items: PlanItem[], area: number, bb: Bounds | null): ColumnGeometry {
  const solids: SolidPart[] = parts.map((p) => ({ role: COLUMN_ROLES[p.role], material: i.material, faces: p.faces }));
  const plan = [...items];
  const scale = i.scale;
  // the centre cross
  plan.push(planLine(pt(-2 * scale, 0), pt(2 * scale, 0), { weight: 0.13 }), planLine(pt(0, -2 * scale), pt(0, 2 * scale), { weight: 0.13 }));
  const mark = i.mark.trim();
  if (mark && bb) plan.push(planText(pt(bb.max[0] + 2.5 * scale, 0), mark, 2.5 * scale, { align: "left" }));
  return { plan, solids, area };
}

/** The column's geometry, built in TypeScript. The module (op 3701) gives the same values to the bit. */
export function columnGeometryTs(i: ColumnInput): ColumnGeometry {
  const { parts, items, area } = partsTs(i);
  return finish(i, parts, items, area, boundsOfTs(parts.flatMap((p) => p.faces)));
}

/** The numbers the module reads: the shape's index (-1 for one it does not know), the Bottom, Height, Width, Depth, Diameter, sides, Web, Flange, the base and capital (their heights and sizes, 0 where off) and the scale. */
export function columnNumbers(i: ColumnInput): Float64Array {
  const a = new Float64Array(14);
  a[0] = COLUMN_SHAPES.indexOf(i.shape as (typeof COLUMN_SHAPES)[number]);
  a[1] = i.bottom;
  a[2] = i.height;
  a[3] = i.width;
  a[4] = i.depth;
  a[5] = i.diameter;
  a[6] = Math.round(i.sides);
  a[7] = i.web;
  a[8] = i.flange;
  a[9] = i.baseHeight;
  a[10] = i.baseSize;
  a[11] = i.capHeight;
  a[12] = i.capSize;
  a[13] = i.scale;
  return a;
}

/** The module's answer (op 3701) on the fast lane, flat: the area; the part count; each part's role and face count; every face's corner count, then every coordinate; the plan's item count; each item's op, its count of numbers and the numbers (x y pairs), and for a dashed run (op 3) its gap count and the gaps (rust/src/column.rs fast). */
function columnFromFlat(f: Float64Array, i: ColumnInput): ColumnGeometry {
  const area = f[0]!;
  const nParts = f[1]!;
  const roles = 2;
  let faceCount = 0;
  for (let p = 0; p < nParts; p++) faceCount += f[roles + 2 * p + 1]!;
  const lensAt = roles + 2 * nParts;
  let coordsAt = lensAt + faceCount;
  let coordsTotal = 0;
  for (let k = 0; k < faceCount; k++) coordsTotal += f[lensAt + k]!;
  const parts: Part[] = [];
  let face = 0;
  let at = coordsAt;
  for (let p = 0; p < nParts; p++) {
    const faces: Face[] = [];
    const n = f[roles + 2 * p + 1]!;
    for (let j = 0; j < n; j++) {
      const len = f[lensAt + face++]!;
      faces.push(faceAt(f, at, len));
      at += len;
    }
    parts.push({ role: f[roles + 2 * p]!, faces });
  }
  // the plan's items follow the coordinates
  let q = coordsAt + coordsTotal;
  const nPlan = f[q++]!;
  const items: PlanItem[] = [];
  for (let k = 0; k < nPlan; k++) {
    const op = f[q++]!;
    const nums = f[q++]!;
    const points: Pt[] = [];
    for (let j = 0; j < nums; j += 2) points.push({ x: f[q + j]!, y: f[q + j + 1]! });
    q += nums;
    if (op === 1) items.push(planPoly(points, true, sectionInk(i.tint)));
    else if (op === 2) items.push(planPoly(points, true, HOLE_INK));
    else {
      // a dashed run: planDashes' item, its hidden gaps as the module gives them
      const nh = f[q++]!;
      // a loop, not Array.from on a view (about 17 times slower)
      const hidden: number[] = [];
      for (let h = 0; h < nh; h++) hidden.push(f[q + h]!);
      q += nh;
      items.push({ shape: { kind: "polyline", points, closed: false, hidden }, weight: DASH_INK.weight, fill: null });
    }
  }
  // the box round the solids, from the module (its flag, then min and max)
  let bb: Bounds | null = null;
  if (f[q++]) {
    bb = { min: [f[q]!, f[q + 1]!, f[q + 2]!], max: [f[q + 3]!, f[q + 4]!, f[q + 5]!] };
  }
  return finish(i, parts, items, area, bb);
}

/** A column's geometry: building.wasm's op 3701 on the fast lane when it is in use, else (or when it hands the column over) columnGeometryTs. */
export function columnGeometry(i: ColumnInput): ColumnGeometry {
  if (!wasm.inUse()) return columnGeometryTs(i);
  const out = wasm.fast(3701, columnNumbers(i));
  if (out === NO_WASM) return columnGeometryTs(i);
  return columnFromFlat(out, i);
}

/** The module's column, strictly: throws where the module would hand the column to the TypeScript (for the check). */
export function columnGeometryWasm(i: ColumnInput): ColumnGeometry {
  return columnFromFlat(wasm.fast(3701, columnNumbers(i), true) as Float64Array, i);
}
