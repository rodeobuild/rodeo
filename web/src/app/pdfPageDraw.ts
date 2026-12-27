// Draws part of a PDF page on a canvas, for a PDF placed in a Vectorworks drawing (vwx's placedPdf.ts). It is run in a
// worker (pdfPage.worker.ts), so reading and drawing a page with hundreds of thousands of lines never holds up the
// editor. The page is read by the same reader File > Import PDF uses, so what that leaves out is left out here too.

import type { PdfColor, PdfPage, PdfPath } from "@rodeo.build/pdf/read";
import type { BBox, Pt } from "@rodeo.build/vwx/types";
import { pictureShapes } from "../import/pdfPage.ts";
import { withWasm } from "./formatWasm.ts";

/** The part of a page to draw: its box in fractions of the page (y up), and the crop's outline when that is not the box. */
export interface PagePart {
  readonly region: BBox;
  readonly outline: readonly Pt[] | null;
}

/** A page read and ready to draw. */
export interface ReadPage {
  readonly page: PdfPage;
  readonly pictures: readonly { readonly bitmap: ImageBitmap; readonly box: BBox; readonly over: number; readonly opacity: number }[];
}

const TEXT_FONT = "Helvetica, Arial, sans-serif";

/** Page `number` (from 1) of a PDF, read; its last page when it has fewer. Throws when the file can't be read. */
export async function readPage(file: Uint8Array, number: number): Promise<ReadPage> {
  const { openPdf } = await withWasm(import("@rodeo.build/pdf/read"), "pdf");
  const pdf = await openPdf(file);
  const page = await pdf.page(Math.min(Math.max(1, number), Math.max(1, pdf.pages)) - 1);
  const pictures: { bitmap: ImageBitmap; box: BBox; over: number; opacity: number }[] = [];
  for (const { shape, over, opacity } of await pictureShapes(page.pictures, (p) => p)) {
    if (shape.kind !== "image") continue;
    // one that can't be decoded is left out, as the import leaves it out
    const bitmap = await createImageBitmap(new Blob([shape.bytes as BlobPart], { type: shape.mime })).catch(() => null);
    if (bitmap) pictures.push({ bitmap, box: shape, over, opacity: opacity ?? 1 });
  }
  return { page, pictures };
}

/** `part` of a read page as a `width` by `height` picture, clear where the page draws nothing. */
export function drawPage({ page, pictures }: ReadPage, part: PagePart, width: number, height: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("the browser has no 2D canvas");
  const { region: r, outline } = part;
  const sx = width / ((r.x1 - r.x0) * page.width);
  const sy = height / ((r.y1 - r.y0) * page.height);
  // page points, y up from the page's bottom left, to the picture's pixels
  ctx.setTransform(sx, 0, 0, -sy, -r.x0 * page.width * sx, r.y1 * page.height * sy);
  if (outline) {
    ctx.beginPath();
    for (const p of outline) ctx.lineTo(p.x * page.width, p.y * page.height);
    ctx.clip();
  }
  // no line is thinner than a pixel
  const thin = 1 / Math.min(sx, sy);
  let next = 0;
  // each picture goes in where the page paints it among its line work
  const picturesTo = (over: number): void => {
    for (; next < pictures.length && pictures[next].over <= over; next++) {
      const { bitmap, box, opacity } = pictures[next];
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(box.x0, box.y1);
      ctx.scale(1, -1);
      ctx.drawImage(bitmap, 0, 0, box.x1 - box.x0, box.y1 - box.y0);
      ctx.restore();
    }
  };
  page.paths.forEach((path, i) => {
    picturesTo(i);
    drawPath(ctx, path, thin);
  });
  picturesTo(Infinity);
  ctx.textBaseline = "alphabetic";
  for (const t of page.texts) {
    if (t.opacity === 0 || !t.text.trim() || !(t.size > 0)) continue;
    ctx.save();
    ctx.globalAlpha = t.opacity ?? 1;
    ctx.fillStyle = css(t.color);
    ctx.translate(t.at.x, t.at.y);
    ctx.rotate((t.angle * Math.PI) / 180);
    ctx.scale(t.size / TEXT_PX, -t.size / TEXT_PX);
    ctx.font = `${t.italic ? "italic " : ""}${t.bold ? "bold " : ""}${TEXT_PX}px ${t.face ? `${JSON.stringify(t.face)}, ` : ""}${TEXT_FONT}`;
    // the page's own font is not drawn, so the text is fitted to the length it has there
    const wide = ctx.measureText(t.text).width;
    if (t.width && wide > 0) ctx.scale((t.width * TEXT_PX) / t.size / wide, 1);
    ctx.fillText(t.text, 0, 0);
    ctx.restore();
  }
  return canvas;
}

/** the size texts are set at, then scaled: a browser rounds the widths of very small fonts */
const TEXT_PX = 100;

function drawPath(ctx: OffscreenCanvasRenderingContext2D, path: PdfPath, thin: number): void {
  const p = new Path2D();
  for (const s of path.subpaths) {
    s.points.forEach((q, i) => (i === 0 ? p.moveTo(q.x, q.y) : p.lineTo(q.x, q.y)));
    if (s.closed) p.closePath();
  }
  if (path.fill || path.gradient) {
    ctx.globalAlpha = path.fillOpacity ?? 1;
    ctx.fillStyle = path.gradient ? gradientOf(ctx, path.gradient) : css(path.fill!);
    // a ring inside another is a hole in it, as the import reads them
    ctx.fill(p, "evenodd");
  }
  if (path.stroke) {
    ctx.globalAlpha = path.strokeOpacity ?? 1;
    ctx.strokeStyle = css(path.stroke);
    ctx.lineWidth = Math.max(path.width, thin);
    ctx.lineCap = path.cap === 1 ? "round" : path.cap === 2 ? "square" : "butt";
    ctx.lineJoin = path.join === 1 ? "round" : path.join === 2 ? "bevel" : "miter";
    ctx.miterLimit = path.miter > 0 ? path.miter : 10;
    ctx.setLineDash(path.dashes.map(Math.abs));
    ctx.stroke(p);
  }
}

function gradientOf(ctx: OffscreenCanvasRenderingContext2D, g: NonNullable<PdfPath["gradient"]>): CanvasGradient {
  const { origin: o, u } = g;
  const paint = g.shape === 1 ? ctx.createLinearGradient(o.x, o.y, u.x, u.y) : ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, Math.hypot(u.x - o.x, u.y - o.y));
  for (const s of g.stops) paint.addColorStop(Math.min(1, Math.max(0, s.at)), css(s.color));
  return paint;
}

const css = (c: PdfColor): string => `rgb(${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(" ")})`;
