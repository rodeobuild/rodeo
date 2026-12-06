// The average colour of each image an Archicad image fill shows, for drawing the fill as that colour
// (Rodeo has no image fills; a texture's plain view shows its average colour the same way). The images
// are files of the project's packed or embedded library, named as the fill names them without the
// extension. Decoding needs createImageBitmap and OffscreenCanvas (a page or a worker); without them,
// or for an image the browser can't open, the fill keeps its background colour.

import type { Rgb } from "./attributes.ts";
import type { ArchicadRead } from "./read.ts";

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
  const files = new Map<string, { bytes: Uint8Array; mime: string }>();
  for (const f of r.library ?? []) {
    const key = imageFileKey(f.fileName);
    if (wanted.has(key) && !files.has(key) && f.mime.startsWith("image/")) files.set(key, f);
  }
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
