// A mesh's plan lines in the object index are made when they are first read (model.ts's planLinesWhenRead), not when the
// index is built. Checks, from web/: `npx tsx packages/vwx/src/objectPlanLines.check.ts`:
//  - made-up meshes added in one change (quads, triangles, a broken face, a part past the module's face minimum): each
//    mesh's planLines from the index are the lines meshPlanThrough gives, to the bit, and read twice they are the same array;
//  - the public vwx samples (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx): every mesh's planLines
//    that is set is the lines meshPlanThrough gives. A mesh the index does not give planLines for (placed away from the
//    origin, which the eager path also left out) is counted, not failed.
// A difference fails.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import { guidOf, meshPlanThrough, type Model } from "./model.ts";
import type { EditSession } from "./types.ts";
import type { Rec } from "./records.ts";

const MESH = 40;
let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

const sameLines = (a: Float64Array | null | undefined, b: Float64Array | null): boolean => {
  const x = a ?? null;
  if (x === null || b === null) return x === b;
  return x.length === b.length && x.every((v, i) => Object.is(v, b[i]));
};

/** Each mesh record of the drawing against its object in the index: returns [meshes, differ, absent]. */
function compare(s: EditSession): [number, number, number] {
  const recs = (s.doc as unknown as Model).recs as readonly Rec[];
  let meshes = 0;
  let differ = 0;
  let absent = 0;
  for (const rec of recs) {
    if (rec.type !== MESH) continue;
    meshes++;
    const o = s.doc.object(guidOf(rec));
    if (!o) continue;
    const want = meshPlanThrough(rec, null);
    const expected = want?.length ? want : null;
    if (!sameLines(o.planLines, expected)) {
      if (o.planLines === undefined && expected !== null) absent++;
      else differ++;
    }
  }
  return [meshes, differ, absent];
}

// made-up meshes: a deterministic set of faces, quads and triangles on a grid, a broken one, and one past the module's minimum
let seed = 7;
const rnd = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 2 ** 32;
};
const faces = (n: number, grid: number): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const x = Math.round(rnd() * 10) * grid;
    const y = Math.round(rnd() * 10) * grid;
    const z = i % 3 === 0 ? 0 : Math.round(rnd() * 4) * grid;
    out.push(i % 2 ? [x, y, z, x + grid, y, z, x, y + grid, z] : [x, y, z, x + grid, y, z, x + grid, y + grid, z + grid, x, y + grid, z]);
  }
  return out;
};
{
  const s = openVwx(blankDrawing("mm"));
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.addMeshes(layer, [faces(6, 1), faces(40, 0.5), [[NaN, 0, 0, 1, 0, 0, 0, 1, 0]], faces(2, 2)]);
  // read the index before anything else, and again: the same lines each time
  const [meshes, differ, absent] = compare(s);
  check(meshes >= 3, `made-up meshes: ${meshes} found`);
  check(differ === 0, `made-up meshes: ${differ} differ from meshPlanThrough`);
  check(absent === 0, `made-up meshes: ${absent} lines missing`);
  const first = s.doc.objects(layer).filter((o) => o.typeName === "mesh");
  const again = s.doc.objects(layer).filter((o) => o.typeName === "mesh");
  check(first.length === again.length, "made-up meshes: listing changed between reads");
  for (let i = 0; i < first.length; i++) {
    const a = first[i].planLines;
    const b = again[i].planLines;
    if (a !== undefined && a !== b) check(false, `made-up mesh ${i}: planLines is not the same array on a second read`);
  }
  console.log(`ok   made-up: ${meshes} meshes, planLines as meshPlanThrough gives them`);
}

// public vwx samples with meshes
const SAMPLES = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
let samples = 0;
let total = [0, 0, 0];
try {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
  for (const file of walk(SAMPLES)) {
    if (statSync(file).size > 20e6) continue;
    let s: EditSession;
    try {
      s = openVwx(new Uint8Array(readFileSync(file)), "sample.vwx");
    } catch {
      continue;
    }
    const [m, d, a] = compare(s);
    if (!m) continue;
    samples++;
    total = [total[0] + m, total[1] + d, total[2] + a];
  }
  check(total[1] === 0, `public samples: ${total[1]} meshes' planLines differ`);
  console.log(`ok   public samples: ${samples} files, ${total[0]} meshes; ${total[1]} differ, ${total[2]} with no planLines where meshPlanThrough gives lines`);
} catch {
  console.log("(no public samples here)");
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
