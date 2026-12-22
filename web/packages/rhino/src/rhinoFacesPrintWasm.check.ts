// Checks the import prints of faces (op 74, rust/src/mesh.rs's faces_print_value) to the bit, against the TypeScript
// (printFacesTs in rhinoTrip.ts) and against the frozen pipeline it replaced: each face's pieces by meshPieces, one
// array a face, and the groups printed by printGroupsTs (op 73's TypeScript). Made-up groups of faces (triangles,
// quads, convex and bow-tie and twisted quads, short faces, faces with no area), at scales from a few to a few million
// millimetres, with mm of 1, 0.001 and 25.4, and groups with no faces. Then the timing of a few hundred groups. Run
// from web/:
//   npx tsx packages/rhino/src/rhinoFacesPrintWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { meshPieces } from "@rodeo.build/vwx/edit";
import { printFacesTs, printGroupsTs, type PieceGroups } from "./rhinoTrip.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

let seed = 7741;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const SCALES = [1, 10, 1e3, 1e5, 2e6];

/** A face: three or four corners (x y z each) about one scale from the origin; some flat, some twisted, some short. */
function face(): number[] {
  const k = rnd();
  const s = SCALES[Math.floor(rnd() * SCALES.length)]!;
  const off = (rnd() - 0.5) * 2 * s;
  if (k < 0.04) return [off, 0, 0, off + s, 0, 0];
  const n = k < 0.6 ? 3 : 4;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const flatZ = rnd() < 0.4;
    out.push(off + (rnd() - 0.5) * s, off * 0.5 + (rnd() - 0.5) * s, flatZ ? 0 : (rnd() - 0.5) * s);
  }
  // a quad's far corners swapped now and then, so its sides cross (a bow tie)
  if (n === 4 && rnd() < 0.15) [out[6]!, out[9]!] = [out[9]!, out[6]!];
  return out;
}

/** Groups of faces: each a list of faces (each corners x y z, one after another). */
function groupsOf(count: number): number[][][] {
  const groups: number[][][] = [];
  for (let g = 0; g < count; g++) {
    const k = Math.floor(rnd() * 9);
    groups.push(Array.from({ length: k }, () => face()));
  }
  return groups;
}

/** The flat form of groups: corners, starts (one more than the faces, the end last), and each group's face count. */
function flatOf(groups: number[][][]) {
  const corners: number[] = [];
  const starts: number[] = [];
  const counts: number[] = [];
  for (const g of groups) {
    counts.push(g.length);
    for (const f of g) {
      starts.push(corners.length);
      corners.push(...f);
    }
  }
  starts.push(corners.length);
  return { xyz: Float64Array.from(corners), starts: Uint32Array.from(starts), groups: Uint32Array.from(counts) };
}

/**
 * The frozen pipeline (rhinoTrip.ts before the flat form): each face scaled by mm and cut by meshPieces, the pieces laid
 * end to end, then printed by printGroupsTs.
 */
function refPrints(groups: number[][][], mm: number) {
  const list: PieceGroups = { flat: [], lens: [], groups: [] };
  for (const g of groups) {
    let count = 0;
    for (const f of g) {
      for (const piece of meshPieces(f.map((v) => v * mm))) {
        for (const v of piece) list.flat.push(v);
        list.lens.push(piece.length);
        count++;
      }
    }
    list.groups.push(count);
  }
  return printGroupsTs(list);
}

let compared = 0;
let diffs = 0;
for (const count of [0, 1, 5, 40, 300]) {
  for (const mm of [1, 0.001, 25.4]) {
    const groups = groupsOf(count);
    const v = flatOf(groups);
    const ref = refPrints(groups, mm);
    const ts = printFacesTs(v, mm);
    const mod = wasm.strict(74, [v.xyz, v.starts, v.groups, mm]);
    compared++;
    const a = differ(ref, ts);
    const b = differ(ref, mod);
    if (a || b) diffs++;
    if (a) console.log(`  TypeScript vs frozen (${count} groups, mm ${mm}): ${a}`);
    if (b) console.log(`  module vs frozen (${count} groups, mm ${mm}): ${b}`);
  }
}
check(diffs === 0, `import prints of faces: ${compared} batches, module and TypeScript against the frozen pipeline, ${diffs} differing`);

// the timing of a few hundred groups of faces, module against TypeScript (warm, best of five)
const timed = flatOf(groupsOf(300));
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => printFacesTs(timed, 1));
const modMs = best(() => wasm.strict(74, [timed.xyz, timed.starts, timed.groups, 1]));
console.log(`  300 groups: TypeScript ${tsMs.toFixed(2)} ms, module (call and read back) ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? "all face print checks passed" : `${failures} face print check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
