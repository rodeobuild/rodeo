// Checks the story readers and writers (rust/src/readers.rs, operations 540 to 543, which stories.rs holds) against stories.ts's
// ...Ts bodies, to the bit: made-up story records built by newStoryTs with seeded suffixes (plain, empty, accented, with
// surrogates), elevations and levels, then cut short, with bytes changed, and with changes of every part (suffix,
// elevation, renamed layers, levels added, moved and removed). A hand-off counts and is not compared; a TypeScript that
// throws must be matched by a hand-off. Run from web/: node --expose-gc --import tsx packages/vwx/src/storiesWasm.check.ts </dev/null
// (STORY_ROUNDS seeded cases, default 3,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { newStoryTs, readStoryTs, storyRoundTripsTs, writeStoryTs } from "./stories.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.STORY_ROUNDS ?? 3000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

const rnd = rng(1390);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const SUFFIXES = ["", "Level", "Ünï", "Floor 2", "x\"y", "tab\there", "ß😀", " "];
const LAYERS = ["", "A-WALL", "Ceiling", "é", "B"];

/** Runs op through the module and compares with the TypeScript body's answer (a body that throws must hand over). */
function same(label: string, op: number, input: unknown[], ts: () => unknown): void {
  let want: unknown;
  let tsThrew = false;
  try {
    want = ts();
  } catch {
    tsThrew = true;
  }
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript || tsThrew) counts.handedOver++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  if (tsThrew) return fail(`${label}: the TypeScript threw but the module answered`);
  counts.compared++;
  if (want !== null && want !== undefined && want !== false) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) fail(`${label}: ${d}`);
}

/** A made-up header (the record's first 0x50 bytes, with the tag's place zeroed) for newStoryTs. */
function header(): Uint8Array {
  const h = new Uint8Array(0x50 + 4);
  for (let i = 0; i < h.length; i++) h[i] = Math.floor(rnd() * 256);
  return h;
}

for (let i = 0; i < ROUNDS; i++) {
  const suffix = pick(SUFFIXES);
  const elevation = pick([0, 3000, -150.25, 1e9, NaN]);
  const like = header();
  const d = newStoryTs(like, suffix, elevation);
  same(`new ${i}`, 543, [like, suffix, elevation], () => newStoryTs(like, suffix, elevation));
  same(`read ${i}`, 540, [d], () => readStoryTs(d));
  same(`round trip ${i}`, 542, [d], () => storyRoundTripsTs(d));

  const n = Math.floor(rnd() * 4);
  const levels: { from?: number; type: string; elevation: number; layer: string }[] = [];
  for (let k = 0; k < n; k++) levels.push({ type: pick(["Finish", "Slab", "Top"]), elevation: pick([0, 120.5, -7.25]), layer: pick(LAYERS) });
  const change: Record<string, unknown> = {};
  if (rnd() < 0.5) change.suffix = pick(SUFFIXES);
  if (rnd() < 0.5) change.elevation = pick([0, 3000, -150.25, NaN]);
  if (rnd() < 0.5) change.layers = new Map([[pick(LAYERS), pick(LAYERS)]]);
  if (rnd() < 0.7) change.levels = levels;
  same(`write ${i}`, 541, [d, change], () => writeStoryTs(d, change as never));

  // a record with levels: write them, then read and change again
  const withLevels = (() => {
    try {
      return writeStoryTs(d, { levels: [{ type: "Finish", elevation: 0, layer: "A" }, { type: "Slab", elevation: 120.5, layer: "B", from: 0 }] } as never);
    } catch {
      return d;
    }
  })();
  same(`read levels ${i}`, 540, [withLevels], () => readStoryTs(withLevels));
  same(`write levels ${i}`, 541, [withLevels, { layers: new Map([["A", "C"]]), levels: [{ type: "Top", elevation: 9, layer: "Z", from: 1 }] }], () =>
    writeStoryTs(withLevels, { layers: new Map([["A", "C"]]), levels: [{ type: "Top", elevation: 9, layer: "Z", from: 1 }] } as never),
  );

  // damaged records: cut short or with a byte changed
  const cut = d.subarray(0, Math.floor(rnd() * d.length));
  same(`cut read ${i}`, 540, [cut], () => readStoryTs(cut));
  same(`cut round trip ${i}`, 542, [cut], () => storyRoundTripsTs(cut));
  const bent = new Uint8Array(d);
  bent[Math.floor(rnd() * bent.length)] = Math.floor(rnd() * 256);
  same(`bent read ${i}`, 540, [bent], () => readStoryTs(bent));
  same(`bent round trip ${i}`, 542, [bent], () => storyRoundTripsTs(bent));
}

console.log(`storiesWasm: compared ${counts.compared} with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `storiesWasm: ${failures} failures` : "storiesWasm: all match");
if (failures) process.exit(1);
