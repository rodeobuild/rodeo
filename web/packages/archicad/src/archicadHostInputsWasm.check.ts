// Checks archicad.wasm's pieces between the reader and GDL (the Rust in ../rust: host_inputs.rs, pard.rs, and the
// rest of slice G1 as it lands) against the TypeScript, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadHostInputsWasm.check.ts </dev/null
// Every library part file of the public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/
// pln and plan, recursively; never committed) through readPard (op 400), and seeded made-up part files: the PARD section
// of each part cut short (the directory's length), its count, its records' type codes, flags, dims and data pointers
// changed, and bytes flipped. Times readPard on the largest public project, warm, copy in and out included.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readPard } from "./pard.ts";
import { arcBetween, area2, boxFaces, cleanRing, contourWithArcs, flatPrism, keyhole, memberBox, memberCylinder, memberSection, prismFaces, reverseFace, sheetFaces, terrainFaces, turn, unit } from "./bodies.ts";
import { readGsm, readLibraryFiles } from "./libparts.ts";
import { readConstruction } from "./construction.ts";
import { objectsInFile } from "./objects.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

let compared = 0;
let nonEmpty = 0;
let handedOver = 0;
let firstDiff = "";

/** The TypeScript's outcome and the module's for `input`, to the bit. A hand-off to the TypeScript is counted, not compared. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${(e as Error).message}` };
    return { error: (e as Error).message };
  }
}

function same(label: string, ts: () => unknown, op: number, input: unknown): void {
  compared++;
  const want = outcome(ts);
  if ("value" in want && Array.isArray(want.value) && want.value.length) nonEmpty++;
  let got: { value: unknown } | { error: string };
  try {
    got = { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    got = { error: (e as Error).message };
  }
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- the public projects ----------------------------------------------------------------------

const SAMPLE_ROOTS = (process.env.ARCHICAD_SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`).split(",");
const projectRoots = SAMPLE_ROOTS.flatMap((r) => [join(r, "pln"), join(r, "plan")]).filter((d) => existsSync(d));

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

/** Every library part file's bytes in the public projects, with the project's size. */
const projects = projectRoots.flatMap(filesUnder).map((path) => ({ path, size: statSync(path).size }));
const partFiles: Uint8Array[] = [];
let largest = { path: "", size: 0 };
for (const pr of projects) {
  if (pr.size > largest.size) largest = pr;
  const objects = objectsInFile(new Uint8Array(readFileSync(pr.path)), null);
  for (const f of readLibraryFiles(objects).files) if (f.gsm) partFiles.push(f.bytes);
}
check(partFiles.length > 0, `library part files found in the public projects (${partFiles.length})`);

for (const bytes of partFiles) same("public part: readPard", () => readPard(bytes), 400, bytes);

// ---- made-up part files: the PARD section changed -----------------------------------------------

/** A seeded generator (mulberry32), so a run is the same each time. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INTERESTING = [0, 1, 2, 3, 7, 12, 19, 255, 256, 1000, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff];

/** The directory entry's byte offset for a section name (the four bytes reversed), or -1. */
function entryOf(file: Uint8Array, name: string): number {
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const count = dv.getUint32(0x24, true);
  const dir = dv.getUint32(0x34, true);
  for (let i = 0; i < count; i++) {
    const q = dir + 16 * i;
    if (q + 16 > file.length) break;
    let n = "";
    for (let j = q + 3; j >= q; j--) n += String.fromCharCode(file[j]);
    if (n === name) return q;
  }
  return -1;
}

/** One made-up part: the PARD section changed as the generator says (a copy). */
function mutantOf(bytes: Uint8Array, next: () => number): Uint8Array {
  const out = new Uint8Array(bytes);
  const gsm = readGsm(bytes);
  const sec = gsm?.sections.find((s) => s.name === "PARD");
  if (!sec || sec.length < 0x51) return out;
  const q = entryOf(out, "PARD");
  const pick = (): number => INTERESTING[Math.floor(next() * INTERESTING.length)];
  const u32 = (at: number, v: number): void => {
    new DataView(out.buffer).setUint32(at, v >>> 0, true);
  };
  const mode = Math.floor(next() * 5);
  if (mode === 0 && q >= 0) {
    // cut short: the directory's length for PARD
    new DataView(out.buffer).setUint32(q + 8, Math.floor(next() * sec.length), true);
  } else if (mode === 1) {
    // the count at +0x41 or +0x70, from the interesting values or random
    const at = sec.offset + (next() < 0.5 ? 0x41 : 0x70);
    if (at + 4 <= out.length) u32(at, next() < 0.5 ? pick() : Math.floor(next() * 0x100000000));
  } else {
    // records: their type code, array flag, flags, dims and data pointers
    const recs = 1 + Math.floor(next() * 6);
    for (let k = 0; k < recs; k++) {
      const r = sec.offset + 0x51 + 72 * Math.floor(next() * 4);
      if (r + 72 > out.length) continue;
      const field = Math.floor(next() * 8);
      if (field === 0) out[r] = Math.floor(next() * 26);
      else if (field === 1) out[r + 2] = next() < 0.5 ? 0 : 1;
      else if (field === 2) out[r + 3] = Math.floor(next() * 256);
      else if (field === 3) u32(r + 4, pick());
      else if (field === 4) u32(r + 8, pick());
      else if (field === 5) u32(r - 16, pick());
      else if (field === 6) u32(r + 0x38, pick());
      else out[r + 0x18 + Math.floor(next() * 32)] = Math.floor(next() * 256);
    }
  }
  // and a few bytes anywhere in the section
  const flips = Math.floor(next() * 3);
  for (let k = 0; k < flips; k++) out[sec.offset + Math.floor(next() * sec.length)] ^= 1 << Math.floor(next() * 8);
  return out;
}

const made = rng(0x9a3d);
const sample = partFiles.slice(0, 40);
let mutants = 0;
for (let i = 0; i < 1500; i++) {
  const base = sample[i % sample.length];
  const m = mutantOf(base, made);
  mutants++;
  same(`made-up part ${i}: readPard`, () => readPard(m), 400, m);
}

// every type tag, in every record of a part: the code sweep
for (const base of sample.slice(0, 8)) {
  const gsm = readGsm(base);
  const sec = gsm?.sections.find((s) => s.name === "PARD");
  if (!sec) continue;
  for (let code = 0; code < 26; code++) {
    const m = new Uint8Array(base);
    for (let k = 0; k < 4; k++) m[sec.offset + 0x51 + 72 * k] = code;
    same(`code ${code}: readPard`, () => readPard(m), 400, m);
  }
}

console.log(`compared ${compared} (handed over to TypeScript: ${handedOver}), made-up parts ${mutants}`);
check(firstDiff === "", `readPard: the module gives the TypeScript's values to the bit${firstDiff ? ` (${firstDiff})` : ""}`);

// ---- bodies.ts (ops 401 to 416): seeded made-up geometry, degenerate and special numbers included -------

type Pt2 = { x: number; y: number };
type Vec = [number, number, number];

const bodyRng = rng(0x2b7e);
const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1e-9, -1e-9, 1e300, 1];
/** A number: mostly plan-sized (millimetres), now and then special. */
function mm(): number {
  const k = bodyRng();
  if (k < 0.03) return SPECIAL[Math.floor(bodyRng() * SPECIAL.length)];
  return Math.round((bodyRng() * 2 - 1) * 20000 * 100) / 100;
}
function pt(): Pt2 {
  return { x: mm(), y: mm() };
}
/** A ring of 0 to 9 points, sometimes with repeats and a closing point. */
function ring(max = 9): Pt2[] {
  const n = Math.floor(bodyRng() * (max + 1));
  const out: Pt2[] = [];
  for (let k = 0; k < n; k++) {
    const r = bodyRng();
    if (r < 0.1 && out.length) out.push({ ...out[out.length - 1] });
    else out.push(pt());
  }
  if (out.length > 2 && bodyRng() < 0.3) out.push({ ...out[0] });
  return out;
}
function holes(): Pt2[][] {
  return Array.from({ length: Math.floor(bodyRng() * 3) }, () => ring(6));
}
/** A square-ish ring of a size, for contours that really close. */
function square(size: number): Pt2[] {
  return [
    { x: 0, y: 0 },
    { x: size, y: 0 },
    { x: size, y: size },
    { x: 0, y: size },
  ];
}
const ANGLES = [0, -0, NaN, Math.PI / 2, -Math.PI / 2, Math.PI, 2 * Math.PI, 1e6, 1e300, Infinity, -Infinity];
const angle = (): number => (bodyRng() < 0.5 ? ANGLES[Math.floor(bodyRng() * ANGLES.length)] : (bodyRng() * 2 - 1) * 4);
const vec3 = (): Vec => [mm(), mm(), mm()];
const planeOf = (): [number, number, number] => (bodyRng() < 0.5 ? [0, 0, mm()] : [bodyRng() - 0.5, bodyRng() - 0.5, mm()]);
const planeFn = ([a, b, c]: [number, number, number]) => (p: Pt2) => a * p.x + b * p.y + c;

let bodyCases = 0;
for (let i = 0; i < 600; i++) {
  bodyCases++;
  const a = pt();
  const b = pt();
  const t = angle();
  same(`arcBetween ${i}`, () => arcBetween(a as never, b as never, t), 401, [a, b, t]);
}
for (let i = 0; i < 400; i++) {
  const pts = ring(8);
  const n = pts.length;
  const pairs: [number, number][] = [];
  const k = Math.floor(bodyRng() * 4);
  for (let j = 0; j < k; j++) pairs.push([n ? Math.floor(bodyRng() * n) : 0, angle()]);
  if (bodyRng() < 0.2) pairs.push([-0, angle()]);
  if (bodyRng() < 0.1) pairs.push([NaN, 1]);
  same(`contourWithArcs ${i}`, () => contourWithArcs(pts, new Map(pairs)), 402, [pts, pairs]);
  bodyCases++;
}
for (let i = 0; i < 400; i++) {
  const r = bodyRng() < 0.5 ? ring(9) : square(Math.round(bodyRng() * 5000));
  same(`area2 ${i}`, () => area2(r), 403, [r]);
  same(`cleanRing ${i}`, () => cleanRing(r), 404, [r]);
  const o = bodyRng() < 0.5 ? ring(9) : square(Math.round(bodyRng() * 5000));
  const hs = holes();
  same(`keyhole ${i}`, () => keyhole(o, hs), 405, [o, hs]);
  const bp = planeOf();
  const tp = planeOf();
  same(`prismFaces ${i}`, () => prismFaces(o, hs, planeFn(bp), planeFn(tp)), 406, [o, hs, bp, tp]);
  const z0 = mm();
  const z1 = mm();
  same(`flatPrism ${i}`, () => flatPrism(o, hs, z0, z1), 407, [o, hs, z0, z1]);
  bodyCases += 5;
}
for (let i = 0; i < 300; i++) {
  const outline: Vec[][] = Array.from({ length: Math.floor(bodyRng() * 3) }, () => Array.from({ length: Math.floor(bodyRng() * 7) }, vec3));
  const inner: Vec[] = Array.from({ length: Math.floor(bodyRng() * 3) }, vec3);
  const floor = mm();
  const tris: Vec[][] | undefined = bodyRng() < 0.3 ? Array.from({ length: Math.floor(bodyRng() * 4) }, () => [vec3(), vec3(), vec3()]) : undefined;
  same(`terrainFaces ${i}`, () => terrainFaces(outline, inner, floor, tris as never), 408, [outline, inner, floor, tris ?? null]);
  const u = vec3();
  same(`unit ${i}`, () => unit(u), 409, [u]);
  const o = vec3();
  const uu = vec3();
  const v = vec3();
  const w = vec3();
  same(`boxFaces ${i}`, () => boxFaces(o, uu, v, w), 410, [o, uu, v, w]);
  const f = Array.from({ length: Math.floor(bodyRng() * 12) }, () => mm());
  same(`reverseFace ${i}`, () => reverseFace(f), 411, [f]);
  const a = vec3();
  const b = vec3();
  const wd = mm();
  const dp = mm();
  const tn = angle();
  same(`memberBox ${i}`, () => memberBox(a, b, wd, dp, tn), 412, [a, b, wd, dp, tn]);
  const oo = bodyRng() < 0.5 ? ring(9) : square(400);
  const hs = holes();
  same(`memberSection ${i}`, () => memberSection(a, b, oo, hs, tn), 413, [a, b, oo, hs, tn]);
  const sides = 3 + Math.floor(bodyRng() * 30);
  same(`memberCylinder ${i}`, () => memberCylinder(a, b, wd, sides), 414, [a, b, wd, sides]);
  const corners = Array.from({ length: Math.floor(bodyRng() * 6) }, vec3);
  same(`sheetFaces ${i}`, () => sheetFaces(corners), 415, [corners]);
  const p = pt();
  same(`turn ${i}`, () => turn(p, tn), 416, [p, tn]);
  bodyCases += 10;
}
console.log(`bodies: ${bodyCases} made-up cases`);
check(firstDiff === "", `bodies: the module gives the TypeScript's faces and points to the bit${firstDiff ? ` (${firstDiff})` : ""}`);

// The element outlines of the public projects (readConstruction's plan polygons: contours and their arcs, as building.ts
// feeds them to contourWithArcs, cleanRing, keyhole and prismFaces), projects under 20 MB.
let polygonCount = 0;
let arcCount = 0;
function polygonsIn(v: unknown, out: { contours: Pt2[][]; arcs: { contour: number; edge: number; angle: number }[] }[], seen: Set<unknown>): void {
  if (!v || typeof v !== "object" || seen.has(v)) return;
  seen.add(v);
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.contours) && Array.isArray(o.arcs)) {
    out.push(o as never);
    return;
  }
  for (const x of Array.isArray(v) ? v : Object.values(o)) polygonsIn(x, out, seen);
}
const allPolys: { contours: Pt2[][]; arcs: { contour: number; edge: number; angle: number }[] }[] = [];
for (const pr of projects.filter((p) => p.size < 20 * 1024 * 1024)) {
  const construction = readConstruction(objectsInFile(new Uint8Array(readFileSync(pr.path)), null));
  const polys: { contours: Pt2[][]; arcs: { contour: number; edge: number; angle: number }[] }[] = [];
  polygonsIn(construction, polys, new Set());
  allPolys.push(...polys);
  for (const poly of polys) {
    polygonCount++;
    const first = poly.contours[0] ?? [];
    for (const [c, contour] of poly.contours.entries()) {
      const arcs = poly.arcs.filter((a) => a.contour === c).map((a): [number, number] => [a.edge, a.angle]);
      arcCount += arcs.length;
      same(`element contour ${c}: contourWithArcs`, () => contourWithArcs(contour, new Map(arcs)), 402, [contour, arcs]);
      same(`element contour ${c}: cleanRing`, () => cleanRing(contour), 404, [contour]);
      same(`element contour ${c}: area2`, () => area2(contour), 403, [contour]);
    }
    const rest = poly.contours.slice(1);
    same("element: keyhole", () => keyhole(first, rest), 405, [first, rest]);
    same("element: prismFaces", () => prismFaces(first, rest, planeFn([0, 0, 0]), planeFn([0, 0, 2800])), 406, [first, rest, [0, 0, 0], [0, 0, 2800]]);
  }
}
console.log(`element outlines: ${polygonCount} polygons with ${arcCount} arcs; ${compared} compared so far, ${nonEmpty} with output`);

// Timing of the bodies' outline work (contourWithArcs, keyhole, prismFaces) over the element outlines of the public
// projects under 20 MB (the ones read above), warm, 20 rounds: the TypeScript against the module (copy in and out included).
if (allPolys.length) {
  const polys = allPolys;
  const pairsOf = (poly: (typeof polys)[number], c: number): [number, number][] => poly.arcs.filter((a) => a.contour === c).map((a): [number, number] => [a.edge, a.angle]);
  const tsWork = (): number => {
    let n = 0;
    for (const poly of polys) {
      for (const [c, contour] of poly.contours.entries()) n += contourWithArcs(contour, new Map(pairsOf(poly, c))).length;
      n += keyhole(poly.contours[0] ?? [], poly.contours.slice(1)).length;
      n += prismFaces(poly.contours[0] ?? [], poly.contours.slice(1), planeFn([0, 0, 0]), planeFn([0, 0, 2800])).length;
    }
    return n;
  };
  const wasmWork = (): number => {
    let n = 0;
    for (const poly of polys) {
      for (const [c, contour] of poly.contours.entries()) n += (wasm.strict(402, [contour, pairsOf(poly, c)]) as unknown[]).length;
      n += (wasm.strict(405, [poly.contours[0] ?? [], poly.contours.slice(1)]) as unknown[]).length;
      n += (wasm.strict(406, [poly.contours[0] ?? [], poly.contours.slice(1), [0, 0, 0], [0, 0, 2800]]) as unknown[]).length;
    }
    return n;
  };
  const timeIt = (label: string, f: () => number): number => {
    f(); // warm
    const t0 = performance.now();
    let n = 0;
    for (let round = 0; round < 20; round++) n = f();
    const ms = (performance.now() - t0) / 20;
    console.log(`  bodies outline work ${label}: ${ms.toFixed(2)} ms a round for ${polys.length} polygons (${n} points and faces)`);
    return ms;
  };
  const tsMs = timeIt("TypeScript", tsWork);
  const wasmMs = timeIt("module", wasmWork);
  console.log(`  module ${(tsMs / wasmMs).toFixed(2)}x the TypeScript's speed`);
}
check(firstDiff === "", `element outlines: the module gives the TypeScript's contours and faces to the bit${firstDiff ? ` (${firstDiff})` : ""}`);

// ---- timing: readPard over every part of the largest public project ----------------------------

if (largest.path) {
  const objects = objectsInFile(new Uint8Array(readFileSync(largest.path)), null);
  const files = readLibraryFiles(objects).files.filter((f) => f.gsm).map((f) => f.bytes);
  const timeIt = (label: string, f: (b: Uint8Array) => unknown): number => {
    for (const b of files) f(b.slice()); // warm
    const t0 = performance.now();
    for (const b of files) f(b.slice());
    const ms = performance.now() - t0;
    console.log(`  ${label}: ${ms.toFixed(1)} ms for ${files.length} part files (${largest.path.split("/").pop()})`);
    return ms;
  };
  const tsMs = timeIt("readPard TypeScript", (b) => readPard(b));
  const wasmMs = timeIt("readPard module", (b) => wasm.strict(400, b));
  console.log(`  module ${(tsMs / wasmMs).toFixed(2)}x the TypeScript's speed`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
