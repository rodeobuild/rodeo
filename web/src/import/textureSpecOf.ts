// A model's picture made ready to be a drawing's texture without a page: the converter's side of app/textureSpecs.ts.
// The picture is decoded in codecs (PNG and JPEG, as decodePicture reads them), so it needs no canvas. Its own bytes are
// kept when nothing recolours it; the masks and recoloured pictures are encoded as PNG. Only a WebP, GIF or BMP goes to the
// browser, where there is one (the converter page's worker); elsewhere it keeps its colour, as a damaged picture does.
// The previews and the average colour are the same as the editor's: the picture fitted in a square (a box average),
// and its average from 16 pixels across.

import { encodePng } from "@rodeo.build/codecs";
import type { MeshTexture } from "@rodeo.build/format";
import type { ImageTextureSpec } from "@rodeo.build/vwx";
import { decodePicture } from "@rodeo.build/vwx/pictureRaster";
import { alphaMaskPixels, averageOf, colorizePixels } from "@rodeo.build/raster/textureMaths";

/** the squares a texture's previews are drawn in, large then small */
const PREVIEW_SIDES = [256, 64] as const;

interface Pixels {
  readonly width: number;
  readonly height: number;
  /** RGBA bytes, row by row */
  readonly rgba: Uint8Array;
  /** the picture's own bytes, when they are a PNG or JPEG that can be kept as they are */
  readonly own?: { readonly bytes: Uint8Array; readonly mime: "image/png" | "image/jpeg" };
}

/**
 * `t` as addImageTexture takes it, its width `t.size * mm` in millimetres; null for one that can't be read (a damaged
 * picture, a CMYK or arithmetic JPEG, a WebP without a browser), whose parts keep their colour.
 */
export async function textureSpecOf(t: MeshTexture, mm: number): Promise<ImageTextureSpec | null> {
  try {
    const px = await pixelsOf(t);
    if (!px) return null;
    const { width, height, rgba } = px;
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
    } else if (px.own) {
      image = px.own.bytes;
      mime = px.own.mime;
    } else {
      image = encodePng(width, height, 4, rgba);
      mime = "image/png";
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

/** A picture's pixels: decoded in codecs when it is a PNG or JPEG, else in the browser when there is one; null when neither reads it. */
async function pixelsOf(t: MeshTexture): Promise<Pixels | null> {
  const pic = decodePicture(t.image);
  if (typeof pic === "object") {
    const png = t.image[0] === 0x89;
    return { width: pic.width, height: pic.height, rgba: pic.rgba, own: { bytes: t.image, mime: png ? "image/png" : "image/jpeg" } };
  }
  if (pic === "not decoded") return null;
  return browserPixels(t.image, t.mime);
}

/** A picture the browser opens, drawn on an OffscreenCanvas and read back; null without the browser's two. */
async function browserPixels(bytes: Uint8Array, mime: string): Promise<Pixels | null> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return null;
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const { width, height } = bitmap;
    const c = new OffscreenCanvas(width, height);
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(bitmap, 0, 0);
    const data = g.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.length) };
  } finally {
    bitmap.close();
  }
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
  const out: (ImageTextureSpec | null)[] = [];
  for (let k = 0; k < textures.length; k++) out.push(used.has(k) ? await textureSpecOf(textures[k]!, mm) : null);
  return out;
}
