// The shadow plan's own geometry, moved from kinds/shadowPlan.ts: where the highest point's shadow falls at each sun's way (the
// tip's path through the day, and the circles on it), clamped to the study's extent, and the box the shadows of the model's box
// reach over the through suns (the frame's legend and scale). shadowTips routes it to site.wasm (module 45, op 4501,
// ../../rust/src/shadow_plan.rs), one call a frame; shadowTipsTs is its TypeScript body, which the module answers to the bit.
// The model's measure, the grid, the traced regions and the words stay in the kind.

import { NO_WASM } from "@rodeo.build/format";
import { shadowOfTs, type Way } from "@rodeo.build/astro/shadow";
import { wasm } from "../wasm.ts";

export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** What a frame's shadow geometry needs: the highest point, the model's box and its top, the extent, and the suns' ways. */
export interface ShadowTipsInput {
  readonly level: number;
  readonly ext: Box;
  /** the highest point of the model, or null when nothing stands above the ground */
  readonly peak: { readonly x: number; readonly y: number; readonly z: number } | null;
  readonly box: Box;
  readonly top: number;
  /** whether the frame's legend and scale are set about the span's reach (a frame of an animation) */
  readonly reach: boolean;
  /** the suns the tip's path is drawn through, and the suns whose tips are marked */
  readonly through: readonly Way[];
  readonly up: readonly Way[];
}

/** The answer: the tips (clamped to the extent) of each group, and the reach box when asked for. */
export interface ShadowTips {
  readonly through: { x: number; y: number }[];
  readonly up: { x: number; y: number }[];
  readonly reach: Box | null;
}

/** The TypeScript body: the same values as the module's answer. */
export function shadowTipsTs(s: ShadowTipsInput): ShadowTips {
  const clampX = (x: number): number => Math.min(s.ext.x1, Math.max(s.ext.x0, x));
  const clampY = (y: number): number => Math.min(s.ext.y1, Math.max(s.ext.y0, y));
  const tipOf = (way: Way): { x: number; y: number } => {
    const p = shadowOfTs(s.peak!.x, s.peak!.y, s.peak!.z, way, s.level);
    return { x: clampX(p.x), y: clampY(p.y) };
  };
  const group = (ways: readonly Way[]): { x: number; y: number }[] => (s.peak ? ways.map(tipOf) : []);
  let reach: Box | null = null;
  if (s.reach) {
    const r = { ...s.box };
    for (const way of s.through) {
      for (const [x, y] of [[s.box.x0, s.box.y0], [s.box.x1, s.box.y0], [s.box.x1, s.box.y1], [s.box.x0, s.box.y1]] as const) {
        const p = shadowOfTs(x, y, s.level + s.top, way, s.level);
        r.x0 = Math.max(s.ext.x0, Math.min(r.x0, p.x));
        r.y0 = Math.max(s.ext.y0, Math.min(r.y0, p.y));
        r.x1 = Math.min(s.ext.x1, Math.max(r.x1, p.x));
        r.y1 = Math.min(s.ext.y1, Math.max(r.y1, p.y));
      }
    }
    reach = r;
  }
  return { through: group(s.through), up: group(s.up), reach };
}

/** The shadow geometry of a frame: site.wasm's answer (module 45, op 4501), or shadowTipsTs when the module is not in. */
export function shadowTips(s: ShadowTipsInput): ShadowTips {
  const ways = [...s.through, ...s.up];
  const flat = new Float64Array(17 + 3 * ways.length);
  flat.set([s.level, s.ext.x0, s.ext.y0, s.ext.x1, s.ext.y1, s.peak?.x ?? 0, s.peak?.y ?? 0, s.peak?.z ?? 0, s.peak ? 1 : 0, s.box.x0, s.box.y0, s.box.x1, s.box.y1, s.top, s.reach ? 1 : 0, s.through.length, s.up.length], 0);
  ways.forEach((w, i) => flat.set([w.x, w.y, w.z], 17 + 3 * i));
  const out = wasm.call(4501, [flat]);
  if (out === NO_WASM) return shadowTipsTs(s);
  return decodeTips(out as Float64Array);
}

/** The module's answer, decoded (see shadow_plan.rs for the layout). */
export function decodeTips(f: Float64Array): ShadowTips {
  let at = 0;
  const group = (): { x: number; y: number }[] => {
    const count = f[at++]!;
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < count; i++) {
      out.push({ x: f[at]!, y: f[at + 1]! });
      at += 2;
    }
    return out;
  };
  const through = group();
  const up = group();
  const on = f[at++] === 1;
  const reach = on ? { x0: f[at]!, y0: f[at + 1]!, x1: f[at + 2]!, y1: f[at + 3]! } : null;
  return { through, up, reach };
}
