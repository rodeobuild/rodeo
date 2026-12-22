// Checks quickDeflate: rhino3dm with its zlib table changed writes a mesh rhino3dm as published reads back the same to the
// number, in less time; a module without the table, or with it twice, is left as it was. Run from web/:
//   node --import tsx packages/rhino/src/quickDeflate.check.ts

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { quickDeflate } from "./quickDeflate.ts";

let failures = 0;
const check = (what: string, ok: boolean): void => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

const require = createRequire(import.meta.url);
const published = new Uint8Array(readFileSync(require.resolve("rhino3dm/rhino3dm.wasm")));
const quick = published.slice();
check("the installed rhino3dm has the table once", quickDeflate(quick));
let changed = 0;
for (let i = 0; i < quick.length; i++) if (quick[i] !== published[i]) changed++;
check(`only the row changes (${changed} bytes)`, changed > 0 && changed <= 8);
check("run again it finds no table", !quickDeflate(quick));

const none = published.slice(0, 1 << 20);
check("a module without the table is left as it was", !quickDeflate(none) && Buffer.compare(none, published.subarray(0, 1 << 20)) === 0);
const twice = new Uint8Array(published.length * 2);
twice.set(published);
twice.set(published, published.length);
check("one with it twice is left as it was", !quickDeflate(twice) && Buffer.compare(twice.subarray(0, published.length), published) === 0);

const load = (await import("rhino3dm")).default as unknown as (options: { wasmBinary: Uint8Array }) => Promise<any>;
const slowLib = await load({ wasmBinary: published });
const quickLib = await load({ wasmBinary: quick });
const N = 300;
const write = (lib: any): { bytes: Uint8Array; ms: number } => {
  const mesh = new lib.Mesh();
  for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) mesh.vertices().add(x * 1.25, y * 0.75, Math.sin(x / 9) * Math.cos(y / 7) * 40);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = y * (N + 1) + x;
    mesh.faces().addQuadFace(a, a + 1, a + N + 2, a + N + 1);
  }
  const file = new lib.File3dm();
  file.objects().addMesh(mesh, null);
  const from = performance.now();
  const bytes = file.toByteArray() as Uint8Array;
  return { bytes, ms: performance.now() - from };
};
/** The mesh of a written file, by the module as published. */
const read = (bytes: Uint8Array): string => {
  const mesh = slowLib.File3dm.fromByteArray(bytes).objects().get(0).geometry();
  const out: unknown[] = [];
  for (let i = 0; i < mesh.vertices().count; i++) out.push(mesh.vertices().get(i));
  for (let i = 0; i < mesh.faces().count; i++) out.push(mesh.faces().get(i));
  return JSON.stringify(out);
};
const a = write(slowLib);
const b = write(quickLib);
const same = read(a.bytes);
check("the mesh is whole", same.length > N * N * 10);
check("both files read back to the same mesh", same === read(b.bytes));
check(`at most 5% bigger (${a.bytes.length} and ${b.bytes.length} bytes)`, b.bytes.length <= a.bytes.length * 1.05);
console.log(`     written in ${a.ms.toFixed(0)} ms and ${b.ms.toFixed(0)} ms`);
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
