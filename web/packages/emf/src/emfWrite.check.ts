// Checks the EMF writer by reading its output back with the EMF reader. Run from web/:
//   npx tsx packages/emf/src/emfWrite.check.ts
// A page is built from PDF content text, written with pageEmf, and read with readEmf: a dashed stroke
// must come back with the same dash lengths (in points, within the writer's rounding to 0.01 mm).

import { readEmf } from "./read.ts";
import { decodePng } from "@rodeo.build/codecs";
import type { DrawnPage } from "@rodeo.build/pdf/write";
import { pageEmf } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

/** A one-page drawing of `content` (PDF content text) on a page of 200 by 100 points. */
function page(content: string): DrawnPage {
  return { width: 200, height: 100, content, states: new Map(), images: 0 };
}

{
  // a 2 point blue stroke with dashes 6 on, 3 off
  const out = readEmf(pageEmf(page("0 0 1 RG 2 w [6 3] 0 d 10 10 m 150 10 l S"), "dash").bytes);
  const p = out.paths[0];
  check(out.paths.length === 1 && !!p?.stroke, "a dashed stroke is read back as one stroked path");
  check(!!p && p.dashes.length === 2 && near(p.dashes[0], 6, 0.1) && near(p.dashes[1], -3, 0.1), `dashes 6 on, 3 off come back as written (got ${p?.dashes.join(",")})`);
  check(!!p && near(p.width, 2, 0.1), `the 2 point width comes back (got ${p?.width})`);
}

{
  // a solid stroke has no dash entries, so the pen is solid
  const out = readEmf(pageEmf(page("0 0 0 RG 1 w 10 10 m 150 10 l S"), "solid").bytes);
  check(out.paths[0]?.dashes.length === 0, "a solid stroke writes no dashes and reads back solid");
}

{
  // a 2 by 2 PNG (red, green / blue, see-through) drawn 100 by 50 points at (10, 20): one bitmap record, read back
  // as one picture in that box, its rows the right way up and its see-through pixel on white
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwwZGP6DCAYAP9IF+9wCo9QAAAAASUVORK5CYII=", "base64"));
  const drawn: DrawnPage = { ...page("q 100 0 0 50 10 20 cm /Im1 Do Q"), images: 1, pictures: new Map([["Im1", png]]) };
  const emf = pageEmf(drawn, "picture");
  check(emf.imagesLeftOut === 0, `a PNG picture is written, not left out (left out ${emf.imagesLeftOut})`);
  const out = readEmf(emf.bytes);
  const pic = out.pictures[0];
  check(out.pictures.length === 1, `the picture is read back (${out.pictures.length} pictures)`);
  check(!!pic && near(pic.x1 - pic.x0, 100, 0.05) && near(Math.abs(pic.y1 - pic.y0), 50, 0.05), `it fills 100 by 50 points (got ${pic && (pic.x1 - pic.x0).toFixed(2)} by ${pic && Math.abs(pic.y1 - pic.y0).toFixed(2)})`);
  check(!!pic && near(Math.min(pic.x0, pic.x1), 10, 0.05), `its left edge is at 10 points (got ${pic && Math.min(pic.x0, pic.x1).toFixed(2)})`);
  const px = pic ? decodePng(pic.bytes) : null;
  const at = (x: number, y: number): string => (px ? Array.from(px.rgba.subarray(4 * (y * px.width + x), 4 * (y * px.width + x) + 3)).join(",") : "");
  check(!!px && at(0, 0) === "255,0,0" && at(1, 0) === "0,255,0" && at(0, 1) === "0,0,255", `its top row is red, green and its bottom row starts blue (got ${at(0, 0)} ${at(1, 0)} ${at(0, 1)})`);
  check(!!px && at(1, 1) === "255,255,255", `its see-through pixel is on white (got ${at(1, 1)})`);
  // a picture the matrix turns a quarter is written as a PLGBLT (not left out), and read back redrawn at its angle on the
  // 100 by 50 box its corners make: the picture's top left (red) lands at the page's bottom left, its top right (green) at
  // the top left, its bottom left (blue) at the bottom right, and its see-through pixel (white) at the top right
  const turned = pageEmf({ ...drawn, content: "q 0 50 -100 0 110 20 cm /Im1 Do Q" }, "turned");
  check(turned.imagesLeftOut === 0, `a turned picture is written, not left out (left out ${turned.imagesLeftOut})`);
  const back = readEmf(turned.bytes);
  const tp = back.pictures[0];
  check(back.pictures.length === 1 && !back.skipped["rotated pictures"], `the reader draws the turned picture (${back.pictures.length} pictures, skipped ${JSON.stringify(back.skipped)})`);
  check(!!tp && near(Math.abs(tp.x1 - tp.x0), 100, 0.5) && near(Math.abs(tp.y1 - tp.y0), 50, 0.5) && near(Math.min(tp.x0, tp.x1), 10, 0.5), `it fills the 100 by 50 box from 10 points (got ${tp && [tp.x0, tp.y0, tp.x1, tp.y1].map((n) => n.toFixed(2)).join(" ")})`);
  const tpx = tp ? decodePng(tp.bytes) : null;
  const corner = (fx: number, fy: number): string => {
    if (!tpx) return "";
    const o = 4 * (Math.min(tpx.height - 1, Math.floor(fy * tpx.height)) * tpx.width + Math.min(tpx.width - 1, Math.floor(fx * tpx.width)));
    return Array.from(tpx.rgba.subarray(o, o + 3)).join(",");
  };
  const seen = [corner(0.05, 0.05), corner(0.95, 0.05), corner(0.05, 0.95), corner(0.95, 0.95)];
  check(seen.join(" ") === "0,255,0 255,255,255 255,0,0 0,0,255", `its corners are green, white, red and blue from the top left (got ${seen.join(" ")})`);
  // the record is laid out as Windows' EMRPLGBLT: 140 bytes of fields (with the source's transform at 64, an identity),
  // the usage at 92, the DIB's header at 140 and its bits after the 40-byte header
  const b = turned.bytes;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let r = 0;
  while (r + 8 <= b.length && v.getUint32(r, true) !== 79) r += Math.max(8, v.getUint32(r + 4, true));
  const size = r + 8 <= b.length ? v.getUint32(r + 4, true) : 0;
  check(
    size > 0 && v.getFloat32(r + 64, true) === 1 && v.getFloat32(r + 76, true) === 1 && v.getUint32(r + 92, true) === 0 && v.getUint32(r + 96, true) === 140 && v.getUint32(r + 100, true) === 40 && v.getUint32(r + 104, true) === 180 && size === 180 + v.getUint32(r + 108, true),
    `the PLGBLT has EMRPLGBLT's layout (size ${size}, DIB at ${v.getUint32(r + 96, true)}, bits at ${v.getUint32(r + 104, true)})`,
  );
}

{
  // a picture the matrix turns by a shear is also written, and read back on the axis box of its slanted corners
  const drawn: DrawnPage = { ...page("q 100 0 0 50 10 20 cm /Im1 Do Q"), images: 1, pictures: new Map([["Im1", Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwwZGP6DCAYAP9IF+9wCo9QAAAAASUVORK5CYII=", "base64"))]]) };
  const sheared = pageEmf({ ...drawn, content: "q 100 0 20 50 10 20 cm /Im1 Do Q" }, "sheared");
  const sp = readEmf(sheared.bytes);
  const spic = sp.pictures[0];
  check(sheared.imagesLeftOut === 0 && sp.pictures.length === 1 && !sp.skipped["rotated pictures"] && !!spic && near(Math.abs(spic.x1 - spic.x0), 120, 0.5) && near(Math.abs(spic.y1 - spic.y0), 50, 0.5), `a sheared picture is written as a PLGBLT and read back on its 120 by 50 box (got ${spic ? [spic.x0, spic.y0, spic.x1, spic.y1].map((n) => n.toFixed(2)).join(" ") : "none"}, skipped ${JSON.stringify(sp.skipped)})`);
}

{
  // a 16 by 8 JPEG (4:4:4, quality 100): red, green on top; blue, white below. The writer decodes it to pixels (the
  // reference values are a PIL decode of the same bytes, within a few levels), and a progressive JPEG is left out
  const jpeg = Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAAIABADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD+aP8A4aq/6kP/AMuj/wDB2v8AVD/i2X/6zY/89u//AC9n+1H/ABcM/wDWIf8A537/APIof6WH/DoL/q4b/wAxN/8AjMr/AJX/APimd/1ev/zm/wD+Pp/xV/8AFHv/AKyI/wDOSf8A5TT/2Q==", "base64"));
  const drawnJpeg: DrawnPage = { ...page("q 16 0 0 8 10 20 cm /Im1 Do Q"), images: 1, pictures: new Map([["Im1", jpeg]]) };
  const written = pageEmf(drawnJpeg, "jpeg");
  check(written.imagesLeftOut === 0, `a JPEG picture is written as pixels, not left out (left out ${written.imagesLeftOut})`);
  const got = readEmf(written.bytes).pictures[0];
  const gpx = got ? decodePng(got.bytes) : null;
  const pixel = (x: number, y: number): number[] => (gpx ? Array.from(gpx.rgba.subarray(4 * (y * gpx.width + x), 4 * (y * gpx.width + x) + 3)) : []);
  const close = (a: number[], b: number[]): boolean => a.length === 3 && a.every((v, k) => Math.abs(v - b[k]) <= 6);
  check(!!gpx && gpx.width === 16 && gpx.height === 8, `the picture reads back at its 16 by 8 pixels (${gpx?.width} by ${gpx?.height})`);
  check(close(pixel(0, 0), [254, 0, 0]) && close(pixel(15, 0), [0, 255, 1]) && close(pixel(0, 7), [0, 0, 254]) && close(pixel(15, 7), [255, 255, 255]), `its four quadrants are red, green, blue and white (got ${pixel(0, 0)} ${pixel(15, 0)} ${pixel(0, 7)} ${pixel(15, 7)})`);
  const progressive = Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wgARCAAIABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAkK/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/2gAMAwEAAhADEAAAAZo6WC/k/wD/xAAWEAEBAQAAAAAAAAAAAAAAAAAAFhf/2gAIAQEAAQUCqmQP/8QAIhEAAAUBCQAAAAAAAAAAAAAABAUUFRYTAwYHCBcjJDQ2/9oACAEDAQE/AcTTozzKMmtYmaQtyjWyHu42yNA8+TsiJYsYirvqk6Xi0K4mt//EACMRAAADBgcAAAAAAAAAAAAAAAYSFAIECBMVFgMHFyImMzT/2gAIAQIBAT8Bi/hcyKBunltganVG7VnJhg9zklsp/eIHqXLVY/UQ595isF//xAAaEAABBQEAAAAAAAAAAAAAAAAANDakpeTl/9oACAEBAAY/AkErOOGp6Z//xAAUEAEAAAAAAAAAAAAAAAAAAAAQ/9oACAEBAAE/ISU//9oADAMBAAIAAwAAABAH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxBhMVz2H//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8QENaoN5//xAAUEAEAAAAAAAAAAAAAAAAAAAAQ/9oACAEBAAE/EAK//9k=", "base64"));
  const written2 = pageEmf({ ...drawnJpeg, pictures: new Map([["Im1", progressive]]) }, "progressive");
  const got2 = readEmf(written2.bytes).pictures[0];
  const gpx2 = got2 ? decodePng(got2.bytes) : null;
  check(written2.imagesLeftOut === 0 && !!gpx2 && gpx2.width === 16 && gpx2.height === 8, `a progressive JPEG is written as its 16 by 8 pixels (left out ${written2.imagesLeftOut}, ${gpx2?.width} by ${gpx2?.height})`);
  // an arithmetic-coded frame (SOF9) is still one Rodeo doesn't decode: left out and counted
  const arithmetic = Uint8Array.from([0xff, 0xd8, 0xff, 0xc9, 0, 0x0b, 8, 0, 8, 0, 8, 1, 1, 0x11, 0, 0xff, 0xd9]);
  const refused = pageEmf({ ...drawnJpeg, pictures: new Map([["Im1", arithmetic]]) }, "arithmetic");
  check(refused.imagesLeftOut === 1, `an arithmetic-coded JPEG is left out and counted (${refused.imagesLeftOut})`);
}

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all built checks passed");
