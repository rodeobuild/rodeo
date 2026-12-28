// Checks AC3D line surfaces and vertices alone, made up in code: a closed line (flags 0x21) and an open one (0x22) are
// tree lines, not refused; a file of vertices with no surfaces is a point cloud, at its object's place. Run from web/:
//   npx tsx packages/ac3d/src/ac3dLines.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { readAc3d } from "./read.ts";
import { readAc3d as readAc3dWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const enc = (s: string) => new TextEncoder().encode(s);
const MAT = 'MATERIAL "" rgb 1 1 1  amb 0.2 0.2 0.2  emis 0 0 0  spec 0.5 0.5 0.5  shi 10  trans 0\n';

const closed = readAc3d(enc(`AC3Db\n${MAT}OBJECT world\nkids 1\nOBJECT poly\nname "rect"\nloc 1 0.5 0\nnumvert 4\n-1 0.5 0\n1 0.5 0\n1 -0.5 0\n-1 -0.5 0\nnumsurf 1\nSURF 0x21\nmat 0\nrefs 4\n3 0 0\n2 1 0\n1 1 1\n0 0 1\nkids 0\n`), "c");
const cl = closed.tree?.top.lines ?? [];
check(closed.parts.length === 0 && cl.length === 1, "a closed line surface is one tree line, not refused");
check(cl.length === 1 && cl[0]!.closed === true && cl[0]!.points.length === 12, "the closed line has its four points and is closed");
check(cl.length === 1 && cl[0]!.points[0] === 0 && cl[0]!.points[1] === 0 && cl[0]!.points[3] === 2, "the line is at its object's place (loc 1 0.5 0 added: the corner -1,-0.5 is at 0,0)");

const open = readAc3d(enc(`AC3Db\n${MAT}OBJECT poly\nnumvert 3\n0 0 0\n1 0 0\n1 1 0\nnumsurf 1\nSURF 0x22\nmat 0\nrefs 3\n0 0 0\n1 1 0\n2 2 0\nkids 0\n`), "o");
const ol = open.tree?.top.lines ?? [];
check(ol.length === 1 && ol[0]!.closed === false, "an open line surface is an open tree line");

const dots = readAc3d(enc(`AC3Db\n${MAT}OBJECT world\nkids 1\nOBJECT poly\nloc 10 0 0\nnumvert 2\n1 2 3\n4 5 6\nkids 0\n`), "v");
const dc = dots.tree?.top.clouds ?? [];
check(dc.length === 1 && dc[0]!.xyz.length === 6, "vertices with no surfaces are one point cloud of two points");
check(dc.length === 1 && dc[0]!.xyz[0] === 11 && dc[0]!.xyz[1] === 2 && dc[0]!.xyz[2] === 3, "the points are at their object's place (loc 10 0 0 added)");

const faces = readAc3d(enc(`AC3Db\n${MAT}OBJECT poly\nnumvert 3\n0 0 0\n1 0 0\n0 1 0\nnumsurf 2\nSURF 0x20\nmat 0\nrefs 3\n0 0 0\n1 0 0\n2 0 0\nSURF 0x22\nmat 0\nrefs 2\n0 0 0\n2 0 0\nkids 0\n`), "f");
check((faces.tree?.top.parts ?? []).length === 1 && (faces.tree?.top.lines ?? []).length === 1, "a polygon and a line in one object: the polygon is a part on the top, the line a tree line");

// the same texts through ac3d.wasm, which must give the same model to the bit
await wasm.use(readFileSync(new URL("../ac3d.wasm", import.meta.url)));
const texts = [
  `AC3Db\n${MAT}OBJECT poly\nnumvert 4\n-1 0.5 0\n1 0.5 0\n1 -0.5 0\n-1 -0.5 0\nnumsurf 1\nSURF 0x21\nmat 0\nrefs 4\n3 0 0\n2 1 0\n1 1 1\n0 0 1\nkids 0\n`,
  `AC3Db\n${MAT}OBJECT poly\nnumvert 3\n0 0 0\n1 0 0\n1 1 0\nnumsurf 1\nSURF 0x22\nmat 0\nrefs 3\n0 0 0\n1 1 0\n2 2 0\nkids 0\n`,
  `AC3Db\n${MAT}OBJECT world\nkids 1\nOBJECT poly\nloc 10 0 0\nnumvert 2\n1 2 3\n4 5 6\nkids 0\n`,
];
for (const t of texts) {
  const b = enc(t);
  check(differ(readAc3d(b, "w"), readAc3dWasm(b, "w")) === "", `ac3d.wasm gives the same model as the TypeScript (${t.length} characters)`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
