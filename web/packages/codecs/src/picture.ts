// Texture pictures as a browser and a 3D view can show them: the image types told from their first bytes, and a TGA
// (the usual picture of game and modelling formats, which no browser opens) decoded to a PNG.

import { tgaPng } from "./tga.ts";

/** The image types a texture can show. */
export type ImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp";

/** The image type of a file's first bytes, for the types a texture can show; null for any other (a TGA, a DDS, a TIFF). */
export function imageMimeTs(bytes: Uint8Array): ImageMime | null {
  const at = (i: number): number => bytes[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return "image/gif";
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return "image/webp";
  if (at(0) === 0x42 && at(1) === 0x4d) return "image/bmp";
  return null;
}

/**
 * A texture picture as a texture can show it: a PNG, JPEG, GIF, WebP or BMP as it is, and a TGA (named .tga, the usual
 * picture of game and modelling formats) decoded to a PNG. Null for any other picture, or a TGA that can't be read.
 */
export function pictureOf(bytes: Uint8Array, name: string): { image: Uint8Array; mime: ImageMime } | null {
  const mime = imageMimeTs(bytes);
  if (mime) return { image: bytes, mime };
  if (!/\.tga$/i.test(name)) return null;
  try {
    return { image: tgaPng(bytes), mime: "image/png" };
  } catch {
    return null;
  }
}
