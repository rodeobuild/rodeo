// A slab's solids from plain numbers: its outline cleaned and moved out by the edge offset, its holes cleaned and kept when they
// have three corners, and each layer a prism stacked down from the top; with the area (the outline less its holes) and the
// perimeter. The plan (the outline in the build-up's tint, the holes white, the mark at the centroid) is built from the same
// ring. building.wasm's op 4001 (rust/src/slab.rs) gives the solids, area and perimeter to the bit, one call per redraw; the
// TypeScript below is what runs when the module is not in use or hands the slab over. The editor's slab kind
// (features/building/kinds/slab.ts) reads the Path, Holes and Layers, sets the thickness and the volume, and the problems.
//
// The layers are stacked from the top down: the first layer is the uppermost.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { faceAt, centroid, cleanRing, offsetRing, pathLength, planPoly, planText, prism, ringArea, type Face, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** One layer of the build-up, from the top down. */
export interface SlabLayer {
  readonly name: string;
  readonly material: string;
  readonly thickness: number;
}

/** The settings the geometry reads: the outline and holes as the Path and Holes give them (raw, cleaned here), the top, the edge offset, the layers, the tint and the mark. */
export interface SlabInput {
  readonly outline: readonly Pt[];
  readonly holes: readonly (readonly Pt[])[];
  readonly top: number;
  readonly edgeOffset: number;
  readonly layers: readonly SlabLayer[];
  readonly tint: string;
  readonly mark: string;
  readonly scale: number;
}

export interface SlabGeometry {
  readonly plan: PlanItem[];
  readonly solids: SolidPart[];
  /** the area of the outline less its holes, in mm squared */
  readonly area: number;
  /** the perimeter of the offset outline, in mm */
  readonly perimeter: number;
}

/** The holes the slab keeps: each cleaned, and only those with three corners or more. */
const keptHoles = (holes: readonly (readonly Pt[])[]): Pt[][] => holes.map((h) => cleanRing(h)).filter((h) => h.length >= 3);

/** The slab's geometry, built in TypeScript. The module (op 4001) gives the same values to the bit. */
export function slabGeometryTs(i: SlabInput): SlabGeometry {
  const ring = offsetRing(cleanRing(i.outline), i.edgeOffset);
  const holes = keptHoles(i.holes);
  const solids: SolidPart[] = [];
  let z = i.top;
  for (const layer of i.layers) {
    solids.push({ role: layer.name, material: layer.material, faces: prism(ring, z - layer.thickness, z, holes) });
    z -= layer.thickness;
  }
  const area = Math.abs(ringArea(ring)) - holes.reduce((sum, h) => sum + Math.abs(ringArea(h)), 0);
  const plan: PlanItem[] = [planPoly(ring, true, { weight: 0.25, fill: i.tint, opacity: 0.12 }), ...holes.map((h) => planPoly(h, true, { weight: 0.18, fill: "#ffffff" }))];
  const mark = i.mark.trim();
  if (mark) plan.push(planText(centroid(ring), mark, 2.5 * i.scale));
  return { plan, solids, area, perimeter: pathLength(ring, true) };
}

/** The numbers and rings the module reads: the top, the edge offset and each layer's thickness; the outline's corners; the holes' corners and their counts. */
function slabArgs(i: SlabInput): Float64Array[] {
  const holes = i.holes;
  const head = new Float64Array(2 + i.layers.length);
  head[0] = i.top;
  head[1] = i.edgeOffset;
  i.layers.forEach((l, k) => (head[2 + k] = l.thickness));
  let holeCorners = 0;
  for (const h of holes) holeCorners += h.length;
  const outline = new Float64Array(i.outline.length * 2);
  i.outline.forEach((p, k) => {
    outline[2 * k] = p.x;
    outline[2 * k + 1] = p.y;
  });
  const holeXy = new Float64Array(holeCorners * 2);
  const counts = new Float64Array(holes.length);
  let at = 0;
  holes.forEach((h, n) => {
    counts[n] = h.length;
    for (const p of h) {
      holeXy[at++] = p.x;
      holeXy[at++] = p.y;
    }
  });
  return [head, outline, holeXy, counts];
}

/** The module's answer (op 4001), as the wire gives it. */
interface WireSlab {
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  /** the faces of each layer, in order from the top */
  readonly layers: ArrayLike<number>;
  /** the offset outline's corners, flat */
  readonly ring: ArrayLike<number>;
  readonly area: number;
  readonly perimeter: number;
}

/** The slab's geometry from the module's answer; the plan is built here from the module's ring. */
function slabFromWire(w: WireSlab, i: SlabInput): SlabGeometry {
  const coords = w.coords;
  const lens = w.faceLens;
  const solids: SolidPart[] = [];
  let face = 0;
  let at = 0;
  i.layers.forEach((layer, k) => {
    const faces: Face[] = [];
    for (let j = 0; j < w.layers[k]; j++) {
      const len = lens[face++];
      faces.push(faceAt(coords, at, len));
      at += len;
    }
    solids.push({ role: layer.name, material: layer.material, faces });
  });
  const ringFlat = w.ring;
  const ring: Pt[] = [];
  for (let k = 0; k < ringFlat.length; k += 2) ring.push({ x: ringFlat[k]!, y: ringFlat[k + 1]! });
  const holes = keptHoles(i.holes);
  const plan: PlanItem[] = [planPoly(ring, true, { weight: 0.25, fill: i.tint, opacity: 0.12 }), ...holes.map((h) => planPoly(h, true, { weight: 0.18, fill: "#ffffff" }))];
  const mark = i.mark.trim();
  if (mark) plan.push(planText(centroid(ring), mark, 2.5 * i.scale));
  return { plan, solids, area: w.area, perimeter: w.perimeter };
}

/** A slab's geometry: building.wasm's op 4001 when it is in use, else (or when it hands the slab over) slabGeometryTs. */
export function slabGeometry(i: SlabInput): SlabGeometry {
  if (!wasm.inUse()) return slabGeometryTs(i);
  const out = wasm.call(4001, slabArgs(i));
  if (out === NO_WASM) return slabGeometryTs(i);
  return slabFromWire(out as WireSlab, i);
}

/** The module's slab, strictly: throws where the module would hand the slab to the TypeScript (for the check). */
export function slabGeometryWasm(i: SlabInput): SlabGeometry {
  return slabFromWire(wasm.strict(4001, slabArgs(i)) as WireSlab, i);
}
