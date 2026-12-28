// Checks three PLY files the public test sets hold and Rodeo refused: a magic line with trailing blanks ("ply "), a file
// of x and y with no z (read at z 0), and a Blender 2.77 export whose vertex element declares a list its lines do not
// hold (read as empty lists: the vertices, no faces). Also a vertex list the lines do hold stays read as a list, and the
// vertex list is not taken for a face list. Run from web/: npx tsx packages/ply/src/plyTolerant.check.ts

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { parsePly } from "./read.ts";
import { parsePly as parsePlyWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const enc = (s: string) => new TextEncoder().encode(s);
const cloudsOf = (m: ReturnType<typeof parsePly>) => m.tree?.top.clouds ?? [];
const triangles = (m: ReturnType<typeof parsePly>) => m.parts.reduce((a, p) => a + (p.faces ? p.faces.starts.length - 1 : 0), 0);

const trailing = parsePly(enc("ply \nformat ascii 1.0 \nelement vertex 3\nproperty float x\nproperty float y\nproperty float z \nend_header\n-1 0 0\n 0 1 0\n 1 0 0\n"), "t");
check(cloudsOf(trailing).length === 1 && cloudsOf(trailing)[0]!.xyz.length === 9, "a magic line with trailing blanks reads");

const xy = parsePly(enc("ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nend_header\n3 4\n5 6\n"), "xy");
const xyc = cloudsOf(xy)[0];
check(!!xyc && xyc.xyz.length === 6 && xyc.xyz[0] === 3 && xyc.xyz[1] === 4 && xyc.xyz[2] === 0, "x and y alone read as points at z 0");
check(xy.warnings?.some((w) => w.includes("no z")) === true, "and the file says its z is taken as 0");

const blender = parsePly(enc("ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty list uchar uint vertex_indices\nend_header\n1 2 3\n4 5 6\n"), "b");
const bc = cloudsOf(blender)[0];
check(!!bc && bc.xyz.length === 6 && bc.xyz[3] === 4, "a vertex list its lines do not hold is read as empty: both vertices");
check(triangles(blender) === 0 && blender.parts.length === 0, "and there are no faces");
check(blender.warnings?.some((w) => w.includes("missing from")) === true, "with a warning");

// the lines do hold the list: 3 0 1 2 is a list of three indices, read as before (not empty)
const held = parsePly(enc("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty list uchar uint vertex_indices\nend_header\n0 0 0 3 0 1 2\n1 0 0 0\n0 1 0 0\n"), "h");
check(cloudsOf(held)[0]?.xyz.length === 9 && held.warnings === undefined, "a vertex list the lines hold is read as a list (its three vertices come through), with no warning");

// the same texts through ply.wasm, which must give the same model to the bit
await wasm.use(readFileSync(new URL("../ply.wasm", import.meta.url)));
for (const [label, text] of [["trailing blanks", "ply \nformat ascii 1.0 \nelement vertex 3\nproperty float x\nproperty float y\nproperty float z \nend_header\n-1 0 0\n 0 1 0\n 1 0 0\n"], ["x and y", "ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nend_header\n3 4\n5 6\n"], ["vertex list not held", "ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty list uchar uint vertex_indices\nend_header\n1 2 3\n4 5 6\n"], ["list held", "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty list uchar uint vertex_indices\nend_header\n0 0 0 3 0 1 2\n1 0 0 0\n0 1 0 0\n"]] as const) {
  const b = enc(text);
  check(differ(parsePly(b, "w"), parsePlyWasm(b, "w")) === "", `ply.wasm gives the same model as the TypeScript (${label})`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
