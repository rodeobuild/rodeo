// The editor's calculators' pure maths (src/app/calculators.ts): the belt and roller-chain lengths and centre distances,
// the solution of triangles, and a triangle's area. Pure: no DOM. Each routed function runs in geom.wasm (module 24,
// rust/src/calculator_maths.rs) once the module is handed over, and in TypeScript (...Ts) until then; both give the same
// values to the bit, and the same messages.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

// ---- belts ----

/** An open belt's length round pulleys of pitch diameters d1 and d2 with their centres c apart. */
export function beltLength(d1: number, d2: number, c: number): number {
  const out = wasm.call(2401, [d1, d2, c]);
  return out !== NO_WASM ? (out as number) : beltLengthTs(d1, d2, c);
}
export function beltLengthTs(d1: number, d2: number, c: number): number {
  return 2 * c + (Math.PI * (d1 + d2)) / 2 + (d1 - d2) ** 2 / (4 * c);
}

/** The center distance at which an open belt of `length` fits pulleys d1 and d2, or null when it is too short to go round them apart. */
// the fast lane's inputs (2026-12-21): kept between calls; the one-number answer is NaN for none
const BELT_IN = new Float64Array(3);
const CHAIN_IN = new Float64Array(5);
export function beltCenter(d1: number, d2: number, length: number): number | null {
  BELT_IN[0] = d1;
  BELT_IN[1] = d2;
  BELT_IN[2] = length;
  const out = wasm.fastNumber(2402, BELT_IN);
  return out !== NO_WASM ? (Number.isNaN(out) ? null : out) : beltCenterTs(d1, d2, length);
}
export function beltCenterTs(d1: number, d2: number, length: number): number | null {
  const b = length - (Math.PI * (d1 + d2)) / 2;
  const disc = b * b - 2 * (d1 - d2) ** 2;
  if (!(b > 0) || disc < 0) return null;
  const c = (b + Math.sqrt(disc)) / 4;
  return c >= beltMinCenter(d1, d2) ? c : null;
}

/** The least center distance: the pitch circles touching. */
export function beltMinCenter(d1: number, d2: number): number {
  const out = wasm.call(2403, [d1, d2]);
  return out !== NO_WASM ? (out as number) : beltMinCenterTs(d1, d2);
}
export function beltMinCenterTs(d1: number, d2: number): number {
  return (d1 + d2) / 2;
}

// ---- chains ----

/** A roller chain's length in pitches round sprockets of n1 and n2 teeth with their centres c apart (c in mm); `pitch` is the chain's pitch in mm. */
export function chainPitchesOf(pitch: number, n1: number, n2: number, c: number): number {
  const out = wasm.call(2404, [pitch, n1, n2, c]);
  return out !== NO_WASM ? (out as number) : chainPitchesTs(pitch, n1, n2, c);
}
export function chainPitchesTs(pitch: number, n1: number, n2: number, c: number): number {
  const cp = c / pitch;
  return 2 * cp + (n1 + n2) / 2 + (n2 - n1) ** 2 / (4 * Math.PI * Math.PI * cp);
}

/**
 * The centre distance (mm) at which a chain `pitches` long fits sprockets n1 and n2, or null when it is too short to go round
 * them apart. `minC` is the least centre distance (chainMinCenter: the sprockets' tips touching).
 */
export function chainCenterOf(pitch: number, n1: number, n2: number, pitches: number, minC: number): number | null {
  CHAIN_IN[0] = pitch;
  CHAIN_IN[1] = n1;
  CHAIN_IN[2] = n2;
  CHAIN_IN[3] = pitches;
  CHAIN_IN[4] = minC;
  const out = wasm.fastNumber(2405, CHAIN_IN);
  return out !== NO_WASM ? (Number.isNaN(out) ? null : out) : chainCenterTs(pitch, n1, n2, pitches, minC);
}
export function chainCenterTs(pitch: number, n1: number, n2: number, pitches: number, minC: number): number | null {
  const b = pitches - (n1 + n2) / 2;
  const disc = b * b - 8 * ((n2 - n1) / (2 * Math.PI)) ** 2;
  if (!(b > 0) || disc < 0) return null;
  const c = (pitch / 4) * (b + Math.sqrt(disc));
  return c >= minC ? c : null;
}

// ---- triangles ----

/** a triangle: its sides (a, b, c, mm) and its angles opposite them (A, B, C, degrees) */
export interface Triangle {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly A: number;
  readonly B: number;
  readonly C: number;
}

export type TriangleKind = "sss" | "sas" | "asa" | "aas" | "ssa";
export type TriangleSide = "a" | "b" | "c" | "A" | "B" | "C";
/** the six values in the order the module reads them */
const SIDES: readonly TriangleSide[] = ["a", "b", "c", "A", "B", "C"];

/** The triangles the known values make (two for an ambiguous two sides and an angle opposite), or why there is none. */
// solveTriangle on the fast lane (2026-12-21): the kind's code, the known sides as bits, the six values in one kept array; the
// triangles (at most two) come back as six numbers each in a kept array. A problem is the TypeScript body's, worded there.
const TRIANGLE_KINDS: readonly TriangleKind[] = ["sss", "sas", "asa", "aas", "ssa"];
const TRIANGLE_IN = new Float64Array(8);
const TRIANGLE_OUT = new Float64Array(12);
export function solveTriangle(kind: TriangleKind, known: readonly TriangleSide[], v: Readonly<Record<string, number>>): Triangle[] | string {
  TRIANGLE_IN[0] = TRIANGLE_KINDS.indexOf(kind);
  let mask = 0;
  for (const k of known) mask |= 1 << SIDES.indexOf(k);
  TRIANGLE_IN[1] = mask;
  // the six values read by name (a switch-like read, no string-keyed lookup per side): SIDES order a, b, c, A, B, C
  TRIANGLE_IN[2] = v.a ?? NaN;
  TRIANGLE_IN[3] = v.b ?? NaN;
  TRIANGLE_IN[4] = v.c ?? NaN;
  TRIANGLE_IN[5] = v.A ?? NaN;
  TRIANGLE_IN[6] = v.B ?? NaN;
  TRIANGLE_IN[7] = v.C ?? NaN;
  const k = wasm.fastInto(2406, TRIANGLE_IN, TRIANGLE_OUT);
  if (k < 0 || k > TRIANGLE_OUT.length) return solveTriangleTs(kind, known, v);
  const tris: Triangle[] = [];
  for (let i = 0; i < k; i += 6) {
    const o = TRIANGLE_OUT;
    tris.push({ a: o[i]!, b: o[i + 1]!, c: o[i + 2]!, A: o[i + 3]!, B: o[i + 4]!, C: o[i + 5]! });
  }
  return tris;
}

/** solveTriangle's TypeScript body (the one that runs without geom.wasm). */
export function solveTriangleTs(kind: TriangleKind, known: readonly TriangleSide[], v: Readonly<Record<string, number>>): Triangle[] | string {
  for (const k of known) {
    if (!(v[k] > 0)) return problemText(1, k);
    if (k === k.toUpperCase() && v[k] >= 180) return problemText(2, k);
  }
  const { a, b, c, A, B, C } = v;
  switch (kind) {
    case "sss":
      if (a >= b + c || b >= a + c || c >= a + b) return problemText(3, "");
      return [{ a, b, c, A: angleOf(a, b, c), B: angleOf(b, a, c), C: 180 - angleOf(a, b, c) - angleOf(b, a, c) }];
    case "sas": {
      const cc = law(a, b, C);
      const aa = angleOf(a, b, cc);
      return [{ a, b, c: cc, A: aa, B: 180 - C - aa, C }];
    }
    case "asa":
    case "aas": {
      const cc = 180 - A - B;
      if (!(cc > 0)) return problemText(4, "");
      // the law of sines from the side given
      const k = kind === "asa" ? c / Math.sin(cc * RAD) : a / Math.sin(A * RAD);
      return [{ a: k * Math.sin(A * RAD), b: k * Math.sin(B * RAD), c: k * Math.sin(cc * RAD), A, B, C: cc }];
    }
    case "ssa": {
      const sinB = (b * Math.sin(A * RAD)) / a;
      if (sinB > 1 + 1e-12) return problemText(5, "");
      const out: Triangle[] = [];
      const b1 = Math.asin(Math.min(1, sinB)) / RAD;
      for (const bb of b1 > 90 - 1e-9 ? [90] : [b1, 180 - b1]) {
        const cc = 180 - A - bb;
        if (cc > 1e-9) out.push({ a, b, c: (a * Math.sin(cc * RAD)) / Math.sin(A * RAD), A, B: bb, C: cc });
      }
      return out.length ? out : problemText(6, "");
    }
  }
}

/** The words of each problem (the codes the module answers with). */
function problemText(code: number, key: string): string {
  switch (code) {
    case 1:
      return `${key}: enter a value above nought.`;
    case 2:
      return `${key}: an angle of a triangle is less than 180°.`;
    case 3:
      return "Each side must be shorter than the other two together.";
    case 4:
      return "The two angles must come to less than 180°.";
    case 5:
      return "Side a is too short. No triangle has these values.";
    default:
      return "The angle and side b leave no room for the third angle.";
  }
}

const RAD = Math.PI / 180;
const law = (x: number, y: number, angle: number): number => Math.sqrt(Math.max(0, x * x + y * y - 2 * x * y * Math.cos(angle * RAD)));
const angleOf = (opposite: number, x: number, y: number): number => Math.acos(Math.min(1, Math.max(-1, (x * x + y * y - opposite * opposite) / (2 * x * y)))) / RAD;

/** A triangle's area, by Heron's formula. */
export function triangleAreaOf(a: number, b: number, c: number): number {
  const out = wasm.call(2407, [a, b, c]);
  return out !== NO_WASM ? (out as number) : triangleAreaTs(a, b, c);
}
export function triangleAreaTs(a: number, b: number, c: number): number {
  const s = (a + b + c) / 2;
  return Math.sqrt(Math.max(0, s * (s - a) * (s - b) * (s - c)));
}
