// Exact areas and lengths of IFC curves that have arcs in them, from the pieces the curve reader keeps (ifcCurves.ts:
// CurveReader.pieces). A polyline's area is its shoelace; an arc is not a chord, so a boundary through an arc is
// measured as its chord polygon plus each arc's circular segment, ½R²(θ − sin θ) along the arc's normal (θ its signed
// sweep). The segment term does not depend on where the origin is, so the sum over a closed run is exact. Pure functions
// of the pieces, in millimetres, so the check runs them under Node.

import { NO_WASM } from "@rodeo.build/format";
import type { CurvePiece } from "./ifcCurves.ts";
import { wasm } from "./wasm.ts";

/** Two points within this many millimetres are the same point (a composite curve's joints, as the reader accepts them). */
const JOINT = 1e-3;

const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The vector area of a run of pieces, in mm²: half the cross product of each piece's ends, plus each arc's segment term along
 * its normal. For a closed loop its length is the loop's area when the loop is flat (see exactArea).
 */
export function vectorArea(pieces: readonly CurvePiece[]): number[] {
  const out = wasm.inUse() ? wasm.call(4, pieces) : NO_WASM;
  return out === NO_WASM ? vectorAreaTs(pieces) : (out as number[]);
}

/** vectorArea in TypeScript (the reference the module is checked against). */
export function vectorAreaTs(pieces: readonly CurvePiece[]): number[] {
  const v = [0, 0, 0];
  for (const p of pieces) {
    const c = cross(p.from, p.to);
    for (let k = 0; k < 3; k++) v[k] += c[k] / 2;
    if (p.kind === "arc") {
      const seg = (p.radius * p.radius * (p.sweep - Math.sin(p.sweep))) / 2;
      for (let k = 0; k < 3; k++) v[k] += seg * p.normal[k];
    }
  }
  return v;
}

/** Whether the pieces form one closed loop: each starts where the one before ends, and the last ends where the first starts. */
export function isClosedLoop(pieces: readonly CurvePiece[]): boolean {
  if (pieces.length === 0) return false;
  const same = (a: number[], b: number[]): boolean => a.every((x, k) => Math.abs(x - b[k]) <= JOINT);
  return pieces.every((p, i) => same(p.from, pieces[(i + pieces.length - 1) % pieces.length].to));
}

/**
 * The exact area of a closed loop of pieces, in mm²: the magnitude of its vector area (a flat loop's area, whichever way it
 * runs). Null when the pieces are not one closed loop, so the caller can fall back to the polyline reading.
 */
export function exactArea(pieces: readonly CurvePiece[]): number | null {
  const out = wasm.inUse() ? wasm.call(2, pieces) : NO_WASM;
  return out === NO_WASM ? exactAreaTs(pieces) : (out as number | null);
}

/** exactArea in TypeScript (the reference the module is checked against). */
export function exactAreaTs(pieces: readonly CurvePiece[]): number | null {
  if (!isClosedLoop(pieces)) return null;
  const v = vectorAreaTs(pieces);
  return Math.hypot(v[0], v[1], v[2]);
}

/**
 * The exact areas of several loops of pieces in one call to ifc.wasm (op 24): each loop's exactArea, in order. The
 * pieces go over flat, 12 numbers each (an arc flag, from, to, radius, sweep, normal), with each loop's count.
 */
export function exactAreas(loops: readonly (readonly CurvePiece[])[]): (number | null)[] {
  let total = 0;
  for (const l of loops) total += l.length;
  const flat = new Float64Array(total * 12);
  let at = 0;
  for (const l of loops) {
    for (const p of l) {
      const b = at * 12;
      flat[b] = p.kind === "arc" ? 1 : 0;
      for (let k = 0; k < 3; k++) {
        flat[b + 1 + k] = Number(p.from[k]);
        flat[b + 4 + k] = Number(p.to[k]);
      }
      // an arc's radius, sweep and normal are read only for an arc (the module ignores them for a line)
      if (p.kind === "arc") {
        flat[b + 7] = Number(p.radius);
        flat[b + 8] = Number(p.sweep);
        for (let k = 0; k < 3; k++) flat[b + 9 + k] = Number(p.normal[k]);
      }
      at++;
    }
  }
  const counts = Float64Array.from(loops, (l) => l.length);
  const out = wasm.inUse() ? wasm.call(24, [flat, counts]) : NO_WASM;
  return out === NO_WASM ? loops.map((l) => exactAreaTs(l)) : (out as (number | null)[]);
}

/** The exact length of a run of pieces, in mm: a straight run's length, and an arc's radius times the angle it sweeps. */
export function exactLength(pieces: readonly CurvePiece[]): number {
  const out = wasm.inUse() ? wasm.call(3, pieces) : NO_WASM;
  return out === NO_WASM ? exactLengthTs(pieces) : (out as number);
}

/** exactLength in TypeScript (the reference the module is checked against). */
export function exactLengthTs(pieces: readonly CurvePiece[]): number {
  let n = 0;
  for (const p of pieces) {
    n += p.kind === "line" ? Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1], p.to[2] - p.from[2]) : p.radius * Math.abs(p.sweep);
  }
  return n;
}
