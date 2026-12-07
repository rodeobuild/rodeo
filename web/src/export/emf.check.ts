// Checks the EMF writer by reading its output back with the EMF reader. Run from web/:
//   npx tsx src/export/emf.check.ts
// A page is built from PDF content text, written with pageEmf, and read with readEmf: a dashed stroke
// must come back with the same dash lengths (in points, within the writer's rounding to 0.01 mm).

import { readEmf } from "../import/emf.ts";
import { decodePng } from "../import/glbPng.ts";
import type { DrawnPage } from "./pdf.ts";
import { pageEmf } from "./emf.ts";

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
  // a JPEG, or a picture the matrix turns, is left out and counted
  const turned = pageEmf({ ...drawn, content: "q 0 50 -100 0 110 20 cm /Im1 Do Q" }, "turned");
  check(turned.imagesLeftOut === 1, `a turned picture is left out and counted (${turned.imagesLeftOut})`);
}

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all built checks passed");
