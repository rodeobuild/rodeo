// Checks archicad.wasm's pieces between the reader and GDL (the Rust in ../rust: host_inputs.rs, pard.rs, and the
// rest of slice G1 as it lands) against the TypeScript, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadHostInputsWasm.check.ts </dev/null
// Every library part file of the public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/
// pln and plan, recursively; never committed) through readPard (op 400), and seeded made-up part files: the PARD section
// of each part cut short (the directory's length), its count, its records' type codes, flags, dims and data pointers
// changed, and bytes flipped. Times readPard on the largest public project, warm, copy in and out included.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { componentAngle, componentGlobals, unusedStairSlot } from "./componentGlobals.ts";
import { flightStringerBodies, stairPartAngle, stairPartBodies } from "./stairParts.ts";
import type { Railing, Stair } from "./structure.ts";
import { builtinComponent, onUprightSegment, panelShare, railingGlobals, railingLine, railingPartHeight, staleRailProfile } from "./railingGlobals.ts";
import { railingPartBodies } from "./railingParts.ts";
import { readPard } from "./pard.ts";
import { arcBetween, area2, boxFaces, cleanRing, contourWithArcs, flatPrism, keyhole, memberBox, memberCylinder, memberSection, prismFaces, reverseFace, sheetFaces, terrainFaces, turn, unit } from "./bodies.ts";
import { readGsm, readLibraryFiles, type PlacedObject } from "./libparts.ts";
import { readConstruction } from "./construction.ts";
import { readArchicad, type ArchicadRead } from "./read.ts";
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

// ---- componentGlobals.ts (ops 420 to 422): the stairs of the public projects, and made-up stairs ------

/**
 * The fields componentGlobals, componentAngle and unusedStairSlot read, as the probe's input (plain data, compact: a
 * point list is x, y pairs in one number list, a position is [x, y, z], an owner is [kind, guid]).
 */
function stairPick(s: Stair): unknown {
  const pl = s.placement;
  return {
    placement: pl ? { origin: [pl.origin.x, pl.origin.y, pl.origin.z], matrix: [...pl.matrix] } : null,
    stepLines: s.stepLines.flatMap((l) => [l.a.x, l.a.y, l.b.x, l.b.y]),
    treads: [...s.treads],
    risers: [...s.risers],
    structures: [...s.structures],
    stringers: s.stringers,
    treadOutlines: s.treadOutlines?.map((o) => (o ? o.flatMap((p) => [p.x, p.y]) : null)),
    treadThickness: { ...s.treadThickness },
    riserThickness: { ...s.riserThickness },
    riserSlant: { ...s.riserSlant },
  };
}

function placedPick(o: PlacedObject): unknown {
  return {
    owner: o.owner ? [o.owner.kind, o.owner.guid] : null,
    pos: [o.position.x, o.position.y, o.position.z],
    angle: o.angle,
  };
}

/**
 * The probe's input for a read: its stairs, the placed parts a stair function reads (the stair parts: the others are
 * never looked at), and the parts to ask about (every placed part when `all`, else the stair parts).
 */
function stairInput(arch: ArchicadRead, all = true): unknown {
  const objects = (all ? arch.libparts.objects : arch.libparts.objects.filter((o) => o.owner?.kind === "stair part")).map(placedPick);
  return { read: { stairs: arch.structure.stairs.map(stairPick), objects }, parts: objects.map((_, i) => i) };
}

/** The TypeScript's answers for the parts of a read (all of them, or the stair parts), in the probe's shape (a Map as its [key, value] pairs). */
function stairTs(arch: ArchicadRead, op: 420 | 421 | 422, all = true): () => unknown[] {
  return () =>
    (all ? arch.libparts.objects : arch.libparts.objects.filter((o) => o.owner?.kind === "stair part")).map((p) => {
      if (op === 420) {
        const g = componentGlobals(arch, p);
        return g ? [...g.entries()] : null;
      }
      if (op === 421) return componentAngle(arch, p);
      return unusedStairSlot(arch, p);
    });
}

/** Every op for one read: the globals, the angles and the slots, each compared to the bit. */
function stairSame(label: string, arch: ArchicadRead): void {
  const input = stairInput(arch);
  same(`${label}: componentGlobals`, stairTs(arch, 420), 420, input);
  same(`${label}: componentAngle`, stairTs(arch, 421), 421, input);
  same(`${label}: unusedStairSlot`, stairTs(arch, 422), 422, input);
  const bodies = bodyInput(arch);
  for (const b of bodyTs(arch, 423)()) if ((b as unknown[]).length) bodiesWithOutput++;
  for (const b of bodyTs(arch, 419)()) if ((b as unknown[]).length) stringersWithOutput++;
  same(`${label}: flightStringerBodies`, bodyTs(arch, 419), 419, bodies);
  same(`${label}: stairPartBodies`, bodyTs(arch, 423), 423, bodies);
  same(`${label}: stairPartAngle`, bodyTs(arch, 424), 424, input);
}

/** The parameters stairParts.ts looks up by name (param(part, name)): the only ones its bodies read. */
const BODY_PARAMS = ["structurebmat", "ac_stairstructurewidth", "ac_stairstructurethickness", "wbeamtop", "matbeamleft", "bmatbeam"];

/**
 * A placed part as stairParts.ts reads it: its library part's file and subtype, and the parameters it looks up, as
 * numbers (or null). The others are never read, so they are left out (the first match by name is kept).
 */
function placedBodyPick(o: PlacedObject): unknown {
  return {
    ...(placedPick(o) as object),
    lib: o.libPart ? { fileName: o.libPart.fileName, subtype: o.libPart.subtype } : null,
    params: o.params
      .filter((p) => BODY_PARAMS.includes(p.name.toLowerCase()))
      .map((p) => [p.name, typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null]),
  };
}

/** The probe's input for stairParts.ts (423, 424): the stairs, the stair parts (or every part), and the building materials. */
function bodyInput(arch: ArchicadRead, all = true): unknown {
  const objects = (all ? arch.libparts.objects : arch.libparts.objects.filter((o) => o.owner?.kind === "stair part")).map(placedBodyPick);
  return {
    read: {
      stairs: arch.structure.stairs.map(stairPick),
      objects,
      materials: arch.attributes.buildingMaterials.map((b) => [b.index, b.surface]),
    },
    parts: objects.map((_, i) => i),
  };
}

/** The TypeScript's stairPartBodies (423) or stairPartAngle (424) for the parts `bodyInput` asks about. */
function bodyTs(arch: ArchicadRead, op: 419 | 423 | 424, all = true): () => unknown[] {
  return () =>
    (all ? arch.libparts.objects : arch.libparts.objects.filter((o) => o.owner?.kind === "stair part")).map((p) =>
      op === 419 ? flightStringerBodies(arch, p) : op === 423 ? stairPartBodies(arch, p) : stairPartAngle(arch, p),
    );
}

/** An ArchicadRead for a file's path, its objects read as the reader reads them (an async range reader). */
async function readProject(path: string): Promise<ArchicadRead> {
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  try {
    const at = async (off: number, len: number): Promise<Uint8Array> => {
      const b = Buffer.alloc(len);
      readSync(fd, b, 0, len, off);
      return new Uint8Array(b.buffer, b.byteOffset, len);
    };
    return await readArchicad(at, size);
  } finally {
    closeSync(fd);
  }
}

const STAIR_FILES = [
  ...projects.map((p) => p.path),
  join(homedir(), "Desktop/openvwx-scratch/osarch-1205/archicad-files/runs/02_Grow/02_Grow.pla"),
  join(homedir(), "Desktop/openvwx-scratch/osarch-1205/archicad-files/dl/graphisoft/hillside_ac27.pla"),
].filter((p, i, all) => all.indexOf(p) === i && existsSync(p));
let bodiesWithOutput = 0;
let stringersWithOutput = 0;
let stairSampleFiles = 0;
let stairSampleParts = 0;
let stairLargest = { path: "", size: 0 };
const stairTiming: { path: string; read: ArchicadRead }[] = [];
for (const path of STAIR_FILES) {
  const arch = await readProject(path);
  const stairs = arch.structure.stairs.length;
  const railings = arch.structure.railings?.length ?? 0;
  if (!stairs && !railings) continue;
  stairSampleFiles++;
  stairSampleParts += arch.libparts.objects.filter((o) => o.owner?.kind === "stair part").length;
  const size = statSync(path).size;
  if (size > stairLargest.size) stairLargest = { path, size };
  console.log(`  ${path.split("/").pop()}: ${stairs} stairs, ${railings} railings`);
  stairSame(path.split("/").pop() ?? path, arch);
  stairTiming.push({ path, read: arch });
}
check(stairSampleFiles > 0, `public projects with stairs read (${stairSampleFiles})`);
console.log(`  stair parts in the public projects: ${stairSampleParts}`);

// made-up stairs: 0, 1, 2, 7, 40 and 500 risers, and weird ones (zero, negative and NaN widths and heights, infinities,
// a missing placement, a turned frame with a short matrix, outlines that are null or short, records without the GUID,
// and the GUIDs "constructor" and "toString" on parts with no record entry)
const stairRng = rng(0x51a1);
const pickOf = <T,>(xs: readonly T[]): T => xs[Math.floor(stairRng() * xs.length)];
const WEIRD = [0, -0, NaN, Infinity, -Infinity, 1e-9, -1e-9, 1e300, -1, 0.5, 0.02];
const val = (weird: boolean, base: number): number => (weird && stairRng() < 0.2 ? pickOf(WEIRD) : base);

function madeRead(seq: number, n: number, weird: boolean): ArchicadRead {
  const theta = weird && stairRng() < 0.3 ? pickOf(WEIRD) : stairRng() * 6.283;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const origin = { x: val(weird, 10), y: val(weird, 5), z: val(weird, 0) };
  const hasPlacement = !(weird && stairRng() < 0.1);
  const matrix = weird && stairRng() < 0.1 ? [c, s] : [c, s, 0, -s, c, 0, 0, 0, 1];
  const toPlan = (p: { x: number; y: number }) => ({
    x: origin.x + matrix[0] * p.x + matrix[3] * p.y,
    y: origin.y + matrix[1] * p.x + matrix[4] * p.y,
  });
  const stepLines = Array.from({ length: n }, (_, k) => {
    const w = val(weird, 1 + 0.1 * (k % 3));
    const y = 0.25 * k + (weird && stairRng() < 0.1 ? 0.7 : 0);
    return { a: { x: -w / 2, y }, b: { x: w / 2, y } };
  });
  const mid = (k: number) => ({ x: (stepLines[k].a.x + stepLines[k].b.x) / 2, y: stepLines[k].a.y });
  const treadGuids = stepLines.map((_, k) => (weird && k === 0 ? "constructor" : `t${seq}.${k}`));
  const riserGuids = stepLines.map((_, k) => (weird && k === 1 ? "toString" : `r${seq}.${k}`));
  const structures = [`s${seq}.0`, `s${seq}.1`];
  const parts: PlacedObject[] = [];
  /** A placed part of the given owner (kind and GUID; a null owner when `owner` is null). */
  // a part's library part: by its GUID's second letter (t, r, s: tread, riser, stringer), with the subtype sometimes
  // left out so the name decides; and its parameters, some missing, one text
  const libOf = (guid: string) => {
    if (weird && stairRng() < 0.1) return null;
    const k = guid[1];
    if (k === "t") return { fileName: "Stair Tread AC.gsm", subtype: stairRng() < 0.7 ? "67D5BED0-B0D1-4A6B-8B1A-F96539D4715D" : "" };
    if (k === "r") return { fileName: "Riser.gsm", subtype: stairRng() < 0.5 ? "0E7556FF-E931-4E29-A31B-0FF0DFA71CDF" : "" };
    if (k === "s") return { fileName: "Beam stringer.gsm", subtype: "" };
    return { fileName: "Other.gsm", subtype: "" };
  };
  const paramsOf = () =>
    [
      { name: "structureBMat", value: val(weird, 1) },
      { name: "ac_stairStructureWidth", value: val(weird, 0.1) },
      { name: "ac_stairStructureThickness", value: val(weird, 0.2) },
      { name: "wBeamTop", value: val(weird, 0.05) },
      { name: "matBeamLeft", value: stairRng() < 0.5 ? val(weird, 2) : "text" },
      { name: "bmatBeam", value: val(weird, 2) },
      { name: "STRUCTUREBMAT", value: 3 },
    ].filter(() => stairRng() < 0.85);
  const part = (guid: string, owner: { kind: string; guid: string } | null, x: number, y: number, z: number, angle: number): PlacedObject =>
    ({ guid, floor: null, layer: 0, id: "", libPart: libOf(guid), params: paramsOf(), group: null, database: null, position: { x, y, z }, angle, mirrored: false, a: 1, b: 1, height: 1, owner }) as unknown as PlacedObject;
  const stairPart = (guid: string) => ({ kind: "stair part", guid });
  stepLines.forEach((_, k) => {
    const p = toPlan(mid(k));
    const onLine = !(weird && k % 7 === 6);
    const at = onLine ? p : { x: 0, y: 0 };
    parts.push(part(`p${treadGuids[k]}`, stairPart(treadGuids[k]), at.x, at.y, val(weird, 0.17 * k), val(weird, 0.3 * k)));
    const q = toPlan({ x: mid(k).x + 0.02, y: mid(k).y });
    parts.push(part(`p${riserGuids[k]}`, stairPart(riserGuids[k]), q.x, q.y, val(weird, 0.17 * k + 0.17), val(weird, 0.3 * k)));
  });
  for (const g of structures) {
    const q = toPlan({ x: val(weird, -0.4), y: val(weird, 0.1) });
    parts.push(part(`p${g}`, stairPart(g), q.x, q.y, val(weird, 0.1), val(weird, Math.PI / 2)));
  }
  parts.push(part("pa", { kind: "rail", guid: "x" }, 1, 1, 0, 0));
  parts.push(part("pb", null, 0, 0, 0, 0));
  const outlines = stepLines.map((l, k) =>
    k + 1 < n && !(weird && k % 4 === 3) ? [l.a, l.b, stepLines[k + 1].b, stepLines[k + 1].a].map((p) => ({ x: p.x, y: p.y })) : null,
  );
  const stair = {
    guid: `S${seq}`,
    placement: hasPlacement ? { origin, matrix } : null,
    stepLines,
    treads: treadGuids,
    risers: riserGuids,
    structures,
    // the first stringer is a straight flight's from its first tread to its last, cut in every way (STRINGER_CUT)
    ...(n > 1
      ? {
          stringers: {
            [structures[0]]: {
              side: seq % 2 ? 1 : -1,
              from: { x: -0.5, y: -0.3 * (seq % 3) },
              to: { x: -0.5, y: 0.25 * n },
              first: treadGuids[0],
              last: treadGuids[n - 1],
              thickness: val(weird, 0.2),
              width: val(weird, 0.05),
              offset: 0.02 * (seq % 2),
              start: [0, 1, 6, 12][seq % 4],
              end: [4, 0, 1, 7][(seq >> 1) % 4],
              drop: 0.1 * (seq % 2),
            },
          },
        }
      : {}),
    ...(stairRng() < 0.5 ? {} : { treadOutlines: outlines }),
    treadThickness: Object.fromEntries(treadGuids.filter((_, k) => k % 2 === 0).map((g) => [g, 0.05])),
    riserThickness: Object.fromEntries(riserGuids.filter((_, k) => k % 3 === 0).map((g) => [g, 0.01])),
    riserSlant: Object.fromEntries(riserGuids.filter((_, k) => k % 2 === 1).map((g) => [g, val(weird, Math.PI / 2 + 0.2)])),
  };
  // two materials share an index: the first is the one read (buildingMaterials.find)
  const buildingMaterials = [
    { index: 1, surface: 3 },
    { index: 2, surface: 7 },
    { index: 1, surface: 9 },
    { index: 4, surface: undefined },
    { index: weird ? NaN : 5, surface: 11 },
  ];
  return { structure: { stairs: [stair] }, libparts: { objects: parts }, attributes: { buildingMaterials } } as unknown as ArchicadRead;
}

const madeCases: [number, boolean][] = [[0, false], [1, false], [2, false], [7, false], [40, false], [500, false], [0, true], [1, true], [2, true], [7, true], [40, true]];
madeCases.forEach(([n, weird], i) => stairSame(`made-up ${n} risers${weird ? " (weird)" : ""} #${i}`, madeRead(i + 1, n, weird)));
// two stairs on one read, and a part whose stair has no placement
{
  const a = madeRead(91, 3, true);
  const b = madeRead(92, 4, false);
  const two = { structure: { stairs: [...a.structure.stairs, ...b.structure.stairs] }, libparts: { objects: [...a.libparts.objects, ...b.libparts.objects] }, attributes: a.attributes } as unknown as ArchicadRead;
  stairSame("two stairs on one read", two);
}

// the validation: a missing object field the TypeScript reads throws there, and the module hands the call over
{
  // a step line with only its a end: two numbers too few for a line of four
  const input = stairInput(madeRead(93, 2, false)) as { read: { stairs: { stepLines: number[] }[] } };
  input.read.stairs[0].stepLines.push(0, 0);
  let handedBad = false;
  try {
    wasm.strict(420, input);
  } catch (e) {
    handedBad = e instanceof HandedToTypeScript;
  }
  check(handedBad, "a stair with a step line missing its b end is handed to the TypeScript (which throws there)");
}

const stairDiffs = firstDiff;
check(stairDiffs === "", `componentGlobals, componentAngle, unusedStairSlot, stairPartBodies and stairPartAngle: the module gives the TypeScript's answers to the bit${stairDiffs ? ` (${stairDiffs})` : ""}`);
check(bodiesWithOutput > 0, `stair parts with bodies (the samples and the made-up stairs): ${bodiesWithOutput}`);
check(stringersWithOutput > 0, `flight stringers with bodies (the samples and the made-up stairs): ${stringersWithOutput}`);
console.log(`  compared ${compared} so far (handed over to TypeScript: ${handedOver})`);

// the stair timing: the largest project with stairs, the TypeScript and the module, warm, the copy in and out included
if (stairLargest.path) {
  const largestRead = stairTiming.find((t) => t.path === stairLargest.path)!.read;
  const input = stairInput(largestRead, false);
  const bodies = bodyInput(largestRead, false);
  // each op on the stair parts alone, the module's time including the copy in and out (the input is copied per call)
  const ops: { name: string; op: 420 | 421 | 422 | 423 | 424; ts: () => unknown[]; arg: unknown }[] = [
    { name: "componentGlobals", op: 420, ts: stairTs(largestRead, 420, false), arg: input },
    { name: "componentAngle", op: 421, ts: stairTs(largestRead, 421, false), arg: input },
    { name: "unusedStairSlot", op: 422, ts: stairTs(largestRead, 422, false), arg: input },
    { name: "stairPartBodies", op: 423, ts: bodyTs(largestRead, 423, false), arg: bodies },
    { name: "stairPartAngle", op: 424, ts: bodyTs(largestRead, 424, false), arg: input },
  ];
  // the mean of 40 runs (each call is a few milliseconds at most, so one run is mostly timer and GC noise)
  const mean = (f: () => unknown): number => {
    const t = performance.now();
    for (let i = 0; i < 40; i++) f();
    return (performance.now() - t) / 40;
  };
  let tsTotal = 0;
  let wasmTotal = 0;
  const parts: string[] = [];
  for (const o of ops) {
    o.ts();
    wasm.strict(o.op, o.arg);
    const t = mean(o.ts);
    const w = mean(() => wasm.strict(o.op, o.arg));
    tsTotal += t;
    wasmTotal += w;
    parts.push(`${o.name} TypeScript ${t.toFixed(2)} ms, module ${w.toFixed(2)} ms`);
  }
  for (const p of parts) console.log(`  ${p}`);
  console.log(`  ${stairLargest.path.split("/").pop()}: ${largestRead.libparts.objects.filter((o) => o.owner?.kind === "stair part").length} stair parts, ${largestRead.structure.stairs.length} stairs; all five: TypeScript ${tsTotal.toFixed(1)} ms, module ${wasmTotal.toFixed(1)} ms = ${(tsTotal / wasmTotal).toFixed(2)}x`);
}

// ---- railings: railingGlobals, builtinComponent, railingPartBodies, railingLine, the flags and panelShare (ops 425-430)

const RAIL_KINDS = new Set(["rail", "railing post", "railing panel", "baluster", "rail end", "railing connection", "railing finish", "curtain wall panel"]);
/** The parameters the railing functions look up by name (every bmat… too): the others are never read. */
const RAIL_PARAMS = new Set(["ac_railwidth", "ac_railheight", "iprofile", "ac_railprofileid", "ac_postwidth", "ac_postthickness", "zzyzx", "ac_panelthickness", "ac_railendwidth", "ac_railendheight"]);
/** The placed parts the railing functions look at: those of a railing kind (their siblings and panels are of those kinds too). */
function railObjects(arch: ArchicadRead): PlacedObject[] {
  return arch.libparts.objects.filter((o) => o.owner !== null && o.owner !== undefined && RAIL_KINDS.has(o.owner.kind));
}

/** A railing as the probe reads it: its nodes, its segments' heights and raises, and its per-GUID records. */
function railPick(r: Railing): unknown {
  return {
    placed: r.placement !== null && r.placement !== undefined,
    nodes: r.nodes.map((n) => (n ? [n.x, n.y, n.z] : null)),
    componentSegment: { ...r.componentSegment },
    nodeParts: { ...(r.nodeParts ?? {}) },
    partRails: { ...(r.partRails ?? {}) },
    parts: { ...r.parts },
    segmentHeights: r.segmentHeights ? [...r.segmentHeights] : [],
    segmentRaises: r.segmentRaises ? [...r.segmentRaises] : [],
    railHeights: { ...(r.railHeights ?? {}) },
  };
}

/** A placed part as the railing functions read it: owner, position, angle, library file and every parameter as a number or null. */
function railObjectPick(o: PlacedObject): unknown {
  return {
    ...(placedPick(o) as object),
    lib: o.libPart ? { fileName: o.libPart.fileName, subtype: o.libPart.subtype } : null,
    params: o.params
      .filter((p) => RAIL_PARAMS.has(p.name.toLowerCase()) || /^bmat/i.test(p.name))
      .map((p) => [p.name, typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null]),
  };
}

/** The whole read for the railing ops: railings, every placed part, the curtain walls' panels and the materials. */
function railRead(arch: ArchicadRead): unknown {
  return {
    railings: (arch.structure.railings ?? []).map(railPick),
    objects: railObjects(arch).map(railObjectPick),
    curtainWalls: (arch.structure.curtainWalls ?? []).map((w) => w.panels.map((p) => ({ guid: p.guid, polygon: p.polygon ? p.polygon.map((q) => [q.x, q.y, q.z]) : null }))),
    materials: (arch.attributes.buildingMaterials ?? []).map((b) => [b.index, b.surface]),
  };
}

/** The indices of the railing parts (and the curtain walls' panels) in the read: the parts the railing ops are asked about. */
function railIndices(arch: ArchicadRead): number[] {
  return railObjects(arch).map((_, i) => i);
}

/** The railing ops' queries: each part asked at its own place and at a point 0.3 m along and 0.2 m back. */
function lineQueries(arch: ArchicadRead, idx: number[]): unknown[] {
  return idx.flatMap((i) => {
    const p = railObjects(arch)[i];
    return [
      { part: i, x: p.position.x, y: p.position.y },
      { part: i, x: p.position.x + 0.3, y: p.position.y - 0.2 },
    ];
  });
}

/** The panel-share queries: each railing panel with its segment's panels and its segment's two nodes (when the file gives both). */
function shareQueries(arch: ArchicadRead): unknown[] {
  const out: unknown[] = [];
  const objects = railObjects(arch);
  objects.forEach((p, i) => {
    if (p.owner?.kind !== "railing panel") return;
    for (const r of arch.structure.railings ?? []) {
      const k = Object.hasOwn(r.componentSegment, p.owner.guid) ? r.componentSegment[p.owner.guid] : undefined;
      if (k === undefined) continue;
      const a = r.nodes[k];
      const b = r.nodes[k + 1];
      if (!a || !b) continue;
      const all = objects.flatMap((q, j) => (q.owner?.kind === "railing panel" && Object.hasOwn(r.componentSegment, q.owner.guid) && r.componentSegment[q.owner.guid] === k ? [j] : []));
      out.push({ part: i, all, a: [a.x, a.y], b: [b.x, b.y] });
      return;
    }
  });
  return out;
}

/** The TypeScript's answers for each railing op over the same inputs. */
function railTs(arch: ArchicadRead, op: 425 | 426 | 427 | 429 | 428 | 430, idx: number[], queries: unknown[]): () => unknown[] {
  return () => {
    const objects = railObjects(arch);
    const parts = idx.map((i) => objects[i]);
    if (op === 425) return parts.map((p) => {
      const g = railingGlobals(arch, p);
      return g ? [...g.entries()] : null;
    });
    if (op === 426) return parts.map((p) => builtinComponent(arch, p));
    if (op === 427) return parts.map((p) => railingPartBodies(arch, p));
    if (op === 429) return parts.map((p) => [onUprightSegment(arch, p), staleRailProfile(p), railingPartHeight(arch, p)]);
    if (op === 428) return (queries as { part: number; x: number; y: number }[]).map((q) => railingLine(arch, objects[q.part])?.(q.x, q.y) ?? null);
    return (queries as { part: number; all: number[]; a: number[]; b: number[] }[]).map((q) =>
      panelShare(objects[q.part], q.all.map((j) => objects[j]), { x: q.a[0], y: q.a[1], z: 0 }, { x: q.b[0], y: q.b[1], z: 0 }),
    );
  };
}

/** Every railing op for one read, each compared to the bit. */
function railSame(label: string, arch: ArchicadRead): void {
  const read = railRead(arch);
  const idx = railIndices(arch);
  const lines = lineQueries(arch, idx);
  const shares = shareQueries(arch);
  same(`${label}: railingGlobals`, railTs(arch, 425, idx, []), 425, { read, parts: idx });
  same(`${label}: builtinComponent`, railTs(arch, 426, idx, []), 426, { read, parts: idx });
  same(`${label}: railingPartBodies`, railTs(arch, 427, idx, []), 427, { read, parts: idx });
  same(`${label}: railingPartHeight and the flags`, railTs(arch, 429, idx, []), 429, { read, parts: idx });
  same(`${label}: railingLine`, railTs(arch, 428, idx, lines), 428, { read, queries: lines });
  same(`${label}: panelShare`, railTs(arch, 430, idx, shares), 430, { read, queries: shares });
}

/** A made-up railing: nodes (one attached, so it has no point), a rail with a stale profile, posts at the origin and
 *  placed, panels at the origin and placed, a rail end owned by a node and one that is not, a connection, a finish, a
 *  curtain-wall panel, a part whose GUID is "constructor" (no record entry), and materials with a repeated index. */
function madeRail(weird: boolean): ArchicadRead {
  const num = (base: number): number => (weird && stairRng() < 0.2 ? pickOf(WEIRD) : base);
  const railing = {
    placement: weird && stairRng() < 0.2 ? null : { origin: { x: 0, y: 0, z: 1.78 }, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
    nodes: [{ x: 0, y: 0, z: 0.025 }, { x: 3, y: 0, z: num(0.1) }, { x: 3, y: 2, z: 0.2 }, null],
    segments: ["s0", "s1", "s2"],
    parts: { Rail: ["R-rail0", "R-rail1"], Post: ["R-post0", "R-post1"], Panel: ["R-panel0", "R-panel1"], Other: ["R-end0", "R-end1", "R-conn0", "R-fin0", "constructor"] },
    componentSegment: { "R-rail0": 0, "R-rail1": 1, "R-post0": 0, "R-post1": 1, "R-panel0": 0, "R-panel1": 0, "R-end0": 0, "R-fin0": 0, "R-end1": 1 },
    nodeParts: { "R-end1": 2, "R-conn0": 1, "R-fin0": 0 },
    partRails: { "R-end1": "R-rail1", "R-fin0": "R-rail0", "R-conn0": "" },
    segmentHeights: weird ? [1.1, null, NaN] : [1.1, 1.0, null],
    segmentRaises: weird ? [0.1, NaN, 0] : [0, 0.15, 0],
    railHeights: { "R-rail0": 0.95, "R-rail1": num(1.05) },
  } as unknown as Railing;
  const mkPart = (guid: string, kind: string, fileName: string, x: number, y: number, angle: number, params: [string, number][]): PlacedObject =>
    ({
      guid: `P-${guid}`,
      floor: null,
      layer: 0,
      id: "",
      libPart: { fileName, subtype: "" },
      params: params.map(([name, value]) => ({ name, value })),
      group: null,
      database: null,
      position: { x, y, z: 0 },
      angle,
      mirrored: false,
      a: 1,
      b: 1,
      height: 1,
      owner: { kind, guid },
    }) as unknown as PlacedObject;
  const objects: PlacedObject[] = [
    mkPart("rail0", "rail", "Rail 27.gsm", 0, 0, 0, [["ac_railWidth", num(0.05)], ["ac_railHeight", num(0.04)], ["iProfile", weird ? 2 : 1], ["ac_railProfileID", weird ? -Infinity : 3], ["bmatRail", 4]]),
    mkPart("rail1", "rail", "Rail 27.gsm", 0, 0, 0.3, [["ac_railWidth", num(0.06)], ["ac_railProfileID", 1], ["bmatRail", 2]]),
    mkPart("post0", "railing post", "Railing Post 27.gsm", 0, 0, 0, [["ac_postWidth", num(0.04)], ["ac_postThickness", num(0.03)], ["iProfile", 2], ["bmatPost", 7]]),
    mkPart("post1", "railing post", "Railing Post 27.gsm", 1.5, 0, 0.2, [["ac_postThickness", num(0.05)], ["ZZYZX", 1.2]]),
    mkPart("panel0", "railing panel", "Panel 27.gsm", 0, 0, 0, [["ac_panelThickness", num(0.02)], ["bmatPanel", 9]]),
    mkPart("panel1", "railing panel", "Panel 27.gsm", 2, 0.2, 0, [["ac_panelThickness", num(0.03)]]),
    mkPart("end0", "rail end", "Rail End 27.gsm", 3.02, 0.01, 0, [["ac_railWidth", num(0.05)], ["ac_railHeight", num(0.04)], ["bmatRail", 4]]),
    mkPart("end1", "rail end", "Rail End 27.gsm", 3, 2, 0.5, [["ac_railWidth", num(0.05)], ["ac_railHeight", 0.04]]),
    mkPart("conn0", "railing connection", "Connection 27.gsm", 3, 0.5, 0, [["ac_railWidth", num(0.05)], ["iProfile", 2]]),
    mkPart("fin0", "railing finish", "Finish 27.gsm", 0, 0, 0, [["ac_railendWidth", num(0.03)], ["ac_railendHeight", num(0.02)], ["bmatRail", 4]]),
    mkPart("constructor", "rail", "Rail 27.gsm", 0, 0, 0, [["ac_railWidth", 0.05]]),
    mkPart("cw0", "curtain wall panel", "CW Panel.gsm", 0, 0, 0, []),
  ];
  const curtainWalls = [{ panels: [{ guid: "P-cw0", polygon: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 2, z: num(0.5) }] }] }];
  const buildingMaterials = [
    { index: 4, surface: 11 },
    { index: 2, surface: 3 },
    { index: 4, surface: 12 },
    { index: 7, surface: undefined },
    { index: 9, surface: 15 },
  ];
  return { structure: { stairs: [], railings: [railing], curtainWalls }, libparts: { objects }, attributes: { buildingMaterials } } as unknown as ArchicadRead;
}

let railDiffsBefore = firstDiff;
firstDiff = "";
let railParts = 0;
const railReads: ArchicadRead[] = [];
let railRuns = 0;
for (const { path, read } of stairTiming) {
  if (!(read.structure.railings ?? []).length) continue;
  railParts += railIndices(read).length;
  railRuns++;
  railSame(path.split("/").pop() ?? path, read);
  railReads.push(read);
}
check(railRuns > 0, `public projects with railings read (${railRuns}, ${railParts} railing parts)`);
[madeRail(false), madeRail(false), madeRail(true), madeRail(true)].forEach((arch, i) => railSame(`made-up railing #${i + 1}`, arch));
const railDiffs = firstDiff;
firstDiff = railDiffsBefore;
check(railDiffs === "", `railingGlobals, builtinComponent, railingPartBodies, railingLine, the flags and panelShare: the module gives the TypeScript's answers to the bit${railDiffs ? ` (${railDiffs})` : ""}`);
// how much of the railing comparisons had output: the globals, the bodies, the built-in bodies, the lines and the shares
{
  let globals = 0, builtin = 0, bodies = 0, lines = 0, shares = 0;
  const reads = [...railReads, ...[madeRail(false), madeRail(false), madeRail(true), madeRail(true)]];
  for (const arch of reads) {
    const idx = railIndices(arch);
    for (const p of idx.map((i) => railObjects(arch)[i])) {
      if (railingGlobals(arch, p)) globals++;
      if (builtinComponent(arch, p)) builtin++;
      if (railingPartBodies(arch, p).length) bodies++;
    }
    for (const q of lineQueries(arch, idx) as { part: number; x: number; y: number }[]) if (railingLine(arch, railObjects(arch)[q.part])) lines++;
    shares += shareQueries(arch).length;
  }
  check(globals > 0 && builtin > 0 && bodies > 0 && lines > 0 && shares > 0, `railing outputs: globals ${globals}, built-in bodies ${builtin}, bodies ${bodies}, lines ${lines}, panel shares ${shares}`);
}

check(handedOver === 0, `railing ops: nothing handed to the TypeScript (${handedOver} so far)`);
// the railing timing: the largest public project with stairs or railings, each op over its railing parts, the module
// including the copy in and out (warm, the mean of 40 runs)
if (stairLargest.path) {
  const big = stairTiming.find((t) => t.path === stairLargest.path)!.read;
  const read = railRead(big);
  const idx = railIndices(big);
  const lines = lineQueries(big, idx);
  const shares = shareQueries(big);
  const ops: [string, number, () => unknown[], unknown][] = [
    ["railingGlobals", 425, railTs(big, 425, idx, []), { read, parts: idx }],
    ["builtinComponent", 426, railTs(big, 426, idx, []), { read, parts: idx }],
    ["railingPartBodies", 427, railTs(big, 427, idx, []), { read, parts: idx }],
    ["railingLine", 428, railTs(big, 428, idx, lines), { read, queries: lines }],
    ["onUpright/stale/height", 429, railTs(big, 429, idx, []), { read, parts: idx }],
    ["panelShare", 430, railTs(big, 430, idx, shares), { read, queries: shares }],
  ];
  const mean = (f: () => unknown): number => {
    const t = performance.now();
    for (let i = 0; i < 40; i++) f();
    return (performance.now() - t) / 40;
  };
  let tsTotal = 0;
  let wasmTotal = 0;
  for (const [name, op, ts, arg] of ops) {
    ts();
    wasm.strict(op, arg);
    const t = mean(ts);
    const w = mean(() => wasm.strict(op, arg));
    tsTotal += t;
    wasmTotal += w;
    console.log(`  ${name}: TypeScript ${t.toFixed(2)} ms, module ${w.toFixed(2)} ms`);
  }
  console.log(`  ${stairLargest.path.split("/").pop()}: ${idx.length} railing parts, ${big.structure.railings?.length ?? 0} railings; all six: TypeScript ${tsTotal.toFixed(1)} ms, module ${wasmTotal.toFixed(1)} ms = ${(tsTotal / wasmTotal).toFixed(2)}x`);
}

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
