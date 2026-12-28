// A model's picture made ready to be a drawing's texture, for the converter. In a browser it is made as the editor makes it
// (app/textureSpecs.ts, on a canvas). Elsewhere (the command line, a server) it is decoded in codecs, which reads PNG and JPEG:
// its own bytes are kept when nothing recolours it, and its masks and recoloured pictures are encoded as PNG. A WebP, GIF or
// BMP there leaves its parts their colour, as a damaged picture does. The previews and the average colour are as the editor's:
// the picture fitted in a square, and its average from 16 pixels across.

import { encodePng } from "@rodeo.build/codecs";
import type { MeshTexture } from "@rodeo.build/format";
import type { ImageTextureSpec } from "@rodeo.build/vwx";
import { decodePicture } from "@rodeo.build/vwx/pictureRaster";
import { pictureSize, sniffMime } from "@rodeo.build/svg/svgImage";
import { textureSpec } from "../app/textureSpecs.ts";
import { alphaMaskPixels, averageOf, colorizePixels } from "@rodeo.build/raster/textureMaths";

/** the squares a texture's previews are drawn in, large then small */
const PREVIEW_SIDES = [256, 64] as const;

/**
 * The pixels decoded for one model's previews, at most (six pictures of 4096 pixels across). Decoding is most of the time a
 * picture takes, so past it a picture that needs no change is kept as it is, with a plain grey preview.
 */
const DECODED_AT_MOST = 100_000_000;
const PLAIN = 160;

/** What is left of DECODED_AT_MOST for one model. */
interface Budget {
  pixels: number;
}

/**
 * `t` as addImageTexture takes it, its width `t.size * mm` in millimetres; null for one that can't be read (a damaged
 * picture, a CMYK or arithmetic JPEG, a WebP without a browser), whose parts keep their colour.
 */
export async function textureSpecOf(t: MeshTexture, mm: number, budget: Budget = { pixels: DECODED_AT_MOST }): Promise<ImageTextureSpec | null> {
  if (typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function") return textureSpec(t, mm);
  try {
    const own = sniffMime(t.image);
    if (own !== "image/png" && own !== "image/jpeg") return null;
    const size = pictureSize(t.image);
    if (size && !t.cutout && !t.colorize && size.width * size.height > budget.pixels) return undecoded(t, mm, own, size);
    const pic = decodePicture(t.image);
    if (typeof pic !== "object") return null;
    const { width, height, rgba } = pic;
    budget.pixels -= width * height;
    const view = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length);
    // the large preview is the one full pass over the picture; the small preview and the average come from it
    const large = fit(rgba, width, height, PREVIEW_SIDES[0]);
    const average = averageOf(new Uint8ClampedArray(resample(large.pixels, large.dw, large.dh, 16, 16).buffer));
    // a texture its alpha cuts out takes a mask of that alpha (none when the image is opaque throughout)
    const cut = t.cutout ? alphaMaskPixels(view, t.cutoff) : undefined;
    const mask = cut ? { image: encodePng(width, height, 4, new Uint8Array(cut.buffer, cut.byteOffset, cut.length)), mime: "image/png" as const, width, height } : undefined;
    let image: Uint8Array;
    let mime: ImageTextureSpec["mime"];
    if (t.colorize) {
      // recoloured as SketchUp colorizes it (colorizePixels), encoded as a PNG
      const recoloured = colorizePixels(new Uint8ClampedArray(view), t.colorize, average);
      image = encodePng(width, height, 4, new Uint8Array(recoloured.buffer, recoloured.byteOffset, recoloured.length));
      mime = "image/png";
    } else {
      image = t.image;
      mime = own;
    }
    // the whole picture fitted in each square, transparent around it, as the resource browser shows a texture
    const small = fit(large.pixels, large.dw, large.dh, PREVIEW_SIDES[1]);
    const previews = [large, small].map((f, i) => encodePng(PREVIEW_SIDES[i]!, PREVIEW_SIDES[i]!, 4, centred(f, PREVIEW_SIDES[i]!)));
    return {
      image,
      mime,
      width,
      height,
      size: t.size * mm,
      color: average,
      previews: { large: previews[0]!, small: previews[1]! },
      ...(mask ? { mask } : {}),
    };
  } catch {
    return null;
  }
}

/** The picture kept as it is, not decoded: its size from its header, its previews and its colour a plain grey. */
function undecoded(t: MeshTexture, mm: number, mime: ImageTextureSpec["mime"], { width, height }: { width: number; height: number }): ImageTextureSpec {
  const tile = (side: number): Uint8Array => encodePng(side, side, 4, new Uint8Array(side * side * 4).map((_, i) => (i % 4 === 3 ? 255 : PLAIN)));
  return { image: t.image, mime, width, height, size: t.size * mm, color: [PLAIN, PLAIN, PLAIN], previews: { large: tile(PREVIEW_SIDES[0]), small: tile(PREVIEW_SIDES[1]) } };
}

/** The picture fitted inside a `side` square, at its own proportions: a box average at the fitted size. */
function fit(rgba: Uint8Array, width: number, height: number, side: number): { pixels: Uint8Array; dw: number; dh: number; side: number } {
  const k = Math.min(side / width, side / height);
  const dw = Math.max(1, Math.round(width * k));
  const dh = Math.max(1, Math.round(height * k));
  return { pixels: resample(rgba, width, height, dw, dh), dw, dh, side };
}

/** A fitted picture centred in its square, transparent round it. */
function centred(f: { pixels: Uint8Array; dw: number; dh: number; side: number }, side: number): Uint8Array {
  const out = new Uint8Array(side * side * 4);
  const ox = Math.floor((side - f.dw) / 2);
  const oy = Math.floor((side - f.dh) / 2);
  for (let y = 0; y < f.dh; y++) out.set(f.pixels.subarray(y * f.dw * 4, (y + 1) * f.dw * 4), ((oy + y) * side + ox) * 4);
  return out;
}

/**
 * RGBA pixels averaged into `dw` by `dh` pixels, each taking the (alpha-weighted) mean of the source pixels it covers. A
 * source smaller than the output repeats its pixels, as a stretch does.
 */
function resample(src: Uint8Array, width: number, height: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * height) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * width) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / dw));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * width + sx) * 4;
          const al = src[i + 3]!;
          r += src[i]! * al;
          g += src[i + 1]! * al;
          b += src[i + 2]! * al;
          a += al;
          n++;
        }
      }
      const o = (y * dw + x) * 4;
      if (a > 0) {
        out[o] = r / a;
        out[o + 1] = g / a;
        out[o + 2] = b / a;
      }
      out[o + 3] = a / n;
    }
  }
  return out;
}

/**
 * Each of a model's pictures a part uses, made one at a time (so one decoded picture is held at a time), in its place in
 * `textures`; the others are null and never decoded. `mm` is the millimetres a unit of the model's texture sizes is.
 */
export async function textureSpecsOf(textures: readonly MeshTexture[], used: ReadonlySet<number>, mm: number): Promise<(ImageTextureSpec | null)[]> {
  const budget: Budget = { pixels: DECODED_AT_MOST };
  const out: (ImageTextureSpec | null)[] = [];
  for (let k = 0; k < textures.length; k++) out.push(used.has(k) ? await textureSpecOf(textures[k]!, mm, budget) : null);
  return out;
}
