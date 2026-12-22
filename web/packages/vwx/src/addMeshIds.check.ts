// The ids an add of meshes gives (addMeshes, addMeshGroups' `meshes`) are the meshes a scan of the layer finds in the
// group the add made, in the same document order: the import's property sets pair with them by position (meshImport.ts
// carryPropertiesOf), so the scan is no longer made. Run from web/: `npx tsx packages/vwx/src/addMeshIds.check.ts`.
// Made-up parts: sets of one to three parts, faceless parts among them, a drawing that already holds meshes and groups.
// A difference fails.

import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import type { EditSession } from "./types.ts";

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

let seed = 11;
const rnd = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 2 ** 32;
};
/** Quads and triangles on a grid; `n` faces (0 for a faceless part). */
function faces(n: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const x = Math.round(rnd() * 8) * 100;
    const y = Math.round(rnd() * 8) * 100;
    out.push(i % 2 ? [x, y, 0, x + 100, y, 0, x, y + 100, 0] : [x, y, 0, x + 100, y, 0, x + 100, y + 100, 50, x, y + 100, 0]);
  }
  return out;
}

/** The meshes a scan of the layer finds under `top`, in document order (the walk the import used to make). */
function scanned(s: EditSession, layer: string, top: string): string[] {
  const tops = new Set([top]);
  const inTop = (id: string | null): boolean => {
    for (let at = id; at; at = s.doc.object(at)?.parentId ?? null) if (tops.has(at)) return true;
    return false;
  };
  return s.doc.objects(layer).filter((o) => o.typeName === "mesh" && (tops.has(o.id) || inTop(o.parentId))).map((o) => o.id);
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

let cases = 0;
for (let k = 0; k < 40; k++) {
  const s = openVwx(blankDrawing("mm"));
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  // a drawing that already holds a mesh, so the scan has something to leave out
  if (k % 2) s.addMeshes(layer, [faces(3)]);
  const sets = Array.from({ length: 1 + (k % 3) }, (_, i) => ({
    name: `set ${i}`,
    parts: Array.from({ length: 1 + ((k + i) % 3) }, (_, j) => faces(j === 1 && k % 4 === 0 ? 0 : 1 + ((k * 7 + i * 3 + j) % 9))),
  }));
  const made = s.addMeshGroups(layer, sets);
  const want = scanned(s, layer, made.id);
  check(sameList(made.meshes, want), `case ${k}: addMeshGroups gave ${made.meshes.length} meshes, the scan ${want.length}`);
  check(made.meshes.length === made.count, `case ${k}: count ${made.count} against ${made.meshes.length} ids`);
  cases++;
}
for (let k = 0; k < 20; k++) {
  const s = openVwx(blankDrawing("mm"));
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  if (k % 2) s.addMeshes(layer, [faces(2)]);
  const parts = Array.from({ length: 1 + (k % 4) }, (_, j) => faces(j === 2 ? 0 : 1 + ((k + j) % 12)));
  const ids = s.addMeshes(layer, parts);
  // one mesh alone is the group's top; several are grouped in the result under a group, which the scan sees
  const top = ids.length === 1 ? ids[0] : s.groupObjects(ids);
  const want = scanned(s, layer, top);
  check(sameList(ids, want), `addMeshes case ${k}: ${ids.length} ids, the scan ${want.length}`);
  cases++;
}

console.log(`${cases} drawings: ${passed} checks passed, ${failed} failed`);
if (failed) process.exit(1);
