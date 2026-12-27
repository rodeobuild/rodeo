// Checks that an SVG whose viewBox is smaller than its viewport in one direction is placed as a viewer places it: the
// preserveAspectRatio alignment (xMidYMid by default) centres the viewBox in the viewport, so the drawing's corner is the
// viewport's. A 300 mm by 100 mm viewport showing a 200 by 100 viewBox puts its content at 50 to 250 mm across; the same
// file with xMinYMin at 0 to 200 mm, and the matching aspect ratio is unchanged. Read with parseSvgReport (the TypeScript
// reader; svgWasm.check.ts compares the module with it). Run from web/:
//   npx tsx packages/svg/src/svgViewportAlign.check.ts </dev/null

import { parseSvgReport } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The x range, in drawing millimetres, of the points the drawing's entities hold. */
function xRange(svg: string): [number, number] {
  const xs: number[] = [];
  for (const e of parseSvgReport(svg).drawing.entities) {
    const s = e.shape as unknown as { rings?: { x: number }[][]; a?: { x: number }; b?: { x: number }; points?: { x: number }[] };
    for (const p of [s.a, s.b, ...(s.points ?? []), ...(s.rings ?? []).flat()]) if (p) xs.push(p.x);
  }
  return [Math.min(...xs), Math.max(...xs)];
}

const RECT = '<rect x="0" y="0" width="200" height="100"/>';
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

const centred = xRange(`<svg xmlns="http://www.w3.org/2000/svg" width="300mm" height="100mm" viewBox="0 0 200 100">${RECT}</svg>`);
check(near(centred[0], 50) && near(centred[1], 250), `a 200-wide viewBox in a 300 mm viewport is centred (50 to 250, got ${centred.join(" to ")})`);

const corner = xRange(`<svg xmlns="http://www.w3.org/2000/svg" width="300mm" height="100mm" viewBox="0 0 200 100" preserveAspectRatio="xMinYMid meet">${RECT}</svg>`);
check(near(corner[0], 0) && near(corner[1], 200), `xMinYMid puts it at the left (0 to 200, got ${corner.join(" to ")})`);

const same = xRange(`<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">${RECT}</svg>`);
check(near(same[0], 0) && near(same[1], 200), `a viewport of the viewBox's own shape is unchanged (0 to 200, got ${same.join(" to ")})`);

console.log(failures === 0 ? "all SVG viewport alignment checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
