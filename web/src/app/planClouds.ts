// Point-cloud objects (@rodeo.build/vwx's cloudObject.ts) in plan: where one lies, whether a click hits it, and its
// points drawn from above in their colours. A cloud of millions of points draws a million of them, evenly through it
// (planPoints), each a few device pixels square, written straight into a picture of the part of the canvas it covers.

import { planPoints } from "@rodeo.build/vwx/cloudObject";
import type { BBox, PlacedCloud, Pt } from "@rodeo.build/vwx";

/** A point-cloud object as plan reads it: the cloud, the plan box of its points and its plan placement (x' = a x + c y + e, y' = b x + d y + f). */
export interface PlanCloud {
  readonly cloud: PlacedCloud;
  readonly box: BBox;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export function planCloudOf(cloud: PlacedCloud): PlanCloud {
  const m = cloud.matrix;
  const [x0, y0, z0, x1, y1, z1] = cloud.points.box;
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  // the box's corners placed, its heights too (a tilted cloud's plan takes them in)
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? x1 : x0;
    const y = k & 2 ? y1 : y0;
    const z = k & 4 ? z1 : z0;
    const px = x * m[0] + y * m[3] + z * m[6] + m[9];
    const py = x * m[1] + y * m[4] + z * m[7] + m[10];
    bx0 = Math.min(bx0, px);
    by0 = Math.min(by0, py);
    bx1 = Math.max(bx1, px);
    by1 = Math.max(by1, py);
  }
  return { cloud, box: { x0: bx0, y0: by0, x1: bx1, y1: by1 }, a: m[0], b: m[1], c: m[3], d: m[4], e: m[9], f: m[10] };
}

/** Whether a click at `p` (world mm) hits one of the points plan draws of the cloud, `tol` away at most. */
export function cloudHit(pc: PlanCloud, p: Pt, tol: number): boolean {
  const { box } = pc;
  if (p.x < box.x0 - tol || p.x > box.x1 + tol || p.y < box.y0 - tol || p.y > box.y1 + tol) return false;
  const { xy } = planPoints(pc.cloud.points, pc.cloud.colour);
  const t2 = tol * tol;
  for (let i = 0; i + 1 < xy.length; i += 2) {
    const dx = pc.a * xy[i] + pc.c * xy[i + 1] + pc.e - p.x;
    const dy = pc.b * xy[i] + pc.d * xy[i + 1] + pc.f - p.y;
    if (dx * dx + dy * dy <= t2) return true;
  }
  return false;
}

let scratch: HTMLCanvasElement | OffscreenCanvas | null = null;

/**
 * Draws the cloud's points on `ctx` as its current transform places world mm (moved by `dx`, `dy`), each `side`
 * device pixels square, at the context's alpha. Only the part of the canvas the cloud covers is written.
 */
export function drawCloud(ctx: CanvasRenderingContext2D, pc: PlanCloud, dx: number, dy: number, side: number): void {
  const t = ctx.getTransform();
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  // world to device, through the cloud's own placement
  const A = t.a * pc.a + t.c * pc.b;
  const B = t.b * pc.a + t.d * pc.b;
  const C = t.a * pc.c + t.c * pc.d;
  const D = t.b * pc.c + t.d * pc.d;
  const E = t.a * (pc.e + dx) + t.c * (pc.f + dy) + t.e;
  const F = t.b * (pc.e + dx) + t.d * (pc.f + dy) + t.f;
  // the device box it covers, on the canvas
  const corners = [
    [pc.box.x0, pc.box.y0],
    [pc.box.x1, pc.box.y0],
    [pc.box.x0, pc.box.y1],
    [pc.box.x1, pc.box.y1],
  ].map(([x, y]) => [t.a * (x + dx) + t.c * (y + dy) + t.e, t.b * (x + dx) + t.d * (y + dy) + t.f]);
  const left = Math.max(0, Math.floor(Math.min(...corners.map((q) => q[0]))) - side);
  const top = Math.max(0, Math.floor(Math.min(...corners.map((q) => q[1]))) - side);
  const right = Math.min(W, Math.ceil(Math.max(...corners.map((q) => q[0]))) + side);
  const bottom = Math.min(H, Math.ceil(Math.max(...corners.map((q) => q[1]))) + side);
  const w = right - left;
  const h = bottom - top;
  if (w <= 0 || h <= 0) return;
  const image = new ImageData(w, h);
  const px = new Uint32Array(image.data.buffer);
  const { xy, rgb } = planPoints(pc.cloud.points, pc.cloud.colour);
  const half = side >> 1;
  for (let i = 0, k = 0; i + 1 < xy.length; i += 2, k += 3) {
    const sx = Math.round(A * xy[i] + C * xy[i + 1] + E) - left - half;
    const sy = Math.round(B * xy[i] + D * xy[i + 1] + F) - top - half;
    if (sx + side <= 0 || sy + side <= 0 || sx >= w || sy >= h) continue;
    // little-endian RGBA
    const v = (0xff << 24) | (rgb[k + 2] << 16) | (rgb[k + 1] << 8) | rgb[k];
    for (let y = Math.max(0, sy); y < Math.min(h, sy + side); y++) {
      const row = y * w;
      for (let x = Math.max(0, sx); x < Math.min(w, sx + side); x++) px[row + x] = v;
    }
  }
  if (!scratch || scratch.width < w || scratch.height < h) {
    const sw = Math.max(w, scratch?.width ?? 0);
    const sh = Math.max(h, scratch?.height ?? 0);
    scratch = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(sw, sh) : Object.assign(document.createElement("canvas"), { width: sw, height: sh });
  }
  const sctx = scratch.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!sctx) return;
  sctx.putImageData(image, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(scratch, 0, 0, w, h, left, top, w, h);
  ctx.restore();
}
