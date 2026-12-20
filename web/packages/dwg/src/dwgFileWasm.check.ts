// Checks dwg.wasm (the Rust in ../rust: the file layer of read.ts) against read.ts itself, to the bit, or the same
// error message. Run from web/:
//   npx tsx packages/dwg/src/dwgFileWasm.check.ts </dev/null
// On made-up input: bit strings for every Bits method in sequences (past the end too), compressed streams for both
// decompressors, header sections, classes sections, object maps and the R2007 handle stream, and on the public DWG
// samples (~/Desktop/openvwx-scratch/version-samples/dwg and dwg-r2007-extra, recursively): each whole, cut short at
// many points and with bytes changed. The file layer (sections, header) is timed on the largest sample.
// DWG_WASM_ROUNDS scales the made-up cases (default 1). A trap or any difference is a failure; a hand-off to the
// TypeScript (HandedToTypeScript) is counted and printed.

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { ClassesJob, ClassesOutcome } from "./dwgFileWasmWorker.check.ts";
import { Bits, crcFailuresOfTs, decompress18, decompress21, fileOf, headerOf, headerVariablesOf, objectMap, sectionsOf, WINDOWS_1252, type DwgFile } from "./read.ts";
import { r2007HeaderHandles } from "./dwgR2007Handles.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
const diffs: string[] = [];
function fail(what: string): void {
  failures++;
  if (diffs.length < 12) diffs.push(what);
}

const module = readFileSync(new URL("../dwg.wasm", import.meta.url));
await wasm.use(module);
console.log(`${wasm.inUse() ? "ok  " : "FAIL"} dwg.wasm starts (${module.length.toLocaleString("en")} bytes)`);
if (!wasm.inUse()) failures++;

// ---- running both sides ------------------------------------------------------------------------------------------------

type Outcome = { value: unknown } | { error: string };

function runTs(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) throw e;
    return { error: (e as Error).message };
  }
}

/** Compares wasm.strict(op, input) with the TypeScript's value or message; a hand-off is counted, a trap fails. */
function both(label: string, op: number, input: unknown, ts: () => unknown): void {
  const expected = runTs(ts);
  let got: Outcome;
  try {
    got = { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      fail(`${label}: the module trapped (${e.message})`);
      return;
    }
    got = { error: (e as Error).message };
  }
  compared++;
  const d = differ(got, expected);
  if (d) fail(`${label}: ${d}`);
}

// ---- the classes comparisons, judged in worker processes --------------------------------------------------------------
// The classes calls are most of this check's time (a corrupt section makes classesOf read zeros for millions of bits), and
// each is independent of the others, so they are made here in the same order, as before, and judged by WORKERS worker
// processes (dwgFileWasmWorker.check.ts: the same both() on each input, to the bit). The counts and messages are the
// same, in the same order; the workers start after the timed rows' inputs are made and nothing else here runs with them.

const WORKERS = Number(process.env.DWG_CHECK_WORKERS ?? 6);
const deferred: { label: string; job: Omit<ClassesJob, "id"> }[] = [];
function deferClasses(label: string, kind: ClassesJob["kind"], v: number, maint: number, bytes: Uint8Array): void {
  deferred.push({ label, job: { kind, v, maint, bytes: Array.from(bytes) } });
}

function runClassesJobs(jobs: ClassesJob[]): Promise<ClassesOutcome[]> {
  return new Promise((resolve, reject) => {
    const outcomes = new Array<ClassesOutcome>(jobs.length);
    if (jobs.length === 0) return resolve(outcomes);
    let next = 0;
    let done = 0;
    const children: ChildProcess[] = [];
    const stop = (): void => {
      for (const c of children) c.kill();
    };
    const helper = fileURLToPath(new URL("./dwgFileWasmWorker.check.ts", import.meta.url));
    const feed = (c: ChildProcess): void => {
      c.stdin!.write(`${JSON.stringify(jobs[next++])}\n`);
    };
    for (let k = 0; k < Math.min(WORKERS, jobs.length); k++) {
      const c = spawn(process.execPath, ["--import", "tsx", helper], { stdio: ["pipe", "pipe", "inherit"] });
      children.push(c);
      createInterface({ input: c.stdout! }).on("line", (line) => {
        const { id, out } = JSON.parse(line) as { id: number; out: ClassesOutcome };
        outcomes[id] = out;
        done++;
        if (done === jobs.length) {
          stop();
          resolve(outcomes);
        } else if (next < jobs.length) feed(c);
      });
      c.on("error", (e) => {
        stop();
        reject(e);
      });
      c.on("exit", (code) => {
        if (done < jobs.length) {
          stop();
          reject(new Error(`a classes worker exited (${code}) with ${jobs.length - done} jobs left`));
        }
      });
      feed(c);
    }
  });
}

/** Judges every deferred classes comparison, counting and reporting each as both() would, in the order it was made. */
async function judgeClasses(): Promise<void> {
  const outcomes = await runClassesJobs(deferred.map((d, id) => ({ id, ...d.job })));
  deferred.forEach((d, i) => {
    const out = outcomes[i]!;
    if (out.status === "tsTrap") throw new WebAssembly.RuntimeError(out.message);
    if (out.status === "handed") handed++;
    else if (out.status === "trap") fail(`${d.label}: the module trapped (${out.message})`);
    else {
      compared++;
      if (out.d) fail(`${d.label}: ${out.d}`);
    }
  });
}

const pairs = (m: ReadonlyMap<unknown, unknown>): [unknown, unknown][] => [...m.entries()];
const hvJs = (v: unknown): unknown => (typeof v === "object" && v !== null ? { ...(v as object) } : v);
const varsJs = (m: ReadonlyMap<string, unknown>): unknown[] => [...m.entries()].map(([k, v]) => [k, hvJs(v)]);
const codeOf = (b: Uint8Array): string => String.fromCharCode(...b.subarray(0, 6));

/** The same shape the Rust probe 10 gives: the file's version and sections, the acis section as the file holds it */
function sectionsJs(b: Uint8Array): unknown {
  const f = fileOf(b, codeOf(b));
  const s = sectionsOf(f);
  return {
    v: f.v,
    maint: f.maint,
    header: s.header ?? undefined,
    classes: s.classes ?? undefined,
    handles: s.handles,
    objects: s.objects,
    acis: s.info.get("AcDb:AcDsPrototype_1b") ?? undefined,
    info: [...s.info.entries()],
  };
}

function headerJs(b: Uint8Array): unknown {
  const f = fileOf(b, codeOf(b));
  const s = sectionsOf(f);
  if (!s.header) throw new Error("no header section");
  const h = headerOf(f, s.header);
  return { variables: varsJs(h.variables), endBit: h.endBit, insunits: h.insunits, ltscale: h.ltscale, section: h.section };
}

function bitsJs(buf: Uint8Array, pos: number, v: number, text: number, steps: number[], defs: number[]): unknown {
  const f: DwgFile = { bytes: buf, v, maint: 0, decoder: text === 1 ? new TextDecoder("shift_jis") : WINDOWS_1252 };
  const r = new Bits(buf, pos, f);
  const out: unknown[] = [];
  let d = 0;
  for (const s of steps) {
    switch (s) {
      case 0: out.push(r.bit()); break;
      case 1: out.push(r.bb()); break;
      case 2: out.push(r.byte()); break;
      case 3: out.push(r.rs()); break;
      case 4: out.push(r.rl()); break;
      case 5: out.push(r.rd()); break;
      case 6: out.push(r.bs()); break;
      case 7: out.push(r.bl()); break;
      case 8: out.push(r.bll()); break;
      case 9: out.push(r.bd()); break;
      case 10: out.push(r.dd(defs[d++])); break;
      case 11: { const p = r.rd2(); out.push([p.x, p.y]); break; }
      case 12: { const p = r.bd3(); out.push([p.x, p.y, p.z]); break; }
      case 13: out.push(r.bt()); break;
      case 14: { const p = r.be(); out.push([p.x, p.y, p.z]); break; }
      case 15: out.push(r.mc()); break;
      case 16: out.push(r.ms()); break;
      case 17: out.push(r.ot()); break;
      case 18: out.push(r.handle(defs[d++])); break;
      case 19: out.push(r.tv()); break;
      case 20: out.push(r.tu()); break;
      case 21: r.room(defs[d++]); out.push(undefined); break;
      case 22: out.push(r.pos); break;
    }
  }
  return out;
}

function decompressJs(fn: typeof decompress18, src: Uint8Array, at: number, size: number, outLen: number): unknown {
  const out = new Uint8Array(outLen);
  fn(src, at, size, out);
  return out;
}

// ---- made-up inputs ----------------------------------------------------------------------------------------------------

let seed = 0x5eed;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

/** random bytes, with zeros and the end codes (0x11, 0x00) more often, as compressed streams and bit strings have them */
function bytesOf(n: number, biased: boolean): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    b[i] = biased && r < 0.3 ? 0 : biased && r < 0.45 ? 0x11 : int(256);
  }
  return b;
}

const ROUNDS = Math.max(1, Number(process.env.DWG_WASM_ROUNDS ?? 1));
const VERSIONS = [1012, 1014, 1015, 1018, 1021, 1024, 1027, 1032];

// ---- the bit stream ----------------------------------------------------------------------------------------------------

for (let k = 0; k < 1500 * ROUNDS; k++) {
  const buf = bytesOf(int(48), rnd() < 0.5);
  const steps: number[] = [];
  const n = 1 + int(14);
  for (let i = 0; i < n; i++) steps.push(int(23));
  const defs: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    defs.push(r < 0.3 ? int(40) - 8 : r < 0.5 ? 0 : r < 0.6 ? -0 : new Float64Array(new Uint8Array(bytesOf(8, false)).buffer)[0]);
  }
  const pos = int(8 * buf.length + 12) - 4;
  const v = pick(VERSIONS);
  const text = rnd() < 0.04 ? 1 : 0;
  both(`bits #${k}`, 19, [buf, pos, v, text, steps, defs], () => bitsJs(buf, pos, v, text, steps, defs));
}

// ---- the compressed streams ----------------------------------------------------------------------------------------------

for (let k = 0; k < 1200 * ROUNDS; k++) {
  const src = bytesOf(int(160), true);
  const at = int(6);
  const size = int(src.length + 4);
  const outLen = int(260);
  both(`decompress18 #${k}`, 17, [src, at, size, outLen], () => decompressJs(decompress18, src, at, size, outLen));
  both(`decompress21 #${k}`, 18, [src, at, size, outLen], () => decompressJs(decompress21, src, at, size, outLen));
}

// ---- the public samples ----------------------------------------------------------------------------------------------------

const ROOTS = ["/Users/cal/Desktop/openvwx-scratch/version-samples/dwg", "/Users/cal/Desktop/openvwx-scratch/version-samples/dwg-r2007-extra"];
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.dwg$/i.test(name)) out.push(p);
  }
  return out;
}
const samples = ROOTS.flatMap((r) => {
  try {
    return walk(r);
  } catch {
    return [];
  }
});
console.log(`samples: ${samples.length}`);

/** a copy of the bytes with a few changed, the same each run */
function changed(b: Uint8Array): Uint8Array {
  const c = b.slice();
  for (let k = 0; k < 4 && c.length > 0; k++) c[int(c.length)] ^= 1 << int(8);
  return c;
}

let largest: { path: string; bytes: Uint8Array } | null = null;
for (const path of samples) {
  const b = new Uint8Array(readFileSync(path));
  let readable = true;
  try {
    sectionsJs(b);
  } catch {
    readable = false;
  }
  if (readable && (!largest || b.length > largest.bytes.length)) largest = { path, bytes: b };
  const cuts = [0, 0.02, 0.1, 0.3, 0.6, 0.9].map((c) => b.subarray(0, Math.floor(b.length * c)));
  for (const x of [b, ...cuts, changed(b), changed(b), changed(b)]) {
    both(`sections ${path}`, 10, x, () => sectionsJs(x));
    both(`header ${path}`, 11, x, () => headerJs(x));
    both(`crc ${path}`, 15, x, () => crcFailuresOfTs(x));
  }
  // the file's sections, under other releases' layouts too
  let secs: ReturnType<typeof sectionsOf> | null = null;
  try {
    secs = sectionsOf(fileOf(b, codeOf(b)));
  } catch {
    secs = null;
  }
  if (!secs) continue;
  const hdr = secs.header;
  const cls = secs.classes;
  const f = fileOf(b, codeOf(b));
  for (const v of [f.v, 1021, 1032]) {
    if (hdr) for (const maint of [0, 5]) {
      const sec = rnd() < 0.5 ? hdr : changed(hdr);
      both(`headerVariables ${path} v${v}`, 12, [v, sec, maint], () => {
        const h = headerVariablesOf(v, sec, maint);
        return { variables: varsJs(h.variables), endBit: h.endBit };
      });
      for (const cepsn of [undefined, 0, 3]) {
        both(`r2007 ${path} v${v} ${cepsn}`, 16, [hdr, cepsn, v, 160], () => {
          const r = r2007HeaderHandles(hdr, cepsn, v, 160);
          return { handles: pairs(r.handles), start: r.start, end: r.end, relative: r.relative };
        });
      }
    }
    if (cls) {
      const sec = changed(cls);
      deferClasses(`classes ${path} v${v}`, "sample", v, f.maint, cls);
      deferClasses(`classes changed ${path} v${v}`, "changed", v, f.maint, sec);
    }
  }
  if (secs.handles) {
    both(`objectMap ${path}`, 14, secs.handles, () => objectMap(secs.handles));
    const moved = changed(secs.handles);
    both(`objectMap changed ${path}`, 14, moved, () => objectMap(moved));
  }
}
console.log(`samples read: ${samples.length}, the largest ${largest?.path ?? "none"}`);

// ---- made-up sections and objects ---------------------------------------------------------------------------------------

for (let k = 0; k < 800 * ROUNDS; k++) {
  const sec = bytesOf(int(220), true);
  both(`objectMap made-up #${k}`, 14, sec, () => objectMap(sec));
}
for (let k = 0; k < 400 * ROUNDS; k++) {
  const b = bytesOf(int(400), false);
  if (b.length >= 6 && rnd() < 0.7) b.set([0x41, 0x43, 0x31, 0x30, 0x31, 0x35], 0);
  both(`crc made-up #${k}`, 15, b, () => crcFailuresOfTs(b));
}
for (let k = 0; k < 400 * ROUNDS; k++) {
  const sec = bytesOf(int(160), false);
  const v = pick([1015, 1018, 1021, 1024]);
  const f: DwgFile = { bytes: sec, v, maint: int(8), decoder: WINDOWS_1252 };
  deferClasses(`classes made-up #${k}`, "made", v, f.maint, sec);
}

await judgeClasses();

// ---- timing: the file layer on the largest sample -------------------------------------------------------------------------

if (largest) {
  const b = largest.bytes;
  const time = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  time(() => wasm.strict(10, b));
  const tsSections = time(() => sectionsJs(b));
  const rsSections = time(() => wasm.strict(10, b));
  const tsHeader = time(() => headerJs(b));
  const rsHeader = time(() => wasm.strict(11, b));
  console.log(`largest ${largest.path.replace(/^.*version-samples\//, "")} (${b.length.toLocaleString("en")} bytes):`);
  console.log(`  sections  TypeScript ${tsSections.toFixed(1)} ms, dwg.wasm ${rsSections.toFixed(1)} ms`);
  console.log(`  header    TypeScript ${tsHeader.toFixed(1)} ms, dwg.wasm ${rsHeader.toFixed(1)} ms`);
}

console.log(`${failures === 0 ? "ok  " : "FAIL"} ${compared.toLocaleString("en")} comparisons, ${failures} differences, ${handed} handed to the TypeScript`);
for (const d of diffs) console.log(`     ${d}`);
if (failures > 0) process.exitCode = 1;
