// A MESH set to be smooth (group 91) on made-up cubes: its levels, its creases and the face budget, in the TypeScript and
// in dxf.wasm. Run: npx tsx packages/dxf/src/dxfSmoothMesh.check.ts

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { drawingFromWasm } from "./index.ts";
import { type DxfDrawing, parseDxf } from "./read.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok" : "FAIL"} ${what}`);
  if (!ok) failures++;
};

/** corner k of the cube: bit 0 is x, bit 1 is y, bit 2 is z, each -1 or 1 */
const CORNER = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1]);
const FACES = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
/** the four edges of the top face (z = 1) */
const TOP = 4;

function mesh(level: number, creases: readonly number[] = []): (string | number)[] {
  const out: (string | number)[] = [0, "MESH", 100, "AcDbEntity", 8, "0", 100, "AcDbSubDMesh", 71, 2, 72, 0, 91, level, 92, 8];
  for (const [x, y, z] of CORNER) out.push(10, x, 20, y, 30, z);
  out.push(93, 30);
  for (const f of FACES) out.push(90, 4, ...f.flatMap((k) => [90, k]));
  out.push(94, EDGES.length);
  for (const [a, b] of EDGES) out.push(90, a, 90, b);
  out.push(95, creases.length);
  for (const c of creases) out.push(140, c);
  // the property overrides, which repeat 90, 91 and 92
  out.push(90, 1, 91, 0, 92, 1, 90, 0);
  return out;
}

const file = (...entities: (string | number)[][]): string => [0, "SECTION", 2, "ENTITIES", ...entities.flat(), 0, "ENDSEC", 0, "EOF"].join("\n") + "\n";

function read(text: string, what: string): DxfDrawing {
  const ts = parseDxf(text);
  const rust = drawingFromWasm(wasm.strict(7, [text, new Map(), []]));
  const diff = differ(rust, ts);
  check(!diff, `${what}: dxf.wasm reads it as the TypeScript does${diff ? ` (${diff})` : ""}`);
  return ts;
}

const faces = (d: DxfDrawing): number[][] => d.meshes.flatMap((m) => m.faces.map((f) => [...f]));
const points = (d: DxfDrawing): number[][] => faces(d).flatMap((f) => Array.from({ length: f.length / 3 }, (_, i) => f.slice(3 * i, 3 * i + 3)));
const has = (d: DxfDrawing, p: readonly number[]): boolean => points(d).some((q) => q.every((v, i) => Math.abs(v - p[i]) < 1e-12));
const top = (d: DxfDrawing): number => Math.max(...points(d).map((p) => p[2]));
const kept = "smooth mesh kept as its cage";

const cage = read(file(mesh(0)), "level 0");
check(faces(cage).length === 6 && faces(cage).every((f, i) => f.join() === FACES[i].flatMap((k) => CORNER[k]).join()), "level 0 is the cage, face for face");

// one level of a cube by hand: a corner goes to 5/9 of its way, an edge's point to 3/4, a face's stays at its centre
const one = read(file(mesh(1)), "level 1");
check(faces(one).length === 24, `level 1 has 24 faces (${faces(one).length})`);
check(has(one, [5 / 9, 5 / 9, 5 / 9]) && has(one, [0.75, 0.75, 0]) && has(one, [0, 0, 1]), "level 1's corner, edge and face points are where Catmull-Clark puts them");

const two = read(file(mesh(2)), "level 2");
check(faces(two).length === 96, `level 2 has 96 faces (${faces(two).length})`);
check(top(two) < 1, "level 2, no creases: smooth all over");

const creased = (value: number): number[] => EDGES.map((_, i) => (i >= TOP && i < 2 * TOP ? value : 0));
const always = read(file(mesh(2, creased(-1))), "level 2, always sharp");
check(top(always) === 1 && Math.min(...points(always).map((p) => p[2])) > -1, "-1 keeps the top face flat at its height; the bottom is rounded");
// a corner on two creases moves along them: (6P + Q + R) / 8
const first = read(file(mesh(1, creased(-1))), "level 1, always sharp");
check(has(first, [0.75, 0.75, 1]) && has(first, [0, 1, 1]) && has(first, [5 / 9, 5 / 9, -5 / 9]), "the creased corners and edges are on the top face, the others smooth");
check(!differ(faces(read(file(mesh(2, creased(3))), "crease past the level")), faces(always)), "a crease of a level past the mesh's own is as sharp as always");
const once = read(file(mesh(2, creased(1))), "crease of one level");
check(top(once) === 1 && differ(faces(once), faces(always)) !== undefined, "a crease of 1 is sharp for one level and smoothed after");
check(!differ(faces(read(file(mesh(2, creased(0))), "crease 0")), faces(two)), "0 is no crease");
const lone = read(file(mesh(1, [-1])), "one crease value");
check(faces(lone).length === 24 && has(lone, [0, -1, -1]), "one value is the first listed edge's");

// the budget: 300,000 smoothed faces a drawing. Level 8 is held to 6 (24,576 faces); thirteen of those are too many
const many = read(file(...Array.from({ length: 13 }, () => mesh(8))), "thirteen cubes at level 8");
const counts = many.meshes.map((m) => m.faces.length);
check(counts.slice(0, 12).every((n) => n === 24576), `twelve are held to 6 levels (${counts[0]})`);
check(counts[12] === 1536 && !many.skipped[kept], `the thirteenth gets the levels that are left (${counts[12]})`);

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
