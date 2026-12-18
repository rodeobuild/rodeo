// Filter › Sharpen: Sharpen, Sharpen Edges, Sharpen More, Smart Sharpen… and Unsharp Mask…. The
// sharpeners add back the difference between a picture and its blur (or a 3×3 kernel). Smart
// Sharpen's Remove choice picks the blur it assumes; here all three use the same approximation.

import type { CommandSpec } from "../run.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { convolve3x3, gaussianBlur, flag, fromPremul, num, pick, toPremul, writeStraight, type Buf } from "@rodeo.build/raster/filters/convolve";
import { check, choice, slider } from "./params.ts";

/** The 3×3 sharpening kernel (centre 16 over 8: flat areas unchanged) and the stronger one (12 over 4). */
const SHARPEN = [-1, -1, -1, -1, 16, -1, -1, -1, -1];
const SHARPEN_MORE = [-1, -1, -1, -1, 12, -1, -1, -1, -1];

/** Copies the opacity of `from` into `to` (sharpening changes colour only). */
function keepAlpha(to: Buf, from: Buf): Buf {
  for (let i = 3; i < to.length; i += 4) to[i] = from[i];
  return to;
}

/** Sharpen: the 3×3 sharpening kernel. */
export function sharpen(src: Raster, dst: Raster): void {
  const buf = toPremul(src);
  writeStraight(keepAlpha(convolve3x3(buf, src.width, src.height, SHARPEN, 8), buf), dst);
}

/** Sharpen More: the stronger 3×3 kernel. */
export function sharpenMore(src: Raster, dst: Raster): void {
  const buf = toPremul(src);
  writeStraight(keepAlpha(convolve3x3(buf, src.width, src.height, SHARPEN_MORE, 4), buf), dst);
}

/** Sharpen Edges: the sharpening only where the picture has an edge, so flat areas stay as they are. */
export function sharpenEdges(src: Raster, dst: Raster): void {
  const w = src.width;
  const h = src.height;
  const buf = toPremul(src);
  const sharp = convolve3x3(buf, w, h, SHARPEN, 8);
  const s = src.data;
  const lum = (x: number, y: number): number => {
    const cx = Math.min(w - 1, Math.max(0, x));
    const cy = Math.min(h - 1, Math.max(0, y));
    const q = (cy * w + cx) * 4;
    return 0.299 * s[q] + 0.587 * s[q + 1] + 0.114 * s[q + 2];
  };
  const out: Buf = new Float32Array(buf.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const e = Math.abs(lum(x + 1, y) - lum(x - 1, y)) + Math.abs(lum(x, y + 1) - lum(x, y - 1));
      const k = Math.min(1, e / 96);
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[p + c] = buf[p + c] + (sharp[p + c] - buf[p + c]) * k;
      out[p + 3] = buf[p + 3];
    }
  }
  writeStraight(out, dst);
}

/** Smart Sharpen…: an unsharp mask whose small detail is first reduced as noise. */
export const smartSharpenSpec: CommandSpec = {
  title: "Smart Sharpen",
  params: [
    slider("amount", "Amount", 0, 500, 200, "%"),
    slider("radius", "Radius", 0.1, 64, 1, "px", 0.1),
    slider("noise", "Reduce Noise", 0, 100, 10, "%"),
    choice("remove", "Remove", "Lens Blur", ["Gaussian Blur", "Lens Blur", "Motion Blur"]),
    check("more", "More Accurate", false),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const buf = toPremul(src);
    const blur = gaussianBlur(buf, w, h, num(v, "radius"));
    const amount = num(v, "amount") / 100;
    // removing a blur from a lens or motion kind is approximated by the same unsharp detail
    const floor = (num(v, "noise") / 100) * 16 * (pick(v, "remove") === "motion-blur" ? 1.5 : flag(v, "more") ? 0.5 : 1);
    const out: Buf = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) {
      if ((i & 3) === 3) {
        out[i] = buf[i];
        continue;
      }
      const d = buf[i] - blur[i];
      const soft = Math.sign(d) * Math.max(0, Math.abs(d) - floor);
      out[i] = buf[i] + amount * soft;
    }
    writeStraight(out, dst);
  },
};

/** Unsharp Mask…: adds `amount` percent of the difference from the blur, where that difference is over the threshold. */
export const unsharpSpec: CommandSpec = {
  title: "Unsharp Mask",
  params: [slider("amount", "Amount", 1, 500, 50, "%"), slider("radius", "Radius", 0.1, 1000, 1, "px", 0.1), slider("threshold", "Threshold", 0, 255, 0)],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const buf = toPremul(src);
    const blurP = gaussianBlur(buf, w, h, num(v, "radius"));
    const amount = num(v, "amount") / 100;
    const t = num(v, "threshold");
    const straight = src.data;
    const blur = fromPremul(blurP, w, h).data;
    const out: Buf = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i += 4) {
      // the threshold is read on straight colour, the sharpening done on premultiplied
      const over = Math.max(Math.abs(straight[i] - blur[i]), Math.abs(straight[i + 1] - blur[i + 1]), Math.abs(straight[i + 2] - blur[i + 2]));
      for (let c = 0; c < 3; c++) {
        const d = buf[i + c] - blurP[i + c];
        out[i + c] = buf[i + c] + (over >= t ? amount * d : 0);
      }
      out[i + 3] = buf[i + 3];
    }
    writeStraight(out, dst);
  },
};
