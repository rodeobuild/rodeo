// Draws a picture the way the app's 2D canvas draws it, with no canvas, so the converter (convert/place.ts) can place a
// turned, mirrored, cut or polygon-clipped IMAGE picture under Node. The app (app/dxfImport.ts) sets the canvas's
// transform and clip and calls drawImage (drawPicture) or crops with drawImage's source rectangle (cutPicture); this
// file does the same by hand. Each output pixel's centre goes back through the inverse of the canvas's affine into the
// picture, and is sampled bilinearly: the four nearest pixel centres are mixed, with the colour weighted by alpha, as a
// canvas mixes premultiplied colour, so a transparent edge does not darken. A browser may filter a strong downscale
// with more care than this one does, so a picture drawn far smaller than its pixels can differ from the app's. The
// output is transparent outside the picture and outside the clip polygon (non-zero winding, as the canvas's clip()
// fills). A pixel the picture's edge or the clip's crosses takes the share of it inside both, measured on 256 points
// (`coverage`), as the canvas antialiases its edges. The output is a PNG, which keeps the alpha.

import type { Pt } from "./types.ts";
import { decodeJpeg } from "@rodeo.build/codecs";
import { decodePng } from "@rodeo.build/codecs";
import { encodePng } from "@rodeo.build/codecs";
import { CANVAS_MAX_PIXELS, CANVAS_MAX_SIDE, pictureCanvas, type PictureCanvas, type PictureFit } from "./pictureFit.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The canvas a picture is drawn on: its size in pixels, the affine that maps the picture's pixels to it, and the clip. */
export interface RasterCanvas {
  readonly width: number;
  readonly height: number;
  readonly affine: readonly number[];
  readonly clip: readonly Pt[] | null;
  readonly inverted?: boolean;
}

/** The module's answer for a picture: its RGBA pixels, which are encoded to a PNG here. */
interface RgbaPicture {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

function encodedRaster(out: RgbaPicture): RasterPicture {
  return { bytes: encodePng(out.width, out.height, 4, out.rgba), width: out.width, height: out.height };
}

/** A PNG or JPEG decoded to 8-bit RGBA, rows top down (straight alpha; a JPEG is opaque). */
export interface DecodedPicture {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** A picture drawn into a PNG: the file's bytes and its size in pixels. */
export interface RasterPicture {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/**
 * The picture's pixels as a PNG or JPEG, decoded to RGBA; "not PNG or JPEG" for another kind (GIF, BMP, WebP, a file
 * that is neither), and "not decoded" when the decoder refuses it (a bit depth it does not read, a
 * CMYK or arithmetic-coded JPEG, a cut-short file). The reason is what a caller counts.
 */
export function decodePicture(bytes: Uint8Array): DecodedPicture | "not PNG or JPEG" | "not decoded" {
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!isPng && !isJpeg) return "not PNG or JPEG";
  try {
    if (isPng) {
      const png = decodePng(bytes);
      return { width: png.width, height: png.height, rgba: png.rgba };
    }
    const jpeg = decodeJpeg(bytes);
    const rgba = new Uint8Array(jpeg.width * jpeg.height * 4);
    for (let i = 0, n = jpeg.width * jpeg.height; i < n; i++) {
      rgba[4 * i] = jpeg.rgb[3 * i];
      rgba[4 * i + 1] = jpeg.rgb[3 * i + 1];
      rgba[4 * i + 2] = jpeg.rgb[3 * i + 2];
      rgba[4 * i + 3] = 255;
    }
    return { width: jpeg.width, height: jpeg.height, rgba };
  } catch {
    return "not decoded";
  }
}

/**
 * A picture drawn on the canvas pictureCanvas gives for its corners and clip (the picture is turned, or its clip isn't
 * a rectangle along the axes). Null when the canvas has no area; the caller has already ruled out a clip that leaves
 * nothing (pictureCanvas returns "clipped away" for that, which the caller counts first).
 */
export function drawPicture(pic: DecodedPicture, corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): RasterPicture | null {
  const out = wasm.call(1426, [pic.rgba, pic.width, pic.height, corners, clip, inverted]);
  if (out === NO_WASM) return drawPictureTs(pic, corners, clip, inverted);
  if (out === null) return null;
  return encodedRaster(out as RgbaPicture);
}

/** drawPicture in TypeScript: the fallback, with pictureCanvas and the routed rasterPicture. */
export function drawPictureTs(pic: DecodedPicture, corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): RasterPicture | null {
  const g: PictureCanvas | "clipped away" | null = pictureCanvas(corners, clip, pic.width, pic.height, undefined, undefined, inverted);
  if (!g || g === "clipped away") return null;
  return rasterPicture(pic, g);
}

/**
 * The picture cut to the part of it that shows, as the app's cutPicture makes it: a picture square to the axes and cut
 * to a rectangle, or mirrored either way. Its pixels are the part's pixels, mirrored where the fit says, at the part's
 * own size; a cut over the size caps is scaled down to them (the app's cut has no caps). Null when the part has no
 * area.
 */
export function cutPicture(pic: DecodedPicture, fit: PictureFit): RasterPicture | null {
  const { left, top, right, bottom } = fit.part;
  const out = wasm.call(1425, [pic.rgba, pic.width, pic.height, left, top, right, bottom, fit.flipX, fit.flipY]);
  if (out === NO_WASM) return cutPictureTs(pic, fit);
  if (out === null) return null;
  return encodedRaster(out as RgbaPicture);
}

/** cutPicture in TypeScript: the fallback, with the routed rasterPicture for the pixels. */
export function cutPictureTs(pic: DecodedPicture, fit: PictureFit): RasterPicture | null {
  const { left, top, right, bottom } = fit.part;
  const sx = left * pic.width;
  const sy = top * pic.height;
  const sw = (right - left) * pic.width;
  const sh = (bottom - top) * pic.height;
  if (!(sw > 0 && sh > 0)) return null;
  let width = Math.max(1, Math.round(sw));
  let height = Math.max(1, Math.round(sh));
  const f = Math.min(1, CANVAS_MAX_SIDE / Math.max(width, height), Math.sqrt(CANVAS_MAX_PIXELS / (width * height)));
  if (f < 1) {
    width = Math.max(1, Math.round(width * f));
    height = Math.max(1, Math.round(height * f));
  }
  // the app draws the source part into (0, 0, width, height), mirrored by a flip: a picture column lands at width minus its
  // offset across the part, and a row at height minus its offset down it
  const kx = width / sw;
  const ky = height / sh;
  const affine: [number, number, number, number, number, number] = [
    fit.flipX ? -kx : kx,
    0,
    0,
    fit.flipY ? -ky : ky,
    fit.flipX ? width + sx * kx : -sx * kx,
    fit.flipY ? height + sy * ky : -sy * ky,
  ];
  return rasterPicture(pic, { width, height, affine, clip: null });
}

/**
 * Draws a picture into a PNG of `canvas`'s size: `affine` maps the picture's pixel corners to the canvas as
 * CanvasRenderingContext2D.setTransform takes them (a picture pixel (px, py) counted from its top-left lands at
 * (a·px + c·py + e, b·px + d·py + f)), and `clip` is the clip polygon in canvas pixels. `inverted` shows the picture
 * outside the clip and hides it inside (clip mode 1). Null when the affine has no inverse.
 */
export function rasterPicture(pic: DecodedPicture, canvas: RasterCanvas): RasterPicture | null {
  const out = wasm.call(1424, [pic.rgba, pic.width, pic.height, canvas.width, canvas.height, canvas.affine, canvas.clip, canvas.inverted === true]);
  if (out === NO_WASM) return rasterPictureTs(pic, canvas);
  if (out === null) return null;
  return encodedRaster({ width: canvas.width, height: canvas.height, rgba: out as Uint8Array });
}

/** rasterPicture in TypeScript: the fallback, and the pixels' loop the module mirrors. */
export function rasterPictureTs(
  pic: DecodedPicture,
  canvas: {
    readonly width: number;
    readonly height: number;
    readonly affine: readonly number[];
    readonly clip: readonly Pt[] | null;
    readonly inverted?: boolean;
  },
): RasterPicture | null {
  const [a, b, c, d, e, f] = canvas.affine;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const { width, height } = canvas;
  const W = pic.width;
  const H = pic.height;
  const out = new Uint8Array(width * height * 4);
  const tap = new Float64Array(4);
  const clip = canvas.clip;
  // an inverted clip hides what is inside its polygon, so the picture shows where the polygon test is false
  const inverted = canvas.inverted === true;
  /** Whether a canvas point lies on the picture and inside the clip. */
  const inside = (px: number, py: number): boolean => {
    const dx = px - e;
    const dy = py - f;
    const u = (d * dx - c * dy) / det;
    const v = (-b * dx + a * dy) / det;
    return u >= 0 && u <= W && v >= 0 && v <= H && (!clip || insideNonZero(px, py, clip) !== inverted);
  };
  // the pixels the picture's edges and the clip's pass through, each measured; every other pixel lies wholly inside or
  // wholly outside, which its centre tells (a thin wedge of the clip between a pixel's corners is still measured)
  const corners: Pt[] = [[0, 0], [W, 0], [W, H], [0, H]].map(([px, py]) => ({ x: a * px + c * py + e, y: b * px + d * py + f }));
  const onEdge = new Uint8Array(width * height);
  const markEdge = (p: Pt, q: Pt): void => {
    const steps = Math.ceil(4 * Math.hypot(q.x - p.x, q.y - p.y)) + 1;
    for (let k = 0; k <= steps; k++) {
      const sx = p.x + ((q.x - p.x) * k) / steps;
      const sy = p.y + ((q.y - p.y) * k) / steps;
      // the pixels within half a pixel of each point a quarter pixel apart: every pixel the edge touches, and a few beside it
      for (let ty = Math.floor(sy - 0.5); ty <= Math.floor(sy + 0.5); ty++) {
        if (ty < 0 || ty >= height) continue;
        for (let tx = Math.floor(sx - 0.5); tx <= Math.floor(sx + 0.5); tx++) if (tx >= 0 && tx < width) onEdge[ty * width + tx] = 1;
      }
    }
  };
  for (const ring of clip ? [corners, clip] : [corners]) for (let i = 0; i < ring.length; i++) markEdge(ring[i], ring[(i + 1) % ring.length]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cover = onEdge[y * width + x] ? coverage(inside, x, y) : inside(x + 0.5, y + 0.5) ? 1 : 0;
      if (cover <= 0) continue;
      // the inverse affine: this pixel's centre, as a point of the picture (its top-left is 0, 0); a pixel on the
      // edge whose centre is off the picture takes the colour of the picture's edge, as the canvas clamps it
      const dx = x + 0.5 - e;
      const dy = y + 0.5 - f;
      const u = Math.min(Math.max((d * dx - c * dy) / det, 0), W);
      const v = Math.min(Math.max((-b * dx + a * dy) / det, 0), H);
      // bilinear: the four pixel centres around (u, v), which sit at half-pixel offsets
      const fx = u - 0.5;
      const fy = v - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      tap.fill(0);
      addTap(pic, x0, y0, (1 - tx) * (1 - ty), tap);
      addTap(pic, x0 + 1, y0, tx * (1 - ty), tap);
      addTap(pic, x0, y0 + 1, (1 - tx) * ty, tap);
      addTap(pic, x0 + 1, y0 + 1, tx * ty, tap);
      // tap holds the weight times alpha times each colour, and the weight times alpha: colour is the first over the second
      const alpha = tap[3];
      if (alpha <= 0) continue;
      const o = 4 * (y * width + x);
      out[o] = Math.round(tap[0] / alpha);
      out[o + 1] = Math.round(tap[1] / alpha);
      out[o + 2] = Math.round(tap[2] / alpha);
      out[o + 3] = Math.round(alpha * cover);
    }
  }
  return { bytes: encodePng(width, height, 4, out), width, height };
}

/**
 * The share of pixel (x, y) whose points are inside, on 256 points: a 16 by 16 grid, each row and column skewed a
 * little, so no two points share an x or a y and none falls on a level, upright or 45 degree line through the pixel's
 * corners (a square grid would put 16 points on such an edge, all counted on one side).
 */
function coverage(inside: (x: number, y: number) => boolean, x: number, y: number): number {
  let n = 0;
  for (let j = 0; j < 16; j++) {
    for (let i = 0; i < 16; i++) if (inside(x + (i + 0.5 + (j - 7.5) / 32) / 16, y + (j + 0.5 + (i - 7.5) / 64) / 16)) n++;
  }
  return n / 256;
}

/** One of the four pixels a sample mixes: its weight, alpha-weighted, into the running sums (clamped to the picture's edge). */
function addTap(pic: DecodedPicture, x: number, y: number, weight: number, sums: Float64Array): void {
  if (weight <= 0) return;
  const xc = Math.min(Math.max(x, 0), pic.width - 1);
  const yc = Math.min(Math.max(y, 0), pic.height - 1);
  const k = 4 * (yc * pic.width + xc);
  const w = weight * pic.rgba[k + 3];
  sums[0] += w * pic.rgba[k];
  sums[1] += w * pic.rgba[k + 1];
  sums[2] += w * pic.rgba[k + 2];
  sums[3] += w;
}

/** True when (x, y) lies inside the polygon by the non-zero winding rule. */
function insideNonZero(x: number, y: number, poly: readonly Pt[]): boolean {
  let winding = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const side = (q.x - p.x) * (y - p.y) - (x - p.x) * (q.y - p.y);
    if (p.y <= y) {
      if (q.y > y && side > 0) winding++;
    } else if (q.y <= y && side < 0) winding--;
  }
  return winding !== 0;
}
