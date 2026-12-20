// Checks the schematic's circuit text and automatic hopover (now the stage package's circuitText.ts: pointsOf, cornersOf,
// pointsText, cornersText and autoHopChanges, module 15 ops 1509 to 1513 with their TypeScript bodies) against main's own
// code, frozen as circuitTextMain.ref.ts from main 8a81afc33, to the bit: over seeded made-up Corners and Path texts
// (corners, breakout nodes, hops, junk, long lists), and over seeded layers of circuits crossing one another, each hopover
// worked out for every circuit in turn the way hopAllCircuits runs it. Then times the package against main's code for a
// typical schematic. The module is checked to take each made-up layer (strictly). Run from web/:
//   npx tsx src/features/theatre/connectcad/circuitText.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "@rodeo.build/stage/wasm";
import { autoHopChanges, autoHopChangesTs, cornersOf, cornersOfTs, cornersText, encodeAutoHop, pointsOf, pointsText, type AutoHopCircuit, type TextHop } from "@rodeo.build/stage/circuitText";
import type { Pt } from "@rodeo.build/vwx";
import { cornersText as mainCornersText, hopsOf as mainHopsOf, mainAutoHopWrites, nodesOf as mainNodesOf, pointsOf as mainPointsOf, pointsText as mainPointsText, type MainCircuit } from "./circuitTextMain.ref.ts";

let failures = 0;
const seen = { texts: 0, writes: 0, layers: 0, handed: 0, module: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../../../../packages/stage/stage.wasm", import.meta.url)));
check(wasm.inUse(), "stage.wasm is in use");

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Equal to the bit, key by key in order (Object.is for numbers). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const NUMS = [0, -0, 0.00005, -0.00005, 1e21, 1e-7, 1 / 3, 9999.99995, NaN, Infinity];
function num(r: () => number): number {
  const k = r();
  if (k < 0.06) return NUMS[Math.floor(r() * NUMS.length)]!;
  return Math.round((r() * 2 - 1) * 60 * 1e4) / 1e4;
}
const pt = (r: () => number): Pt => ({ x: num(r), y: num(r) });
const ids = ["c1", "c2", "c3", "c4", "é", "q\"", "7", "c9"];
const hop = (r: () => number): TextHop => ({ id: ids[Math.floor(r() * ids.length)]!, radius: r() < 0.9 ? 1 + r() * 4 : num(r), down: r() < 0.4 });

// texts the editor writes, and what it reads back, checked against main's functions
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 7717);
  const corners = Array.from({ length: Math.floor(r() * 7) }, () => pt(r));
  const nodes = Array.from({ length: Math.floor(r() * 3) }, () => pt(r));
  const hops = Array.from({ length: Math.floor(r() * 4) }, () => hop(r));
  const text = cornersText(corners, nodes, hops);
  check(text === mainCornersText(corners, nodes, hops), `cornersText seed ${seed}`);
  check(pointsText(corners) === mainPointsText(corners), `pointsText seed ${seed}`);
  const read = cornersOf(text);
  check(same(read.corners, mainPointsOf(text)) && same(read.nodes, mainNodesOf(text)) && same(read.hops, mainHopsOf(text)), `cornersOf seed ${seed}`);
  check(same(pointsOf(text), mainPointsOf(text)), `pointsOf seed ${seed}`);
  seen.texts++;
}
// junk texts, read both ways
for (const t of ["", "[]", "null", "[[1,2]", "[[\"hop\",\"a\",\"3\",1],[\"hop\",\"b\",null,1],[\"node\",2,3]]", "[[1e400,2],[3,4]]", "{}", "[[\"hop\",\"a\",[4],1]]", " [[0,0]] "]) {
  check(same(cornersOf(t).nodes, mainNodesOf(t)) && same(cornersOf(t).hops, mainHopsOf(t)) && same(pointsOf(t), mainPointsOf(t)), `junk ${JSON.stringify(t)}`);
}

/** main's hopAllCircuits over a layer: each circuit's hopover in turn, the writes applied to the layer as the editor makes them. */
function mainAll(list: MainCircuit[], radius: number): Map<string, string> {
  const texts = new Map(list.map((c) => [c.id, c.corners] as const));
  for (let k = 0; k < list.length; k++) {
    const now = list.map((c) => ({ ...c, corners: texts.get(c.id)! }));
    for (const w of mainAutoHopWrites(now, k, radius)) texts.set(w.id, w.corners);
  }
  return texts;
}
function packageAll(list: AutoHopCircuit[], radius: number): Map<string, string> {
  const texts = new Map(list.map((c) => [c.id, c.corners] as const));
  for (let k = 0; k < list.length; k++) {
    const now = list.map((c) => ({ ...c, corners: texts.get(c.id)! }));
    for (const w of autoHopChanges({ radius, index: k, circuits: now })) texts.set(w.id, w.corners);
  }
  return texts;
}

// layers of made-up circuits: a run each, with hops among the circuits of the layer (and off it), some runs crossing
for (let seed = 1; seed <= 600; seed++) {
  const r = prng(seed * 2654435761);
  const n = 1 + Math.floor(r() * 10);
  const layer = Array.from({ length: n }, (_, i) => `c${i + 1}`);
  const run = (): Pt[] => Array.from({ length: 2 + Math.floor(r() * 4) }, () => ({ x: Math.round(r() * 40) - 20, y: Math.round(r() * 40) - 20 }));
  const list: AutoHopCircuit[] = layer.map((id) => {
    const hops = Array.from({ length: Math.floor(r() * 3) }, () => ({ id: r() < 0.8 ? layer[Math.floor(r() * n)]! : "elsewhere", radius: 1.5, down: r() < 0.3 }));
    const pts = run();
    return { id, corners: cornersText(pts.slice(0, 2), r() < 0.2 ? [pt(r)] : [], hops), run: pts };
  });
  const radius = 1.5 * (r() < 0.8 ? 1 : 2);
  // main's writes for each circuit, against the module's, for the layer as it stands
  const at = Math.floor(r() * n);
  const want = mainAutoHopWrites(list.map((c) => ({ ...c })), at, radius);
  const got = autoHopChanges({ radius, index: at, circuits: list });
  seen.writes += want.length;
  seen.layers++;
  check(same(got, want), `autoHop layer ${seed} index ${at}`);
  const wantAll = mainAll(list.map((c) => ({ ...c })), radius);
  const gotAll = packageAll(list, radius);
  check(same([...gotAll], [...wantAll]), `hopAllCircuits layer ${seed}`);
  try {
    wasm.strict(1513, encodeAutoHop({ radius, index: at, circuits: list }));
    seen.module++;
  } catch (err) {
    if (!(err instanceof HandedToTypeScript)) throw err;
    seen.handed++;
  }
}

// timing: a typical schematic (400 circuits, 3 hops each, runs of 4 points), main's code against the package
const big = prng(99);
const circuits: AutoHopCircuit[] = Array.from({ length: 400 }, (_, i) => {
  const pts = Array.from({ length: 4 }, () => ({ x: big() * 400, y: big() * 300 }));
  const hops = Array.from({ length: 3 }, () => ({ id: `c${Math.floor(big() * 400) + 1}`, radius: 1.5, down: false }));
  return { id: `c${i + 1}`, corners: cornersText(pts.slice(1, 3), [], hops), run: pts };
});
const mainList: MainCircuit[] = circuits.map((c) => ({ ...c }));
function time(f: () => unknown, reps: number): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return ((performance.now() - t0) / reps) * 1000;
}
const tMain = time(() => mainAutoHopWrites(mainList, 200, 1.5), 40);
const tPkg = time(() => autoHopChanges({ radius: 1.5, index: 200, circuits }), 40);
const tPkgTs = time(() => autoHopChangesTs({ radius: 1.5, index: 200, circuits }), 40);
console.log(`autoHop, one circuit on a 400-circuit layer: main ${tMain.toFixed(1)} us, package (module) ${tPkg.toFixed(1)} us, package TypeScript ${tPkgTs.toFixed(1)} us`);
const texts = circuits.map((c) => c.corners);
const tRead = time(() => texts.forEach((t) => cornersOf(t)), 20);
const tReadMain = time(() => texts.forEach((t) => (mainHopsOf(t), mainNodesOf(t), mainPointsOf(t))), 20);
const tReadTs = time(() => texts.forEach((t) => cornersOfTs(t)), 20);
console.log(`read 400 Corners texts: main ${(tReadMain / 1000).toFixed(2)} ms, package (module) ${(tRead / 1000).toFixed(2)} ms, package TypeScript ${(tReadTs / 1000).toFixed(2)} ms`);

console.log(`${seen.texts} seeded texts, ${seen.layers} layers, ${seen.writes} changed texts (main's writes), ${seen.module} layers taken by the module, ${seen.handed} handed`);
console.log(failures ? `${failures} FAILED` : "all match main to the bit");
process.exit(failures ? 1 : 0);
