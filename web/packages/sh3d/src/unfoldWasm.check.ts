// Checks sh3d.wasm's unfoldTree (operation 3, format's tree.rs) against format's unfoldTree in TypeScript, to the bit, and
// read.ts's routed unfoldRouted against both. Run from web/:
//   node --expose-gc --import tsx packages/sh3d/src/unfoldWasm.check.ts </dev/null
// On made-up trees (seeded): groups named and unnamed, instances of symbols that exist, past the end, negative,
// fractional, and symbols placing themselves (the depth limit); placements mirrored, identity, zero and made-up; parts
// with faces of 0 to 4 corners, keys of their own, uvs; then the parts each comparison gives, part by part, key order
// and every number (Object.is).

import { differ, unfoldTree, type MeshTree } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import { unfoldRouted, unfoldTreeInModule } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../sh3d.wasm", import.meta.url));
check(!wasm.inUse() && unfoldRouted({ symbols: [], top: { parts: [], groups: [], instances: [] } } as unknown as MeshTree).length === 0, "with no module, the routed unfold gives the TypeScript's answer");
await wasm.use(bytes);
check(wasm.inUse(), `sh3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let seed = 20261222;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;
const NUMS = [0, -0, 1, -1, 2, 0.5, -0.25, 3, 1e-9, -1e9, 7];
const num = (): number => (rand() < 0.3 ? pick(NUMS) : Math.round((rand() * 20 - 10) * 8) / 8);

function placement(): number[] {
  const k = int(5);
  if (k === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  if (k === 1) return [-1, 0, 0, 0, 1, 0, 0, 0, 1, 2, -0, 3];
  if (k === 2) return new Array<number>(12).fill(0);
  if (rand() < 0.05) return [1, 2, 3];
  return Array.from({ length: 12 }, num);
}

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
  const p: Record<string, unknown> = rand() < 0.5 ? { name: `p${int(9)}`, xyz, starts } : { xyz, name: "q", starts };
  if (rand() < 0.3) p.uvs = new Float64Array(Array.from({ length: (total / 3) * 2 }, num));
  return p;
}

function node(depth: number, symbols: number): Record<string, unknown> {
  const n: Record<string, unknown> = {
    parts: Array.from({ length: int(3) }, part),
    groups: depth > 0 && rand() < 0.5 ? Array.from({ length: 1 + int(2) }, () => node(depth - 1, symbols)) : [],
    instances: Array.from({ length: int(3) }, () => {
      const r = rand();
      const symbol = r < 0.7 ? int(Math.max(symbols, 1)) : r < 0.8 ? symbols + 1 : r < 0.9 ? -1 : 1.5;
      return { symbol, matrix: placement() };
    }),
  };
  if (rand() < 0.5) (n.groups as Record<string, unknown>[]).forEach((g) => (g.name = pick(["", "A", "B"])));
  return n;
}

function tree(): MeshTree {
  const symbols = int(4);
  const syms = Array.from({ length: symbols }, () => ({ content: node(1, symbols) }));
  if (symbols > 0 && rand() < 0.15) (syms[0]!.content.instances as { symbol: number; matrix: number[] }[]).push({ symbol: 0, matrix: placement() });
  return { symbols: syms, top: node(2, symbols) } as unknown as MeshTree;
}

const TREES = Number(process.env.WASM_CHECK_TREES ?? 500);
const trees = Array.from({ length: TREES }, tree);
let parts = 0;
let diffs = 0;
let routedDiffs = 0;
let first = "";
for (const t of trees) {
  const want = unfoldTree(t);
  const got = unfoldTreeInModule(t, true);
  const routed = unfoldRouted(t);
  parts += want.length;
  const d = differ(got, want);
  if (d) {
    diffs++;
    if (!first) first = d;
  }
  if (differ(routed, want)) routedDiffs++;
}
check(diffs === 0, `unfoldTree in sh3d.wasm: ${trees.length} trees, ${parts.toLocaleString("en")} parts, ${diffs} differences${first ? ` (first: ${first})` : ""}`);
check(routedDiffs === 0, `unfoldRouted (module in use): ${trees.length} trees, ${routedDiffs} differences`);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
