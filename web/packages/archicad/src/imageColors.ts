// The pictures an Archicad project's fills and surfaces show. An image fill is drawn as its image's
// average colour (Rodeo has no image fills; a texture's plain view shows its average colour the same
// way); a surface's texture becomes a texture of the drawing. The images are files of the project's
// packed or embedded library, named as the fill or surface names them without the extension. Decoding
// the pictures needs a canvas, so it is the program's (the editor's is web/src/app/archicadPictures.ts,
// which readArchicadModel takes as its `pictures`); here are the names and the averaging they share.

import type { Rgb } from "./attributes.ts";
import type { ArchicadRead } from "./read.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The library file an image fill's image name stands for: its name less the extension, any case. */
export function imageFileKey(name: string): string {
  return name.replace(/\.[a-z0-9]{2,4}$/i, "").trim().toLowerCase();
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

/** The image fills' pictures (by imageFileKey): the names of the image fills of the file's fill definitions. */
export function imageFillKeys(r: ArchicadRead): Set<string> {
  const keys = wasm.call(502, r.attributes.fills.map((f) => ({ kind: f.kind, image: f.image })));
  return keys === NO_WASM ? imageFillKeysTs(r) : new Set(keys as string[]);
}

/** imageFillKeys in TypeScript (the module's op 502 gives the same keys; it is the fallback). */
export function imageFillKeysTs(r: ArchicadRead): Set<string> {
  return new Set(r.attributes.fills.filter((f) => f.kind === "image" && f.image).map((f) => imageFileKey(f.image!)));
}

/** The surface textures' pictures (by imageFileKey): the names of the textures of the file's surfaces. */
export function textureKeys(r: ArchicadRead): Set<string> {
  const keys = wasm.call(503, r.attributes.surfaces.map((s) => ({ name: s.texture?.name })));
  return keys === NO_WASM ? textureKeysTs(r) : new Set(keys as string[]);
}

/** textureKeys in TypeScript (the module's op 503 gives the same keys; it is the fallback). */
export function textureKeysTs(r: ArchicadRead): Set<string> {
  return new Set(r.attributes.surfaces.flatMap((s) => (s.texture?.name ? [imageFileKey(s.texture.name)] : [])));
}

/**
 * The texture flags that together have a picture's alpha make the surface see-through: the alpha is used (1), and for its
 * transparency (8). Used for anything else (its bumps, its shine: a rough plaster, zinc) it leaves the surface solid.
 */
export const ALPHA_CUTS = 9;

/**
 * The library's image files whose names (by imageFileKey) are `wanted`, the first of each name; `cutOut` where a surface shows it
 * cut out by its alpha.
 */
export function libraryImages(r: ArchicadRead, wanted: ReadonlySet<string>): Map<string, { bytes: Uint8Array; mime: string; cutOut?: boolean }> {
  const cut = new Set(r.attributes.surfaces.flatMap((s) => (s.texture?.name && (s.texture.flags & ALPHA_CUTS) === ALPHA_CUTS ? [imageFileKey(s.texture.name)] : [])));
  const files = new Map<string, { bytes: Uint8Array; mime: string; cutOut?: boolean }>();
  for (const f of r.library ?? []) {
    const key = imageFileKey(f.fileName);
    if (wanted.has(key) && !files.has(key) && f.mime.startsWith("image/")) files.set(key, { bytes: f.bytes, mime: f.mime, ...(cut.has(key) ? { cutOut: true } : {}) });
  }
  return files;
}
