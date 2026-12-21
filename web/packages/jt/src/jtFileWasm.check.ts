// Checks jt.wasm's readJtFile (operation 4, made into the JtFile by jtFileFlat.ts), censusJt (operation 5) and
// jtUnitFactorMm (operation 6) against read.ts: the same JtFile to the bit (its segments, their payloads and elements,
// the property tables and both Maps in the same order), or the same refusal in the same words; the same census; the same
// factor. Run from web/:
//   node --expose-gc --import tsx packages/jt/src/jtFileWasm.check.ts </dev/null
// On the JT files under JT_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/jt; never named here) and
// JT_FILE_ROUNDS mutants of each (default 300), on made-up files of every version and segment kind (jtMadeUp.check.ts)
// and their mutants, on made-up JtFiles with odd types, compressions and type ids for the census, and on unit names.
// A trap, or an answer handed to the TypeScript where the TypeScript reads it, is a failure; a census handed over is
// counted (a made-up file whose key is `__proto__`, whose text holds a lone surrogate or whose segment type is NaN), and so is a file whose version
// line has a number of more than 15 digits. The gate's peek
// (jtFileRoute.ts) runs on every file, and must never throw. Times the largest file.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { jtFileRouted, readJtFile } from "./index.ts";
import { jtFileOfFlat, type JtFileFlat } from "./jtFileFlat.ts";
import { damaged, madeUpJt, rng, TYPE_IDS, type MadeUp } from "./jtMadeUp.check.ts";
import { censusJt, jtUnitFactorMmTs, readJtFile as readJtFileTs, type JtFile } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../jt.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `jt.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

type Outcome = { value: unknown } | { error: string } | { trap: string } | { handed: string };
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    // a text with a lone surrogate cannot cross (wasm.call gives NO_WASM for it, and the TypeScript reads it)
    if (e instanceof Error && e.message.includes("unpaired surrogate cannot be passed")) return { handed: e.message };
    return { error: (e as Error).message };
  }
}
/** Where two outcomes differ, or "". */
function outcomeDiffer(rust: Outcome, ts: Outcome): string {
  if ("trap" in rust) return `the module trapped: ${rust.trap}`;
  if ("handed" in rust) return `the module handed it to the TypeScript: ${rust.handed}`;
  if ("error" in rust || "error" in ts) return "error" in rust && "error" in ts ? (rust.error === ts.error ? "" : `refused in other words: ${rust.error} / ${ts.error}`) : "error" in rust ? `the module refused, read.ts read it: ${rust.error}` : `read.ts refused, the module read it: ${(ts as { error: string }).error}`;
  return differ((rust as { value: unknown }).value, (ts as { value: unknown }).value);
}

// ---- readJtFile ----------------------------------------------------------------------------------------------------

const fileOfModule = (bytes: Uint8Array): JtFile => jtFileOfFlat(bytes, wasm.strict(4, [bytes]) as JtFileFlat);
let compared = 0;
let refused = 0;
let firstDiff = "";
let handedFiles = 0;
/** Compares one file; `mayHand`: a version line of more than 15 digits, which the module hands to read.ts. */
function compareFile(bytes: Uint8Array, label: string, mayHand = false): void {
  compared++;
  const ts = run(() => readJtFileTs(bytes));
  if ("error" in ts) refused++;
  const rust = run(() => fileOfModule(bytes));
  if (mayHand && "handed" in rust) handedFiles++;
  const d = mayHand && "handed" in rust ? "" : outcomeDiffer(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
  // the gate's peek never throws, whatever the bytes
  const gate = run(() => jtFileRouted(bytes));
  if (!("value" in gate) && !firstDiff) firstDiff = `jtFileRouted threw: ${JSON.stringify(gate)}\n     in ${label}`;
}

function jtFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? jtFiles(p) : /\.jt$/i.test(n) ? [p] : [];
  });
}
const sampleDir = process.env.JT_SAMPLES ?? join(homedir(), "Desktop", "openvwx-scratch", "version-samples", "jt");
const samples = jtFiles(sampleDir).sort().map((p) => new Uint8Array(readFileSync(p)));
const r = rng(0x51a7);
const rounds = Number(process.env.JT_FILE_ROUNDS ?? 300);
{
  const t0 = performance.now();
  for (const bytes of samples) {
    compareFile(bytes, "a sample");
    for (let k = 0; k < rounds; k++) compareFile(damaged(bytes, r), `a mutant of a sample (round ${k})`);
  }
  check(firstDiff === "", `${samples.length} samples and ${(samples.length * rounds).toLocaleString("en")} mutants read the same (${compared - refused} read, ${refused} refused in the same words, ${((performance.now() - t0) / 1000).toFixed(1)} s)${firstDiff ? `: ${firstDiff}` : ""}`);
}

// made-up files: every version, compression and shape, whole and damaged
{
  firstDiff = "";
  const [c0, r0] = [compared, refused];
  const t0 = performance.now();
  const versions: [number, number][] = [[8, 0], [8, 1], [9, 5], [10, 0], [10, 3], [10, 5], [10, 6]];
  const compressions: MadeUp["compression"][] = ["none", "zlib", "lzma", "stored", "algo1", "mixed"];
  let made = 0;
  for (let seed = 1; seed <= 240; seed++) {
    const [major, minor] = versions[seed % versions.length]!;
    const m: MadeUp = { major, minor, segments: 1 + (seed % 5), elements: seed % 7, dataBytes: 40, compression: compressions[seed % compressions.length]!, propertyNodes: seed % 6, seed };
    const file = madeUpJt(m);
    made++;
    compareFile(file, `made-up ${JSON.stringify(m)}`);
    for (let k = 0; k < 12; k++) compareFile(damaged(file, r), `a mutant of made-up ${JSON.stringify(m)}`);
  }
  // headers read as Number reads them: leading zeros, a long minor, a major past 10 named in the refusal, too short
  const head = (line: string): Uint8Array => {
    const base = madeUpJt({ major: 8, minor: 1, segments: 1, elements: 2, dataBytes: 8, compression: "none", propertyNodes: 1, seed: 3 });
    const out = base.slice();
    for (let i = 0; i < 80; i++) out[i] = i < line.length ? line.charCodeAt(i) & 255 : 0x20;
    return out;
  };
  for (const line of ["Version 08.01 JT", "Version 8.000000000000000000000001", "Version 8.99999999999999999999999", "Version 11.0", "Version 7.9", "Version 1234567890123456789012345.5", "Version 8", "Version x.1", "version 8.1", " Version 8.1", "Version 9.5ÿ", "Version 10.5"]) {
    compareFile(head(line), `a header ${JSON.stringify(line)}`, /\d{16}/.test(line.replace(/(^|\D)0+/g, "$1")));
  }
  check(handedFiles === 2, `the two version lines with a number of more than 15 digits go to read.ts (${handedFiles})`);
  compareFile(new Uint8Array(104), "104 zeros");
  compareFile(new Uint8Array(0), "nothing");
  check(firstDiff === "", `${made} made-up files, ${made * 12} mutants and 14 headers read the same (${compared - c0 - (refused - r0)} read, ${refused - r0} refused in the same words, ${((performance.now() - t0) / 1000).toFixed(1)} s)${firstDiff ? `: ${firstDiff}` : ""}`);
}

// ---- censusJt ------------------------------------------------------------------------------------------------------

{
  firstDiff = "";
  let censuses = 0;
  let handed = 0;
  const compareCensus = (file: JtFile, label: string): void => {
    censuses++;
    const rust = run(() => wasm.strict(5, [file]));
    if ("handed" in rust) {
      handed++;
      return;
    }
    const d = outcomeDiffer(rust, run(() => censusJt(file)));
    if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
  };
  for (const bytes of samples) compareCensus(readJtFileTs(bytes), "a sample");
  for (let seed = 1; seed <= 120; seed++) {
    const versions: [number, number][] = [[8, 1], [9, 5], [10, 3], [10, 5]];
    const [major, minor] = versions[seed % versions.length]!;
    const file = madeUpJt({ major, minor, segments: 1 + (seed % 6), elements: seed % 9, dataBytes: 30, compression: (["none", "zlib", "mixed", "stored", "lzma"] as const)[seed % 5], propertyNodes: 2, seed });
    compareCensus(readJtFileTs(file), `made-up ${seed}`);
  }
  // made-up JtFiles: types the Map keys alike (-0 and 0), compressions and type ids that are array indexes or an
  // object's own names, an empty file
  const el = (typeId: string, n: number) => ({ typeId, base: 0, objectId: -1, data: new Uint8Array(n) });
  const seg = (type: number, compression: string, elements: ReturnType<typeof el>[], length = 100) => ({ id: "s", type, length, compression, payload: null, elements, error: undefined });
  const odd = (segments: ReturnType<typeof seg>[]): JtFile => ({ version: "9.5", major: 9, minor: 5, lsgSegmentId: "", segments, elements: new Map(), bySegmentId: new Map() }) as unknown as JtFile;
  const oddFiles: [string, JtFile][] = [
    ["no segments", odd([])],
    ["types out of order, -0 and 0, infinities", odd([seg(30, "none", []), seg(-0, "zlib", []), seg(0, "lzma", [], 7.5), seg(Infinity, "none", []), seg(-Infinity, "lzma", [], 1e300), seg(4, "unknown", []), seg(-3, "none", [])])],
    ["a type of NaN (handed over: V8 sorts it by its own TimSort)", odd([seg(4, "none", []), seg(NaN, "none", []), seg(2, "none", [])])],
    ["compressions that are array indexes", odd([seg(4, "7", []), seg(4, "none", []), seg(4, "2", []), seg(4, "10", []), seg(4, "01", []), seg(4, "4294967295", []), seg(4, "4294967294", [])])],
    ["compressions an object inherits", odd([seg(4, "constructor", []), seg(4, "toString", []), seg(4, "toString", []), seg(4, "hasOwnProperty", [])])],
    ["type ids an object inherits or that are indexes", odd([seg(4, "none", [el("constructor", 3), el("toString", 1), el("constructor", 2), el("12", 5), el("3", 1), el(TYPE_IDS[0]!, 9), el("unnamed", 0)])])],
    ["every type id", odd([seg(6, "none", TYPE_IDS.map((t, i) => el(t, i)))])],
  ];
  for (const [label, file] of oddFiles) compareCensus(file, label);
  const handedBefore = handed;
  compareCensus(odd([seg(4, "__proto__", [])]), "a compression of __proto__");
  compareCensus(odd([seg(4, "none", [el("__proto__", 1)])]), "a type id of __proto__");
  compareCensus(odd([seg(4, "none", [el("\ud800x", 1)])]), "a type id with a lone surrogate");
  check(handed - handedBefore === 3, "a census with a key of __proto__ or a lone surrogate in a text goes to the TypeScript");
  check(firstDiff === "", `${censuses} censuses the same (${handed} handed to the TypeScript)${firstDiff ? `: ${firstDiff}` : ""}`);
}

// ---- jtUnitFactorMm ------------------------------------------------------------------------------------------------

{
  firstDiff = "";
  const names = ["Millimeters", " millimetres ", "MILLIMETERS", "meters", "Metres\n", " inches ", "feet", "yards", "miles", "mils", "micrometer", "micrometers", "kilometers", "kilometres", "decimeters", "decimetres", "centimeters", "centimetres", "Kilometers", "KILOMETRES", "furlongs", "", " ", "constructor", "toString", "__proto__", "hasOwnProperty", "inch", "\ud800inches", "inches\udc00", "﻿meters﻿", "ＭＥＴＥＲＳ", "MİLES", "metERS"];
  let same = 0;
  let handed = 0;
  for (const name of names) {
    const rust = run(() => wasm.strict(6, [name]));
    if ("handed" in rust) {
      handed++;
      continue;
    }
    const d = outcomeDiffer(rust, run(() => jtUnitFactorMmTs(name)));
    if (d && !firstDiff) firstDiff = `${d} for ${JSON.stringify(name)}`;
    else if (!d) same++;
  }
  check(handed === 2, "the two names with a lone surrogate go to the TypeScript");
  check(firstDiff === "", `${same} of ${names.length - handed} unit names give the same factor${firstDiff ? `: ${firstDiff}` : ""}`);
}

// ---- the largest, timed ---------------------------------------------------------------------------------------------

{
  const big = madeUpJt({ major: 9, minor: 5, segments: 300, elements: 400, dataBytes: 120, compression: "zlib", propertyNodes: 20000, seed: 77 });
  readJtFileTs(big);
  fileOfModule(big);
  let t = performance.now();
  const ts = readJtFileTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rs = fileOfModule(big);
  const rsMs = performance.now() - t;
  check(differ(rs, ts) === "", `a made-up ${(big.length / 1e6).toFixed(1)} MB JT 9.5 file of 120,000 zlib elements reads the same: read.ts ${tsMs.toFixed(1)} ms, jt.wasm ${rsMs.toFixed(1)} ms (warm)`);
}

// ---- routing ---------------------------------------------------------------------------------------------------------

if (samples.length) {
  const one = samples[0]!;
  check(differ(readJtFile(one), readJtFileTs(one)) === "", "readJtFile with jt.wasm gives read.ts's JtFile");
  await wasm.use(null);
  check(wasm.call(4, [one]) === NO_WASM && differ(readJtFile(one), readJtFileTs(one)) === "", "without jt.wasm, readJtFile is read.ts's");
}

console.log(failures ? `${failures} FAILED` : "all jtFile checks pass");
process.exit(failures ? 1 : 0);
