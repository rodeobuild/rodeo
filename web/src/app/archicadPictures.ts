// The pictures of an Archicad project's image fills and surface textures, decoded with the browser's canvas
// (createImageBitmap and OffscreenCanvas, in a page or a worker): an image fill as its image's average colour,
// a surface's texture as a texture of the drawing. Without a canvas, or for an image the browser can't open
// (TIFF but in Safari, a broken file), the fill keeps its background colour and the surface its colour. The
// package @rodeo.build/archicad finds the files (libraryImages); readArchicadModel takes these as its `pictures`.

import type { TextureImage } from "@rodeo.build/vwx/building";
import type { Rgb } from "@rodeo.build/archicad/attributes";
import { averageOf, imageFileKey, libraryImages } from "@rodeo.build/archicad/imageColors";
import type { ArchicadRead } from "@rodeo.build/archicad/read";

/** the longest side a texture's picture keeps; a bigger one is shrunk to it */
const MAX_TEXTURE = 2048;

/** the square an image is shrunk to before its pixels are averaged */
const SAMPLE = 64;

/** Whether pictures can be decoded here (a canvas: in a page or a worker, not under Node). */
export function decodesPictures(): boolean {
  return typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function";
}

/** Each image fill's image (by imageFileKey) and its average colour, 0–255 a channel, over its opaque pixels. */
export async function imageFillColors(r: ArchicadRead): Promise<Map<string, Rgb>> {
  const out = new Map<string, Rgb>();
  if (!decodesPictures()) return out;
  const wanted = new Set(r.attributes.fills.filter((f) => f.kind === "image" && f.image).map((f) => imageFileKey(f.image!)));
  if (!wanted.size) return out;
  const files = libraryImages(r, wanted);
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
 * average colour and its previews.
 */
export async function surfaceTextureImages(r: ArchicadRead): Promise<Map<string, TextureImage>> {
  const out = new Map<string, TextureImage>();
  if (!decodesPictures()) return out;
  const wanted = new Set(r.attributes.surfaces.flatMap((s) => (s.texture?.name ? [imageFileKey(s.texture.name)] : [])));
  if (!wanted.size) return out;
  for (const [key, f] of libraryImages(r, wanted)) {
    try {
      const bitmap = await createImageBitmap(new Blob([f.bytes as BlobPart], { type: f.mime }));
      try {
        const k = Math.min(1, MAX_TEXTURE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * k));
        const height = Math.max(1, Math.round(bitmap.height * k));
        const mime = f.mime === "image/jpeg" ? "image/jpeg" : "image/png";
        const image = k === 1 && mime === f.mime ? f.bytes : await drawn(bitmap, width, height, mime);
        const sample = new OffscreenCanvas(16, 16).getContext("2d", { willReadFrequently: true })!;
        sample.imageSmoothingQuality = "high";
        sample.drawImage(bitmap, 0, 0, 16, 16);
        const c = averageOf(sample.getImageData(0, 0, 16, 16).data) ?? { r: 128, g: 128, b: 128 };
        out.set(key, { image, mime, width, height, color: [c.r, c.g, c.b], previews: { large: await preview(bitmap, 256), small: await preview(bitmap, 64) } });
      } finally {
        bitmap.close();
      }
    } catch {
      // one the browser can't open: its surfaces keep their colour
    }
  }
  return out;
}

/** The picture drawn `width` × `height` and encoded as `mime`. */
async function drawn(bitmap: ImageBitmap, width: number, height: number, mime: TextureImage["mime"]): Promise<Uint8Array> {
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext("2d")!;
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
