// Checks skp.wasm (the Rust in ../rust) against the TypeScript, to the bit: readSkpLocation (skpGeo.ts), skpGeoreference
// (skpGeo.ts), skpView (skpViews.ts), readReason and lengthText (read.ts). Run from web/:
//   npx tsx packages/skp/src/skpWasm.check.ts </dev/null
// readSkpLocation runs on every public sample (SKP_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/skp,
// its subfolders too), whole, cut short at many points and with bytes changed where the records are; and on made-up
// classic and VFF files (openskp's own writers, and bytes built here: each location field present, missing and
// damaged, zips damaged, stray records), hundreds of each. skpGeoreference runs on every location read and on made-up
// ones with NaN and infinities; skpView on made-up cameras (parallel and perspective, degenerate and missing up
// vectors, NaN); lengthText on seeded numbers across every unit and on edge values; readReason on the reasons read.ts
// gives and on made-up text. The routed readSkpLocation (index.ts) is checked with the module and without it, and the
// module and the TypeScript are timed over every sample. Set SKP_WASM_ROUNDS for more made-up files (default 1).
// `npx tsx scripts/rust.ts check` makes sure skp.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { create, createVff } from "openskp";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { readSkpLocation } from "./index.ts";
import { readSkpLocationTs, skpGeoreference, type SkpLocation } from "./skpGeo.ts";
import { skpView } from "./skpViews.ts";
import { lengthText, readReason } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const SAMPLES = process.env.SKP_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/skp");
const ROUNDS = Math.max(1, Number(process.env.SKP_WASM_ROUNDS ?? 1));

await wasm.use(readFileSync(new URL("../skp.wasm", import.meta.url)));
check(wasm.inUse(), "skp.wasm starts");

// ---- seeded numbers and bytes ----------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rand = () => number;
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const byte = (r: Rand): number => Math.floor(r() * 256);

/** a double that is usually in [lo, hi], sometimes a boundary, NaN or an infinity */
function num(r: Rand, lo: number, hi: number, edges: readonly number[] = []): number {
  const x = r();
  if (x < 0.04) return NaN;
  if (x < 0.06) return Infinity;
  if (x < 0.08) return -Infinity;
  if (x < 0.2 && edges.length) return pick(r, edges);
  return lo + (hi - lo) * r();
}

// ---- comparing with the TypeScript ------------------------------------------------------------------------------

type Outcome = { value: unknown } | { handed: true } | { error: string };
function outcome(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: true };
    return { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}

let compared = 0;
let handed = 0;
let firstFails: string[] = [];
/** the module's value (strict: a trap or a hand-off is seen) against the TypeScript's, to the bit */
function same(op: number, input: unknown, ts: () => unknown, where: string): void {
  const r = outcome(() => wasm.strict(op, input));
  const t = outcome(ts);
  compared++;
  let problem = "";
  if ("handed" in r) {
    handed++;
    return;
  }
  if ("error" in r) {
    if ("error" in t && t.error === r.error) return;
    problem = `the module failed (${r.error})`;
  } else if ("error" in t) {
    problem = `the TypeScript threw ${t.error} and the module gave a value`;
  } else {
    problem = differ((r as { value: unknown }).value, (t as { value: unknown }).value);
  }
  if (problem) {
    failures++;
    if (firstFails.length < 10) firstFails.push(`${where}: ${problem}`);
  } else if ("value" in t) {
    // what the comparisons reach: a location's container, or null, per operation
    const v = t.value as { format?: string } | null;
    const kind = v === null ? "null" : v.format ?? typeof v;
    seen[`op ${op} ${kind}`] = (seen[`op ${op} ${kind}`] ?? 0) + 1;
  }
}
const seen: Record<string, number> = {};

// ---- building files -----------------------------------------------------------------------------------------------

const te = new TextEncoder();
const f64b = (x: number): number[] => Array.from(new Uint8Array(new Float64Array([x]).buffer));
const u32b = (x: number): number[] => Array.from(new Uint8Array(new Uint32Array([x >>> 0]).buffer));
const u16b = (x: number): number[] => [x & 0xff, (x >> 8) & 0xff];

/** UTF-16LE as the classic archive writes it: the marker, a count (a byte, or 0xFF then a 16-bit count), the units */
function utf16Field(units: number[]): number[] {
  const out = [0xff, 0xfe, 0xff];
  if (units.length < 0xff) out.push(units.length);
  else out.push(0xff, ...u16b(units.length));
  for (const u of units) out.push(u & 0xff, u >> 8);
  return out;
}
const units = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

/** a TLV record: u16 tag, u32 length, payload */
function tlv(tag: number, payload: Uint8Array | number[]): Uint8Array {
  const body = Uint8Array.from(payload);
  const out = new Uint8Array(6 + body.length);
  const v = new DataView(out.buffer);
  v.setUint16(0, tag, true);
  v.setUint32(2, body.length, true);
  out.set(body, 6);
  return out;
}
function cat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/** a zip with one stored entry, which the reader takes as its central directory says */
function zipStored(name: string, data: Uint8Array): Uint8Array {
  const n = te.encode(name);
  const local = new Uint8Array(30 + n.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint32(18, data.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, n.length, true);
  local.set(n, 30);
  const central = new Uint8Array(46 + n.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint32(20, data.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, n.length, true);
  cv.setUint32(42, 0, true);
  central.set(n, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length + data.length, true);
  return cat(local, data, central, end);
}

const HEADER = (version: string): number[] => [...utf16Field(units("SketchUp Model")), ...utf16Field(units(version))];
const ANGLE = (r: Rand): number => r() * 2 * Math.PI;
const VERSIONS = ["{26.2.0}", "{21.0.0}", "{5.0.0}", "{26.2.0", "", "{}"];
const CITIES = ["Madrid", "Boulder", "", "São Paulo", "東京", "A".repeat(127), "B".repeat(128), "C".repeat(129)];

/** a classic file: junk, the header, junk, then a CShadowInfo record with its fields set at random (damaged, out of
 *  range, missing) and the junk after it */
function classicFile(r: Rand): Uint8Array {
  const out: number[] = [];
  const junk = (k: number): void => {
    for (let i = 0; i < k; i++) out.push(r() < 0.1 ? pick(r, [0xff, 0xfe, 0x50, 0x4b, 3, 4]) : byte(r));
  };
  junk(int(r, 0, 20));
  out.push(...HEADER(pick(r, VERSIONS)));
  junk(int(r, 0, 150));
  // the four bytes of time, then daylight saving, then the city, the country, and the record's fixed fields
  out.push(...u32b(int(r, 0, 1) ? int(r, 1_400_000_000, 1_800_000_000) : pick(r, [0, 0xffffffff])));
  out.push(pick(r, [0, 0, 1, 1, 2]));
  const city = r() < 0.6 ? units(pick(r, CITIES)) : Array.from({ length: int(r, 0, 40) }, () => int(r, 0, 0xffff));
  out.push(...utf16Field(city));
  out.push(...utf16Field(units(pick(r, ["Spain", "Japan", "", "D".repeat(int(r, 120, 140))]))));
  const lon = num(r, -181, 181, [-180.5, 180.5, -180.6, 180.6, 0, -0]);
  const lat = num(r, -91, 91, [-90.5, 90.5, -90.6, 90.6]);
  const tz = num(r, -25, 25, [-24.5, 24.5, -24.6, 24.6, 1]);
  const angle = ANGLE(r);
  const scale = pick(r, [1, 1, 1, 1.005, 1.02, 0.9]);
  const sine = r() < 0.85 ? Math.sin(angle) * scale : num(r, -1.2, 1.2);
  const cosine = r() < 0.85 ? Math.cos(angle) * scale : num(r, -1.2, 1.2);
  out.push(...f64b(lon), ...f64b(lat), ...f64b(tz), ...f64b(sine), ...f64b(cosine));
  for (let i = 0; i < 8; i++) out.push(byte(r)); // e+40 to e+47
  for (let i = 0; i < 4; i++) out.push(r() < 0.85 ? int(r, 0, 1) : int(r, 2, 255)); // e+48 to e+51
  out.push(...u32b(r() < 0.85 ? int(r, 0, 100) : pick(r, [101, 0xffffffff])));
  out.push(...u32b(r() < 0.85 ? int(r, 0, 100) : pick(r, [101, 0xffffffff])));
  out.push(pick(r, [0, 1, 0, 1, 2]));
  out.push(...(r() < 0.9 ? [0, 0] : [1, 0]));
  junk(int(r, 0, 80));
  return Uint8Array.from(out);
}

/** a VFF file: a stray record, then the shadow container (26000) of tagged records, in a zip called model.dat */
function vffFile(r: Rand): Uint8Array {
  const payload: Uint8Array[] = [];
  const add = (tag: number, body: Uint8Array | number[]): void => {
    payload.push(tlv(tag, body));
  };
  const optional = (tag: number, p: number): boolean => tag >= 26005 && tag <= 26006 ? r() < 0.97 : r() < p;
  const time = int(r, 0, 1) ? int(r, 1_500_000_000, 1_900_000_000) : 1_794_144_600;
  if (optional(26001, 0.97)) add(26001, r() < 0.93 ? u32b(time) : [1, 2, 3]);
  if (optional(26002, 0.97)) add(26002, [pick(r, [0, 1, 1, 2])]);
  if (optional(26003, 0.9)) add(26003, te.encode(pick(r, CITIES)));
  if (optional(26004, 0.9)) add(26004, r() < 0.1 ? [0xff, 0xfe, 0x41] : te.encode(pick(r, ["Spain", "España", ""])));
  if (optional(26005, 0.97)) add(26005, r() < 0.93 ? f64b(num(r, -181, 181, [180.5, -180.5, 180.6])) : [0, 0, 0, 0]);
  if (optional(26006, 0.97)) add(26006, r() < 0.93 ? f64b(num(r, -91, 91, [90.5, -90.5, 90.6])) : [1]);
  if (optional(26007, 0.9)) add(26007, r() < 0.93 ? f64b(num(r, -25, 25, [24.5, -24.5, 24.6])) : [0, 0, 0, 0]);
  const angle = ANGLE(r);
  if (optional(26008, 0.97)) {
    const north = r() < 0.9 ? [...f64b(Math.sin(angle)), ...f64b(Math.cos(angle)), ...f64b(0)] : [...f64b(num(r, -1, 1)), ...f64b(1), ...f64b(0).slice(0, 4)];
    add(26008, north);
  }
  for (let tag = 26009; tag <= 26013; tag++) if (optional(tag, 0.7)) add(tag, [byte(r), byte(r)]);
  if (optional(26014, 0.9)) add(26014, r() < 0.9 ? u32b(int(r, 0, 100)) : [9]);
  if (optional(26015, 0.9)) add(26015, r() < 0.9 ? u32b(int(r, 0, 100)) : u32b(0xffffffff));
  if (optional(26016, 0.9)) add(26016, [pick(r, [0, 1, 1, 2])]);
  if (r() < 0.2) add(pick(r, [26000, 25999, 26017, 26016]), [byte(r), byte(r), byte(r)]); // a tag out of range
  if (r() < 0.15 && payload.length) payload.push(payload[int(r, 0, payload.length - 1)]); // a repeated tag
  const body = cat(...payload);
  const size = r() < 0.9 ? body.length : body.length + pick(r, [-6, -1, 1, 5, 12]);
  const container = new Uint8Array(6 + body.length);
  const cv = new DataView(container.buffer);
  cv.setUint16(0, 26000, true);
  cv.setUint32(2, Math.max(0, size), true);
  container.set(body, 6);
  const stray = r() < 0.5 ? tlv(516, [0x00, 0x65, 0x01, 0, 0, 0]) : tlv(int(r, 1, 30000), [byte(r), byte(r)]);
  const model = cat(stray, container);
  const name = r() < 0.92 ? "model.dat" : "model.bin";
  return cat(Uint8Array.from(HEADER(pick(r, VERSIONS))), zipStored(name, model));
}

/** damaged copies: cut short, or bytes changed */
function damaged(r: Rand, bytes: Uint8Array): Uint8Array[] {
  const out = [bytes.subarray(0, int(r, 0, bytes.length))];
  for (let k = 0; k < 2; k++) {
    const copy = bytes.slice();
    for (let i = int(r, 1, 4); i > 0; i--) copy[int(r, 0, copy.length - 1)] = byte(r);
    out.push(copy);
  }
  return out;
}

/** the positions in a file where its records start: the UTF-16 markers and the zip headers */
function landmarks(bytes: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 <= bytes.length && out.length < 400; i++) {
    if ((bytes[i] === 0xff && bytes[i + 1] === 0xfe && bytes[i + 2] === 0xff) || (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 3 && bytes[i + 3] === 4)) out.push(i);
  }
  return out;
}

// ---- the public samples -------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.toLowerCase().endsWith(".skp")) out.push(p);
  }
  return out;
}

const files = walk(SAMPLES);
check(files.length > 0, `${files.length} public SketchUp samples under ${SAMPLES}`);
const sampleBytes = files.map((f) => new Uint8Array(readFileSync(f)));
const sampleLocs: SkpLocation[] = [];
const rand = rng(20261209);

console.log("readSkpLocation on the public samples: whole, cut short, and bytes changed");
for (let i = 0; i < files.length; i++) {
  const bytes = sampleBytes[i];
  const label = files[i].slice(SAMPLES.length + 1);
  same(0, bytes, () => readSkpLocationTs(bytes), `${label} whole`);
  const loc = readSkpLocationTs(bytes);
  if (loc) sampleLocs.push(loc);
  const cuts = [0, 1, 4, 5, 14, 40, 75, 100, 200, Math.floor(bytes.length / 4), Math.floor(bytes.length / 2), bytes.length - 1, int(rand, 0, bytes.length)];
  for (const n of cuts) {
    if (n >= bytes.length) continue;
    const cut = bytes.slice(0, n);
    same(0, cut, () => readSkpLocationTs(cut), `${label} cut at ${n}`);
  }
  const marks = landmarks(bytes);
  const spots = [...marks.slice(0, 3), ...marks.slice(-2), ...Array.from({ length: 3 }, () => (marks.length ? pick(rand, marks) : 0))];
  for (const m of spots) {
    const copy = bytes.slice();
    for (let k = 0; k < 3; k++) {
      const at = Math.min(copy.length - 1, Math.max(0, m + int(rand, -6, 80)));
      copy[at] = byte(rand);
    }
    same(0, copy, () => readSkpLocationTs(copy), `${label} changed near ${m}`);
  }
}
check(sampleLocs.length > 0, `${sampleLocs.length} of ${files.length} samples carry a location the TypeScript reads`);
check(firstFails.length === 0 && failures === 0, `readSkpLocation agrees on the samples (${compared} comparisons so far)`);

// ---- made-up files ---------------------------------------------------------------------------------------------------

const blankClassic = create();
blankClassic.addFace([
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
]);
const blankVff = createVff();
blankVff.addFace([
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
]);
const openskpFiles = [new Uint8Array(blankClassic.toBytes()), new Uint8Array(blankVff.toBytes())];

console.log("readSkpLocation on made-up files");
for (let round = 0; round < ROUNDS; round++) {
  for (let s = 0; s < 300; s++) {
    const r = rng(1000 * round + s + 1);
    const classic = classicFile(r);
    const vff = vffFile(r);
    for (const bytes of [classic, vff, ...damaged(r, classic), ...damaged(r, vff)]) {
      same(0, bytes, () => readSkpLocationTs(bytes), `made-up file ${s}, ${bytes.length} bytes`);
    }
  }
}
for (const [i, bytes] of openskpFiles.entries()) {
  for (const copy of [bytes, ...damaged(rand, bytes)]) same(0, copy, () => readSkpLocationTs(copy), `openskp file ${i}`);
}
for (const text of ["not a SketchUp file", "", "\xff\xfe\xff"]) {
  const bytes = te.encode(text);
  same(0, bytes, () => readSkpLocationTs(bytes), `text ${JSON.stringify(text)}`);
}

// ---- the routed readSkpLocation, with the module and without it ------------------------------------------------------

{
  const probe = sampleBytes.filter((_, i) => i % 17 === 0).concat(openskpFiles);
  const byRoute = probe.every((bytes) => differ(readSkpLocation(bytes), readSkpLocationTs(bytes)) === "");
  check(byRoute && wasm.call(0, openskpFiles[1]) !== NO_WASM, "index.ts's readSkpLocation gives the TypeScript's location with the module in use");
  await wasm.use(null);
  check(!wasm.inUse(), "the module goes back to the TypeScript");
  const without = probe.every((bytes) => differ(readSkpLocation(bytes), readSkpLocationTs(bytes)) === "");
  check(without && readSkpLocation(openskpFiles[0]) !== undefined, "index.ts's readSkpLocation gives the TypeScript's location without the module");
  await wasm.use(readFileSync(new URL("../skp.wasm", import.meta.url)));
  check(wasm.inUse(), "the module starts again");
}

// ---- skpGeoreference ---------------------------------------------------------------------------------------------------

console.log("skpGeoreference");
for (const [i, loc] of sampleLocs.entries()) same(1, loc, () => skpGeoreference(loc), `sample location ${i}`);
for (let s = 0; s < 400; s++) {
  const r = rng(7000 + s);
  const loc = {
    format: pick(r, ["classic", "vff"]),
    latitude: num(r, -90, 90, [0, -0]),
    longitude: num(r, -180, 180, [0, -0]),
    timeZone: num(r, -12, 12),
    city: "x",
    country: "y",
    shadowTime: { year: 2026, month: 12, day: 9, hour: 0, minute: 0, second: 0 },
    daylightSaving: r() < 0.5,
    northAzimuth: num(r, -180, 180, [0, -0]),
    lightPercent: int(r, 0, 100),
    darkPercent: int(r, 0, 100),
    useSunForAllShading: r() < 0.5,
    placed: pick(r, [true, false, 1, 0]) as boolean,
  };
  if (r() < 0.05) delete (loc as Partial<typeof loc>).latitude;
  same(1, loc, () => skpGeoreference(loc as unknown as SkpLocation), `made-up location ${s}`);
}

// ---- skpView ---------------------------------------------------------------------------------------------------------

console.log("skpView");
{
  const v3 = (r: Rand, scale: number): number[] => [num(r, -scale, scale), num(r, -scale, scale), num(r, -scale, scale)];
  for (let s = 0; s < 500; s++) {
    const r = rng(9000 + s);
    const eye = r() < 0.05 ? undefined : r() < 0.05 ? [NaN, 1, 2] : v3(r, 1e4);
    const target = r() < 0.05 ? undefined : r() < 0.08 ? (eye as number[] | undefined) : v3(r, 1e4);
    const direction = eye && target ? [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]] : [0, 1, 0];
    const up = pick(r, [
      undefined,
      [0, 0, 1],
      [0, 0, 0],
      direction, // parallel to the view: degenerate
      [NaN, 0, 1],
      [1],
      v3(r, 1),
    ]) as number[] | undefined;
    const cam: Record<string, unknown> = {
      eye,
      target,
      up,
      fov: pick(r, [undefined, 0, 180, 200, NaN, 30, 45, 120, 1e-9, -5, Infinity, 60.5]),
      parallel: pick(r, [undefined, false, true, 1, 0]),
      orthoHeight: pick(r, [undefined, 0, 1000, -3, NaN, 12.5]),
    };
    const name = pick(r, ["Scene 1", "Model view", "", "Ünïcode scene"]);
    same(2, [name, cam], () => skpView(name, cam as unknown as Parameters<typeof skpView>[1]), `made-up camera ${s}`);
  }
}

// ---- lengthText and readReason ---------------------------------------------------------------------------------------

console.log("lengthText and readReason");
{
  const UNITS: (string | null)[] = [
    "Inches", "inches", "INCHES", "inch", "Feet", "feet", "foot", "Yards", "yard", "Centimeters", "centimeters", "centim",
    "Meters", "meters", "met", "Millimeters", "millimeters", "", null, "bogus", "Unknown Units", "Miles", " inches",
  ];
  const EDGE = [0, -0, NaN, Infinity, -Infinity, 1e21, -1e21, 1e-300, 5e-324, -5e-324, 2.5, 0.05, 0.25, 0.0005, 25.4, 304.8, 914.4, 1000, 1234.5678, 1e15 + 0.3];
  let n = 0;
  for (const mm of EDGE) for (const u of UNITS) {
    same(4, [mm, u], () => lengthText(mm, u), `lengthText(${mm}, ${JSON.stringify(u)})`);
    n++;
  }
  for (let s = 0; s < 600; s++) {
    const r = rng(11000 + s);
    const mm = (r() < 0.5 ? -1 : 1) * 10 ** (r() * 24 - 12) * (r() < 0.1 ? 1e6 : 1);
    const u = pick(r, UNITS);
    same(4, [mm, u], () => lengthText(mm, u), `lengthText seeded ${s}`);
  }
  // a name that is not plain ASCII is the TypeScript's to read (its lower case may differ from Rust's)
  for (const u of ["İNCHES", "ÉFEET"]) {
    const r = outcome(() => wasm.strict(4, [25.4, u]));
    check("handed" in r, `${u}: a name that is not plain ASCII is handed to the TypeScript`);
  }
  console.log(`      ${n + 600} lengthText inputs compared`);

  const REASONS = [
    "implausible definition count: 99999999",
    "implausible definition count",
    "legacy .skp parse failed: bad header",
    "legacy .skp parse failed: ",
    "x legacy .skp parse failed: y",
    "bad header",
    "magic",
    "",
    "Unexpected end of data | stack",
  ];
  for (const why of REASONS) same(3, why, () => readReason(why), `readReason(${JSON.stringify(why)})`);
  for (let s = 0; s < 300; s++) {
    const r = rng(13000 + s);
    const why = Array.from({ length: int(r, 0, 60) }, () => String.fromCharCode(int(r, 32, 126))).join("");
    same(3, why, () => readReason(why), `readReason seeded ${s}`);
  }
}

// ---- timing: the module against the TypeScript --------------------------------------------------------------------------

console.log("timing readSkpLocation");
{
  const total = (run: (b: Uint8Array) => unknown): number => {
    for (const b of sampleBytes) run(b);
    const t0 = performance.now();
    for (const b of sampleBytes) run(b);
    return performance.now() - t0;
  };
  const tsAll = total((b) => readSkpLocationTs(b));
  const wasmAll = total((b) => wasm.strict(0, b));
  const bytesAll = sampleBytes.reduce((n, b) => n + b.length, 0);
  console.log(`      ${files.length} samples (${(bytesAll / 1e6).toFixed(1)} MB) read once warm: TypeScript ${tsAll.toFixed(1)} ms, module ${wasmAll.toFixed(1)} ms`);

  let big = 0;
  for (let i = 1; i < sampleBytes.length; i++) if (sampleBytes[i].length > sampleBytes[big].length) big = i;
  const median = (run: () => unknown): number => {
    run();
    const ts: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      run();
      ts.push(performance.now() - t0);
    }
    return ts.sort((a, b) => a - b)[2];
  };
  if (sampleBytes.length) {
    const b = sampleBytes[big];
    const tsBig = median(() => readSkpLocationTs(b));
    const wasmBig = median(() => wasm.strict(0, b));
    console.log(`      largest sample ${files[big].slice(SAMPLES.length + 1)} (${(b.length / 1e6).toFixed(2)} MB), median of 5 warm: TypeScript ${tsBig.toFixed(2)} ms, module ${wasmBig.toFixed(2)} ms`);
  }
}

console.log(`${compared} comparisons, ${handed} handed to the TypeScript (non-ASCII units are checked separately)`);
console.log(`      reached: ${Object.entries(seen).map(([k, n]) => `${k} x${n}`).join(", ")}`);
for (const f of firstFails) console.log(`     first differences: ${f}`);
console.log(failures ? `${failures} FAILED` : "all match");
if (failures) process.exitCode = 1;
