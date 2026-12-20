// Checks attrs_fields.rs (ops 1240 to 1246) against attrs.ts's ...Ts bodies, to the bit: drawsPen, fillPatternBits,
// mixByBits, shownFillColor, solidFillPatch, byClassGroups and byClassGroup, on seeded inputs: attributes with and without
// their line style and weight, colours in both cases and some not colours at all (short, non-ASCII, missing #), bitmap
// rows whole and fractional, flags with every group bit, NaN, -0 and undefined. Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/attrsWasm.check.ts </dev/null (ATTRS_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import {
  byClassGroupTs,
  byClassGroupsTs,
  drawsPenTs,
  fillPatternBitsTs,
  mixByBitsTs,
  shownFillColorTs,
  solidFillPatchTs,
} from "./attrs.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.ATTRS_ROUNDS ?? 20000);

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

const rnd = rng(0xa77);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const NUMS = [0, -0, 1, 2, 3, 35, 34, -1, 255, 1.5, Number.NaN];
const num = (): number => (rnd() < 0.8 ? Math.floor(rnd() * 8) - 1 : pick(NUMS));

const HEX = "0123456789abcdef";
function hexColor(): string {
  let s = "#";
  for (let i = 0; i < 6; i++) s += HEX[Math.floor(rnd() * 16)];
  return rnd() < 0.3 ? s.toUpperCase() : s;
}
function colour(): string {
  const x = rnd();
  if (x < 0.8) return hexColor();
  return pick(["#abc", "", "#zzzzzz", "##112233", "#11223", "#112233\n", "#éé2233", "red", "#1122334", " #112233"]);
}
function bitsList(): number[] {
  const n = pick([0, 1, 4, 8, 8, 8, 9]);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = rnd();
    out.push(x < 0.85 ? Math.floor(rnd() * 256) : x < 0.93 ? 255 : pick([0.5, -1, 300, 9007199254740993]));
  }
  return out;
}

const KEYS = ["lineWeight", "penFore", "penBack", "lineStyle", "fillFore", "fillBack", "fillPattern", "fillOpacity", "penOpacity"] as const;
function attrs(): Record<string, number> {
  const a: Record<string, number> = {};
  for (const k of KEYS) if (rnd() < 0.9) a[k] = rnd() < 0.5 ? num() : Math.floor(rnd() * 300) - 20;
  return a;
}

for (let round = 0; round < ROUNDS; round++) {
  const a = rnd() < 0.05 ? (rnd() < 0.5 ? null : undefined) : attrs();
  compare(1240, [a], () => drawsPenTs(a as never), "drawsPen");

  const pattern = rnd() < 0.5 ? pick([35, 35, 34, 2, 1, 0]) : pick(NUMS);
  compare(1241, [pattern], () => fillPatternBitsTs(pattern), "fillPatternBits");

  const fore = colour();
  const back = colour();
  const bits = bitsList();
  compare(1242, [fore, back, bits], () => mixByBitsTs(fore, back, bits), "mixByBits");
  if (rnd() < 0.3) {
    const bits35 = [...(fillPatternBitsTs(35) as number[])];
    const fc = hexColor();
    const bc = hexColor();
    compare(1242, [fc, bc, bits35], () => mixByBitsTs(fc, bc, bits35), "mixByBits pattern 35");
  }

  const shown_ = {
    fillPattern: rnd() < 0.5 ? pick([1, 2, 2, 0, Number.NaN, -0]) : num(),
    fillFore: num(),
    fillBack: num(),
  };
  compare(1243, [shown_], () => shownFillColorTs(shown_ as never), "shownFillColor");

  const color = rnd() < 0.9 ? num() : (undefined as unknown as number);
  compare(1244, [color], () => solidFillPatchTs(color), "solidFillPatch");

  const flags = rnd() < 0.85 ? Math.floor(rnd() * 1024) : pick([-1, 1.5, Number.NaN, 0, -0, 65536, 2 ** 40 + 8]);
  compare(1245, [flags], () => byClassGroupsTs(flags), "byClassGroups");

  const key = rnd() < 0.85 ? pick(KEYS) : pick(["constructor", "", "toString", "lineweight", "fillColor", "lineStyle\u0000"]);
  compare(1246, [key], () => byClassGroupTs(key as never), "byClassGroup");
}

// Fixed cases: every group flag alone and in pairs, every key, and the pattern-35 colour mix on common colours.
for (let f = 0; f < 1024; f++) compare(1245, [f], () => byClassGroupsTs(f), `byClassGroups ${f}`);
for (const k of KEYS) compare(1246, [k], () => byClassGroupTs(k), `byClassGroup ${k}`);
compare(1242, ["#ffffff", "#000000", [0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50]], () => mixByBitsTs("#ffffff", "#000000", [0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50]), "mix 35 black and white");

if (shown.length) console.log(shown.join("\n"));
console.log(
  `attrsWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`attrsWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("attrsWasm: all match");
}

const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 2000; i++) f();
  const n = 100000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  console.log(`  ${label}: ${(((performance.now() - t0) * 1000) / n).toFixed(2)} us per call`);
};
time("mixByBits TS", () => mixByBitsTs("#102030", "#f0e0d0", [0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50]));
time("mixByBits module", () => wasm.call(1242, ["#102030", "#f0e0d0", [0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50]]));
time("byClassGroups TS", () => byClassGroupsTs(255));
time("byClassGroups module", () => wasm.call(1245, [255]));
