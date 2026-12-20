// Checks archicad.wasm (the Rust in ../rust) against the TypeScript readers, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadWasm.check.ts </dev/null
// Probes: hex, u16, u32, i32, f64 (and past the end), utf16At, chainLayout and the Cursor on made-up bytes and offsets.
// Decoders, on every file under ARCHICAD_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/pln and .../plan,
// recursively; never committed): readAttributes, readClassifications, readProperties, readModelViewOptions,
// readCombination, readRenovationFilters, setMembers and segmentProfileParts, each module call against the TypeScript
// and each routed function through its public name. On the files under 20 MB the attribute, property and view-option
// payloads are also cut short and have bytes changed. Timed: the largest file, module against TypeScript.
// `npx tsx scripts/rust.ts check` makes sure archicad.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { ATTRIBUTE_CLASSES, readAttributes, readAttributesTs, segmentProfileParts } from "./attributes.ts";
import { readClassifications } from "./classifications.ts";
import { PROPERTY_CLASSES, PROPERTY_VALUE_CLASSES, readProperties, readPropertiesTs } from "./properties.ts";
import { MODEL_VIEW_OPTIONS_CLASSES, readCombination, readCombinationTs, readModelViewOptions, readModelViewOptionsTs } from "./modelViewOptions.ts";
import { readRenovationFilters, readRenovationFiltersTs, RENOVATION_CLASSES, setMembers, setMembersTs } from "./renovation.ts";
import { Cursor, chainLayout, f64, hex, i32, objectsInFile, type ArchicadObject, type ObjectsByClass, u16, u32, utf16At } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
function same(label: string, ts: () => unknown, rust: () => unknown): void {
  compared++;
  const d = differ(outcome(rust), outcome(ts));
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- probes ------------------------------------------------------------------------------------------------------

let seed = 2612;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

/** Bytes with the values the layouts read: small counts, the 0x82/0x83 markers, 01 00 text heads, zero runs. */
function madeUpBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rand();
    b[i] = r < 0.3 ? pick([0, 1, 2, 3, 4, 5, 9, 0x11, 0x12, 0x82, 0x83]) : r < 0.4 ? int(256) : r < 0.5 ? 0 : r < 0.6 ? 0xff : int(64);
  }
  return b;
}

const source = madeUpBytes(40_000);
for (let t = 0; t < 1500; t++) {
  const len = int(t % 3 === 0 ? 8 : 300);
  const start = int(source.length - len);
  const d = source.slice(start, start + len);
  const o = int(len + 8) - 4;
  const n = pick([0, 1, 2, 3, 8, 16, 17, 40, 65, 100]);
  same("hex", () => hex(d, o, n), () => wasm.strict(100, [d, o, n]));
  same("u16", () => u16(d, o), () => wasm.strict(101, [d, o]));
  same("u32", () => u32(d, o), () => wasm.strict(102, [d, o]));
  same("i32", () => i32(d, o), () => wasm.strict(103, [d, o]));
  same("f64", () => f64(d, o), () => wasm.strict(104, [d, o]));
  same("utf16At", () => utf16At(d, o), () => wasm.strict(105, [d, o]));
  const p = int(len + 20) - 6;
  const end = int(len + 20);
  same("chainLayout", () => chainLayout(d, p, end), () => wasm.strict(106, [d, p, end]));
  // a Cursor through a run of reads, past its end included
  const kinds: [number, number][] = Array.from({ length: 1 + int(8) }, () => [int(8), int(20)]);
  same(
    "Cursor",
    () => {
      const c = new Cursor(d);
      const reads: unknown[] = [];
      for (const [k, nn] of kinds) {
        if (k === 0) {
          c.skip(nn);
          reads.push(null);
        } else if (k === 1) reads.push(c.u8());
        else if (k === 2) reads.push(c.u16());
        else if (k === 3) reads.push(c.u32());
        else if (k === 4) reads.push(c.i32());
        else if (k === 5) reads.push(c.f64());
        else if (k === 6) reads.push(c.guid());
        else reads.push(c.utf16());
      }
      return { reads, at: c.at };
    },
    () => wasm.strict(107, [d, kinds]),
  );
}
check(!firstDiff, `probes on made-up bytes agree (${compared} comparisons)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the decoders on the samples ----------------------------------------------------------------------------------

const roots = process.env.ARCHICAD_SAMPLES
  ? [process.env.ARCHICAD_SAMPLES]
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (!/\.(tsv|txt|zip|md)$/i.test(name) && name !== "READ") out.push(p);
  }
  return out;
}

const PROPERTY_READ = new Set<string>([PROPERTY_CLASSES.item, PROPERTY_CLASSES.group, PROPERTY_CLASSES.definition, ...PROPERTY_VALUE_CLASSES]);
const MVO_READ = new Set<string>(MODEL_VIEW_OPTIONS_CLASSES);
const RENOVATION_READ = new Set<string>(RENOVATION_CLASSES);

/** The module's value for a call, or the TypeScript's when the module hands the input over (wasm.call gives NO_WASM then). */
function viaModule(op: number, input: unknown, ts: () => unknown): unknown {
  const r = wasm.call(op, input);
  return r === NO_WASM ? ts() : r;
}

/** The decoders' values for one file's objects: every module call and its TypeScript reader. */
function compareAll(label: string, objects: ObjectsByClass, full: boolean): void {
  same(`${label} readAttributes`, () => readAttributesTs(objects), () => wasm.strict(0, objectsFor(objects, ATTRIBUTE_CLASSES)));
  same(`${label} readProperties`, () => readPropertiesTs(objects), () => wasm.strict(3, objectsFor(objects, PROPERTY_READ)));
  same(`${label} readModelViewOptions`, () => readModelViewOptionsTs(objects), () => viaModule(4, objectsFor(objects, MVO_READ), () => readModelViewOptionsTs(objects)));
  same(`${label} readRenovationFilters`, () => readRenovationFiltersTs(objects), () => wasm.strict(6, objectsFor(objects, RENOVATION_READ)));
  same(`${label} setMembers`, () => setMembersTs(objects), () => wasm.strict(7, objectsFor(objects, RENOVATION_READ)));
  if (!full) return;
  // the public names: routed through the module, they give the TypeScript's values
  same(`${label} readAttributes (public)`, () => readAttributesTs(objects), () => readAttributes(objects));
  same(`${label} readProperties (public)`, () => readPropertiesTs(objects), () => readProperties(objects));
  same(`${label} readModelViewOptions (public)`, () => readModelViewOptionsTs(objects), () => readModelViewOptions(objects));
  same(`${label} setMembers (public)`, () => setMembersTs(objects), () => setMembers(objects));
  same(`${label} readRenovationFilters (public)`, () => readRenovationFiltersTs(objects), () => readRenovationFilters(objects));
}

const samples: string[] = roots.flatMap(filesUnder);
let decodedFiles = 0;
let largest = { file: "", size: 0 };
for (const file of samples) {
  const size = statSync(file).size;
  let objects: ObjectsByClass;
  try {
    objects = objectsInFile(readFileSync(file));
  } catch {
    continue; // not an Archicad 17 or later file
  }
  decodedFiles++;
  if (size > largest.size) largest = { file, size };
  const label = file.split("/").slice(-2).join("/");
  compareAll(label, objects, true);

  // readClassifications reads every object (the element links are in every class): the whole file, through the module
  same(`${label} readClassifications`, () => readClassifications(objects), () => wasm.strict(2, objectsFor(objects, new Set(objects.keys()))));

  // the view options' combinations, one by one
  for (const o of objects.get(MODEL_VIEW_OPTIONS_CLASSES[0]!) ?? []) {
    same(`${label} readCombination`, () => readCombinationTs(o.data), () => viaModule(5, o.data, () => readCombinationTs(o.data)));
    same(`${label} readCombination (public)`, () => readCombinationTs(o.data), () => readCombination(o.data));
  }
  // segment profiles of the profile, material and line type payloads
  for (const cls of ["3151ab31ae818141a7147e4d3dd1a91d", "e02affd5ddebb549a850b5cfe9e0b438", "6ee7b99d473f6a4182d9f63a9de807e7"]) {
    for (const o of (objects.get(cls) ?? []).slice(0, 400)) {
      same(`${label} segmentProfileParts`, () => segmentProfileParts(o.data), () => wasm.strict(1, o.data));
    }
  }

  // payloads cut short and bytes changed, on the small files
  if (size < 20 * 1024 * 1024) {
    for (const mutated of mutations(objects)) compareAll(`${label} ${mutated.label}`, mutated.objects, false);
  }
}
check(!firstDiff, `the decoders agree with TypeScript on ${decodedFiles} file(s) (${compared} comparisons)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

/** Variants of one file: a payload cut short at a few points, or with bytes changed, one object at a time (attribute, property and view-option classes). */
function mutations(objects: ObjectsByClass): { label: string; objects: ObjectsByClass }[] {
  const out: { label: string; objects: ObjectsByClass }[] = [];
  const classes = [...new Set<string>([...ATTRIBUTE_CLASSES, ...PROPERTY_READ, ...MVO_READ])];
  for (const cls of classes) {
    const list = objects.get(cls) ?? [];
    for (const index of [...new Set([0, Math.floor(list.length / 2), list.length - 1])]) {
      if (index < 0 || index >= list.length) continue;
      const o = list[index]!;
      const cuts = [0, 3, 39, 41, 47, 60, 80, Math.floor(o.data.length / 2), o.data.length - 1].filter((k) => k >= 0 && k < o.data.length);
      for (const k of cuts) out.push({ label: `cut ${cls.slice(0, 6)}#${index}@${k}`, objects: withData(objects, cls, index, o, o.data.subarray(0, k)) });
      for (let f = 0; f < 3; f++) {
        const flipped = new Uint8Array(o.data);
        for (let x = 0; x < 3; x++) flipped[int(flipped.length)] ^= pick([1, 0x80, 0xff, 0x10]);
        out.push({ label: `flip ${cls.slice(0, 6)}#${index}`, objects: withData(objects, cls, index, o, flipped) });
      }
    }
  }
  return out;
}

function withData(objects: ObjectsByClass, cls: string, index: number, o: ArchicadObject, data: Uint8Array): ObjectsByClass {
  const out = new Map(objects);
  const list = [...(objects.get(cls) ?? [])];
  list[index] = { guid: o.guid, data };
  out.set(cls, list);
  return out;
}

// ---- timing on the largest file ------------------------------------------------------------------------------------

if (largest.file) {
  const objects = objectsInFile(readFileSync(largest.file));
  const time = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const name = largest.file.split("/").slice(-2).join("/");
  const size = `${(largest.size / 1048576).toFixed(0)} MB`;
  const attrTs = time(() => readAttributesTs(objects));
  const attrRust = time(() => wasm.strict(0, objectsFor(objects, ATTRIBUTE_CLASSES)));
  console.log(`time readAttributes on ${name} (${size}): TypeScript ${attrTs.toFixed(0)} ms, module ${attrRust.toFixed(0)} ms (the class map and its copy included)`);
  const propTs = time(() => readPropertiesTs(objects));
  const propRust = time(() => wasm.strict(3, objectsFor(objects, PROPERTY_READ)));
  console.log(`time readProperties on ${name} (${size}): TypeScript ${propTs.toFixed(0)} ms, module ${propRust.toFixed(0)} ms`);
  const mvoTs = time(() => readModelViewOptionsTs(objects));
  const mvoRust = time(() => wasm.strict(4, objectsFor(objects, MVO_READ)));
  console.log(`time readModelViewOptions on ${name} (${size}): TypeScript ${mvoTs.toFixed(0)} ms, module ${mvoRust.toFixed(0)} ms`);
}

console.log(failures ? `\n${failures} failures` : "\nall ok");
if (failures) process.exit(1);
