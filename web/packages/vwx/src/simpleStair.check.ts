// Checks the Simple Stair reader and its solid (simpleStair.ts). Run from web/:
//   npx tsx packages/vwx/src/simpleStair.check.ts
// Built in, with no file: the parameters of the case building.stair.simple written here, the solid they
// make must be outward-wound, have the bounds, volume and area that its arithmetic gives (the
// sample's stepped block: 280 x 175 x 120 x 900 mm3), and a configuration or size it does not draw is
// refused with null.
// ROSETTA_DIR=<vwx-rosetta folder> also reads the case's own 2023 save: the Simple Stair record's
// fields, the solid from them, compared with Vectorworks' binary STL export of the same object (its
// triangle area, signed volume and bounds).

import { readFileSync, existsSync } from "node:fs";
import { Model } from "./model.ts";
import { simpleStairParams, simpleStairSolid, solidVolume, SIMPLE_STAIR, type SimpleStairParams } from "./simpleStair.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

/** the bounds, total area, and whether every directed edge has its reverse (a closed solid) */
function summary(tris: ArrayLike<number>): { min: number[]; max: number[]; area: number; closed: boolean } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  const edges = new Map<string, number>();
  const key = (i: number): string => [0, 1, 2].map((k) => Math.round(tris[i + k] * 100) / 100).join(",");
  for (let i = 0; i + 8 < tris.length; i += 9) {
    for (let k = 0; k < 9; k++) {
      const c = k % 3;
      min[c] = Math.min(min[c], tris[i + k]);
      max[c] = Math.max(max[c], tris[i + k]);
    }
    const u = [tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2]];
    const w = [tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    area += Math.hypot(n[0], n[1], n[2]) / 2;
    const corners = [i, i + 3, i + 6];
    for (let j = 0; j < 3; j++) {
      const e = `${key(corners[j])}|${key(corners[(j + 1) % 3])}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  let closed = true;
  for (const e of edges.keys()) {
    const [a, b] = e.split("|");
    if (!edges.has(`${b}|${a}`)) closed = false;
  }
  return { min, max, area, closed };
}

// ---- built in: the sample's parameters -----------------------------------------------------------
const sample: SimpleStairParams = { width: 900, floorHeight: 2800, tread: 280, risers: 16, maxRiser: 180, config: "Straight" };
const solid = simpleStairSolid(sample);
check(solid !== null, "straight flight of the sample's sizes makes a solid");
if (solid) {
  const s = summary(solid);
  // the side faces are cut per step, so their shared vertical edges meet at T-junctions: the solid is
  // not watertight edge for edge, and the closedness of the export is only printed for comparison
  console.log(`info  this solid: ${(solid.length / 9)} triangles, edges closed=${s.closed}`);
  check(near(solidVolume(solid), 5.292e9, 1), `signed volume is 280 x 175 x 120 x 900 = 5.292e9 (${solidVolume(solid).toExponential(4)})`);
  check(s.min.every((v, k) => near(v, [0, -900, 0][k], 1e-3)) && s.max.every((v, k) => near(v, [4200, 0, 2625][k], 1e-3)), "bounds are x 0..4200, y -900..0, z 0..2625");
  check(near(s.area, 24045000, 1), `total area is 24045000 mm2 (${s.area})`);
}

// the parameters are read from the record's fields, by name, and a missing or odd one refuses
const fields = [
  { name: "Width", kind: "dimension", value: 900 },
  { name: "Flr Flr Height", kind: "dimension", value: 2800 },
  { name: "Tread", kind: "dimension", value: 280 },
  { name: "Max Riser", kind: "dimension", value: 180 },
  { name: "Config", kind: "text", value: "Straight" },
  { name: "NumTreads", kind: "text", value: "16_" },
] as const;
const read = simpleStairParams(fields);
check(read !== null && read.risers === 16 && read.width === 900 && read.floorHeight === 2800, "NumTreads \"16_\" reads as 16 risers, and the sizes by name");
check(simpleStairParams(fields.slice(0, 4)) === null, "a record missing Config and NumTreads is refused (null)");
check(simpleStairSolid({ ...sample, config: "Curved" }) === null, "a curved configuration makes no solid here (null)");
check(simpleStairSolid({ ...sample, risers: 1 }) === null, "a flight of one riser makes no solid (null)");

// ---- the case's own file, when ROSETTA_DIR names the corpus -------------------------------------
const rosetta = process.env.ROSETTA_DIR;
if (!rosetta) console.log("skip Rosetta comparison: set ROSETTA_DIR to a checkout of github.com/lkraider/vwx-rosetta");
else {
  const dir = `${rosetta}/files/building.stair.simple`;
  const vwx = `${dir}/building.stair.simple.v2023.vwx`;
  const stl = `${dir}/building.stair.simple.stl`;
  if (!existsSync(vwx) || !existsSync(stl)) console.log(`skip building.stair.simple: ${dir} lacks the .vwx or the STL export`);
  else {
    const m = new Model(new Uint8Array(readFileSync(vwx)), "building.stair.simple.v2023.vwx");
    const plugin = m.recs.find((r) => r.type === 86 && m.pluginName(r) === SIMPLE_STAIR);
    check(plugin !== undefined, "the case's save holds a Simple Stair plug-in object");
    const rec = plugin ? m.recordsOf(plugin).find((x) => x.parametric) : undefined;
    const p = rec ? simpleStairParams(rec.fields) : null;
    check(p !== null, "the save's Simple Stair parameters read into a flight");
    const made = p ? simpleStairSolid(p) : null;
    check(made !== null, "the save's parameters make a solid");
    // the STL export: binary, 50 bytes a triangle after an 84-byte header
    const b = readFileSync(stl);
    const n = b.readUInt32LE(80);
    const ex = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) ex[i * 9 + k] = b.readFloatLE(84 + i * 50 + 12 + k * 4);
    const se = summary(ex);
    if (made) {
      const sm = summary(made);
      check(near(solidVolume(made), solidVolume(ex), 1e3), `signed volume matches the STL export (${solidVolume(made).toExponential(4)} vs ${solidVolume(ex).toExponential(4)})`);
      check(near(sm.area, se.area, 1e3), `area matches the STL export (${sm.area} vs ${se.area})`);
      check(sm.min.every((v, k) => near(v, se.min[k], 1e-2)) && sm.max.every((v, k) => near(v, se.max[k], 1e-2)), "bounds match the STL export");
      console.log(`info  STL export: ${n} triangles, closed=${se.closed}; this solid: closed=${sm.closed}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exit(failures ? 1 : 0);
