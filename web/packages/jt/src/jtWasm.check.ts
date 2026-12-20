// Checks jt.wasm (the Rust in ../rust) against read.ts: the same model (parts, faces, colours, skipped, warnings and frame)
// to the bit, or the same refusal. Run from web/:
//   npx tsx packages/jt/src/jtWasm.check.ts </dev/null
// On the JT files under JT_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/jt; their names are counted, never
// printed), on mutants of them made here (cut short, bytes changed in the header, the table of contents and the data, seeded,
// JT_WASM_ROUNDS per file, default 40), and timed on the largest sample. Routing is checked last, with the module taken away.
// A file the Rust refuses is handed back to read.ts (HandedToTypeScript here), which must refuse it too, in its own words;
// a Rust error that isn't handed back must be read.ts's message exactly. A trap or a model that differs is a failure.
// `npx tsx scripts/rust.ts check` makes sure jt.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { parseJt as parseJtTs } from "./read.ts";
import { parseJt } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../jt.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `jt.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ---------------------------------------------------------------------------------------------------

type Outcome = { model: unknown } | { error: string; handed?: true } | { trap: string };

/** read.ts's (or jt.wasm's) model, or the message it throws; a trap is its own outcome. */
function run(f: () => unknown): Outcome {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { error: e.message, handed: true };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let refused = 0;
let handed = 0;
let firstDiff = "";
/** Records one file: the two outcomes must match, a refusal handed back to read.ts matching its refusal, any other in its words. */
function record(label: string, rust: Outcome, ts: Outcome): void {
  compared++;
  if ("error" in rust && "error" in ts && (rust.handed || rust.error === ts.error)) {
    refused++;
    if (rust.handed) handed++;
    return;
  }
  const d = "error" in rust && "error" in ts ? `Rust refused in other words: ${rust.error} / ${ts.error}` : "trap" in rust ? `Rust trapped: ${rust.trap}` : "error" in rust ? `Rust refused, TypeScript read it: ${rust.error}` : "error" in ts ? `TypeScript refused, Rust read it` : "model" in rust && "model" in ts ? differ(rust.model, ts.model) : "the outcomes differ";
  if (d && !firstDiff) {
    firstDiff = `${d}\n     in ${label}`;
    if (lastBytes && process.env.JT_DUMP) writeFileSync(process.env.JT_DUMP, lastBytes);
  }
}

let lastBytes: Uint8Array | null = null;
function compareFile(file: Uint8Array, label: string): void {
  lastBytes = file;
  record(label, run(() => wasm.strict(0, [file])), run(() => parseJtTs(file)));
}

// ---- the files --------------------------------------------------------------------------------------------------

/** The JT files under a folder, recursively. */
function jtFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...jtFiles(p));
    else if (/\.jt$/i.test(name)) out.push(p);
  }
  return out;
}

const samples = process.env.JT_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "jt");
const sampleFiles = jtFiles(samples);
check(sampleFiles.length > 0 || !existsSync(samples), `${sampleFiles.length} JT samples found under JT_SAMPLES`);

/** A seeded generator, so a failing mutant can be run again. */
let seed = 0x2f6e2b1;
function rand(): number {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
}

const rounds = Number(process.env.JT_WASM_ROUNDS ?? 40);
let largest: Uint8Array | null = null;
for (const path of sampleFiles) {
  const bytes = new Uint8Array(readFileSync(path));
  if (!largest || bytes.length > largest.length) largest = bytes;
  compareFile(bytes, "a sample");
  for (let r = 0; r < rounds; r++) {
    const kind = rand();
    let mutant: Uint8Array;
    if (kind < 0.25) {
      mutant = bytes.slice(0, Math.floor(rand() * bytes.length));
    } else {
      mutant = bytes.slice();
      const flips = 1 + Math.floor(rand() * 8);
      // biased to the header and the table of contents (the first 200 bytes and the last 4 KB) half the time
      for (let f = 0; f < flips; f++) {
        const i = rand() < 0.5 ? Math.floor(rand() * Math.min(200, mutant.length)) : Math.floor(rand() * mutant.length);
        mutant[i] = Math.floor(rand() * 256);
      }
    }
    compareFile(mutant, `a mutant of a sample (round ${r})`);
  }
}
check(compared > 0, `${compared} files compared: ${compared - refused} read, ${refused} refused in both (${handed} handed back to read.ts)`);
check(firstDiff === "", firstDiff || "the models and refusals match");

// ---- timing on the largest sample --------------------------------------------------------------------------------

if (largest) {
  const t0 = performance.now();
  parseJtTs(largest);
  const ts = performance.now() - t0;
  const t1 = performance.now();
  wasm.strict(0, [largest]);
  const rs = performance.now() - t1;
  console.log(`     largest sample (${(largest.length / 1e6).toFixed(2)} MB): TypeScript ${ts.toFixed(0)} ms, Rust ${rs.toFixed(0)} ms`);
}

// ---- routing: the public parseJt with the module taken away reads in TypeScript, with it in Rust ----------------

if (sampleFiles.length > 0) {
  const one = new Uint8Array(readFileSync(sampleFiles[0]));
  await wasm.use(null);
  check(!wasm.inUse(), "without jt.wasm, parseJt reads in TypeScript");
  const ts = run(() => parseJt(one));
  await wasm.use(wasmBytes);
  const rs = run(() => parseJt(one));
  check(differ("trap" in ts ? null : ts, "trap" in rs ? null : rs) === "" || ("error" in ts && "error" in rs), "parseJt gives the same model with and without jt.wasm");
}

console.log(failures === 0 ? "all jt.wasm checks pass" : `${failures} jt.wasm check(s) failed`);
if (failures > 0) process.exit(1);
