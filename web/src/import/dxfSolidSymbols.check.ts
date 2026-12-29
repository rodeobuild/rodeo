// Checks that a block's solid placed by many inserts comes in as one symbol, meshed once. Run from web/:
//   npx tsx src/import/dxfSolidSymbols.check.ts
// A DXF drawing is built by hand: a block holding a box solid (SAT text, acis.fixture.ts) in a MINSERT array of 3 by 2
// and inserted once more mirrored, a block holding a cylinder on layer 0 inserted twice on layer A and once on B, and
// the same cylinder once at the top level. It is read in read.ts (one data array for every insert) and in dxf.wasm (a
// copy for each), meshed by meshSolids and placed in a blank drawing by the converter's placeDxf, which places
// symbols through dxfSolidSymbols.ts as the editor's import does. The box is one symbol with seven instances, the
// cylinder a symbol on A with two and a mesh on B and on its own layer, each solid meshed once; in 3D every box is
// where its insert puts it, holding 8 facing out (the mirrored one too); the two budgets simplify what goes over them, and
// skip what can't be made small enough.

import { readFileSync } from "node:fs";
import { boxText, cylinderText, placed as satPlaced } from "@rodeo.build/acis/acis.fixture";
import { instanceMatrix, meshSolids } from "@rodeo.build/acis/solids";
import { parseDxfWasm } from "@rodeo.build/dxf";
import { parseDxf, placeFlat, type DxfDrawing } from "@rodeo.build/dxf/read";
import { wasm as dxfWasm } from "@rodeo.build/dxf/wasm";
import { loadOcct, type Occt } from "@rodeo.build/brep";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { REPEAT_BUDGET, repeatTriangles } from "@rodeo.build/vwx/repeat";
import { placeDxf } from "../convert/place.ts";
import { flatTriangles } from "./dxfSolidSymbols.ts";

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
const satPairs = (text: string): (string | number)[] => text.split("\n").filter((line) => line !== "").flatMap((line) => [1, line]);
const solid = (handle: string, layer: string, sat: string, color?: number): (string | number)[] => [
  0, "3DSOLID", 5, handle, 8, layer, ...(color !== undefined ? [62, color] : []), 100, "AcDbModelerGeometry", 70, 1, ...satPairs(sat),
];

const box = boxText(700);
const cylinder = cylinderText(700);
const text = dxf(
  0, "SECTION", 2, "BLOCKS",
  0, "BLOCK", 8, 0, 2, "BOX", 70, 0, 10, 0, 20, 0, 30, 0,
  ...solid("1A", "PARTS", box, 3),
  0, "ENDBLK",
  0, "BLOCK", 8, 0, 2, "PEG", 70, 0, 10, 0, 20, 0, 30, 0,
  ...solid("1B", "0", cylinder),
  0, "ENDBLK",
  0, "ENDSEC",
  0, "SECTION", 2, "ENTITIES",
  // a MINSERT array: 3 columns 50 apart, 2 rows 40 apart
  0, "INSERT", 8, 0, 2, "BOX", 10, 0, 20, 0, 30, 0, 70, 3, 71, 2, 44, 50, 45, 40,
  0, "INSERT", 8, 0, 2, "BOX", 10, 300, 20, 0, 30, 0, 41, -1,
  0, "INSERT", 8, "A", 2, "PEG", 10, 0, 20, 200, 30, 0,
  0, "INSERT", 8, "A", 2, "PEG", 10, 50, 20, 200, 30, 0,
  0, "INSERT", 8, "B", 2, "PEG", 10, 100, 20, 200, 30, 0,
  ...solid("2A", "PARTS", cylinder),
  0, "ENDSEC",
  0, "EOF",
);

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

/** The signed volume closed triangles hold: positive when they face out. */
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
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) {
    b[i % 3] = Math.min(b[i % 3], t[i]);
    b[3 + (i % 3)] = Math.max(b[3 + (i % 3)], t[i]);
  }
  return [0, 1, 2].map((k) => (b[k] + b[k + 3]) / 2);
}
const near = (a: readonly number[], b: readonly number[], tolerance = 1e-3): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < tolerance);

// the rule the 3D view thins a part placed many times by, which the budget counts symbols' 3D with
check(repeatTriangles(12, 7) === 84 && repeatTriangles(5000, 1) === 5000, "a part placed a few times is drawn whole, each time");
check(repeatTriangles(10_000, 1000) === REPEAT_BUDGET, `one placed past the repeat budget takes it, simplified (${repeatTriangles(10_000, 1000)})`);
check(repeatTriangles(100, 1_000_000) === 48 * 1_000_000, "one placed a million times keeps 48 triangles a copy");

// an instance's matrix puts a point where the insert's transform does, in millimetres
{
  const m3 = [0, -2, 0, 5, 2, 0, 0, 6, 0, 0, 2, 7];
  const p = [1, 2, 3];
  const m = instanceMatrix(m3, 10);
  // the symbol's own points are in millimetres too
  const q = p.map((v) => v * 10);
  const viaInstance = [0, 1, 2].map((k) => q[0] * m[k] + q[1] * m[3 + k] + q[2] * m[6 + k] + m[9 + k]);
  const viaInsert = placeFlat(m3, p.map((v) => v)).map((v) => v * 10);
  check(near(viaInstance, viaInsert), `an instance's matrix places as the insert does (${viaInstance} against ${viaInsert})`);
  const flat = flatTriangles(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1), 2);
  check(flat.starts.join() === "0,9,18" && flat.xyz[3] === 2, "triangles held flat, scaled, one face each");
}

const readers: [string, () => DxfDrawing][] = [["read.ts", () => parseDxf(text)]];
await dxfWasm.use(readFileSync(new URL("../../packages/dxf/dxf.wasm", import.meta.url)));
readers.push(["dxf.wasm", () => parseDxfWasm(text) as DxfDrawing]);
for (const [route, read] of readers) {
  const d = read();
  const sameArray = d.solids.slice(0, 7).every((s) => s.data === d.solids[0].data);
  check(d.solids.length === 11, `${route}: the walk gathers every insert's solid (${d.solids.length})`);
  console.log(`     ${route} gives ${sameArray ? "one array for every insert's box" : "a copy of the box's data for each insert"}`);
  reads = 0;
  const m = await meshSolids(d, () => Promise.resolve(counted));
  check(reads === 2, `${route}: the box and the cylinder are meshed once each, whichever layer and insert (${reads} STEP files read)`);
  const symbols = m.solidSymbols ?? [];
  check(m.solids.length === 0 && symbols.length === 2 && m.meshes.length === 2, `${route}: two symbols and two meshes (${symbols.length}, ${m.meshes.length})`);
  const [boxes, pegs] = symbols;
  check(boxes?.places.length === 7 && boxes.layer === "PARTS" && boxes.triangles.length === 12 * 9, `${route}: the box is one symbol of 12 triangles, placed 7 times (${boxes?.places.length})`);
  check(pegs?.places.length === 2 && pegs.layer === "A", `${route}: the cylinder on A is a symbol placed twice (${pegs?.layer}, ${pegs?.places.length})`);
  check(m.meshes.map((x) => x.layer).join() === "B,PARTS", `${route}: the cylinder once on B and once on its own layer are meshes (${m.meshes.map((x) => x.layer)})`);
  if (route === "read.ts") {
    // where the boxes go: the MINSERT's six, then the mirrored one
    const at = satPlaced([0, 0, 0]);
    const want = [[0, 0], [50, 0], [100, 0], [0, 40], [50, 40], [100, 40]].map(([x, y]) => [at[0] + x, at[1] + y, at[2]]);
    want.push([300 - at[0], at[1], at[2]]);
    const got = (boxes?.places ?? []).map((m3) => middleOf(placeFlat(m3, boxes!.triangles)));
    check(got.length === 7 && got.every((g, i) => near(g, want[i])), `each insert puts its box where AutoCAD does (${got.map((g) => g.map((v) => Math.round(v)).join(" ")).join(", ")})`);

    // into a drawing, as the converter places it: one definition each, an instance for each insert
    const s = openVwx(blankDrawing("mm"), "solids.vwx");
    const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
    const out = placeDxf(s, layer, m);
    const doc = s.doc;
    const defs = doc.symbolDefs();
    check(defs.length === 2 && defs.map((x) => x.name).join() === "3D Solid,3D Solid 2", `two symbol definitions (${defs.map((x) => x.name)})`);
    const instances = doc.objects(layer).filter((o) => o.typeName === "symbol" && o.parentId === undefined);
    const top = doc.objects(layer).filter((o) => !o.parentId);
    console.log(`     top-level: ${top.map((o) => o.typeName).join(", ")}`);
    const all = doc.objects(layer).filter((o) => o.typeName === "symbol");
    check(all.length === 9, `nine instances (${all.length}, ${instances.length} on the layer itself)`);
    check(out.count === 2 + 9, `the converter counts the two meshes and nine instances (${out.count})`);
    const model = doc.model3d();
    const boxIds = all.filter((o) => model.some((x) => x.objectId === o.id && x.triangles.length === 12 * 9)).map((o) => o.id);
    const shown = boxIds.map((id) => model.filter((x) => x.objectId === id).flatMap((x) => Array.from(x.triangles)));
    const middles = shown.map(middleOf).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const wantSorted = [...want].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    check(middles.length === 7 && middles.every((g, i) => near(g, wantSorted[i])), `in 3D each box stands where its insert put it (${middles.map((g) => g.map((v) => Math.round(v)).join(" ")).join(", ")})`);
    check(shown.every((t) => Math.abs(volumeOf(t) - 8) < 1e-2), `in 3D each box holds 8, facing out, the mirrored one too (${shown.map((t) => volumeOf(t).toFixed(2)).join(", ")})`);
    const colours = new Set(model.filter((x) => boxIds.includes(x.objectId)).map((x) => x.color));
    check(colours.size === 1, `the boxes take their solid's colour (${[...colours]})`);
    const classes = new Set(all.filter((o) => boxIds.includes(o.id)).map((o) => doc.classes().find((c) => c.index === o.classIndex)?.name));
    check(classes.size === 1 && classes.has("PARTS"), `the boxes' instances are in the layer's class (${[...classes]})`);
  }
}

// the budgets: held triangles count a symbol once, drawn ones every placement as the 3D view draws them
{
  const d = parseDxf(text);
  const cylinderTriangles = ((await meshSolids(parseDxf(dxf(0, "SECTION", 2, "ENTITIES", ...solid("3A", "X", cylinder), 0, "ENDSEC", 0, "EOF")), () => Promise.resolve(occt))).meshes[0]?.faces.length ?? 0);
  // the box (12, held once for its 7 inserts) and the cylinders: a budget that holds the box and not a cylinder
  const held = await meshSolids(d, () => Promise.resolve(occt), undefined, 12 + cylinderTriangles - 1);
  const heldCylinder = (held.solidSymbols ?? []).find((s) => s.places.length === 2)?.triangles.length ?? 0;
  check((held.solidSymbols ?? []).length === 2 && held.skipped["3DSOLID"] === undefined && heldCylinder > 0 && heldCylinder / 9 < cylinderTriangles,
    `a budget of ${12 + cylinderTriangles - 1} held simplifies the cylinders and leaves nothing out (${heldCylinder / 9} of ${cylinderTriangles}, ${JSON.stringify(held.skipped)})`);
  const roomy = await meshSolids(d, () => Promise.resolve(occt));
  const simpler =
    held.meshes.filter((m, i) => m.faces.length < roomy.meshes[i].faces.length).length +
    (held.solidSymbols ?? []).reduce((n, s, i) => n + (s.triangles.length < roomy.solidSymbols![i].triangles.length ? s.places.length : 0), 0);
  check(simpler > 0 && held.simplified === simpler, `and says how many solids it drew simpler (${held.simplified} of ${simpler})`);
  check(roomy.simplified === undefined, `with room for all, none is (${roomy.simplified})`);
  const drawn = await meshSolids(d, () => Promise.resolve(occt), undefined, undefined, 80);
  const boxesKept = (drawn.solidSymbols ?? []).some((x) => x.places.length === 7);
  check(!boxesKept && (drawn.skipped["3DSOLID"] ?? 0) >= 7, `a 3D budget of 80 skips the seven boxes, 84 drawn (${JSON.stringify(drawn.skipped)}, ${drawn.meshes.length} meshes)`);
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
