// The pictures of an Archicad project's image fills and surface textures, decoded with the browser's canvas
// (createImageBitmap and OffscreenCanvas, in a page or a worker): an image fill as its image's average colour,
// a surface's texture as a texture of the drawing. Without a canvas, or for an image the browser can't open
// (TIFF but in Safari, a broken file), the fill keeps its background colour and the surface its colour. The
// package @rodeo.build/archicad finds the files (libraryImages); readArchicadModel takes these as its `pictures`.

import type { TextureImage } from "@rodeo.build/vwx/building";
import type { Rgb } from "@rodeo.build/archicad/attributes";
import { averageOf } from "@rodeo.build/archicad/imageColors";

/** the longest side a texture's picture keeps; a bigger one is shrunk to it */
const MAX_TEXTURE = 2048;

/** the share of a picture that must be clear for its alpha to cut it out */
const CLEAR_SHARE = 0.002;

/** the square an image is shrunk to before its pixels are averaged */
const SAMPLE = 64;

/** A picture of the project's library: its bytes and MIME type (the files libraryImages finds). */
export interface LibraryPicture {
  bytes: Uint8Array;
  mime: string;
  /** its alpha cuts it out */
  cutOut?: boolean;
}

/** Whether pictures can be decoded here (a canvas: in a page or a worker, not under Node). */
export function decodesPictures(): boolean {
  return typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function";
}

/** Each picture file's (by imageFileKey, the library's image fills' pictures) average colour, 0–255 a channel, over its opaque pixels. */
export async function imageFillColors(files: ReadonlyMap<string, LibraryPicture>): Promise<Map<string, Rgb>> {
  const out = new Map<string, Rgb>();
  if (!decodesPictures() || !files.size) return out;
  const canvas = new OffscreenCanvas(SAMPLE, SAMPLE);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return out;
  for (const [key, f] of files) {
    try {
      const bitmap = await createImageBitmap(new Blob([f.bytes as BlobPart], { type: f.mime }));
      g.clearRect(0, 0, SAMPLE, SAMPLE);
      g.imageSmoothingQuality = "high";
      g.drawImage(bitmap, 0, 0, SAMPLE, SAMPLE);
      bitmap.close();
      const c = averageOf(g.getImageData(0, 0, SAMPLE, SAMPLE).data);
      if (c) out.set(key, c);
    } catch {
      // an image the browser can't open (TIFF, a broken file): the fill keeps its background
    }
  }
  return out;
}

/**
 * Each surface texture's picture (by imageFileKey) as a texture image: a PNG or JPEG kept as it is,
 * any other picture the browser opens as a PNG, one over MAX_TEXTURE pixels shrunk to it; with its
 * average colour and its previews, and one cut out by its alpha with its mask. One whose alpha is there for
 * something else (its bumps, its shine) is solid, in the colours it holds.
 */
export async function surfaceTextureImages(files: ReadonlyMap<string, LibraryPicture>): Promise<Map<string, TextureImage>> {
  const out = new Map<string, TextureImage>();
  if (!decodesPictures()) return out;
  for (const [key, f] of files) {
    try {
      let bitmap = await createImageBitmap(new Blob([f.bytes as BlobPart], { type: f.mime }));
      try {
        const k = Math.min(1, MAX_TEXTURE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * k));
        const height = Math.max(1, Math.round(bitmap.height * k));
        const mask = f.cutOut ? await maskOf(bitmap, width, height) : null;
        const solid = mask || !mayHaveAlpha(f) ? null : await solidOf(bitmap, width, height);
        if (solid) {
          bitmap.close();
          bitmap = solid;
        }
        const mime = mask || f.mime === "image/jpeg" ? "image/jpeg" : "image/png";
        const sample = new OffscreenCanvas(16, 16).getContext("2d", { willReadFrequently: true })!;
        sample.imageSmoothingQuality = "high";
        sample.drawImage(bitmap, 0, 0, 16, 16);
        const c = averageOf(sample.getImageData(0, 0, 16, 16).data) ?? { r: 128, g: 128, b: 128 };
        // a cut-out picture's clear part takes its average colour, so its edges show no dark rim
        const image = k === 1 && mime === f.mime && !mask && !solid ? f.bytes : await drawn(bitmap, width, height, mime, mask ? `rgb(${c.r} ${c.g} ${c.b})` : undefined);
        out.set(key, { image, mime, width, height, ...(mask ? { mask } : {}), color: [c.r, c.g, c.b], previews: { large: await preview(bitmap, 256), small: await preview(bitmap, 64) } });
      } finally {
        bitmap.close();
      }
    } catch {
      // one the browser can't open: its surfaces keep their colour
    }
  }
  return out;
}

/** Whether a picture can hold an alpha: not a JPEG, nor a PNG of plain grey or colours without a clear one. */
export function mayHaveAlpha(f: LibraryPicture): boolean {
  if (f.mime === "image/jpeg") return false;
  if (f.mime !== "image/png") return true;
  // the header's colour type: 4 and 6 have an alpha, a palette (3) may have clear colours, 0 and 2 a clear one (tRNS, rare)
  const type = f.bytes[25] ?? 6;
  return type !== 0 && type !== 2;
}

/** Makes RGBA pixels solid in the colours they hold, a quite clear one (it holds none) in `ground`; whether any was see-through. */
export function solidPixels(px: Uint8ClampedArray, ground: Rgb): boolean {
  let any = false;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]!;
    if (a === 255) continue;
    any = true;
    if (a === 0) {
      px[i] = ground.r;
      px[i + 1] = ground.g;
      px[i + 2] = ground.b;
    }
    px[i + 3] = 255;
  }
  return any;
}

/** The picture `width` × `height` in the colours it holds without its alpha; null where it has none. */
async function solidOf(bitmap: ImageBitmap, width: number, height: number): Promise<ImageBitmap | null> {
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, width, height);
  const pixels = g.getImageData(0, 0, width, height);
  if (!solidPixels(pixels.data, averageOf(pixels.data) ?? { r: 128, g: 128, b: 128 })) return null;
  g.putImageData(pixels, 0, 0);
  return createImageBitmap(c);
}

/** A picture's alpha as a mask `width` × `height`, white where it is solid; null where hardly any of it is clear. */
async function maskOf(bitmap: ImageBitmap, width: number, height: number): Promise<NonNullable<TextureImage["mask"]> | null> {
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, width, height);
  const pixels = g.getImageData(0, 0, width, height);
  const px = pixels.data;
  let clear = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]!;
    if (a < 128) clear++;
    px[i] = px[i + 1] = px[i + 2] = a;
    px[i + 3] = 255;
  }
  if (clear < CLEAR_SHARE * width * height) return null;
  g.putImageData(pixels, 0, 0);
  return { image: new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer()), mime: "image/png", width, height };
}

/** The picture drawn `width` × `height` and encoded as `mime`, over `ground` where it is see-through. */
async function drawn(bitmap: ImageBitmap, width: number, height: number, mime: TextureImage["mime"], ground?: string): Promise<Uint8Array> {
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext("2d")!;
  if (ground) {
    g.fillStyle = ground;
    g.fillRect(0, 0, width, height);
  }
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, width, height);
  return new Uint8Array(await (await c.convertToBlob({ type: mime, quality: 0.9 })).arrayBuffer());
}

/** A square PNG `size` across with the whole picture fitted in it, as the Resources tiles show a texture. */
async function preview(bitmap: ImageBitmap, size: number): Promise<Uint8Array> {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext("2d")!;
  const k = Math.min(size / bitmap.width, size / bitmap.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, (size - bitmap.width * k) / 2, (size - bitmap.height * k) / 2, bitmap.width * k, bitmap.height * k);
  return new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
}
