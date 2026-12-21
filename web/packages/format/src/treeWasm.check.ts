// Checks format's Rust ports of unfoldTree, treeFaces and treeLines (rust/src/tree.rs, probe operations 58 to 60) against
// tree.ts itself, to the bit. Run from web/:
//   PATH="$HOME/.cargo/bin:$PATH" npx tsx packages/format/src/treeWasm.check.ts </dev/null
// It builds the probe crate (../rust/probe) to WebAssembly with rustup's cargo, as the other format checks do, then on
// made-up trees (seeded): symbols and groups named and unnamed (a name missing too), instances of symbols that exist,
// that lie past the end, that are negative or fractional, and that place themselves (the depth limit); placements
// mirrored, identity, zero, and with -0 and unit entries; parts with keys of their own in either order, with faces of 0
// to 4 corners, empty parts, and uvs; lines, points and shapes counted. unfoldTree's output is compared part by part
// (key order and every number, Object.is), treeFaces and treeLines by value.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { treeFaces, treeLines, unfoldTree } from "./tree.ts";
import type { MeshTree } from "./mesh.ts";
import { differ, NO_WASM, wasmSlot } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- build and start the probe --------------------------------------------------------------------------------

const packages = fileURLToPath(new URL("../../", import.meta.url));
const env = { ...process.env, PATH: `${homedir()}/.cargo/bin:${process.env.PATH}` };
execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", "rodeo-format-probe", "--quiet"], { cwd: packages, env, stdio: "inherit" });
const bytes = readFileSync(`${packages}target/wasm32-unknown-unknown/release/rodeo_format_probe.wasm`);

const slot = wasmSlot();
check(slot.call(58, 1) === NO_WASM && !slot.inUse(), "with no module, call gives NO_WASM");
await slot.use(bytes);
check(slot.inUse(), `the probe starts (${bytes.length.toLocaleString("en")} bytes)`);
const run = (op: number, input: unknown): unknown => slot.strict(op, input);

// ---- made-up trees ---------------------------------------------------------------------------------------------

let seed = 20261221;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;

const NUMS = [0, -0, 1, -1, 2, 0.5, -0.25, 3, 1e-9, -1e9, NaN, 7];
const num = (): number => (rand() < 0.3 ? pick(NUMS) : Math.round((rand() * 20 - 10) * 8) / 8);

/** a placement of 12 numbers: identity, mirrored, zero, or made-up */
function placement(): number[] {
  const k = int(6);
  if (k === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  if (k === 1) return [-1, 0, 0, 0, 1, 0, 0, 0, 1, 2, -0, 3]; // mirrored in x
  if (k === 2) return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (rand() < 0.05) return [1, 2, 3]; // a short placement: its missing numbers are NaN
  return Array.from({ length: 12 }, num);
}

/** a flat part: faces of 0 to 4 corners, xyz and starts (and sometimes uvs, and keys of its own in either order) */
function part(withGroup: boolean): Record<string, unknown> {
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
  const p: Record<string, unknown> = {};
  if (rand() < 0.3) p.name = `p${int(9)}`;
  if (rand() < 0.3 && withGroup) p.group = pick(["", "A", "B"]);
  if (rand() < 0.2) p.material = { color: [1, 0, 0] };
  p.xyz = xyz;
  p.starts = starts;
  if (rand() < 0.3) p.uvs = new Float64Array(Array.from({ length: (total / 3) * 2 }, num));
  if (rand() < 0.2) p.group = pick(["", "A", "B"]);
  return p;
}

interface Node {
  parts: Record<string, unknown>[];
  groups: Node[];
  instances: { symbol: unknown; matrix: number[]; group?: string }[];
  name?: string;
  lines?: unknown[];
  points?: unknown[];
  shapes?: unknown[];
}

function node(depthLeft: number, symbols: number, top: boolean): Node {
  const n: Node = {
    parts: Array.from({ length: int(3) }, () => part(rand() < 0.5)),
    groups: depthLeft > 0 && rand() < 0.5 ? Array.from({ length: 1 + int(2) }, () => node(depthLeft - 1, symbols, false)) : [],
    instances: Array.from({ length: int(3) }, () => {
      const r = rand();
      const symbol = r < 0.7 ? int(Math.max(symbols, 1)) : r < 0.8 ? symbols + 1 : r < 0.9 ? -1 : pick([1.5, undefined]);
      return { symbol, matrix: placement(), ...(rand() < 0.3 ? { group: pick(["G", ""]) } : {}) };
    }),
  };
  if (rand() < 0.5) {
    const g = pick(["", "A", "B", "C"]);
    n.groups = n.groups.map((x) => ({ ...x, name: g }));
  }
  if (rand() < 0.3) n.lines = Array.from({ length: int(4) }, () => ({ a: [0, 0], b: [1, 1] }));
  if (rand() < 0.2) n.points = Array.from({ length: int(3) }, () => ({ at: [0, 0] }));
  if (rand() < 0.2) n.shapes = Array.from({ length: int(3) }, () => ({ kind: "text" }));
  if (top && rand() < 0.2) n.name = "top";
  return n;
}

function tree(): MeshTree<unknown> {
  const symbols = int(4);
  const syms = Array.from({ length: symbols }, () => ({ content: node(1, symbols, false) }));
  if (symbols > 0 && rand() < 0.15) {
    // a symbol placing itself: the depth limit stops it
    syms[0]!.content.instances.push({ symbol: 0, matrix: placement() });
  }
  const top = node(2, symbols, true);
  return { symbols: syms, top } as unknown as MeshTree<unknown>;
}

// ---- the comparison --------------------------------------------------------------------------------------------

const TREES = Number(process.env.WASM_CHECK_TREES ?? 800);
const trees = Array.from({ length: TREES }, tree);
// a tree with nothing in it, and one with no symbols at all
trees.push({ symbols: [], top: { parts: [], groups: [], instances: [] } } as unknown as MeshTree<unknown>);
trees.push({ symbols: [], top: { parts: [], groups: [], instances: [], lines: [] } } as unknown as MeshTree<unknown>);

let unfoldDiffs = 0;
let unfoldParts = 0;
let firstUnfold = "";
for (const t of trees) {
  const want = unfoldTree(t as unknown as MeshTree<unknown>);
  const got = run(58, t);
  unfoldParts += want.length;
  const d = differ(got, want);
  if (d) {
    unfoldDiffs++;
    if (!firstUnfold) firstUnfold = d;
  }
}
check(unfoldDiffs === 0, `unfoldTree: ${trees.length} trees, ${unfoldParts.toLocaleString("en")} parts, ${unfoldDiffs} differences${firstUnfold ? ` (first: ${firstUnfold})` : ""}`);

const facesDiffs = trees.filter((t) => !Object.is(run(59, t), treeFaces(t as unknown as MeshTree<unknown>))).length;
check(facesDiffs === 0, `treeFaces: ${trees.length} trees, ${facesDiffs} differences`);

const linesDiffs = trees.filter((t) => differ(run(60, t), treeLines(t as unknown as MeshTree<unknown>))).length;
check(linesDiffs === 0, `treeLines: ${trees.length} trees, ${linesDiffs} differences`);

// timing: a large tree, the TypeScript against the module (warm)
{
  const big = { symbols: [{ content: { parts: Array.from({ length: 200 }, () => part(false)), groups: [], instances: [] } }], top: { parts: [], groups: [], instances: Array.from({ length: 2000 }, (_, i) => ({ symbol: 0, matrix: placement().map((x, k) => (k === 0 ? x + i * 0 : x)) })) } } as unknown as MeshTree<unknown>;
  const reps = 5;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) unfoldTree(big);
  const tsMs = (performance.now() - t0) / reps;
  run(58, big);
  t0 = performance.now();
  for (let i = 0; i < reps; i++) run(58, big);
  const modMs = (performance.now() - t0) / reps;
  console.log(`     unfoldTree, 2,000 instances of 200 parts: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms (warm, mean of ${reps})`);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
