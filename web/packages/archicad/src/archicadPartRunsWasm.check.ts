// Checks archicad.wasm's placed parts' runs from the file's own read (host_read.rs, operation 435 partRuns([file, wanted])),
// to the bit (differ), against operation 480 (gdl_host.rs runParts) given the TypeScript's hostRead(read), files and
// recordOf(part) (gdlRoute.ts), on the same file:
//   - every public project (under ARCHICAD_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/pln and plan), with the
//     classes readArchicad gathers: every door, window, object and lamp, in readArchicad's order;
//   - made-up reads of each project: no library part content gathered (every run null, as runOf gives), no placed parts
//     (the library gathered, no part classes), and the file cut short at seeded lengths (where the TypeScript's read throws,
//     the module must throw the same words, or hand the file over: NO_WASM).
// The TypeScript's read is decodeArchicad over readObjects with the same class set the module gets, so both read the same.
// A trap, a difference, or an error where the TypeScript reads is a failure. A part the module hands to the TypeScript
// (`handedOver`) is counted and printed. The largest project is timed both ways (the TypeScript's hostRead, recordOf and
// op 480 against the module's op 435, which reads the file too), warm, best of three.
// Run from web/:  npx tsx packages/archicad/src/archicadPartRunsWasm.check.ts </dev/null
// Without any public project the check says so and exits 0.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { decodeArchicad, ARCHICAD_CLASSES, type ArchicadRead } from "./read.ts";
import { readObjects } from "./objects.ts";
import { LIBPART_CLASSES, LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { MODEL_VIEW_OPTIONS_CLASSES } from "./modelViewOptions.ts";
import { hostRead, recordOf } from "./gdlRoute.ts";
import type { Placeable } from "./gdl/host.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm loads (${wasmBytes.length.toLocaleString("en")} bytes)`);

const SAMPLES = process.env.ARCHICAD_SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`;
const projectRoots = [join(SAMPLES, "pln"), join(SAMPLES, "plan")].filter((d) => existsSync(d));

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

const projects = projectRoots.flatMap(filesUnder);
if (!projects.length) {
  console.log(`skipped: no public projects under ${SAMPLES}`);
  process.exit(0);
}

/** The classes readArchicad gathers (its set, with the library part content). */
const WANTED: string[] = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];
/** Made-up: no library part content gathered. */
const NO_CONTENT: string[] = WANTED.filter((c) => c !== LIBPART_CONTENT_CLASS);
/** Made-up: no Model View Options classes (a name past ASCII hands the whole file to the TypeScript, so this one runs the parts). */
const NO_MVO: string[] = WANTED.filter((c) => !MODEL_VIEW_OPTIONS_CLASSES.includes(c));
/** Made-up: the library gathered, no placed part (no door, window, object, lamp or skylight class). */
const NO_PARTS: string[] = WANTED.filter((c) => !LIBPART_CLASSES.has(c) || c === LIBPART_CONTENT_CLASS);

/** The TypeScript's read of bytes gathering the given classes (readArchicad's read, with its class set). */
async function tsRead(bytes: Uint8Array, classes: readonly string[]): Promise<ArchicadRead> {
  const read = async (off: number, len: number): Promise<Uint8Array> => bytes.subarray(off, off + len);
  return decodeArchicad(await readObjects(read, bytes.length, new Set(classes)));
}

/** The placed parts in readArchicad's order, as op 480 takes them. */
function partsOf(arch: ArchicadRead): Placeable[] {
  const lp = arch.libparts;
  return [...lp.doors, ...lp.windows, ...lp.objects, ...lp.lamps];
}

/** The TypeScript's answer: op 480 over hostRead, files and recordOf, or every null with no library (runOf gives null there). */
function tsAnswer(arch: ArchicadRead): unknown[] {
  const list = partsOf(arch);
  if (!arch.library) return list.map(() => null);
  const files = arch.library.filter((f) => f.gsm).map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes }));
  return wasm.strict(480, { read: hostRead(arch), files, parts: list.map((p) => recordOf(p)) }) as unknown[];
}

/** The module's answer: operation 435 over the file's bytes and the class texts. */
function moduleAnswer(bytes: Uint8Array, classes: readonly string[]): unknown[] {
  return wasm.strict(435, { file: bytes, wanted: [...classes] }) as unknown[];
}

let handed = 0;
let handedFile = 0;
let ran = 0;
let compared = 0;
let placed = 0;

/** One comparison: the TypeScript's read of the classes, then the module's read of the same bytes. */
async function compare(label: string, bytes: Uint8Array, classes: readonly string[]): Promise<void> {
  let arch: ArchicadRead;
  try {
    arch = await tsRead(bytes, classes);
  } catch (err) {
    // the TypeScript's read throws: the module throws the same words, or hands the file over (NO_WASM)
    const want = err instanceof Error ? err.message : String(err);
    let got: string;
    try {
      const r = wasm.call(435, { file: bytes, wanted: [...classes] });
      got = r === NO_WASM ? "NO_WASM" : "an answer";
    } catch (e2) {
      got = e2 instanceof Error ? e2.message : String(e2);
    }
    check(got === "NO_WASM" || got === want, `${label}: the read throws in TypeScript ("${want}"), the module gives "${got}"`);
    return;
  }
  const expected = tsAnswer(arch);
  let got: unknown[];
  try {
    got = moduleAnswer(bytes, classes);
  } catch (err) {
    // the module hands the whole file to the TypeScript (a string it cannot give to the bit): counted, not a difference
    if (!(err instanceof HandedToTypeScript)) throw err;
    handedFile++;
    check(true, `${label}: the module hands the file to TypeScript (${err.message})`);
    return;
  }
  const d = differ(expected, got);
  compared++;
  placed += expected.length;
  for (const r of expected) if (r && typeof r === "object" && "bodies" in r) ran++;
  for (const r of got) if (r && typeof r === "object" && !Array.isArray(r) && "handedOver" in r) handed++;
  check(d === "", `${label}: ${expected.length} placed parts${d ? ` (${d})` : ""}`);
}

/** A seeded generator in [0, 1). */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---- the public projects, and made-up reads of each -----------------------------------------------------------------

for (const path of projects) {
  const name = path.slice(SAMPLES.length + 1);
  const bytes = new Uint8Array(readFileSync(path));
  await compare(`${name} (all classes)`, bytes, WANTED);
  await compare(`${name} (no library part content)`, bytes, NO_CONTENT);
  await compare(`${name} (no Model View Options classes)`, bytes, NO_MVO);
  await compare(`${name} (library, no placed parts)`, bytes, NO_PARTS);
  const rnd = seeded(bytes.length);
  for (const share of [0.97, 0.6 + 0.3 * rnd()]) {
    await compare(`${name} (cut short at ${Math.round(share * 100)}%)`, bytes.subarray(0, Math.floor(bytes.length * share)), WANTED);
  }
}

// ---- timing: the largest project, warm, best of three --------------------------------------------------------------

const largest = projects.reduce((a, b) => (statSync(b).size > statSync(a).size ? b : a));
const largestBytes = new Uint8Array(readFileSync(largest));
const timeIt = async (fn: () => unknown): Promise<number> => {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    await fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const tsArch = await tsRead(largestBytes, WANTED);
const tsMs = await timeIt(() => tsAnswer(tsArch));
const tsReadMs = await timeIt(() => tsRead(largestBytes, WANTED));
const modMs = await timeIt(() => moduleAnswer(largestBytes, WANTED));
console.log(
  `time, ${largest.slice(SAMPLES.length + 1)} (${largestBytes.length.toLocaleString("en")} bytes, ${partsOf(tsArch).length} placed parts): ` +
    `TypeScript read ${tsReadMs.toFixed(1)} ms, then hostRead, recordOf and op 480 ${tsMs.toFixed(1)} ms; ` +
    `module op 435 (its read and runs) ${modMs.toFixed(1)} ms`
);

console.log(`compared ${compared} reads, ${placed} placed parts in all (${ran} runs drew bodies); ${handed} parts and ${handedFile} files handed to TypeScript`);
console.log(failures ? `${failures} FAILED` : "all ok");
process.exit(failures ? 1 : 0);
