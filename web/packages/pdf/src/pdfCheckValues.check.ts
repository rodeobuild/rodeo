// The values a page check compares: a PNG's pixels, the module's and the TypeScript's objects as one canonical shape.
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

/** The value with each picture's PNG replaced by its pixels (a PNG that will not inflate stays as it is). */
export function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object" && !(v instanceof Uint8Array)) {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    // keys in sorted order: a picture's keys come out in its box's order, which the TypeScript and the module give differently
    for (const [k, x] of Object.entries(o).sort(([p1], [p2]) => (p1 < p2 ? -1 : p1 > p2 ? 1 : 0))) {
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


// ---- the outputs, as the module's values have them ----------------------------------------------------------------
const colOut = (c: { r: number; g: number; b: number } | null | undefined) => (c ? { r: c.r, g: c.g, b: c.b } : null);
const ptOut = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });
const pathOut = (p: any) => ({
  subpaths: p.subpaths.map((s: any) => ({ points: s.points.map(ptOut), closed: s.closed })),
  stroke: colOut(p.stroke),
  fill: colOut(p.fill),
  width: p.width,
  dashes: p.dashes,
  cap: p.cap,
  join: p.join,
  miter: p.miter,
  layer: p.layer ?? null,
  gradient: p.gradient
    ? { shape: p.gradient.shape, origin: ptOut(p.gradient.origin), u: ptOut(p.gradient.u), v: ptOut(p.gradient.v), stops: p.gradient.stops.map((s: any) => [s.at, colOut(s.color)]) }
    : null,
});
const textOut = (t: any) => ({ at: ptOut(t.at), angle: t.angle, size: t.size, text: t.text, color: colOut(t.color), opacity: t.opacity ?? null, layer: t.layer ?? null });
const pictureOut = (p: any) => {
  const jpeg = p.mime === "image/jpeg";
  const cutBox = !jpeg && p.cut !== undefined;
  const o: Record<string, unknown> = cutBox ? { x0: p.x0, x1: p.x1, y1: p.y1, y0: p.y0 } : { x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 };
  o.mime = p.mime;
  o.bytes = p.bytes;
  o.width = p.width;
  o.height = p.height;
  if (jpeg) o.alpha = p.alpha ? { width: p.alpha.width, height: p.alpha.height, bytes: p.alpha.bytes } : undefined;
  o.over = p.over;
  o.layer = p.layer ?? undefined;
  if (jpeg && p.cut) o.cut = { x: p.cut.x, y: p.cut.y, width: p.cut.width, height: p.cut.height, box: { x0: p.cut.box.x0, x1: p.cut.box.x1, y1: p.cut.box.y1, y0: p.cut.box.y0 } };
  if (p.corners) o.corners = p.corners.map(ptOut);
  if (p.clipOutline) o.clipOutline = p.clipOutline.map(ptOut);
  return o;
};
const boxOut = (b: { x0: number; y0: number; x1: number; y1: number } | null) => (b ? { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 } : null);

export function pageOut(pg: any): unknown {
  return {
    width: pg.width,
    height: pg.height,
    printBoxes: { bleed: boxOut(pg.printBoxes.bleed), trim: boxOut(pg.printBoxes.trim), art: boxOut(pg.printBoxes.art) },
    group: pg.group ? { colorSpace: pg.group.colorSpace, isolated: pg.group.isolated, knockout: pg.group.knockout } : null,
    paths: pg.paths.map(pathOut),
    texts: pg.texts.map(textOut),
    pictures: pg.pictures.map(pictureOut),
    skipped: Object.entries(pg.skipped),
    layers: pg.layers,
    notes: pg.notes,
    fields: pg.fields,
    needAppearances: pg.needAppearances,
    type3Glyphs: pg.type3Glyphs,
  };
}

export function fileOut(f: PdfFile): unknown {
  return { pages: f.pages, info: f.info, catalogue: f.catalogue, encryption: f.encryption ?? null };
}

