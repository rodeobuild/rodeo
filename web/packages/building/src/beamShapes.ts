// A beam's solids from plain numbers and labels: a timber, glulam, steel, concrete or flitch beam (or a concrete lintel) along
// +x, its section's pieces (a steel I, channel or box, a flitch's two timbers and its plate) each a sloped prism, and the steel
// end plates; with their total volume and weight. The plan (the outline and centre line dashed, the bearing lines, the mark) is
// TypeScript in both paths. building.wasm's op 3901 (rust/src/beam.rs) gives the solids, volume and weight to the bit, one call
// per redraw; the TypeScript below is what runs when the module is not in use or hands the beam over.
//
// The origin is on the beam's centre line in plan at its start; Bottom is its underside above the layer; it runs along +x. Slope
// tilts it: its far end is higher by Length x tan(Slope).

import { NO_WASM } from "@rodeo.build/format";
import { faceAt, planDashes, planLine, planText, pt, rectRing, slopedPrism, volume, type Face, type PlanItem, type SolidPart } from "./kit.ts";
import { wasm } from "./wasm.ts";

export const BEAM_SHAPES = ["Timber", "Glulam", "Steel I-Section", "Steel Channel", "Steel Box", "Concrete", "Lintel (Concrete)", "Flitch (Timber and Steel)"] as const;
/** the roles of the pieces, in the order the module numbers them */
export const BEAM_ROLES = ["Flange", "Web", "Wall", "Timber", "Steel Plate", "Beam", "End Plate"] as const;

const GLULAM = "Glulam";
const ISEC = "Steel I-Section";
const CHAN = "Steel Channel";
const BOX = "Steel Box";
const CONC = "Concrete";
const LINTEL = "Lintel (Concrete)";
const FLITCH = "Flitch (Timber and Steel)";

export const isSteel = (shape: string): boolean => shape === ISEC || shape === CHAN || shape === BOX;
const DENSITY = { timber: 500, glulam: 480, steel: 7850, concrete: 2400 } as const;

/** The settings the geometry reads. The bearing and the mark set the plan only. */
export interface BeamInput {
  readonly length: number;
  readonly shape: string;
  readonly width: number;
  readonly depth: number;
  readonly flange: number;
  readonly web: number;
  readonly bottom: number;
  readonly slope: number;
  readonly bearing: number;
  readonly endPlates: boolean;
  /** the material label of the beam (and of the end plates) */
  readonly material: string;
  readonly mark: string;
  readonly scale: number;
}

export interface BeamGeometry {
  readonly plan: PlanItem[];
  readonly solids: SolidPart[];
  /** the total volume of the pieces, in mm cubed */
  readonly volume: number;
  /** the weight of the pieces, in kg */
  readonly kg: number;
}

/** A piece as the geometry builds it: its role, its material label and its density in kg per m cubed. */
interface Piece {
  readonly role: string;
  readonly material: string;
  readonly density: number;
  readonly faces: Face[];
}

/** The beam's pieces, in the order they are built (the same order the module builds them in). */
function piecesTs(i: BeamInput): Piece[] {
  const shape = i.shape;
  const L = i.length;
  const W = i.width;
  const D = i.depth;
  const F = i.flange;
  const web = i.web;
  const B = i.bottom;
  const t = Math.tan((i.slope * Math.PI) / 180);
  const mat = i.material;
  const steel = isSteel(shape);
  const timberDensity = shape === GLULAM ? DENSITY.glulam : DENSITY.timber;
  const pieces: Piece[] = [];

  // a rectangle of the section (y from y0 to y1, z from z0 to z1 above the underside), run the length of the beam;
  // its underside and top follow the slope
  const bar = (y0: number, y1: number, z0: number, z1: number, role: string, material: string, density: number): void => {
    const zb = (x: number): number => B + x * t;
    const faces = slopedPrism(rectRing(0, y0, L, y1), (p) => zb(p.x) + z0, (p) => zb(p.x) + z1);
    if (faces.length) pieces.push({ role, material, density, faces });
  };

  if (shape === ISEC) {
    bar(-W / 2, W / 2, D - F, D, "Flange", mat, DENSITY.steel);
    bar(-W / 2, W / 2, 0, F, "Flange", mat, DENSITY.steel);
    bar(-web / 2, web / 2, F, D - F, "Web", mat, DENSITY.steel);
  } else if (shape === CHAN) {
    // a C facing +y: the web at the back, the flanges reaching forward
    bar(-W / 2, -W / 2 + web, 0, D, "Web", mat, DENSITY.steel);
    bar(-W / 2, W / 2, D - F, D, "Flange", mat, DENSITY.steel);
    bar(-W / 2, W / 2, 0, F, "Flange", mat, DENSITY.steel);
  } else if (shape === BOX) {
    bar(-W / 2, W / 2, 0, web, "Wall", mat, DENSITY.steel);
    bar(-W / 2, W / 2, D - web, D, "Wall", mat, DENSITY.steel);
    bar(-W / 2, -W / 2 + web, web, D - web, "Wall", mat, DENSITY.steel);
    bar(W / 2 - web, W / 2, web, D - web, "Wall", mat, DENSITY.steel);
  } else if (shape === FLITCH) {
    const timber = (W - 10) / 2;
    bar(-W / 2, -W / 2 + timber, 0, D, "Timber", mat, timberDensity);
    bar(W / 2 - timber, W / 2, 0, D, "Timber", mat, timberDensity);
    bar(-5, 5, 0, D, "Steel Plate", "Steel", DENSITY.steel);
  } else {
    const density = shape === GLULAM ? DENSITY.glulam : shape === CONC || shape === LINTEL ? DENSITY.concrete : DENSITY.timber;
    bar(-W / 2, W / 2, 0, D, "Beam", mat, density);
  }

  // end plates on steel: 10 mm, 20 larger than the section all round, just beyond each end
  if (steel && i.endPlates) {
    const zb = (x: number): number => B + x * t;
    for (const x0 of [-10, L]) {
      const faces = slopedPrism(rectRing(x0, -W / 2 - 10, x0 + 10, W / 2 + 10), (p) => zb(p.x) - 10, (p) => zb(p.x) + D + 10);
      pieces.push({ role: "End Plate", material: mat, density: DENSITY.steel, faces });
    }
  }
  return pieces;
}

/** The plan: the outline dashed (above the cut plane), a centre line, a bearing line at each end, the mark. */
function planOf(i: BeamInput): PlanItem[] {
  const L = i.length;
  const W = i.width;
  const plan: PlanItem[] = [];
  const outline = rectRing(0, -W / 2, L, W / 2);
  plan.push(planDashes([...outline, outline[0]], 3 * i.scale, 1.5 * i.scale, { weight: 0.18 }));
  plan.push(planDashes([pt(0, 0), pt(L, 0)], 6 * i.scale, 1.5 * i.scale, { weight: 0.13 }));
  const bear = i.bearing;
  if (bear > 0 && bear < L / 2) {
    for (const x of [bear, L - bear]) plan.push(planLine(pt(x, -W / 2 - 3 * i.scale), pt(x, W / 2 + 3 * i.scale), { weight: 0.18 }));
  }
  const mark = i.mark.trim();
  if (mark) plan.push(planText(pt(L / 2, W / 2 + 3 * i.scale), mark, 2.5 * i.scale));
  return plan;
}

/** The beam's geometry, built in TypeScript. The module (op 3901) gives the same values to the bit. */
export function beamGeometryTs(i: BeamInput): BeamGeometry {
  const pieces = piecesTs(i);
  const vols = pieces.map((p) => volume(p.faces));
  const totalVolume = vols.reduce((a, b) => a + b, 0);
  const kg = pieces.reduce((sum, p, k) => sum + (vols[k] / 1e9) * p.density, 0);
  return {
    plan: planOf(i),
    solids: pieces.map((p) => ({ role: p.role, material: p.material, faces: p.faces })),
    volume: totalVolume,
    kg,
  };
}

/** The numbers the module reads: the length, the shape's code (its index in BEAM_SHAPES, -1 for one it does not know), the section, the bottom, the slope, end plates 1 or 0. */
export function beamNumbers(i: BeamInput): Float64Array {
  const a = new Float64Array(9);
  a[0] = i.length;
  a[1] = BEAM_SHAPES.indexOf(i.shape as (typeof BEAM_SHAPES)[number]);
  a[2] = i.width;
  a[3] = i.depth;
  a[4] = i.flange;
  a[5] = i.web;
  a[6] = i.bottom;
  a[7] = i.slope;
  a[8] = i.endPlates ? 1 : 0;
  return a;
}

/** The beam's geometry from the module's answer on the fast lane, flat: the total volume, the weight, the piece count; each piece's role, material and face count; every face's corner count; every coordinate (rust/src/beam.rs fast). The plan is the TypeScript's. */
function beamFromFlat(f: Float64Array, i: BeamInput): BeamGeometry {
  const totalVolume = f[0]!;
  const kg = f[1]!;
  const n = f[2]!;
  const mats = [i.material, "Steel"];
  let faceCount = 0;
  for (let k = 0; k < n; k++) faceCount += f[5 + 3 * k]!;
  const lensAt = 3 + 3 * n;
  let at = lensAt + faceCount;
  let face = 0;
  const solids: SolidPart[] = [];
  for (let k = 0; k < n; k++) {
    const faces: Face[] = [];
    const nf = f[5 + 3 * k]!;
    for (let j = 0; j < nf; j++) {
      const len = f[lensAt + face++]!;
      faces.push(faceAt(f, at, len));
      at += len;
    }
    solids.push({ role: BEAM_ROLES[f[3 + 3 * k]!], material: mats[f[4 + 3 * k]!], faces });
  }
  return { plan: planOf(i), solids, volume: totalVolume, kg };
}

/** A beam's geometry: building.wasm's op 3901 on the fast lane when it is in use, else (or when it hands the beam over) beamGeometryTs. */
export function beamGeometry(i: BeamInput): BeamGeometry {
  if (!wasm.inUse()) return beamGeometryTs(i);
  const out = wasm.fast(3901, beamNumbers(i));
  if (out === NO_WASM) return beamGeometryTs(i);
  return beamFromFlat(out, i);
}

/** The module's beam, strictly: throws where the module would hand the beam to the TypeScript (for the check). */
export function beamGeometryWasm(i: BeamInput): BeamGeometry {
  return beamFromFlat(wasm.fast(3901, beamNumbers(i), true) as Float64Array, i);
}
