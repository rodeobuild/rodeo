// A DWG MESH set to be smooth: its level, edges and creases go on as DXF group codes, in the TypeScript and in dwg.wasm,
// and the DXF reader smooths the mesh by them. A made-up cube; then, given the folder of ACadSharp's samples, each DWG
// against its DXF twin. Run: npx tsx packages/dwg/src/dwgMesh.check.ts [folder]

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDxf } from "@rodeo.build/dxf/read";
import { differ } from "@rodeo.build/format";
import { BitWriter } from "./dwgBits.ts";
import { entityProbe, parseDwg, WINDOWS_1252 } from "./read.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok" : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const CORNER = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1]);
const FACES = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

/** The MESH entity's own data, as AutoCAD writes it. */
function meshBits(level: number, creases: readonly number[]): Uint8Array {
  const w = new BitWriter();
  w.bs(2); // version
  w.bit(0); // blend crease
  w.bl(level);
  w.bl(8);
  for (const p of CORNER) for (const v of p) w.bd(v);
  w.bl(30);
  for (const f of FACES) {
    w.bl(4);
    for (const k of f) w.bl(k);
  }
  w.bl(EDGES.length);
  for (const e of EDGES) for (const k of e) w.bl(k);
  w.bl(creases.length);
  for (const c of creases) w.bd(c);
  w.bl(0); // no property overrides
  return w.finish();
}

/** The mesh the TypeScript's pairs draw, and whether dwg.wasm gives the same pairs. */
function mesh(level: number, creases: readonly number[], what: string): number[][] {
  const data = meshBits(level, creases);
  const handles = new Uint8Array(8);
  const body = entityProbe(1032, 500, "MESH", "", data, handles, WINDOWS_1252)!;
  const rust = wasm.strict(21, [1032, 500, "MESH", "", data, handles, 0]) as { pairs: { code: number; value: string }[] };
  const list = (pairs: readonly { code: number; value: string }[]): string => pairs.map((p) => `${p.code}:${p.value}`).join(" ");
  check(list(rust.pairs) === list(body.pairs), `${what}: dwg.wasm gives the same group codes`);
  const dxf = [0, "SECTION", 2, "ENTITIES", 0, "MESH", 100, "AcDbSubDMesh", ...body.pairs.flatMap((p) => [p.code, p.value]), 0, "ENDSEC", 0, "EOF"].join("\n") + "\n";
  return parseDxf(dxf).meshes.flatMap((m) => m.faces.map((f) => [...f]));
}

const corners = (faces: number[][]): number[][] => faces.flatMap((f) => Array.from({ length: f.length / 3 }, (_, i) => f.slice(3 * i, 3 * i + 3)));
const has = (faces: number[][], p: readonly number[]): boolean => corners(faces).some((q) => q.every((v, i) => Math.abs(v - p[i]) < 1e-12));

check(mesh(0, [], "level 0").length === 6, "level 0 is the cage's six faces");
const one = mesh(1, [], "level 1");
check(one.length === 24 && has(one, [5 / 9, 5 / 9, 5 / 9]), `level 1 is smoothed (${one.length} faces)`);
check(mesh(2, [], "level 2").length === 96, "level 2 has 96 faces");
const sharp = mesh(1, EDGES.map((_, i) => (i >= 4 && i < 8 ? -1 : 0)), "level 1, creased");
check(has(sharp, [0.75, 0.75, 1]) && has(sharp, [5 / 9, 5 / 9, -5 / 9]), "the creased edges stay on the top face");

const folder = process.argv[2];
for (const v of folder ? ["AC1015", "AC1018", "AC1021", "AC1024", "AC1027", "AC1032"] : []) {
  const dwg = join(folder!, `sample_${v}.dwg`);
  const dxf = join(folder!, `sample_${v}_ascii.dxf`);
  if (!existsSync(dwg) || !existsSync(dxf)) continue;
  const meshes = (d: { meshes: readonly { type: string; faces: readonly (readonly number[])[] }[] }): number[][][] => d.meshes.filter((m) => m.type === "MESH").map((m) => m.faces.map((f) => [...f]));
  const a = meshes(parseDwg(new Uint8Array(readFileSync(dwg))));
  const b = meshes(parseDxf(readFileSync(dxf, "latin1")));
  check(a.length > 0 && a.length === b.length && !differ(a.map((m) => m.length), b.map((m) => m.length)), `${v}: the DWG's ${a.length} meshes are its DXF twin's, face for face in number`);
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
