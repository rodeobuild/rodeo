// Checks rodeoFile.ts's bytes in Rust (rust/src/rodeo_file.rs, operations 1170 to 1176) against the TypeScript to the bit.
// Run from web/: npx tsx packages/vwx/src/vwxRodeoFileWasm.check.ts
//
// - crc32Combine on the CRCs of seeded runs split in two (and against the CRC of the whole), and on odd numbers;
// - entryName on seeded names (slashes, control characters, JavaScript's white space and Rust's, dots);
// - rodeoLocalHeader and rodeoDirectory on seeded entries (ZIP64 or not, sizes past 4 GB and odd numbers);
// - looksLikeRodeo, rodeoEnd and rodeoListing on .rodeo files written in memory, on the ZIPs among the public samples
//   (3MF, Office, KMZ, USDZ and more), and on all of them damaged (bytes changed, cut short) and on random bytes.
// The module is probe-only (rodeo_file.rs says why); this also times readRodeoIndex's listing both ways, for the record.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { crc32 } from "./bytes.ts";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { crc32Combine, entryName, looksLikeRodeo, rodeoDirectory, rodeoEnd, rodeoInMemory, rodeoListing, rodeoLocalHeader, type RodeoWrittenEntry } from "./rodeoFile.ts";
import { best } from "./vwxViewports.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
let handed = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) {
    failures++;
    if (failures < 30) console.log(`FAIL ${what}`);
  }
};

/** The module's answer, or "handed" when it hands the case to the TypeScript. */
function mod(op: number, args: unknown[]): unknown {
  try {
    return wasm.strict(op, args);
  } catch (e) {
    // a string with an unpaired surrogate never reaches the module (wasm.call hands it over)
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) return "handed";
    throw e;
  }
}

/** The TypeScript's answer, or what it threw. */
function ts(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

function same(what: string, got: unknown, want: unknown): void {
  if (got === "handed") {
    handed++;
    return;
  }
  compared++;
  const d = differ(got, want);
  check(d === "", `${what}: ${d}`);
}

/** A seeded generator (mulberry32). */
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
const r = rng(1205);
const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const randomBytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => int(0, 255));
const ODD = [0, 1, -1, 0.5, -0.5, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 7, 2 ** 40 + 3, 2 ** 53, 2 ** 53 + 2, -(2 ** 33), 1e300, Number.NaN, Number.POSITIVE_INFINITY];

// ---- crc32Combine ---------------------------------------------------------------------------------------------

for (let k = 0; k < 400; k++) {
  const all = randomBytes(int(0, 3000));
  const cut = int(0, all.length);
  const a = all.subarray(0, cut);
  const b = all.subarray(cut);
  const want = crc32Combine(crc32(a), crc32(b), b.length);
  check(want === crc32(all), "crc32Combine (the TypeScript's) is the CRC of the whole");
  same("crc32Combine", mod(1170, [crc32(a), crc32(b), b.length]), want);
}
for (let k = 0; k < 400; k++) {
  const args = [r() < 0.5 ? pick(ODD) : int(0, 2 ** 32 - 1), r() < 0.5 ? pick(ODD) : int(0, 2 ** 32 - 1), r() < 0.6 ? pick(ODD.filter((x) => Number.isFinite(x))) : int(0, 2 ** 40)];
  same(`crc32Combine ${args.join(", ")}`, mod(1170, args), crc32Combine(args[0], args[1], args[2]));
}
console.log("ok   crc32Combine");

// ---- entryName ------------------------------------------------------------------------------------------------

const PIECES = ["a", "b", "é", "名", "😀", "/", "\\", "\u0000", "\u001f", "\u007f", "\t", "\n", " ", " ", "﻿", "\u0085", " ", "　", "​", ".", "..", "_", "file", "\ud800"];
for (let k = 0; k < 3000; k++) {
  const name = Array.from({ length: int(0, 8) }, () => pick(PIECES)).join("");
  same(`entryName ${JSON.stringify(name)}`, mod(1171, [name]), entryName(name));
}
console.log("ok   entryName");

// ---- headers and the directory ----------------------------------------------------------------------------

const someName = (): Uint8Array => new TextEncoder().encode(pick(["mimetype", "model/drawing", "rodeo.json", "sources/s1/a.3dm", "extras/s1/rhino-prints.json", "sources/s2/名前.vwx", ""]));
const someNumber = (): number => (r() < 0.25 ? pick(ODD) : r() < 0.5 ? int(0, 2 ** 32 - 1) : int(0, 2 ** 45));
for (let k = 0; k < 1500; k++) {
  const args = [someName(), someNumber(), someNumber(), r() < 0.7, r() < 0.2 ? pick(ODD) : int(0, 0xffff), r() < 0.2 ? pick(ODD) : int(0, 0xffff)] as const;
  same("rodeoLocalHeader", mod(1173, [...args]), rodeoLocalHeader(...args));
}
for (let k = 0; k < 600; k++) {
  const entries: RodeoWrittenEntry[] = Array.from({ length: int(0, 12) }, () => ({ name: someName(), local: someNumber(), size: someNumber(), crc: someNumber(), zip64: r() < 0.7 }));
  if (k === 0) for (let i = 0; i < 70000; i++) entries.push({ name: new Uint8Array(0), local: i, size: i, crc: i, zip64: false });
  const args = [entries, int(0, 0xffff), int(0, 0xffff), r() < 0.2 ? pick(ODD) : someNumber()] as const;
  same(`rodeoDirectory (${entries.length} entries)`, mod(1174, [...args]), rodeoDirectory(...args));
}
console.log("ok   rodeoLocalHeader and rodeoDirectory");

// ---- reading: .rodeo files, other ZIPs, damaged ------------------------------------------------------------

const zips: [string, Uint8Array][] = [];
for (let k = 0; k < 6; k++) {
  const sources = Array.from({ length: k }, (_, i) => ({
    id: `s${i + 1}`,
    name: pick(["a.3dm", "b.vwx", "名前.dwg", "../x", "c d.ifc"]),
    format: "x",
    role: "opened" as const,
    at: "2026-12-12T00:00:00.000Z",
    edited: r() < 0.5,
    data: randomBytes(int(0, 5000)),
    extras: r() < 0.5 ? { "rhino-prints": { n: k } } : undefined,
  }));
  const s = openVwx(blankDrawing(k % 2 ? "mm" : "ftin"), "made.vwx");
  const { sink } = await rodeoInMemory({ app: "Rodeo check", model: (m) => s.doc.write(m), sources, now: new Date(2026, 11, 12, 10, 30) });
  zips.push([`.rodeo with ${k} kept files`, sink.bytes()]);
}
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples");
const walk = (d: string, depth = 0): string[] =>
  depth > 3 ? [] : readdirSync(d).sort().flatMap((n) => {
    const p = join(d, n);
    const st = statSync(p);
    return st.isDirectory() ? walk(p, depth + 1) : st.size < 40e6 && st.size > 30 ? [p] : [];
  });
for (const p of walk(SAMPLES)) {
  const b = new Uint8Array(readFileSync(p));
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4) zips.push([p.slice(SAMPLES.length + 1), b]);
}
let reads = 0;
let listed = 0;
/** looksLikeRodeo, rodeoEnd and rodeoListing on a file's bytes, as readRodeoIndex reads them. */
function readAll(label: string, b: Uint8Array): void {
  reads++;
  same(`${label} looksLikeRodeo`, mod(1172, [b.subarray(0, 100)]), looksLikeRodeo(b.subarray(0, 100)));
  const tail = b.subarray(Math.max(0, b.length - (22 + 0xffff + 20)));
  const end = ts(() => rodeoEnd(tail)) as ReturnType<typeof rodeoEnd>;
  same(`${label} rodeoEnd`, mod(1175, [tail]), end);
  if (!end || (end as unknown as { threw?: string }).threw) return;
  const dirs: [Uint8Array, number][] = [[b.subarray(end.directoryAt, end.directoryAt + end.directorySize), end.count]];
  if (end.end64At !== null && end.end64At + 56 <= b.length) {
    const e64 = b.subarray(end.end64At, end.end64At + 56);
    const at = Number(new DataView(e64.buffer, e64.byteOffset).getBigUint64(48, true));
    const size = Number(new DataView(e64.buffer, e64.byteOffset).getBigUint64(40, true));
    const count = Number(new DataView(e64.buffer, e64.byteOffset).getBigUint64(32, true));
    if (at < b.length) dirs.push([b.subarray(at, at + size), Math.min(count, 1e6)]);
  }
  for (const [dir, count] of dirs) {
    for (const n of [count, count + 1, Math.max(0, count - 1)]) {
      const want = ts(() => rodeoListing(dir, n)) as { entries: unknown[]; damaged: boolean; error?: unknown };
      const got = mod(1176, [dir, n]);
      if (want && "error" in want) {
        check(got === "handed", `${label} rodeoListing: the TypeScript met a read past the end, the module answered`);
        if (got === "handed") handed++;
        continue;
      }
      listed += want?.entries?.length ?? 0;
      same(`${label} rodeoListing ${n}`, got, want);
    }
  }
}
for (const [label, b] of zips) {
  readAll(label, b);
  for (let k = 0; k < 12; k++) {
    const d = b.slice();
    const tailStart = Math.max(0, d.length - Math.min(d.length, int(40, 600)));
    for (let j = int(1, 6); j > 0; j--) d[int(r() < 0.8 ? tailStart : 0, d.length - 1)] = int(0, 255);
    readAll(`${label} damaged ${k}`, r() < 0.3 ? d.subarray(0, int(0, d.length)) : d);
  }
}
for (let k = 0; k < 300; k++) {
  const b = randomBytes(int(0, 400));
  if (r() < 0.5 && b.length >= 22) b.set([0x50, 0x4b, 5, 6], int(0, b.length - 22));
  readAll(`random ${k}`, b);
}
console.log(`ok   looksLikeRodeo, rodeoEnd and rodeoListing: ${zips.length} ZIPs (${zips.length - 6} public samples, 6 .rodeo files) and their damaged copies, ${reads} reads, ${listed} entries listed`);

// ---- the listing timed (probe-only: the record of why) ----------------------------------------------------

{
  const [label, big] = zips.reduce((a, z) => {
    const e = rodeoEnd(z[1].subarray(Math.max(0, z[1].length - 65600)));
    const ea = rodeoEnd(a[1].subarray(Math.max(0, a[1].length - 65600)));
    return (e?.count ?? 0) > (ea?.count ?? 0) ? z : a;
  });
  const end = rodeoEnd(big.subarray(Math.max(0, big.length - 65600)))!;
  const dir = big.subarray(end.directoryAt, end.directoryAt + end.directorySize);
  const t = best(5, () => rodeoListing(dir, end.count));
  const m = best(5, () => wasm.strict(1176, [dir, end.count]));
  console.log(`time rodeoListing of the most entries (${label}, ${end.count}): ${t.toFixed(3)} ms TypeScript, ${m.toFixed(3)} module`);
}

console.log(failures ? `${failures} failures (${compared} compared, ${handed} handed to the TypeScript)` : `all vwxRodeoFileWasm checks pass (${compared} compared, ${handed} handed to the TypeScript)`);
if (failures) process.exit(1);
