// Checks the meshing of DWG and DXF solids under Node. Run from web/:
//   npx tsx packages/acis/src/solids.check.ts
// A DXF drawing is built with a block holding a box solid (SAT text, acis.fixture.ts) inserted twice,
// once plainly and once mirrored, beside a solid with no data and a region whose data does not read.
// The box is meshed once for both inserts as one symbol placed twice, each placed box holds 8 (its volume),
// facing out once a mirrored placement turns its triangles round, and the other two are counted as skipped.
// A solid placed once is a mesh. With DWG_SAMPLES set to the folder of public DWG files, every file with
// solids, regions or bodies is read and meshed as the import does it, and each one must mesh.
// dxfSolidSymbols.check.ts (src/import) places the symbols in a drawing and checks them in 3D.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { boxText, placed } from "./acis.fixture.ts";
import { parseDwg } from "@rodeo.build/dwg/read";
import { ACIS_TYPES, parseDxf, placeFlat } from "@rodeo.build/dxf/read";
import { loadOcct, type Occt } from "@rodeo.build/brep";
import { meshSolids } from "./solids.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** DXF text from code, value pairs. */
const dxf = (...pairs: (string | number)[]): string => {
  const lines: string[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) lines.push(String(pairs[i]), String(pairs[i + 1]));
  return `${lines.join("\n")}\n`;
};

/** The signed volume closed triangles (9 numbers each) hold: positive when they face out. */
function volumeOf(t: ArrayLike<number>): number {
  let v = 0;
  for (let k = 0; k + 8 < t.length; k += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from({ length: 9 }, (_, i) => t[k + i]);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

/** The middle of the box round the points. */
function middleOf(t: ArrayLike<number>): number[] {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) {
    box[i % 3] = Math.min(box[i % 3], t[i]);
    box[3 + (i % 3)] = Math.max(box[3 + (i % 3)], t[i]);
  }
  return [0, 1, 2].map((k) => (box[k] + box[k + 3]) / 2);
}

/** The determinant of a transform's turning part (DxfSolid.m3): below 0 when it mirrors. */
const det3 = (m: readonly number[]): number => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);

const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 1e-4);

const occt = await loadOcct();
let reads = 0;
/** OpenCascade, counting the STEP files it is given. */
const counted = new Proxy(occt, {
  get(target, key) {
    if (key !== "ReadStepFile") return Reflect.get(target, key);
    return (...args: Parameters<Occt["ReadStepFile"]>) => {
      reads++;
      return target.ReadStepFile(...args);
    };
  },
});

{
  const sat = boxText(700).split("\n").filter((line) => line !== "");
  const text = dxf(
    0, "SECTION", 2, "BLOCKS",
    0, "BLOCK", 8, 0, 2, "BOX", 70, 0, 10, 0, 20, 0, 30, 0,
    0, "3DSOLID", 5, "1A", 8, "PARTS", 62, 3, 100, "AcDbModelerGeometry", 70, 1, ...sat.flatMap((line) => [1, line]),
    0, "ENDBLK",
    0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES",
    0, "INSERT", 8, 0, 2, "BOX", 10, 100, 20, 0, 30, 0,
    0, "INSERT", 8, 0, 2, "BOX", 10, 0, 20, 100, 30, 0, 41, -1,
    0, "3DSOLID", 5, "2A", 8, "PARTS", 100, "AcDbModelerGeometry", 70, 1,
    0, "REGION", 5, "2B", 8, "PARTS", 100, "AcDbModelerGeometry", 70, 1, 1, "400 0 1 0", 1, "nothing to read",
    0, "ENDSEC",
    0, "EOF",
  );
  const d = parseDxf(text);
  check(d.solids.length === 3 && d.skipped["3DSOLID"] === 1, `the walk gathers the solids with data, and counts the one without (${d.solids.length}, ${JSON.stringify(d.skipped)})`);
  check(d.solids[0]?.data === d.solids[1]?.data, "both inserts of the block's solid share its data");
  const m = await meshSolids(d, () => Promise.resolve(counted));
  const symbol = m.solidSymbols?.[0];
  check(m.solids.length === 0 && m.meshes.length === 0 && m.solidSymbols?.length === 1 && symbol?.places.length === 2, `the box is one symbol placed by both inserts (${m.solidSymbols?.length} symbols, ${m.meshes.length} meshes)`);
  check(reads === 1, `the box is meshed once, and the region, with no body, not at all (${reads} STEP files read)`);
  check(m.skipped.REGION === 1 && m.skipped["3DSOLID"] === 1, `a region that does not read is skipped (${JSON.stringify(m.skipped)})`);
  if (symbol?.places.length === 2) {
    const at = placed([0, 0, 0]);
    const [plain, mirrored] = symbol.places.map((m3) => placeFlat(m3, symbol.triangles));
    check(symbol.triangles.length === 12 * 9 && symbol.layer === "PARTS" && symbol.type === "3DSOLID", `the box is 12 triangles on its layer (${symbol.triangles.length / 9} on ${symbol.layer})`);
    check(Math.abs(volumeOf(symbol.triangles) - 8) < 1e-3, `the box holds 8 in its own frame, facing out (${volumeOf(symbol.triangles)})`);
    check(Math.abs(volumeOf(plain) - 8) < 1e-3 && det3(symbol.places[0]) > 0, `the plain box holds 8, facing out (${volumeOf(plain)})`);
    check(Math.abs(volumeOf(mirrored) + 8) < 1e-3 && det3(symbol.places[1]) < 0, `the mirrored placement mirrors, for the 3D view to turn its triangles round (${volumeOf(mirrored)})`);
    check(near(middleOf(plain), [at[0] + 100, at[1], at[2]]), `the plain box is where its insert puts it (${middleOf(plain)})`);
    check(near(middleOf(mirrored), [-at[0], at[1] + 100, at[2]]), `the mirrored box is mirrored in x (${middleOf(mirrored)})`);
  }
  // a solid placed once is a mesh, its triangles placed and facing out
  {
    const sat = boxText(700).split("\n").filter((line) => line !== "");
    const text = dxf(
      0, "SECTION", 2, "BLOCKS",
      0, "BLOCK", 8, 0, 2, "BOX", 70, 0, 10, 0, 20, 0, 30, 0,
      0, "3DSOLID", 5, "1A", 8, "PARTS", 62, 3, 100, "AcDbModelerGeometry", 70, 1, ...sat.flatMap((line) => [1, line]),
      0, "ENDBLK",
      0, "ENDSEC",
      0, "SECTION", 2, "ENTITIES",
      0, "INSERT", 8, 0, 2, "BOX", 10, 0, 20, 100, 30, 0, 41, -1,
      0, "ENDSEC",
      0, "EOF",
    );
    const once = await meshSolids(parseDxf(text), () => Promise.resolve(occt));
    const mesh = once.meshes[0];
    const faces = mesh?.faces.flat() ?? [];
    check(once.meshes.length === 1 && !once.solidSymbols?.length && Math.abs(volumeOf(faces) - 8) < 1e-3, `a box inserted once, mirrored, is a mesh holding 8, facing out (${volumeOf(faces)})`);
  }
  // budgets of 30 triangles, a box being 12, inserted five times: held, the symbol counts once and all five are placed;
  // drawn in 3D, it counts five times, so all five are skipped and not meshed; a budget of none meshes nothing
  {
    const sat = boxText(700).split("\n").filter((line) => line !== "");
    const inserts: (string | number)[] = [];
    for (const k of [0, 1, 2, 3, 4]) inserts.push(0, "INSERT", 8, 0, 2, "BOX", 10, k * 200, 20, 0, 30, 0);
    const text = dxf(
      0, "SECTION", 2, "BLOCKS",
      0, "BLOCK", 8, 0, 2, "BOX", 70, 0, 10, 0, 20, 0, 30, 0,
      0, "3DSOLID", 5, "1A", 8, "PARTS", 62, 3, 100, "AcDbModelerGeometry", 70, 1, ...sat.flatMap((line) => [1, line]),
      0, "ENDBLK",
      0, "ENDSEC",
      0, "SECTION", 2, "ENTITIES",
      ...inserts,
      0, "ENDSEC",
      0, "EOF",
    );
    const capped = await meshSolids(parseDxf(text), () => Promise.resolve(counted), undefined, 30);
    check(capped.solidSymbols?.[0]?.places.length === 5 && !capped.skipped["3DSOLID"], `a budget of 30 held triangles keeps the box's five inserts as one symbol (${JSON.stringify(capped.skipped)})`);
    const before = reads;
    const drawn = await meshSolids(parseDxf(text), () => Promise.resolve(counted), undefined, undefined, 30);
    check(!drawn.solidSymbols?.length && drawn.skipped["3DSOLID"] === 5 && reads === before + 1, `a 3D budget of 30 skips all five, 60 drawn (${JSON.stringify(drawn.skipped)})`);
    const none = await meshSolids(parseDxf(text), () => Promise.resolve(counted), undefined, 0);
    check(none.meshes.length === 0 && !none.solidSymbols?.length && none.skipped["3DSOLID"] === 5 && reads === before + 1, `a budget of none meshes nothing (${JSON.stringify(none.skipped)})`);
  }
  const none = parseDxf(dxf(0, "SECTION", 2, "ENTITIES", 0, "LINE", 8, 0, 10, 0, 20, 0, 11, 1, 21, 0, 0, "ENDSEC", 0, "EOF"));
  const same = await meshSolids(none, () => Promise.reject(new Error("OpenCascade should not load")));
  check(same === none, "a drawing with no solids is given back as it is, with no OpenCascade");
}

const samples = process.env.DWG_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.dwg$/i.test(n)) files.push(p);
    }
  };
  walk(samples);
  let total = 0;
  for (const path of files) {
    let d;
    try {
      d = parseDwg(new Uint8Array(readFileSync(path)));
    } catch {
      continue; // files from before R13 and the like, which dwg.check.ts covers
    }
    if (d.solids.length === 0) continue;
    const name = path.slice(samples.length + 1);
    const t0 = performance.now();
    const m = await meshSolids(d, () => Promise.resolve(occt));
    const ms = performance.now() - t0;
    const lost = [...ACIS_TYPES].reduce((n, type) => n + (m.skipped[type] ?? 0) - (d.skipped[type] ?? 0), 0);
    const triangles = m.meshes.slice(d.meshes.length).reduce((n, mesh) => n + mesh.faces.length, 0);
    const symbols = m.solidSymbols ?? [];
    const instances = symbols.reduce((n, x) => n + x.places.length, 0);
    const held = triangles + symbols.reduce((n, x) => n + x.triangles.length / 9, 0);
    total += d.solids.length;
    check(lost === 0 && m.meshes.length - d.meshes.length + instances === d.solids.length, `${name}: all ${d.solids.length} solids, regions, bodies and surfaces mesh (${held} triangles held, ${symbols.length} symbols placed ${instances} times, ${lost} skipped, ${Math.round(ms)} ms)`);
  }
  check(total > 0, `${total} solids, regions and bodies of the sample files meshed`);
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
