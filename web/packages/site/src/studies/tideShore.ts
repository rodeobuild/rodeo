// The shore of the Tide Levels study, moved from kinds/tideLevels.ts: the section's profile in metres (the land's edge at 0),
// its extent and scales, the vertical exaggeration, and the outlines of the two bands of water and of the sea above mean sea
// level, on paper. shoreFrame routes it to site.wasm (module 42, op 4201, ../../rust/src/tide_shore.rs), one call a shore;
// shoreFrameTs is its TypeScript body, which the module answers to the bit. The levels' names and brackets, the zones, the
// ground's marks and the words stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { fastKept } from "../wasm.ts";

export type ShoreKind = "beach" | "wall" | "estuary";

/** The five standard levels, metres above chart datum (astro's tideLevels). */
export interface ShoreLevels {
  readonly mhws: number;
  readonly mhwn: number;
  readonly msl: number;
  readonly mlwn: number;
  readonly mlws: number;
}

/** The vertical exaggerations tried, smallest first, when a section is flatter than 1 in 4. */
const EXAGGERATIONS: readonly number[] = [2, 3, 5, 10];

/** A shore on paper: its profile in metres, its extent and scales, and the outlines of the water (paper mm). */
export interface ShoreFrame {
  /** the section's width, metres */
  readonly width: number;
  /** the section's lowest and highest metres above datum */
  readonly bottom: number;
  readonly top: number;
  /** the top of the shore, metres above datum (the bank or the crest) */
  readonly crest: number;
  /** the wall's face, metres from the land's edge (a sea wall only) */
  readonly wallX: number;
  /** paper mm per metre across, and per metre up (the up scale is the across scale times the exaggeration) */
  readonly across: number;
  readonly up: number;
  readonly exaggeration: number;
  /** the ground's profile, metres: x from the land's edge seaward, z above chart datum */
  readonly profile: readonly Pt[];
  /** the band between MHWS and MLWS, the band between MHWN and MLWN, and the sea above MSL, on paper */
  readonly high: readonly Pt[];
  readonly neap: readonly Pt[];
  readonly sea: readonly Pt[];
}

/** Where the ground's line crosses a level, metres from the land's edge: the first crossing from the land, or the far edge when it never does. */
export function crossing(profile: readonly Pt[], level: number): number {
  if (level >= profile[0].y) return profile[0].x;
  for (let i = 0; i + 1 < profile.length; i++) {
    const a = profile[i];
    const b = profile[i + 1];
    if (a.y >= level && b.y < level) return a.x + ((a.y - level) / (a.y - b.y)) * (b.x - a.x);
  }
  return profile[profile.length - 1].x;
}

/** The ground's height at `x` metres from the land's edge. */
export function heightAt(profile: readonly Pt[], x: number): number {
  if (x <= profile[0].x) return profile[0].y;
  for (let i = 0; i + 1 < profile.length; i++) {
    const a = profile[i];
    const b = profile[i + 1];
    if (x <= b.x) return b.x === a.x ? b.y : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }
  return profile[profile.length - 1].y;
}

/** The TypeScript body: the shore for a kind, its extent and its water's outlines. `crestSet` 0 is automatic; `size` is the paper mm across. */
export function shoreFrameTs(lv: ShoreLevels, kind: ShoreKind, slope: number, crestSet: number, size: number): ShoreFrame {
  // the automatic top of the shore: MHWS and 2.2 m, up to the next half metre
  const crest0 = Math.max(crestSet > 0 ? crestSet : Math.ceil((lv.mhws + 2.2) * 2) / 2, lv.msl + 0.5);
  const bottom = lv.mlws - 1.5;
  let profile: Pt[];
  let width: number;
  let wallX = 0;
  let crest = crest0;
  if (kind === "wall") {
    // flat ground, a wall face at 40% of the width down to a bed 1 m below MLWS, then a gently sloping bed
    width = 2.5 * (crest0 - bottom);
    wallX = 0.4 * width;
    const bed = lv.mlws - 1;
    profile = [pt(0, crest0), pt(wallX, crest0), pt(wallX, bed), pt(width, bottom)];
  } else if (kind === "estuary") {
    // a bank, a short slope to a saltmarsh at MHWN + 0.3 m, a 0.4 m step to a mudflat, and a channel below MLWS
    width = 10 * (crest0 - bottom);
    const marsh = lv.mhwn + 0.3;
    crest = Math.max(crest0, marsh + 0.5);
    const w = width;
    profile = [pt(0, crest), pt(0.1 * w, crest), pt(0.25 * w, marsh), pt(0.6 * w, marsh), pt(0.6 * w, marsh - 0.4), pt(0.85 * w, lv.mlws - 1.2), pt(w, bottom)];
  } else {
    // flat ground at the crest for 15% of the width, then down at 1 in the slope past MLWS
    width = ((crest0 - bottom) * slope) / 0.85;
    profile = [pt(0, crest0), pt(0.15 * width, crest0), pt(width, bottom)];
  }
  const top = crest + 1.5;
  // one scale both ways, unless the section would be flatter than 1 in 4: then the height is exaggerated by a whole factor
  const ratio = (top - bottom) / width;
  const exaggeration = ratio < 0.25 ? (EXAGGERATIONS.find((e) => ratio * e >= 0.25) ?? 10) : 1;
  const across = size / width;
  const up = across * exaggeration;
  const paper = (p: Pt): Pt => pt(p.x * across, (p.y - bottom) * up);
  // bandOf: the ground between two levels, out to the far edge and back along the ground
  const band = (hi: number, lo: number): Pt[] => {
    const xh = crossing(profile, hi);
    const xl = crossing(profile, lo);
    const inner = profile.filter((p) => p.x > xh && p.x < xl).reverse();
    return [pt(xh, hi), pt(width, hi), pt(width, lo), pt(xl, lo), ...inner.map((p) => pt(p.x, p.y))].map(paper);
  };
  // seaOf: the sea above a level, from its crossing out to the far edge and back along the ground
  const sea = (level: number): Pt[] => {
    const xm = crossing(profile, level);
    const inner = profile.filter((p) => p.x > xm).reverse();
    return [pt(xm, level), pt(width, level), ...inner.map((p) => pt(p.x, p.y))].map(paper);
  };
  return { width, bottom, top, crest, wallX, across, up, exaggeration, profile, high: band(lv.mhws, lv.mlws), neap: band(lv.mhwn, lv.mlwn), sea: sea(lv.msl) };
}

/** The module's answer, decoded (see tide_shore.rs for the layout). */
export function decodeShore(f: Float64Array): ShoreFrame {
  let at = 8;
  const pairs = (): Pt[] => {
    const n = f[at++]!;
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) {
      out.push({ x: f[at++]!, y: f[at++]! });
    }
    return out;
  };
  const scalars = f.subarray(0, 8);
  const profile = pairs();
  const high = pairs();
  const neap = pairs();
  const sea = pairs();
  return {
    width: scalars[0]!,
    bottom: scalars[1]!,
    top: scalars[2]!,
    crest: scalars[3]!,
    wallX: scalars[4]!,
    across: scalars[5]!,
    up: scalars[6]!,
    exaggeration: scalars[7]!,
    profile,
    high,
    neap,
    sea,
  };
}

const SHORE_IN = new Float64Array(9);

/** The shore: site.wasm's answer (module 42, op 4201, on the fast lane), or shoreFrameTs when the module is not in (or hands it back). */
export function shoreFrame(lv: ShoreLevels, kind: ShoreKind, slope: number, crestSet: number, size: number): ShoreFrame {
  const kindCode = kind === "beach" ? 0 : kind === "wall" ? 1 : 2;
  SHORE_IN[0] = kindCode;
  SHORE_IN[1] = slope;
  SHORE_IN[2] = crestSet;
  SHORE_IN[3] = size;
  SHORE_IN[4] = lv.mhws;
  SHORE_IN[5] = lv.mhwn;
  SHORE_IN[6] = lv.msl;
  SHORE_IN[7] = lv.mlwn;
  SHORE_IN[8] = lv.mlws;
  const out = fastKept(4201, SHORE_IN);
  if (out === NO_WASM) return shoreFrameTs(lv, kind, slope, crestSet, size);
  return decodeShore(out);
}
