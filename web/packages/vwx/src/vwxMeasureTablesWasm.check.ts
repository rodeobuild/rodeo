// Checks vwx_measure.rs's fontEntries (op 1371) and the meshWords core (op 1372) against vwxMeasure.ts's ...Ts bodies, to
// the bit: made-up font lists and meshes with seeded counts, names with 0 terminators, lone surrogates and bytes past the
// end, and every cut length of a mesh and a font list from 0 to 0x100 bytes. A hand-off counts and is not compared. Then
// the time of both sides, warm. (The sweep angles are checked in vwxMeasureWasm.check.ts.)
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxMeasureTablesWasm.check.ts </dev/null
// (MEASURE_ROUNDS seeded cases of each, default 4,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { fontEntries, fontEntriesTs, meshWords, meshWordsTs } from "./vwxMeasure.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.MEASURE_ROUNDS ?? 4000);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

/** meshWords composed from the module's core, as the wrapper composes it. */
function meshFromModule(d: Uint8Array): unknown {
  const p = wasm.strict(1372, [d]) as { count: number; words: number[]; lo8c: number; hi8c: number; lo94: number; hi94: number };
  return { count: p.count, words: p.words, at8c: (BigInt(p.hi8c) << 32n) | BigInt(p.lo8c), at94: (BigInt(p.hi94) << 32n) | BigInt(p.lo94) };
}

function compare(label: string, mod: () => unknown, ts: () => unknown): void {
  // a TypeScript body that throws (a read past the end) is matched by a hand-off: the module must not answer
  let want: unknown;
  let tsThrew = false;
  try {
    want = ts();
  } catch {
    tsThrew = true;
  }
  let got: unknown;
  try {
    got = mod();
  } catch (e) {
    if (e instanceof HandedToTypeScript || tsThrew) counts.handedOver++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  if (tsThrew) {
    fail(`${label}: the TypeScript threw but the module answered`);
    return;
  }
  counts.compared++;
  if (Array.isArray(want) ? want.length > 0 : true) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) fail(`${label}: ${d}`);
}

const r = rng(7);
const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
const bytesOf = (n: number): Uint8Array => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(r() * 256);
  return b;
};

/** a made-up font list: a u16 count, then 518-byte entries with short names (sometimes with surrogates) */
function fontList(entries: number, extra: number): Uint8Array {
  const b = bytesOf(0x52 + 518 * entries + extra);
  b[0x50] = entries & 255;
  b[0x51] = entries >> 8;
  for (let i = 0; i < entries; i++) {
    const p = 0x52 + 518 * i;
    const len = Math.floor(r() * 12);
    for (let k = 0; k < len; k++) {
      const c = r() < 0.05 ? pick([0xd800, 0xdc00, 0xfffe]) : 0x20 + Math.floor(r() * 90);
      b[p + 4 + 2 * k] = c & 255;
      b[p + 5 + 2 * k] = c >> 8;
    }
    if (r() < 0.8 && p + 4 + 2 * len + 1 < p + 514) {
      b[p + 4 + 2 * len] = 0;
      b[p + 5 + 2 * len] = 0;
    }
  }
  return b;
}

for (let i = 0; i < ROUNDS; i++) {
  const entries = Math.floor(r() * 6);
  const fl = fontList(entries, pick([0, 0, 1, 3, 517]));
  compare(`fontEntries ${i}`, () => wasm.strict(1371, [fl]), () => fontEntriesTs(fl));
  compare(`fontEntries wrapper ${i}`, () => fontEntries(fl), () => fontEntriesTs(fl));

  const n = pick([0, 0x50, 0x60, 0xd0, 0xd4, 0xd8, 0xe0, 0x100, 0x200 + Math.floor(r() * 400)]);
  const mesh = bytesOf(n);
  if (n > 0xd3) {
    const cnt = pick([0, 1, 3, 7, 1000, 0xffffffff]);
    mesh[0xd0] = cnt & 255;
    mesh[0xd1] = (cnt >>> 8) & 255;
    mesh[0xd2] = (cnt >>> 16) & 255;
    mesh[0xd3] = (cnt >>> 24) & 255;
  }
  compare(`meshWords ${i}`, () => meshFromModule(mesh), () => meshWordsTs(mesh));
  compare(`meshWords wrapper ${i}`, () => meshWords(mesh), () => meshWordsTs(mesh));
}

// every cut length, with a whole vertex count
for (let n = 0; n <= 0x100; n++) {
  const b = bytesOf(n);
  if (n > 0xd3) b[0xd0] = 5;
  compare(`meshWords cut ${n}`, () => meshFromModule(b), () => meshWordsTs(b));
  compare(`fontEntries cut ${n}`, () => wasm.strict(1371, [b]), () => fontEntriesTs(b));
}

function warm(fn: () => unknown): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) fn();
  return ((performance.now() - t0) * 1000) / 20000;
}
const bigFonts = fontList(8, 0);
const bigMesh = bytesOf(0xd4 + 28 * 5000);
bigMesh[0xd0] = 0x88;
bigMesh[0xd1] = 0x13;
console.log(`  fontEntries (8 entries): ${warm(() => fontEntriesTs(bigFonts)).toFixed(2)} us TS / ${warm(() => wasm.strict(1371, [bigFonts])).toFixed(2)} us module`);
console.log(`  meshWords (5000 vertices): ${warm(() => meshWordsTs(bigMesh)).toFixed(2)} us TS / ${warm(() => meshFromModule(bigMesh)).toFixed(2)} us module`);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(`vwxMeasureTables: compared ${counts.compared} with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(failures ? `vwxMeasureTables: ${failures} failures` : "vwxMeasureTables: all match");
if (failures) process.exit(1);
