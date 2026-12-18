// Checks space_rings.rs (ops 1230 to 1236) against space.ts's ...Ts bodies, to the bit: cleanRing, signedArea, perimeterOf,
// centroidOf, insideRing, roomSides and figuresOf on seeded rings: whole and fractional corners, repeats, corners within
// 1e-3 of their neighbour, a ring that closes on its first corner, collinear and self-crossing rings, empty, one- and
// two-corner rings, NaN and -0 coordinates, and gross rings that are null, short or whole. Then the time of both sides,
// warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/spaceWasm.check.ts </dev/null
// (SPACE_ROUNDS seeded cases of each, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { centroidOfTs, cleanRingTs, figuresOfTs, insideRingTs, perimeterOfTs, roomSidesTs, signedAreaTs } from "./space.ts";
import type { Pt } from "./index.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.SPACE_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

function compare(op: number, input: unknown[], want: () => unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const w = want();
  if (Array.isArray(w) ? w.length > 0 : w !== null && w !== undefined) counts.nonEmpty++;
  const d = differ(got, w);
  if (d) fail(`${label}: ${d}`);
}

const rnd = rng(0x5ace);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const NUMS = [0, -0, 1, -1, 0.5, 1e-3, 1.0005, 1e4, -2500, Number.NaN];
function coord(): number {
  const x = rnd();
  if (x < 0.7) return Math.floor(rnd() * 21) * 100 - 500;
  if (x < 0.85) return pick(NUMS);
  return (rnd() - 0.5) * 9000;
}
function ring(): Pt[] {
  const n = pick([0, 1, 2, 3, 3, 4, 4, 5, 6, 8, 12]);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const last = out[out.length - 1];
    if (last && rnd() < 0.15) out.push({ x: last.x, y: last.y });
    else if (last && rnd() < 0.1) out.push({ x: last.x + 0.0005, y: last.y });
    else out.push({ x: coord(), y: coord() });
  }
  if (out.length > 2 && rnd() < 0.2) out.push({ x: out[0]!.x, y: out[0]!.y });
  return out;
}
function rectRing(): Pt[] {
  const w = Math.floor(rnd() * 80) * 50 + 100;
  const h = Math.floor(rnd() * 80) * 50 + 100;
  const x0 = Math.floor(rnd() * 40) * 50;
  const y0 = Math.floor(rnd() * 40) * 50;
  return [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y0 + h },
    { x: x0, y: y0 + h },
  ];
}
function point(): Pt {
  return { x: coord(), y: coord() };
}
function gross(): Pt[] | null | undefined {
  const x = rnd();
  if (x < 0.25) return null;
  if (x < 0.35) return undefined;
  if (x < 0.5) return ring().slice(0, 2);
  return rnd() < 0.5 ? rectRing() : ring();
}
function height(): number {
  const x = rnd();
  if (x < 0.8) return Math.floor(rnd() * 40) * 125 - 300;
  return pick([0, -0, Number.NaN, Number.POSITIVE_INFINITY, 2750.5, 1e9]);
}

const sameRing = (r: Pt[]): Pt[] => r.map((p) => ({ x: p.x, y: p.y }));

for (let round = 0; round < ROUNDS; round++) {
  const r = rnd() < 0.5 ? ring() : rectRing();
  const p = point();
  const rr = sameRing(r);
  compare(1230, [r], () => cleanRingTs(rr), "cleanRing");
  compare(1231, [r], () => signedAreaTs(rr), "signedArea");
  compare(1232, [r], () => perimeterOfTs(rr), "perimeterOf");
  compare(1233, [r], () => centroidOfTs(rr), "centroidOf");
  compare(1234, [p, r], () => insideRingTs(p, rr), "insideRing");
  compare(1235, [r], () => roomSidesTs(rr), "roomSides");
  const g = gross();
  const h1 = height();
  const h2 = height();
  compare(1236, [r, g, h1, h2], () => figuresOfTs(rr, g ?? null, h1, h2), "figuresOf");
}

// The routed exports themselves, on a few fixed rings, so a wrapper slip shows up without the seeded cases.
const square: Pt[] = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 0, y: 3000 },
];
compare(1231, [square], () => signedAreaTs(square), "fixed signedArea");
compare(1232, [square], () => perimeterOfTs(square), "fixed perimeterOf");
compare(1236, [square, null, 2700, 3000], () => figuresOfTs(square, null, 2700, 3000), "fixed figuresOf");

// Each module's count: the first 40 disagreements, then the totals.
if (shown.length) console.log(shown.join("\n"));
console.log(
  `spaceWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`spaceWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("spaceWasm: all match");
}

// Warm timing, TypeScript against the module, on a six-corner ring.
const T: Pt[] = [
  { x: 0, y: 0 },
  { x: 3000, y: 0 },
  { x: 3000, y: 1200 },
  { x: 1500, y: 1500 },
  { x: 0, y: 1200 },
  { x: 0, y: 0.5 },
];
const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 2000; i++) f();
  const n = 100000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  const us = ((performance.now() - t0) * 1000) / n;
  console.log(`  ${label}: ${us.toFixed(2)} us per call`);
};
time("figuresOf TS", () => figuresOfTs(T, null, 2700, 3000));
time("figuresOf module", () => wasm.call(1236, [T, null, 2700, 3000]));
time("cleanRing TS", () => cleanRingTs(T));
time("cleanRing module", () => wasm.call(1230, [T]));
