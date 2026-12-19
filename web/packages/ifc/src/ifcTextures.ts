// IFC textures, read for the parts of a face set that shows one. An IfcIndexedTriangleTextureMap gives each triangle of
// a triangulated face set its (u, v) at each corner: its TexCoordIndex (1-based, one row a triangle) picks the pairs of
// an IfcTextureVertexList. The picture is the texture in the map's Maps, else the one in the face set's surface style
// with textures (IfcSurfaceStyleWithTextures): an IfcImageTexture (a file beside the IFC, by its URL), an IfcBlobTexture
// (a PNG or JPEG file as hex text inside the IFC) or an IfcPixelTexture (its pixels, ARGB or RGB, rows from the bottom).
// Pixel textures are written as PNG here, so every picture the reader gives is PNG or JPEG. Pure functions over the
// values web-ifc gives, so the check runs them under Node. See the ledger page docs/formats/ifc.md.

import { encodePng } from "@rodeo.build/codecs";
import { imageMime } from "@rodeo.build/codecs";
import { NO_WASM, type MeshTexture } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export { encodePng };

/**
 * The bytes of an IFC binary value (IfcBinary) written as text: one hex digit for the number of unused bits in the
 * last byte, then the hex digits, two a byte. A value that is not hex text gives null.
 */
export function binaryBytes(text: string): Uint8Array | null {
  const out = wasm.inUse() ? wasm.call(15, text) : NO_WASM;
  return out === NO_WASM ? binaryBytesTs(text) : (out as Uint8Array | null);
}

/** binaryBytes in TypeScript (the reference the module is checked against). */
export function binaryBytesTs(text: string): Uint8Array | null {
  if (!/^[0-7][0-9A-Fa-f]*$/.test(text)) return null;
  const hex = text.slice(1);
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/**
 * An IfcPixelTexture's pixels as a PNG: `pixels` are the pixel values as IFC binary text (one per pixel, `components`
 * bytes each, ARGB when there are four, RGB when three), in rows from the bottom of the picture up. Null when a pixel
 * is not binary text or the count is not width × height.
 */
export function pixelTexturePng(width: number, height: number, components: number, pixels: readonly unknown[]): Uint8Array | null {
  const out = wasm.inUse() ? wasm.call(16, [width, height, components, pixels]) : NO_WASM;
  return out === NO_WASM ? pixelTexturePngTs(width, height, components, pixels) : (out as Uint8Array | null);
}

/** pixelTexturePng in TypeScript (the reference the module is checked against). */
export function pixelTexturePngTs(width: number, height: number, components: number, pixels: readonly unknown[]): Uint8Array | null {
  if (components !== 3 && components !== 4) return null;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return null;
  if (pixels.length !== width * height) return null;
  const out = new Uint8Array(width * height * components);
  for (let y = 0; y < height; y++) {
    // IFC's first row is the bottom one
    const srcRow = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const text = pixels[srcRow * width + x];
      const bytes = typeof text === "string" ? binaryBytes(text) : null;
      if (!bytes || bytes.length < components) return null;
      const at = (y * width + x) * components;
      if (components === 4) {
        // ARGB in the file, RGBA in the picture
        out[at] = bytes[1];
        out[at + 1] = bytes[2];
        out[at + 2] = bytes[3];
        out[at + 3] = bytes[0];
      } else {
        out[at] = bytes[0];
        out[at + 1] = bytes[1];
        out[at + 2] = bytes[2];
      }
    }
  }
  return encodePng(width, height, components, out);
}

/**
 * Each row of a map's TexCoordIndex as the (u, v) of its three corners, six numbers (IFC's 1-based indexes into the
 * texture vertex list's pairs). A row whose index names no pair gives null, and that triangle is drawn plain.
 */
export function triangleUvs(pairs: readonly (readonly number[])[], rows: readonly (readonly number[])[]): (number[] | null)[] {
  const out = wasm.inUse() ? wasm.call(17, [pairs, rows]) : NO_WASM;
  return out === NO_WASM ? triangleUvsTs(pairs, rows) : (out as (number[] | null)[]);
}

/** triangleUvs in TypeScript (the reference the module is checked against). */
export function triangleUvsTs(pairs: readonly (readonly number[])[], rows: readonly (readonly number[])[]): (number[] | null)[] {
  return rows.map((row) => {
    if (row.length !== 3) return null;
    const out: number[] = [];
    for (const k of row) {
      const pair = Number.isInteger(k) && k >= 1 ? pairs[k - 1] : undefined;
      if (!pair || pair.length < 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) return null;
      out.push(pair[0], pair[1]);
    }
    return out;
  });
}

/** The picture of one texture entity as the reader takes it, or the reason it is left out. */
export type PictureRead = { image: Uint8Array; mime: MeshTexture["mime"] } | { skip: string };

/** The file names an image texture's URL may name (the path as written, its last part), lower case, for a lookup. */
export function urlNames(url: string): string[] {
  const out = wasm.inUse() ? wasm.call(18, url) : NO_WASM;
  return out === NO_WASM ? urlNamesTs(url) : (out as string[]);
}

/** urlNames in TypeScript (the reference the module is checked against). */
export function urlNamesTs(url: string): string[] {
  const clean = url.replace(/\\/g, "/").replace(/^\.\//, "");
  const last = clean.slice(clean.lastIndexOf("/") + 1);
  return [...new Set([clean.toLowerCase(), last.toLowerCase()])];
}

/** A picture from the bytes a texture carries (a blob's raster or an image file), when it is PNG or JPEG. */
export function pictureOf(bytes: Uint8Array | null): PictureRead {
  if (!bytes || !bytes.length) return { skip: "texture image not in the file" };
  const mime = imageMime(bytes);
  if (mime !== "image/png" && mime !== "image/jpeg") return { skip: "texture image not in PNG or JPEG" };
  return { image: bytes, mime };
}

/**
 * An IfcCartesianTransformationOperator2D (or its non-uniform subtype) of a texture's TextureTransform, as the reader
 * reads it: its LocalOrigin's coordinates, its Axis1's components (null when left out), its Scale (null when left out,
 * which is 1) and, for the non-uniform one, its Scale2 (null when left out or uniform).
 */
export interface TextureOperator {
  origin: readonly number[];
  axis1: readonly number[] | null;
  scale: number | null;
  scale2: number | null;
}

/**
 * The same operator in X3D's TextureTransform fields, which IFC4 names for it (IfcSurfaceTexture: centre = LocalOrigin,
 * rotation = Axis1's angle, scale S = Scale, scale T = Scale2): the centre in texture space, the rotation in radians
 * (counter-clockwise from Axis1), and the two scales. The reader does not apply these to the texture coordinates
 * (see docs/formats/ifc.md, Open questions): it reads them so it can say what a file asks for.
 */
export interface TextureTransform {
  centre: [number, number];
  rotation: number;
  scaleS: number;
  scaleT: number;
}

/** The transform of an operator, or null when its origin is not two numbers or a scale is not above zero (IFC requires it). */
export function textureTransformOf(op: TextureOperator): TextureTransform | null {
  const out = wasm.inUse() ? wasm.call(19, op) : NO_WASM;
  return out === NO_WASM ? textureTransformOfTs(op) : (out as TextureTransform | null);
}

/** textureTransformOf in TypeScript (the reference the module is checked against). */
export function textureTransformOfTs(op: TextureOperator): TextureTransform | null {
  if (op.origin.length !== 2 || !op.origin.every(Number.isFinite)) return null;
  const scaleS = op.scale ?? 1;
  const scaleT = op.scale2 ?? scaleS;
  if (!(scaleS > 0) || !(scaleT > 0)) return null;
  const a = op.axis1;
  const rotation = a !== null && a.length === 2 && a.every(Number.isFinite) && (a[0] !== 0 || a[1] !== 0) ? Math.atan2(a[1], a[0]) : 0;
  return { centre: [op.origin[0], op.origin[1]], rotation, scaleS, scaleT };
}

/** True when a transform changes nothing: no turn and both scales 1 (the centre then moves nothing). */
export function isUnitTransform(t: TextureTransform): boolean {
  const out = wasm.inUse() ? wasm.call(20, t) : NO_WASM;
  return out === NO_WASM ? isUnitTransformTs(t) : (out as boolean);
}

/** isUnitTransform in TypeScript (the reference the module is checked against). */
export function isUnitTransformTs(t: TextureTransform): boolean {
  return t.rotation === 0 && t.scaleS === 1 && t.scaleT === 1;
}

/** A transform as words for the import's notes: its scales, its turn in degrees and its centre. */
export function describeTransform(t: TextureTransform): string {
  const out = wasm.inUse() ? wasm.call(21, t) : NO_WASM;
  return out === NO_WASM ? describeTransformTs(t) : (out as string);
}

/** describeTransform in TypeScript (the reference the module is checked against). */
export function describeTransformTs(t: TextureTransform): string {
  const scale = t.scaleS === t.scaleT ? `scale ${t.scaleS}` : `scales ${t.scaleS} and ${t.scaleT}`;
  const turn = t.rotation === 0 ? "" : `, turned ${Math.round((t.rotation * 180) / Math.PI * 1000) / 1000}°`;
  return `texture transform (${scale}${turn}, centre ${t.centre[0]}, ${t.centre[1]})`;
}
