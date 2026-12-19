// A PDF page turned into drawing shapes: its paths, texts and pictures, each mapped from page points
// to the drawing's world units by the caller's `world` function. This is the shape making of the PDF
// import (app/pdfImport.ts places the result on the active layer) and of a PDF underlay (a DXF or DWG
// underlay's page, placed by its insertion point, scales and turn, and clipped to its clip boundary).
// No DOM here: the pictures' canvas is only touched when a picture has to be decoded or cut.

import type { Attributes, NewShape, Pt, TextStyle } from "@rodeo.build/vwx";
import { opacityPercent, type PdfColor, type PdfPage, type PdfPicture } from "@rodeo.build/pdf/read";
import { pendingGradient, type PendingGradient } from "@rodeo.build/pdf/pdfGradient";
import { clipShape, isConvexRing } from "@rodeo.build/pdf/pageClip";
import { placeTidy, placeTidyTs, type PageMap, type PathJob } from "@rodeo.build/pdf/pageWorld";
import { decodePicture, drawPicture } from "@rodeo.build/vwx/pictureRaster";
import { pictureShow } from "@rodeo.build/vwx/pictureFit";
import { encodePng } from "@rodeo.build/codecs";

export const MIN_WEIGHT = 2;
const MILS_PER_POINT = 1000 / 72;

/** "#rrggbb" for a PDF colour (channels 0..1). */
export function pdfHex(c: PdfColor): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
}

/** Where a page goes in the drawing, and what is placed from it. */
export interface PagePlacement {
  /** page points (y up, as the reader gives them) to world units */
  readonly world: (p: Pt) => Pt;
  /** the same map as data: when given, the paths are placed in one call of the module (pageWorld.ts's placeTidy) */
  readonly map?: PageMap;
  /** world units per page point, for text heights */
  readonly k: number;
  /** the paths are placed (lines and fills) */
  readonly lines: boolean;
  /** the texts are placed */
  readonly text: boolean;
  /** the pictures are placed (their boxes are mapped by `world`, so they must lie square to the axes) */
  readonly pictures: boolean;
  /** a fade in 0..1 that multiplies every opacity (an underlay's fade); left out for 1 */
  readonly fade?: number;
  /** the clip boundary in world units: what lies outside it is cut or dropped (see pageClip.ts) */
  readonly clip?: readonly Pt[];
  /** filled rings as polygons, each outer ring with its holes (pdfImport's fillShapes, which joins holes) */
  readonly fillRings: (rings: Pt[][]) => { points: Pt[]; holes: boolean }[];
}

/** The shapes of a placed page, in paint order, with what each is drawn with. Parallel arrays, one entry per shape. */
export interface PageShapes {
  readonly shapes: NewShape[];
  readonly attrs: (Partial<Attributes> | undefined)[];
  /** the PDF layer (optional content group) of each shape, when it has one */
  readonly layers: (string | undefined)[];
  readonly dashes: (readonly number[] | undefined)[];
  readonly grads: (PendingGradient | undefined)[];
  /** the face, bold and italic each text takes, by its place in `shapes` */
  readonly faces: Map<number, TextStyle>;
  /** the opacity in per cent of a see-through picture, by its place in `shapes` */
  readonly seeThrough: Map<number, number>;
  /** the page's colours as "#rrggbb"; a shape's pen and fill colours index this list */
  readonly colors: string[];
  /** pictures placed (kept after any clip) */
  readonly pictures: number;
  /** what was left out, by kind: the reader's skips, pictures it could not place, shapes outside the clip */
  readonly skipped: Record<string, number>;
}

/** Pictures as image shapes at their places, in paint order, each with the number of paths painted before it. */
export async function pictureShapes(pictures: readonly PdfPicture[], world: (p: Pt) => Pt): Promise<{ shape: NewShape; over: number; layer?: string; opacity?: number }[]> {
  const out: { shape: NewShape; over: number; layer?: string; opacity?: number }[] = [];
  for (const p of pictures) {
    try {
      if (p.corners) {
        // a turned picture is redrawn at its angle; one the clip leaves nothing of is not placed
        const turned = await turnedShape(p, world);
        if (turned) out.push({ shape: turned.shape, over: p.over, layer: p.layer, ...(p.opacity !== undefined ? { opacity: p.opacity } : {}) });
        continue;
      }
      const picture = await pictureOf(p);
      // a JPEG a clip crosses fills only the box of the part that shows
      const box = p.cut?.box ?? p;
      const a = world({ x: box.x0, y: box.y0 });
      const b = world({ x: box.x1, y: box.y1 });
      const shape: NewShape = {
        kind: "image",
        x0: Math.min(a.x, b.x),
        y0: Math.min(a.y, b.y),
        x1: Math.max(a.x, b.x),
        y1: Math.max(a.y, b.y),
        bytes: picture.bytes,
        mime: picture.mime,
        width: picture.width,
        height: picture.height,
      };
      out.push({ shape, over: p.over, layer: p.layer, ...(p.opacity !== undefined ? { opacity: p.opacity } : {}) });
    } catch {
      // left out, and counted by the caller
    }
  }
  return out;
}

/**
 * A turned picture (its corners on the page, see PdfPicture) as an image shape: its pixels drawn at their angle on the
 * axis box of its corners, cut to its clip outline, all mapped through `world`, by pictureRaster.ts's drawPicture (the
 * way the app draws a turned DXF or SVG picture). Null when the clip leaves nothing of it. Throws when the picture can't
 * be decoded or drawn, which pictureShapes counts as left out.
 */
async function turnedShape(p: PdfPicture, world: (q: Pt) => Pt): Promise<{ shape: NewShape } | null> {
  const corners = (p.corners ?? []).map(world);
  const clip = p.clipOutline ? p.clipOutline.map(world) : null;
  const shown = pictureShow(corners, clip);
  if (shown === "clipped away") return null;
  const picture = await pictureOf(p);
  const decoded = decodePicture(picture.bytes);
  if (typeof decoded === "string") throw new Error(`picture ${decoded}`);
  const drawn = drawPicture(decoded, corners, clip);
  if (!drawn) throw new Error("picture has no area");
  const shape: NewShape = { kind: "image", x0: shown.x0, y0: shown.y0, x1: shown.x1, y1: shown.y1, bytes: drawn.bytes, mime: "image/png", width: drawn.width, height: drawn.height };
  return { shape };
}

/**
 * A page picture as the drawing keeps it: a PNG or a JPEG as it is; a JPEG with transparency composited here as a
 * PNG; a JPEG a clip crosses cut here to the pixels that show (`cut`, which the reader can't do without decoding it),
 * as a JPEG again, or as a PNG when it has transparency too.
 */
async function pictureOf(p: PdfPicture): Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg"; width: number; height: number }> {
  if (!p.alpha && !p.cut) return { bytes: p.bytes, mime: p.mime, width: p.width, height: p.height };
  // with no canvas (the converter, under Node) the picture is decoded and cut by hand instead
  if (typeof createImageBitmap === "undefined") return pictureWithoutCanvas(p);
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(p.bytes)], { type: p.mime }), { imageOrientation: "none" });
  try {
    const { width, height } = bitmap;
    // the cut is in the picture's own pixels; the decoded bitmap is the same size, scaled here should it not be
    const sx = width / (p.width || width);
    const sy = height / (p.height || height);
    const cut = p.cut ? { x: p.cut.x * sx, y: p.cut.y * sy, width: Math.max(1, Math.round(p.cut.width * sx)), height: Math.max(1, Math.round(p.cut.height * sy)) } : { x: 0, y: 0, width, height };
    const canvas = new OffscreenCanvas(cut.width, cut.height);
    const ctx = context(canvas);
    ctx.drawImage(bitmap, -cut.x, -cut.y);
    if (p.alpha) {
      const { width: aw, height: ah, bytes: alpha } = p.alpha;
      // the transparency as the alpha channel of a mask the size of the mask
      const mask = new OffscreenCanvas(aw, ah);
      const maskPixels = new Uint8ClampedArray(aw * ah * 4);
      for (let i = 0; i < alpha.length; i++) maskPixels[i * 4 + 3] = alpha[i];
      context(mask).putImageData(new ImageData(maskPixels, aw, ah), 0, 0);
      // destination-in keeps the picture where the mask is opaque, scaling the mask to the whole picture
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(mask, -cut.x, -cut.y, width, height);
    }
    const mime = p.alpha ? "image/png" : "image/jpeg";
    const out = await canvas.convertToBlob(p.alpha ? { type: mime } : { type: mime, quality: 0.92 });
    return { bytes: new Uint8Array(await out.arrayBuffer()), mime, width: cut.width, height: cut.height };
  } finally {
    bitmap.close();
  }
}

/**
 * pictureOf with no canvas: the picture is decoded (pictureRaster's decodePicture), cut to `cut` and given its
 * transparency as the alpha channel. The mask is scaled to the whole picture and sampled bilinearly, as the canvas
 * draws a scaled mask with smoothing, and the result is a PNG. The app keeps a cut JPEG as a JPEG at quality 0.92;
 * the converter writes PNG, since it has no JPEG encoder. Throws with the reason when the picture can't be decoded,
 * which pictureShapes counts as left out.
 */
function pictureWithoutCanvas(p: PdfPicture): { bytes: Uint8Array; mime: "image/png"; width: number; height: number } {
  const decoded = decodePicture(p.bytes);
  if (typeof decoded === "string") throw new Error(`picture ${decoded}`);
  const { width, height, rgba } = decoded;
  // the cut is in the picture's own pixels; the decoded picture is the same size, scaled here should it not be
  const sx = width / (p.width || width);
  const sy = height / (p.height || height);
  const x0 = p.cut ? Math.min(width - 1, Math.max(0, Math.round(p.cut.x * sx))) : 0;
  const y0 = p.cut ? Math.min(height - 1, Math.max(0, Math.round(p.cut.y * sy))) : 0;
  const cw = p.cut ? Math.max(1, Math.min(width - x0, Math.round(p.cut.width * sx))) : width;
  const ch = p.cut ? Math.max(1, Math.min(height - y0, Math.round(p.cut.height * sy))) : height;
  const mask = p.alpha;
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = ((y0 + y) * width + x0 + x) * 4;
      const o = (y * cw + x) * 4;
      out[o] = rgba[i];
      out[o + 1] = rgba[i + 1];
      out[o + 2] = rgba[i + 2];
      const own = rgba[i + 3];
      out[o + 3] = mask ? Math.round((own * sampleMask(mask, x0 + x, y0 + y, width, height)) / 255) : own;
    }
  }
  return { bytes: encodePng(cw, ch, 4, out), mime: "image/png", width: cw, height: ch };
}

/** The mask's value (0 to 255) at picture pixel (x, y) of a width by height picture, the mask stretched over the whole picture. */
function sampleMask(mask: { width: number; height: number; bytes: Uint8Array }, x: number, y: number, width: number, height: number): number {
  const { width: mw, height: mh, bytes } = mask;
  const fx = Math.min(mw - 1, Math.max(0, ((x + 0.5) * mw) / width - 0.5));
  const fy = Math.min(mh - 1, Math.max(0, ((y + 0.5) * mh) / height - 0.5));
  const ax = Math.floor(fx);
  const ay = Math.floor(fy);
  const bx = Math.min(mw - 1, ax + 1);
  const by = Math.min(mh - 1, ay + 1);
  const tx = fx - ax;
  const ty = fy - ay;
  const top = bytes[ay * mw + ax] * (1 - tx) + bytes[ay * mw + bx] * tx;
  const bottom = bytes[by * mw + ax] * (1 - tx) + bytes[by * mw + bx] * tx;
  return top * (1 - ty) + bottom * ty;
}

function context(c: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("the browser has no 2D canvas");
  return ctx;
}

/**
 * The shapes of `page` placed by `p`: its paths (strokes, fills, holed fills and gradients), its texts and its
 * pictures, each cut to `p.clip` when there is one. Colours are slots in `colors`, resolved by the caller once
 * the drawing's colour table takes them in. The line weights and the opacities are as the PDF import gives them.
 */
export async function pageShapes(page: PdfPage, p: PagePlacement): Promise<PageShapes> {
  const { world } = p;
  const fade = p.fade ?? 1;
  const fadePct = (v: number | undefined): number => Math.round(opacityPercent(v) * fade);
  const colors: string[] = [];
  const slots = new Map<string, number>();
  const colorOf = (c: PdfColor): number => {
    const css = pdfHex(c);
    let i = slots.get(css);
    if (i === undefined) {
      i = colors.length;
      colors.push(css);
      slots.set(css, i);
    }
    return i;
  };
  const placed = p.pictures ? await pictureShapes(page.pictures, world) : [];
  const shapes: NewShape[] = [];
  const attrs: (Partial<Attributes> | undefined)[] = [];
  const layers: (string | undefined)[] = [];
  const dashes: (readonly number[] | undefined)[] = [];
  const grads: (PendingGradient | undefined)[] = [];
  const faces = new Map<number, TextStyle>();
  const seeThrough = new Map<number, number>();
  const skipped: Record<string, number> = { ...page.skipped };
  let clipped = 0;
  let pictureCount = 0;
  const convex = p.clip ? isConvexRing(p.clip) : true;
  // a shape goes in as its parts after the clip; returns how many parts were kept
  const add = (shape: NewShape, a: Partial<Attributes> | undefined, layer?: string, dash?: readonly number[], grad?: PendingGradient): number => {
    const parts = p.clip ? clipShape(shape, p.clip, convex) : { parts: [shape], outcome: "kept" as const };
    if (parts.outcome === "dropped") clipped++;
    for (const part of parts.parts) {
      shapes.push(part);
      attrs.push(a);
      layers.push(layer);
      dashes.push(dash);
      grads.push(grad);
    }
    return parts.parts.length;
  };
  // each picture goes in where the page paints it among the line work, so a white band painted
  // before a logo stays beneath it; text goes on top of both
  let nextPicture = 0;
  const picturesTo = (over: number): void => {
    for (; nextPicture < placed.length && placed[nextPicture].over <= over; nextPicture++) {
      const pic = placed[nextPicture];
      const at = shapes.length;
      const kept = add(pic.shape, undefined, pic.layer);
      if (kept === 0) continue;
      pictureCount++;
      if (pic.opacity !== undefined || fade < 1) seeThrough.set(at, fadePct(pic.opacity));
    }
  };
  const noPen: Partial<Attributes> = { lineStyle: 0 };
  const noFill: Partial<Attributes> = { fillPattern: 0 };

  // every subpath's points placed and tidied in one call: a pen takes its subpath's own closed flag, a fill's ring is
  // closed; penAt and ringAt give each subpath's job (a closed subpath's pen and ring share one)
  const jobs: PathJob[] = [];
  const penAt: number[][] = [];
  const ringAt: number[][] = [];
  if (p.lines) {
    for (const path of page.paths) {
      const pen: number[] = [];
      const ring: number[] = [];
      for (const s of path.subpaths) {
        pen.push(jobs.length);
        jobs.push({ points: s.points, closed: s.closed });
        if (!path.fill) ring.push(-1);
        else if (s.closed) ring.push(pen[pen.length - 1]);
        else {
          ring.push(jobs.length);
          jobs.push({ points: s.points, closed: true });
        }
      }
      penAt.push(pen);
      ringAt.push(ring);
    }
  }
  const placedJobs = p.lines ? (p.map ? placeTidy(jobs, p.map) : placeTidyTs(jobs, world)) : [];

  if (p.lines) {
    for (const [i, path] of page.paths.entries()) {
      picturesTo(i);
      const pen: Partial<Attributes> = path.stroke
        ? { lineStyle: 2, lineWeight: Math.max(MIN_WEIGHT, Math.round(path.width * MILS_PER_POINT)), penFore: colorOf(path.stroke), penOpacity: fadePct(path.strokeOpacity) }
        : noPen;
      const fill: Partial<Attributes> = path.fill ? { fillPattern: 1, fillFore: colorOf(path.fill), fillBack: colorOf(path.fill), fillOpacity: fadePct(path.fillOpacity) } : noFill;
      const dash = path.stroke && path.dashes.length > 0 ? path.dashes : undefined;
      // a gradient fill keeps the shape's middle colour in `fill` and takes its gradient in the batch below
      const grad = path.gradient ? pendingGradient(path.gradient, world) : undefined;
      const strokes = (): void => {
        for (const [j, s] of path.subpaths.entries()) {
          const pts = placedJobs[penAt[i][j]];
          if (pts.length === 2 && !s.closed) add({ kind: "line", a: pts[0], b: pts[1] }, { ...pen, ...noFill }, path.layer, dash);
          else if (pts.length >= 2) add({ kind: "polygon", points: pts, closed: s.closed && pts.length >= 3 }, { ...pen, ...noFill }, path.layer, dash);
        }
      };
      if (!path.fill) {
        strokes();
        continue;
      }
      const rings = path.subpaths.map((_s, j) => placedJobs[ringAt[i][j]]).filter((r) => r.length >= 3);
      const polys = p.fillRings(rings);
      // a pen would draw the cuts that join a hole to its outline, so holed fills take their outlines apart
      const holed = path.stroke !== null && polys.some((q) => q.holes);
      for (const q of polys) add({ kind: "polygon", points: q.points, closed: true }, holed ? { ...noPen, ...fill } : { ...pen, ...fill }, path.layer, holed ? undefined : dash, grad);
      if (holed) strokes();
    }
    picturesTo(Infinity);
  }
  if (p.text) {
    for (const t of page.texts) {
      const text = t.text.trim();
      if (!text) continue;
      const lead = t.text.length - t.text.trimStart().length;
      // leading spaces move the start along the baseline
      const shift = lead * 0.25 * t.size;
      const u = { x: Math.cos((t.angle * Math.PI) / 180), y: Math.sin((t.angle * Math.PI) / 180) };
      const at = shapes.length;
      const kept = add(
        {
          kind: "text",
          at: world({ x: t.at.x + u.x * shift, y: t.at.y + u.y * shift }),
          text,
          height: t.size * p.k,
          hAlign: 1,
          vAlign: 2,
          angle: Math.round(t.angle * 100) / 100,
        },
        { penFore: colorOf(t.color), penOpacity: fadePct(t.opacity), fillPattern: 0 },
        t.layer,
      );
      if (kept > 0 && (t.face || t.bold || t.italic)) faces.set(at, { ...(t.face ? { font: t.face } : {}), ...(t.bold ? { bold: true } : {}), ...(t.italic ? { italic: true } : {}) });
    }
  }

  // pictures the reader could not place, and pictures the clip cut away, are left out and counted
  if (page.pictures.length > placed.length) skipped.pictures = page.pictures.length - placed.length;
  if (clipped > 0) skipped["outside the clip"] = clipped;
  return { shapes, attrs, layers, dashes, grads, faces, seeThrough, colors, pictures: pictureCount, skipped };
}
