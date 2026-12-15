// Checks tekla.wasm (the Rust in ../rust) against the TypeScript reader: the same model (readTekla), container
// (readTeklaContainer) and profile sections (teklaSection), or the same error, to the bit. Run from web/:
//   npx tsx packages/tekla/src/teklaWasm.check.ts </dev/null
// On the package's own synthetic containers (tekla.check.ts's), profile names from every table row and made-up
// ones, on made-up 8.95 databases (every table of the schema, parts, attributes, coordinate systems, contour
// polygons, positioning, strings and skipped objects, in several footers), the same databases cut short and with
// bytes changed, on every .db1 under TEKLA_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/tekla), and
// on the largest sample and a 30,000-member model, each timed alone. `npx tsx scripts/rust.ts check` makes sure
// tekla.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, faceCount } from "@rodeo.build/format";
import { readTekla as readTeklaTs } from "./read.ts";
import { readTeklaContainer as readTeklaContainerTs } from "./tekla-container.ts";
import { teklaSection as teklaSectionTs } from "./tekla-profile.ts";
import { readTekla, readTeklaContainer, teklaSection } from "./index.ts";
import { wasm } from "./wasm.ts";
import { TEKLA_895_TABLES, TEKLA_895_FIELDS, type TeklaField } from "./tekla-schema.ts";
import { TEKLA_EURO_I, TEKLA_AMERICAN_I, TEKLA_AMERICAN_CHANNEL, TEKLA_AMERICAN_ANGLE } from "./tekla-sections.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../tekla.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `tekla.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** the TypeScript's value or message, and the module's: a trap fails, rather than falling back */
function both(ts: () => unknown, op: number, input: unknown): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { value: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(ts), rust: run(() => wasm.strict(op, input)) };
}

let compared = 0;
let firstDiff = "";
let diffs = 0;
function compare(label: string, ts: () => unknown, op: number, input: unknown): void {
  const { ts: a, rust: b } = both(ts, op, input);
  compared++;
  const d = differ(b, a);
  if (d) {
    diffs++;
    if (!firstDiff) firstDiff = `${d} (${label})`;
  }
}
function section(name: string, count: number, started: number): void {
  console.log(`  ${name}: ${count.toLocaleString("en")} compared in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}
function sectionDone(label: string, started: number): void {
  check(diffs === 0, `${label} read the same${diffs ? ` (${diffs} differ; first: ${firstDiff})` : ""}`);
  console.log(`    ${((performance.now() - started) / 1000).toFixed(1)} s`);
  diffs = 0;
  firstDiff = "";
}

// ---- the package's own synthetic containers (tekla.check.ts's) ----------------------------------------------------

const END = [0x66, 0xc0, 0xce, 0xdb];
const FOOT = [0x4f, 0x61, 0xbc, 0x00];
const plain = [0x00, ...END];
const u32 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
function table(tuple: number, desc: number[], rows: Array<{ marker: number; body: number[] }>, footer: number[]): number[] {
  const out: number[] = [...u32(tuple), ...u32(desc.length), ...desc.flatMap(u32)];
  for (const r of rows) out.push(r.marker, ...r.body, ...new Array(8).fill(0));
  return out.concat(footer);
}
const UUID = "1d095ff5-e384-4b1b-b63c-92013390e023";
const fixed: Uint8Array[] = [
  new Uint8Array([...ascii("Xsteel"), 0x85, 0x20, ...ascii("8.95"), 0x20, ...ascii(UUID), 1, 0, 0, 0, 0xbc, 0xc0, 0xce, 0xdb,
    ...table(0, [], [], plain),
    ...table(4, [0, 1], [{ marker: 0, body: [1, 0, 0, 0] }, { marker: 0x08, body: [2, 0, 0, 0] }], plain),
    ...table(2, [0], [{ marker: 0, body: [3, 0] }], plain),
    ...table(4, [0], [{ marker: 0, body: [9, 9, 9, 9] }], [0x00, ...FOOT])]),
  new Uint8Array([...ascii("Xsteel"), 0x81, 0x20, ...ascii("7.82"), 1, 0, 0, 0, 0xbc, 0xc0, 0xce, 0xdb, ...table(0, [], [], plain), ...table(4, [0], [{ marker: 0, body: [1, 2, 3, 4] }], plain), ...table(4, [0], [{ marker: 0, body: [5, 6, 7, 8] }], [0x00, ...FOOT])]),
  new Uint8Array([]),
  new Uint8Array(ascii("Xsteel")),
  new Uint8Array([...ascii("Xsteel"), 0x7f, 0x20, ...ascii("8.95"), ...new Uint8Array(20)]),
  new Uint8Array([...ascii("Xsteel"), 0x85, 0x20, ...ascii("8"), ...new Uint8Array(20)]),
  new Uint8Array([...ascii("Xsteel"), 0x85, 0x20, ...ascii("8.9.5"), ...new Uint8Array(20)]),
  new Uint8Array([...ascii("Xsteel"), 0x85, 0x20, ...ascii("8.95 ff"), ...new Uint8Array(20)]),
  new Uint8Array([...ascii("Xsteel"), 0x85, 0x20, ...ascii("8.95"), 0x20, ...ascii("not-a-uuid-not-a-uuid-not-a-uuid!!"), ...new Uint8Array(40)]),
  new Uint8Array([...ascii("Xsteel"), 0x85, 0x20, ...ascii("8.95"), ...new Uint8Array(4), ...END]),
];
for (const [i, f] of fixed.entries()) {
  compare(`fixed container ${i}`, () => readTeklaContainerTs(f), 1, [f]);
  compare(`fixed model ${i}`, () => readTeklaTs(f, "fixed.db1"), 0, [f, "fixed.db1"]);
}
check(diffs === 0, `the package's own containers and damaged headers read the same${diffs ? ` (${diffs} differ; first: ${firstDiff})` : ""}`);
diffs = 0;
firstDiff = "";

// ---- profile names: every row of the section tables, and made-up names ------------------------------------------

const names = new Set<string>();
for (const r of TEKLA_EURO_I) names.add(r[0]);
for (const r of TEKLA_AMERICAN_I) names.add(r[0]);
for (const r of TEKLA_AMERICAN_CHANNEL) names.add(r[0]);
for (const r of TEKLA_AMERICAN_ANGLE) names.add(r[0]);
for (const n of [...names]) {
  names.add(n.replace(/\*/g, "X"));
  names.add(n.toLowerCase());
  names.add(` ${n.replace(/X/g, " X ")} `);
  names.add(n.replace(/X/g, "x").replace(/\*/g, "*"));
}
for (const extra of ["W250X73", "W10X49", "HP310X79", "C10X15.3", "C100X40X17X2", "L102X102X9.5", "L4X4X3/8", "PL20*300", "PL10X300", "SHS100*100*5", "RHS100*50*4", "CHS219.1*6.3", "TUBE50*3", "D20", "ROD12", "RD10", "CH20", "CH10X170", "PLT8X200", "IPE 200", "HEA200", "UB305*165*40", "PFC100", "UPN200", "L100X100", "BOX100*100*5", "", "   ", "\t PL10　", "X", "*", "PL", "PL.5X300", "PL5.X300", "PL.X300", "L100X100X", "C100X40X17X2X3", "W1X1", "W0X0", "PL1e3X2", "PL00010X0300", "D0", "PD0*0", "CHS10*5", "CHS10*4.99999", "RHS10*10*5", "BOX10*10*5", "RHS10*10*4.9", "ROD99999999999999999999999999"]) names.add(extra);
let rnd = 77;
const rand = (): number => (rnd = (Math.imul(rnd, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const PREFIXES = ["IPE", "HEA", "HEB", "HEM", "UC", "IPN", "UB", "W", "HP", "C", "UPN", "PFC", "L", "PL", "PLT", "FL", "BL", "RHS", "SHS", "HSS", "BOX", "CHS", "PD", "TUBE", "RO", "ROD", "RD", "D", "CH", "", "X", "P", "H"];
const NUMS = ["0", "1", "2", "3", "5", "6.3", "9.5", "10", "12", "20", "40", "100", "102", "200", "250.5", "1.", ".5", "00", "007", "1000", "1001", "99999999999999999999", "3.0000001"];
const SEPS = ["X", "x", "*", " ", "", "X*", "/", "*X"];
const TAILS = ["", "", "", "X", "*", " ", "X5", "*7", ".1", "X3X4X5"];
for (let k = 0; k < 6000; k++) {
  const parts: string[] = [];
  parts.push(pick(PREFIXES));
  const n = 1 + int(4);
  for (let i = 0; i < n; i++) {
    parts.push(pick(NUMS));
    if (i < n - 1) parts.push(pick(SEPS));
  }
  parts.push(pick(TAILS));
  let s = parts.join("");
  if (rand() < 0.1) s = s.toLowerCase();
  if (rand() < 0.05) s = ` ${s}\t`;
  names.add(s);
}
{
  const started = performance.now();
  const list = [...names];
  for (const n of list) compare(`profile ${JSON.stringify(n)}`, () => teklaSectionTs(n), 2, [n]);
  section("profile names", list.length, started);
  sectionDone("profile names", started);
}

// ---- made-up 8.95 databases ----------------------------------------------------------------------------------------

const PROFILES = [...names].filter((s) => s.length < 20).slice(0, 600);
const MATS = ["S235JR", "S355J2", "CONCRETE C30/37", "concrete", "", "Steel", "CONCRETE"];
const CLASSES = ["1", "2", "12", "x", "", "007", "99999999999999999999"];
const BENS = ["beam", "column", "plate", "", "brace", "Angle"];

function writeField(rec: DataView, bytesArr: Uint8Array, f: TeklaField, v: number | string): void {
  if (f.type === "u32") rec.setUint32(f.offset, Number(v) >>> 0, true);
  else if (f.type === "f32") rec.setFloat32(f.offset, Number(v), true);
  else if (f.type === "f64") rec.setFloat64(f.offset, Number(v), true);
  else {
    const s = String(v);
    for (let i = 0; i < f.size; i++) bytesArr[f.offset + i] = i < s.length && i < f.size - 1 ? s.charCodeAt(i) & 0xff : 0;
  }
}

/** a table's records: its fields filled from the pools, the rest of each tuple random */
function records(name: string, tuple: number, pools: { attr: number[]; csys: number[]; pos: number[]; nodes: number[]; polys: number[]; strings: number[] }): Array<{ marker: number; body: number[] }> {
  const fields = TEKLA_895_FIELDS[name];
  let count = 0;
  if (name === "part") count = int(40);
  else if (name.startsWith("old_part_attr_") || name === "old_part_attr_911") count = int(25);
  else if (["coordsys_attr", "positioning", "geometry_tree_node", "old_partpolygon_898", "string", "bolt", "welding", "rebar"].includes(name)) count = int(8);
  else if (rand() < 0.1) count = int(3);
  const out: Array<{ marker: number; body: number[] }> = [];
  for (let r = 0; r < count; r++) {
    const body = new Uint8Array(tuple);
    for (let i = 0; i < tuple; i++) body[i] = rand() < 0.5 ? 0 : int(256);
    const dv = new DataView(body.buffer);
    for (const f of (fields ?? []).filter((x) => x.offset + x.size <= tuple)) {
      let v: number | string;
      if (name === "part") {
        v = f.name === "part_attr_id" ? pick([...pools.attr, 0, 99])
          : f.name === "csys_attr_id" ? pick([...pools.csys, 0, 77])
          : f.name === "PositioningAttrId" ? pick([...pools.pos, 0])
          : f.name === "GeometryTreeRootId" ? pick([...pools.nodes, 0])
          : f.name === "csys_length" ? pick([rand() * 12000, 0, -5, 3000])
          : f.name.startsWith("csys_") ? pick([rand() * 4000 - 2000, 0, 1000])
          : int(50);
      } else if (name.startsWith("old_part_attr_")) {
        v = f.name === "id" ? pick(pools.attr)
          : f.name === "Geometry" || f.name === "prof" ? pick(PROFILES)
          : f.name === "ParameterStringId" ? pick([0, 0, ...pools.strings])
          : f.name === "mat" ? pick(MATS)
          : f.name === "ryhma" ? pick(CLASSES)
          : f.name === "ben" ? pick(BENS)
          : int(9);
      } else if (name === "coordsys_attr") {
        v = f.name === "id" ? pick(pools.csys) : f.name.endsWith("_x") || f.name.endsWith("_y") || f.name.endsWith("_z") ? pick([1, 0, 0.5, -1, rand() * 2 - 1, 0.7071067811865476]) : int(4);
      } else if (name === "positioning") {
        v = f.name === "id" ? pick(pools.pos) : f.name.includes("Offset") ? pick([0, rand() * 300 - 150, 25, -10]) : int(4);
      } else if (name === "geometry_tree_node") {
        v = f.name === "Id" ? pick(pools.nodes) : f.name === "Type" ? pick([0, 1, 1, 2]) : f.name === "GeometryId" ? pick(pools.polys) : int(4);
      } else if (name === "old_partpolygon_898") {
        v = f.name === "id" ? pick(pools.polys)
          : /^x\d+$/.test(f.name) ? pick([rand() * 300 - 150, 0, 100, 150, -150, NaN])
          : /^y\d+$/.test(f.name) ? pick([rand() * 200 - 100, 0, 50, -50])
          : /^types\d+$/.test(f.name) ? pick([0, 1, 2, 2147483647, 2147483647])
          : int(4);
      } else if (name === "string") {
        v = f.name === "id" ? pick(pools.strings) : f.name === "next_id" ? pick([0, 0, ...pools.strings]) : f.name === "string" ? pick(["PL", "10", "*300", "X", "IPE200", "", "C", "0"]) : int(3);
      } else continue;
      writeField(dv, body, f, v);
    }
    // a visible row most of the time; the marker's bit 0x08 hides it
    out.push({ marker: rand() < 0.1 ? 0x08 : 0, body: [...body] });
  }
  return out;
}

/** a made-up 8.95 database: the header and every schema table in order, the last with the trailing footer */
function makeDb(): Uint8Array {
  const pools = {
    attr: Array.from({ length: 12 }, (_, i) => i + 1),
    csys: [1, 2, 3, 4],
    pos: [1, 2, 3],
    nodes: Array.from({ length: 12 }, (_, i) => i + 1),
    polys: [1, 2, 3, 4],
    strings: [1, 2, 3, 4, 5],
  };
  const kind = 0x80 + int(16);
  const format = rand() < 0.9 ? "8.95" : pick(["8.95", "7.82", "9.0", "8.9"]);
  const head = [...ascii("Xsteel"), kind, 0x20, ...ascii(format), ...(rand() < 0.7 ? [0x20, ...ascii(UUID)] : []), 1, 0, 0, 0, 0xbc, 0xc0, 0xce, 0xdb];
  const out: number[] = [...head, ...table(0, [], [], plain)];
  const descs = TEKLA_895_TABLES.map(([, , d]) => d);
  const n = TEKLA_895_TABLES.length;
  for (let i = 0; i < n; i++) {
    const [name, tuple0, desc] = TEKLA_895_TABLES[i]!;
    let tuple = tuple0;
    if (rand() < 0.01) tuple += pick([-1, 1, 4]);
    const d = desc.split("").map((c) => Number(c));
    if (rand() < 0.01) d[int(d.length)] = 2;
    const rows = tuple0 > 0 ? records(name, tuple0, pools) : [];
    const footerKind = rand();
    const footer = i === n - 1 ? [0x00, ...FOOT] : footerKind < 0.9 ? plain : footerKind < 0.95 ? [0, 0, 0, 0, 0, ...END] : [0, ...FOOT, 1, 2, 3, 4, ...END];
    out.push(...table(tuple, d, rows, footer));
  }
  void descs;
  return new Uint8Array(out);
}

/** the same bytes cut short, with bytes changed, with a table gone */
function damage(file: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.3) return file.slice(0, int(file.length));
  if (r < 0.7) {
    const out = file.slice();
    for (let k = 0, m = 1 + int(12); k < m; k++) out[int(out.length)] = int(256);
    return out;
  }
  if (r < 0.85) {
    const out = file.slice();
    out[int(Math.min(out.length, 40))] = pick([0, 0x66, 0x4f, 0x80, 0x20, 0x2e, 0xff]);
    return out;
  }
  // a window of the bytes removed (a table or part of one goes)
  const at = int(file.length);
  const len = 1 + int(Math.min(4000, file.length - at));
  return new Uint8Array([...file.subarray(0, at), ...file.subarray(at + len)]);
}

const FILES = Number(process.env.TEKLA_WASM_FILES ?? 1200);
{
  const started = performance.now();
  let made = 0;
  let madeOk = 0;
  let madeRefused = 0;
  for (let k = 0; k < FILES; k++) {
    const file = makeDb();
    made++;
    compare(`made-up database ${k}`, () => readTeklaContainerTs(file), 1, [file]);
    compare(`made-up database ${k} model`, () => readTeklaTs(file, "made.db1"), 0, [file, "made.db1"]);
    try {
      readTeklaTs(file, "made.db1");
      madeOk++;
    } catch {
      madeRefused++;
    }
    const d = damage(file);
    compare(`damaged database ${k}`, () => readTeklaContainerTs(d), 1, [d]);
    compare(`damaged database ${k} model`, () => readTeklaTs(d, "damaged.db1"), 0, [d, "damaged.db1"]);
  }
  section("made-up databases, whole and damaged", made * 4, started);
  console.log(`    whole made-up databases: ${madeOk} read, ${madeRefused} refused (both readers say so)`);
  sectionDone("made-up databases, whole and damaged", started);
}

// ---- the samples ---------------------------------------------------------------------------------------------------

const SAMPLES = process.env.TEKLA_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/tekla`;
const found: string[] = [];
const readable: string[] = [];
if (existsSync(SAMPLES)) {
  const walk = (d: string): void => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.db1$/i.test(e)) found.push(p);
    }
  };
  walk(SAMPLES);
}
{
  const started = performance.now();
  for (const p of found) {
    const file = new Uint8Array(readFileSync(p));
    compare(`sample ${p}`, () => readTeklaContainerTs(file), 1, [file]);
    compare(`sample ${p} model`, () => readTeklaTs(file, p), 0, [file, p]);
    let outcome: string;
    try {
      const m = readTeklaTs(file, p);
      readable.push(p);
      outcome = `${m.parts.length} parts, ${m.parts.reduce((n, x) => n + faceCount(x), 0)} triangles`;
    } catch (e) {
      outcome = `refused: ${(e as Error).message}`;
    }
    console.log(`    ${p.slice(SAMPLES.length + 1)}: ${outcome}`);
  }
  check(diffs === 0, `${found.length} samples read the same${diffs ? ` (${diffs} differ; first: ${firstDiff})` : ""}`);
  console.log(`    ${((performance.now() - started) / 1000).toFixed(1)} s`);
  diffs = 0;
  firstDiff = "";
}
if (!found.length) console.log("no .db1 samples found; samples not compared");

// ---- big, timed, each alone ----------------------------------------------------------------------------------------

function timeAlone(file: Uint8Array, name: string): { tsMs: number; rustMs: number; same: boolean } {
  let t = performance.now();
  readTeklaTs(file, name);
  const tsMs = performance.now() - t;
  t = performance.now();
  wasm.strict(0, [file, name]);
  const rustMs = performance.now() - t;
  // the two outputs again, to compare them (after both timings)
  const a = readTeklaTs(file, name);
  const b = wasm.strict(0, [file, name]);
  return { tsMs, rustMs, same: differ(b, a) === "" };
}

const bigSample = readable.map((p) => ({ p, size: statSync(p).size })).sort((a, b) => b.size - a.size)[0];
if (bigSample) {
  const file = new Uint8Array(readFileSync(bigSample.p));
  const r = timeAlone(file, bigSample.p);
  check(r.same, `the largest sample (${(file.length / 1e6).toFixed(2)} MB) reads the same: TypeScript ${r.tsMs.toFixed(0)} ms, tekla.wasm ${r.rustMs.toFixed(0)} ms`);
}
{
  // a 30,000-member model: each member a beam from the part table with its attributes, one attribute table
  const members = 30000;
  const pools = { attr: [1, 2, 3, 4, 5, 6], csys: [1], pos: [1], nodes: [1], polys: [1], strings: [1] };
  const out: number[] = [...ascii("Xsteel"), 0x85, 0x20, ...ascii("8.95"), 1, 0, 0, 0, 0xbc, 0xc0, 0xce, 0xdb, ...table(0, [], [], plain)];
  for (let i = 0; i < TEKLA_895_TABLES.length; i++) {
    const [name, tuple, desc] = TEKLA_895_TABLES[i]!;
    const d = desc.split("").map(Number);
    let rows: Array<{ marker: number; body: number[] }> = [];
    if (name === "part") {
      rows = Array.from({ length: members }, (_, k) => {
        const body = new Uint8Array(tuple);
        const dv = new DataView(body.buffer);
        const f = Object.fromEntries((TEKLA_895_FIELDS[name] ?? []).map((x) => [x.name, x]));
        dv.setUint32(f.id!.offset, k + 1, true);
        dv.setUint32(f.part_attr_id!.offset, pools.attr[k % 6]!, true);
        dv.setUint32(f.csys_attr_id!.offset, 1, true);
        dv.setFloat64(f.csys_x!.offset, (k % 100) * 100, true);
        dv.setFloat64(f.csys_y!.offset, Math.floor(k / 100) * 100, true);
        dv.setFloat64(f.csys_z!.offset, 0, true);
        dv.setFloat64(f.csys_length!.offset, 3000 + (k % 7) * 100, true);
        return { marker: 0, body: [...body] };
      });
    } else if (name === "coordsys_attr") {
      const body = new Uint8Array(tuple);
      const dv = new DataView(body.buffer);
      const f = Object.fromEntries((TEKLA_895_FIELDS[name] ?? []).map((x) => [x.name, x]));
      dv.setFloat64(f.xdir_x!.offset, 1, true);
      dv.setFloat64(f.ydir_y!.offset, 1, true);
      dv.setUint32(f.id!.offset, 1, true);
      rows = [{ marker: 0, body: [...body] }];
    } else if (name.startsWith("old_part_attr_") && name === "old_part_attr_911") {
      const profs = ["IPE200", "HEA200", "PL20*300", "SHS100*100*5", "L102X102X9.5", "CHS219.1*6.3"];
      rows = profs.map((prof, k) => {
        const body = new Uint8Array(tuple);
        const dv = new DataView(body.buffer);
        const f = Object.fromEntries((TEKLA_895_FIELDS[name] ?? []).map((x) => [x.name, x]));
        dv.setUint32(f.id!.offset, k + 1, true);
        writeField(dv, body, f.Geometry!, prof);
        writeField(dv, body, f.ben!, "beam");
        writeField(dv, body, f.ryhma!, "1");
        writeField(dv, body, f.mat!, "S355J2");
        return { marker: 0, body: [...body] };
      });
    }
    for (const x of table(tuple, d, rows, i === TEKLA_895_TABLES.length - 1 ? [0x00, ...FOOT] : plain)) out.push(x);
  }
  const big = new Uint8Array(out);
  const r = timeAlone(big, "big.db1");
  check(r.same, `a 30,000-member model (${(big.length / 1e6).toFixed(2)} MB) reads the same: TypeScript ${r.tsMs.toFixed(0)} ms, tekla.wasm ${r.rustMs.toFixed(0)} ms`);
}

// ---- routing -------------------------------------------------------------------------------------------------------

{
  const f = readable.length ? new Uint8Array(readFileSync(readable[0]!)) : fixed[0]!;
  await wasm.use(bytes);
  check(differ(readTekla(f, "fixed.db1"), readTeklaTs(f, "fixed.db1")) === "", "with the module, readTekla gives read.ts's model");
  check(differ(readTeklaContainer(f), readTeklaContainerTs(f)) === "" && differ(teklaSection("IPE200"), teklaSectionTs("IPE200")) === "", "with the module, readTeklaContainer and teklaSection give the TypeScript's");
  await wasm.use(null);
  check(wasm.call(0, [f, "x"]) === NO_WASM && differ(readTekla(f, "fixed.db1"), readTeklaTs(f, "fixed.db1")) === "", "with no module, readTekla is read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
