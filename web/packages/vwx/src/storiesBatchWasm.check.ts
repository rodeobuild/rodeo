// Checks the batched story writer (rust/src/readers.rs, op 1432, writeStories) against stories.ts's writeStoryTs run record by
// record, to the bit: 1,200 seeded made-up lists of story records (made by newStoryTs, with levels), each list written with
// one seeded change (suffix, elevation, renamed layers, levels), and some lists with one record cut short or bent. A list
// where the TypeScript throws must be handed over by the module; every other list must match text for text. Then the
// whole-file check: a made-up drawing with stories is edited the same way with the module on and off (a child process with
// WASM_OFF=1), and the two files must have the same sha256. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/storiesBatchWasm.check.ts </dev/null
// (BATCH_ROUNDS lists, default 1,200.)

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { newStoryTs, writeStories, writeStoryTs } from "./stories.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const WASM_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
const SELF = fileURLToPath(import.meta.url);

// the whole-file mode: a child with the module off writes the same drawing, and the parent compares the sha256
if (process.env.STORIES_BATCH_FILE) {
  // GUIDs come from crypto.getRandomValues: seed it the way importPlace.check.ts does, so both children draw the same bytes
  let seed = 1;
  // Math.random picks fresh addresses (edit.ts), so it is seeded the same way
  Math.random = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  Object.defineProperty(globalThis.crypto, "getRandomValues", {
    configurable: true,
    writable: true,
    value: <T extends ArrayBufferView | null>(b: T): T => {
      const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
      for (let i = 0; i < u.length; i++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        u[i] = seed & 0xff;
      }
      return b;
    },
  });
  if (process.env.WASM_OFF !== "1") await wasm.use(readFileSync(WASM_PATH));
  const bytes = editedDrawing();
  if (process.env.STORIES_BATCH_OUT) writeFileSync(process.env.STORIES_BATCH_OUT, bytes);
  console.log(`FILE ${sha256(bytes)}`);
  process.exit(0);
}

await wasm.use(readFileSync(WASM_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.BATCH_ROUNDS ?? 1200);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { lists: 0, records: 0, handedOver: 0 };

const rnd = rng(1432);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const SUFFIXES = ["", "Level", "Ünï", "Floor 2", "x\"y", "ß😀"];
const LAYERS = ["", "A-WALL", "Ceiling", "é", "B"];
const HEADER_BYTES = 0x50 + 4;

function header(): Uint8Array {
  const h = new Uint8Array(HEADER_BYTES);
  for (let i = 0; i < h.length; i++) h[i] = Math.floor(rnd() * 256);
  return h;
}

function changeOf(): Record<string, unknown> {
  const change: Record<string, unknown> = {};
  if (rnd() < 0.5) change.suffix = pick(SUFFIXES);
  if (rnd() < 0.5) change.elevation = pick([0, 3000, -150.25, NaN]);
  if (rnd() < 0.6) change.layers = new Map([[pick(LAYERS), pick(LAYERS)]]);
  if (rnd() < 0.6) {
    const levels: { type: string; elevation: number; layer: string }[] = [];
    const n = Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) levels.push({ type: ["Finish", "Slab", "Top"][k], elevation: pick([0, 120.5, -7.25]), layer: pick(LAYERS) });
    change.levels = levels;
  }
  return change;
}

for (let i = 0; i < ROUNDS; i++) {
  const n = 1 + Math.floor(rnd() * 5);
  const ds: Uint8Array[] = [];
  for (let k = 0; k < n; k++) ds.push(newStoryTs(header(), pick(SUFFIXES), pick([0, 3000, -150.25])));
  if (rnd() < 0.15) {
    const k = Math.floor(rnd() * n);
    const bent = new Uint8Array(ds[k]);
    bent[Math.floor(rnd() * bent.length)] = Math.floor(rnd() * 256);
    ds[k] = rnd() < 0.5 ? ds[k].subarray(0, Math.floor(rnd() * ds[k].length)) : bent;
  }
  const change = changeOf();
  counts.lists++;
  counts.records += n;

  let want: Uint8Array[] | null = null;
  try {
    want = ds.map((d) => writeStoryTs(d, change as never));
  } catch {
    want = null;
  }
  let got: unknown;
  try {
    got = wasm.strict(1432, [ds, change]);
  } catch (e) {
    if (want === null && e instanceof HandedToTypeScript) counts.handedOver++;
    else if (want === null) counts.handedOver++;
    else fail(`list ${i}: the module threw (${(e as Error).message}) where the TypeScript answers`);
    continue;
  }
  if (want === null) {
    fail(`list ${i}: the TypeScript threw but the module answered`);
    continue;
  }
  const d = differ(got, want);
  if (d) fail(`list ${i}: ${d}`);
}

// the routed writer (writeStories) gives the same as the TypeScript too
{
  const ds = [newStoryTs(header(), "A", 0), newStoryTs(header(), "B", 3000)];
  const change = { suffix: "Routed" };
  const d = differ(writeStories(ds, change), ds.map((x) => writeStoryTs(x, change)));
  if (d) fail(`writeStories routed: ${d}`);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// a made-up drawing with stories and levels on two design layers, edited the same way: the layer named "Ground" is renamed,
// which rewrites every story level at it (renameStoryLevels, the batch)
function editedDrawing(): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "stories-batch.vwx");
  // a design layer only takes a level when it is on that story (setLayerStory), so each story gets its own two layers
  const made: { ground: string; upper: string }[] = [];
  for (let k = 0; k < 6; k++) {
    const ground = s.createLayer(`Ground ${k}`);
    const upper = s.createLayer(`Upper ${k}`);
    const idx = s.createStory(`S${k}`, `Story ${k}`, 3000 * k);
    s.setLayerStory(ground, idx);
    s.setLayerStory(upper, idx);
    s.editStory(idx, { levels: [{ type: "Finish", elevation: 0, layer: `Ground ${k}` }, { type: "Slab", elevation: 120.5, layer: k % 2 ? `Upper ${k}` : "" }] } as never);
    made.push({ ground, upper });
  }
  s.renameLayer(made[0].ground, "Terrain");
  s.renameLayer(made[1].upper, "Roof");
  return s.doc.toBytes();
}

// the same drawing with the module off, in a child process
const here = editedDrawing();
const withModule = sha256(here);
const off = execFileSync(process.execPath, ["--import", "tsx", SELF], {
  env: { ...process.env, STORIES_BATCH_FILE: "1", WASM_OFF: "1" },
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const on = execFileSync(process.execPath, ["--import", "tsx", SELF], {
  env: { ...process.env, STORIES_BATCH_FILE: "1", WASM_OFF: "0" },
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const offHash = off.match(/FILE ([0-9a-f]{64})/)?.[1];
const onHash = on.match(/FILE ([0-9a-f]{64})/)?.[1];
console.log(`whole file: module on ${onHash} (this process ${withModule.slice(0, 12)}), off ${offHash}`);
if (!offHash || offHash !== onHash) fail("whole file: the module-on and module-off drawings differ");

console.log(`storiesBatchWasm: ${counts.lists} lists, ${counts.records} records compared with the module strict; ${counts.handedOver} handed over`);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `storiesBatchWasm: ${failures} failures` : "storiesBatchWasm: all match");
if (failures) process.exit(1);
