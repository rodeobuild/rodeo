// Checks the Photoshop writers in psd.wasm (rust/) against their TypeScript, to the byte. Run from web/:
//   npx tsx packages/psd/src/psdWasm.check.ts </dev/null
// Seeded made-up documents (sizes, depths of layers, empty and offset layers, groups, pass-through, clipping, hidden,
// locked and closed folders, fills, opacities, blend modes, names in Unicode, a composite given or flattened from the
// layers, PSD and PSB), the render layer writer (PsdWriter) over its layers, the public PSD samples in
// PSD_CORPUS (default ~/Desktop/openvwx-scratch/version-samples/psd: read with the TypeScript reader, written both ways),
// timings at 4000 × 3000 with ten layers, and the refusals (the TypeScript's messages, from either side).
// A hand-over from the module is counted: the cases that must reach the module fail when one does.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { writePsd, writePsdTs, type WriteOptions } from "./write.ts";
import { PsdWriter } from "./layerWriter.ts";
import { readPsd } from "./read.ts";
import type { PsdDoc, PsdLayer } from "./types.ts";

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));

// count the module's hand-overs and refusals: a case that must reach the module fails when one hands over
let handed = 0;
const realCall = wasm.call.bind(wasm);
wasm.call = (op: number, input: unknown, options?: unknown) => {
  const r = realCall(op, input, options as never);
  if (r === NO_WASM && wasm.inUse()) handed++;
  return r;
};

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The first byte where two arrays differ (or -1), with their lengths. */
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `lengths ${a.length} and ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `first difference at ${i}`;
  return "";
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && firstDiff(a, b) === "";
}

// ---- seeded made-up input ----
let seed = 0x5eed;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

const BLENDS = ["normal", "multiply", "screen", "darken", "lighten", "overlay", "color-dodge", "difference", "hue", "luminosity", "dissolve"];
const NAMES = ["Background", "Layer 1", "Café ✓", "😀 emoji", "a".repeat(40), "", "中文図層", "x".repeat(300)];

/** RGBA pixels: random, flat, or runs (so the RLE sees both). */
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
  const name = pick(NAMES);
  const common = {
    name,
    opacity: pick([255, 255, 128, 0, 13.7]),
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
  return {
    ...common,
    kind: "pixel",
    left: int(-3, docW),
    top: int(-3, docH),
    width: w,
    height: h,
    rgba: pixelsOf(w, h),
    children: [],
  } as PsdLayer;
}

function docOf(w: number, h: number, layerCount: number, opts: { composite: boolean; ppi?: number }): PsdDoc {
  const layers = Array.from({ length: layerCount }, () => layerOf(0, w, h));
  const composite = opts.composite ? pixelsOf(w, h) : null;
  return { width: w, height: h, ppi: opts.ppi ?? pick([72, 300, 96.5]), mode: "rgb", depth: 8, layers, composite, big: false };
}

const SIZES: [number, number][] = [[1, 1], [2, 3], [17, 9], [64, 48], [129, 7], [300, 40], [1000, 3], [3, 700]];

// ---- 1. writePsd: the module against the TypeScript, to the byte ----
{
  let same = 0;
  let cases = 0;
  const first: string[] = [];
  for (let i = 0; i < 240; i++) {
    const [w, h] = SIZES[i % SIZES.length]!;
    const doc = docOf(w, h, int(0, 6), { composite: i % 3 === 0 });
    // no unknown blend here: those are handed over (section 3)
    doc.layers.forEach(function scrub(l: PsdLayer): void {
      if (l.blend === "dissolve") (l as { blend: string }).blend = "normal";
      l.children.forEach(scrub);
    });
    const opts: WriteOptions = { big: i % 5 === 0 };
    const ts = writePsdTs(doc, opts);
    const module = writePsd(doc, opts);
    cases++;
    if (sameBytes(ts, module)) same++;
    else first.push(`case ${i} (${w}×${h}): ${firstDiff(ts, module)}`);
  }
  check(same === cases, `writePsd: module and TypeScript equal to the byte, ${same} of ${cases} made-up documents`);
  for (const f of first.slice(0, 5)) console.log(`     ${f}`);
  check(handed === 0, `writePsd: the module answered every made-up document (${handed} hand-overs)`);
}

// ---- 2. PSB by size, and the refusals, the TypeScript's messages from either side ----
{
  const tall = docOf(30001, 1, 1, { composite: false });
  const ts = writePsdTs(tall, {});
  const module = writePsd(tall, {});
  check(sameBytes(ts, module) && ts[5] === 2, `writePsd: a 30001 px side is written as PSB, to the byte (${module.length} bytes)`);
  const huge = docOf(1, 1, 0, { composite: false });
  const bad = { ...huge, width: 300001 } as PsdDoc;
  let tsMsg = "";
  let modMsg = "";
  try {
    writePsdTs(bad, {});
  } catch (e) {
    tsMsg = String((e as Error).message);
  }
  try {
    writePsd(bad, {});
  } catch (e) {
    modMsg = String((e as Error).message);
  }
  check(tsMsg !== "" && tsMsg === modMsg, `writePsd: a 300001 px side is refused with the same message (${tsMsg})`);
}

// ---- 3. a blend mode the module does not composite is handed to the TypeScript, which writes it ----
{
  const doc = docOf(9, 5, 2, { composite: false });
  doc.layers[0] && ((doc.layers[0] as { blend: string }).blend = "linear-dodge-bogus");
  const before = handed;
  const ts = writePsdTs(doc, {});
  const module = writePsd(doc, {});
  check(sameBytes(ts, module) && handed > before, `writePsd: an unknown blend mode is handed over and written the same (${handed - before} hand-over)`);
}

// ---- 4. the wire: a document read by the TypeScript reader and written both ways, and the public samples ----
const corpus = process.env.PSD_CORPUS ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "psd");
if (existsSync(corpus)) {
  let same = 0;
  let total = 0;
  let worst = "";
  for (const f of readdirSync(corpus).filter((n) => /\.(psd|psb)$/i.test(n)).sort()) {
    const path = join(corpus, f);
    if (statSync(path).size > 12 * 1024 * 1024) continue;
    const bytes = readFileSync(path);
    let doc: PsdDoc;
    try {
      doc = await readPsd(new Uint8Array(bytes));
    } catch {
      continue;
    }
    total++;
    const opts = { big: doc.big };
    const ts = writePsdTs(doc, opts);
    const module = writePsd(doc, opts);
    if (sameBytes(ts, module)) same++;
    else worst += ` ${f}(${firstDiff(ts, module)})`;
  }
  check(total > 0 && same === total, `writePsd: public samples written by both, to the byte (${same} of ${total})${worst}`);
} else {
  console.log(`skip the public samples: ${corpus} is not there`);
}

// ---- 5. round trip: what the module writes reads back with the same pictures, names and places ----
{
  const doc = docOf(40, 30, 4, { composite: false });
  const back = await readPsd(writePsd(doc, {}));
  const names = (ls: readonly PsdLayer[]): string[] => ls.flatMap((l) => [l.name, ...names(l.children)]);
  check(back.width === 40 && back.height === 30 && JSON.stringify(names(back.layers)) === JSON.stringify(names(doc.layers)), "round trip: sizes and layer names read back as written");
}

// ---- 6. the render layer writer (PsdWriter): module against TypeScript, the same bytes ----
async function renderFile(w: number, h: number, layers: { name: string; rgba: Uint8ClampedArray; blend: "normal" | "multiply" | "screen"; hidden: boolean }[], merged: Uint8ClampedArray): Promise<Uint8Array> {
  const writer = new PsdWriter(w, h);
  for (const l of layers) writer.add({ ...l, left: 0, top: 0, width: w, height: h, kind: "pixel" } as never);
  return new Uint8Array(await writer.finish(merged).arrayBuffer());
}
{
  let same = 0;
  let total = 0;
  for (let i = 0; i < 30; i++) {
    const [w, h] = SIZES[i % SIZES.length]!;
    const layers = Array.from({ length: int(1, 4) }, (_, k) => ({ name: pick(NAMES) + k, rgba: pixelsOf(w, h), blend: pick(["normal", "multiply", "screen"] as const), hidden: rnd() < 0.3 }));
    const merged = pixelsOf(w, h);
    const module = await renderFile(w, h, layers, merged);
    await wasm.use(null);
    const ts = await renderFile(w, h, layers, merged);
    await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));
    total++;
    if (sameBytes(ts, module)) same++;
  }
  check(same === total, `render layers (PsdWriter): module and TypeScript equal to the byte, ${same} of ${total}`);
  const back = await readPsd(await renderFile(5, 4, [{ name: "a", rgba: pixelsOf(5, 4), blend: "multiply", hidden: false }], pixelsOf(5, 4)));
  check(back.width === 5 && back.layers.length === 1 && back.layers[0]!.name === "a", "render layers: the file reads back as written");
}

// ---- 7. refusals of the render layer writer: the TypeScript's messages ----
{
  const w = new PsdWriter(3, 2);
  let msg = "";
  try {
    w.add({ name: "short", rgba: new Uint8ClampedArray(5), blend: "normal", hidden: false, left: 0, top: 0, width: 3, height: 2, kind: "pixel" } as never);
  } catch (e) {
    msg = String((e as Error).message);
  }
  check(msg === 'layer "short" has 5 bytes, not 24', `render layers: a short layer is refused with the TypeScript's message (${msg})`);
}

// ---- 8. timing: 4000 × 3000, ten layers (the first call in this process, then warm) ----
{
  const w = 4000;
  const h = 3000;
  const pixels = pixelsOf(w, h);
  const layers: PsdLayer[] = Array.from({ length: 10 }, (_, k) => ({ ...layerOf(2, w, h), kind: "pixel", name: `L${k}`, left: 0, top: 0, width: w, height: h, rgba: pixels, children: [], blend: "normal", passThrough: false, clipped: false, hidden: false, locked: false, opacity: 255, fill: 255 }) as PsdLayer);
  const big: PsdDoc = { width: w, height: h, ppi: 300, mode: "rgb", depth: 8, layers, composite: null, big: false };
  const time = (f: () => Uint8Array): [number, Uint8Array] => {
    const t0 = performance.now();
    const out = f();
    return [performance.now() - t0, out];
  };
  const [m1, mOut] = time(() => writePsd(big, {}));
  const [t1, tOut] = time(() => writePsdTs(big, {}));
  const warm: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [mw] = time(() => writePsd(big, {}));
    const [tw] = time(() => writePsdTs(big, {}));
    warm.push(`module ${mw.toFixed(0)} ms, TypeScript ${tw.toFixed(0)} ms`);
  }
  check(sameBytes(tOut, mOut), `4000 × 3000 with ten layers: module and TypeScript equal to the byte (${mOut.length} bytes)`);
  console.log(`     first call: module ${m1.toFixed(0)} ms, TypeScript ${t1.toFixed(0)} ms; then warm: ${warm.join("; ")}`);
}

console.log(`hand-overs in all: ${handed} (the refusals and the unknown blend above)`);
console.log(failures === 0 ? "psdWasm.check: all checks passed" : `psdWasm.check: ${failures} failed`);
if (failures > 0) process.exitCode = 1;
