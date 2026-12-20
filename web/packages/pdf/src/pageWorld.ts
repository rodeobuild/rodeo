// The maths that places a PDF page's points in a drawing: the page-to-world map of an underlay frame (underlayFrame.ts's
// pageWorld) and the tidy of a placed path (pdfPage.ts's tidy). No DOM, no Node. The placing and tidying of a whole
// page's paths is routed to pdf.wasm's operation 164 (rust/src/page.rs), which must give the same points to the bit;
// placeTidyTs is the TypeScript it falls back to.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";

/** PDF points in one underlay unit. */
export const POINTS_PER_UNIT = 72;

/** An underlay frame's insertion point and axes (dxf.ts's DxfUnderlayFrame has these, with more besides). */
export interface PageFrame {
  readonly origin: Pt;
  readonly ex: Pt;
  readonly ey: Pt;
}

/** Page points (y up, as the PDF reader gives them) to world units (millimetres): the frame's origin, x and y axes. */
export function pageWorld(frame: PageFrame, mmPerUnit: number): (p: Pt) => Pt {
  return (p: Pt): Pt => {
    const u = p.x / POINTS_PER_UNIT;
    const v = p.y / POINTS_PER_UNIT;
    return {
      x: (frame.origin.x + u * frame.ex.x + v * frame.ey.x) * mmPerUnit,
      y: (frame.origin.y + u * frame.ex.y + v * frame.ey.y) * mmPerUnit,
    };
  };
}

/** The points without repeats, and without the closing point a closed ring repeats. */
export function tidy(pts: readonly Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q.x - p.x) > 1e-9 || Math.abs(q.y - p.y) > 1e-9) out.push(p);
  }
  if (closed && out.length > 2) {
    const a = out[0];
    const z = out[out.length - 1];
    if (Math.abs(a.x - z.x) < 1e-9 && Math.abs(a.y - z.y) < 1e-9) out.pop();
  }
  return out;
}

/** A page-to-world map as data, so the module can compute it: an underlay frame, `ox + x * k`, or `x * k`. */
export type PageMap =
  | { readonly kind: "frame"; readonly frame: PageFrame; readonly mm: number }
  | { readonly kind: "offset"; readonly ox: number; readonly oy: number; readonly k: number }
  | { readonly kind: "scale"; readonly k: number };

/** The closure of a page-to-world map (the same steps as the data, see rust/src/page.rs). */
export function pageMapWorld(map: PageMap): (p: Pt) => Pt {
  if (map.kind === "frame") return pageWorld(map.frame, map.mm);
  if (map.kind === "offset") return (p: Pt): Pt => ({ x: map.ox + p.x * map.k, y: map.oy + p.y * map.k });
  return (p: Pt): Pt => ({ x: p.x * map.k, y: p.y * map.k });
}

/** One path job: a subpath's points and the closed flag tidy takes for it. */
export interface PathJob {
  readonly points: readonly Pt[];
  readonly closed: boolean;
}

/** The map as the module's numbers: [0, origin, ex, ey, mm], [1, ox, oy, k] or [2, k]. */
function mapNumbers(map: PageMap): number[] {
  if (map.kind === "frame") {
    const f = map.frame;
    return [0, f.origin.x, f.origin.y, f.ex.x, f.ex.y, f.ey.x, f.ey.y, map.mm];
  }
  if (map.kind === "offset") return [1, map.ox, map.oy, map.k];
  return [2, map.k];
}

/**
 * The arguments of pdf.wasm's operation 164 for `jobs` under `map`: the page points flat (a Float64Array), each job's
 * point count, each job's closed flag (1 or 0), and the map's numbers. `unpackPlaced` reads its answer.
 */
export function placeTidyArgs(jobs: readonly PathJob[], map: PageMap): [Float64Array, number[], number[], number[]] {
  let n = 0;
  for (const j of jobs) n += j.points.length;
  const xy = new Float64Array(2 * n);
  const counts: number[] = [];
  const closed: number[] = [];
  let at = 0;
  for (const j of jobs) {
    for (const p of j.points) {
      xy[at++] = p.x;
      xy[at++] = p.y;
    }
    counts.push(j.points.length);
    closed.push(j.closed ? 1 : 0);
  }
  return [xy, counts, closed, mapNumbers(map)];
}

/** The module's answer to operation 164 as each job's tidied world points. */
export function unpackPlaced(got: unknown): Pt[][] {
  const [xy, kept] = got as [Float64Array, number[]];
  const out: Pt[][] = [];
  let at = 0;
  for (const k of kept) {
    const pts: Pt[] = new Array(k);
    for (let i = 0; i < k; i++) {
      pts[i] = { x: xy[at++], y: xy[at++] };
    }
    out.push(pts);
  }
  return out;
}

/**
 * Every job's points through `map` and tidy, in one call of pdf.wasm's operation 164; placeTidyTs's answer where no
 * module is in use.
 */
export function placeTidy(jobs: readonly PathJob[], map: PageMap): Pt[][] {
  const got = wasm.call(164, placeTidyArgs(jobs, map));
  return got === NO_WASM ? placeTidyTs(jobs, pageMapWorld(map)) : unpackPlaced(got);
}

/** placeTidy in TypeScript: each job's points through `world`, then tidy. */
export function placeTidyTs(jobs: readonly PathJob[], world: (p: Pt) => Pt): Pt[][] {
  return jobs.map((j) => tidy(j.points.map(world), j.closed));
}
