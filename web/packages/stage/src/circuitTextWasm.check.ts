// Checks stage.wasm (the Rust in ../rust/src/circuit_text.rs, module 15, ops 1509 to 1513) against the TypeScript bodies of
// circuitText.ts, to the bit, on seeded made-up circuits: points and Corners texts (corners, breakout nodes, hops with
// their radii and bows), texts read back (good, mangled, bad JSON, non-array JSON, odd entries, hop radii that are text,
// null, booleans or lists, lone surrogates in ids, 1e400 numbers), non-finite points, empty lists and long lists (3,000
// points), and automatic hopover on a layer of made-up circuits crossing each other. Each made-up input must reach the
// module (checked strictly) except the handed ones, which are counted. Run from web/:
//   npx tsx packages/stage/src/circuitTextWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  autoHopChangesTs,
  cornersOfTs,
  cornersTextTs,
  encodeAutoHop,
  encodeCorners,
  encodePoints,
  pointsOfTs,
  pointsTextTs,
  type AutoHopCircuit,
  type TextHop,
} from "./circuitText.ts";

let failures = 0;
const seen = { cases: 0, module: 0, handed: 0, points: 0, corners: 0, texts: 0, autoHop: 0, changes: 0, longest: 0 };
const handedAt: Record<string, number> = {};
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../stage.wasm", import.meta.url)));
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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** One op on the module, strictly: its answer, or null when the module hands the input to the TypeScript. */
function strict(op: number, input: unknown, label: string): unknown | null {
  try {
    const out = wasm.strict(op, input);
    seen.module++;
    return out;
  } catch (err) {
    // a text with an unpaired surrogate is never passed to the module (the wrapper runs the TypeScript)
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) {
      seen.handed++;
      handedAt[label] = (handedAt[label] ?? 0) + 1;
      return null;
    }
    throw err;
  }
}

const pairs = (n: readonly number[]): Pt[] => Array.from({ length: n.length / 2 }, (_, i) => ({ x: n[2 * i]!, y: n[2 * i + 1]! }));

// ---- made-up numbers and points ---------------------------------------------------------------------------------

const NUMS = [0, -0, 1, -1, 0.5, -0.5, 0.00005, -0.00005, 0.00015, 1.00005, 2.5e-5, 1e-7, -1e-7, 1e21, 123456.789012, 1 / 3, 2 / 3, 1e-4, 9999.99995, NaN, Infinity, -Infinity];
function num(r: () => number): number {
  const k = r();
  if (k < 0.08) return NUMS[Math.floor(r() * NUMS.length)]!;
  if (k < 0.5) return Math.round((r() * 2 - 1) * 1000 * 1e4) / 1e4;
  return (r() * 2 - 1) * 2000;
}
const point = (r: () => number): Pt => ({ x: num(r), y: num(r) });
const pointsList = (r: () => number, n: number): Pt[] => Array.from({ length: n }, () => point(r));
const IDS = ["c1", "c2", "A-1", "node", "hop", "x\"y", "back\\slash", "é½", "🙂", "", "7", "ccc3"];
const hopOf = (r: () => number): TextHop => ({ id: IDS[Math.floor(r() * IDS.length)]!, radius: r() < 0.9 ? 0.5 + r() * 9 : num(r), down: r() < 0.5 });

// ---- texts, good and mangled -------------------------------------------------------------------------------------

const JUNK = ["", "[]", "null", "{}", "[[1,2]", "[1,2,]", "hello", '"str"', "[1e400,2]", "[[1e400,2],[3,4]]", "[[\"node\",1,\"x\"]]", '[["hop","a\\ud800",3,1]]', '[["hop","a",true,1],["hop","b",null,0]]', '[["hop","a","2.5",1],["hop",7,2,1]]', '[["hop","a",[4],1]]', '[["hop","a",{},1]]', '[["hop","a",2,"1"]]', '[["node",1,2],["node",1e400,3]]', "[[1,2],[\"a\",3],[4,5,6]]", "[[0,0],[1,1]]   ", " \n[[1,2]] "];

function texts(r: () => number): string {
  const k = r();
  if (k < 0.45) return cornersTextTs(pointsList(r, Math.floor(r() * 6)), pointsList(r, Math.floor(r() * 3)), Array.from({ length: Math.floor(r() * 4) }, () => hopOf(r)));
  if (k < 0.6) return pointsTextTs(pointsList(r, Math.floor(r() * 8)));
  if (k < 0.8) return JUNK[Math.floor(r() * JUNK.length)]!;
  // a good text with a stray character taken out or put in
  const base = cornersTextTs(pointsList(r, 3), pointsList(r, 1), [hopOf(r)]);
  const at = Math.floor(r() * (base.length + 1));
  return r() < 0.5 ? base.slice(0, at) + base.slice(at + 1) : base.slice(0, at) + "]" + base.slice(at);
}

// ---- the ops, each on seeded inputs ----------------------------------------------------------------------------------

function pointsCase(points: Pt[]): void {
  seen.cases++;
  seen.points += points.length;
  const want = pointsTextTs(points);
  const got = strict(1509, encodePoints(points), "pointsText");
  if (got !== null) check(got === want, `pointsText ${JSON.stringify(points.slice(0, 3))}: module ${got} TS ${want}`);
}

function cornersCase(corners: Pt[], nodes: Pt[], hops: TextHop[]): void {
  seen.cases++;
  seen.corners += corners.length + nodes.length + hops.length;
  const want = cornersTextTs(corners, nodes, hops);
  const got = strict(1510, encodeCorners(corners, nodes, hops), "cornersText");
  if (got !== null) check(got === want, `cornersText: module ${got} TS ${want}`);
}

function readCase(text: string): void {
  seen.cases++;
  seen.texts += text.length;
  seen.longest = Math.max(seen.longest, text.length);
  const want = pointsOfTs(text);
  const got = strict(1511, { text }, "pointsOf");
  if (got !== null) check(same(pairs(got as number[]), want), `pointsOf ${JSON.stringify(text.slice(0, 80))}`);
  const back = cornersOfTs(text);
  const both = strict(1512, { text }, "cornersOf");
  if (both !== null) {
    const f = both as { corners: number[]; nodes: number[]; hops: [string, number, number][] };
    const made = { corners: pairs(f.corners), nodes: pairs(f.nodes), hops: f.hops.map(([id, radius, down]) => ({ id, radius, down: down === 1 })) };
    check(same(made, back), `cornersOf ${JSON.stringify(text.slice(0, 80))}`);
  }
}

function autoHopCase(circuits: AutoHopCircuit[], index: number, radius: number): void {
  seen.cases++;
  seen.autoHop++;
  const want = autoHopChangesTs({ radius, index, circuits });
  const got = strict(1513, encodeAutoHop({ radius, index, circuits }), "autoHopChanges");
  seen.changes += want.length;
  if (got !== null) check(same(got, want), `autoHopChanges n=${circuits.length} index=${index}: module ${JSON.stringify(got)} TS ${JSON.stringify(want)}`);
}

// ---- seeded runs ------------------------------------------------------------------------------------------------------

const rounds = Number(process.env.CIRCUIT_TEXT_ROUNDS ?? 1);
for (let seed = 1; seed <= 900 * rounds; seed++) {
  const r = prng(seed * 7919);
  pointsCase(pointsList(r, Math.floor(r() * 12)));
  cornersCase(pointsList(r, Math.floor(r() * 6)), pointsList(r, Math.floor(r() * 3)), Array.from({ length: Math.floor(r() * 4) }, () => hopOf(r)));
  for (let k = 0; k < 3; k++) readCase(texts(r));
}
// the texts the editor writes, read back: what a corners text round-trips through
for (let seed = 1; seed <= 300 * rounds; seed++) {
  const r = prng(seed * 104729 + 3);
  const corners = pointsList(r, 1 + Math.floor(r() * 5));
  const nodes = pointsList(r, Math.floor(r() * 3));
  const hops = Array.from({ length: Math.floor(r() * 4) }, () => hopOf(r));
  const text = cornersTextTs(corners, nodes, hops);
  readCase(text);
  cornersCase(corners, nodes, hops);
}
// the hand-written texts: each junk text read, and the bad hop, id and point shapes
for (const t of JUNK) readCase(t);
// the empty lists and the long lists
cornersCase([], [], []);
pointsCase([]);
readCase("[]");
const long = pointsList(prng(42), 3000);
pointsCase(long);
cornersCase(long, long.slice(0, 500), Array.from({ length: 400 }, (_, i) => ({ id: `c${i}`, radius: 1 + (i % 7), down: i % 2 === 0 })));
readCase(cornersTextTs(long, long.slice(0, 500), Array.from({ length: 400 }, (_, i) => ({ id: `c${i}`, radius: 1 + (i % 7), down: i % 2 === 0 }))));
readCase(pointsTextTs(long));

// automatic hopover on a layer of made-up circuits, each with its run and its Corners text
for (let seed = 1; seed <= 800 * rounds; seed++) {
  const r = prng(seed * 31337 + 11);
  const n = 1 + Math.floor(r() * 9);
  const runOf = (): Pt[] => {
    const len = 2 + Math.floor(r() * 4);
    const pts: Pt[] = [];
    for (let i = 0; i < len; i++) pts.push({ x: Math.round(r() * 40) - 20, y: Math.round(r() * 40) - 20 });
    return pts;
  };
  const ids = Array.from({ length: n }, (_, i) => (r() < 0.04 ? "c1" : `c${i + 1}`));
  const circuits: AutoHopCircuit[] = ids.map((id) => {
    const hops = Array.from({ length: Math.floor(r() * 3) }, () => ({ id: r() < 0.7 ? ids[Math.floor(r() * n)]! : "off-layer", radius: 1.5, down: r() < 0.3 }));
    const run = runOf();
    return { id, corners: cornersTextTs(run.slice(0, 2), r() < 0.2 ? [point(r)] : [], hops), run };
  });
  if (r() < 0.03) circuits[0] = { ...circuits[0]!, run: [{ x: NaN, y: 0 }, { x: 1, y: 1 }] };
  autoHopCase(circuits, Math.floor(r() * n), 1.5 * (r() < 0.9 ? 1 : 2));
}
// a few inputs the module hands on, and an index off the list
autoHopCase([], 0, 1.5);
autoHopCase([{ id: "a", corners: "[]", run: [{ x: 0, y: 0 }, { x: 5, y: 0 }] }], 3, 1.5);
autoHopCase([{ id: "a", corners: "[]", run: [{ x: 0, y: 0 }, { x: 5, y: 0 }] }, { id: "b", corners: "[]", run: [{ x: 2, y: -2 }, { x: 2, y: 2 }] }], 1, NaN);

console.log(`${seen.cases} inputs: ${seen.module} answered by the module, ${seen.handed} handed to the TypeScript`);
console.log(`points ${seen.points}, corners and hops ${seen.corners}, texts ${seen.texts} characters (longest ${seen.longest}), autoHop ${seen.autoHop} layers, ${seen.changes} changed texts`);
console.log(`handed by op: ${JSON.stringify(handedAt)}`);
console.log(failures ? `${failures} FAILED` : "all match to the bit");
process.exit(failures ? 1 : 0);
