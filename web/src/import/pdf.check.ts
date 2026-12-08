// Checks the PDF reader's pictures under Node. Run from web/:
//   npx tsx src/import/pdf.check.ts
// Small PDFs are built here in code and read back with openPdf. A Flate RGB picture with an 8-bit
// soft mask comes out as a PNG whose pixels and alpha are the file's, in the box it fills on the
// page; a mask of another size is stretched over it. A JPEG (bytes that start FF D8) goes through
// untouched at its dictionary's size, and its soft mask comes back as an alpha plane; a rectangular
// clip that crosses a JPEG keeps it whole and names the pixels the clip keeps (the app cuts it). A mirrored
// raw picture has its rows and columns turned to match; a mirrored JPEG is left out. A turned
// picture keeps its corners and clip outline (its pixels are redrawn at the angle by pdfPage.ts, checked below);
// CMYK and JPEG 2000 are counted and not read, and so is a picture of more than
// 268 million pixels. An inline picture (BI ... ID ... EI) is read like a picture XObject. A picture in a Form XObject takes the form's matrix, indexed, gray and
// 1-bit samples come out as RGB, and paths still come through beside the pictures.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { crc32 } from "@rodeo.build/vwx/bytes";
import { opacityPercent, openPdf, type PdfColor, type PdfPage, type PdfPicture } from "@rodeo.build/pdf/read";
import { parseFontProgram } from "@rodeo.build/pdf/pdfFont";
import { bytesOf, embeddedCMap, japan1Unicode, parseCMap, rawOf, setCMapSource } from "@rodeo.build/pdf/pdfCMap";
import { iccCmykColor, iccColor as parseIcc } from "@rodeo.build/pdf/pdfIcc";
import { pendingGradient } from "@rodeo.build/pdf/pdfGradient";
import { pageShapes } from "./pdfPage.ts";
import { decodePicture } from "@rodeo.build/vwx/pictureRaster";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((v, i) => v === b[i]);
const boxIs = (p: PdfPicture | undefined, x0: number, y0: number, x1: number, y1: number): boolean =>
  !!p && near(p.x0, x0) && near(p.y0, y0) && near(p.x1, x1) && near(p.y1, y1);
const boxOf = (p: PdfPicture | undefined): string => (p ? [p.x0, p.y0, p.x1, p.y1].join(" ") : "none");

// ---- building PDFs -------------------------------------------------------------------------

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A PDF of numbered objects, object 1 the catalogue; each body is text or bytes. */
function pdfOf(bodies: readonly (string | Uint8Array)[]): Uint8Array {
  const parts: Uint8Array[] = [enc("%PDF-1.7\n")];
  bodies.forEach((body, i) => parts.push(enc(`${i + 1} 0 obj\n`), typeof body === "string" ? enc(body) : body, enc("\nendobj\n")));
  parts.push(enc(`trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\n%%EOF\n`));
  return Buffer.concat(parts);
}

/** A stream object: its dictionary entries and its data. */
function stream(entries: string, data: Uint8Array): Uint8Array {
  return Buffer.concat([enc(`<< ${entries} /Length ${data.length} >>\nstream\n`), data, enc("\nendstream")]);
}

/** An image XObject: its dictionary entries and its data. */
const image = (entries: string, data: Uint8Array): Uint8Array => stream(`/Type /XObject /Subtype /Image ${entries}`, data);

/** A one-page PDF, object 4 its content and objects from 5 on `extra`. */
function onePage(content: string | Uint8Array, resources: string, extra: Uint8Array[] = []): Uint8Array {
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << ${resources} >> >>`,
    stream("", typeof content === "string" ? enc(content) : content),
    ...extra,
  ]);
}

async function firstPage(bytes: Uint8Array): Promise<PdfPage> {
  return (await openPdf(bytes)).page(0);
}

/** The first page with shadings read as bands (the `gradients` option off), for the checks of band geometry. */
async function bandPage(bytes: Uint8Array): Promise<PdfPage> {
  return (await openPdf(bytes)).page(0, { gradients: false });
}

// ---- reading PNGs back --------------------------------------------------------------------

/** zlib data inflated by the browser's stream type. */
async function unzlib(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(data as BufferSource).catch(() => undefined);
  writer.close().catch(() => undefined);
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

/** A PNG read back: its size, bit depth and colour type, its pixels row by row, and whether its checksums and row filters are right. */
async function readPng(png: Uint8Array): Promise<{ width: number; height: number; depth: number; colorType: number; px: Uint8Array; ok: boolean }> {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let ok = same(png.subarray(0, 8), [137, 80, 78, 71, 13, 10, 26, 10]);
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const len = v.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + len);
    if (crc32(png.subarray(at + 4, at + 8 + len)) !== v.getUint32(at + 8 + len)) ok = false;
    if (type === "IHDR") {
      width = v.getUint32(at + 8);
      height = v.getUint32(at + 12);
      depth = body[8];
      colorType = body[9];
    } else if (type === "IDAT") idat.push(body);
    at += 12 + len;
  }
  const raw = await unzlib(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : 3;
  const row = width * ch;
  const px = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    // every row starts with its filter type, 0 (none) here
    if (raw[y * (row + 1)] !== 0) ok = false;
    px.set(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)), y * row);
  }
  return { width, height, depth, colorType, px, ok };
}

const pngOf = async (p: PdfPicture | undefined): Promise<Awaited<ReturnType<typeof readPng>> | null> => (p ? readPng(p.bytes) : null);

// ---- the samples -------------------------------------------------------------------------

/** a 2 by 2 RGB picture: red, green / blue, white */
const RGB = Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255);
/** its soft mask, one byte a pixel: opaque, half, clear, quarter */
const MASK = Uint8Array.of(255, 128, 0, 64);
/** a JPEG's first bytes and some more; not a whole picture, which the reader doesn't decode */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9]);
const FLATE = "/Filter /FlateDecode";
/** an 8 by 8 CMYK JPEG written by Pillow (an Adobe APP14 marker): solid cyan 200, magenta 40, yellow and black 0 */
const CMYK_JPEG = Buffer.from("/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAFAgACAAIBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwD+bev6uK/v4r+/iv/Z", "base64");

/** A one-page form: a text field "form.w" (its value and default appearance on the parent, the widget with a box and maybe an appearance). */
function formPdf(needAppearances: boolean, withAppearance: boolean): Uint8Array {
  return pdfOf([
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [8 0 R] /NeedAppearances ${needAppearances} /DR << /Font << /Helv 6 0 R >> >> >> >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << >> /Annots [5 0 R] >>",
    stream("", new Uint8Array()),
    `<< /Type /Annot /Subtype /Widget /Rect [10 40 110 60] /Parent 8 0 R /T (w) ${withAppearance ? "/AP << /N 9 0 R >>" : ""} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< >>",
    "<< /T (form) /FT /Tx /V (Hello \\(x\\)) /DA (/Helv 10 Tf 0 g) /Kids [5 0 R] >>",
    stream("/Type /XObject /Subtype /Form /BBox [0 0 100 20]", enc("0 0 1 rg 0 0 100 20 re f")),
  ]);
}

// ---- checks ------------------------------------------------------------------------------

{
  // a text field with no appearance: its value is read from the parent (the name is form.w) and drawn as text in its box
  const page = await firstPage(formPdf(false, false));
  const f = page.fields?.[0];
  check(page.fields?.length === 1 && f?.name === "form.w" && f?.value === "Hello (x)", `a text field's name and inherited value are read (${JSON.stringify(f)})`);
  check(!!f && f.drawn && near(f.box.x0, 10) && near(f.box.y0, 40) && near(f.box.x1, 110) && near(f.box.y1, 60), "a field with no appearance draws its value in its box");
  check(page.texts.some((t) => t.text === "Hello (x)" && t.at.x >= 12 && t.at.x < 14), `the value is text on the page at the box's left (${page.texts.map((t) => `${t.text}@${t.at.x}`).join(" ")})`);
}

{
  // with an appearance and NeedAppearances false: the appearance is drawn and the value is not
  const page = await firstPage(formPdf(false, true));
  check(page.fields?.[0]?.drawn === false && page.paths.length === 1 && !page.texts.some((t) => t.text === "Hello (x)"), "a field with an appearance keeps it when NeedAppearances is false");
}

{
  // NeedAppearances true: the value is drawn as text in place of the stale appearance
  const page = await firstPage(formPdf(true, true));
  check(page.needAppearances === true && page.fields?.[0]?.drawn === true && page.paths.length === 0 && page.texts.some((t) => t.text === "Hello (x)"), "with NeedAppearances the value is drawn as text and the appearance is not");
}

{
  const page = await firstPage(
    onePage("q 100 0 0 50 10 20 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE} /SMask 6 0 R`, deflateSync(RGB)),
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceGray ${FLATE}`, deflateSync(MASK)),
    ]),
  );
  const p: PdfPicture | undefined = page.pictures[0];
  check(page.pictures.length === 1, "a flate RGB picture with a soft mask comes in as one picture");
  check(!!p && p.mime === "image/png" && p.width === 2 && p.height === 2, "it is a 2 by 2 PNG");
  check(boxIs(p, 10, 20, 110, 70), `it fills its box on the page, 10 20 110 70 (got ${boxOf(p)})`);
  const png = await pngOf(p);
  check(!!png && png.ok && png.colorType === 6 && png.depth === 8, "the PNG is 8-bit RGBA with its checksums and filters right");
  check(!!png && same(png.px, [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255, 64]), "its pixels and alpha are the picture's and its soft mask's");
}

{
  // a soft mask of another size is stretched over the picture
  const page = await firstPage(
    onePage("q 100 0 0 50 10 20 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE} /SMask 6 0 R`, deflateSync(RGB)),
      image(`/Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray ${FLATE}`, deflateSync(Uint8Array.of(128))),
    ]),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.px.filter((_, i) => i % 4 === 3).every((a) => a === 128), "a 1 by 1 soft mask gives every pixel alpha 128");
}

{
  // a JPEG goes through as it is, at its dictionary's size
  const page = await firstPage(onePage("q 80 0 0 40 5 5 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 37 /Height 21 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode`, JPEG)]));
  const p: PdfPicture | undefined = page.pictures[0];
  check(page.pictures.length === 1 && p?.mime === "image/jpeg", "a JPEG comes in as a JPEG");
  check(!!p && same(p.bytes, JPEG) && p.width === 37 && p.height === 21, "its bytes are the file's, its size the dictionary's (37 by 21)");
  check(boxIs(p, 5, 5, 85, 45), `it fills its box (got ${boxOf(p)})`);
  check(p?.alpha === undefined, "without a soft mask it has no alpha");
}

{
  // a JPEG's soft mask comes back as an alpha plane, its size as the mask's
  const page = await firstPage(
    onePage("q 80 0 0 40 5 5 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image("/Width 37 /Height 21 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /SMask 6 0 R", JPEG),
      image(`/Width 4 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceGray ${FLATE}`, deflateSync(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8))),
    ]),
  );
  const p: PdfPicture | undefined = page.pictures[0];
  check(!!p?.alpha && p.alpha.width === 4 && p.alpha.height === 2 && same(p.alpha.bytes, [1, 2, 3, 4, 5, 6, 7, 8]), "a JPEG's soft mask comes back as a 4 by 2 alpha plane");
  check(!!p && p.mime === "image/jpeg" && same(p.bytes, JPEG), "the JPEG itself is still untouched");
}

{
  // mirrored: the first is turned left to right, the second top to bottom
  const page = await firstPage(
    onePage("q -100 0 0 50 110 20 cm /Im1 Do Q q 100 0 0 -50 10 90 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE}`, deflateSync(RGB)),
    ]),
  );
  const [left, top]: (PdfPicture | undefined)[] = page.pictures;
  check(page.pictures.length === 2, "two mirrored pictures come in, in the order they are painted");
  check(boxIs(left, 10, 20, 110, 70) && boxIs(top, 10, 40, 110, 90), `each fills its own box (got ${boxOf(left)} and ${boxOf(top)})`);
  const a = await pngOf(left);
  const b = await pngOf(top);
  check(!!a && same(a.px, [0, 255, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255]), "a picture mirrored across has its columns turned");
  check(!!b && same(b.px, [0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0]), "a picture mirrored down has its rows turned");
}

{
  const page = await firstPage(onePage("q 80 0 0 -40 5 45 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 37 /Height 21 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode", JPEG)]));
  check(page.pictures.length === 0 && page.skipped["flipped pictures"] === 1, "a mirrored JPEG is left out and counted as flipped");
}

{
  // a turned picture keeps its corners, where its matrix puts them: the image's bottom left, bottom right, top right and
  // top left (pictureFit.ts's order), and its box is their axis box; it is not cut here, and nothing is left out
  const RED40 = Uint8Array.from({ length: 40 * 40 * 3 }, (_, i) => (i % 3 === 0 ? 255 : 0));
  const red = image(`/Width 40 /Height 40 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE}`, deflateSync(RED40));
  const at = (m: number[], x: number, y: number): { x: number; y: number } => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
  const c30 = Math.cos(Math.PI / 6);
  const s30 = Math.sin(Math.PI / 6);
  const m30 = [60 * c30, 60 * s30, -60 * s30, 60 * c30, 100, 100];
  const mSkew = [60, 20, -10, 50, 200, 100];
  const m90 = [0, 50, -100, 0, 150, 10];
  const turn = (m: number[], clip = ""): Promise<PdfPage> => firstPage(onePage(`${clip}q ${m.join(" ")} cm /Im1 Do Q`, "/XObject << /Im1 5 0 R >>", [red]));
  for (const [name, m] of [["30 degrees", m30], ["skewed", mSkew], ["90 degrees", m90]] as const) {
    const page = await turn(m);
    const p = page.pictures[0];
    const want = [at(m, 0, 0), at(m, 1, 0), at(m, 1, 1), at(m, 0, 1)];
    const got = p?.corners ?? [];
    check(page.pictures.length === 1 && !page.skipped["turned pictures"] && got.length === 4 && got.every((q, i) => near(q.x, want[i].x) && near(q.y, want[i].y)), `a picture turned ${name} comes in with its corners where its matrix puts them (got ${JSON.stringify(got)})`);
    const x0 = Math.min(...want.map((q) => q.x));
    const x1 = Math.max(...want.map((q) => q.x));
    const y0 = Math.min(...want.map((q) => q.y));
    const y1 = Math.max(...want.map((q) => q.y));
    check(boxIs(p, x0, y0, x1, y1), `a turned ${name} picture's box is the axis box of its corners (got ${boxOf(p)})`);
  }
  // the redraw (pageShapes, as the app and the converter place it): a PNG on that box, opaque inside the picture and
  // see-through at the box's corners when the picture is turned off them
  const redrawn = async (m: number[], clip = ""): Promise<{ shape: { x0: number; y0: number; x1: number; y1: number }; px: { width: number; height: number; rgba: Uint8Array } } | null> => {
    const placed = (await pageShapes(await turn(m, clip), { world: (q) => q, k: 1, lines: true, text: false, pictures: true, fillRings: () => [] })).shapes[0];
    if (placed?.kind !== "image") return null;
    const decoded = decodePicture(placed.bytes);
    return typeof decoded === "string" ? null : { shape: placed, px: decoded };
  };
  // the alpha, then the red, of the redrawn pixel at (fx, fy) of its box, fractions across from the left and down from the top
  const pixelAt = (px: { width: number; height: number; rgba: Uint8Array }, fx: number, fy: number): number[] => {
    const x = Math.min(px.width - 1, Math.floor(fx * px.width));
    const y = Math.min(px.height - 1, Math.floor(fy * px.height));
    const o = 4 * (y * px.width + x);
    return [px.rgba[o], px.rgba[o + 1], px.rgba[o + 2], px.rgba[o + 3]];
  };
  const t30 = await redrawn(m30);
  check(!!t30 && near(t30.shape.x0, 100 - 60 * s30) && near(t30.shape.y0, 100) && near(t30.shape.x1, 100 + 60 * c30) && near(t30.shape.y1, 100 + 60 * s30 + 60 * c30), `the 30 degree redraw is placed on the corners' axis box (got ${t30 ? JSON.stringify([t30.shape.x0, t30.shape.y0, t30.shape.x1, t30.shape.y1]) : "none"})`);
  if (t30) {
    const mid = pixelAt(t30.px, 0.5, 0.5);
    check(mid[3] === 255 && mid[0] > 240 && mid[1] < 16, `the 30 degree redraw's centre pixel is the picture's colour (${mid.join(",")})`);
    const outside = [[0.01, 0.01], [0.99, 0.01], [0.01, 0.99], [0.99, 0.99]].map(([fx, fy]) => pixelAt(t30.px, fx, fy)[3]);
    check(outside.every((alpha) => alpha === 0), `the 30 degree redraw's box corners lie outside the picture and are see-through (alpha ${outside.join(",")})`);
  }
  const t90 = await redrawn(m90);
  if (t90) {
    const corners = [[0.01, 0.01], [0.99, 0.01], [0.01, 0.99], [0.99, 0.99]].map(([fx, fy]) => pixelAt(t90.px, fx, fy)[3]);
    check(corners.every((alpha) => alpha === 255), `a 90 degree picture fills its box, so its corners are opaque (alpha ${corners.join(",")})`);
  }
  // which way it faces: a 2 by 2 picture (top row red, green; bottom row blue, white) turned a quarter by m90 puts its
  // bottom left (unit (0, 0), blue) at (150, 10), the box's bottom right; its bottom right (white) at the top right; its
  // top right (green) at the top left; its top left (red) at the bottom left
  const QUAD = Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
  const quad = image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE}`, deflateSync(QUAD));
  const quadPage = await firstPage(onePage(`q ${m90.join(" ")} cm /Im1 Do Q`, "/XObject << /Im1 5 0 R >>", [quad]));
  const quadPlaced = (await pageShapes(quadPage, { world: (q) => q, k: 1, lines: true, text: false, pictures: true, fillRings: () => [] })).shapes[0];
  const quadPx = quadPlaced?.kind === "image" ? decodePicture(quadPlaced.bytes) : null;
  const colourAt = (fx: number, fy: number): string => (quadPx && typeof quadPx !== "string" ? pixelAt(quadPx, fx, fy).slice(0, 3).join(",") : "");
  const faces = [colourAt(0.1, 0.1), colourAt(0.9, 0.1), colourAt(0.1, 0.9), colourAt(0.9, 0.9)];
  check(faces.join(" ") === "0,255,0 255,255,255 255,0,0 0,0,255", `a quarter-turned picture faces the way its matrix turns it: green, white, red and blue from the top left (got ${faces.join(" ")})`);
  // a rectangular clip cuts the redraw's box; a clip the picture lies wholly outside leaves nothing, and is not counted
  const cut = await redrawn(m30, "0 0 120 120 re W n ");
  check(!!cut && near(cut.shape.x0, 100 - 60 * s30) && near(cut.shape.x1, 120) && near(cut.shape.y0, 100) && near(cut.shape.y1, 120),`a clip cuts the redrawn box to its overlap (got ${cut ? [cut.shape.x0, cut.shape.y0, cut.shape.x1, cut.shape.y1].join(" ") : "none"})`);
  const gone = await turn(m30, "0 0 10 10 re W n ");
  check(gone.pictures.length === 0 && !gone.skipped["turned pictures"], "a turned picture the clip leaves nothing of is not read");
}

{
  // the form's matrix [2 0 0 2 10 5] over the picture's unit square at 5 5 to 35 25
  const page = await firstPage(
    onePage("q /Fm1 Do Q", "/XObject << /Fm1 5 0 R >>", [
      stream("/Type /XObject /Subtype /Form /BBox [0 0 200 100] /Matrix [2 0 0 2 10 5] /Resources << /XObject << /Im1 6 0 R >> >>", enc("30 0 0 20 5 5 cm /Im1 Do")),
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE}`, deflateSync(RGB)),
    ]),
  );
  check(boxIs(page.pictures[0], 20, 15, 80, 55), `a picture in a Form XObject takes the form's matrix (got ${boxOf(page.pictures[0])})`);
}

{
  // a white band, then a picture over it, then a line over both
  const page = await firstPage(
    onePage("1 g 0 50 100 50 re f q 80 0 0 40 10 55 cm /Im1 Do Q 0 G 0 0 m 100 100 l S", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE}`, deflateSync(RGB)),
    ]),
  );
  check(page.paths.length === 2 && page.pictures[0]?.over === 1, "a picture knows it was painted after the band and before the line");
}

{
  // a raw DeviceCMYK picture is read: no ink is white, all black is black, and cyan alone is cyan (the device formula, as the fills use)
  const page = await firstPage(onePage("q 30 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 3 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceCMYK", Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0))]));
  const png = await pngOf(page.pictures[0]);
  check(page.pictures.length === 1 && page.skipped["pictures in other formats"] === undefined && !!png && png.ok && same(png.px, [255, 255, 255, 0, 0, 0, 0, 255, 255]), `a raw CMYK picture is read: white, black, cyan (${png ? png.px.join(" ") : "no png"})`);
}

{
  // 16-bit samples: each sample's high byte is its value, the low byte is ignored (255 18 128 52 0 255 and 0 0 64 255 255 0)
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 2 /Height 1 /BitsPerComponent 16 /ColorSpace /DeviceRGB", Uint8Array.of(0xff, 0x12, 0x80, 0x34, 0x00, 0xff, 0x00, 0x00, 0x40, 0xff, 0xff, 0x00))]));
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && png.depth === 8 && same(png.px, [255, 128, 0, 0, 64, 255]), `a 16-bit RGB picture reads each sample's high byte (${png ? png.px.join(" ") : "no png"})`);
}

{
  // a CMYK Decode [1 0] per component turns the inks over: 255 255 255 255 is no ink (white), 0 0 0 0 is all inks (black)
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Decode [1 0 1 0 1 0 1 0]", Uint8Array.of(255, 255, 255, 255, 0, 0, 0, 0))]));
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && same(png.px, [255, 255, 255, 0, 0, 0]), `a CMYK Decode of [1 0] reads 255 as no ink (${png ? png.px.join(" ") : "no png"})`);
}

{
  // an Indexed picture's Decode maps its index: [1 0] reads sample 0 as the last entry (green) and 255 as the first (red)
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >> /ColorSpace << /Cs1 [/Indexed /DeviceRGB 1 <ff000000ff00>] >>", [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 1 <ff000000ff00>] /Decode [1 0]", Uint8Array.of(0, 255))]));
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && same(png.px, [0, 255, 0, 255, 0, 0]), `an Indexed Decode of [1 0] maps the index (${png ? png.px.join(" ") : "no png"})`);
}

{
  // a soft mask with Decode [1 0] turns over: sample 0 is opaque and 255 clear
  const page = await firstPage(
    onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /SMask 6 0 R", Uint8Array.of(255, 0, 0, 0, 255, 0)),
      image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Decode [1 0]", Uint8Array.of(0, 255)),
    ]),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && png.px[3] === 255 && png.px[7] === 0, `a soft mask's Decode [1 0] turns its alpha over (${png ? png.px.join(" ") : "no png"})`);
}

{
  // Lab over a D50 white point: L 100 is white, and L 50 with a* and b* at zero is a mid gray (about 118)
  const page = await firstPage(
    onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >> /ColorSpace << /Lab1 [/Lab << /WhitePoint [0.9642 1 0.8249] /Range [-100 100 -100 100] >>] >>", [
      image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Lab << /WhitePoint [0.9642 1 0.8249] /Range [-100 100 -100 100] >>]", Uint8Array.of(255, 128, 128, 128, 128, 128)),
    ]),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && png.px[0] >= 250 && png.px[1] >= 250 && png.px[2] >= 250 && png.px[4] >= 116 && png.px[4] <= 120 && Math.abs(png.px[4] - png.px[5]) <= 1, `a Lab picture under a D50 white: L 100 is white, L 50 is about 118 gray (${png ? png.px.join(" ") : "no png"})`);
}

{
  // a CMYK JPEG is decoded here (the app can't show CMYK): an 8 by 8 picture, stored as Pillow writes an Adobe CMYK JPEG
  // (cyan 200, magenta 40), with Decode [1 0 1 0 1 0 1 0] comes out red 55, green 215, blue 255 (the inks, within a JPEG's loss)
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 8 /Height 8 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Filter /DCTDecode /Decode [1 0 1 0 1 0 1 0]", CMYK_JPEG)]));
  const png = await pngOf(page.pictures[0]);
  const near3 = !!png && png.ok && [55, 215, 255].every((v, i) => Math.abs(png.px[i] - v) <= 4);
  check(page.pictures.length === 1 && page.pictures[0]?.mime === "image/png" && near3, `a CMYK JPEG comes out as a PNG of its inks (${png ? [png.px[0], png.px[1], png.px[2]].join(" ") : "no png"})`);
}

{
  // a CMYK JPEG that fails to read is counted, not drawn: a JPEG of 2 components is refused as an unreadable stream
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 8 /Height 8 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Filter /DCTDecode", Uint8Array.of(0xff, 0xd8, 0xff, 0xd9))]));
  check(page.pictures.length === 0 && page.skipped["unreadable streams"] === 1, "a JPEG that cannot be decoded is counted as unreadable, not drawn");
}


{
  // JPEG 2000 (JPXDecode, pdfJpx.ts): a 33 by 21 RGB codestream made by OpenJPEG (lossless, RCT) from the formula below,
  // and a 9 by 1 gray one as its own picture; a damaged stream is counted, not drawn
  const formula = (x: number, y: number, c: number): number => (x * 7 + y * 13 + c * 50 + ((x * y) % 17) * 5) % 256;
  const rct = Uint8Array.from(atob("/0//UQAvAAAAAAAhAAAAFQAAAAAAAAAAAAAAIQAAABUAAAAAAAAAAAADBwEBBwEBBwEB/1IADAAAAAEBAgQEAAH/XAAKQEBISFBISFD/ZAAlAAFDcmVhdGVkIGJ5IE9wZW5KUEVHIHZlcnNpb24gMi41LjT/kAAKAAAAAAYbAAH/k8+02BF6LLW0nUslcgYc5z8ct2tO07POkmhuu6tlZng2wjesRRAO2gbXge/5cZRDA9ALGmIhLYA7k9+B6AEU40j7rKmf201bmsJ0TacqxdmgKX2yAicuP7QxstAt7Hqr8F/+QxhX/yCjkM5L2pZGdtpHNaAJx5JDnr/fgeAZw2VXTCa+sL/SSAS3HvyEdgt+Qfz80KmuBJchHKLKpqwiKMGQJsQVYCI/R2aS9+fuEgdRGNCh4gQ7r9/D6i2H1FkfgUgae9vBEc4WJ+g6dLyBhcUDTJ1kGxE3Mc8t7qcgszX2pbkjInzBo4n6/aIgTrQXuzk3ectme2iJ8EDe5IfYfI+UwCtPc5aqajqHHha8kkDLLeOknQTYajotvyBFmsgduEfqqFl/tdcLqGYW6GCYGzQ3Ujd+LZ8Z+WdtDXBYiKrnqEOf35m0/Ayn5lpp/28h7u7cU3MNdr+JZ0jVq8WHg9Zdzh+Kk49kbf3MTinHuQjCriPwXoiQKky3WONdSMWhjMcrtq7ajj+D8QZZOhD3zdJHaraUeCkollQCFAMe0+L5/yfJEnTor1ce7fr8yog26qPWBzlg+WB9qswvlkMVKCRVXujhUTIbBrLRIfIt/Y/zMGh6O5GFOuv2HHhm+CCYaM/Awn4F8/MtIC7aPbNs/DLssNbRbEIPIcBHJKlYHwm2G5kBgMevsfGIXQhyGPn6oCbXSIgEJ4tPGc6e6/vYHu/hBmH85Er0nV4S/w5A6S/dngRUD1T8kBFDAtjavG8CFaUZJAHkun8EK0Pud6erX5a9br2MP0f+KCQ1Bnl0kblG4rrjZhcaY8xD/3dq0TK1Rid/T3/H20tH20vH4UKALvX4jUHpyCAGPWIJ2Z2fo9uSf/Xkbc5r9D6f6sHLoxArv5/CImzC2rT+3v57fDBIy2uo7P9Gi26ctNmZhX1oGzZJpBuS+Go9qjMC5jiTgJUS1NSSWEOtNUzKvMpXYoMoD0JpwZ/Wh0m8eEhQOdSAUGjmsb2QhPsj9UjGPDowN1C+A/hdqVP3juLmeOuOYmLKp9PPIHKHLTJbNZWTKgaQAmSEY2/aKxA8P82O4Jv9yYakvGRMhkiIpmMd6LBNXWlw5m14kuqR3qsup1M4emmT4l+Qyj4Ri8a/H4sf9KmTVJ6pDDHTph6BOmAA1MbvQYsaLxGe1UOBYsHtXOMs9IBAC5JjQQ5BkHrB1TzFo4E1UH7ehE6yfBIKJjrnm+kHUmsIaUOG0NrIBkScx5KRf24QrCAz8fTKCBZk50IVEWdvk4uPJTUuGBPsubgcS+Q/+953hRcf2MYwEhArzuiMQ4Wpm3MHIFY9ijnixZcspYKkPB481TWUB2QLeqetJX/r7IrptQc4hrIPc+3QSWGgbrD2NY+OJ/8NoBZjYYFq/D+IXrE3GQQ9mEKnUT0vypZCqrIoD3vfmr35q1+x8CzLUxzs65gAfJe3q232v82fG9FdEHR6JYSFJbEDF4Ifm0AO4Zxl6xdFKH4L2W/GG14w/1SJx6lNEb6nxpF8JKMjLlZzz7tR3RjDNfKgAUV2P/9//3//fyXvcOTp8MfWsEj0w92soAHEF15OxXuKXlhS34ytDvSmNW4uB8cHw9MRo7oyxnKThjhm8IVSqN0rKrJQESonCw39kEXrM8iO6NtTDK6EfhUsApfmYnwnHwZZhpFy1t2//yLahpgr7Bn3lUA9wn682BuWbTrn2r9IHoqS8fb4sfLQl+GQjy509O9Gj/9//3//f/9//3/fmp35p9+yADNnJ2euM4MvpiZguYFwPNBcOe9AjN42d09adwxWhMiZp2+DGNPuAT+VlHfQy7bpRKksUdaz5i49yZWizY9qN582z+w3EFhFcANoLJUP/yyBZXM/SSqJzNX+N0ws67u01KEAWaan7E6g118EJ1gsFRT42PBDonRpFQzxDZcd05BuMWj3Neocdp8XAQMaz0kJ04m9zXTH4Tq5i75K2BJfqfH/f3R7uSWOlfsyl4Fx+5Js7ENgOK7LzmK9Yl3LMlEWrGbvSU0s68QJR+rNJAWU4ydTagFgApvEN/9//3//f/9//3//2Q=="), (ch) => ch.charCodeAt(0));
  const row9 = Uint8Array.from(atob("/0//UQApAAAAAAAJAAAAAQAAAAAAAAAAAAAACQAAAAEAAAAAAAAAAAABBwEB/1IADAAAAAEAAAQEAAH/XAAEQED/ZAAlAAFDcmVhdGVkIGJ5IE9wZW5KUEVHIHZlcnNpb24gMi41LjT/kAAKAAAAAAAbAAH/k9+AUAa8iY580pPs8O//2Q=="), (ch) => ch.charCodeAt(0));
  for (const space of ["/ColorSpace /DeviceRGB ", ""]) {
    const page = await firstPage(onePage("q 33 0 0 21 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 33 /Height 21 /BitsPerComponent 8 ${space}/Filter /JPXDecode`, rct)]));
    const pic = page.pictures[0];
    const png = pic?.mime === "image/png" ? await readPng(pic.bytes) : null;
    let same = !!png && png.width === 33 && png.height === 21 && png.colorType === 2;
    for (const [x, y] of [[0, 0], [5, 3], [32, 20], [17, 11]]) for (let c = 0; c < 3 && same; c++) same = png!.px[(y * 33 + x) * 3 + c] === formula(x, y, c);
    check(page.pictures.length === 1 && same, `a JPEG 2000 RGB picture ${space ? "in DeviceRGB" : "with no ColorSpace (the codestream's own)"} comes in with the codestream's samples`);
  }
  const gray = await firstPage(onePage("q 9 0 0 1 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 9 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /JPXDecode", row9)]));
  const gp = gray.pictures[0]?.mime === "image/png" ? await readPng(gray.pictures[0].bytes) : null;
  check(!!gp && gp.width === 9 && [0, 4, 8].every((x) => gp.px[x * (gp.colorType === 0 ? 1 : 3)] === (x * 7) % 256), "a 9 by 1 gray JPEG 2000 picture comes in with its samples");
  const wrong = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 33 /Height 20 /BitsPerComponent 8 /Filter /JPXDecode", rct)]));
  check(wrong.pictures.length === 0 && wrong.skipped["unreadable streams"] === 1, "a JPEG 2000 picture whose size is not the dictionary's is counted as unreadable");
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /JPXDecode", Uint8Array.of(0, 1, 2, 3))]));
  check(page.pictures.length === 0 && page.skipped["unreadable streams"] === 1, "a JPEG 2000 stream that is not one is counted as unreadable, not drawn");
}

{
  // a stencil mask, 10 samples wide (two bytes a row, the second padded): the 0 samples paint (the default Decode), in the fill colour
  const page = await firstPage(onePage("1 0 0 rg q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 10 /Height 1 /ImageMask true", Uint8Array.of(0xaa, 0x80))]));
  const png = await pngOf(page.pictures[0]);
  const paint = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1].flatMap((a) => [255, 0, 0, a ? 255 : 0]);
  check(page.pictures.length === 1 && page.pictures[0]?.mime === "image/png" && boxIs(page.pictures[0], 0, 0, 20, 10), "a stencil mask comes in as one PNG in its box");
  check(!!png && png.ok && png.colorType === 6 && same(png.px, paint), `a stencil's 0 samples paint in the fill colour, the 1 samples are clear (${png ? png.px.slice(0, 16).join(" ") : "no png"})`);
}

{
  // a colour key: /Mask [255 255 0 255 0 255] clears a pixel whose red is 255 and whose green and blue are any value; the second pixel has red 0 and stays
  const rgb = Uint8Array.of(255, 0, 0, 0, 255, 0);
  const page = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Mask [255 255 0 255 0 255] ${FLATE}`, deflateSync(rgb))]));
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && same(png.px, [255, 0, 0, 0, 0, 255, 0, 255]), `a colour key clears the pixel in its ranges and keeps the other (${png ? png.px.join(" ") : "no png"})`);
  // a Decode range on an RGB picture: [1 0 1 0 1 0] inverts each component, so the 0 samples come out white
  const inv = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Decode [1 0 1 0 1 0] ${FLATE}`, deflateSync(Uint8Array.of(0, 0, 0, 255, 0, 255)))]));
  const ipng = await pngOf(inv.pictures[0]);
  check(!!ipng && ipng.ok && same(ipng.px, [255, 255, 255, 0, 255, 0]), `a Decode of [1 0] per component inverts an RGB picture (${ipng ? ipng.px.join(" ") : "no png"})`);
  // a gray Decode [1 0] on 2-bit samples: 0 is white, 3 black
  const grayInv = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 4 /Height 1 /BitsPerComponent 2 /ColorSpace /DeviceGray /Decode [1 0] ${FLATE}`, deflateSync(Uint8Array.of(0b00011011)))]));
  const gipng = await pngOf(grayInv.pictures[0]);
  check(!!gipng && gipng.ok && [0, 3, 6, 9].map((o) => gipng.px[o]).join(",") === "255,170,85,0", `a 2-bit gray Decode [1 0] reads 0 as white and 3 as black (${gipng ? [0, 3, 6, 9].map((o) => gipng.px[o]).join(",") : "no png"})`);
  // a stencil mask stream as /Mask: its 0 samples paint, so the second pixel of the 2 by 1 RGB picture shows and the first is clear
  const stencilMasked = await firstPage(
    onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Mask 6 0 R ${FLATE}`, deflateSync(Uint8Array.of(255, 0, 0, 0, 255, 0))),
      image("/Width 2 /Height 1 /ImageMask true", Uint8Array.of(0x80)),
    ]),
  );
  const mpng = await pngOf(stencilMasked.pictures[0]);
  check(!!mpng && mpng.ok && same(mpng.px, [255, 0, 0, 0, 0, 255, 0, 255]), `a stencil mask stream as /Mask sets the alpha of the picture (${mpng ? mpng.px.join(" ") : "no png"})`);
  // a gray picture with /Mask [5 9]: the samples 5 to 9 are clear
  const gray = await firstPage(onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 4 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Mask [5 9] ${FLATE}`, deflateSync(Uint8Array.of(0, 7, 10, 255)))]));
  const gpng = await pngOf(gray.pictures[0]);
  check(!!gpng && gpng.ok && [gpng.px[3], gpng.px[7], gpng.px[11], gpng.px[15]].join(",") === "255,0,255,255", `a gray colour key clears the sample 7 only (${gpng ? [gpng.px[3], gpng.px[7], gpng.px[11], gpng.px[15]].join(",") : "no png"})`);
}

{
  // the same bits with Decode [1 0]: the 1 samples paint
  const page = await firstPage(onePage("0 0 1 rg q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 10 /Height 1 /ImageMask true /Decode [1 0]", Uint8Array.of(0xaa, 0x80))]));
  const png = await pngOf(page.pictures[0]);
  const paint = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0].flatMap((a) => [0, 0, 255, a ? 255 : 0]);
  check(!!png && png.ok && same(png.px, paint), "with Decode [1 0] the 1 samples paint, in the blue fill");
}

{
  // a stencil mask a clip crosses: the picture is cut, and its painted pixels are the ones the clip keeps
  const page = await firstPage(onePage("1 0 0 rg 0 0 10 100 re W n q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 10 /Height 1 /ImageMask true", Uint8Array.of(0xaa, 0x80))]));
  const p = page.pictures[0];
  check(page.pictures.length === 1 && !!p && p.width === 5 && p.x1 - p.x0 < 20 && near(p.x0, 0), `a stencil a clip crosses is cut to the kept pixels (${p ? `${p.width} px, ${boxOf(p)}` : "none"})`);
}

{
  // an inline picture: its 2 by 2 gray samples between ID and EI
  const inline = Buffer.concat([enc("q 20 0 0 10 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /G ID "), Uint8Array.of(0x80, 0x40, 0x20, 0x10), enc(" EI Q")]);
  const page = await firstPage(onePage(inline, ""));
  const png = await pngOf(page.pictures[0]);
  check(page.pictures.length === 1 && boxIs(page.pictures[0], 0, 0, 20, 10) && !!png && png.ok && png.px[0] === 0x80 && png.px[3] === 0x40, `an inline picture is read as a picture in the box its matrix gives (${boxOf(page.pictures[0])})`);
  // the same picture ASCII-hex filtered (/F /AHx, the full names /Filter /ASCIIHexDecode and /ColorSpace /DeviceGray too) and a stencil mask (/IM true), which is counted
  const hexPic = Buffer.concat([enc("q 20 0 0 10 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /G /F /AHx ID 80 40 20 10> EI Q")]);
  const hexPage = await firstPage(onePage(hexPic, ""));
  check(hexPage.pictures.length === 1, `an inline picture with an ASCII-hex filter is read (${hexPage.pictures.length} pictures)`);
  // the same hex data running straight into EI with no white space before it (as a fax-coded glyph picture in a public
  // Type 3 font does): the first EI that the content stream's own text follows ends the data
  const tightPage = await firstPage(onePage(Buffer.concat([enc("q 20 0 0 10 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /G /F /AHx ID 80 40 20 10>EI Q 0 0 m 5 5 l S")]), ""));
  check(tightPage.pictures.length === 1 && tightPage.paths.length === 1 && !tightPage.skipped["inline pictures"], `an inline picture whose data runs into EI is read, and the page goes on after it (${tightPage.pictures.length} pictures, ${tightPage.paths.length} paths, ${JSON.stringify(tightPage.skipped)})`);
  const stencil = Buffer.concat([enc("q 20 0 0 10 0 0 cm BI /W 8 /H 2 /IM true ID "), Uint8Array.of(0xaa, 0x55), enc(" EI Q")]);
  const stPage = await firstPage(onePage(stencil, ""));
  // a stencil with no fill set: black, painted where its 0 samples are
  const stPng = await pngOf(stPage.pictures[0]);
  check(stPage.pictures.length === 1 && !!stPng && stPng.ok && stPng.px[0] === 0 && stPng.px[3] === 0 && stPng.px[7] === 255, `an inline stencil mask is read: 0 samples paint, black by default (${JSON.stringify(stPage.skipped)})`);
}

{
  // an inline JPEG with the filter as an array (/F [/DCT]), the abbreviated colour space (/CS /CMYK) and CR LF after ID, as
  // some writers put it: the picture is the 8 by 8 CMYK JPEG, and the CR LF is not read as its first bytes
  const cmykInline = Buffer.concat([enc("q 8 0 0 8 0 0 cm BI /W 8 /H 8 /BPC 8 /CS /CMYK /F [/DCT] ID\r\n"), CMYK_JPEG, enc("\r\nEI Q")]);
  const cmykPage = await firstPage(onePage(cmykInline, ""));
  const cmykPic = cmykPage.pictures[0];
  check(cmykPage.pictures.length === 1 && boxIs(cmykPic, 0, 0, 8, 8) && cmykPic.width === 8 && cmykPic.height === 8, `an inline DCT picture with /F [/DCT] and CR LF after ID is read as the 8 by 8 CMYK JPEG (${cmykPage.pictures.length} pictures, ${JSON.stringify(cmykPage.skipped)})`);
  // a colour space named in the page's resources (/CS /CS1, the abbreviation for the name is not one): 2 by 1 RGB samples, red and green
  const named = Buffer.concat([enc("q 20 0 0 10 0 0 cm BI /W 2 /H 1 /BPC 8 /CS /CS1 ID "), Uint8Array.of(255, 0, 0, 0, 255, 0), enc(" EI Q")]);
  const namedPage = await firstPage(onePage(named, "/ColorSpace << /CS1 /DeviceRGB >>"));
  const namedPng = await pngOf(namedPage.pictures[0]);
  check(namedPage.pictures.length === 1 && !!namedPng && namedPng.ok && namedPng.px[0] === 255 && namedPng.px[1] === 0 && namedPng.px[3] === 0 && namedPng.px[4] === 255, `an inline picture takes its colour space from the page's resources (${JSON.stringify(namedPage.skipped)})`);
}

{
  // an indexed picture over a converted colour: a Lab palette (white, and L 50 gray) and a CMYK one (white, and black), each entry
  // through its space once; a palette table as a stream (its bytes read from the file) is read the same way
  const labIdx = Buffer.concat([enc("q 20 0 0 10 0 0 cm /Im1 Do Q")]);
  const labPage = await firstPage(onePage(labIdx, "/XObject << /Im1 5 0 R >>", [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Indexed [/Lab << /WhitePoint [0.9505 1 1.089] >>] 1 <FF8080808080>]", Uint8Array.of(0, 1))]));
  const labPng = await pngOf(labPage.pictures[0]);
  check(labPage.pictures.length === 1 && !!labPng && labPng.ok && labPng.px[0] >= 250 && labPng.px[3] >= 100 && labPng.px[3] <= 135 && Math.abs(labPng.px[3] - labPng.px[4]) <= 2, `an Indexed picture over Lab takes each entry through Lab: white, then L 50 gray (got ${labPage.pictures.length ? labPng?.px[0] : "none"}, ${labPng?.px[3]})`);
  const cmykIdx = onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceCMYK 1 <00000000000000FF>]", Uint8Array.of(0, 1))]);
  const cmykPage = await firstPage(cmykIdx);
  const cmykPng = await pngOf(cmykPage.pictures[0]);
  check(cmykPage.pictures.length === 1 && !!cmykPng && cmykPng.ok && cmykPng.px[0] >= 250 && cmykPng.px[3] <= 5, `an Indexed picture over DeviceCMYK takes each entry through CMYK: white, then black (got ${cmykPng?.px[0]}, ${cmykPng?.px[3]})`);
  const streamTable = onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 1 6 0 R]", Uint8Array.of(0, 1)), stream("", Uint8Array.of(255, 0, 0, 0, 255, 0))]);
  const streamPage = await firstPage(streamTable);
  const streamPng = await pngOf(streamPage.pictures[0]);
  check(streamPage.pictures.length === 1 && !!streamPng && streamPng.ok && streamPng.px[0] === 255 && streamPng.px[4] === 255, `an Indexed picture whose lookup table is a stream is read (got ${JSON.stringify(streamPage.skipped)})`);
  // a raw RGB picture under a gray JPEG soft mask (8 by 8, black on the left half, white on the right): the mask comes in as alpha
  const grayJpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/wAALCAAIAAgBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AG/8GMf/ADdF/wByT/7n6//Z", "base64");
  const maskPage = await firstPage(onePage("q 8 0 0 8 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 8 /Height 8 /BitsPerComponent 8 /ColorSpace /DeviceRGB /SMask 6 0 R", new Uint8Array(192).fill(200)), image("/Width 8 /Height 8 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode", grayJpeg)]));
  const maskPng = await pngOf(maskPage.pictures[0]);
  check(maskPage.pictures.length === 1 && !!maskPng && maskPng.ok && maskPng.colorType === 6 && maskPng.px[3] < 30 && maskPng.px[31] > 225, `a gray JPEG soft mask is decoded and comes in as the picture's alpha (${JSON.stringify(maskPage.skipped)})`);
}

{
  // 1-bit gray: the first pixel is the high bit of 10101010
  const page = await firstPage(onePage("q 80 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 8 /Height 1 /BitsPerComponent 1 /ColorSpace /DeviceGray ${FLATE}`, deflateSync(Uint8Array.of(0xaa)))]));
  const png = await pngOf(page.pictures[0]);
  const expected = Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 255 : 0)).flatMap((v) => [v, v, v]);
  check(!!png && png.colorType === 2 && png.ok && same(png.px, expected), "1-bit gray samples come out as black and white RGB");
}

{
  // an indexed space named in the resources: index 0 red, index 1 green
  const page = await firstPage(
    onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >> /ColorSpace << /Cs1 [/Indexed /DeviceRGB 1 <ff000000ff00>] >>", [
      image(`/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /Cs1 ${FLATE}`, deflateSync(Uint8Array.of(0, 1))),
    ]),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && same(png.px, [255, 0, 0, 0, 255, 0]), "indexed samples pick their palette colours, a space named in the resources");
}

{
  // an ICC profile of three components is RGB
  const page = await firstPage(
    onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/ICCBased 6 0 R] ${FLATE}`, deflateSync(Uint8Array.of(1, 2, 3, 4, 5, 6))),
      stream("/N 3", new Uint8Array(0)),
    ]),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && same(png.px, [1, 2, 3, 4, 5, 6]), "an ICC profile with three components is read as RGB");
}

{
  const page = await firstPage(onePage("q 80 0 0 40 5 5 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 20000 /Height 15000 /BitsPerComponent 8 /ColorSpace /DeviceRGB", new Uint8Array(0))]));
  check(page.pictures.length === 0 && page.skipped["pictures too large"] === 1, "a picture of more than 268 million pixels (a browser canvas cannot hold it) is refused without being read");
}

{
  // paths come through beside the pictures, and a picture off the page is counted with the other things off it
  const page = await firstPage(
    onePage("0 0 m 200 100 l S q 100 0 0 50 10 20 cm /Im1 Do Q q 50 0 0 50 300 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${FLATE}`, deflateSync(RGB)),
    ]),
  );
  check(page.paths.length === 1 && page.pictures.length === 1 && page.skipped["off the page"] === 1, "a stroked line and one picture come in, the picture off the page is counted");
}

{
  // a JPEG a clip crosses is kept whole, and the reader names the pixels the clip keeps (the app cuts the picture)
  const jpegUnder = (clip: string): Promise<PdfPage> =>
    firstPage(
      onePage(`0 0 200 100 re W n ${clip} W n q 200 0 0 100 0 0 cm /Im1 Do Q`, "/XObject << /Im1 5 0 R >>", [
        image("/Width 37 /Height 21 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode", JPEG),
      ]),
    );
  const left = await jpegUnder("0 0 100 100 re");
  const lp: PdfPicture | undefined = left.pictures[0];
  check(left.pictures.length === 1 && lp?.mime === "image/jpeg" && same(lp.bytes, JPEG), "a JPEG a clip crosses is kept whole, as its own bytes");
  check(lp?.cut !== undefined && lp.cut.x === 0 && lp.cut.width === 19 && lp.cut.y === 0 && lp.cut.height === 21, `the clip keeps the first 19 of 37 columns (got ${JSON.stringify(lp?.cut)})`);
  check(!!lp?.cut && near(lp.cut.box.x0, 0) && near(lp.cut.box.x1, (19 / 37) * 200) && near(lp.cut.box.y1, 100), "the kept part fills its box on the page, left edge to the pixel boundary");
  check(boxIs(lp, 0, 0, 200, 100), "the picture's own box is still the whole picture");
  check(left.skipped["pictures partly clipped"] === undefined, "nothing is counted as left out");
  const top = await jpegUnder("0 50 200 50 re");
  check(top.pictures[0]?.cut?.y === 0 && top.pictures[0]?.cut?.height === 11, `a clip over the top half keeps rows 0 to 10 (got ${JSON.stringify(top.pictures[0]?.cut)})`);
  const bottom = await jpegUnder("0 0 200 50 re");
  check(bottom.pictures[0]?.cut?.y === 10 && bottom.pictures[0]?.cut?.height === 11, `a clip over the bottom half keeps rows 10 to 20 (got ${JSON.stringify(bottom.pictures[0]?.cut)})`);
  const whole = await firstPage(onePage("q 200 0 0 100 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 37 /Height 21 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode", JPEG)]));
  check(whole.pictures[0]?.cut === undefined, "a JPEG no clip crosses has no cut");
}

{
  // a line with a round cap is noted: Rodeo's lines have no cap, join or mitre field
  const page = await firstPage(doc({ content: "1 J 0 0 m 10 0 l S 0 5 m 10 5 l S" }));
  check(page.notes.length === 1 && page.notes[0].includes("cap, join or mitre"), `a line with a cap other than the default is noted (got ${JSON.stringify(page.notes)})`);
  const plain = await firstPage(doc({ content: "0 0 m 10 0 l S" }));
  check(plain.notes.length === 0, "lines with the default ends are not noted");
}

// ---- user units, optional content, clipping, dashes, fonts, shadings and Lab -----------------

/** A one-page PDF with its own catalogue, page entries, content and extra objects from 5 on. */
function doc(o: { catalog?: string; page?: string; content: string; resources?: string; extra?: (string | Uint8Array)[] }): Uint8Array {
  return pdfOf([
    o.catalog ?? "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R ${o.page ?? "/MediaBox [0 0 200 100]"} /Contents 4 0 R /Resources << ${o.resources ?? ""} >> >>`,
    stream("", enc(o.content)),
    ...(o.extra ?? []),
  ]);
}
const font = (base: string, extra = ""): string => `<< /Type /Font /Subtype /Type1 /BaseFont /${base} ${extra} >>`;
const maxX = (pts: readonly { x: number }[]): number => Math.max(...pts.map((p) => p.x));

/** Whether a point is inside an outline (even-odd over its subpaths). */
function insideOutline(subs: readonly { points: readonly { x: number; y: number }[] }[], x: number, y: number): boolean {
  let inside = false;
  for (const s of subs) {
    const p = s.points;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      if (p[i].y > y !== p[j].y > y && x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) inside = !inside;
    }
  }
  return inside;
}

/** The fill on top at a point (the last filled path painted under it, as the page paints them), or null when nothing is painted there. */
function fillAt(page: PdfPage, x: number, y: number): PdfColor | null {
  for (let i = page.paths.length - 1; i >= 0; i--) {
    const q = page.paths[i];
    if (q.fill && insideOutline(q.subpaths, x, y)) return q.fill;
  }
  return null;
}
const isColour = (c: PdfColor | null, r: number, g: number, b: number, tol = 0.02): boolean =>
  !!c && Math.abs(c.r - r) < tol && Math.abs(c.g - g) < tol && Math.abs(c.b - b) < tol;

{
  // /UserUnit 2: the page is twice its MediaBox in points, and a line is twice as long
  const page = await firstPage(doc({ page: "/MediaBox [0 0 100 50] /UserUnit 2", content: "0 0 m 10 0 l S" }));
  check(page.width === 200 && page.height === 100, `a page with /UserUnit 2 is read at twice its MediaBox (got ${page.width} by ${page.height})`);
  check(page.paths.length === 1 && near(maxX(page.paths[0].subpaths[0].points), 20), "a line in it is scaled by the user unit too");
}

{
  // optional content: the group off by default is not drawn, the others carry their names
  const catalog = "<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [5 0 R 6 0 R] /D << /OFF [6 0 R] >> >> >>";
  const page = await firstPage(
    doc({
      catalog,
      resources: "/Properties << /L1 5 0 R /L2 6 0 R >>",
      content: "/OC /L1 BDC 0 0 m 10 0 l S EMC /OC /L2 BDC 0 10 m 10 10 l S EMC 0 20 m 10 20 l S",
      extra: ["<< /Type /OCG /Name (Walls) >>", "<< /Type /OCG /Name (Dims) >>"],
    }),
  );
  check(page.paths.length === 2, `the group switched off is not drawn (${page.paths.length} paths drawn)`);
  check(page.paths[0]?.layer === "Walls", `a path in group Walls carries its name (got ${page.paths[0]?.layer})`);
  check(page.paths[1]?.layer === undefined, "a path outside any group has no layer");
  check(page.layers.length === 1 && page.layers[0] === "Walls", "the page lists the groups it draws");
}

{
  // a rectangular clip cuts a line; a picture under it is cut to the visible columns
  const page = await firstPage(doc({ content: "0 0 50 50 re W n 0 0 m 100 0 l S" }));
  check(page.paths.length === 1 && near(maxX(page.paths[0].subpaths[0].points), 50), "a rectangular clip cuts a line at its edge");
  const pic = await firstPage(
    doc({
      resources: "/XObject << /Im1 5 0 R >>",
      content: "0 0 100 100 re W n q 200 0 0 100 0 0 cm /Im1 Do Q",
      extra: [image("/Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8", Uint8Array.of(255, 0, 0, 0, 255, 0))],
    }),
  );
  const p = pic.pictures[0];
  const png = p ? await pngOf(p) : null;
  check(pic.pictures.length === 1 && p?.width === 1 && boxIs(p, 0, 0, 100, 100), `a picture half under the clip keeps its visible column (got ${boxOf(p)})`);
  check(!!png && png.ok && same(png.px.subarray(0, 3), [255, 0, 0]), "the kept column is the picture's first pixel (opaque, so RGB)");
  // a clip that is not a rectangle is not applied, and the page says so
  const shaped = await firstPage(doc({ content: "0 0 m 50 0 l 0 50 l h W n 0 0 m 100 0 l S" }));
  check(shaped.paths.length === 1 && near(maxX(shaped.paths[0].subpaths[0].points), 100), "a non-rectangular clip is not applied: the line is drawn whole");
  check(shaped.notes.length === 1, "and the page notes it");
}

{
  // an annotation's normal appearance is fitted to its /Rect; a hidden annotation (/F 2) is not drawn
  const page = await firstPage(
    doc({
      page: "/MediaBox [0 0 200 100] /Annots [5 0 R 6 0 R]",
      content: "",
      extra: [
        "<< /Type /Annot /Subtype /Stamp /Rect [10 10 60 40] /AP << /N 7 0 R >> >>",
        "<< /Type /Annot /Subtype /Text /F 2 /Rect [0 0 5 5] /AP << /N 8 0 R >> >>",
        stream("/Type /XObject /Subtype /Form /BBox [0 0 100 50]", enc("0 0 m 100 50 l S")),
        stream("/Type /XObject /Subtype /Form /BBox [0 0 100 50]", enc("0 0 m 1 1 l S")),
      ],
    }),
  );
  check(page.paths.length === 1, `one visible annotation is drawn, the hidden one is not (${page.paths.length} paths)`);
  const pts = page.paths[0]?.subpaths[0].points ?? [];
  check(near(maxX(pts), 60) && near(Math.max(...pts.map((p) => p.y)), 40), `the appearance is fitted to its rectangle (got ${JSON.stringify(pts[1])})`);
}

{
  // dash, cap, join and mitre: a dash array is a line type in points; an odd array repeats
  const page = await firstPage(doc({ content: "[3 2] 0 d 1 J 2 j 4 M 0 0 m 10 0 l S [2 2 2] 0 d 0 5 m 10 5 l S" }));
  const [a, b] = page.paths;
  check(same(a?.dashes ?? [], [3, -2]), `a dash array 3 2 is the line type 3, -2 (got ${a?.dashes})`);
  check(a?.cap === 1 && a?.join === 2 && a?.miter === 4, "cap, join and mitre are read");
  check(same(b?.dashes ?? [], [2, -2, 2, -2, 2, -2]), "an odd dash array repeats to an even one");
}

{
  // standard 14 fonts with no /Widths: Helvetica's A is 667, so B starts 1.3 points after A ends
  const widthsFor = (base: string): Promise<PdfPage> =>
    firstPage(
      doc({
        resources: "/Font << /F1 5 0 R >>",
        content: "BT /F1 10 Tf 0 0 Td (A) Tj 8 0 Td (B) Tj ET",
        extra: [font(base)],
      }),
    );
  const helv = await widthsFor("Helvetica");
  check(helv.texts.length === 1 && helv.texts[0].text === "AB", `Helvetica's A is 667 wide, so AB joins (got ${JSON.stringify(helv.texts.map((t) => t.text))})`);
  const other = await widthsFor("NotAStandardFont");
  check(other.texts.length === 1 && other.texts[0].text === "A B", "a font that isn't standard advances by the average width, so A B has a space");
  const mac = await firstPage(
    doc({ resources: "/Font << /F1 5 0 R >>", content: "BT /F1 10 Tf 0 0 Td (\\216) Tj ET", extra: [font("Helvetica", "/Encoding /MacRomanEncoding")] }),
  );
  check(mac.texts[0]?.text === "é", `MacRomanEncoding code 0x8E is e-acute (got ${JSON.stringify(mac.texts[0]?.text)})`);
  const sym = await firstPage(doc({ resources: "/Font << /F1 5 0 R >>", content: "BT /F1 10 Tf 0 0 Td (a) Tj ET", extra: [font("Symbol")] }));
  check(sym.texts[0]?.text === "α", `Symbol's built-in code 0x61 is alpha (got ${JSON.stringify(sym.texts[0]?.text)})`);
}

{
  // an axial shading with a type 2 function is painted as its middle colour over the clip rectangle
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 100 100 re W n /Sh1 sh",
      extra: ["<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>"],
    }),
  );
  // a red to blue run is 128 bands (each channel moves 1 over 128, so neighbours differ by 2 of 255 at most)
  check(page.paths.length === 128, `a red to blue axial run is 128 bands (got ${page.paths.length})`);
  check(isColour(fillAt(page, 0.5, 50), 0.996, 0, 0.004, 0.005) && isColour(fillAt(page, 99.5, 50), 0.004, 0, 0.996, 0.005), `the first band is red and the last blue (got ${JSON.stringify([fillAt(page, 0.5, 50), fillAt(page, 99.5, 50)])})`);
  check(isColour(fillAt(page, 50, 50), 0.5, 0, 0.5, 0.01), `the band at the middle of Coords is purple (got ${JSON.stringify(fillAt(page, 50, 50))})`);
  let worst = 0;
  for (let x = 0.5; x < 99.5; x += 0.25) {
    const a = fillAt(page, x, 50);
    const b = fillAt(page, x + 0.25, 50);
    if (a && b) worst = Math.max(worst, Math.abs(a.r - b.r), Math.abs(a.b - b.b));
  }
  check(worst <= 2 / 255 + 1e-6, `neighbouring bands differ by no more than 2 of 255 (worst ${(worst * 255).toFixed(2)})`);
  check(page.notes.length === 1 && page.skipped.shadings === undefined, "the page notes the gradient, and nothing is left out");
}

{
  // Lab: L 100 is white, and a positive a* is red
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /L [/Lab << /WhitePoint [0.9505 1 1.089] >>] >>",
      content: "/L CS 100 0 0 SCN 0 0 m 10 0 l S /L CS 50 60 0 SCN 0 5 m 10 5 l S",
    }),
  );
  const white = page.paths[0]?.stroke;
  const red = page.paths[1]?.stroke;
  check(!!white && white.r > 0.99 && white.g > 0.99 && white.b > 0.99, `Lab L 100 is white (got ${JSON.stringify(white)})`);
  check(!!red && red.r > red.g && red.r > red.b, `Lab a* 60 is red (got ${JSON.stringify(red)})`);
}

// ---- embedded font programs: TrueType cmap and hmtx, CFF names, Type 1 encodings, ZapfDingbats -----

/** A TrueType font of the tables Rodeo reads: upem 1000, glyph 1 is "A" (U+0041, advance 600), glyph 2 "B" (advance 700). */
function ttfOf(withCmap = true): Uint8Array {
  const tables: [string, Uint8Array][] = [];
  const head = new Uint8Array(54);
  new DataView(head.buffer).setUint16(18, 1000);
  const hhea = new Uint8Array(36);
  new DataView(hhea.buffer).setUint16(34, 3);
  const hmtx = new Uint8Array(12);
  const hv = new DataView(hmtx.buffer);
  hv.setUint16(0, 500);
  hv.setUint16(4, 600);
  hv.setUint16(8, 700);
  // a format 4 cmap: 0x41 and 0x42 to glyphs 1 and 2 (idDelta -64 and -63), then the 0xFFFF end segment
  const cmap = new Uint8Array(44);
  const cv = new DataView(cmap.buffer);
  cv.setUint16(2, 1);
  cv.setUint16(4, 3);
  cv.setUint16(6, 1);
  cv.setUint32(8, 12);
  cv.setUint16(12, 4);
  cv.setUint16(14, 32);
  cv.setUint16(18, 4);
  cv.setUint16(26, 0x42);
  cv.setUint16(28, 0xffff);
  cv.setUint16(32, 0x41);
  cv.setUint16(34, 0xffff);
  cv.setUint16(36, (1 - 0x41) & 0xffff);
  cv.setUint16(38, (2 - 0x42) & 0xffff);
  cv.setUint16(40, 0);
  cv.setUint16(42, 0);
  // without its cmap the font names no character for any glyph, as the complex sample's TrueType programs do
  if (withCmap) tables.push(["cmap", cmap]);
  tables.push(["head", head], ["hhea", hhea], ["hmtx", hmtx]);
  // the sfnt header, the table records in order, then the tables padded to 4 bytes
  const dataStart = 12 + 16 * tables.length;
  let at = dataStart;
  const placed = tables.map(([tag, body]) => {
    const o = at;
    at += (body.length + 3) & ~3;
    return { tag, body, o };
  });
  const out = new Uint8Array(at);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, 0x00010000);
  ov.setUint16(4, tables.length);
  placed.forEach(({ tag, body, o }, i) => {
    out.set(enc(tag), 12 + 16 * i);
    ov.setUint32(12 + 16 * i + 8, o);
    ov.setUint32(12 + 16 * i + 12, body.length);
    out.set(body, o);
  });
  return out;
}

/** A CFF font of one name ("F"), a custom string "custom1" (SID 391), and two glyphs: SID 34 ("A") and SID 391, with codes 65 and 66. */
function cffOf(): Uint8Array {
  const index = (items: Uint8Array[]): Uint8Array => {
    const offs = [1];
    for (const it of items) offs.push(offs[offs.length - 1] + it.length);
    const head = Uint8Array.of(0, items.length, 1, ...offs);
    return Buffer.concat([head, ...items]);
  };
  const int32 = (v: number, op: number): number[] => [29, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255, op];
  const name = index([enc("F")]);
  const strings = index([enc("custom1")]);
  const gsubrs = Uint8Array.of(0, 0);
  // the layout: header 4, name, top dict index (5 bytes, then 18 of DICT), strings, global subrs, charset, encoding, charstrings
  const topAt = 4 + name.length;
  const topDict = [...int32(0, 15), ...int32(0, 16), ...int32(0, 17)];
  const topLen = 5 + topDict.length;
  const stringsAt = topAt + topLen;
  const gsubrsAt = stringsAt + strings.length;
  const charsetAt = gsubrsAt + gsubrs.length;
  const charset = Uint8Array.of(0, 0, 34, 1, 135);
  const encodingAt = charsetAt + charset.length;
  const encoding = Uint8Array.of(0, 2, 65, 66);
  const charStringsAt = encodingAt + encoding.length;
  const charStrings = Uint8Array.of(0, 3, 1, 1, 1, 1);
  const dict = [...int32(charsetAt, 15), ...int32(encodingAt, 16), ...int32(charStringsAt, 17)];
  const top = Buffer.concat([Uint8Array.of(0, 1, 1, 1, dict.length + 1), Uint8Array.from(dict)]);
  return Buffer.concat([Uint8Array.of(1, 0, 4, 4), name, top, strings, gsubrs, charset, encoding, charStrings]);
}

/** A Type 1 font's cleartext: its encoding, 65 as /Lslash (Ł) and 66 as /a, then the binary part after eexec. */
const TYPE1 = Buffer.concat([
  enc("%!PS-AdobeFont-1.0: Test\n/FontName /Test def\n/Encoding 256 array\n0 1 255 {1 index exch /.notdef put} for\ndup 65 /Lslash put\ndup 66 /a put\nreadonly def\ncurrentdict end\ncurrentfile eexec\n"),
  Uint8Array.of(1, 2, 3, 4),
]);

{
  const ttf = parseFontProgram(ttfOf());
  check(ttf?.kind === "truetype", "a TrueType program is read as one");
  if (ttf?.kind === "truetype") {
    const f = ttf.font;
    check(f.unitsPerEm === 1000 && f.hasUnicode, "its units per em and Unicode map are read");
    check(f.glyph(65) === 1 && f.glyph(66) === 2 && f.glyph(67) === 0, `a code maps to its glyph through the cmap (65 to ${f.glyph(65)}, 67 to ${f.glyph(67)})`);
    check(f.advance(1) === 600 && f.advance(2) === 700 && f.advance(9) === 700, "advances come from hmtx, the last one for glyphs past it");
    check(f.unicode(1) === 0x41 && f.unicode(2) === 0x42 && f.unicode(5) === null, "a glyph's Unicode comes back from the cmap");
  }
  // a symbolic TrueType with no encoding of its own: its text is its glyph's character
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 10 Tf 0 0 Td (A) Tj ET",
      extra: [
        "<< /Type /Font /Subtype /TrueType /BaseFont /Sym /FontDescriptor 6 0 R >>",
        "<< /Flags 4 /FontFile2 7 0 R >>",
        stream("", ttfOf()),
      ],
    }),
  );
  check(page.texts.length === 1 && page.texts[0].text === "A", `a symbolic TrueType with no encoding gives its cmap's text (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
}

{
  const cff = parseFontProgram(cffOf());
  check(cff?.kind === "cff" && cff.names?.[65] === "A" && cff.names?.[66] === "custom1", `a CFF program names its codes from its charset and encoding (got ${cff?.kind === "cff" ? [cff.names?.[65], cff.names?.[66]] : "no CFF"})`);
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 10 Tf 0 0 Td (AB) Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type1 /BaseFont /Cff /FontDescriptor 6 0 R >>",
        "<< /Flags 32 /FontFile3 7 0 R >>",
        stream("/Subtype /Type1C", cffOf()),
      ],
    }),
  );
  // "A" is a glyph name; "custom1" is no character, so code 66 gives nothing
  check(page.texts.length === 1 && page.texts[0].text === "A", `a CFF font's code 65 is the glyph A, a custom name gives none (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
}

{
  const t1 = parseFontProgram(TYPE1);
  check(t1?.kind === "type1" && t1.names?.[65] === "Lslash" && t1.names?.[66] === "a", "a Type 1 font's encoding in its cleartext names codes 65 and 66");
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 10 Tf 0 0 Td (AB) Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type1 /BaseFont /Test /FontDescriptor 6 0 R >>",
        `<< /Flags 32 /FontFile 7 0 R >>`,
        stream(`/Length1 ${TYPE1.length}`, TYPE1),
      ],
    }),
  );
  check(page.texts.length === 1 && page.texts[0].text === "Ła", `a Type 1 font's names give Ł (Lslash) and a (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
}

{
  // ZapfDingbats: a1 is a scissors (U+2701), a191 a circled sign (U+279B); a name in no list gives nothing
  const page = await firstPage(doc({ resources: "/Font << /F1 5 0 R >>", content: "BT /F1 10 Tf 0 0 Td (!) Tj ET", extra: [font("ZapfDingbats")] }));
  check(page.texts[0]?.text === "✁", `ZapfDingbats code 0x21 is a1, the scissors (got ${JSON.stringify(page.texts[0]?.text)})`);
  check(parseFontProgram(new Uint8Array(0)) === null, "an empty program is refused, not read");
}

// ---- ICC profiles: the colours of an ICCBased space converted to sRGB -------------------------

/** An ICC profile of sRGB colourants (D50) with one tone curve, a gamma, or a linear curve when gamma is 0; gray when `gray`. */
function iccOf(gamma: number, gray = false): Uint8Array {
  const xyz = (x: number, y: number, z: number): Uint8Array => {
    const b = new Uint8Array(20);
    const v = new DataView(b.buffer);
    b.set(enc("XYZ "), 0);
    v.setInt32(8, Math.round(x * 65536));
    v.setInt32(12, Math.round(y * 65536));
    v.setInt32(16, Math.round(z * 65536));
    return b;
  };
  const curv = (g: number): Uint8Array => {
    const b = new Uint8Array(g === 0 ? 12 : 14);
    b.set(enc("curv"), 0);
    if (g !== 0) {
      new DataView(b.buffer).setUint32(8, 1);
      new DataView(b.buffer).setUint16(12, Math.round(g * 256));
    }
    return b;
  };
  const tags: [string, Uint8Array][] = gray
    ? [["kTRC", curv(gamma)]]
    : [
        ["rXYZ", xyz(0.4361, 0.2225, 0.0139)],
        ["gXYZ", xyz(0.3851, 0.7169, 0.0971)],
        ["bXYZ", xyz(0.1431, 0.0606, 0.7141)],
        ["rTRC", curv(gamma)],
        ["gTRC", curv(gamma)],
        ["bTRC", curv(gamma)],
      ];
  const dataStart = 128 + 4 + 12 * tags.length;
  let at = dataStart;
  const placed = tags.map(([sig, body]) => {
    const o = at;
    at += (body.length + 3) & ~3;
    return { sig, body, o };
  });
  const out = new Uint8Array(at);
  const v = new DataView(out.buffer);
  v.setUint32(0, at);
  out.set(enc(gray ? "GRAY" : "RGB "), 16);
  out.set(enc("XYZ "), 20);
  v.setUint32(128, tags.length);
  placed.forEach(({ sig, body, o }, i) => {
    out.set(enc(sig), 132 + 12 * i);
    v.setUint32(132 + 12 * i + 4, o);
    v.setUint32(132 + 12 * i + 8, body.length);
    out.set(body, o);
  });
  return out;
}

/** sRGB's encoding of linear light: what a linear profile's 0.5 comes out as. */
const SRGB_HALF = 1.055 * Math.pow(0.5, 1 / 2.4) - 0.055;

{
  const linear = parseIcc(iccOf(0));
  const mid = linear?.rgb(0.5, 0.5, 0.5) ?? [0, 0, 0];
  check(!!linear && mid.every((v) => Math.abs(v - SRGB_HALF) < 0.005), `a linear RGB profile's 0.5 is sRGB's encoding of 0.5 (got ${mid.map((v) => v.toFixed(4))})`);
  const white = linear?.rgb(1, 1, 1) ?? [0, 0, 0];
  check(white.every((v) => Math.abs(v - 1) < 0.002), `a profile's white is white (got ${white.map((v) => v.toFixed(4))})`);
  const gamma = parseIcc(iccOf(2.2));
  const g = gamma?.rgb(0.5, 0.5, 0.5) ?? [0, 0, 0];
  check(g.every((v) => Math.abs(v - 0.504) < 0.01), `a gamma 2.2 profile's 0.5 is 0.5 in sRGB (got ${g.map((v) => v.toFixed(4))})`);
  const gray = parseIcc(iccOf(0, true));
  check(!!gray && Math.abs((gray.rgb(0.5, 0.5, 0.5)[0] ?? 0) - SRGB_HALF) < 0.005, "a linear gray profile's 0.5 is sRGB's gray of 0.5");
  check(parseIcc(enc("not a profile")) === null, "a damaged profile gives no colour");
}

{
  // a colour space that names the profile: its 0.5 strokes as sRGB's 0.5 of linear light
  const profile = iccOf(0);
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /CS0 [/ICCBased 5 0 R] >>",
      content: "/CS0 CS 0.5 0.5 0.5 SC 0 0 m 10 0 l S",
      extra: [stream("/N 3", profile)],
    }),
  );
  const st = page.paths[0]?.stroke;
  check(!!st && Math.abs(st.r - SRGB_HALF) < 0.005 && Math.abs(st.g - SRGB_HALF) < 0.005, `an ICCBased colour is converted to sRGB (got ${JSON.stringify(st)})`);
  // a profile Rodeo can't read falls back on its /Alternate space
  const alt = await firstPage(
    doc({
      resources: "/ColorSpace << /CS0 [/ICCBased 5 0 R] >>",
      content: "/CS0 CS 0.5 0.5 0.5 SC 0 0 m 10 0 l S",
      extra: [stream("/N 3 /Alternate /DeviceGray", enc("garbage"))],
    }),
  );
  const gs = alt.paths[0]?.stroke;
  check(!!gs && Math.abs(gs.r - 0.5) < 0.001, `an unreadable profile takes its /Alternate space (got ${JSON.stringify(gs)})`);
  // a picture in the same profile: its 128 is sRGB's encoding of 128 / 255 as linear light
  const pic = await firstPage(
    onePage("q 20 0 0 10 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [
      image(`/Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace [/ICCBased 6 0 R] ${FLATE}`, deflateSync(Uint8Array.of(128, 128, 128))),
      stream("/N 3", profile),
    ]),
  );
  const png = await pngOf(pic.pictures[0]);
  check(!!png && png.px.length >= 3 && Math.abs(png.px[0] - Math.round(SRGB_HALF * 255)) <= 1, `a picture's pixels are converted by its profile (got ${png?.px[0]})`);
}

// ---- CMYK profiles: the A2B0 table (lut8) converts the four inks ------------------------------

/** A CMYK profile whose lut8 A2B0 table gives every ink mix the Lab colour (L, 128, 128) for `l8` out of 255: a grid of 2. */
function cmykLutOf(l8: number): Uint8Array {
  const grid = 2;
  const clut = grid ** 4 * 3;
  const tableAt = 128 + 4 + 12;
  const out = new Uint8Array(tableAt + 48 + 4 * 256 + clut + 3 * 256);
  const v = new DataView(out.buffer);
  v.setUint32(0, out.length);
  out.set(enc("CMYK"), 16);
  out.set(enc("Lab "), 20);
  v.setUint32(128, 1);
  out.set(enc("A2B0"), 132);
  v.setUint32(136, tableAt);
  v.setUint32(140, 48 + 4 * 256 + clut + 3 * 256);
  out.set(enc("mft1"), tableAt);
  out[tableAt + 8] = 4;
  out[tableAt + 9] = 3;
  out[tableAt + 10] = grid;
  const ident = (at: number): void => {
    for (let i = 0; i < 256; i++) out[at + i] = i;
  };
  ident(tableAt + 48);
  ident(tableAt + 48 + 256);
  ident(tableAt + 48 + 512);
  ident(tableAt + 48 + 768);
  const clutAt = tableAt + 48 + 4 * 256;
  for (let i = 0; i < grid ** 4; i++) {
    out[clutAt + 3 * i] = l8;
    out[clutAt + 3 * i + 1] = 128;
    out[clutAt + 3 * i + 2] = 128;
  }
  const outAt = clutAt + clut;
  for (let ch = 0; ch < 3; ch++) for (let i = 0; i < 256; i++) out[outAt + ch * 256 + i] = i;
  return out;
}

/**
 * A CMYK profile with a 2-grid A2B0 table that varies with the inks: `wide` makes it a lut16 (`mft2`),
 * else a lut8 (`mft1`), with the same 8-bit Lab codes at every grid point (L, a and b, 0 to 255). A lut16
 * stores each sample at 16 bits (the code times 256), so the two must read the same colours.
 */
function cmykTableOf(wide: boolean): Uint8Array {
  const grid = 2;
  const points = grid ** 4;
  const width = wide ? 2 : 1;
  const top = wide ? 65535 : 255;
  const nIn = wide ? 2 : 256;
  const nOut = wide ? 2 : 256;
  const tableAt = 128 + 4 + 12;
  const headLen = wide ? 52 : 48;
  const inAt = tableAt + headLen;
  const clutAt = inAt + 4 * nIn * width;
  const outAt = clutAt + points * 3 * width;
  const out = new Uint8Array(outAt + 3 * nOut * width);
  const v = new DataView(out.buffer);
  v.setUint32(0, out.length);
  out.set(enc("CMYK"), 16);
  out.set(enc("Lab "), 20);
  v.setUint32(128, 1);
  out.set(enc("A2B0"), 132);
  v.setUint32(136, tableAt);
  v.setUint32(140, out.length - tableAt);
  out.set(enc(wide ? "mft2" : "mft1"), tableAt);
  out[tableAt + 8] = 4;
  out[tableAt + 9] = 3;
  out[tableAt + 10] = grid;
  if (wide) {
    v.setUint16(tableAt + 48, nIn);
    v.setUint16(tableAt + 50, nOut);
  }
  const put = (at: number, x: number): void => {
    if (wide) v.setUint16(at, x);
    else out[at] = x;
  };
  for (let ch = 0; ch < 4; ch++) for (let i = 0; i < nIn; i++) put(inAt + (ch * nIn + i) * width, Math.round((i * top) / (nIn - 1)));
  for (let p = 0; p < points; p++) {
    // the 8-bit Lab code at grid point p, varied so that the interpolation shows
    const codes = [(p * 37 + 11) % 256, 100 + ((p * 29) % 56), 110 + ((p * 41) % 40)];
    for (let ch = 0; ch < 3; ch++) put(clutAt + (p * 3 + ch) * width, wide ? codes[ch] * 256 : codes[ch]);
  }
  for (let ch = 0; ch < 3; ch++) for (let i = 0; i < nOut; i++) put(outAt + (ch * nOut + i) * width, Math.round((i * top) / (nOut - 1)));
  return out;
}

{
  // a lut16 (mft2) table reads the same colours as the lut8 (mft1) table of the same samples
  const a = iccCmykColor(cmykTableOf(false));
  const b = iccCmykColor(cmykTableOf(true));
  const mixes: [number, number, number, number][] = [
    [0, 0, 0, 0],
    [0.5, 0.2, 0.3, 0.1],
    [1, 0, 0, 0],
    [0.25, 0.75, 0.6, 0.9],
    [1, 1, 1, 1],
  ];
  const worst = mixes.reduce((w, [c, m, y, k]) => {
    const x = a?.rgb(c, m, y, k) ?? [9, 9, 9];
    const z = b?.rgb(c, m, y, k) ?? [9, 9, 9];
    return Math.max(w, ...x.map((v, i) => Math.abs(v - z[i])));
  }, 0);
  check(a !== null && b !== null && worst < 0.005, `a lut16 (mft2) A2B0 table reads as the lut8 table does, to a level (worst difference ${worst.toFixed(5)})`);
}

{
  // the lut says every mix is L 50, a and b 0: no ink mix is white, so the table was read, not the device rule
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /CS0 [/ICCBased 5 0 R] >>",
      content: "/CS0 CS 0 0 0 0 SC 0 0 m 10 0 l S",
      extra: [stream("/N 4", cmykLutOf(128))],
    }),
  );
  const st = page.paths[0]?.stroke;
  const grey = st?.r ?? 0;
  check(!!st && Math.abs(grey - 0.466) < 0.01 && Math.abs(st.g - grey) < 0.001 && Math.abs(st.b - grey) < 0.001, `a CMYK profile's table converts the inks (no ink gives white; got ${JSON.stringify(st)})`);
  // a table Rodeo can't read (a lut8 with three inputs) falls back on the device CMYK rule
  const bad = cmykLutOf(128);
  bad[128 + 4 + 12 + 8] = 3;
  const dev = await firstPage(
    doc({
      resources: "/ColorSpace << /CS0 [/ICCBased 5 0 R] >>",
      content: "/CS0 CS 0 0 0 0 SC 0 0 m 10 0 l S",
      extra: [stream("/N 4", bad)],
    }),
  );
  const ds = dev.paths[0]?.stroke;
  check(!!ds && ds.r === 1 && ds.g === 1 && ds.b === 1, `an unreadable CMYK profile falls back on the device rule (got ${JSON.stringify(ds)})`);
}

// ---- shadings and patterns as their middle or average colour ----------------------------------

{
  // a stitching function (type 3): green at the middle of its domain, from the second of two exponential functions
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 100 100 re W n /Sh1 sh",
      extra: [
        "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 1 0] /Function << /FunctionType 3 /Domain [0 1] /Functions [<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 1 0] /N 1 >> << /FunctionType 2 /Domain [0 1] /C0 [0 1 0] /C1 [0 0 1] /N 1 >>] /Bounds [0.5] /Encode [0 1 0 1] >> >>",
      ],
    }),
  );
  const f = fillAt(page, 0.503, 50);
  check(isColour(f, 0, 1, 0, 0.02), `a stitching function's middle band is the second function's start (got ${JSON.stringify(f)})`);
}

{
  // a PostScript calculator (type 4) in a function-based shading (type 1): the programme's last three values
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 100 100 re W n /Sh1 sh",
      extra: [
        "<< /ShadingType 1 /ColorSpace /DeviceRGB /Domain [0 1 0 1] /Function 6 0 R >>",
        stream("/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1]", enc("{ 0.2 0.4 0.6 }")),
      ],
    }),
  );
  const f = fillAt(page, 0.5, 0.5);
  check(isColour(f, 0.2, 0.4, 0.6, 1e-6), `a type 1 shading with a PostScript function is its cell's colour (got ${JSON.stringify(f)})`);
}

{
  // a sampled function (type 0): two 8-bit samples, black and white, so the middle is gray
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 100 100 re W n /Sh1 sh",
      extra: [
        "<< /ShadingType 2 /ColorSpace /DeviceGray /Coords [0 0 1 0] /Function 6 0 R >>",
        stream("/FunctionType 0 /Domain [0 1] /Range [0 1] /Size [2] /BitsPerSample 8", Uint8Array.of(0, 255)),
      ],
    }),
  );
  const f = fillAt(page, 0.503, 50);
  check(!!f && Math.abs(f.r - 0.5) < 0.01, `a sampled function's middle band is half way (got ${JSON.stringify(f)})`);
}

{
  // a type 4 mesh: two vertices, red and blue, average purple
  const mesh = Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255);
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 100 100 re W n /Sh1 sh",
      extra: [
        stream("/ShadingType 4 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 255 0 255 0 1 0 1 0 1]", mesh),
      ],
    }),
  );
  const f = page.paths[0]?.fill;
  check(!!f && near(f.r, 0.5) && near(f.g, 0) && near(f.b, 0.5), `a mesh shading is its vertices' average colour (got ${JSON.stringify(f)})`);
}

{
  // a type 4 mesh of one triangle, red, green and blue at its corners: it is cut into pieces, each its colour at the
  // place it lies, so near the red corner the fill is red and near the green corner it is green
  const tri = Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 100, 0, 0, 255, 0, 0, 0, 100, 0, 0, 255);
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 200 100 re W n /Sh1 sh",
      extra: [stream("/ShadingType 4 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 255 0 255 0 1 0 1 0 1]", tri)],
    }),
  );
  const red = fillAt(page, 5, 5);
  const green = fillAt(page, 85, 5);
  check(page.paths.length > 4, `a triangle mesh is cut into pieces, not one flat colour (got ${page.paths.length} paths)`);
  check(!!red && red.r > 0.8 && red.g < 0.2 && red.b < 0.2, `a mesh triangle is red near its red corner (got ${JSON.stringify(red)})`);
  check(!!green && green.g > 0.7 && green.r < 0.2, `a mesh triangle is green near its green corner (got ${JSON.stringify(green)})`);
}

{
  // a Coons patch (type 6) of one square, its corners red, green, blue and white: the middle is their average, gray
  const pts = [[0, 0], [0, 33], [0, 66], [0, 100], [33, 100], [66, 100], [100, 100], [100, 66], [100, 33], [100, 0], [66, 0], [33, 0]];
  const patch = Uint8Array.from([0, ...pts.flat(), 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 200 100 re W n /Sh1 sh",
      extra: [stream("/ShadingType 6 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 255 0 255 0 1 0 1 0 1]", patch)],
    }),
  );
  const mid = fillAt(page, 50, 50);
  check(isColour(mid, 0.5, 0.5, 0.5, 0.06), `a Coons patch's middle is the average of its corners (got ${JSON.stringify(mid)})`);
  const corner = fillAt(page, 3, 3);
  check(!!corner && corner.r > 0.8 && corner.g < 0.25 && corner.b < 0.25, `a Coons patch is red at its red corner (got ${JSON.stringify(corner)})`);
}

{
  // a tiling pattern: red and blue halves of equal area, so the fill is their average, purple
  const page = await firstPage(
    doc({
      resources: "/Pattern << /P1 5 0 R >>",
      content: "/Pattern cs /P1 scn 0 0 100 100 re f",
      extra: [stream("/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 100 100] /XStep 100 /YStep 100 /Resources << >>", enc("1 0 0 rg 0 0 50 100 re f 0 0 1 rg 50 0 50 100 re f"))],
    }),
  );
  const f = page.paths[0]?.fill;
  check(!!f && near(f.r, 0.5) && near(f.g, 0) && near(f.b, 0.5), `a tiling pattern is its cell's average colour, not mid-grey (got ${JSON.stringify(f)})`);
}

{
  // a Coons patch of one colour whose left edge bulges out to x 20: it keeps that curve, not the straight quad of its corners
  const pts = [[50, 0], [10, 33], [10, 66], [50, 100], [83, 100], [116, 100], [150, 100], [150, 66], [150, 33], [150, 0], [116, 0], [83, 0]];
  const patch = Uint8Array.from([0, ...pts.flat(), 255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]);
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 200 100 re W n /Sh1 sh",
      extra: [stream("/ShadingType 6 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 255 0 255 0 1 0 1 0 1]", patch)],
    }),
  );
  check(isColour(fillAt(page, 25, 50), 1, 0, 0, 1e-6), `a one-colour patch keeps its curved edge (x 25 inside the bulge: ${JSON.stringify(fillAt(page, 25, 50))})`);
  check(fillAt(page, 15, 50) === null || !isColour(fillAt(page, 15, 50), 1, 0, 0, 1e-6), "a one-colour patch paints nothing past its curved edge (x 15)");
}

{
  // an Indexed space over Lab: a table byte is 0 to 255 across L* 0 to 100 and a* and b* across /Range, so 80 80 80 is L* 50, a gray
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /CS1 [/Indexed [/Lab << /WhitePoint [0.9505 1 1.089] /Range [-128 127 -128 127] >>] 1 <808080 ff8080>] >>",
      content: "/CS1 cs 0 scn 0 0 100 100 re f /CS1 cs 1 scn 100 0 100 100 re f",
    }),
  );
  const grey = fillAt(page, 50, 50);
  check(!!grey && grey.r > 0.4 && grey.r < 0.55 && Math.abs(grey.r - grey.g) < 0.03 && Math.abs(grey.g - grey.b) < 0.03, `Indexed over Lab: 80 80 80 is L* 50, a mid gray (got ${JSON.stringify(grey)})`);
  check(isColour(fillAt(page, 150, 50), 1, 1, 1, 0.02), `Indexed over Lab: ff 80 80 is L* 100, white (got ${JSON.stringify(fillAt(page, 150, 50))})`);
}

// ---- Separation and DeviceN colours run their tint transforms -----------------------------------

{
  // a Separation with a type 2 tint transform into RGB: white at tint 0, blue at tint 1, so tint 0.5 is pale blue
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /CS0 [/Separation /Spot /DeviceRGB 5 0 R] >>",
      content: "/CS0 cs 0.5 scn 0 0 100 100 re f /CS0 cs 1 scn 100 0 100 100 re f",
      extra: ["<< /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [0 0 1] /N 1 >>"],
    }),
  );
  check(isColour(fillAt(page, 50, 50), 0.5, 0.5, 1, 1e-6), `a Separation at tint 0.5 is the tint transform's colour (got ${JSON.stringify(fillAt(page, 50, 50))})`);
  check(isColour(fillAt(page, 150, 50), 0, 0, 1, 1e-6), `a Separation at full tint is the transform's end colour, not black (got ${JSON.stringify(fillAt(page, 150, 50))})`);
}

{
  // the None colorant paints nothing; All is every ink at the tint, so full tint is black
  const none = await firstPage(
    doc({ resources: "/ColorSpace << /CS0 [/Separation /None /DeviceRGB 5 0 R] >>", content: "/CS0 cs 1 scn 0 0 200 100 re f", extra: ["<< /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [0 0 1] /N 1 >>"] }),
  );
  check(fillAt(none, 100, 50) === null, "a Separation named None paints nothing");
  const all = await firstPage(
    doc({ resources: "/ColorSpace << /CS0 [/Separation /All /DeviceRGB 5 0 R] >>", content: "/CS0 cs 1 scn 0 0 200 100 re f", extra: ["<< /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [0 0 1] /N 1 >>"] }),
  );
  check(isColour(fillAt(all, 100, 50), 0, 0, 0, 1e-6), `a Separation named All at full tint is black (got ${JSON.stringify(fillAt(all, 100, 50))})`);
}

{
  // a DeviceN of two colorants with a PostScript calculator: the two tints are the red and green, blue is half
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /CS1 [/DeviceN [/Cyan /Magenta] /DeviceRGB 5 0 R] >>",
      content: "/CS1 cs 0.2 0.8 scn 0 0 200 100 re f",
      extra: [stream("/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1]", enc("{ 0.5 }"))],
    }),
  );
  check(isColour(fillAt(page, 100, 50), 0.2, 0.8, 0.5, 1e-3), `a DeviceN with a calculator tint transform is its outputs (got ${JSON.stringify(fillAt(page, 100, 50))})`);
}

{
  // a Separation with a sampled function (type 0) into DeviceGray: samples white then black, so tint 0.5 is mid-gray
  const page = await firstPage(
    doc({
      resources: "/ColorSpace << /CS0 [/Separation /Spot /DeviceGray 5 0 R] >>",
      content: "/CS0 cs 0.5 scn 0 0 200 100 re f",
      extra: [stream("/FunctionType 0 /Domain [0 1] /Range [0 1] /Size [2] /BitsPerSample 8", Uint8Array.of(255, 0))],
    }),
  );
  check(isColour(fillAt(page, 100, 50), 0.5, 0.5, 0.5, 0.01), `a Separation with a sampled tint transform is its interpolated gray (got ${JSON.stringify(fillAt(page, 100, 50))})`);
}

{
  // a Separation picture: its two samples are tints 0 and 1 of a type 2 tint transform, red then blue
  const page = await firstPage(
    doc({
      resources: "/XObject << /Im1 5 0 R >>",
      content: "q 200 0 0 100 0 0 cm /Im1 Do Q",
      extra: [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Separation /Spot /DeviceRGB 6 0 R]", Uint8Array.of(0, 255)), "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>"],
    }),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && same(png.px, [255, 0, 0, 0, 0, 255]), `a Separation picture's samples go through its tint transform (got ${png ? Array.from(png.px).join(" ") : "no picture"})`);
}

{
  // a DeviceN picture of two colorants with a calculator: its one pixel is (first, second, half), 0 and 255 giving (0, 1, 0.5)
  const page = await firstPage(
    doc({
      resources: "/XObject << /Im1 5 0 R >>",
      content: "q 200 0 0 100 0 0 cm /Im1 Do Q",
      extra: [image("/Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace [/DeviceN [/A /B] /DeviceRGB 6 0 R]", Uint8Array.of(0, 255)), stream("/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1]", enc("{ 0.5 }"))],
    }),
  );
  const png = await pngOf(page.pictures[0]);
  check(!!png && png.ok && same(png.px, [0, 255, 128]), `a DeviceN picture's pixel is its calculator's colour (got ${png ? Array.from(png.px).join(" ") : "no picture"})`);
}

{
  // a Separation picture with a Decode array the tint transform doesn't take: it is left out, not read with the wrong tints
  const page = await firstPage(
    doc({
      resources: "/XObject << /Im1 5 0 R >>",
      content: "q 200 0 0 100 0 0 cm /Im1 Do Q",
      extra: [image("/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace [/Separation /Spot /DeviceRGB 6 0 R] /Decode [1 0]", Uint8Array.of(0, 255)), "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>"],
    }),
  );
  check(page.pictures.length === 0 && page.skipped["pictures in other formats"] === 1, `a Separation picture with a non-default Decode is left out and counted (got ${page.pictures.length} pictures, ${JSON.stringify(page.skipped)})`);
}

// ---- incremental updates: a free entry deletes an object an earlier copy of it still defines -----

/**
 * A PDF with an annotation (object 5) on its page. With `deleted`, a second cross-reference section,
 * linked by /Prev, frees object 5, as an update that deletes it would; the older copy stays in the file.
 */
function updatedPdf(deleted: boolean): Uint8Array {
  const parts: string[] = [];
  let len = 0;
  const offs = new Map<number, number>();
  const add = (t: string): void => {
    parts.push(t);
    len += Buffer.byteLength(t, "latin1");
  };
  const obj = (n: number, body: string): void => {
    offs.set(n, len);
    add(`${n} 0 obj\n${body}\nendobj\n`);
  };
  const content = "0 0 m 10 0 l S";
  const form = "0 0 m 200 100 l S";
  add("%PDF-1.7\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Annots [5 0 R] >>");
  obj(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  obj(5, "<< /Type /Annot /Subtype /Square /Rect [0 0 200 100] /AP << /N 6 0 R >> >>");
  obj(6, `<< /Type /XObject /Subtype /Form /BBox [0 0 200 100] /Length ${form.length} >>\nstream\n${form}\nendstream`);
  const xref1 = len;
  add("xref\n0 7\n0000000000 65535 f \n");
  for (let n = 1; n <= 6; n++) add(`${String(offs.get(n)).padStart(10, "0")} 00000 n \n`);
  add(`trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref1}\n%%EOF\n`);
  if (deleted) {
    const update = len;
    add("xref\n5 1\n0000000000 00001 f \n");
    add(`trailer\n<< /Size 7 /Root 1 0 R /Prev ${xref1} >>\nstartxref\n${update}\n%%EOF\n`);
  }
  return enc(parts.join(""));
}

{
  // the annotation's long line is drawn while its object is there; the update's free entry deletes it
  const kept = await firstPage(updatedPdf(false));
  check(kept.paths.length === 2 && kept.paths.some((q) => q.subpaths[0].points.some((pt) => pt.x > 150)), `an annotation the file has is drawn (${kept.paths.length} paths)`);
  const gone = await firstPage(updatedPdf(true));
  check(gone.paths.length === 1 && gone.paths[0].subpaths[0].points.every((pt) => pt.x < 50), `an object an update frees is gone, though its old copy is in the file (${gone.paths.length} paths)`);
}

// ---- text and a rectangular clip --------------------------------------------------------------

{
  // a run that starts and ends outside the clip but crosses it is kept; one wholly outside is dropped
  // 30 A's of 6.67 points each run from x 10 to about 210, across the clip's 60 to 110 (the run starts on the page)
  const crossing = await firstPage(doc({ resources: "/Font << /F1 5 0 R >>", content: "60 0 50 100 re W n BT /F1 10 Tf 10 50 Td (AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA) Tj ET", extra: [font("Helvetica")] }));
  check(crossing.texts.length === 1 && crossing.texts[0].text.length === 30, `a run that starts and ends outside a clip but crosses it is kept (got ${JSON.stringify(crossing.texts.map((t) => t.text.length))})`);
  const outside = await firstPage(doc({ resources: "/Font << /F1 5 0 R >>", content: "60 0 50 100 re W n BT /F1 10 Tf 10 50 Td (A) Tj ET", extra: [font("Helvetica")] }));
  check(outside.texts.length === 0, `a run wholly outside a clip is dropped (got ${JSON.stringify(outside.texts.map((t) => t.text))})`);
}

// ---- shadings as gradient fills ---------------------------------------------------------------

const RED_BLUE = "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>";
const isColourOf = (c: PdfColor | undefined, r: number, g: number, b: number): boolean => isColour(c ?? null, r, g, b, 1e-6);

{
  // an axial run with Extend both ways is one shape with a gradient fill: its mapping runs from (50, 0) to (150, 0),
  // v is u turned a quarter turn about the origin, and the two stops are red at 0 and blue at 1
  const ext = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Extend [true true] /Function ${RED_BLUE} >>`;
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [ext] }));
  const q = page.paths[0];
  const g = q?.gradient;
  check(page.paths.length === 1 && !!g && g.shape === 1 && near(g.origin.x, 50) && near(g.origin.y, 0) && near(g.u.x, 150) && near(g.u.y, 0) && near(g.v.x, 50) && near(g.v.y, 100), `an extended axial run is one gradient fill with its mapping (got ${JSON.stringify({ n: page.paths.length, g })})`);
  check(!!g && g.stops.length === 2 && near(g.stops[0].at, 0) && near(g.stops[1].at, 1) && isColourOf(g.stops[0].color, 1, 0, 0) && isColourOf(g.stops[1].color, 0, 0, 1), `its stops are red at 0 and blue at 1 (got ${JSON.stringify(g?.stops)})`);
  check(!!q && isColour(q.fill, 0.5, 0, 0.5), `the path's flat colour is the run's middle, purple (got ${JSON.stringify(q?.fill)})`);
  const xs = q?.subpaths.flatMap((s) => s.points.map((p) => p.x)) ?? [];
  check(xs.length === 4 && Math.min(...xs) === 0 && Math.max(...xs) === 200, `the shape is the clip rectangle (x from ${Math.min(...xs)} to ${Math.max(...xs)})`);
  const bands = await bandPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [ext] }));
  check(bands.paths.length === 130 && bands.paths.every((p) => !p.gradient), `gradients off, the same run is its 130 bands (got ${bands.paths.length})`);
}

{
  // a concentric radial run from radius 0, outer Extend on, is a gradient round its centre out to its outer circle
  const rad = `<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [100 50 0 100 50 50] /Extend [false true] /Function ${RED_BLUE} >>`;
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [rad] }));
  const g = page.paths[0]?.gradient;
  check(page.paths.length === 1 && !!g && g.shape === 2 && near(g.origin.x, 100) && near(g.origin.y, 50) && near(g.u.x, 150) && near(g.u.y, 50) && near(g.v.x, 100) && near(g.v.y, 100), `a concentric radial run is one radial gradient: centre (100, 50), reaching (150, 50) (got ${JSON.stringify({ n: page.paths.length, g })})`);
  check(!!g && g.stops.length === 2 && isColourOf(g.stops[0].color, 1, 0, 0) && isColourOf(g.stops[1].color, 0, 0, 1), "a radial gradient's stops are red at the centre and blue at the outer circle");
}

{
  // the cases that stay bands: no Extend on an axial run, a radial one with its start circle not a point or with no outer
  // Extend, and a transform that stretches the axes, since Rodeo's gradient keeps its colour lines square to the axis
  const noExt = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Function ${RED_BLUE} >>`;
  const ring = `<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [100 50 20 100 50 50] /Extend [false true] /Function ${RED_BLUE} >>`;
  const radNoOuter = `<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [100 50 0 100 50 50] /Extend [true false] /Function ${RED_BLUE} >>`;
  const ext = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Extend [true true] /Function ${RED_BLUE} >>`;
  const cases: [string, string, string][] = [
    ["no Extend", noExt, "0 0 200 100 re W n /Sh1 sh"],
    ["a start circle of radius 20", ring, "0 0 200 100 re W n /Sh1 sh"],
    ["no outer Extend", radNoOuter, "0 0 200 100 re W n /Sh1 sh"],
    ["a transform that stretches x by 2", ext, "q 2 0 0 1 0 0 cm 0 0 100 100 re W n /Sh1 sh Q"],
  ];
  for (const [what, shade, content] of cases) {
    const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content, extra: [shade] }));
    check(page.paths.length > 1 && page.paths.every((p) => !p.gradient), `${what} stays bands (got ${page.paths.length} paths)`);
  }
  // a rotation keeps the axes square: the run's origin and end move with it
  const rot = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Extend [true true] /Function ${RED_BLUE} >>`;
  const turned = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "q 0 1 -1 0 0 0 cm 0 0 200 100 re W n /Sh1 sh Q", extra: [rot] }));
  const tg = turned.paths[0]?.gradient;
  check(turned.paths.length === 1 && !!tg && near(tg.origin.x, 0) && near(tg.origin.y, 50) && near(tg.u.x, 0) && near(tg.u.y, 150), `a rotated axial run keeps its mapping turned with the page (got ${JSON.stringify(tg)})`);
}

{
  // a shading pattern fills its rectangle: the gradient runs from the pattern's moved origin, (100, 0) to (200, 0)
  const pat = `<< /PatternType 2 /Shading 6 0 R /Matrix [1 0 0 1 100 0] >>`;
  const shade = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Extend [true true] /Function ${RED_BLUE} >>`;
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Pattern << /P1 5 0 R >>", content: "/Pattern cs /P1 scn 0 0 200 100 re f", extra: [pat, shade] }));
  const g = page.paths[0]?.gradient;
  check(page.paths.length === 1 && !!g && near(g.origin.x, 100) && near(g.u.x, 200) && page.paths[0].stroke === null, `a shading pattern fill is one gradient over its path, moved by the pattern's matrix (got ${JSON.stringify({ n: page.paths.length, g })})`);
}

{
  // a stitched function with a knee at 0.5 (red to green, green to blue): the stops follow the knee within one level
  const stitch = "<< /FunctionType 3 /Domain [0 1] /Functions [<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 1 0] /N 1 >> << /FunctionType 2 /Domain [0 1] /C0 [0 1 0] /C1 [0 0 1] /N 1 >>] /Bounds [0.5] /Encode [0 1 0 1] >>";
  const shade = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 200 0] /Extend [true true] /Function ${stitch} >>`;
  const page = await firstPage(doc({ resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [shade] }));
  const g = page.paths[0]?.gradient;
  const truth = (s: number): number[] => (s <= 0.5 ? [1 - 2 * s, 2 * s, 0] : [0, 1 - 2 * (s - 0.5), 2 * (s - 0.5)]);
  let worst = 0;
  if (g) {
    const st = g.stops;
    for (let i = 0; i <= 4000; i++) {
      const s = i / 4000;
      let k = 0;
      while (k + 2 < st.length && s > st[k + 1].at) k++;
      const a = st[k];
      const b = st[k + 1];
      const t = b.at === a.at ? 0 : (s - a.at) / (b.at - a.at);
      const ca = [a.color.r, a.color.g, a.color.b].map((v) => Math.round(v * 255));
      const cb = [b.color.r, b.color.g, b.color.b].map((v) => Math.round(v * 255));
      const want = truth(s);
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(ca[c] + t * (cb[c] - ca[c]) - want[c] * 255));
    }
  }
  check(!!g && g.stops.length >= 3 && g.stops.length < 255 && worst < 1, `a stitched run is stops within one level of it (got ${g?.stops.length ?? 0} stops, worst ${worst.toFixed(2)} levels)`);
}

{
  // a gradient as the drawing takes it: its stops as #rrggbb with a midpoint of one half, its mapping through `world`
  const g = pendingGradient(
    { shape: 2, origin: { x: 1, y: 2 }, u: { x: 3, y: 2 }, v: { x: 1, y: 4 }, stops: [{ at: 0, color: { r: 1, g: 0, b: 0 } }, { at: 1, color: { r: 0, g: 0, b: 1 } }] },
    (p) => ({ x: p.x * 10, y: p.y * 10 }),
  );
  check(g.stops.length === 2 && g.stops[0].color === "#ff0000" && g.stops[1].color === "#0000ff" && g.stops[1].midpoint === 0.5 && g.stops[1].opacity === 1, `a pending gradient's stops are CSS colours (got ${JSON.stringify(g.stops)})`);
  check(g.map.shape === 2 && g.map.origin.x === 10 && g.map.u.x === 30 && g.map.v.y === 40, `a pending gradient's mapping goes through the drawing's coordinates (got ${JSON.stringify(g.map)})`);
}

// ---- shaded clips, many-input sampled functions and a CID font with no cmap -----------------

{
  // Extend on both sides: the first and last bands run on past Coords in one strip each, so red is at the far left and blue at the far right
  const ext = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await bandPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [ext] }));
  check(page.paths.length === 130 && isColour(fillAt(page, 10, 50), 1, 0, 0, 0.001) && isColour(fillAt(page, 190, 50), 0, 0, 1, 0.001), `an extended axial run is its 128 bands and one strip each side (got ${page.paths.length} paths, ${JSON.stringify([fillAt(page, 10, 50), fillAt(page, 190, 50)])})`);
  check(isColour(fillAt(page, 100, 50), 0.5, 0, 0.5), `an extended run is purple at the middle of Coords (got ${JSON.stringify(fillAt(page, 100, 50))})`);
}

{
  // without Extend nothing is painted past the ends of Coords
  const ext = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [ext] }));
  check(page.paths.length === 128 && fillAt(page, 10, 50) === null && fillAt(page, 190, 50) === null, `no Extend leaves the 128 bands alone (got ${page.paths.length} paths)`);
}

{
  // a radial shading is rings: red at the centre, blue at its outer circle (radius 50), nothing past it
  const rad = "<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [100 50 0 100 50 50] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [rad] }));
  check(isColour(fillAt(page, 100, 50), 1, 0, 0, 0.02), `a radial run is red at its centre (got ${JSON.stringify(fillAt(page, 100, 50))})`);
  check(isColour(fillAt(page, 125, 50), 0.5, 0, 0.5), `a radial run is purple half way out (got ${JSON.stringify(fillAt(page, 125, 50))})`);
  check(isColour(fillAt(page, 145, 50), 0.1, 0, 0.9), `a radial run is blue near its outer circle (got ${JSON.stringify(fillAt(page, 145, 50))})`);
  check(fillAt(page, 165, 50) === null, "nothing is painted past the outer circle without Extend");
  // with a start circle of radius 20, the disc inside it is not painted (its ring is a hole, not a disc)
  const hole = "<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [100 50 20 100 50 50] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const h = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [hole] }));
  check(fillAt(h, 100, 50) === null, "a radial run with a start circle leaves the disc inside it unpainted");
  check(isColour(fillAt(h, 130, 50), 2 / 3, 0, 1 / 3), `the ring a third of the way out is a third blue (got ${JSON.stringify(fillAt(h, 130, 50))})`);
  // circles that shrink (radius 40 to 0), extended both ways: red past the start circle, blue at the centre, purple between
  const shrink = "<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [100 50 40 100 50 0] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const sk = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 200 100 re W n /Sh1 sh", extra: [shrink] }));
  check(isColour(fillAt(sk, 180, 50), 1, 0, 0, 0.02) && isColour(fillAt(sk, 120, 50), 0.5, 0, 0.5) && isColour(fillAt(sk, 100.5, 50), 0, 0, 1, 0.03), `shrinking circles extended both ways: red outside, purple half way, blue at the centre (got ${JSON.stringify([fillAt(sk, 180, 50), fillAt(sk, 120, 50), fillAt(sk, 100.5, 50)])})`);
  // a star-shaped clip that crosses the circles: each band is one shape (or one with the start circle as a hole), never a ring cut by the clip
  const star = "100 95 m 110 62 l 145 62 l 117 42 l 128 8 l 100 28 l 72 8 l 83 42 l 55 62 l 90 62 l h W n /Sh1 sh";
  const st = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: star, extra: [rad] }));
  check(st.paths.length > 10 && st.paths.every((q) => q.subpaths.length === 1) && isColour(fillAt(st, 100, 50), 1, 0, 0, 0.02) && isColour(fillAt(st, 100, 75), 0.5, 0, 0.5), `a radial run under a star clip is discs, red at the centre, purple half way (got ${st.paths.length} paths, ${JSON.stringify([fillAt(st, 100, 50), fillAt(st, 100, 75)])})`);
}

{
  // a shading pattern fills a rectangle: its axis is moved 100 across by the pattern's matrix, so the bands run from 100 to 200
  const pat = "<< /PatternType 2 /Shading 6 0 R /Matrix [1 0 0 1 100 0] >>";
  const shade = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 100 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Pattern << /P1 5 0 R >>", content: "/Pattern cs /P1 scn 0 0 200 100 re f", extra: [pat, shade] }));
  check(fillAt(page, 50, 50) === null && isColour(fillAt(page, 110, 50), 0.9, 0, 0.1, 0.02) && isColour(fillAt(page, 150, 50), 0.5, 0, 0.5, 0.02), `a shading pattern is bands moved by its matrix (got ${JSON.stringify([fillAt(page, 50, 50), fillAt(page, 110, 50), fillAt(page, 150, 50)])})`);
}

{
  // a shading under a triangle clip is painted in bands filling the triangle: purple at its middle, nothing outside it
  const shade = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 200 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ resources: "/Shading << /Sh1 5 0 R >>", content: "q 50 0 m 150 0 l 100 100 l h W n /Sh1 sh Q", extra: [shade] }));
  const pts = page.paths.flatMap((q) => q.subpaths.flatMap((s) => s.points));
  check(isColour(fillAt(page, 100, 20), 0.5, 0, 0.5) && fillAt(page, 20, 10) === null, `a shading under a triangle clip is bands filling the triangle (purple inside, nothing outside) (got ${JSON.stringify(fillAt(page, 100, 20))})`);
  check(pts.length > 0 && pts.every((q) => q.x >= 50 - 1e-6 && q.x <= 150 + 1e-6 && q.y >= -1e-6 && q.y <= 100 + 1e-6) && page.skipped.shadings === undefined, `the bands stay inside the triangle, and nothing is counted as a flat shading (skipped ${JSON.stringify(page.skipped)})`);
}

{
  // a triangle clip inside a rectangle clip: the fill is cut to the rectangle, so no point is past x 100
  const shade = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 200 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 100 100 re W n q 50 0 m 150 0 l 100 100 l h W n /Sh1 sh Q", extra: [shade] }));
  const pts = page.paths.flatMap((q) => q.subpaths.flatMap((s) => s.points));
  check(page.paths.length > 0 && pts.length > 0 && Math.max(...pts.map((q) => q.x)) <= 100 + 1e-6, `a triangle clip inside a rectangle clip is cut to the rectangle (x up to ${pts.length ? Math.max(...pts.map((q) => q.x)) : "none"})`);
}

{
  // two clips that aren't rectangles: the shading has no single outline to paint through, so it is counted and not drawn
  const shade = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 1 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ resources: "/Shading << /Sh1 5 0 R >>", content: "q 50 0 m 150 0 l 100 100 l h W n 0 0 m 200 0 l 100 100 l h W n /Sh1 sh Q", extra: [shade] }));
  check(page.paths.length === 0 && page.skipped.shadings === 1, `two clips that aren't rectangles leave the shading counted, not drawn (skipped ${JSON.stringify(page.skipped)})`);
}

{
  // a sampled function with 18 inputs, each with one sample (so any input gives the one sample): the sample is red
  // a shading gives its function one input, so the other 17 inputs are never read; poppler refuses such a function
  const dom = Array.from({ length: 18 }, () => "0 1").join(" ");
  const sizes = Array.from({ length: 18 }, () => "1").join(" ");
  const shade = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 1 0] /Function 6 0 R >>`;
  const page = await firstPage(
    doc({
      resources: "/Shading << /Sh1 5 0 R >>",
      content: "0 0 100 100 re W n /Sh1 sh",
      extra: [shade, stream(`/FunctionType 0 /Domain [${dom}] /Range [0 1 0 1 0 1] /Size [${sizes}] /BitsPerSample 8`, Uint8Array.of(255, 0, 0))],
    }),
  );
  const f = page.paths[0]?.fill;
  check(!!f && near(f.r, 1) && near(f.g, 0) && near(f.b, 0), `a sampled function of 18 inputs with one sample each gives that sample (got ${JSON.stringify(f)})`);
}

{
  // a CID font (Identity-H) whose TrueType program has no cmap and no ToUnicode names no character: its runs are counted, not read
  const bare = ttfOf(false);
  const withCmap = ttfOf(true);
  const build = (program: Uint8Array): Uint8Array =>
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <00010002> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Glyphs /Encoding /Identity-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Glyphs /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R /DW 600 >>",
        "<< /Type /FontDescriptor /FontName /Glyphs /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile2 8 0 R >>",
        stream("/Length1 " + program.length, program),
      ],
    });
  const bareText = await firstPage(build(bare));
  const cmapText = await firstPage(build(withCmap));
  check(bareText.texts.length === 0 && (bareText.skipped["unreadable text"] ?? 0) === 1, `a CID font with no cmap and no ToUnicode gives no text and counts its run (skipped ${JSON.stringify(bareText.skipped)})`);
  check(cmapText.texts.map((t) => t.text).join("") === "AB", `the same CID font with its cmap reads AB (got ${JSON.stringify(cmapText.texts.map((t) => t.text))})`);
}

{
  // a CIDFontType0C that is not CID-keyed names its glyphs in its charset: Identity codes 1 and 2 are glyphs 1 ("A") and 2 ("custom1", no character)
  const bytes = cffOf();
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <00010002> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Named /Encoding /Identity-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Named /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R /DW 600 >>",
        "<< /Type /FontDescriptor /FontName /Named /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile3 8 0 R >>",
        stream("/Subtype /CIDFontType0C", bytes),
      ],
    }),
  );
  check(page.texts.map((t) => t.text).join("") === "A", `a CID font whose CFF names its glyphs reads the named glyph's character (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
}

// ---- a page tree that can't be followed: the page objects a scan finds --------------------------

{
  // no catalogue and no trailer /Root: the one page object is still read, as pdf.js reads a broken file
  const content = stream("", enc("0 0 1 rg 0 0 50 50 re f"));
  const body = Buffer.concat([
    enc("%PDF-1.4\n"),
    enc("1 0 obj\n<< /Type /Page /MediaBox [0 0 200 100] /Contents 2 0 R >>\nendobj\n"),
    enc("2 0 obj\n"),
    content,
    enc("\nendobj\ntrailer\n<< /Size 3 >>\n%%EOF\n"),
  ]);
  const file = await openPdf(new Uint8Array(body));
  const page = await file.page(0);
  check(file.pages === 1 && page.width === 200 && page.height === 100 && page.paths.length === 1, `a file with no catalogue reads its page object (pages ${file.pages}, paths ${page.paths.length})`);
}

{
  // a catalogue whose page tree has no leaves: the page object found by scan inherits /Rotate from its tree node
  const file = await openPdf(
    pdfOf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 0 /Kids [] /Rotate 90 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>",
      stream("", enc("0 0 1 rg 0 0 50 50 re f")),
    ]),
  );
  const page = await file.page(0);
  check(file.pages === 1 && page.width === 100 && page.height === 200 && page.paths.length === 1, `a page found by scan turns by the /Rotate it inherits from its tree (size ${page.width} x ${page.height})`);
}

{
  // a predefined Unicode CMap (UniJIS-UTF16-H) with no font program: each two-byte code is the character itself (U+3042 and U+3041)
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <30423041> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Kozmin /Encoding /UniJIS-UTF16-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Kozmin /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >> /DW 1000 >>",
      ],
    }),
  );
  check(page.texts.map((t) => t.text).join("") === "\u3042\u3041", `a UniJIS-UTF16-H font reads each code as its Unicode character (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
}

{
  // a no-view annotation (/F 32) is left off the screen, as a hidden one is; a print-only one (/F 4) is on screen
  const page = await firstPage(
    doc({
      page: "/MediaBox [0 0 200 100] /Annots [5 0 R 6 0 R]",
      content: "",
      extra: [
        "<< /Type /Annot /Subtype /Widget /F 32 /Rect [10 10 60 40] /AP << /N 7 0 R >> >>",
        "<< /Type /Annot /Subtype /Widget /F 4 /Rect [70 10 120 40] /AP << /N 8 0 R >> >>",
        stream("/Type /XObject /Subtype /Form /BBox [0 0 50 30]", enc("0 0 m 50 30 l S")),
        stream("/Type /XObject /Subtype /Form /BBox [0 0 50 30]", enc("0 30 m 50 0 l S")),
      ],
    }),
  );
  const x = page.paths[0]?.subpaths[0].points[0].x ?? -1;
  check(page.paths.length === 1 && near(x, 70), `a no-view annotation is not drawn and a print-only one is (${page.paths.length} paths, first x ${x})`);
}

{
  // a free text note and a widget in its On state are drawn; the widget's Off appearance, a pop-up and
  // annotations with no appearance are not, and the latter are counted by subtype
  const page = await firstPage(
    doc({
      page: "/MediaBox [0 0 200 100] /Annots [5 0 R 6 0 R 10 0 R 11 0 R 12 0 R]",
      content: "",
      extra: [
        "<< /Type /Annot /Subtype /FreeText /Rect [10 10 60 40] /AP << /N 7 0 R >> >>",
        "<< /Type /Annot /Subtype /Widget /Rect [70 10 120 40] /AS /On /AP << /N << /On 8 0 R /Off 9 0 R >> >> >>",
        stream("/Type /XObject /Subtype /Form /BBox [0 0 50 30]", enc("0 0 m 50 30 l S")),
        stream("/Type /XObject /Subtype /Form /BBox [0 0 50 30]", enc("0 30 m 50 0 l S")),
        stream("/Type /XObject /Subtype /Form /BBox [0 0 50 30]", enc("0 0 m 1 1 l S")),
        "<< /Type /Annot /Subtype /Popup /Rect [130 10 190 40] /AP << /N 13 0 R >> >>",
        "<< /Type /Annot /Subtype /Link /Rect [0 0 5 5] >>",
        "<< /Type /Annot /Subtype /Widget /Rect [0 0 5 5] /AP << /N << /On 8 0 R >> >> >>",
        stream("/Type /XObject /Subtype /Form /BBox [0 0 50 30]", enc("0 0 m 50 30 l S")),
      ],
    }),
  );
  const x = page.paths[1]?.subpaths[0].points[0].x ?? -1;
  check(page.paths.length === 2 && near(x, 70), `a free text and the On state of a widget are drawn; Off, a pop-up are not (${page.paths.length} paths, widget x ${x})`);
  check(page.skipped["annotations with no appearance: Link"] === 1 && page.skipped["annotations with no appearance: Widget"] === 1, `annotations with no appearance are counted by subtype (${JSON.stringify(page.skipped)})`);
}

{
  // the document information (/Info, UTF-16 and Latin-1 text strings), the XMP title (its first language, the
  // entities undone), the print boxes and the page group are read as data, and not drawn
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R /Metadata 6 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /CropBox [10 10 190 90] /BleedBox [5 5 195 95] /TrimBox [10 10 190 90] /ArtBox [20 20 180 80] /Contents 4 0 R /Resources << >> /Group << /S /Transparency /CS /DeviceRGB /I true >> >>",
    stream("", enc("0 0 1 rg 10 10 50 40 re f")),
    "<< /Title <FEFF00430061006600E9> /Author (Rodeo \\(test\\)) /Producer (Rodeo) /CreationDate (D:20261207) >>",
    stream("/Type /Metadata /Subtype /XML", enc('<x:xmpmeta><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Plan &amp; &#x41;</rdf:li><rdf:li xml:lang="fr">Plan</rdf:li></rdf:Alt></dc:title></x:xmpmeta>')),
  ];
  const parts: Uint8Array[] = [enc("%PDF-1.7\n")];
  bodies.forEach((body, i) => parts.push(enc(`${i + 1} 0 obj\n`), typeof body === "string" ? enc(body) : body, enc("\nendobj\n")));
  parts.push(enc("trailer\n<< /Size 7 /Root 1 0 R /Info 5 0 R >>\n%%EOF\n"));
  const f = await openPdf(Buffer.concat(parts));
  const page = await f.page(0);
  check(f.info.title === "Caf\u00e9" && f.info.author === "Rodeo (test)" && f.info.producer === "Rodeo" && f.info.keywords === null, `the /Info title (UTF-16), author and producer are read (${JSON.stringify(f.info)})`);
  check(f.info.creationDate === "D:20261207" && f.info.xmpTitle === "Plan & A", `the XMP dc:title is read from its first language, entities undone (${f.info.xmpTitle})`);
  check(!!page.printBoxes && page.printBoxes.bleed?.x0 === 5 && page.printBoxes.trim?.x1 === 190 && page.printBoxes.art?.y1 === 80, `the bleed, trim and art boxes are read in user space (${JSON.stringify(page.printBoxes)})`);
  check(page.width === 180 && page.paths.length === 1, `the print boxes do not change the page drawn, which is the crop box (${page.width} wide)`);
  check(page.group?.isolated === true && page.group?.knockout === false && page.group?.colorSpace === "DeviceRGB", `the page group is read as data (${JSON.stringify(page.group)})`);
}

{
  // the catalogue's outline count, page labels and embedded file names are read as data; the page is drawn as before
  const f = await openPdf(
    doc({
      catalog: "<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R /PageLabels 6 0 R /Names 7 0 R >>",
      content: "0 0 m 10 10 l S",
      extra: ["<< /Type /Outlines /Count -3 >>", "<< /Nums [] >>", "<< /EmbeddedFiles << /Names [(a.txt) 8 0 R] >> >>", "<< /Type /Filespec /F (a.txt) >>"],
    }),
  );
  check(f.catalogue.outlines === 3 && f.catalogue.pageLabels && f.catalogue.embeddedFiles.join("|") === "a.txt", `the outline count, page labels and embedded file names are read (${JSON.stringify(f.catalogue)})`);
  const page = await f.page(0);
  check(page.paths.length === 1, "the drawing is not changed by the catalogue entries");
}

{
  // compatibility operators (BX, EX) and unknown ones draw nothing and do not stop the page
  const page = await firstPage(onePage("BX 1 2 foo EX 0 0 m 10 10 l S", ""));
  check(page.paths.length === 1, `compatibility and unknown operators are skipped, the line after them is drawn (${page.paths.length} paths)`);
}

{
  // a ToUnicode entry that names a noncharacter (U+FFFF) is a placeholder: that glyph has no text, and a run of only such glyphs is unreadable
  const toUnicode = enc("/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0001> <FFFF> <0002> <0041> endbfchar endcmap end end");
  const build = (content: string): Uint8Array =>
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content,
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Placeholder /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>",
        "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Placeholder /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 >>",
        stream("", toUnicode),
      ],
    });
  const mixed = await firstPage(build("BT /F1 20 Tf 10 50 Td <00010002> Tj ET"));
  check(mixed.texts.map((t) => t.text).join("") === "A", `a noncharacter is no text, so the A beside it is all that reads (got ${JSON.stringify(mixed.texts.map((t) => t.text))})`);
  const only = await firstPage(build("BT /F1 20 Tf 10 50 Td <0001> Tj ET"));
  check(only.texts.length === 0 && (only.skipped["unreadable text"] ?? 0) === 1, `a run of only noncharacters is counted unreadable (skipped ${JSON.stringify(only.skipped)})`);
}

// ---- predefined CMaps ---------------------------------------------------------------------

{
  // a CMap's text: a one-byte and a two-byte code space, a CID range and a CID character, read as keys
  const cm = parseCMap(`1 begincodespacerange <00> <80> <8140> <9FFC> endcodespacerange
2 begincidrange <20> <7d> 231 endcidrange
1 begincidchar <8140> 633 endcidchar`);
  const keys = cm.codes(Uint8Array.of(0x41, 0x81, 0x40, 0x20));
  check(keys.length === 3 && rawOf(keys[0]) === 0x41 && rawOf(keys[1]) === 0x8140 && bytesOf(keys[1]) === 2, `a CMap splits its codes by the code space: a one-byte 0x41, then a two-byte 0x8140 (got ${keys.map((k) => rawOf(k).toString(16)).join(" ")})`);
  check(cm.cid(keys[0]) === 231 + (0x41 - 0x20) && cm.cid(keys[1]) === 633 && cm.cid(keys[2]) === 231, `a CMap's CIDs: a range counts up from its first CID, a character is its own (got ${cm.cid(keys[0])}, ${cm.cid(keys[1])}, ${cm.cid(keys[2])})`);
  check(cm.cid(0x7f) === 0, "a code the CMap doesn't map has CID 0 (notdef)");
}

{
  // a predefined CMap served by the source (here from a string, as the browser fetches it): a Unicode CMap maps 0x0041 to CID 5, and its text is the character
  setCMapSource(async (name) => (name === "UniJIS-UTF16-H" ? "1 begincodespacerange <0000> <FFFF> endcodespacerange\n1 begincidrange <0041> <0042> 5 endcidrange" : null));
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <00410042> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /UniJIS-UTF16-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Test /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >> /DW 1000 >>",
      ],
    }),
  );
  check(page.texts.map((t) => t.text).join("") === "AB", `a predefined CMap's codes read as CIDs, and the Unicode CMap text is the character (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
  // a name no source gives: the font reads as before, its two-byte codes as Unicode (the UTF-16 rule)
  setCMapSource(async () => null);
  const none = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <00410042> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /UniJIS-UTF16-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Test /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >> /DW 1000 >>",
      ],
    }),
  );
  check(none.texts.map((t) => t.text).join("") === "AB", "with no CMap file, a UTF-16 font still reads its codes as characters");
}

{
  // the Japan1 table: a Unicode CMap that names a CID twice, once as the radical U+2F47 and once as 日 (U+65E5), gives 日
  const ucs2 = parseCMap("1 begincodespacerange <0000> <FFFF> endcodespacerange\n1 begincidrange <2F47> <2F47> 4000 endcidrange\n1 begincidrange <65E5> <65E5> 4000 endcidrange");
  const table = japan1Unicode([ucs2]);
  check(table.get(4000) === 0x65e5, `a CID with a radical and a plain ideograph takes the ideograph (got U+${table.get(4000)?.toString(16)})`);
}

{
  // a Japanese CID font with no ToUnicode reads its CIDs through the Japan1 table: CID 2 is an exclamation mark (Japan1's proportional ASCII)
  setCMapSource(async (name) => (name === "UniJIS-UCS2-H" ? "1 begincodespacerange <0000> <FFFF> endcodespacerange\n1 begincidrange <0021> <0021> 2 endcidrange" : null));
  const page = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <00020002> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Test /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >> /DW 1000 >>",
      ],
    }),
  );
  check(page.texts.map((t) => t.text).join("") === "!!", `an Identity-H Japan1 font reads each CID through the Japan1 table (got ${JSON.stringify(page.texts.map((t) => t.text))})`);
  setCMapSource(async () => null);
}

{
  // GB1: the GBK-EUC-H and UniGB-UCS2-H files in web/public/cmaps (the subsets the public sample uses), read from disk here
  const cmapDir = fileURLToPath(new URL("../../public/cmaps/", import.meta.url));
  setCMapSource(async (name) => {
    try {
      return readFileSync(join(cmapDir, name), "latin1");
    } catch {
      return null;
    }
  });
  // d6d0 is GBK for 中; the subset carries its CID and the GB1 table turns it back into the character. cec4 (文) has a CID in the subset but no Unicode entry, so it reads as nothing
  const gb = await firstPage(
    doc({
      resources: "/Font << /F1 5 0 R >>",
      content: "BT /F1 20 Tf 10 50 Td <d6d0> Tj ET",
      extra: [
        "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /GBK-EUC-H /DescendantFonts [6 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>",
      ],
    }),
  );
  check(gb.texts.map((t) => t.text).join("") === "\u4e2d", `a GBK-EUC-H font reads its CIDs through the GB1 table (got ${JSON.stringify(gb.texts.map((t) => t.text))})`);
  // an embedded CMap stream: its own ranges, and with usecmap the predefined CMap's code space and CIDs for the codes it leaves out
  const own = await embeddedCMap("1 begincodespacerange <00> <FF> endcodespacerange 1 begincidrange <41> <43> 10 endcidrange");
  check(!!own && own.codes(Uint8Array.of(0x41, 0x43)).map((k) => own.cid(k)).join(",") === "10,12", "an embedded CMap stream maps its codes to CIDs");
  const used = await embeddedCMap("/GBK-EUC-H usecmap 1 begincidrange <8140> <8140> 99 endcidrange");
  check(!!used && used.codes(Uint8Array.of(0x81, 0x40)).map((k) => used.cid(k)).join(",") === "99" && used.codes(Uint8Array.of(0xb4, 0xad)).map((k) => used.cid(k)).join(",") === "1328", "a usecmap stream takes its base CMap's codes and CIDs, and its own ranges first");
  check((await embeddedCMap("/Nope-H usecmap")) === null, "a usecmap stream naming a CMap Rodeo doesn't carry gives no CMap");
  setCMapSource(async () => null);
}

{
  // a function-based shading (type 1) is a grid of cells, each its colour at its centre: PostScript {0} gives (x, y, 0), so red runs with x and green with y.
  // Its Matrix takes the unit domain to the 100 point page, so the cells cover the clip.
  const fn = stream("/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1]", enc("{ 0 }"));
  const page = await firstPage(doc({ resources: "/Shading << /Sh1 5 0 R >>", content: "0 0 100 100 re W n /Sh1 sh", extra: ["<< /ShadingType 1 /ColorSpace /DeviceRGB /Domain [0 1 0 1] /Matrix [100 0 0 100 0 0] /Function 6 0 R >>", fn] }));
  const c = fillAt(page, 25.3, 75.3);
  check(page.paths.length === 32 * 32 && isColour(c, 0.25, 0.75, 0, 0.02), `a function-based shading is 32 by 32 cells, each its centre colour (got ${page.paths.length} paths, ${JSON.stringify(c)})`);
}

{
  // the current transform: a 2 x scale doubles the axis, so its 0 to 50 run is 0 to 100 on the page and the purple middle is at x 50
  const shade = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 50 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
  const page = await firstPage(doc({ page: "/MediaBox [0 0 200 100]", resources: "/Shading << /Sh1 5 0 R >>", content: "q 2 0 0 2 0 0 cm 0 0 100 50 re W n /Sh1 sh Q", extra: [shade] }));
  check(isColour(fillAt(page, 50, 25), 0.5, 0, 0.5) && fillAt(page, 120, 25) === null, `the shading follows the current transform (got ${JSON.stringify(fillAt(page, 50, 25))})`);
}

// ---- constant opacity: ExtGState /ca and /CA ----------------------------------------------------

{
  // /ca is the fill's opacity and /CA the stroke's; a later gs with only /CA keeps /ca, Q puts both back, and a form
  // drawn with Do inherits them
  const page = await firstPage(
    doc({
      resources: "/ExtGState << /A 5 0 R /B 6 0 R >> /Font << /F1 7 0 R >> /XObject << /X 8 0 R >>",
      content: "q /A gs 1 0 0 rg 0 0 1 RG 10 10 20 20 re B /B gs 40 10 20 20 re S BT /F1 10 Tf 0 0 Td (A) Tj ET /X Do Q 70 10 20 20 re f 100 10 20 20 re S",
      extra: ["<< /Type /ExtGState /ca 0.5 /CA 0.25 >>", "<< /Type /ExtGState /CA 0.75 >>", font("Helvetica"), stream("/Type /XObject /Subtype /Form /BBox [0 0 200 100]", enc("130 10 20 20 re f"))],
    }),
  );
  const [both, stroked, afterQ, strokedAfterQ] = page.paths.filter((p) => p.subpaths[0].points[0].x !== 130);
  const inForm = page.paths.find((p) => p.subpaths[0].points[0].x === 130);
  check(both?.fillOpacity === 0.5 && both?.strokeOpacity === 0.25, `a filled and stroked path takes /ca on its fill and /CA on its stroke (got ${both?.fillOpacity}, ${both?.strokeOpacity})`);
  check(stroked?.strokeOpacity === 0.75 && stroked?.fillOpacity === undefined, `a later gs with only /CA sets the stroke and keeps /ca for fills (got ${stroked?.strokeOpacity}, ${stroked?.fillOpacity})`);
  check(page.texts[0]?.opacity === 0.5, `filled text takes /ca (got ${page.texts[0]?.opacity})`);
  check(inForm?.fillOpacity === 0.5, `a form drawn under the gs inherits its /ca (got ${inForm?.fillOpacity})`);
  check(afterQ?.fillOpacity === undefined && strokedAfterQ?.strokeOpacity === undefined, "Q puts the page back to opaque");
  check(opacityPercent(undefined) === 100 && opacityPercent(0.5) === 50 && opacityPercent(0.333) === 33 && opacityPercent(2) === 100, "opacities become the drawing's percentages");
}

{
  // a picture drawn with Do under /ca 0.3 is 30% opaque; one drawn after Q is opaque
  const img = image("/Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray", new Uint8Array([128]));
  const page = await firstPage(onePage("q /A gs q 10 0 0 10 0 0 cm /Im1 Do Q Q q 10 0 0 10 20 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >> /ExtGState << /A 6 0 R >>", [img, enc("<< /ca 0.3 >>")]));
  check(page.pictures.length === 2 && page.pictures[0].opacity === 0.3 && page.pictures[1].opacity === undefined, `a picture under /ca 0.3 is 30% opaque and one after Q is opaque (got ${page.pictures.map((p) => p.opacity).join(", ")})`);
}

{
  // a shading painted with sh under /ca 0.4 is a see-through gradient fill
  const ext = `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 150 0] /Extend [true true] /Function ${RED_BLUE} >>`;
  const page = await firstPage(doc({ resources: "/Shading << /Sh1 5 0 R >> /ExtGState << /A 6 0 R >>", content: "/A gs 0 0 200 100 re W n /Sh1 sh", extra: [ext, "<< /ca 0.4 >>"] }));
  check(page.paths.length === 1 && !!page.paths[0].gradient && page.paths[0].fillOpacity === 0.4, `a shading under /ca 0.4 is a gradient fill 40% opaque (got ${page.paths[0]?.fillOpacity})`);
}

// ---- CCITT fax pictures (CCITTFaxDecode, Group 4 and Group 3, and the inline CCF name) ----------------

// libtiff's tiffcp streams for a 40 by 30 bitmap: Group 4, and Group 3 two-dimensional with fill bits. Their black runs
// are where (x − y) mod 9 is at least 4 (ghostscript and poppler render the same pixels; see pdfFax.check.ts).
const G4_HEX = "3666ccd99b39354db6db7b6db6dbdb6db6dedb6db6edb6db76db6db76db6db76db6db76db6db64d536db6dedb6db6f6db6db7b6db6dbb6db6ddb6db6ddb6db6ddb6db6ddb6db6d9354db6db7b6db6dbdb6db6dedb6db6edb6db76db6db76db6db76db6db76db6db64d536db6dedb6db6e0020020";
const G3_HEX = "0001d9d9d9d9d800011354db6db700019af67676766e00015b6db6dc00019abb3b3b3b30015b6db6e0018e76767677000136db6db80001c1d9d9d9da000136db6db0019aab3b3b3b3800015b6db6dc00019ad67676766380015b6db6d800019a9d9d9d9db00136db6db80001b9d9d9d9de000136db6db80001d9d9d9d9d800011354db6db700019af67676766e00015b6db6dc00019abb3b3b3b30015b6db6e0018e76767677000136db6db80001c1d9d9d9da000136db6db0019aab3b3b3b3800015b6db6dc";
const fromHex = (h: string): Uint8Array => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

{
  // each stream in a page where the picture is drawn 1:1
  const dictOf = (k: number, align: boolean): string => `<< /K ${k} /Columns 40 /Rows 30 /EncodedByteAlign ${align} /EndOfLine true /BlackIs1 false >>`;
  const pictures: [string, Uint8Array, string][] = [
    ["Group 4", fromHex(G4_HEX), dictOf(-1, false)],
    ["Group 3 two-dimensional with fill bits", fromHex(G3_HEX), dictOf(2, true)],
  ];
  for (const [name, data, dp] of pictures) {
    const page = await firstPage(onePage("q 40 0 0 30 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image(`/Width 40 /Height 30 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode /DecodeParms ${dp}`, data)]));
    const png = await pngOf(page.pictures[0]);
    let good = !!png && png.width === 40 && png.height === 30;
    for (let y = 0; good && y < 30; y++) for (let x = 0; x < 40; x++) {
      const black = (((x - y) % 9) + 9) % 9 >= 4;
      const ch = png!.colorType === 6 ? 4 : 3;
      if ((png!.px[(y * 40 + x) * ch] < 128) !== black) { good = false; break; }
    }
    check(page.pictures.length === 1 && page.pictures[0]?.mime === "image/png" && boxIs(page.pictures[0], 0, 0, 40, 30) && good, `a ${name} fax picture (CCITTFaxDecode) is read and its 40 by 30 pixels are the stream's`);
  }
}

{
  // an inline picture (BI … ID … EI) with the CCF name and its DecodeParms under DP, Group 4
  const data = fromHex(G4_HEX);
  const content = new Uint8Array([...enc("q 40 0 0 30 0 0 cm BI /W 40 /H 30 /BPC 1 /CS /G /F /CCF /DP << /K -1 /Columns 40 >> ID "), ...data, ...enc("\nEI Q")]);
  const page = await firstPage(onePage(content, "/XObject << >>"));
  check(page.pictures.length === 1 && page.skipped["pictures in other formats"] === undefined && boxIs(page.pictures[0], 0, 0, 40, 30), `an inline CCF picture is read (skipped ${JSON.stringify(page.skipped)})`);
}

// ---- JBIG2 pictures (JBIG2Decode, embedded segments, with a /JBIG2Globals stream) ----------------------

{
  // the Group 4 bitmap above as a JBIG2 page: a page information segment and an immediate generic region coded with
  // MMR (its data is the Group 4 stream); the picture names a JBIG2Globals stream, empty and Flate-compressed
  const be32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  const segment = (num: number, type: number, data: number[]): number[] => [...be32(num), type, 0x00, 0x01, ...be32(data.length), ...data];
  const g4 = Array.from(fromHex(G4_HEX));
  const page = [...be32(40), ...be32(30), ...be32(0), ...be32(0), 0x00, 0x00, 0x00];
  const region = [...be32(40), ...be32(30), ...be32(0), ...be32(0), 0x00, 0x01, ...g4];
  const data = new Uint8Array([...segment(0, 48, page), ...segment(1, 38, region)]);
  const globals = stream("/Filter /FlateDecode", deflateSync(new Uint8Array(0)));
  const pdf = onePage("q 40 0 0 30 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 40 /Height 30 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /JBIG2Decode /DecodeParms << /JBIG2Globals 6 0 R >>", data), globals]);
  const pg = await firstPage(pdf);
  const png = await pngOf(pg.pictures[0]);
  let good = !!png && png.width === 40 && png.height === 30;
  for (let y = 0; good && y < 30; y++) for (let x = 0; x < 40; x++) {
    const black = (((x - y) % 9) + 9) % 9 >= 4;
    const ch = png!.colorType === 6 ? 4 : 3;
    if ((png!.px[(y * 40 + x) * ch] < 128) !== black) { good = false; break; }
  }
  check(pg.pictures.length === 1 && pg.pictures[0]?.mime === "image/png" && boxIs(pg.pictures[0], 0, 0, 40, 30) && good, `a JBIG2 picture (JBIG2Decode, an MMR generic region, with a JBIG2Globals stream) is read and its 40 by 30 pixels are the page's (skipped ${JSON.stringify(pg.skipped)})`);
  // the same page as a stencil mask paints the fill colour where the bits are 0 (black)
  const sp = await firstPage(onePage("q 1 0 0 rg 40 0 0 30 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 40 /Height 30 /ImageMask true /Filter /JBIG2Decode", data)]));
  check(sp.pictures.length === 1 && sp.skipped["pictures in other formats"] === undefined, `a JBIG2 stencil mask is read (skipped ${JSON.stringify(sp.skipped)})`);
  // a refinement of the page with typical prediction (TPGRON), which Rodeo leaves out: the picture is read and counted
  const refine = [...be32(40), ...be32(30), ...be32(0), ...be32(0), 0x00, 0x03];
  const partly = new Uint8Array([...segment(0, 48, page), ...segment(1, 38, region), ...segment(2, 42, refine)]);
  const pp = await firstPage(onePage("q 40 0 0 30 0 0 cm /Im1 Do Q", "/XObject << /Im1 5 0 R >>", [image("/Width 40 /Height 30 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /JBIG2Decode", partly)]));
  check(pp.pictures.length === 1 && pp.skipped["pictures read in part (JBIG2 parts not decoded)"] === 1, `a JBIG2 picture with a part Rodeo doesn't decode is read and counted (skipped ${JSON.stringify(pp.skipped)})`);
}

// Real public files: PDF_SAMPLES=<folder> walks the folder and prints one row per PDF, what it reads, and anything refused.
const samples = process.env.PDF_SAMPLES;
if (samples) {
  // predefined CMaps come from web/public/cmaps, as the browser fetches them
  const cmapDir = fileURLToPath(new URL("../../public/cmaps/", import.meta.url));
  setCMapSource(async (name) => {
    try {
      return readFileSync(join(cmapDir, name), "latin1");
    } catch {
      return null;
    }
  });
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.toLowerCase().endsWith(".pdf") ? [join(d, e.name)] : []));
  for (const path of walk(samples).sort()) {
    const bytes = new Uint8Array(readFileSync(path));
    const version = /%PDF-(\d\.\d)/.exec(new TextDecoder().decode(bytes.subarray(0, 16)))?.[1] ?? "?";
    const name = relative(samples, path);
    try {
      const file = await openPdf(bytes);
      const page = await file.page(0);
      const enc = file.encryption ? `encrypted ${file.encryption.handler} restricted ${JSON.stringify(file.encryption.restricted)}` : "plain";
      const info = `title ${JSON.stringify(file.info.title)} xmp ${JSON.stringify(file.info.xmpTitle)} boxes ${JSON.stringify(page.printBoxes ?? null)} group ${JSON.stringify(page.group ?? null)}`;
      // the same page with shadings as bands: the paths before the gradients, and each gradient's stops
      const bands = await file.page(0, { gradients: false });
      const stops = page.paths.flatMap((q) => (q.gradient ? [q.gradient.stops.length] : []));
      const gradients = `gradients ${stops.length} stops ${JSON.stringify(stops)} paths as bands ${bands.paths.length} as gradients ${page.paths.length}`;
      console.log(`row ${name} v${version} ${enc} ${info} pages ${file.pages} paths ${page.paths.length} texts ${page.texts.length} pictures ${page.pictures.length} layers ${JSON.stringify(page.layers)} notes ${page.notes.length} skipped ${JSON.stringify(page.skipped)} ${gradients}`);
    } catch (err) {
      console.log(`row ${name} v${version} refused: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
