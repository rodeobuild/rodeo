// Checks the PSD reader in psd.wasm (rust/src/read.rs, layers.rs and the modules they use) against readPsdTs, to the bit.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/psdReadWasm.check.ts </dev/null
// Three kinds of input: the writer's seeded made-up documents and the render layer files (written, then read both ways),
// the public PSD samples in PSD_CORPUS (default ~/Desktop/openvwx-scratch/version-samples/psd, read-only), and damaged
// bytes from the small samples: truncations at many offsets, section lengths set wrong, RLE and descriptor bytes changed,
// and seeded random byte changes. Each input must read to the same document (differ: "" means the same to the bit), or
// fail with the same message in both. A hand-over (the module giving the file to the TypeScript) is counted: a case where
// the module answers must not be handed over. Timings: the largest public sample, and a made-up 4000 × 3000 file with ten
// layers (TypeScript against the module, first call and warm).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { writePsd, writePsdTs } from "./write.ts";
import { PsdWriter } from "./layerWriter.ts";
import { readPsd, readPsdTs } from "./read.ts";
import type { PsdDoc, PsdLayer } from "./types.ts";

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));

// count the module's hand-overs of reads (op 4): a file the module reads must not be handed over
let handedRead = 0;
const realCall = wasm.call.bind(wasm);
wasm.call = (op: number, input: unknown, options?: unknown) => {
  const r = realCall(op, input, options as never);
  if (op === 4 && r === NO_WASM && wasm.inUse()) handedRead++;
  return r;
};

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const msgOf = (e: unknown): string => String((e as Error)?.message ?? e);

/** Reads `bytes` both ways. The module's result, or its error, against the TypeScript's: `same` when they agree. */
async function both(bytes: Uint8Array): Promise<{ same: boolean; handed: boolean; detail: string }> {
  const before = handedRead;
  let ts: unknown;
  let tsErr: string | undefined;
  let mod: unknown;
  let modErr: string | undefined;
  try {
    ts = await readPsdTs(bytes);
  } catch (e) {
    tsErr = msgOf(e);
  }
  try {
    mod = await readPsd(bytes);
  } catch (e) {
    modErr = msgOf(e);
  }
  const handed = handedRead > before;
  if (tsErr !== undefined || modErr !== undefined) {
    const same = tsErr === modErr;
    return { same, handed, detail: same ? "" : `TypeScript "${tsErr}" against module "${modErr}"` };
  }
  const d = differ(ts, mod);
  return { same: d === "", handed, detail: d };
}

// ---- seeded made-up documents, written by the package writer and read both ways ----
let seed = 0x7ead;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const BLENDS = ["normal", "multiply", "screen", "darken", "lighten", "overlay", "color-dodge", "difference", "hue", "luminosity"] as const;
const NAMES = ["Background", "Layer 1", "Café ✓", "😀 emoji", "a".repeat(40), "", "中文図層"];

function pixelsOf(w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const style = int(0, 2);
  for (let i = 0; i < out.length; i++) {
    if (style === 0) out[i] = int(0, 255);
    else if (style === 1) out[i] = (i & 3) === 3 ? 200 : 40 + (i & 3) * 50;
    else out[i] = Math.floor(i / 37) % 3 === 0 ? 7 : int(0, 255);
  }
  return out;
}

function layerOf(depth: number, docW: number, docH: number): PsdLayer {
  const common = {
    name: pick(NAMES),
    opacity: pick([255, 255, 128, 0, 13]),
    fill: pick([255, 255, 90]),
    blend: pick(BLENDS) as PsdLayer["blend"],
    hidden: rnd() < 0.2,
    clipped: rnd() < 0.2,
    locked: rnd() < 0.1,
    passThrough: false,
    closed: rnd() < 0.5,
  };
  if (depth < 2 && rnd() < 0.25) {
    const children = Array.from({ length: int(0, 3) }, () => layerOf(depth + 1, docW, docH));
    return { ...common, kind: "group", left: 0, top: 0, width: 0, height: 0, rgba: new Uint8ClampedArray(0), children, passThrough: rnd() < 0.4 } as PsdLayer;
  }
  const w = rnd() < 0.1 ? 0 : int(1, docW + 4);
  const h = rnd() < 0.1 ? 0 : int(1, docH + 4);
  return { ...common, kind: "pixel", left: int(-3, docW), top: int(-3, docH), width: w, height: h, rgba: pixelsOf(w, h), children: [] } as PsdLayer;
}

function docOf(w: number, h: number, layerCount: number, composite: boolean, big = false): PsdDoc {
  const layers = Array.from({ length: layerCount }, () => layerOf(0, w, h));
  return { width: w, height: h, ppi: pick([72, 300, 96.5]), mode: "rgb", depth: 8, layers, composite: composite ? pixelsOf(w, h) : null, big };
}

const SIZES: [number, number][] = [[1, 1], [2, 3], [17, 9], [64, 48], [129, 7], [300, 40], [1000, 3], [3, 700]];
const written: { name: string; bytes: Uint8Array }[] = [];

{
  let same = 0;
  let total = 0;
  const first: string[] = [];
  for (let i = 0; i < 80; i++) {
    const [w, h] = SIZES[i % SIZES.length]!;
    const doc = docOf(w, h, int(0, 5), i % 3 === 0, i % 5 === 0);
    const bytes = writePsdTs(doc, { big: i % 5 === 0 });
    written.push({ name: `made-up ${i}`, bytes });
    const r = await both(bytes);
    total++;
    if (r.same) same++;
    else first.push(`made-up ${i} (${w}×${h}): ${r.detail}`);
  }
  check(same === total, `read: the package writer's made-up documents read the same both ways, ${same} of ${total}`);
  for (const f of first.slice(0, 5)) console.log(`     ${f}`);
}

// ---- the render layer files (PsdWriter), read both ways ----
{
  let same = 0;
  let total = 0;
  for (let i = 0; i < 12; i++) {
    const [w, h] = SIZES[i % SIZES.length]!;
    const writer = new PsdWriter(w, h);
    const n = int(1, 3);
    for (let k = 0; k < n; k++) writer.add({ name: `r${k}`, rgba: pixelsOf(w, h), blend: pick(["normal", "multiply", "screen"] as const), hidden: rnd() < 0.3, left: 0, top: 0, width: w, height: h, kind: "pixel" } as never);
    const bytes = new Uint8Array(await writer.finish(pixelsOf(w, h)).arrayBuffer());
    written.push({ name: `render layers ${i}`, bytes });
    const r = await both(bytes);
    total++;
    if (r.same) same++;
    else console.log(`     render layers ${i}: ${r.detail}`);
  }
  check(same === total, `read: render layer files read the same both ways, ${same} of ${total}`);
}

// ---- the public samples (read-only): every one reads the same, or fails the same ----
const corpus = process.env.PSD_CORPUS ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "psd");
const samples: { name: string; bytes: Uint8Array }[] = [];
if (existsSync(corpus)) {
  for (const f of readdirSync(corpus).filter((n) => /\.(psd|psb)$/i.test(n)).sort()) {
    const path = join(corpus, f);
    if (statSync(path).size > 12 * 1024 * 1024) continue;
    samples.push({ name: f, bytes: new Uint8Array(readFileSync(path)) });
  }
} else {
  console.log(`skip the public samples: ${corpus} is not there`);
}
{
  let same = 0;
  let opened = 0;
  let worst: string[] = [];
  for (const s of samples) {
    const r = await both(s.bytes);
    if (r.same) same++;
    else worst.push(`${s.name}: ${r.detail}`);
    try {
      await readPsdTs(s.bytes);
      opened++;
    } catch {
      /* a sample the TypeScript refuses still has to be refused the same way */
    }
  }
  check(samples.length > 0 && same === samples.length, `read: public samples read the same both ways, ${same} of ${samples.length} (${opened} read as documents)`);
  for (const w of worst.slice(0, 5)) console.log(`     ${w}`);
  for (const s of samples.slice(0, 0)) written.push(s);
}

// ---- damaged bytes from the small samples ----
{
  const small = samples.filter((s) => s.bytes.length <= 64 * 1024);
  let cases = 0;
  let same = 0;
  let errors = 0;
  const bad: string[] = [];
  const mutate = (name: string, bytes: Uint8Array, label: string) => {
    cases++;
    return both(bytes).then((r) => {
      if (r.same) {
        same++;
        if (r.detail === "" && bytes !== undefined) errors += 0;
      } else {
        if (bad.length < 8) bad.push(`${name} ${label}: ${r.detail}`);
        writeFileSync(join(process.env.PSD_DUMP ?? "/private/tmp/claude-501/s/149938814260/scratchpad", `psdread-fail-${cases}.bin`), bytes);
      }
      return r;
    });
  };
  const handedFor = (before: number) => handedRead - before;
  let handedDamaged = 0;
  for (const s of small) {
    const b = s.bytes;
    // truncations at many offsets
    for (let k = 1; k < 40; k++) {
      const cut = Math.floor((b.length * k) / 40);
      const before = handedRead;
      await mutate(s.name, b.subarray(0, cut), `cut at ${cut}`);
      handedDamaged += handedFor(before);
    }
    // the header's layer and mask length, set wrong (PSD and PSB)
    const big = b[4] === 0 && b[5] === 2;
    const cmLen = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(26);
    const irAt = 30 + cmLen;
    const irLen = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(irAt);
    const lmAt = irAt + 4 + irLen;
    if (lmAt + 8 < b.length) {
      for (const v of [0, 1, 0x7fffffff, b.length + 1, 3]) {
        const c = new Uint8Array(b);
        const dv = new DataView(c.buffer);
        if (big) dv.setUint32(lmAt + 4, v);
        else dv.setUint32(lmAt, v);
        const before = handedRead;
        await mutate(s.name, c, `layer length ${v}`);
        handedDamaged += handedFor(before);
      }
    }
    // the descriptors and RLE rows: bytes changed after each 'TySh' and after each layer's channel data start
    const tysh = [];
    for (let i = 0; i + 4 <= b.length; i++) if (b[i] === 0x54 && b[i + 1] === 0x79 && b[i + 2] === 0x53 && b[i + 3] === 0x68) tysh.push(i);
    for (const at of tysh.slice(0, 4)) {
      for (const d of [4, 8, 14, 20, 30, 40, 60, 90]) {
        if (at + d >= b.length) continue;
        for (const v of [0x00, 0xff, 0x7f]) {
          const c = new Uint8Array(b);
          c[at + d] = v;
          const before = handedRead;
          await mutate(s.name, c, `descriptor byte ${at + d} = ${v}`);
          handedDamaged += handedFor(before);
        }
      }
    }
    // RLE row counts: where a 0x0001 compression code is followed by row counts, a count is made too big (or zero)
    let rleAt = 0;
    for (let i = 0; i + 8 <= b.length && rleAt < 20; i++) {
      if (b[i] !== 0 || b[i + 1] !== 1) continue;
      rleAt++;
      for (const [o, v] of [
        [2, 0xff],
        [3, 0xff],
        [2, 0],
      ] as const) {
        const c = new Uint8Array(b);
        c[i + o] = v;
        const before = handedRead;
        await mutate(s.name, c, `RLE count byte ${i + o} = ${v}`);
        handedDamaged += handedFor(before);
      }
    }
    // seeded random byte changes through the file
    for (let k = 0; k < 60; k++) {
      const c = new Uint8Array(b);
      const n = 1 + int(0, 2);
      for (let j = 0; j < n; j++) c[int(0, c.length - 1)] = int(0, 255);
      const before = handedRead;
      await mutate(s.name, c, `random ${k}`);
      handedDamaged += handedFor(before);
    }
  }
  check(cases > 0 && same === cases, `read: damaged bytes (${cases} cases from ${small.length} small samples) read the same or fail the same, ${same} of ${cases}`);
  for (const x of bad) console.log(`     ${x}`);
  check(handedDamaged <= Math.ceil(cases / 10), `read: damaged bytes handed to the TypeScript: ${handedDamaged} of ${cases}, the module answers the rest`);
}

// ---- timing: the largest public sample, and 4000 × 3000 with ten layers ----
{
  const time = async (f: () => Promise<unknown>): Promise<number> => {
    const t0 = performance.now();
    await f();
    return performance.now() - t0;
  };
  // the largest by size, and the one with the most pixels (its header's height times width)
  const area = (b: Uint8Array): number => {
    if (b.length < 26) return 0;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return dv.getUint32(14) * dv.getUint32(18);
  };
  const none = { name: "", bytes: new Uint8Array(0) };
  const bySize = samples.reduce((a, b) => (b.bytes.length > a.bytes.length ? b : a), samples[0] ?? none);
  const byArea = samples.reduce((a, b) => (area(b.bytes) > area(a.bytes) ? b : a), samples[0] ?? none);
  for (const largest of bySize === byArea ? [bySize] : [bySize, byArea]) {
    if (largest.bytes.length === 0) continue;
    const tsFirst = await time(() => readPsdTs(largest.bytes));
    const modFirst = await time(() => readPsd(largest.bytes));
    const tsWarm = await time(() => readPsdTs(largest.bytes));
    const modWarm = await time(() => readPsd(largest.bytes));
    console.log(`     public sample ${largest.name} (${largest.bytes.length} bytes, ${area(largest.bytes)} px): TypeScript ${tsFirst.toFixed(0)} ms first, ${tsWarm.toFixed(0)} ms warm; module ${modFirst.toFixed(0)} ms first, ${modWarm.toFixed(0)} ms warm`);
  }
  const w = 4000;
  const h = 3000;
  const flat = new Uint8ClampedArray(w * h * 4).fill(90);
  const layers: PsdLayer[] = Array.from({ length: 10 }, (_, k) => ({ name: `L${k}`, kind: "pixel", opacity: 255, fill: 255, blend: "normal", hidden: false, clipped: false, locked: false, passThrough: false, closed: false, left: 0, top: 0, width: w, height: h, rgba: flat, children: [] }) as PsdLayer);
  const big: PsdDoc = { width: w, height: h, ppi: 300, mode: "rgb", depth: 8, layers, composite: null, big: false };
  const bytes = writePsd(big, {});
  const tsFirst = await time(() => readPsdTs(bytes));
  const modFirst = await time(() => readPsd(bytes));
  const tsWarm = await time(() => readPsdTs(bytes));
  const modWarm = await time(() => readPsd(bytes));
  const same = differ(await readPsdTs(bytes), await readPsd(bytes)) === "";
  check(same, `timing file: 4000 × 3000 with ten layers reads the same both ways (${bytes.length} bytes)`);
  console.log(`     4000 × 3000, ten layers: TypeScript ${tsFirst.toFixed(0)} ms first, ${tsWarm.toFixed(0)} ms warm; module ${modFirst.toFixed(0)} ms first, ${modWarm.toFixed(0)} ms warm`);
}

console.log(`hand-overs of reads in all: ${handedRead}`);
console.log(failures === 0 ? "psdReadWasm.check: all checks passed" : `psdReadWasm.check: ${failures} failed`);
if (failures > 0) process.exitCode = 1;
