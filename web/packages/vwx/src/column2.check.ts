// Checks the Column2 reader and its solid (column2.ts). Run from web/:
//   npx tsx packages/vwx/src/column2.check.ts
// Built in, with no file: the sample's parameters written here make three blocks (base 600 x 600 x 250,
// shaft 500 x 500 x 2550, capital 600 x 600 x 200) whose signed volume, bounds and count of triangles are
// what that arithmetic gives: 7.995e8 mm3, x and y -300..300, z 0..3000, 36 triangles. The blocks are
// not joined, as the export's 36 triangles show.
// ROSETTA_DIR=<vwx-rosetta folder> also reads the case's own 2023 save and compares the solid with the
// Vectorworks STL export of the same object (signed volume, area, bounds, triangle count).

import { existsSync, readFileSync } from "node:fs";
import { Model } from "./model.ts";
import { column2Params, column2Solid, COLUMN2, type Column2Params } from "./column2.ts";
import { solidVolume } from "./simpleStair.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

function bounds(tris: ArrayLike<number>): { min: number[]; max: number[]; area: number } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    for (let k = 0; k < 9; k++) {
      min[k % 3] = Math.min(min[k % 3], tris[i + k]);
      max[k % 3] = Math.max(max[k % 3], tris[i + k]);
    }
    const u = [tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2]];
    const w = [tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]];
    area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
  }
  return { min, max, area };
}

const sample: Column2Params = {
  overallHeight: 3000,
  shaftWidth: 500,
  shaftDepth: 500,
  base: { width: 600, depth: 600, height: 250 },
  capital: { width: 600, depth: 600, height: 200 },
};
const solid = column2Solid(sample);
check(solid !== null && solid.length === 36 * 9, "the sample column makes three blocks, 36 triangles");
if (solid) {
  const b = bounds(solid);
  check(near(solidVolume(solid), 7.995e8, 1), `signed volume is 600^2 x 250 + 500^2 x 2550 + 600^2 x 200 = 7.995e8 (${solidVolume(solid).toExponential(4)})`);
  check(b.min.every((v, k) => near(v, [-300, -300, 0][k], 1e-3)) && b.max.every((v, k) => near(v, [300, 300, 3000][k], 1e-3)), "bounds are x and y -300..300, z 0..3000");
}
// the three blocks are not joined, so their area counts the faces they share (the shaft's bottom and top
// and the base's top and the capital's bottom under them)
if (solid) {
  const expected = 2 * 600 * 600 + 4 * 600 * 250 + 2 * 500 * 500 + 4 * 500 * 2550 + 2 * 600 * 600 + 4 * 600 * 200;
  check(near(bounds(solid).area, expected, 1), `total area of the three unjoined blocks is ${expected} mm2 (${bounds(solid).area})`);
}

// the parameters: names read by field, and a round shaft is not drawn
const fields = [
  { name: "OA Height", kind: "dimension", value: 3000 },
  { name: "Shaft Width", kind: "dimension", value: 500 },
  { name: "Shaft Depth", kind: "dimension", value: 500 },
  { name: "ShaftType", kind: "choice", value: "Rectangular" },
  { name: "Use Base", kind: "boolean", value: true },
  { name: "BaseType", kind: "choice", value: "Rectangular" },
  { name: "Base Width", kind: "dimension", value: 600 },
  { name: "Base Depth", kind: "dimension", value: 600 },
  { name: "Base Height", kind: "dimension", value: 250 },
  { name: "Use Capital", kind: "boolean", value: true },
  { name: "CapitalType", kind: "choice", value: "Rectangular" },
  { name: "Capital Width", kind: "dimension", value: 600 },
  { name: "Capital Depth", kind: "dimension", value: 600 },
  { name: "Capital Height", kind: "dimension", value: 200 },
] as const;
const read = column2Params(fields);
check(read !== null && read.shaftWidth === 500 && read.base?.height === 250 && read.capital?.height === 200, "the sample's fields read by name into a column");
check(column2Params(fields.map((f) => (f.name === "ShaftType" ? { ...f, value: "Round" } : f))) === null, "a round shaft is refused (null)");
check(column2Solid({ ...sample, overallHeight: 400 }) === null, "a column shorter than its base and capital makes no solid (null)");

const rosetta = process.env.ROSETTA_DIR;
if (!rosetta) console.log("skip Rosetta comparison: set ROSETTA_DIR to a checkout of github.com/lkraider/vwx-rosetta");
else {
  const dir = `${rosetta}/files/building.column.free`;
  const vwx = `${dir}/building.column.free.v2023.vwx`;
  const stl = `${dir}/building.column.free.stl`;
  if (!existsSync(vwx) || !existsSync(stl)) console.log(`skip building.column.free: ${dir} lacks the .vwx or the STL export`);
  else {
    const m = new Model(new Uint8Array(readFileSync(vwx)), "building.column.free.v2023.vwx");
    const plugin = m.recs.find((r) => r.type === 86 && m.pluginName(r) === COLUMN2);
    check(plugin !== undefined, "the case's save holds a Column2 plug-in object");
    const rec = plugin ? m.recordsOf(plugin).find((x) => x.parametric) : undefined;
    const p = rec ? column2Params(rec.fields) : null;
    check(p !== null, "the save's Column2 parameters read into a column");
    const made = p ? column2Solid(p) : null;
    check(made !== null, "the save's parameters make a solid");
    const b = readFileSync(stl);
    const n = b.readUInt32LE(80);
    const ex = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) ex[i * 9 + k] = b.readFloatLE(84 + i * 50 + 12 + k * 4);
    const se = bounds(ex);
    if (made) {
      const sm = bounds(made);
      check(made.length / 9 === n, `triangle count matches the STL export (${n})`);
      check(near(solidVolume(made), solidVolume(ex), 1e3), `signed volume matches the STL export (${solidVolume(made).toExponential(4)})`);
      // the export keeps the three blocks apart too (36 triangles, the shaft's ends included), so its area is the same sum
      check(near(sm.area, se.area, 1e3), `area matches the STL export (${sm.area} vs ${se.area})`);
      check(sm.min.every((v, k) => near(v, se.min[k], 1e-2)) && sm.max.every((v, k) => near(v, se.max[k], 1e-2)), "bounds match the STL export");
    }
  }
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exit(failures ? 1 : 0);
