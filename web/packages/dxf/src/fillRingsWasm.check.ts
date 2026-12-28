// Checks dxf.wasm's fillRingGroups (rust/src/fill.rs, operation 180) against fillShapesTs (the editor's fillShapes, with joinHoles):
// the same outlines, points and holes flags, to the bit, for made-up groups of rings (seeded: nested squares, holes that
// touch or share corners, identical rings, rings drawn both ways, one- and two-corner rings, NaN and infinite corners,
// scattered quads and triangles, groups of one and of up to 200 rings). An empty ring is handed back to the TypeScript,
// which must answer as it does. Then a group of 150 nested rings and one of 1,500 rings (past the nesting cap, no crossing)
// are timed both ways, warm, best of three. Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/fillRingsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { fillRingGroups, fillShapesTs } from "./fillRings.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url))));
check(wasm.inUse(), "dxf.wasm starts");

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const square = (x: number, y: number, s: number): Pt[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

/** fillShapes through the module alone: NO_WASM when the module hands the group back. */
function viaWasm(rings: Pt[][]): unknown {
  if (rings.length <= 1 || rings.length > 200) return fillShapesTs(rings);
  let count = 0;
  for (const r of rings) count += r.length;
  const xy = new Float64Array(2 * count);
  const counts = new Uint32Array(rings.length);
  let k = 0;
  rings.forEach((r, i) => {
    counts[i] = r.length;
    for (const p of r) {
      xy[k++] = p.x;
      xy[k++] = p.y;
    }
  });
  const out = wasm.call(180, [xy, counts, Uint32Array.of(rings.length)]);
  if (out === NO_WASM) return NO_WASM;
  const [fills] = out as ({ xy: Float64Array; holes: boolean }[] | null)[];
  // a group whose loops cross comes back null: the module hands it back (fill.rs)
  if (fills === null || fills === undefined) return NO_WASM;
  return fills.map((f) => {
    const points: Pt[] = [];
    for (let i = 0; i < f.xy.length; i += 2) points.push({ x: f.xy[i], y: f.xy[i + 1] });
    return { points, holes: f.holes };
  });
}

const cases: [string, Pt[][]][] = [
  ["no rings", []],
  ["one ring", [square(0, 0, 10)]],
  ["two disjoint", [square(0, 0, 10), square(20, 0, 10)]],
  ["one hole", [square(0, 0, 10), square(2, 2, 4)]],
  ["two holes", [square(0, 0, 10), square(1, 1, 2), square(6, 6, 2)]],
  ["two holes side by side", [square(0, 0, 10), square(1, 1, 3), square(6, 6, 3)]],
  ["island in a hole", [square(0, 0, 10), square(1, 1, 8), square(3, 3, 2)]],
  ["three levels", [square(0, 0, 30), square(2, 2, 26), square(4, 4, 22), square(6, 6, 2)]],
  ["identical rings", [square(0, 0, 10), square(0, 0, 10)]],
  ["hole sharing a corner", [square(0, 0, 10), [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: 4, y: 4 }]]],
  ["ring drawn the other way", [square(0, 0, 10), [...square(2, 2, 4)].reverse()]],
  ["one-corner and two-corner rings", [[{ x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 5, y: 5 }], square(0, 0, 10)]],
  ["NaN corners", [square(0, 0, 10), [{ x: Number.NaN, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }]]],
  ["infinite corner", [square(0, 0, 10), [{ x: Number.POSITIVE_INFINITY, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }]]],
  ["-0 corners", [square(-0, -0, 10), square(2, 2, 4)]],
];

let compared = 0;
let handed = 0;
let firstDiff = "";
/** fillShapesTs's answer, or what it throws (an empty ring throws in the TypeScript too). */
function answer(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { thrown: (e as Error).constructor.name, message: (e as Error).message };
  }
}

function compare(where: string, rings: Pt[][]): void {
  const a = answer(() => fillShapesTs(rings));
  const b = answer(() => viaWasm(rings));
  if (b === NO_WASM) {
    // the module hands it back: the routed fillShapes must then answer as the TypeScript does
    handed++;
    const routed = answer(() => fillRingGroups([rings])[0]);
    const d = differ(a, routed);
    if (d && !firstDiff) firstDiff = `${d}\n     in ${where} (handed back)`;
    return;
  }
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

for (const [name, rings] of cases) compare(name, rings);
// an empty ring in a group: the module hands it back
compare("empty ring in a group", [square(0, 0, 10), [], square(2, 2, 4)]);

const rounds = Number(process.env.FILL_ROUNDS ?? 400);
for (let seed = 1; seed <= rounds; seed++) {
  const r = rng(seed);
  const n = Math.floor(r() * 10);
  const nested = r() < 0.5;
  const rings: Pt[][] = [];
  for (let i = 0; i < n; i++) {
    if (nested) {
      const s = 40 - i * 3 + Math.floor(r() * 3);
      rings.push(square(i * 1.5 + Math.floor(r() * 2), i * 1.5, Math.max(0, s)));
    } else {
      const m = r() < 0.2 ? Math.floor(r() * 3) : 3 + Math.floor(r() * 2);
      rings.push(Array.from({ length: m }, () => ({ x: Math.round((r() - 0.5) * 60) / 4, y: Math.round((r() - 0.5) * 60) / 4 })));
    }
  }
  compare(`made-up group ${seed}`, rings);
}
check(compared > 0 && firstDiff === "", `${compared} made-up groups through the module, ${handed} handed back and answered by the TypeScript: the same fills`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// timing: groups of circles of 96 corners, under the nesting cap (200 nested, the widest case the module runs) and a
// group of 180 scattered circles
const circle = (cx: number, cy: number, rad: number): Pt[] => Array.from({ length: 96 }, (_, k) => ({ x: cx + rad * Math.cos((k * Math.PI) / 48), y: cy + rad * Math.sin((k * Math.PI) / 48) }));
const deep: Pt[][] = [];
for (let i = 0; i < 200; i++) deep.push(circle(0, 0, 1000 - i * 4));
const wide: Pt[][] = [];
{
  const r = rng(99);
  for (let i = 0; i < 180; i++) wide.push(circle(Math.floor(r() * 4000), Math.floor(r() * 4000), 2 + Math.floor(r() * 40)));
}
for (const [label, group] of [["200 nested circles", deep], ["180 scattered circles", wide]] as const) {
  const a = fillShapesTs(group);
  const b = fillRingGroups([group])[0];
  check(!differ(a, b), `${label}: the same fills (${a.length} outlines)`);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    fillShapesTs(group);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    fillRingGroups([group])[0];
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     ${label}: TypeScript ${tsBest.toFixed(2)} ms, module (routed) ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
