// Checks that an OBJ of vertices alone (no faces, lines or points) reads as a point cloud, with its colours when every
// vertex gives them. Run from web/: npx tsx packages/obj/src/objCloud.check.ts

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { readObj } from "./read.ts";
import { readObj as readObjWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// vertices only, as a scanner or MeshLab writes them
const plain = readObj("# cloud\nv 1 2 3\nv -4 5.5 6\nv 0 0 0.25\nvn 0 0 1\n");
const cloudsOf = (r: ReturnType<typeof readObj>) => r.file.tree?.top.clouds ?? [];
check(cloudsOf(plain).length === 1, "vertices alone read as one point cloud");
const c = cloudsOf(plain)[0];
check(!!c && c.xyz.length === 9, `the cloud has its 3 points (${c ? c.xyz.length / 3 : "none"})`);
check(!!c && c.xyz[3] === -4 && c.xyz[4] === 5.5 && c.xyz[8] === 0.25, "the points keep their coordinates");
check(!c?.rgb, "no colours when the vertices give none");
check(plain.file.parts.length === 0, "a cloud is not also read as faces");

// vertices with colours (x y z r g b), every one of them
const coloured = readObj("v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\n");
const cc = cloudsOf(coloured)[0];
check(!!cc && cc.rgb?.length === 9, "vertex colours come with the cloud");
check(!!cc && cc.rgb![0] === 255 && cc.rgb![4] === 255 && cc.rgb![8] === 255, "colours are 0..255 from 0..1");

// a file with faces keeps its faces, and its loose vertices are not a cloud
const mesh = readObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 9 9 9\nf 1 2 3\n");
check(mesh.file.parts.length === 1 && cloudsOf(mesh).length === 0, "a file with faces gives faces and no cloud");

// the same texts through obj.wasm, which must give the same model to the bit
await wasm.use(readFileSync(new URL("../obj.wasm", import.meta.url)));
const texts = ["# cloud\nv 1 2 3\nv -4 5.5 6\nv 0 0 0.25\nvn 0 0 1\n", "v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\n", "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 9 9 9\nf 1 2 3\n"];
for (const t of texts) {
  const a = readObj(t);
  const b = readObjWasm(t);
  check(differ(a, b) === "", `obj.wasm gives the same model as the TypeScript (${JSON.stringify(t.slice(0, 12))})`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
