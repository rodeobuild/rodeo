// Checks step.wasm (the Rust in ../rust) against read.ts's text side, op 0: stepBodyOf's batches, product shapes and schema
// note, or the same error, to the bit. Run from web/:
//   npx tsx packages/step/src/stepWasm.check.ts </dev/null
// On the public STEP samples (STEP_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/step, recursively, zips and
// all), on mutants of them (cut, flipped, lines dropped and doubled) at several batch sizes, on made-up STEP text that
// exercises solids, shells, assemblies, product shapes, face usages, schemas and lists, zipped and gzipped, then the same
// texts cut and scrambled. The largest sample is timed both ways. STEP_WASM_ROUNDS scales the made-up texts (default 1).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import { readStep, stepBodyOf, stepBodyTs, type StepBody } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../step.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `step.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Outcome = { ok: unknown } | { error: string } | { trap: string } | { handed: string };

/** Runs f: its value, or the message it threw; a trap and a hand-off to the TypeScript are told apart. */
function run(f: () => unknown): Outcome {
  try {
    return { ok: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

/** The TypeScript's body as the module gives it: Sets as arrays. */
function plain(b: StepBody): { said: string | null; batches: Uint8Array[]; shapes: { groups: number[]; compound: number[] } | null } {
  return {
    said: b.said,
    batches: b.batches,
    shapes: b.shapes ? { groups: [...b.shapes.groups], compound: [...b.shapes.compound] } : null,
  };
}

let compared = 0;
let handed = 0;
let mismatches = 0;
let firstDiff = "";
const view = (u: Uint8Array): Buffer => Buffer.from(u.buffer, u.byteOffset, u.byteLength);

/** op 0 on [bytes, batch] against stepBodyTs; the first difference is kept for the report. */
function compare(input: Uint8Array, batch: number, what: string): void {
  compared++;
  const ts = run(() => plain(stepBodyTs(input, batch)));
  const rust = run(() => wasm.strict(0, [input, batch]));
  let d = "";
  if ("handed" in rust) {
    handed++;
    return;
  }
  const words = (o: Outcome): string => ("ok" in o ? "a value" : "error" in o ? `error "${o.error}"` : "trap" in o ? `trap ${o.trap}` : `handed ${o.handed}`);
  if ("trap" in rust || "trap" in ts) d = `trap: ts ${words(ts)}, rust ${words(rust)}`;
  else if ("error" in ts || "error" in rust) {
    if (!("error" in ts && "error" in rust && ts.error === rust.error)) d = `ts ${words(ts)}, rust ${words(rust)}`;
  } else if ("ok" in ts && "ok" in rust) {
    const a = ts.ok as ReturnType<typeof plain>;
    const b = rust.ok as ReturnType<typeof plain>;
    if (a.batches.length !== b.batches.length) d = `batches ${a.batches.length} vs ${b.batches.length}`;
    for (let i = 0; !d && i < a.batches.length; i++) if (Buffer.compare(view(a.batches[i] as Uint8Array), view(b.batches[i] as Uint8Array)) !== 0) d = `batch ${i} differs`;
    if (!d) d = differ({ said: a.said, shapes: a.shapes }, { said: b.said, shapes: b.shapes }) ?? "";
  }
  if (d && !firstDiff) firstDiff = `${what} batch ${batch}: ${d}`;
  if (d) mismatches++;
}

// ---- zips and gzip --------------------------------------------------------------------------------------------------

/** A stored (uncompressed) zip holding the named files, as the zipped STEP files are. */
function zipOf(files: [string, Uint8Array][]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, Buffer.from(data));
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(at, 42);
    central.push(cd, nameBuf);
    at += local.length + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, cdBuf, end]));
}

// ---- made-up STEP text --------------------------------------------------------------------------------------------

let seed = 7741;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)] as T;

const TYPES = [
  "MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP", "SHELL_BASED_SURFACE_MODEL", "TRIANGULATED_FACE_SET", "TESSELLATED_SOLID",
  "TESSELLATED_SHELL", "GEOMETRIC_SET", "CLOSED_SHELL", "OPEN_SHELL", "ADVANCED_FACE", "GEOMETRIC_ITEM_SPECIFIC_USAGE", "DATUM_SYSTEM",
  "PRODUCT_DEFINITION_SHAPE", "SHAPE_DEFINITION_REPRESENTATION", "SHAPE_REPRESENTATION_RELATIONSHIP", "SHAPE_REPRESENTATION",
  "ADVANCED_BREP_SHAPE_REPRESENTATION", "CARTESIAN_POINT", "AXIS2_PLACEMENT_3D", "DIRECTION", "PRODUCT", "NEXT_ASSEMBLY_USAGE_OCCURRENCE",
  "COLOUR_RGB", "STYLED_ITEM", "PRESENTATION_LAYER_ASSIGNMENT", "MANIFOLD_SOLID_BREP ", "ITEM_IDENTIFIED_REPRESENTATION_USAGE", "",
];
const SCHEMAS = [
  "AP214_CONTROLLED_INTERFACE", "CONFIG_CONTROL_DESIGN", "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF", "AUTOMOTIVE_DESIGN_CC1",
  "AUTOMOTIVE_DESIGN", "AUTOMOTIVE_DESIGN_X", "AP203_CONFIGURATION_CONTROLLED_3D_DESIGN_OF_MECHANICAL_PARTS_AND_ASSEMBLIES_MIM_LF",
  "CONFIGURATION_CONTROL_3D_DESIGN_ED2_MIM", "", "AP203_CONFIG", "SOMEéSCHEMA", "AP214 spaced", "AP242_X",
];

/** One argument: a reference (sometimes missing, huge or repeated), a list, a number, a string, an enum, a comment or a $. */
function argOf(ids: number[], depth: number): string {
  const r = rand();
  if (r < 0.3) return `#${rand() < 0.1 ? int(5000) + 1e6 : rand() < 0.05 ? 99999999999999999999 : pick(ids)}`;
  if (r < 0.45 && depth < 3) return `(${Array.from({ length: int(4) }, () => argOf(ids, depth + 1)).join(",")})`;
  if (r < 0.5) return "()";
  if (r < 0.6) return String(int(100) - 50) + (rand() < 0.5 ? ".5" : "");
  if (r < 0.7) return `'${pick(["abc", "it''s", "(#1)", "x # y", "/* #2 */", "", "été"])}'`;
  if (r < 0.75) return pick([".T.", ".F.", ".ELEMENT.", "$", "*"]);
  if (r < 0.8) return `/* #${pick(ids)} */ #${pick(ids)}`;
  return `#0${int(9)}`;
}

/** A DATA section's entities, with the usages, shapes and solids the module reads, and a header naming a schema. */
function stepText(): string {
  const n = 2 + int(40);
  const ids = Array.from({ length: n }, (_, i) => (rand() < 0.05 ? 1 + int(3) : i + 1));
  const schema = pick(SCHEMAS);
  const header = rand() < 0.1 ? "" : `FILE_SCHEMA(('${schema}'));`;
  let out = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('x'),'2;1');\nFILE_NAME('a.stp','',(''),(''),'','','');\n${header}\nENDSEC;\nDATA;\n`;
  for (const id of ids) {
    const type = pick(TYPES);
    const count = int(5);
    const args = Array.from({ length: count }, () => argOf(ids, 0)).join(",");
    const stmt = rand() < 0.1 ? `#${id}=${type}(${args})` : `#${id} = ${type}(${args})`;
    out += `${stmt};\n`;
    if (rand() < 0.05) out += `/* a comment; with a ' quote */\n`;
  }
  if (rand() < 0.2) out += "DATUM_SYSTEM_EXTRA;\n";
  if (rand() < 0.9) out += "ENDSEC;\nEND-ISO-10303-21;\n";
  return out;
}

/** A tiny assembly with solids, shells, a face usage the module drops, product shapes and colours: exercises every branch. */
function assemblyText(): string {
  const solids = 1 + int(6);
  let out = `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('${pick(["AP214_CONTROLLED_INTERFACE", "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF", "AUTOMOTIVE_DESIGN"])}'));\nENDSEC;\nDATA;\n`;
  out += "#1=CARTESIAN_POINT('',(0.,0.,0.));\n#2=DIRECTION('',(0.,0.,1.));\n#3=AXIS2_PLACEMENT_3D('',#1,#2,$);\n";
  let next = 10;
  const reps: number[] = [];
  for (let s = 0; s < solids; s++) {
    const face = next++;
    const shell = next++;
    const brep = next++;
    const rep = next++;
    const prod = next++;
    const def = next++;
    const pds = next++;
    const sdr = next++;
    out += `#${face}=ADVANCED_FACE('',(),#1,.T.);\n`;
    out += `#${shell}=CLOSED_SHELL('',(#${face}));\n`;
    out += `#${brep}=${pick(["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP"])}('s${s}',#${shell});\n`;
    out += `#${rep}=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#3,#${brep}),#9);\n`;
    out += `#${prod}=PRODUCT('p${s}','p${s}','',(#9));\n`;
    out += `#${def}=PRODUCT_DEFINITION_SHAPE('',$,#${pds});\n`;
    out += `#${pds}=PRODUCT_DEFINITION('x',$,#${prod},#9);\n`;
    out += `#${sdr}=SHAPE_DEFINITION_REPRESENTATION(#${def},#${rep});\n`;
    if (rand() < 0.5) out += `#${next}=GEOMETRIC_ITEM_SPECIFIC_USAGE('',$,#${rep},#${face},#${def});\n`;
    if (rand() < 0.3) out += `#${next + 1}=DATUM_SYSTEM('',(#${face}));\n`;
    reps.push(rep);
    next += 2;
  }
  out += "#9=GEOMETRIC_REPRESENTATION_CONTEXT(3);\n";
  if (reps.length > 1) out += `#${next++}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#${reps[0]},#${reps[1]});\n`;
  out += `#${next++}=COLOUR_RGB('',0.1,0.2,0.3);\n`;
  out += "ENDSEC;\nEND-ISO-10303-21;\n";
  return out;
}

/** The made-up files: STEP text, assemblies, zips of them (one, two or none named .stp), and gzip. */
function madeUp(): Uint8Array[] {
  const out: Uint8Array[] = [];
  const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
  for (let i = 0; i < 900 * (Number(process.env.STEP_WASM_ROUNDS) || 1); i++) {
    const text = i % 3 === 0 ? assemblyText() : stepText();
    const r = rand();
    out.push(enc(text));
    if (r < 0.1) out.push(zipOf([["part.STEP", enc(text)], ["notes.txt", enc("hi")]]));
    else if (r < 0.15) out.push(zipOf([["a.stp", enc(text)], ["b.stp", enc(text)]]));
    else if (r < 0.2) out.push(zipOf([["readme.txt", enc("nothing")]]));
    else if (r < 0.25) out.push(new Uint8Array(gzipSync(enc(text))));
    else if (r < 0.28) out.push(zipOf([]));
  }
  return out;
}

// ---- the samples ----------------------------------------------------------------------------------------------------

const SAMPLES = process.env.STEP_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");

function filesUnder(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const samples = filesUnder(join(SAMPLES, "step")).sort();
const others = [...filesUnder(join(SAMPLES, "iges")), ...filesUnder(join(SAMPLES, "brep"))].sort();
console.log(`samples: ${samples.length} STEP files, ${others.length} IGES and BREP files (read as text too)`);

/** A few mutants of a sample: cut short, a byte changed, a line dropped, a line doubled. */
function mutantsOf(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  const text = Buffer.from(b);
  out.push(new Uint8Array(text.subarray(0, int(text.length + 1))));
  const flipped = Buffer.from(text);
  if (flipped.length) flipped[int(flipped.length)] = pick([35, 39, 40, 41, 44, 59, 10, 47, 0, 255, 61]);
  out.push(new Uint8Array(flipped));
  const lines = text.toString("latin1").split("\n");
  const drop = int(lines.length);
  out.push(new Uint8Array(Buffer.from(lines.filter((_, i) => i !== drop).join("\n"), "latin1")));
  const dup = int(lines.length);
  out.push(new Uint8Array(Buffer.from([...lines.slice(0, dup + 1), ...lines.slice(dup)].join("\n"), "latin1")));
  return out;
}

const BATCHES = [12_000_000, 4_000, 30_000];
let samplesRun = 0;
for (const file of samples) {
  const b = new Uint8Array(readFileSync(file));
  if (b.length > 8_000_000) {
    compare(b, 2_000_000, `sample ${file}`);
    samplesRun++;
    continue;
  }
  const per = b.length > 1_000_000 ? 6 : 60;
  compare(b, 12_000_000, `sample ${file}`);
  compare(b, Math.max(1000, Math.floor(b.length / 3)), `sample ${file}`);
  for (let k = 0; k < per; k++) {
    for (const m of mutantsOf(b)) compare(m, pick(BATCHES), `mutant of ${file}`);
  }
  samplesRun++;
}
for (const file of others) {
  const b = new Uint8Array(readFileSync(file));
  compare(b, 12_000_000, `other ${file}`);
}
console.log(`ok  public samples: ${samplesRun} STEP files, mutants at ${BATCHES.join(", ")} bytes; ${others.length} IGES and BREP files as text`);

// ---- made-up files -----------------------------------------------------------------------------------------------

const made = madeUp();
for (const m of made) {
  compare(m, pick(BATCHES), "made-up");
  compare(m, 60, "made-up small batch");
}
// cut short and scrambled
for (const m of made) {
  if (m.length < 2) continue;
  compare(new Uint8Array(m.subarray(0, int(m.length))), 300, "made-up cut");
  const s = new Uint8Array(m);
  s[int(s.length)] = int(256);
  compare(s, 300, "made-up scrambled");
}
console.log(`ok  made-up files: ${made.length} texts, each whole, at a small batch, cut and scrambled (${compared} compared so far)`);

// ---- the module's own rules: an error and a zip with no STEP member -------------------------------------------------

const enc2 = (s: string): Uint8Array => new TextEncoder().encode(s);
compare(zipOf([["x.txt", enc2("a")]]), 100, "zip with no STEP member");
compare(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]), 100, "damaged zip");
compare(new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0, 1, 2]), 100, "damaged gzip");
check(mismatches === 0, `op 0 matches the TypeScript on every input (${compared} compared, ${handed} handed to the TypeScript, ${mismatches} differ${firstDiff ? `: ${firstDiff}` : ""})`);

// ---- timing on the largest public sample ------------------------------------------------------------------------

const textSamples = samples.filter((f) => /\.(stp|step)$/i.test(f));
const largest = textSamples.reduce((a, f) => (statSync(f).size > statSync(a).size ? f : a), textSamples[0] as string);
const big = new Uint8Array(readFileSync(largest));
const timeIt = (label: string, f: () => unknown): void => {
  const t0 = performance.now();
  const r = f();
  const ms = performance.now() - t0;
  void r;
  console.log(`time ${label}: ${ms.toFixed(0)} ms`);
};
// each timed alone, the TypeScript first then the module, with the batch size the file reads at and one that batches it
for (const batch of [12_000_000, 2_000_000]) {
  timeIt(`TS   text side, batch ${batch.toLocaleString("en")} (${(big.length / 1e6).toFixed(1)} MB)`, () => stepBodyTs(big, batch));
  timeIt(`wasm text side, batch ${batch.toLocaleString("en")}`, () => wasm.strict(0, [big, batch]));
}

// ---- whole reads through occt: readStep with the module and without, to the bit ----------------------------------------

const occt = await loadOcct();
const load = async () => occt;
const readWhole = async (b: Uint8Array): Promise<unknown> => {
  try {
    return await readStep(b, load, {});
  } catch (e) {
    return { error: (e as Error).message };
  }
};
let wholeDiff = 0;
const smallSamples = textSamples.filter((f) => statSync(f).size < 300_000).slice(0, 12);
for (const f of smallSamples) {
  const b = new Uint8Array(readFileSync(f));
  await wasm.use(bytes);
  const withModule = await readWhole(b);
  await wasm.use(null);
  const without = await readWhole(b);
  await wasm.use(bytes);
  const d = differ(withModule, without);
  if (d) {
    wholeDiff++;
    console.log(`     whole read differs: ${f}: ${d}`);
  }
}
check(wholeDiff === 0, `readStep whole, through occt, the same with the module and without, on ${smallSamples.length} small public samples (${wholeDiff} differ)`);

const wholeTime = async (label: string, f: () => Promise<unknown>): Promise<void> => {
  const t0 = performance.now();
  await f();
  console.log(`time ${label}: ${(performance.now() - t0).toFixed(0)} ms`);
};
await wholeTime(`whole read through occt, wasm text side (${(big.length / 1e6).toFixed(1)} MB)`, () => readWhole(big));
await wasm.use(null);
await wholeTime(`whole read through occt, TS text side (${(big.length / 1e6).toFixed(1)} MB)`, () => readWhole(big));
await wasm.use(bytes);

// ---- routing: with no module, stepBodyOf gives the TypeScript's bodies ----------------------------------------------

await wasm.use(null);
const inputs = [enc2(assemblyText()), zipOf([["a.stp", enc2(assemblyText())]]), new Uint8Array(gzipSync(enc2(assemblyText())))];
let routed = true;
for (const i of inputs) {
  const a = plain(stepBodyOf(i, 12_000_000));
  const b = plain(stepBodyTs(i, 12_000_000));
  if (differ(a, b)) routed = false;
}
check(routed, "with no module, stepBodyOf gives read.ts's bodies");
await wasm.use(bytes);

console.log(failures === 0 ? "all checks pass" : `${failures} check(s) FAILED`);
if (failures > 0) process.exitCode = 1;
