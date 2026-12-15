// Two imports of each public sample give identical drawing bytes once seedImportRandom (seededImports.ts) is called
// before each. A control shows the seeding matters: a second import with no reseed differs. Run from web/:
//   node --expose-gc --import tsx src/convert/seededImports.check.ts
import "./node.ts";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readAny } from "./index.ts";
import { documentBytes } from "../app/writeOut.ts";
import { seedImportRandom } from "./seededImports.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

const scratch = join(homedir(), "Desktop", "openvwx-scratch", "version-samples");
const samples = [
  ["skp", "skp/found-2026-12-07/openskp-cpp-fixtures/legacy_v3_no_materials.skp"],
  ["skp", "skp/found-2026-12-07/openskp-cpp-fixtures/face_colors_v4.skp"],
  ["skp", "skp/SU2017/skpwright_theater-2017.skp"],
  ["3dm", "3dm/V2/v2_my_mesh.3dm"],
  ["3dm", "3dm/github-osi/60_gramaziokohler__pose_estimation_visualization.3dm"],
] as const;

/** One import of `path` as documentBytes gives it, after `seed`'s reseed (or none when `seed` is null). */
async function importBytes(path: string, seed: number | null): Promise<Uint8Array> {
  if (seed !== null) seedImportRandom(seed);
  const name = path.split("/").pop() ?? path;
  const drawing = await readAny(new Uint8Array(readFileSync(path)), name);
  return documentBytes(drawing.session);
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

for (const [, rel] of samples) {
  const path = join(scratch, rel);
  if (!existsSync(path)) {
    console.log(`skip ${rel}: not here`);
    continue;
  }
  const first = await importBytes(path, 1);
  const second = await importBytes(path, 1);
  check(same(first, second), `${rel}: two imports, same bytes (${first.length} and ${second.length})`);
  const other = await importBytes(path, 2);
  console.log(`info ${rel}: a different seed gives ${same(first, other) ? "the same bytes" : "different bytes"} (the seed matters only where new GUIDs are written)`);
}

// the trap: with no reseed, a second import in this process takes the next random bytes (the GUID pool and the streams
// carry on from the first), so its bytes differ. Shown on the small SKP.
{
  const path = join(scratch, "skp/found-2026-12-07/openskp-cpp-fixtures/face_colors_v4.skp");
  if (existsSync(path)) {
    const a = await importBytes(path, 1);
    const b = await importBytes(path, null);
    check(!same(a, b), "control: with no reseed, a second import in this process differs");
  }
}

console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
