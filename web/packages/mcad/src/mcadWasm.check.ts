// Checks mcad.wasm (the Rust in ../rust) against the TypeScript it replaces: sniffOfTs for every format, probeCatiaTs,
// probeSolidEdgeTs and solidEdgeTransmitStreamsTs, to the bit, on the public CAD samples (whole, cut in half, their first
// 64 bytes, and with a few bytes changed) and on a made-up file that is not any of them. A call that throws in the
// TypeScript must be handed back by the module, and one the TypeScript reads must be read the same by the module.
// Run from web/:
//   npx tsx packages/mcad/src/mcadWasm.check.ts </dev/null
// MCAD_SAMPLES sets the samples' folder (default ~/Desktop/openvwx-scratch/version-samples).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isCompoundFile, zipFiles } from "@rodeo.build/codecs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { probeCatiaTs } from "./catiaProbe.ts";
import { probeSolidEdgeTs } from "./solidEdgeProbe.ts";
import { sniffOfTs } from "./sniff.ts";
import { solidEdgeTransmitStreamsTs, type CadFormat } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../mcad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `mcad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const FORMATS: CadFormat[] = ["sldprt", "inventor", "fcstd", "f3d", "nx", "creo", "solidedge", "catia", "alibre", "ironcad", "edrawings", "pvz", "xt", "shapr3d", "plasticity"];
const FOLDERS = ["catia", "solidedge", "ironcad", "alibre", "sldprt", "inventor", "creo", "f3d", "fcstd", "edrawings", "pvz"];

/** Arrays and typed arrays as plain arrays, objects with their keys in order: what differ compares. */
function norm(v: unknown): unknown {
  if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>);
  if (Array.isArray(v)) return v.map(norm);
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]));
  return v;
}

/** The module's answer, or that it handed the input back to the TypeScript. */
function moduleRun(f: () => unknown): { handed: true } | { value: unknown } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: true };
    throw e;
  }
}

/** The TypeScript's answer, or the error it throws. */
function tsRun(f: () => unknown): { value: unknown } | { threw: true } {
  try {
    return { value: norm(f()) };
  } catch {
    return { threw: true };
  }
}

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out.sort();
}

let seed = 20261209;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** The sample as it is, cut in half, its first 64 bytes, and with three bytes changed (a damaged file). */
function variants(b: Uint8Array): Uint8Array[] {
  const flipped = new Uint8Array(b);
  for (let k = 0; k < 3 && b.length > 0; k++) flipped[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
  return [b, b.subarray(0, b.length >> 1), b.subarray(0, Math.min(64, b.length)), flipped];
}

let sniffed = 0;
let sniffHanded = 0;
let probed = 0;
let probeHanded = 0;
let transmitted = 0;
const failed: string[] = [];

const samples = process.env.MCAD_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
const all: string[] = [];
for (const folder of FOLDERS) {
  try {
    all.push(...files(join(samples, folder)));
  } catch {
    // a folder that isn't here is left out
  }
}
if (all.length === 0) console.log(`skip samples: no CAD samples under ${samples}`);

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const made = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4, 5, 6, 7, 8]);
// the openings the last three formats are told by, as samples of their own
const openings = [made, zipFiles([["workspace", text("SQLite format 3\0")]]), zipFiles([["other", made]]), text("SQLite format 3\0 and its pages"), text("plasticity\u0001\0\0\0"), text("plasticit")];
for (const path of [...all, "(made up)"]) {
  const label = path === "(made up)" ? path : path.slice(samples.length + 1);
  const originals = path === "(made up)" ? openings : [new Uint8Array(readFileSync(path))];
  for (const original of originals) {
    for (const b of variants(original)) {
      const at = `${label} (${b.length} bytes)`;
      for (const format of FORMATS) {
        const ts = sniffOfTs(format, b);
        const r = moduleRun(() => wasm.strict(0, [format, b]));
        if ("handed" in r) {
          sniffHanded++;
          continue;
        }
        sniffed++;
        const d = differ(r.value, ts);
        if (d !== "") failed.push(`sniff ${format} ${at}: ${d}`);
      }
      // the probes: each reads its own kind of file; any other file is refused by the module as the TypeScript throws
      const catia = tsRun(() => probeCatiaTs(b));
      const cr = moduleRun(() => wasm.strict(1, [b]));
      if ("threw" in catia) {
        if ("handed" in cr) probeHanded++;
        else failed.push(`catia ${at}: the TypeScript throws, the module gives a result`);
      } else if ("handed" in cr) {
        failed.push(`catia ${at}: the module hands back a file the TypeScript reads`);
      } else {
        probed++;
        const d = differ(norm(cr.value), catia.value);
        if (d !== "") failed.push(`catia ${at}: ${d}`);
      }
      const se = tsRun(() => probeSolidEdgeTs(b));
      const sr = moduleRun(() => wasm.strict(2, [b]));
      if ("threw" in se) {
        if ("handed" in sr) probeHanded++;
        else failed.push(`solidedge ${at}: the TypeScript throws, the module gives a result`);
      } else if ("handed" in sr) {
        failed.push(`solidedge ${at}: the module hands back a file the TypeScript reads`);
      } else {
        probed++;
        const d = differ(norm(sr.value), se.value);
        if (d !== "") failed.push(`solidedge ${at}: ${d}`);
      }
      const streams = tsRun(() => solidEdgeTransmitStreamsTs(b));
      const tr = moduleRun(() => wasm.strict(3, [b]));
      if ("handed" in tr) {
        // the module hands a directory it can't read back, which the TypeScript reads as no streams
        if ("value" in streams && Array.isArray(streams.value) && streams.value.length > 0) failed.push(`transmit ${at}: handed, but the TypeScript finds streams`);
        else probeHanded++;
      } else if ("threw" in streams) {
        failed.push(`transmit ${at}: the TypeScript throws, the module gives a result`);
      } else {
        transmitted++;
        const d = differ(norm(tr.value), streams.value);
        if (d !== "") failed.push(`transmit ${at}: ${d}`);
      }
    }
  }
}

check(failed.length === 0, `${sniffed} sniffs (${sniffHanded} handed back), ${probed} probes (${probeHanded} refusals handed back), ${transmitted} transmit scans read the same`);
for (const f of failed.slice(0, 20)) console.log(`     ${f}`);

// timing on the largest sample of each probe's kind
const timed = (label: string, f: () => unknown): void => {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  console.log(`     ${label}: ${best.toFixed(1)} ms (best of 3)`);
};
// the largest compound file of the Solid Edge folder (the sample is read in full, so a file that is not one is skipped)
const seFile = all
  .filter((p) => p.includes("/solidedge/") && isCompoundFile(new Uint8Array(readFileSync(p))))
  .sort((a, b) => statSync(b).size - statSync(a).size)[0];
if (seFile) {
  const b = new Uint8Array(readFileSync(seFile));
  timed(`solidedge probe, ${seFile.split("/").pop()} (${b.length.toLocaleString("en")} bytes), TypeScript`, () => probeSolidEdgeTs(b));
  timed(`solidedge probe, ${seFile.split("/").pop()} (${b.length.toLocaleString("en")} bytes), module`, () => wasm.call(2, [b]));
  timed(`sniff solidedge, TypeScript`, () => sniffOfTs("solidedge", b));
  timed(`sniff solidedge, module`, () => wasm.call(0, ["solidedge", b]));
}

check(failures === 0, "all checks pass");
if (failures > 0) process.exit(1);
