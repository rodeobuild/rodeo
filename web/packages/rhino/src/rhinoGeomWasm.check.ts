// Checks rhino.wasm's geometry helpers and hatch readers (the Rust in ../rust: subd, prism, flat, hatch fill, the hatch
// reader and its strokes, the annotations and the fields; ops 40 to 61) against the TypeScript, to the bit or the same
// error message. Run from web/:
//   RHINO_SAMPLES=~/Desktop/openvwx-scratch/version-samples/3dm npx tsx packages/rhino/src/rhinoGeomWasm.check.ts </dev/null
// Made-up inputs come from a seeded generator: SubD nets with creases, corners, triangles and n-gons; triangle soups that
// are prisms, flat pieces (overlapping, folded, off-plane), random rings and hatch loops; annotation points and styles;
// date fields; and .3dm files built chunk by chunk (hatch records of every curve class, pattern tables of both layouts),
// each also cut short and with bytes changed. The public .3dm files (RHINO_SAMPLES, recursively) are read whole: their
// hatches and patterns, their strokes, and their SubD nets (read.ts's subdNet, which rhino3dm gives).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import rhino3dm from "rhino3dm";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { subdLevels, subdivide, subdivideOnce, subdivideTs, type SubDNet } from "./subd.ts";
import { prismFromNums, prismOfTs, ringArea, straightened } from "./prism.ts";
import { flatFromNums, flatOfTs, type Flat } from "./flat.ts";
import { hatchRings, hatchRingsTs } from "./rhinoHatchFill.ts";
import { hatchStrokes, hatchStrokesTs, readHatchPatternsTs, readHatchRecordsTs, readHatchRecords, type HatchPatternLine, type HatchRecord } from "./rhinoHatch.ts";
type HatchLoop = Parameters<typeof hatchRings>[0][number];
import { displayMmOf, linearShapes, radialShapes, angularShapes, ordinateShapes, leaderShapes, type AnnotationPoints, type AnnotationStyle } from "./rhinoAnnotation.ts";
import { fillFields, formatDate, type FieldContext } from "./rhinoFields.ts";
import { subdNet } from "./read.ts";
import { wasm } from "./wasm.ts";
import type { Rhino } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const module = readFileSync(new URL("../rhino.wasm", import.meta.url));
await wasm.use(module);
check(wasm.inUse(), `rhino.wasm starts (${module.length.toLocaleString("en")} bytes)`);

// ---- comparing -----------------------------------------------------------------------------------------------------

type Outcome = { value: unknown } | { error: string } | { trap: string } | { handed: true };

function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: true };
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handed = 0;
let mismatches = 0;
let firstMismatch = "";
/** Per operation: how many inputs were compared, and how many gave a value (not null or undefined). */
const answers = new Map<number, { n: number; some: number }>();
/** The module's answer (`op` through wasm.strict) and the TypeScript's, to the bit, or the same error message. */
function compare(label: string, op: number, input: unknown[], ts: () => unknown, decode: ((v: unknown) => unknown) | null = null): void {
  const mod = run(() => wasm.strict(op, input));
  if ("handed" in mod) {
    handed++;
    return;
  }
  const expect = run(ts);
  compared++;
  let d = "";
  if ("trap" in mod) d = `module trapped: ${mod.trap}`;
  else if ("error" in mod) d = `module failed: ${mod.error}`;
  else if ("error" in expect) d = `TypeScript throws ${expect.error}, module gives a value`;
  else if ("trap" in expect) d = `TypeScript trapped`;
  else if (!("value" in expect)) d = "TypeScript handed its input over";
  else d = differ(decode ? decode(mod.value) : mod.value, expect.value);
  const tally = answers.get(op) ?? { n: 0, some: 0 };
  tally.n++;
  if ("value" in expect && expect.value !== null && expect.value !== undefined) tally.some++;
  answers.set(op, tally);
  if (d) {
    mismatches++;
    if (!firstMismatch) firstMismatch = `${label}: ${d}`;
  }
}

/** A routed wrapper (wasm.call, so a fall back to TypeScript is allowed) against its TypeScript body, to the bit. */
function compareRouted(label: string, ts: () => unknown, routed: () => unknown): void {
  const expect = run(ts);
  const got = run(routed);
  compared++;
  let d = "";
  if ("handed" in got) handed++;
  else if ("trap" in got) d = `routed trapped: ${got.trap}`;
  else if ("error" in got) d = `routed throws ${got.error}`;
  else if ("error" in expect) d = `TypeScript throws ${expect.error}, routed gives a value`;
  else if (!("value" in expect)) d = "TypeScript handed its input over";
  else d = differ(got.value, expect.value);
  if (d) {
    mismatches++;
    if (!firstMismatch) firstMismatch = `${label}: ${d}`;
  }
}

// ---- made-up inputs ------------------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure can be run again. */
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

/** Pick one of a list. */
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)];
}

/** A number: mostly ordinary, sometimes a special one the file could hold. */
function num(r: () => number, scale = 10): number {
  const k = r();
  if (k < 0.01) return NaN;
  if (k < 0.015) return pick(r, [Infinity, -Infinity, -0, 0]);
  return (r() * 2 - 1) * scale;
}

/** A SubD net the way the rhino3dm reader builds one: points, faces (rings of point indices), creases and corners. */
function genNet(r: () => number): { points: number[][]; faces: number[][]; creases: [number, number][]; corners: Set<number> } {
  const n = 3 + Math.floor(r() * 40);
  const points = Array.from({ length: n }, () => [num(r), num(r), num(r)]);
  const faces: number[][] = [];
  const f = 1 + Math.floor(r() * 30);
  for (let i = 0; i < f; i++) {
    const sides = pick(r, [3, 3, 4, 4, 4, 5, 6, 7]);
    const ring: number[] = [];
    const base = Math.floor(r() * n);
    for (let k = 0; k < sides; k++) ring.push(r() < 0.9 ? (base + k) % n : Math.floor(r() * n));
    faces.push(ring);
  }
  // creases: real edges of the faces (most) and pairs that may name no edge
  const edges: [number, number][] = [];
  for (const fc of faces) for (let i = 0; i < fc.length; i++) edges.push([fc[i], fc[(i + 1) % fc.length]]);
  const creases: [number, number][] = [];
  const nc = Math.floor(r() * 6);
  for (let i = 0; i < nc; i++) creases.push(r() < 0.8 && edges.length ? pick(r, edges) : [Math.floor(r() * n), Math.floor(r() * n)]);
  const corners = new Set<number>();
  const nk = Math.floor(r() * 3);
  for (let i = 0; i < nk; i++) corners.add(Math.floor(r() * n));
  return { points, faces, creases, corners };
}

/** A prism-like soup: a star-shaped outline extruded, its ends fanned, walls upright, then made imperfect. */
function genPrismSoup(r: () => number): Float32Array {
  const k = 3 + Math.floor(r() * 9);
  const outline: [number, number][] = [];
  for (let i = 0; i < k; i++) {
    const a = ((i + r() * 0.5) / k) * 2 * Math.PI;
    const rad = 2 + r() * 8;
    outline.push([Math.cos(a) * rad, Math.sin(a) * rad]);
  }
  const z0 = pick(r, [0, 3.5, -2, 1000.25]);
  const z1 = z0 + pick(r, [3, 2.75, 120, 0.5]);
  const tris: number[][] = [];
  for (let i = 1; i + 1 < k; i++) {
    tris.push([...outline[0], z0, ...outline[i], z0, ...outline[i + 1], z0]);
    tris.push([...outline[0], z1, ...outline[i + 1], z1, ...outline[i], z1]);
  }
  for (let i = 0; i < k; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % k];
    tris.push([...a, z0, ...b, z0, ...b, z1]);
    tris.push([...a, z0, ...b, z1, ...a, z1]);
  }
  const roll = r();
  if (roll < 0.15) tris.splice(Math.floor(r() * tris.length), 1);
  else if (roll < 0.3) tris[Math.floor(r() * tris.length)][Math.floor(r() * 9)] += pick(r, [1e-7, 1e-4, 0.5]);
  else if (roll < 0.35) return Float32Array.from({ length: 9 * (1 + Math.floor(r() * 12)) }, () => num(r));
  return Float32Array.from(tris.flat());
}

/** Flat pieces: a grid of triangles in a plane, some removed, some folded or lifted, some doubled, or a random soup. */
function genFlatSoup(r: () => number): Float32Array {
  const o = [num(r, 50), num(r, 50), num(r, 50)];
  let u = [r() - 0.5, r() - 0.5, r() - 0.5];
  let v = [r() - 0.5, r() - 0.5, r() - 0.5];
  if (r() < 0.5) {
    u = [1, 0, 0];
    v = [0, 1, 0];
  }
  const cols = 1 + Math.floor(r() * 5);
  const rows = 1 + Math.floor(r() * 5);
  const P = (x: number, y: number, lift: number): number[] => [o[0] + x * u[0] + y * v[0] + lift, o[1] + x * u[1] + y * v[1], o[2] + x * u[2] + y * v[2]];
  const tris: number[] = [];
  const lift = () => (r() < 0.04 ? pick(r, [1e-6, 0.2, -0.3]) : 0);
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      if (r() < 0.1) continue;
      const a = P(i, j, lift());
      const b = P(i + 1, j, lift());
      const c = P(i + 1, j + 1, lift());
      const d = P(i, j + 1, lift());
      const ts = r() < 0.05 ? [[a, c, b], [a, d, c]] : [[a, b, c], [a, c, d]];
      for (const t of ts) if (r() < 0.95) tris.push(...t[0], ...t[1], ...t[2]);
      if (r() < 0.02) tris.push(...a, ...b, ...c); // a doubled triangle
    }
  if (r() < 0.05) return Float32Array.from({ length: 9 * (1 + Math.floor(r() * 50)) }, () => (r() * 2 - 1) * 5);
  return Float32Array.from(tris);
}

/** A ring of plan points: a random polygon, sometimes closed twice, with repeated or collinear points. */
function genRing(r: () => number): [number, number][] {
  const k = Math.floor(r() * 9);
  const ring: [number, number][] = [];
  for (let i = 0; i < k; i++) ring.push([num(r, 20), num(r, 20)]);
  if (r() < 0.2 && k > 2) ring.push([ring[0][0], ring[0][1]]);
  if (r() < 0.2 && k > 1) ring.splice(1, 0, [ring[0][0] * 2 - ring[ring.length - 1][0], ring[0][1]]);
  return ring;
}

function genLoops(r: () => number): HatchLoop[] {
  const n = Math.floor(r() * 5);
  const loops: HatchLoop[] = [];
  for (let i = 0; i < n; i++) loops.push({ outer: r() < 0.5, points: genRing(r) as HatchLoop["points"] });
  return loops;
}

/** An annotation point: missing, finite, or not finite (the file's own values, which may be anything). */
function genPoint(r: () => number): { X: number; Y: number; Z?: number } | undefined {
  const k = r();
  if (k < 0.15) return undefined;
  if (k < 0.2) return { X: NaN, Y: num(r) };
  return { X: num(r, 300), Y: num(r, 300), ...(r() < 0.3 ? { Z: num(r) } : {}) };
}

const POINT_KEYS = ["defpt1", "defpt2", "dimline", "arrowpt1", "arrowpt2", "textpt", "centerpt", "radiuspt", "kneept", "dimlinept", "basept", "defpt", "kinkpt1", "kinkpt2", "leaderpt"] as const;
function genAnnotationPoints(r: () => number): AnnotationPoints {
  const p: Record<string, { X: number; Y: number; Z?: number } | undefined> = {};
  for (const k of POINT_KEYS) if (r() < 0.8) p[k] = genPoint(r);
  return p;
}

function genStyle(r: () => number): AnnotationStyle {
  const small = () => pick(r, [0, 1, 2.5, 3.175, 0.05, 1e-12, num(r, 3)]);
  return {
    arrow: small(),
    extensionOffset: small(),
    extensionExtension: small(),
    textHeight: pick(r, [2.5, 3.5, 0, NaN, 1]),
    textGap: small(),
    leaderArrow: small(),
    landing: small(),
    hasLanding: r() < 0.5,
    fileMm: pick(r, [1, 25.4, 304.8, 0.001, 1000]),
    displayMm: pick(r, [null, 1, 10, 1000, 25.4, 304.8, 1609344, 2, null]),
    lengthFactor: pick(r, [1, 1, 2.5, 0.01]),
  };
}

const DATE_FORMATS = ["d", "D", "t", "T", "f", "yyyy", "MMMM d, yyyy", "dddd, MMM dd yy", "h:mm tt", "hh:mm:ss tt", "'Week' w yyyy", "M/d/yy", "HH:mm", "'x'", "''", "tt HH", "yyy", "MMMM MMM MM M", "dddd ddd dd d", "H h", "'unclosed"];
const FIELD_FRAGMENTS = [
  "%<PageNumber()>%", "%<NumPages()>%", "%<PageName()>%", "%<PageWidth()>%", "%<PageHeight()>%", '%<Date("MMMM d, yyyy")>%', '%<Date("dddd")>%',
  '%<Date("ddd MMM dd yy")>%', '%<Date("H:mm")>%', '%<Date("hh:mm:ss tt")>%', '%<Date("yyyy-MM-dd HH:mm")>%', "%<Date()>%", '%<Date("d")>%',
  '%<Date("D")>%', '%<Date("f")>%', '%<Date("T")>%', '%<Date("t")>%', '%<DocumentText("Project")>%', '%<DocumentText("Missing")>%',
  '%<FileName("drawing.rhino")>%', '%<FileName("drawing.rhino", "false")>%', '%<FileName("noext", "FALSE")>%', '%<FileName("a.b.c", "false")>%',
  "%<Unknown(1)>%", "%< PageNumber ( ) >%", "%<Date('yyyy')>%", '%<Date("\'Week\' w yyyy")>%', "%%<PageNumber()>%", "plain text", "%<", "%<PageNumber()",
  "%<PageNumber()>", '%<Date("M/d/yy")>%', "é", "\n", '%<Date("MMM MMMM M")>%', '%<Date("tt HH")>%', "%<FileName()>%", "%<PageWidth()>%x%<PageHeight()>%",
];

function genContext(r: () => number): FieldContext {
  const when = new Date(Date.UTC(1975, 0, 1) + Math.floor(r() * 55 * 365.25 * 864e5));
  return {
    documentText: new Map([["Project", pick(r, ["Test", "", "Ünïcode ✓"])]]),
    pageName: pick(r, ["Layout 1", "", "A3 <sheet>"]),
    pageNumber: 1 + Math.floor(r() * 5),
    pages: 1 + Math.floor(r() * 6),
    pageWidth: pick(r, [210, 297.005, 841.12345, 0, 1e-9]),
    pageHeight: pick(r, [297, 420.999, 0.005, 2e6]),
    fileName: pick(r, [null, "", "plan.3dm", "a.b.c", "noext"]),
    now: when,
  };
}

/** The components a JavaScript Date reads (its local getters), as the Rust formats them. */
function componentsOf(d: Date) {
  return { year: d.getFullYear(), month: d.getMonth(), date: d.getDate(), day: d.getDay(), hours: d.getHours(), minutes: d.getMinutes(), seconds: d.getSeconds() };
}

function contextForModule(c: FieldContext) {
  return { documentText: c.documentText, pageName: c.pageName, pageNumber: c.pageNumber, pages: c.pages, pageWidth: c.pageWidth, pageHeight: c.pageHeight, fileName: c.fileName, now: componentsOf(c.now) };
}

// ---- .3dm bytes, chunk by chunk ------------------------------------------------------------------------------------

const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const i32 = (n: number): number[] => u32(n | 0);
function bytesOf(size: number, set: (dv: DataView) => void): number[] {
  const b = new Uint8Array(size);
  set(new DataView(b.buffer));
  return [...b];
}
const f64 = (x: number): number[] => bytesOf(8, (dv) => dv.setFloat64(0, x, true));
const i64 = (n: number): number[] => bytesOf(8, (dv) => dv.setBigInt64(0, BigInt(n), true));
/** An ON_wString: its length in units with the zero, then the units and the zero. */
const wstr = (s: string): number[] => [...i32(s.length + 1), ...[...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]), 0, 0];
/** A UUID's bytes as openNURBS writes it (the first three fields little-endian). */
function uuidBytes(text: string): number[] {
  const h = text.replace(/-/g, "");
  return [...u32(parseInt(h.slice(0, 8), 16)), (parseInt(h.slice(8, 12), 16) & 255), (parseInt(h.slice(8, 12), 16) >> 8), (parseInt(h.slice(12, 16), 16) & 255), (parseInt(h.slice(12, 16), 16) >> 8), ...[...h.slice(16)].reduce<number[]>((a, _, i, all) => (i % 2 ? a : [...a, parseInt(all[i] + all[i + 1], 16)]), [])];
}
const CRC = 0x8000;
/** A chunk: its typecode, its length (wide: 8 bytes), and its body; a typecode with the CRC bit carries 4 more bytes. */
function chunk(code: number, body: number[], wide: boolean): number[] {
  const payload = (code & CRC) !== 0 ? [...body, 0, 0, 0, 0] : body;
  return [...u32(code), ...(wide ? i64(payload.length) : i32(payload.length)), ...payload];
}
const endOfTable = (wide: boolean): number[] => [...u32(0xffffffff), ...(wide ? i64(0) : i32(0))];
const HATCH_UUID = "0559733b-5332-49d1-a936-0532ac76ade5";
const CURVE_UUIDS = { polyline: "4ed7d4e6-e947-11d3-bfe5-0010830122f0", line: "4ed7d4db-e947-11d3-bfe5-0010830122f0", arc: "cf33be2a-09b4-11d4-bffb-0010830122f0", nurbs: "4ed7d4dd-e947-11d3-bfe5-0010830122f0" };

/** A class record: its UUID chunk and its data chunk (absent when `data` is null). */
function classRecord(uuid: string, data: number[] | null, wide: boolean): number[] {
  return chunk(0x00027ffa, [...chunk(0x00027ffb, uuidBytes(uuid), wide), ...(data ? chunk(0x0002fffc, data, wide) : [])], wide);
}

/** A 2D curve in the hatch's plane, as one of the classes the reader knows (or an unknown one). */
function genCurve(r: () => number, wide: boolean): number[] {
  const kind = pick(r, ["polyline", "polyline", "line", "arc", "nurbs", "nurbs", "unknown", "nodata"]);
  if (kind === "nodata") return classRecord(CURVE_UUIDS.line, null, wide);
  if (kind === "unknown") return classRecord("00000000-0000-0000-0000-00000000dead", [1, 2, 3, 4], wide);
  if (kind === "polyline") {
    const n = Math.floor(r() * 6);
    const body = [0x10, ...i32(n)];
    for (let i = 0; i < n; i++) body.push(...f64(num(r, 5)), ...f64(num(r, 5)), ...f64(0));
    return classRecord(CURVE_UUIDS.polyline, body, wide);
  }
  if (kind === "line") return classRecord(CURVE_UUIDS.line, [0x10, ...Array.from({ length: 6 }, () => f64(num(r, 5))).flat()], wide);
  if (kind === "arc") {
    const body = [0x10, ...Array.from({ length: 16 }, () => f64(num(r))).flat(), ...f64(1 + r() * 3), ...f64(0), ...f64(pick(r, [Math.PI / 2, 4, -3, 2 * Math.PI, 1e4]))];
    return classRecord(CURVE_UUIDS.arc, body, wide);
  }
  // a NURBS curve, degree from its order, rational sometimes, with its knots
  const order = 2 + Math.floor(r() * 3);
  const cv = order + Math.floor(r() * 4);
  const rat = r() < 0.4 ? 1 : 0;
  const knots: number[] = [];
  for (let i = 0; i < order + cv - 2; i++) knots.push(i < order - 1 ? 0 : i >= cv ? cv - order + 1 : i - order + 2);
  const body = [0x10, ...i32(2), ...i32(rat), ...i32(order), ...i32(cv), ...i32(0), ...i32(0), ...Array.from({ length: 6 }, () => f64(0)).flat(), ...i32(knots.length), ...knots.flatMap((k) => f64(k)), ...i32(cv)];
  for (let i = 0; i < cv * (2 + rat); i++) body.push(...f64(num(r, 4)));
  return classRecord(CURVE_UUIDS.nurbs, body, wide);
}

/** An ON_Hatch record's class data: its plane, scale, rotation, pattern and loops, then its base point (minor 2). */
function hatchData(r: () => number, wide: boolean): number[] {
  const minor = r() < 0.8 ? 2 : 1;
  const body = [0x10 | minor];
  const ox = num(r, 100);
  const oy = num(r, 100);
  body.push(...f64(ox), ...f64(oy), ...f64(0), ...f64(1), ...f64(0), ...f64(0), ...f64(1), ...f64(0), ...f64(0), ...f64(0), ...f64(0), ...f64(1), ...f64(0));
  body.push(...f64(pick(r, [1, 0.5, 2.5, 0])), ...f64(pick(r, [0, Math.PI / 6, num(r)])), ...i32(Math.floor(r() * 4)));
  const loops = Math.floor(r() * 4);
  body.push(...i32(loops));
  for (let i = 0; i < loops; i++) body.push(0x10, ...i32(r() < 0.6 ? 0 : 1), ...genCurve(r, wide));
  if (minor >= 2) body.push(...f64(num(r)), ...f64(num(r)));
  return body;
}

/** A pattern table entry for archive 60 and on (the anonymous 1.0 chunk, attributes, fill, lines), or the archive-before-60 record. */
function patternEntry(r: () => number, wide: boolean, archive60: boolean): number[] {
  const fill = pick(r, [0, 1, 1, 2]);
  const lines: number[][] = [];
  const nl = fill === 1 ? Math.floor(r() * 4) : 0;
  for (let i = 0; i < nl; i++) {
    const dashes = Math.floor(r() * 4);
    const lb = [...f64(num(r, 2)), ...f64(num(r)), ...f64(num(r)), ...f64(num(r)), ...f64(num(r)), ...i32(dashes), ...Array.from({ length: dashes }, () => f64(pick(r, [5, -2, 0, 1.5]))).flat()];
    lines.push(lb);
  }
  const name = pick(r, ["Solid", "Hatch 1", "ANSI31", "", "Dots"]);
  let data: number[];
  if (archive60) {
    const attr = chunk(0x40000001, [...u32(1), ...u32(0), ...i32(0x7f), ...uuidBytes("12345678-9abc-def0-1122-334455667788"), ...i32(i32Index(r)), ...wstr(name)], wide);
    const big = chunk(0x40000002, [...i32(lines.length), ...lines.flatMap((lb) => chunk(0x40000003, [...u32(1), ...u32(0), ...lb], wide))], wide);
    const flag = r() < 0.5 ? [0, 1] : [];
    const anonBody = [...u32(1), ...u32(0), ...attr, ...i32(fill), ...wstr("desc"), ...big, ...flag];
    data = chunk(0x40008000, anonBody, wide);
  } else {
    data = [0x10, ...i32(i32Index(r)), ...i32(fill), ...wstr(name), ...wstr(""), ...(fill === 1 ? [...i32(lines.length), ...lines.flatMap((lb) => [0x10, ...lb])] : [])];
  }
  return chunk(0x20000071, chunk(0x00027ffa, chunk(0x0002fffc, data, wide), wide), wide);
}
const i32Index = (r: () => number): number => Math.floor(r() * 12);

/** A .3dm file of the version given (60 and on: wide lengths and the archive-60 pattern records; 40: the older ones). */
function genHatchFile(r: () => number, version: number): Uint8Array {
  const wide = version >= 50;
  const header = [...Array.from("3D Geometry File Format ", (c) => c.charCodeAt(0)), ...Array.from(String(version).padEnd(8), (c) => c.charCodeAt(0))];
  const records: number[] = [];
  const n = Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const hatch = classRecord(HATCH_UUID, hatchData(r, wide), wide);
    records.push(...chunk(0x20000070, hatch, wide));
  }
  const objectTable = chunk(0x10000013, [...records, ...endOfTable(wide)], wide);
  const pn = Math.floor(r() * 4);
  const patterns: number[] = [];
  for (let i = 0; i < pn; i++) patterns.push(...patternEntry(r, wide, wide));
  const patternTable = chunk(0x10000022, [...patterns, ...endOfTable(wide)], wide);
  return Uint8Array.from([...header, ...objectTable, ...patternTable, ...endOfTable(wide)]);
}

/** A hatch pattern line as the strokes read them (its base, offset and dashes in the pattern's units). */
function genLines(r: () => number): HatchPatternLine[] {
  const n = Math.floor(r() * 4);
  return Array.from({ length: n }, () => ({
    angle: (r() * 2 - 1) * Math.PI,
    base: [num(r, 5), num(r, 5)] as [number, number],
    offset: [num(r, 2), pick(r, [0.5, 1, 3, 0.001, num(r, 2)])] as [number, number],
    dashes: Array.from({ length: Math.floor(r() * 4) }, () => pick(r, [5, -2, 0, 1.5, num(r)])),
  }));
}

// ---- the public samples --------------------------------------------------------------------------------------------

const SAMPLES = process.env.RHINO_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/3dm");
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (name.toLowerCase().endsWith(".3dm")) out.push(p);
  }
  return out;
}

// ---- the cases -----------------------------------------------------------------------------------------------------

const seed = Number(process.env.RHINO_SEED ?? 20261209);
const r = rng(seed);
const COUNT = Number(process.env.RHINO_GEOM_CASES ?? 2000);
const t0 = Date.now();

const netOf = (n: { points: number[][]; faces: number[][]; creases: [number, number][]; corners: Set<number> }) => ({
  points: n.points,
  faces: n.faces,
  creases: n.creases,
  corners: [...n.corners],
});
/** The net's three lists, as the module gives them (the corners are the caller's Set). */
const plainNet = (s: SubDNet | { points: unknown; faces: unknown; creases: unknown }) => ({ points: s.points, faces: s.faces, creases: s.creases });

/** flatOf's surface with its `at` read at each region point, as the module gives it. */
function flatNorm(f: Flat | null) {
  if (!f) return null;
  return {
    origin: f.origin,
    u: f.u,
    v: f.v,
    n: f.n,
    regions: f.regions.map((g) => ({
      outer: g.outer,
      outerAt: g.outer.map((p) => f.at(p)),
      holes: g.holes,
      holesAt: g.holes.map((h) => h.map((p) => f.at(p))),
    })),
  };
}

for (let i = 0; i < COUNT; i++) {
  // SubD: the levels, one level, and the whole subdivision at levels 0 to 2
  const g = genNet(r);
  const sides = g.faces.reduce((s, f) => s + f.length, 0);
  compare(`subdLevels ${i}`, 40, [sides, g.faces.length], () => subdLevels(sides, g.faces.length));
  const net: SubDNet = { points: g.points, faces: g.faces, creases: g.creases, corners: g.corners };
  compare(`subdivideOnce ${i}`, 41, [netOf(g)], () => plainNet(subdivideOnce(net)));
  const levels = Math.floor(r() * 3);
  compare(`subdivide ${i}`, 42, [netOf(g), levels], () => plainNet(subdivideTs(net, levels)));

  // prisms: the soup's prism, and a ring's area and straightening
  const soup = genPrismSoup(r);
  compare(`prismOf ${i}`, 43, [soup], () => prismOfTs(soup));
  compare(`prismOf routed ${i}`, 60, [soup], () => prismOfTs(soup), (v) => (v === null ? null : prismFromNums(v as number[])));
  const ring = genRing(r).map(([x, y]) => ({ x, y }));
  compare(`ringArea ${i}`, 44, [ring], () => ringArea(ring));
  const tol = pick(r, [0.01, 0.5, 1e-4, 3]);
  compare(`straightened ${i}`, 45, [ring, tol], () => straightened(ring, tol));

  // flat pieces: the surface and its rings, with the corners each point is at (`at`)
  const flat = genFlatSoup(r);
  const most = pick(r, [16, 16, 1, 2, 4]);
  compare(`flatOf ${i}`, 46, [flat, most], () => flatNorm(flatOfTs(flat, most)));
  compare(`flatOf routed ${i}`, 61, [flat, most], () => flatNorm(flatOfTs(flat, most)), (v) => flatNorm(v === null ? null : flatFromNums(v as number[])));

  // hatch rings
  const loops = genLoops(r);
  compare(`hatchRings ${i}`, 47, [loops], () => hatchRingsTs(loops));
  compareRouted(`hatchRings routed ${i}`, () => hatchRingsTs(loops), () => hatchRings(loops));

  // hatch strokes: a made-up hatch (its loops, scale, turn and base point) and a few pattern families
  const sRec = {
    origin: [num(r, 100), num(r, 100), 0] as const,
    pattern: 0,
    scale: pick(r, [1, 0.5, 2, 3.7, -1, 0.25]),
    rotation: pick(r, [0, 0.3, 1.2, Math.PI / 2, -2]),
    basePoint: [num(r, 50), num(r, 50)] as const,
    skippedLoops: 0,
    loops,
  };
  const sLines = Array.from({ length: Math.floor(r() * 4) }, () => ({
    angle: num(r, 3),
    base: [num(r, 20), num(r, 20)] as const,
    offset: [pick(r, [0, 1, 2.5, 0.1]), pick(r, [1, 2, 0.5, 3, 0.25])] as const,
    dashes: Array.from({ length: Math.floor(r() * 3) }, () => num(r, 4)),
  }));
  compare(`hatchStrokes made-up ${i}`, 50, [sRec, sLines], () => hatchStrokesTs(sRec as HatchRecord, sLines));
  compareRouted(`hatchStrokes made-up routed ${i}`, () => hatchStrokesTs(sRec as HatchRecord, sLines), () => hatchStrokes(sRec as HatchRecord, sLines));

  // annotations: a dimension of each kind, its display unit, a leader
  const style = genStyle(r);
  const ap = genAnnotationPoints(r);
  const mm = pick(r, [1, 25.4, 0.001, 304.8]);
  const own = pick(r, ["", "<>", "Dim <> mm", "x", "<> <>"]);
  const planeX = pick(r, [[1, 0], [0, 1], [0, 0], [Math.SQRT1_2, Math.SQRT1_2], [NaN, 1]]);
  const planeY = pick(r, [[0, 1], [-1, 0], [0, 0], [-Math.SQRT1_2, Math.SQRT1_2]]);
  const index = pick(r, [0, 1, 4, 9, 10, -1, 2.5, 3]);
  compare(`displayMmOf ${i}`, 51, [index], () => displayMmOf(index));
  compare(`linearShapes ${i}`, 52, [ap, { x: planeX, y: planeY }, style, mm, own], () => linearShapes(ap, { x: planeX as [number, number], y: planeY as [number, number] }, style, mm, own));
  compare(`radialShapes ${i}`, 53, [ap, style, mm, own], () => radialShapes(ap, style, mm, own));
  compare(`angularShapes ${i}`, 54, [ap, style, mm, own], () => angularShapes(ap, style, mm, own));
  compare(`ordinateShapes ${i}`, 55, [ap, style, mm, own], () => ordinateShapes(ap, style, mm, own));
  const leaderPts = Array.from({ length: Math.floor(r() * 5) }, () => genPoint(r) ?? { X: 0, Y: 0 });
  const leaderText = pick(r, ["", "Note", "<>"]);
  compare(`leaderShapes ${i}`, 56, [leaderPts, leaderText, style, mm], () => leaderShapes(leaderPts, leaderText, style, mm));

  // fields: a page's text with its fields, and a date format
  const ctx = genContext(r);
  const text = Array.from({ length: Math.floor(r() * 4) }, () => pick(r, FIELD_FRAGMENTS)).join(pick(r, ["", " ", "\n"]));
  compare(`fillFields ${i}`, 57, [text, contextForModule(ctx)], () => fillFields(text, ctx));
  const fmt = pick(r, DATE_FORMATS);
  compare(`formatDate ${i}`, 58, [componentsOf(ctx.now), fmt], () => formatDate(ctx.now, fmt));
}

// hatch files built chunk by chunk, each read whole, cut short and with bytes changed
const HATCH_FILES = Math.max(1, Math.floor(COUNT / 8));
let hatchRecords = 0;
for (let i = 0; i < HATCH_FILES; i++) {
  const version = pick(r, [40, 60, 70, 80, 90]);
  const bytes = genHatchFile(r, version);
  const cut = bytes.slice(0, Math.floor(r() * bytes.length));
  const changed = Uint8Array.from(bytes);
  for (let k = 0; k < 1 + Math.floor(r() * 4); k++) changed[Math.floor(r() * changed.length)] = Math.floor(r() * 256);
  for (const [label, b] of [["whole", bytes], ["cut", cut], ["changed", changed]] as const) {
    compare(`hatch records ${label} ${i}`, 48, [b], () => readHatchRecordsTs(b));
    compare(`hatch patterns ${label} ${i}`, 49, [b], () => readHatchPatternsTs(b));
    if (label === "whole") {
      const recs = readHatchRecordsTs(b);
      hatchRecords += recs.length;
      for (const rec of recs) {
        const lines = genLines(r);
        compare(`hatchStrokes ${i}`, 50, [rec, lines], () => hatchStrokesTs(rec, lines));
        compareRouted(`hatchStrokes routed ${i}`, () => hatchStrokesTs(rec, lines), () => hatchStrokes(rec, lines));
      }
    }
  }
}
console.log(`  ${HATCH_FILES} made-up .3dm hatch files, ${hatchRecords} records`);

// the public samples: hatches and patterns read whole, their strokes, and their SubD nets
const files = filesUnder(SAMPLES);
let sampleSubds = 0;
let sampleHatches = 0;
let sampleNonEmpty = 0;
let largest = { path: "", size: 0 };
const rhino: Rhino = await rhino3dm();
for (const path of files) {
  const bytes = readFileSync(path);
  if (bytes.length > largest.size) largest = { path, size: bytes.length };
  compare(`sample hatches ${path}`, 48, [bytes], () => readHatchRecordsTs(bytes));
  compare(`sample patterns ${path}`, 49, [bytes], () => readHatchPatternsTs(bytes));
  const recs = readHatchRecordsTs(bytes);
  const pats = readHatchPatternsTs(bytes);
  if (recs.length) sampleNonEmpty++;
  for (const rec of recs) {
    const pat = pats.find((p) => p.index === rec.pattern) ?? pats[rec.pattern];
    if (pat?.lines) {
      sampleHatches++;
      compare(`sample strokes ${path}`, 50, [rec, pat.lines], () => hatchStrokesTs(rec, pat.lines as HatchPatternLine[]));
    }
  }
  // SubD nets, as read.ts reads them from rhino3dm
  const file = rhino.File3dm.fromByteArray(bytes);
  const objects = file.objects();
  for (let k = 0; k < objects.count; k++) {
    const o = objects.get(k);
    const geo = o.geometry();
    if (geo instanceof rhino.SubD) {
      const net = subdNet(geo);
      if (net) {
        sampleSubds++;
        const sides = net.faces.reduce((s, f) => s + f.length, 0);
        compare(`sample subdLevels ${path}`, 40, [sides, net.faces.length], () => subdLevels(sides, net.faces.length));
        const levels = subdLevels(sides, net.faces.length);
        const fine = subdivideTs(net, levels);
        compare(`sample subdivide ${path}`, 42, [{ points: net.points, faces: net.faces, creases: net.creases, corners: [...net.corners] }, levels], () => plainNet(fine));
        const routed = subdivide(net, levels);
        const dr = differ({ ...fine, corners: [...fine.corners] }, { ...routed, corners: [...routed.corners] });
        check(dr === "", `sample subdivide ${path} routed (${net.faces.length} faces) the same as the TypeScript${dr ? `: ${dr}` : ""}`);
        const fineMod = run(() => wasm.strict(42, [{ points: net.points, faces: net.faces, creases: net.creases, corners: [...net.corners] }, levels]));
        check(!("error" in fineMod) && !("trap" in fineMod), `sample SubD ${path} subdivides`);
      }
    }
    (o as unknown as { delete?: () => void }).delete?.();
  }
  (file as unknown as { delete?: () => void }).delete?.();
}
console.log(`  ${files.length} public files: ${sampleNonEmpty} with hatches, ${sampleHatches} hatches with lines, ${sampleSubds} SubD nets`);

// subdivide as routed (rhino.wasm from 100 faces) against the TypeScript, corners included, on grids of 100 to 2,500 faces
for (const n of [10, 17, 31, 50]) {
  const points: number[][] = [];
  const faces: number[][] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) points.push([i * 1.5, j, Math.sin(i * 0.3) * Math.cos(j * 0.7)]);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) faces.push(((a) => (i % 7 === 3 ? [a, a + 1, a + n + 2] : [a, a + 1, a + n + 2, a + n + 1]))(j * (n + 1) + i));
  const net: SubDNet = { points, faces, creases: [[0, 1], [n + 1, 2 * n + 2]], corners: new Set([0, n, points.length - 1]) };
  const levels = subdLevels(faces.reduce((s, f) => s + f.length, 0), faces.length);
  const a = subdivideTs(net, levels);
  const b = subdivide(net, levels);
  const d = differ({ ...a, corners: [...a.corners] }, { ...b, corners: [...b.corners] });
  check(d === "" && levels > 0, `subdivide routed on a ${faces.length}-face grid (${levels} levels) the same as the TypeScript${d ? `: ${d}` : ""}`);
}

// the routed readers with and without the module, on a sample
const sample = files.find((f) => f === largest.path);
if (sample) {
  const bytes = readFileSync(sample);
  const expect = readHatchRecordsTs(bytes);
  const withModule = readHatchRecords(bytes);
  await wasm.use(null);
  const withoutModule = readHatchRecords(bytes);
  await wasm.use(module);
  check(differ(withModule, expect) === "" && differ(withoutModule, expect) === "", "readHatchRecords routed: the same with the module and without it");
}

// timing: the largest public file and a big made-up file, module against TypeScript (warm)
function time(label: string, f: () => unknown, runs = 3): number {
  f();
  const t = performance.now();
  for (let k = 0; k < runs; k++) f();
  const ms = (performance.now() - t) / runs;
  console.log(`  ${label}: ${ms.toFixed(1)} ms`);
  return ms;
}
{
  // a typical hatch: an outer loop of 40 points with three holes, and 60 pattern families
  const ring = (rad: number, cx: number): [number, number][] =>
    Array.from({ length: 40 }, (_, j) => [cx + Math.cos((j / 40) * 2 * Math.PI) * rad, Math.sin((j / 40) * 2 * Math.PI) * rad] as [number, number]);
  const loops: HatchLoop[] = [
    { outer: true, points: ring(100, 0) },
    { outer: false, points: ring(20, -40) },
    { outer: false, points: ring(20, 40) },
    { outer: false, points: ring(10, 0) },
  ];
  const rec = { origin: [0, 0, 0] as const, pattern: 0, scale: 1, rotation: 0.3, basePoint: [0, 0] as const, skippedLoops: 0, loops };
  const lines = Array.from({ length: 60 }, (_, k) => ({ angle: k * 0.05, base: [0, 0] as const, offset: [0, 2] as const, dashes: [] as number[] }));
  console.log("timing: one hatch of four loops (160 points) and 60 pattern families");
  time("hatchRings TypeScript", () => hatchRingsTs(loops));
  time("hatchRings module", () => wasm.strict(47, [loops]));
  time("hatchStrokes TypeScript", () => hatchStrokesTs(rec as HatchRecord, lines));
  time("hatchStrokes module", () => wasm.strict(50, [rec, lines]));
}
if (sample) {
  const bytes = readFileSync(sample);
  console.log(`timing on ${sample.split("/").pop()} (${(bytes.length / 1e6).toFixed(2)} MB)`);
  time("readHatchRecords TypeScript", () => readHatchRecordsTs(bytes));
  time("readHatchRecords module", () => wasm.strict(48, [bytes]));
  time("readHatchPatterns TypeScript", () => readHatchPatternsTs(bytes));
  time("readHatchPatterns module", () => wasm.strict(49, [bytes]));
}
{
  const big = genHatchFile(rng(7), 60);
  // a big file: many hatches of many points, by repeating the object table's records
  const dense = (() => {
    const rr = rng(11);
    const records: number[] = [];
    for (let i = 0; i < 400; i++) records.push(...chunk(0x20000070, classRecord(HATCH_UUID, hatchData(rr, true), true), true));
    return Uint8Array.from([...Array.from("3D Geometry File Format ", (c) => c.charCodeAt(0)), ...Array.from("60      ", (c) => c.charCodeAt(0)), ...chunk(0x10000013, [...records, ...endOfTable(true)], true), ...endOfTable(true)]);
  })();
  console.log(`timing on a made-up file of 400 hatches (${(dense.length / 1e3).toFixed(0)} kB, ${big.length} bytes in the small one)`);
  time("readHatchRecords TypeScript", () => readHatchRecordsTs(dense));
  time("readHatchRecords module", () => wasm.strict(48, [dense]));
}

for (const [op, t] of [...answers].sort((a, b) => a[0] - b[0])) console.log(`  op ${op}: ${t.some} of ${t.n} gave a value`);
console.log(`${compared.toLocaleString("en")} compared, ${handed} handed to the TypeScript, ${mismatches} differ (${Date.now() - t0} ms)`);
if (firstMismatch) console.log(`first: ${firstMismatch}`);
check(mismatches === 0, "the geometry helpers and hatch readers agree with the TypeScript to the bit");

console.log(failures === 0 ? "ok: all checks pass" : `${failures} check(s) FAILED`);
if (failures) process.exit(1);
