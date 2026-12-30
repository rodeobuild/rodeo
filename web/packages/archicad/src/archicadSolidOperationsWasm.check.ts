// readSolidOperations in Rust (operation 506, rust/src/solid_operations.rs) against the TypeScript (solidOperations.ts):
// the operations, field by field (guid, target, operator, kind, sweep) in stored order, the elements trimmed to roofs
// (guid, target, roof, keep), and the count of records that couldn't be read. Run on every .pln/.pla under ARCHICAD_SAMPLES (default: ~/Desktop/openvwx-scratch/ac-teams/regress)
// from web/: npx tsx packages/archicad/src/archicadSolidOperationsWasm.check.ts </dev/null
// with ARCHICAD_SAMPLES set to a folder; the files are read, never written.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { objectsInFile } from "./objects.ts";
import { readSolidOperations, ROOF_JOIN_CLASS, ROOF_TRIM_CLASS, SOLID_OPERATION_CLASS } from "./solidOperations.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

const WANTED = new Set([SOLID_OPERATION_CLASS, ROOF_TRIM_CLASS, ROOF_JOIN_CLASS]);

const root = process.env.ARCHICAD_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/ac-teams/regress");
const files: string[] = [];
const walk = (dir: string): void => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(pla|pln)$/i.test(name)) files.push(p);
  }
};
walk(root);
check(files.length > 0, `Archicad files under ${root} (${files.length})`);

let totalOps = 0;
let totalTrims = 0;
for (const path of files.sort()) {
  const name = path.slice(root.length + 1);
  const bytes = new Uint8Array(readFileSync(path));
  const objects = objectsInFile(bytes, WANTED);
  const ts = readSolidOperations(objects);
  const r = wasm.strict(506, { wanted: [...WANTED], file: bytes }) as {
    operations: { guid: string; target: string; operator: string; kind: string; sweep: number }[];
    trims: { guid: string; target: string; roof: string; keep: string }[];
    joins: [string, string][];
    problems: number;
  };
  totalOps += ts.operations.length;
  totalTrims += ts.trims.length;
  const same = JSON.stringify(ts) === JSON.stringify({ operations: r.operations, trims: r.trims, joins: r.joins, problems: r.problems });
  const first = ts.operations.length === r.operations.length
    ? ts.operations.findIndex((op, i) => JSON.stringify(op) !== JSON.stringify(r.operations[i]))
    : -2;
  check(same, `${name}: ${ts.operations.length} operations, ${ts.trims.length} trims, ${ts.problems} unread; module ${r.operations.length}, ${r.trims.length}, ${r.problems}${same ? "" : ` (first difference at ${first})`}`);
}

console.log(`operations read across the folder: ${totalOps}, trims: ${totalTrims}`);
if (failures > 0) {
  console.log(`${failures} failed`);
  process.exitCode = 1;
} else console.log("all ok");
