// The shadow study's pure maths, for a study that draws it: the way to the sun in the drawing, where a point's shadow
// falls on a level plane, the cells a solid's shadow covers over a grid, the clock times between two, and the whole
// study's loop over cells, solids and times (shadowStudy). Solids are plain lists of triangles (x y z a corner, nine
// numbers a triangle, as a model gives them), a grid is { w, h, x0, y0, cell } (grid.ts), and instants are milliseconds
// since 1970 UTC (astro.ts). Nothing here reads the drawing, the clock or a study's settings.
//
// Each export that the Rust (../rust/src/shadow.rs, astro.wasm, ops 301 to 305) ports runs there once the module is in use,
// and keeps its TypeScript body as <name>Ts, which the wrapper falls back to. shadowStudy calls the Rust sunSky inside the
// module (astro.ts), so a study's whole loop crosses into the module once.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { fillTriangleTs, type Grid } from "./grid.ts";
import { sunSkyTs } from "./astro.ts";

const RAD = Math.PI / 180;

/** The way to the sun in the drawing: x east and y north when north is up the page, z up. */
export interface Way {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A solid's triangles: nine numbers a triangle (x y z for each of its three corners). */
export type Triangles = ArrayLike<number>;

/** The way to the sun in the drawing (x east and y north when north is up the page, z up), for an altitude, a bearing and the drawing's north. */
export function sunVector(altitude: number, azimuth: number, north: number): Way {
  const out = wasm.call(302, [altitude, azimuth, north]);
  return out !== NO_WASM ? (out as Way) : sunVectorTs(altitude, azimuth, north);
}

export function sunVectorTs(altitude: number, azimuth: number, north: number): Way {
  const e = Math.sin(azimuth * RAD) * Math.cos(altitude * RAD);
  const n = Math.cos(azimuth * RAD) * Math.cos(altitude * RAD);
  const t = north * RAD;
  return { x: e * Math.cos(t) - n * Math.sin(t), y: e * Math.sin(t) + n * Math.cos(t), z: Math.sin(altitude * RAD) };
}

/** Where the shadow of a point falls on the level plane at height `level`, for the way to the sun `s`. */
export function shadowOf(x: number, y: number, z: number, s: Way, level: number): { x: number; y: number } {
  const out = wasm.call(303, [x, y, z, s, level]);
  return out !== NO_WASM ? (out as { x: number; y: number }) : shadowOfTs(x, y, z, s, level);
}

export function shadowOfTs(x: number, y: number, z: number, s: Way, level: number): { x: number; y: number } {
  const up = Math.max(0, z - level);
  return { x: x - (up * s.x) / s.z, y: y - (up * s.y) / s.z };
}

/** The clock times from `from` to `to` every `step` hours, both ends in. */
export function timesBetween(from: number, to: number, step: number): number[] {
  const out = wasm.call(304, [from, to, step]);
  return out !== NO_WASM ? (out as number[]) : timesBetweenTs(from, to, step);
}

export function timesBetweenTs(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  const end = Math.max(from, to);
  for (let h = Math.min(from, to); h <= end + 1e-9; h += Math.max(0.05, step)) out.push(Math.round(h * 1000) / 1000);
  return out;
}

/**
 * The cells a shadow covers for one sun (or the plan the faces stand on, with no sun), as a mask over `g`: one byte a
 * cell. A triangle is left out when its highest corner is no more than `level + least` (it stands on the plane).
 */
export function castMask(g: Grid, solids: readonly Triangles[], sun: Way | null, level: number, least: number): Uint8Array {
  const out = wasm.call(305, [g, solids, sun, level, least]);
  return out !== NO_WASM ? (out as Uint8Array) : castMaskTs(g, solids, sun, level, least);
}

export function castMaskTs(g: Grid, solids: readonly Triangles[], sun: Way | null, level: number, least: number): Uint8Array {
  const mask = new Uint8Array(g.w * g.h);
  for (const t of solids) {
    for (let i = 0; i + 8 < t.length; i += 9) {
      if (Math.max(t[i + 2], t[i + 5], t[i + 8]) <= level + least) continue;
      const a = sun ? shadowOfTs(t[i], t[i + 1], t[i + 2], sun, level) : { x: t[i], y: t[i + 1] };
      const b = sun ? shadowOfTs(t[i + 3], t[i + 4], t[i + 5], sun, level) : { x: t[i + 3], y: t[i + 4] };
      const c = sun ? shadowOfTs(t[i + 6], t[i + 7], t[i + 8], sun, level) : { x: t[i + 6], y: t[i + 7] };
      if (Number.isFinite(a.x + a.y + b.x + b.y + c.x + c.y)) fillTriangleTs(g, mask, a.x, a.y, b.x, b.y, c.x, c.y);
    }
  }
  return mask;
}

/** What a study's loop over the sun's times draws from: the plan, and per time the shade (or the hours of sun). */
export interface ShadowStudy {
  /** the cells the solids stand on (cast with no sun) */
  readonly plan: Uint8Array;
  /** per time, the cells its shadow covers that the plan does not (hours mode leaves this empty) */
  readonly shades: readonly Uint8Array[];
  /** hours mode: per cell, how many of the times the sun reaches it (other modes leave this empty) */
  readonly lit: Uint16Array;
}

export interface ShadowInput {
  /** the instants (ms) of the suns to cast, the sun's place at each being sunSky's */
  readonly instants: readonly number[];
  readonly latitude: number;
  readonly longitude: number;
  /** the drawing's north, degrees */
  readonly north: number;
  /** true for hours of sun (the counts), false for each time's shadow */
  readonly hours: boolean;
  readonly grid: Grid;
  readonly solids: readonly Triangles[];
  readonly level: number;
  readonly least: number;
}

/** The whole study's casts over the grid, for every instant and solid, in one call (ops 301). */
export function shadowStudy(input: ShadowInput): ShadowStudy {
  const out = wasm.call(301, [input]);
  return out !== NO_WASM ? (out as ShadowStudy) : shadowStudyTs(input);
}

export function shadowStudyTs(input: ShadowInput): ShadowStudy {
  const { instants, latitude, longitude, north, hours, grid: g, solids, level, least } = input;
  // each instant's sun, from sunSky, in the drawing's way
  const ways = instants.map((ms) => {
    const sky = sunSkyTs(ms, latitude, longitude);
    return sunVectorTs(sky.altitude, sky.azimuth, north);
  });
  const plan = castMaskTs(g, solids, null, level, least);
  const shades: Uint8Array[] = [];
  let lit = new Uint16Array(0);
  if (hours) {
    // each time the sun is up, each cell it reaches gains a sample
    lit = new Uint16Array(plan.length);
    for (const way of ways) {
      const shade = castMaskTs(g, solids, way, level, least);
      for (let i = 0; i < lit.length; i++) if (!shade[i]) lit[i]++;
    }
  } else {
    for (const way of ways) {
      const shade = castMaskTs(g, solids, way, level, least);
      // the shadow on open ground: not where the buildings themselves stand
      for (let i = 0; i < shade.length; i++) if (plan[i]) shade[i] = 0;
      shades.push(shade);
    }
  }
  return { plan, shades, lit };
}
