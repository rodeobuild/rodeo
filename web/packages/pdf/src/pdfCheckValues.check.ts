// The values a page check compares: a PNG's pixels, and the module's and the TypeScript's objects as they are.
import { inflateSync } from "node:zlib";
import type { PdfFile } from "./read.ts";

// A PNG's deflate bytes differ between engines (read.ts's zlib uses the browser's, the module's png_of uses codecs' Rust),
// so each PNG is compared by its header and its image data inflated: the pixels as the PNG holds them.
function pngPixels(png: Uint8Array): Uint8Array {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  const idat: Uint8Array[] = [];
  let ihdr = new Uint8Array(0);
  while (at + 8 <= png.length) {
    const len = dv.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
    if (type === "IHDR") ihdr = png.slice(at + 8, at + 8 + len);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(ihdr.length + raw.length);
  out.set(ihdr, 0);
  out.set(raw, ihdr.length);
  return out;
}

/**
 * The value with each picture's PNG replaced by its pixels (a PNG that will not inflate stays as it is). Nothing else
 * is changed: keys, their order, undefined values and missing keys are compared as the objects have them.
 */
export function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object" && !(v instanceof Uint8Array)) {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (k === "bytes" && o.mime === "image/png" && x instanceof Uint8Array) {
        try {
          out[k] = pngPixels(x);
        } catch {
          out[k] = x;
        }
      } else out[k] = canonical(x);
    }
    return out;
  }
  return v;
}

// ---- the outputs, as the TypeScript gives them ------------------------------------------------------------------------
// A page and a file are compared as read.ts's objects are: a gradient stop is { at, color }, skipped is an object of
// counts by kind, a path's gradient is left out when it has none, and layer is set even when undefined. The module's
// values must have exactly these shapes; nothing is reshaped here to make them agree.

export function pageOut(pg: any): unknown {
  return pg;
}

export function fileOut(f: PdfFile): unknown {
  return { pages: f.pages, info: f.info, catalogue: f.catalogue, encryption: f.encryption };
}
