// Checks the EMF writer by reading its output back with the EMF reader. Run from web/:
//   npx tsx src/export/emf.check.ts
// A page is built from PDF content text, written with pageEmf, and read with readEmf: a dashed stroke
// must come back with the same dash lengths (in points, within the writer's rounding to 0.01 mm).

import { readEmf } from "../import/emf.ts";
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

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all built checks passed");
