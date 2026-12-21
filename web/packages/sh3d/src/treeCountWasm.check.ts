// Checks sh3d.wasm's treeFaces (operation 4) and treeLines (operation 5), format's tree.rs, against format's treeFaces and
// treeLines in TypeScript, to the bit, and the routed treeFacesRouted and treeLinesRouted against both. Run from web/:
//   node --expose-gc --import tsx packages/sh3d/src/treeCountWasm.check.ts </dev/null
// On made-up trees (seeded, the same generator as unfoldWasm.check.ts): groups named and unnamed, instances of symbols
// that exist, past the end and negative, symbols placing themselves, parts with faces of 0 to 4 corners, and nodes with
// lines, points and shapes of their own (some absent, some empty).

import { differ, treeFaces, treeLines, type MeshTree } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import { treeFacesRouted, treeLinesRouted } from "./tree.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../sh3d.wasm", import.meta.url));
check(!wasm.inUse() && treeFacesRouted({ symbols: [], top: { parts: [], groups: [], instances: [] } } as unknown as MeshTree) === 0, "with no module, the routed counts give the TypeScript's answer");
await wasm.use(bytes);
check(wasm.inUse(), `sh3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let seed = 20261223;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const NUMS = [0, -0, 1, -1, 2, 0.5, -0.25, 3, 1e-9, -1e9, 7];
const num = (): number => (rand() < 0.3 ? pick(NUMS) : Math.round((rand() * 20 - 10) * 8) / 8);

function part(): Record<string, unknown> {
  const faces = Array.from({ length: int(5) }, () => Array.from({ length: rand() < 0.8 ? 3 * int(5) : int(12) }, num));
  const starts = new Uint32Array(faces.length + 1);
  let total = 0;
  faces.forEach((f, i) => {
    starts[i] = total;
    total += f.length;
  });
  starts[faces.length] = total;
  const xyz = new Float64Array(total);
  let at = 0;
  for (const f of faces) for (const v of f) xyz[at++] = v;
  return { name: `p${int(9)}`, xyz, starts };
}

function drawn(n: number): unknown[] {
  return Array.from({ length: n }, (_, i) => (rand() < 0.5 ? { id: i, pts: [num(), num()] } : { id: i }));
}

function node(depth: number, symbols: number): Record<string, unknown> {
  const n: Record<string, unknown> = {
    parts: Array.from({ length: int(3) }, part),
    groups: depth > 0 && rand() < 0.5 ? Array.from({ length: 1 + int(2) }, () => node(depth - 1, symbols)) : [],
    instances: Array.from({ length: int(3) }, () => {
      const r = rand();
      const symbol = r < 0.7 ? int(Math.max(symbols, 1)) : r < 0.8 ? symbols + 1 : r < 0.9 ? -1 : 1.5;
      return { symbol, matrix: Array.from({ length: 12 }, num) };
    }),
  };
  if (rand() < 0.5) n.lines = drawn(int(4));
  if (rand() < 0.5) n.points = drawn(int(4));
  if (rand() < 0.4) n.shapes = drawn(int(3));
  if (rand() < 0.5) (n.groups as Record<string, unknown>[]).forEach((g) => (g.name = pick(["", "A", "B"])));
  return n;
}

function tree(): MeshTree {
  const symbols = int(4);
  const syms = Array.from({ length: symbols }, () => ({ content: node(1, symbols) }));
  return { symbols: syms, top: node(2, symbols) } as unknown as MeshTree;
}

const TREES = Number(process.env.WASM_CHECK_TREES ?? 500);
const trees = Array.from({ length: TREES }, tree);
const same = (a: unknown, b: unknown): boolean => !differ(a, b);

let faces = 0;
let lines = 0;
let faceDiffs = 0;
let lineDiffs = 0;
let routedDiffs = 0;
let first = "";
for (const t of trees) {
  const wantFaces = treeFaces(t);
  const wantLines = treeLines(t);
  const gotFaces = wasm.strict(4, t) as number;
  const gotLines = wasm.strict(5, t) as { lines: number; points: number; shapes: number };
  faces += wantFaces;
  lines += wantLines.lines + wantLines.points + wantLines.shapes;
  if (!Object.is(gotFaces, wantFaces)) {
    faceDiffs++;
    if (!first) first = `faces ${gotFaces} vs ${wantFaces}`;
  }
  if (!same(gotLines, wantLines)) {
    lineDiffs++;
    if (!first) first = `lines ${JSON.stringify(gotLines)} vs ${JSON.stringify(wantLines)}`;
  }
  if (!Object.is(treeFacesRouted(t), wantFaces) || !same(treeLinesRouted(t), wantLines)) routedDiffs++;
}
check(faceDiffs === 0, `treeFaces in sh3d.wasm: ${trees.length} trees, ${faces.toLocaleString("en")} faces, ${faceDiffs} differences${first ? ` (first: ${first})` : ""}`);
check(lineDiffs === 0, `treeLines in sh3d.wasm: ${trees.length} trees, ${lines.toLocaleString("en")} lines, points and shapes, ${lineDiffs} differences`);
check(routedDiffs === 0, `treeFacesRouted and treeLinesRouted (module in use): ${trees.length} trees, ${routedDiffs} differences`);

// timing, warm: the module call copies the tree in; the TypeScript walks it
const timeIt = (f: (t: MeshTree) => unknown): number => {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (const t of trees) f(t);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
const tsMs = timeIt((t) => [treeFaces(t), treeLines(t)]);
const modMs = timeIt((t) => [wasm.strict(4, t), wasm.strict(5, t)]);
console.log(`time, ${trees.length} trees, faces and lines, best of 3 warm: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
