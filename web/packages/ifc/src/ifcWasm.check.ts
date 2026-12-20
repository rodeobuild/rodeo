// Checks ifc.wasm (the Rust in ../rust) against the TypeScript helpers it ports, to the bit. Run from web/:
//   npx tsx packages/ifc/src/ifcWasm.check.ts </dev/null
// On seeded made-up inputs: measureTriangles (meshes with horizontal and sloped triangles, shared and open edges, NaN
// and infinities, empty meshes), polygonFaces (grids of triangles with holes, gaps, flipped triangles, two planes, loose
// triangles), exactArea, exactLength and vectorArea (closed and open runs of lines and arcs), loopArea and runLength.
// `npx tsx scripts/rust.ts check` makes sure ifc.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { ifcJsonToSpfWithNotesTs, ifcXmlToSpfWithNotesTs, schemaTables, schemaTablesBlob } from "./ifcText.ts";
import { exactAreaTs, exactAreas, exactLengthTs, vectorAreaTs } from "./ifcArcArea.ts";
import { loopAreaTs, loopAreas, runLengthTs } from "./ifcBoundaries.ts";
import { applyFrame, arcThroughTs, composeFrames, numberOf, parseIndexedSegmentsTs, refId } from "./ifcCurves.ts";
import { PREDEFINED_TYPES, predefinedSlotOf, shapeTypeOf, type IfcSchemaVersion } from "./ifcPredefined.ts";
import {
  binaryBytesTs,
  describeTransformTs,
  isUnitTransformTs,
  pixelTexturePngTs,
  textureTransformOfTs,
  triangleUvsTs,
  urlNamesTs,
} from "./ifcTextures.ts";
import { polygonFacesTs } from "./ifcPolygons.ts";
import { measureTrianglesTs } from "./ifcQuantities.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
check(wasm.inUse(), "ifc.wasm starts");

// ---- seeded made-up inputs -------------------------------------------------------------------------------------

let seed = 12345;
const rnd = (): number => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];

/** A coordinate: mostly small whole or decimal values, sometimes NaN, an infinity or a tiny number. */
function coord(): number {
  const r = rnd();
  if (r < 0.01) return NaN;
  if (r < 0.015) return pick([Infinity, -Infinity]);
  if (r < 0.03) return pick([0, -0, 1e-9, -1e-7]);
  return pick([0, 1, 2, 3, -1, -2, 0.5, 1.25, 1000, 2000.5, 3.333333]) + (rnd() < 0.3 ? rnd() * 1e-3 : 0);
}

const pt3 = (): number[] => [coord(), coord(), coord()];

/** A mesh: a flat list of triangles' corners, some horizontal (on the top plane), some sloped, some degenerate. */
function mesh(): number[] {
  const out: number[] = [];
  const n = int(8);
  for (let i = 0; i < n; i++) {
    const z = pick([0, 3000, 3000, 2999.9995]);
    const tri = rnd() < 0.5
      ? [[int(3), int(3), z], [int(3) + 1, int(3), z], [int(3), int(3) + 1, z]]
      : [pt3(), pt3(), pt3()];
    for (const p of tri) out.push(...p);
  }
  return out;
}

const meshes = (): number[][] => Array.from({ length: int(4) }, () => (rnd() < 0.1 ? [] : mesh()));

/** A grid of triangles on one or two planes, with holes, gaps and flipped triangles. */
function faceSet(): { points: number[][]; triangles: number[][] } {
  const w = 1 + int(4);
  const h = 1 + int(4);
  const points: number[][] = [];
  const idx = (x: number, y: number): number => y * (w + 1) + x;
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) points.push([x * 100, y * 100, rnd() < 0.2 ? 0 : 0]);
  const triangles: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rnd() < 0.15) continue; // a hole or a gap
      const a = idx(x, y);
      const b = idx(x + 1, y);
      const c = idx(x + 1, y + 1);
      const d = idx(x, y + 1);
      if (rnd() < 0.5) {
        triangles.push([a, b, c], [a, c, d]);
      } else {
        triangles.push([a, b, d], [b, c, d]);
      }
    }
  }
  if (rnd() < 0.2 && triangles.length) {
    const t = triangles[int(triangles.length)];
    [t[0], t[1]] = [t[1], t[0]]; // a flipped triangle
  }
  if (rnd() < 0.3) {
    // a second plane, lifted, with a loose triangle
    const base = points.length;
    points.push([0, 0, 500], [100, 0, 500], [0, 100, 500]);
    triangles.push([base, base + 1, base + 2]);
  }
  if (rnd() < 0.1) triangles.push([0, 0, 0]); // a degenerate triangle
  return { points, triangles };
}

/** A run of pieces: lines and arcs, mostly closed into a loop. */
function pieces(): Record<string, unknown>[] {
  const n = int(7);
  const out: Record<string, unknown>[] = [];
  let at = pt3();
  for (let i = 0; i < n; i++) {
    const to = rnd() < 0.8 && i === n - 1 && out.length ? (out[0].from as number[]) : pt3();
    const from = rnd() < 0.85 ? at : pt3();
    if (rnd() < 0.5) {
      out.push({ kind: "line", from, to });
    } else {
      const radius = pick([1, 2.5, 100, 0, NaN]);
      const sweep = pick([Math.PI / 2, -Math.PI / 3, 2 * Math.PI - 0.1, 0, Math.PI, 1e-7]) * (rnd() < 0.3 ? -1 : 1);
      const normal = pick([[0, 0, 1], [0, 0, -1], [1, 0, 0], [0.6, 0.8, 0]]);
      out.push({ kind: "arc", from, to, centre: pt3(), radius, sweep, normal });
    }
    at = to;
  }
  return out;
}

/** Anything a reference or a number might be read from: numbers, text, typed wrappers, lists, nulls. */
function anyValue(depth: number): unknown {
  const r = rnd();
  if (r < 0.15) return coord();
  if (r < 0.25) return pick(["5", "", "x", "1.5e3", " 7 "]);
  if (r < 0.3) return pick([null, undefined, true, false]);
  if (r < 0.4) return { value: pick([5, 4, 0, 2.5, "5", NaN, 1e308]), type: pick([5, 4, "5", undefined, 0]) };
  if (r < 0.5 || depth <= 0) return { type: pick([5, 1, undefined]), value: pick([int(9), "a", undefined, null]) };
  if (r < 0.6) return { type: 5, value: int(50) + 1, _representationValue: pick([1.5, NaN, "x", undefined]) };
  if (r < 0.7) return [anyValue(depth - 1), anyValue(depth - 1)];
  return { type: pick(["IFCLENGTHMEASURE", "IFCLABEL"]), value: anyValue(depth - 1), _representationValue: anyValue(depth - 1) };
}

/** A frame: a rotation (nine numbers, row by row) and a translation (three). */
function frame(): { r: number[]; t: number[] } {
  return rnd() < 0.2
    ? { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }
    : { r: Array.from({ length: 9 }, coord), t: pt3() };
}

/** IFC text with some IfcLineIndex and IfcArcIndex segments, some spelled oddly, some not valid. */
function segmentText(): string {
  const parts: string[] = [];
  const n = int(4);
  for (let i = 0; i < n; i++) {
    const kind = pick(["LINE", "ARC", "line", "Arc"]);
    const count = pick([2, 3, 3, 2, 1]);
    const items = Array.from({ length: count }, () => pick(["1", "2", " 3 ", "0", "1.5", "x", "", "12"]));
    const sp = pick(["", " ", "\n\t"]);
    parts.push(`IFC${kind}INDEX${sp}(${sp}(${items.join(pick([",", ", ", ",\n"]))})${sp})`);
    if (rnd() < 0.3) parts.push(pick(["junk", "IFCLINEINDEX((1,2)", "IFCARCINDEX(((1,2,3)))"]));
  }
  return parts.join(pick([",", " ", ""]));
}

/** IFC binary text: mostly a digit 0 to 7 and hex digits, sometimes junk. */
function binaryText(): string {
  if (rnd() < 0.7) {
    const hex = Array.from({ length: int(9) }, () => pick([..."0123456789abcdefABCDEF"])).join("");
    return pick([..."01234567"]) + hex;
  }
  return Array.from({ length: int(5) }, () => pick(["0", "7", "8", "a", "F", "g", " ", "é", "9"])).join("");
}

/** A pixel's binary text with `components` bytes (sometimes short). */
function pixelText(components: number): string {
  const n = 2 * components + pick([0, 0, 0, -2, 2]);
  return pick([..."01234567"]) + Array.from({ length: Math.max(0, n) }, () => pick([..."0123456789abcdef"])).join("");
}

/** An image texture's URL: paths with slashes, backslashes, a leading ./, mixed case. */
function urlText(): string {
  return Array.from({ length: int(8) }, () => pick(["a", "B", ".", "/", "\\", "./", "x.PNG", "C:", "d", "Σ", "İ", ""])).join("");
}

const points3 = (): number[][] => Array.from({ length: int(7) }, () => (rnd() < 0.2 ? [coord(), coord()] : pt3()));

// ---- comparisons -----------------------------------------------------------------------------------------------

let compared = 0;
let firstDiff = "";
function same(ts: unknown, what: string, rust: () => unknown): void {
  compared++;
  let got: unknown;
  try {
    got = rust();
  } catch (e) {
    const d = `${what}: ${(e as Error).message}`;
    if (!firstDiff) firstDiff = d;
    return;
  }
  if (got === NO_WASM) {
    if (!firstDiff) firstDiff = `${what}: NO_WASM`;
    return;
  }
  const d = differ(got, ts, what);
  if (d && !firstDiff) firstDiff = d;
}

// ---- the checks ------------------------------------------------------------------------------------------------

const N = Number(process.env.IFC_WASM_ROUNDS ?? 1500);
for (let i = 0; i < N; i++) {
  const ms = meshes();
  same(measureTrianglesTs(ms),`measureTriangles #${i}`, () => wasm.strict(0, ms));
  const f = faceSet();
  same(polygonFacesTs(f.points as never, f.triangles as [number, number, number][]), `polygonFaces #${i}`, () => wasm.strict(1, [f.points, f.triangles]));
  const ps = pieces();
  same(exactAreaTs(ps as never) ?? null, `exactArea #${i}`, () => wasm.strict(2, ps));
  same(exactLengthTs(ps as never), `exactLength #${i}`, () => wasm.strict(3, ps));
  same(vectorAreaTs(ps as never), `vectorArea #${i}`, () => wasm.strict(4, ps));
  const pts = points3();
  same(loopAreaTs(pts), `loopArea #${i}`, () => wasm.strict(5, pts));
  const closed = rnd() < 0.5;
  same(runLengthTs(pts, closed), `runLength #${i}`, () => wasm.strict(6, [pts, closed]));
  // ifcCurves.ts's pure parts
  const v = anyValue(2);
  same(refId(v) ?? null, `refId #${i}`, () => wasm.strict(7, v));
  same(numberOf(v) ?? null, `numberOf #${i}`, () => wasm.strict(8, v));
  const fa = frame();
  const fb = frame();
  const p = pt3();
  same(applyFrame(fa, p), `applyFrame #${i}`, () => wasm.strict(9, [fa, p]));
  same(composeFrames(fa, fb), `composeFrames #${i}`, () => wasm.strict(10, [fa, fb]));
  const text = segmentText();
  same(parseIndexedSegmentsTs(text) ?? null, `parseIndexedSegments #${i}`, () => wasm.strict(11, text));
  const [ca, cb, cc] = [pt3(), pt3(), pt3()];
  if (rnd() < 0.2) cb.splice(0, 3, ...ca); // a degenerate arc
  same(arcThroughTs(ca, cb, cc), `arcThrough #${i}`, () => wasm.strict(12, [ca, cb, cc]));
  // ifcPredefined.ts's lookups: real names, odd spellings, prototype names
  const names = [...Object.keys(PREDEFINED_TYPES), "constructor", "__proto__", "toString", "ifcwall", "IFCNOPE"];
  const entity = pick(names);
  const version = pick(["2x3", "4", "4x3", "constructor", "x"]) as IfcSchemaVersion;
  same(predefinedSlotOf(entity, version) ?? undefined, `predefinedSlotOf #${i}`, () => wasm.strict(13, [entity, version]));
  const shape = pick([...Object.keys(PREDEFINED_TYPES), "IFCROOF", "IFCSTAIR", "IFCRAMP", "constructor", "IFCSPACE"]);
  same(shapeTypeOf(shape) ?? undefined, `shapeTypeOf #${i}`, () => wasm.strict(14, shape));
  // ifcTextures.ts's pure parts
  const bt = binaryText();
  same(binaryBytesTs(bt) ?? null, `binaryBytes #${i}`, () => wasm.strict(15, bt));
  {
    const w = pick([0, 1, 2, 3, -1, 1.5, 4]);
    const h = pick([1, 2, 3, 0, NaN]);
    const comp = pick([3, 4, 3, 5]);
    const count = rnd() < 0.85 && Number.isInteger(w) && Number.isInteger(h) ? Math.max(0, w * h) : int(7);
    const px = Array.from({ length: count }, () => (rnd() < 0.93 ? pixelText(comp) : pick([null, 5, "", "9ab"])));
    same(pixelTexturePngTs(w, h, comp, px) ?? null, `pixelTexturePng #${i}`, () => wasm.strict(16, [w, h, comp, px]));
  }
  const pairs = Array.from({ length: int(5) }, () => (rnd() < 0.1 ? [coord()] : [coord(), coord()]));
  const rows = Array.from({ length: int(4) }, () => Array.from({ length: pick([3, 3, 3, 2]) }, () => pick([1, 2, 3, 4, 0, 1.5, NaN, Infinity, -2])));
  same(triangleUvsTs(pairs, rows), `triangleUvs #${i}`, () => wasm.strict(17, [pairs, rows]));
  const url = urlText();
  same(urlNamesTs(url), `urlNames #${i}`, () => wasm.strict(18, url));
  const op = { origin: rnd() < 0.8 ? [coord(), coord()] : [coord()], axis1: rnd() < 0.5 ? null : pick([[1, 0], [0, 0], [0, 2], [coord(), coord()], [1, 2, 3]]), scale: rnd() < 0.5 ? null : pick([1, 2, 0.5, 0, -1, NaN, 3]), scale2: rnd() < 0.5 ? null : pick([1, 2, 0, 0.25, NaN]) };
  const top = textureTransformOfTs(op as never);
  same(top ?? null, `textureTransformOf #${i}`, () => wasm.strict(19, op));
  if (top) {
    same(isUnitTransformTs(top), `isUnitTransform #${i}`, () => wasm.strict(20, top));
    same(describeTransformTs(top), `describeTransform #${i}`, () => wasm.strict(21, top));
  }
}
// ---- the batches (ops 22 and 24): one call for a list of loops, against each loop's single-loop TypeScript ----------
// The packing here is written out again from ifcBoundaries.ts and ifcArcArea.ts, so the module is given the same
// flat numbers the exported batches give it; a difference between the two packings shows as a difference in results.
function packPoints(loops: number[][][]): [Float64Array, Float64Array] {
  const total = loops.reduce((n, l) => n + l.length, 0);
  const flat = new Float64Array(total * 3);
  let at = 0;
  for (const l of loops) for (const p of l) {
    flat[at * 3] = Number(p[0]);
    flat[at * 3 + 1] = Number(p[1]);
    flat[at * 3 + 2] = Number(p[2]);
    at++;
  }
  return [flat, Float64Array.from(loops, (l) => l.length)];
}
function packPieces(loops: Record<string, unknown>[][]): [Float64Array, Float64Array] {
  const total = loops.reduce((n, l) => n + l.length, 0);
  const flat = new Float64Array(total * 12);
  let at = 0;
  for (const l of loops) for (const p of l as { kind: string; from: number[]; to: number[]; radius: number; sweep: number; normal: number[] }[]) {
    const b = at * 12;
    flat[b] = p.kind === "arc" ? 1 : 0;
    for (let k = 0; k < 3; k++) {
      flat[b + 1 + k] = Number(p.from[k]);
      flat[b + 4 + k] = Number(p.to[k]);
    }
    if (p.kind === "arc") {
      flat[b + 7] = Number(p.radius);
      flat[b + 8] = Number(p.sweep);
      for (let k = 0; k < 3; k++) flat[b + 9 + k] = Number(p.normal[k]);
    }
    at++;
  }
  return [flat, Float64Array.from(loops, (l) => l.length)];
}
{
  // this block draws its own inputs: the seed is put back after it, so the cases below keep their inputs
  const savedSeed = seed;
  const B = Number(process.env.IFC_WASM_BATCHES ?? 1200);
  for (let i = 0; i < B; i++) {
    const loops = Array.from({ length: int(7) }, () =>
      Array.from({ length: int(9) }, () => (rnd() < 0.2 ? [coord(), coord()] : [coord(), coord(), coord()])),
    ) as number[][][];
    same(loops.map((l) => loopAreaTs(l)), `loopAreas batch #${i}`, () => wasm.strict(22, packPoints(loops)));
    same(loopAreas(loops), `loopAreas export #${i}`, () => wasm.strict(22, packPoints(loops)));
    const pl = Array.from({ length: int(4) }, () => pieces()) as Record<string, unknown>[][];
    same(pl.map((l) => exactAreaTs(l as never) ?? null), `exactAreas batch #${i}`, () => wasm.strict(24, packPieces(pl)));
    same(exactAreas(pl as never) as unknown[], `exactAreas export #${i}`, () => wasm.strict(24, packPieces(pl)));
  }
  seed = savedSeed;
}

check(firstDiff === "",`${compared.toLocaleString("en")} made-up inputs agree with the TypeScript${firstDiff ? `: ${firstDiff}` : ""}`);

// ---- the converters (ifcText.ts) -------------------------------------------------------------------------------------

let handed = 0;
let convCompared = 0;
let convDiff = "";
/** The converter's {spf, notes} or its error message, from the TypeScript and from ifc.wasm: they must agree. */
/** A string with an unpaired surrogate, which UTF-8 cannot hold: wasm.call leaves it to the TypeScript (NO_WASM). */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function convert(name: string, ts: () => unknown, op: number, input: unknown): void {
  convCompared++;
  let a: unknown;
  let b: unknown;
  if (LONE_SURROGATE.test(String((input as unknown[])[0]))) {
    handed++;
    if (wasm.call(op, input) !== NO_WASM && !convDiff) convDiff = `a lone surrogate is not left to the TypeScript\n     in ${name}`;
    return;
  }
  try {
    a = { ok: ts() };
  } catch (e) {
    a = { err: (e as Error).message };
  }
  try {
    b = { ok: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    b = { err: (e as Error).message };
  }
  if (a && typeof a === "object" && "ok" in a) convOk++;
  else {
    convErr++;
    const why = String((a as { err: string }).err).replace(/[-+]?[\d.]+(e[-+]?\d+)?/gi, "N").replace(/#\d+/g, "#N").slice(0, 70);
    refusals.set(why, (refusals.get(why) ?? 0) + 1);
  }
  const d = differ(b, a, name);
  if (d && !convDiff) convDiff = `${d}\n     in ${name}`;
}
let convOk = 0;
let convErr = 0;
const refusals = new Map<string, number>();

// the tables built into ifc.wasm (rust/src/schema_tables.bin) are the web-ifc this package depends on, byte for byte
{
  const built = readFileSync(new URL("../rust/src/schema_tables.bin", import.meta.url));
  const now = schemaTablesBlob();
  check(Buffer.compare(built, now) === 0, `the module's schema tables (${built.length.toLocaleString("en")} bytes) are web-ifc's${Buffer.compare(built, now) === 0 ? "" : ": run npx tsx packages/ifc/rust/schema_tables_gen.ts and rebuild ifc.wasm"}`);
}

/** The IFC-JSON or IFC-XML text's converter, its TypeScript and its module's operation. */
function convertText(name: string, text: string, timed = true): void {
  const xml = text.startsWith("<");
  // the module's own tables, as ifcText.ts calls it, and every other text with the TypeScript's tables sent as a value
  const withTables = (t: string): unknown[] => (convCompared % 2 === 0 ? [t] : [t, schemaTables()]);
  convert(name, () => (xml ? ifcXmlToSpfWithNotesTs(text) : ifcJsonToSpfWithNotesTs(text)), xml ? 31 : 30, withTables(text));
  if (timed) {
    convert(`${name} (cut)`, () => (xml ? ifcXmlToSpfWithNotesTs(text.slice(0, text.length * 0.6)) : ifcJsonToSpfWithNotesTs(text.slice(0, text.length * 0.6))), xml ? 31 : 30, withTables(text.slice(0, text.length * 0.6)));
    const mid = Math.floor(text.length / 2);
    const changed = text.slice(0, mid) + pick(["X", "\"", "\\", "}", "]", "<", "0", "."]) + text.slice(mid + 1);
    convert(`${name} (changed)`, () => (xml ? ifcXmlToSpfWithNotesTs(changed) : ifcJsonToSpfWithNotesTs(changed)), xml ? 31 : 30, withTables(changed));
  }
}

/** Every IFC-JSON and IFC-XML file under SAMPLES, whose text starts with <, { or [. */
function sampleFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sampleFiles(p));
    else if (/\.(ifcjson|ifcxml|json|xml)$/i.test(e.name)) out.push(p);
  }
  return out;
}

const SAMPLES = process.env.IFC_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/ifc");
const samples = sampleFiles(SAMPLES);
let sampleCount = 0;
for (const file of samples) {
  const text = readFileSync(file, "utf8");
  if (!/^[<{[]/.test(text.replace(/^﻿/, ""))) continue;
  sampleCount++;
  convertText(file.slice(SAMPLES.length + 1), text, text.length < 1_000_000);
}
check(sampleCount > 0 || samples.length === 0, `${sampleCount} IFC-JSON and IFC-XML samples under ${SAMPLES} agree (whole, cut and changed)`);

/** Whether the made-up texts being written now may hold values the reader refuses (half of them hold only valid ones). */
let dirty = true;

/** An attribute's value in IFC-JSON, by its kind (a list is an array, a reference an id, a typed value a wrapper). */
function jsonValue(kind: string, ids: string[], depth: number): unknown {
  const m = /^L*/.exec(kind)?.[0].length ?? 0;
  if (rnd() < 0.05 && dirty) return null;
  if (m > 0) return depth > 0 ? Array.from({ length: int(4) }, () => jsonValue(kind.slice(1), ids, depth - 1)) : "x";
  const base = kind.slice(m);
  if (base.startsWith("r")) {
    if (ids.length && (!dirty || rnd() < 0.85)) return pick(ids);
    if (!dirty) return null;
    return pick(["nope", { type: "IFCLABEL", value: "x" }, { type: "IFCCARTESIANPOINT", Coordinates: [1, 2, 3] }]);
  }
  if (!dirty) {
    if (base === "e") return pick(["NOTDEFINED", "STANDARD", ".SHEAR."]);
    if (base === "b") return pick([true, false, "T", "unknown"]);
    if (base === "i") return int(9);
    if (base === "n") return pick([rnd() * 100, 3, -0.5, 1e21]);
    return pick(["plain", "it's", "back\\slash", "tab\tnew\nline", "éü", "😀", "", { type: "IFCLABEL", value: "lab" }, { type: "IFCBOOLEAN", value: true }]);
  }
  if (base === "e") return pick(["NOTDEFINED", ".SHEAR.", "x y", "usersdefined", "STANDARD"]);
  if (base === "b") return pick([true, false, "T", "unknown", "maybe", "F", "false"]);
  if (base === "i") return pick([int(9), -3, 2.5, "7", "x", 1e21]);
  if (base === "n") return pick([rnd() * 100, 1e21, 1e-7, -0.5, 3, "2,5", "1.5E3", 0]);
  return pick(["plain", "it's", "back\\slash", "tab\tnew\nline", "éü", "😀", "", { type: "IFCLABEL", value: "lab" }, { type: "IFCLENGTHMEASURE", value: 3.5 }, { type: "IFCBOOLEAN", value: true }, { type: "IFCINTEGER", value: 4 }, { type: "IFCLABEL" }, { type: "IFCLABEL", value: "a", other: 1 }]);
}

/** An IFC-JSON text of made-up entities of schema `sIdx` (1: IFC2X3, 2: IFC4, 3: IFC4X3), with some odd ones. */
function madeJson(sIdx: number): string {
  const ents = (schemaTables() as [[string, string[]][], unknown][])[sIdx - 1][0];
  const ids: string[] = [];
  const data: Record<string, unknown>[] = [];
  const n = 1 + int(10);
  for (let i = 0; i < n; i++) {
    const [name, flat] = pick(ents);
    const obj: Record<string, unknown> = { type: rnd() < 0.97 || !dirty ? name : pick(["IFCNOTANENTITY", "ifcwall", "IFCLABEL"]) };
    if (rnd() < 0.9 || !dirty) obj.globalId = `G${i}`;
    ids.push(`G${i}`);
    for (let k = 0; k < flat.length; k += 2) {
      if (rnd() < 0.15) continue;
      obj[flat[k]] = jsonValue(flat[k + 1], ids, 2);
    }
    if (rnd() < 0.05 && dirty) obj.Bogus = pick([1, "x", { a: 1 }]);
    data.push(obj);
  }
  const schema = ["IFC2X3", "IFC4", "IFC4X3"][sIdx - 1];
  const header = { FILE_SCHEMA: { schema_identifiers: [schema] }, FILE_DESCRIPTION: { description: ["view"], implementation_level: "2;1" }, FILE_NAME: { name: "a.ifc", author: ["me"] } };
  return JSON.stringify(rnd() < 0.8 ? { HEADER: header, data } : data);
}

/** An IFC-XML text of made-up elements of schema `sIdx`: attributes for ids, child elements for each attribute's value. */
function madeXml(sIdx: number): string {
  const ents = (schemaTables() as [[string, string[]][], unknown][])[sIdx - 1][0];
  const ns = ["IFC2X3_TC1", "IFC4_ADD2", "IFC4X3_ADD2"][sIdx - 1];
  const ids: string[] = [];
  let body = "";
  const n = 1 + int(8);
  for (let i = 0; i < n; i++) ids.push(`i${i}`);
  for (let i = 0; i < n; i++) {
    const [name, flat] = pick(ents);
    let kids = "";
    for (let k = 0; k < flat.length; k += 2) {
      if (rnd() < 0.2) continue;
      kids += xmlValueFor(flat[k], flat[k + 1], ids);
    }
    if (rnd() < 0.05) kids += `<Bogus>${pick(["1", "x"])}</Bogus>`;
    body += `<${name} id="i${i}"${rnd() < 0.8 ? ` GlobalId="G${i}"` : ""}>${kids}</${name}>\n`;
  }
  const url = `http://www.iai-tech.org/ifcXML/${ns}/final`;
  return `<?xml version="1.0"?>\n<uos xmlns="${url}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n${body}</uos>\n`;
}

/** One attribute's element in IFC-XML, by its kind. */
function xmlValueFor(attr: string, kind: string, ids: string[]): string {
  const m = /^L*/.exec(kind)?.[0].length ?? 0;
  if (rnd() < 0.05 && dirty) return "";
  if (!dirty) {
    const base = kind.slice(m);
    if (m > 0) return `<${attr}>${Array.from({ length: int(4) }, () => `<Item ref="${pick(ids)}"/>`).join("")}</${attr}>`;
    if (base.startsWith("r")) return `<${attr} ref="${pick(ids)}"/>`;
    if (base === "e") return `<${attr}>${pick(["notdefined", "SHEAR"])}</${attr}>`;
    if (base === "b") return `<${attr}>${pick(["true", "false", "unknown"])}</${attr}>`;
    if (base === "i") return `<${attr}>${int(9)}</${attr}>`;
    if (base === "n") return `<${attr}>${pick(["2.5", "2,5", "1.5E3", "0"])}</${attr}>`;
    return pick([`<${attr}>plain &lt;&amp;&#233;&#x1F600;</${attr}>`, `<${attr} xsi:type="IfcLabel">lab</${attr}>`, `<${attr}><IfcLabel>wrapped</IfcLabel></${attr}>`]);
  }
  if (m > 0) return `<${attr}>${Array.from({ length: int(4) }, () => (rnd() < 0.5 ? `<Item ref="${pick(ids)}"/>` : `<Item>${pick(["1", "2,5", "a&amp;b", "x"])}</Item>`)).join("")}</${attr}>`;
  const base = kind.slice(m);
  if (base.startsWith("r")) return rnd() < 0.8 ? `<${attr} ref="${pick(ids)}"/>` : `<${attr}>${pick(["text", "7"])}</${attr}>`;
  if (base === "e") return `<${attr}>${pick(["notdefined", "SHEAR", "x y"])}</${attr}>`;
  if (base === "b") return `<${attr}>${pick(["true", "false", "unknown", "maybe"])}</${attr}>`;
  if (base === "i") return `<${attr}>${pick(["7", "-3", "2.5", "x"])}</${attr}>`;
  if (base === "n") return `<${attr}>${pick(["2.5", "2,5", "1.5E3", "0", "x", "1e21"])}</${attr}>`;
  return pick([`<${attr}>plain &lt;&amp;&#233;&#x1F600;</${attr}>`, `<${attr} xsi:type="IfcLabel">lab</${attr}>`, `<${attr} value="3.5"/>`, `<${attr}><IfcLabel>wrapped</IfcLabel></${attr}>`, `<${attr}>it's</${attr}>`]);
}

// made-up texts: an IFC-JSON and an IFC-XML built from the schema's own attribute names and kinds
const MADE = Number(process.env.IFC_MADE ?? 300);
for (let i = 0; i < MADE; i++) {
  const sIdx = pick([1, 2, 3]);
  dirty = i % 2 === 0;
  convertText(`made-up json #${i}`, madeJson(sIdx), true);
  convertText(`made-up xml #${i}`, madeXml(sIdx), true);
}
for (const [why, n] of [...refusals].sort((x, y) => y[1] - x[1]).slice(0, 6)) console.log(`     refused ${n}: ${why}`);
check(convDiff === "", `${convCompared.toLocaleString("en")} converter runs agree with the TypeScript (${convOk} converted, ${convErr} refused with the same message, ${handed} handed to TypeScript)${convDiff ? `: ${convDiff}` : ""}`);

const bigJson = process.env.IFC_BIG ?? "";
if (bigJson) {
  const big = readFileSync(bigJson, "utf8");
  let t0 = performance.now();
  ifcJsonToSpfWithNotesTs(big);
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  wasm.strict(30, [big]);
  console.log(`time: ${big.length.toLocaleString("en")} characters: TypeScript ${tsMs.toFixed(0)} ms, module ${(performance.now() - t0).toFixed(0)} ms`);
}

console.log(failures ? `${failures} failed` : "all ok");
if (failures) process.exit(1);
