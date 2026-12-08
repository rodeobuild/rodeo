// The pictures an Archicad project's fills and surfaces show. An image fill is drawn as its image's
// average colour (Rodeo has no image fills; a texture's plain view shows its average colour the same
// way); a surface's texture becomes a texture of the drawing. The images are files of the project's
// packed or embedded library, named as the fill or surface names them without the extension. Decoding
// needs createImageBitmap and OffscreenCanvas (a page or a worker); without them, or for an image the
// browser can't open (TIFF but in Safari, a broken file), the fill keeps its background colour and the
// surface its colour.

import type { TextureImage } from "@rodeo.build/vwx/building";
import type { Rgb } from "./attributes.ts";
import type { ArchicadRead } from "./read.ts";

/** the longest side a texture's picture keeps; a bigger one is shrunk to it */
const MAX_TEXTURE = 2048;

/** the square an image is shrunk to before its pixels are averaged */
const SAMPLE = 64;

/** The library file an image fill's image name stands for: its name less the extension, any case. */
export function imageFileKey(name: string): string {
  return name.replace(/\.[a-z0-9]{2,4}$/i, "").trim().toLowerCase();
}

/** Each image fill's image (by imageFileKey) and its average colour, 0–255 a channel, over its opaque pixels. */
export async function imageFillColors(r: ArchicadRead): Promise<Map<string, Rgb>> {
  const out = new Map<string, Rgb>();
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return out;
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

/** The average of RGBA pixels, each weighted by its opacity; null when none is opaque at all. */
export function averageOf(px: Uint8ClampedArray | Uint8Array): Rgb | null {
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    const a = px[i + 3];
    r += px[i] * a;
    g += px[i + 1] * a;
    b += px[i + 2] * a;
    w += a;
  }
  return w ? { r: Math.round(r / w), g: Math.round(g / w), b: Math.round(b / w) } : null;
}

/** The library's image files whose names (by imageFileKey) are `wanted`, the first of each name. */
function libraryImages(r: ArchicadRead, wanted: ReadonlySet<string>): Map<string, { bytes: Uint8Array; mime: string }> {
  const files = new Map<string, { bytes: Uint8Array; mime: string }>();
  for (const f of r.library ?? []) {
    const key = imageFileKey(f.fileName);
    if (wanted.has(key) && !files.has(key) && f.mime.startsWith("image/")) files.set(key, f);
  }
  return files;
}

/**
 * Each surface texture's picture (by imageFileKey) as a texture image: a PNG or JPEG kept as it is,
 * any other picture the browser opens as a PNG, one over MAX_TEXTURE pixels shrunk to it; with its
 * average colour and its previews.
 */
export async function surfaceTextureImages(r: ArchicadRead): Promise<Map<string, TextureImage>> {
  const out = new Map<string, TextureImage>();
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return out;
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
