// Checks dwg.wasm's operations 100 (dwgCrc16), 101 (r2007HeaderLayout), 102 (isDwg), 103 (timestampDate) and 104 (r2007HeaderMeeting) against their
// TypeScript bodies (dwgCrc16Ts, r2007HeaderLayoutTs, isDwgTs, timestampDateTs), value for value, on made-up inputs: random
// bytes and random ranges (past the end too), R2007 header sections with plausible and random size fields (and cut short),
// timestamps from negative and fractional to past Date's range, NaN and Infinity. Where the TypeScript throws, the module must
// fail too (wasm.strict throws, or hands the input to the TypeScript). A trap fails.
//
//   node --expose-gc --import tsx packages/dwg/src/dwgLayoutWasm.check.ts

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { dwgCrc16Ts, r2007HeaderLayoutTs, r2007HeaderMeetingTs } from "./dwgR2007Layout.ts";
import { timestampDateTs } from "./dwgFileSections.ts";
import { isDwgTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    if (failures < 20) console.log(`FAIL ${what}`);
  }
}

await wasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));
check(wasm.inUse(), "dwg.wasm starts");

let seed = 0x1a7e;
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** Runs a TypeScript body and the module on one input: a value, or "error" when the body throws. */
function both(ts: () => unknown, op: number, input: unknown[]): { ts: unknown; rust: unknown } {
  let t: unknown;
  try {
    t = ts();
  } catch {
    t = "error";
  }
  let r: unknown;
  try {
    r = wasm.strict(op, input);
  } catch (e) {
    if (!(e instanceof HandedToTypeScript) && !(e instanceof Error)) throw e;
    r = "error";
  }
  return { ts: t, rust: r };
}

let compared = 0;
let errors = 0;
let skipped = 0;
let nonEmpty = 0;

// dwgCrc16
for (let i = 0; i < 3000; i++) {
  const n = Math.floor(rand() * 300);
  const bytes = new Uint8Array(n);
  for (let k = 0; k < n; k++) bytes[k] = Math.floor(rand() * 256);
  const from = pick([0, 16, Math.floor(rand() * (n + 5)), 0]);
  const to = pick([n, n + 20, from, Math.floor(rand() * (n + 40)), 0]);
  const p = both(() => dwgCrc16Ts(bytes, from, to), 100, [bytes, from, to]);
  check(differ(p.rust, p.ts) === "", `crc ${i}: ${differ(p.rust, p.ts)}`);
  compared++;
  if (typeof p.ts === "number" && p.ts !== 0xc0c1) nonEmpty++;
}

// r2007HeaderLayout: sections whose size fields are plausible, random, or cut short
for (let i = 0; i < 3000; i++) {
  const len = pick([0, 8, 20, 40, 100, 200, 400, Math.floor(rand() * 600)]);
  const sec = new Uint8Array(len);
  for (let k = 0; k < len; k++) sec[k] = Math.floor(rand() * 256);
  if (len >= 24 && rand() < 0.7) {
    // size fields: the content size in bytes at 16, the data stream's size in bits at 20 (bit 160 on)
    const sizeBytes = Math.floor(rand() * (len + 4));
    sec.set([sizeBytes & 255, (sizeBytes >> 8) & 255, 0, 0], 16);
    const dataBits = Math.floor(rand() * (len * 8 - 200 + 40)) + pick([0, 8, 40]);
    sec.set([dataBits & 255, (dataBits >> 8) & 255, (dataBits >> 16) & 255, (dataBits >> 24) & 255], 20);
  }
  // a content size past the section's length makes the CRC walk billions of bytes in either language (the TypeScript too):
  // such sections are left out, and counted
  const contentBytes = (sec[16] ?? 0) + (sec[17] ?? 0) * 256 + (sec[18] ?? 0) * 65536 + (sec[19] ?? 0) * 16777216;
  if (contentBytes > len + 64) {
    skipped++;
    continue;
  }
  const p = both(() => r2007HeaderLayoutTs(sec), 101, [sec]);
  const d = differ(p.rust, p.ts);
  check(d === "", `layout ${i}: ${d}`);
  if (p.ts === "error") errors++;
  else nonEmpty++;
  compared++;
}

// isDwg
for (let i = 0; i < 1000; i++) {
  const len = Math.floor(rand() * 12);
  const bytes = new Uint8Array(len);
  for (let k = 0; k < len; k++) bytes[k] = pick([0x41, 0x43, 0x30, Math.floor(rand() * 256)]);
  const p = both(() => isDwgTs(bytes), 102, [bytes]);
  check(differ(p.rust, p.ts) === "", `isDwg ${i}`);
  compared++;
}

// timestampDate: negative, fractional, the edges of Date's range, NaN, infinities, years below 0 and past 9999
const edges = [-1, -0.5, 0, 0.25, 315532800, 315532799.999, 1e9, 2 ** 31, 8.64e12 - 315532800, 8.64e12 - 315532800 + 0.001, 8.64e12, 1e13, 1e15, 1e18, NaN, Infinity, -Infinity, 86399.999, 4102444800, 253402300799, 253402300800, 9.2e9];
for (let i = 0; i < 4000; i++) {
  const s = i < edges.length ? edges[i]! : rand() < 0.5 ? rand() * 2e9 : pick([rand() * 1e9 - 1e8, Math.floor(rand() * 1e12), rand() * 8e12, -rand() * 10]);
  const p = both(() => timestampDateTs(s), 103, [s]);
  check(differ(p.rust, p.ts) === "", `timestamp ${s}: ${differ(p.rust, p.ts)}`);
  compared++;
  if (typeof p.ts === "string") nonEmpty++;
}

let meetingWithTexts = 0;
// r2007HeaderMeeting (op 104): the header walk over R2007 sections of plausible size, mostly zero bits so most walks reach their end,
// and random ones (cut short too, where the walk throws in both languages)
for (let i = 0; i < 2500; i++) {
  const len = pick([400, 800, 1200, 2000, 3000, Math.floor(rand() * 3000)]);
  const sec = new Uint8Array(len);
  for (let k = 0; k < len; k++) sec[k] = rand() < pick([0.999, 0.99, 0.9]) ? 0 : Math.floor(rand() * 256);
  if (len >= 24) {
    const sizeBytes = len - 1 - Math.floor(rand() * 40);
    sec.set([sizeBytes & 255, (sizeBytes >> 8) & 255, 0, 0], 16);
    const dataBits = 1000 + Math.floor(rand() * Math.max(1, len * 8 - 1300));
    sec.set([dataBits & 255, (dataBits >> 8) & 255, (dataBits >> 16) & 255, 0], 20);
  }
  const contentBytes = (sec[16] ?? 0) + (sec[17] ?? 0) * 256 + (sec[18] ?? 0) * 65536;
  if (contentBytes > len + 64) {
    skipped++;
    continue;
  }
  const p = both(() => r2007HeaderMeetingTs(sec), 104, [sec]);
  const d = differ(p.rust, p.ts);
  check(d === "", `meeting : `);
  if (p.ts === "error") errors++;
  else if ((p.ts as { textCount: number }).textCount > 0) {
    nonEmpty++;
    meetingWithTexts++;
  }
  compared++;
}

// timings: the CRC over a 1 MB buffer and 100,000 timestamps, TypeScript against the module (warm, best of three)
const big = new Uint8Array(1 << 20);
for (let k = 0; k < big.length; k++) big[k] = k * 31;
const time = (f: () => unknown): number => {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
const crcTs = time(() => dwgCrc16Ts(big, 0, big.length));
const crcRs = time(() => wasm.strict(100, [big, 0, big.length]));
const tsTs = time(() => {
  for (let k = 0; k < 100000; k++) timestampDateTs(k * 977.5);
});
const tsRs = time(() => {
  for (let k = 0; k < 100000; k++) wasm.strict(103, [k * 977.5]);
});
console.log(`r2007HeaderMeeting: ${meetingWithTexts} walks read texts; the rest end in an error or read none`);
console.log(`compared ${compared} inputs (${nonEmpty} with a value, ${errors} layouts that throw in both, ${skipped} sections with a content size past their length left out)`);
console.log(`dwgCrc16 over 1 MB: TypeScript ${crcTs.toFixed(2)} ms, module ${crcRs.toFixed(2)} ms`);
console.log(`timestampDate x 100,000: TypeScript ${tsTs.toFixed(2)} ms, module ${tsRs.toFixed(2)} ms`);
console.log(failures === 0 ? "dwgLayoutWasm check passed" : `dwgLayoutWasm check: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
