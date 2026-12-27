// Checks archicad.wasm's drafting slice (the Rust in ../rust: drafting.rs, line_types.rs and image_colors.rs) against the
// TypeScript, to the bit (differ): operation 70 (readDrafting, which drafting.ts routes through the module: draftingFrom
// rebuilds the shared dimension points) and the probes 240 to 248 (frameOf, linksOf, dashesOfLineType, symbolStyleOf,
// symbolUnit, laySymbols, pathOf, imageFileKey, averageOf). Run from web/:
//   npx tsx packages/archicad/src/archicadDraftingWasm.check.ts </dev/null
// It reads the made-up project of drafting.check.ts (every element kind in layouts 25 to 29) as it is, and with each of its
// payloads cut short and bytes changed; the public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/
// version-samples/pln and plan, recursively; never committed) as they are, and on the projects under 20 MB with a sample of
// each drafting class cut and changed; the line types of the public projects and made-up ones through dashesOfLineType and
// symbolStyleOf, laySymbols on made-up paths and styles (NaN, infinities, zero-length segments, tiny budgets) and pathOf;
// picture names and averages. Then the routed readDrafting with the module and without it, and the timings.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { ATTRIBUTE_CLASSES, readAttributes, type ArchicadAttributes, type ArchicadLineType } from "./attributes.ts";
import {
  ARC,
  CAMERA,
  DIM,
  DIM_ELEM,
  DIM_ELEM_DERIVED,
  DRAFTING_CLASS_NAMES,
  DRAFTING_CLASSES,
  DRAFTING_LINKS as L,
  draftingFrom,
  frameOf,
  GROUP,
  HATCH,
  HOTSPOT,
  LABEL,
  LEV_DIM,
  LEV_DIM_DERIVED,
  LINE,
  linksOf,
  POLYLINE,
  readDrafting,
  readDraftingTs,
  ROOM,
  SPLINE,
  WORD,
  type Drafting,
} from "./drafting.ts";
import { dashesOfLineType } from "./lineTypes.ts";
import { laySymbols, pathOf, symbolStyleOf, symbolUnit, type SymbolStyle } from "./symbolLines.ts";
import { averageOf, imageFileKey } from "./imageColors.ts";
import { objectsInFile, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
function fail(what: string): void {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handedOver = 0;

/** A probe's output against the TypeScript's, to the bit: a trap or a thrown error counts as the module's error. */
function sameProbe(label: string, op: number, input: unknown, tsFn: () => unknown): void {
  compared++;
  const ts = outcome(tsFn);
  let rr: { value: unknown } | { error: string };
  try {
    const r = wasm.strict(op, input);
    if (r === NO_WASM) {
      handedOver++;
      return;
    }
    rr = { value: r };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    rr = { error: (e as Error).message };
  }
  const d = differ(rr, ts);
  if (d) fail(`${label} (op ${op}): ${d}`);
}

/** Drafting read whole: the TypeScript's against the module's (through draftingFrom), and the shared points too. */
let draftingCompared = 0;
function sameDrafting(label: string, objects: ObjectsByClass): void {
  draftingCompared++;
  compared++;
  const ts = outcome(() => readDraftingTs(objects));
  let raw: unknown;
  try {
    raw = wasm.strict(70, objectsFor(objects, DRAFTING_CLASSES));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    fail(`${label}: op 70 threw ${(e as Error).message}`);
    return;
  }
  if (raw === NO_WASM) {
    handedOver++;
    return;
  }
  const rust = outcome(() => draftingFrom(raw));
  const d = differ(rust, ts);
  if (d) {
    fail(`${label}: ${d}`);
    return;
  }
  if ("value" in ts && "value" in rust) {
    const s1 = sharing(ts.value as Drafting);
    const s2 = sharing(rust.value as Drafting);
    if (s1 !== s2) fail(`${label}: the shared dimension points differ`);
  }
}

/** Which dimension points and on-line points are one object, numbered in order of first use: the same pattern in both. */
function sharing(d: Drafting): string {
  const ids = new Map<object, number>();
  const id = (o: object): number => {
    if (!ids.has(o)) ids.set(o, ids.size);
    return ids.get(o)!;
  };
  const out: number[][] = [];
  for (const dim of d.dimensions) {
    const row: number[] = [];
    for (const p of dim.points) {
      row.push(id(p));
      row.push(p.onLine ? id(p.onLine) : -1);
    }
    out.push(row);
  }
  return JSON.stringify(out);
}

/** The objects of a class list as one object of each class, the databases kept so owners resolve. */
function withObject(objects: ObjectsByClass, cls: string, index: number, data: Uint8Array): Map<string, ArchicadObject[]> {
  const out = new Map<string, ArchicadObject[]>();
  for (const [c, list] of objects) out.set(c, c === cls ? list.map((o, i) => (i === index ? { guid: o.guid, data } : o)) : [...list]);
  return out;
}

// ---- seeded made-up values -----------------------------------------------------------------------

let seed = 240;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];
/** A number a file may hold: mostly finite, now and then NaN or an infinity (never -0, which the wasm transport drops). */
const num = (): number => (rand() < 0.08 ? pick([NaN, Infinity, -Infinity, 1e300, 1e-300]) : rand() * 20 - 10 || 0);
const period = (): number => pick([0, 0.5, 2, 5.5, 10, 0.001, 50, 3, NaN, -1, 1000, 1e-7]);

// ---- building payloads -----------------------------------------------------------------------------

class Out {
  readonly bytes: number[] = [];
  get at(): number {
    return this.bytes.length;
  }
  u8(...v: number[]): this {
    for (const x of v) this.bytes.push(x & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  f64(...v: number[]): this {
    for (const x of v) {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, x, true);
      this.u8(...b);
    }
    return this;
  }
  guid(h: string): this {
    for (let i = 0; i < 32; i += 2) this.u8(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (let i = 0; i < s.length; i++) this.u16(s.charCodeAt(i));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.bytes.push(0);
    return this;
  }
  /** zeros up to `to` */
  to(to: number): this {
    if (to < this.at) throw new Error(`past ${to}`);
    return this.zeros(to - this.at);
  }
  patch32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.bytes[at + i] = (v >>> (8 * i)) & 0xff;
  }
}

type Gen = 25 | 26 | 27 | 28 | 29;
type Link = readonly [tag: number, kind: string, ...targets: string[]];

let serial = 1;
const newGuid = (): string => (serial++).toString(16).padStart(8, "0") + "5eed0000aaaa0000bbbb0000";

/**
 * A payload: the class GUID, the object header, the version chain, `body`, then the link list. With `drawn` (or
 * for 26) the 25 chain is written as Archicad writes a drawn element's, 07 01, a u32 and the drawn part's version
 * first (25: 3, 26: 4).
 */
function payload(cls: string, gen: Gen, body: (o: Out, D: number) => void, links: readonly Link[] = [], drawn?: number): Uint8Array {
  const o = new Out().guid(cls).u8(2, 0, 0).u32(7).u32(0).u32(9).u32(0).u32(0);
  if (gen === 26 || drawn !== undefined) o.u8(7, 1).u32(0).u16(drawn ?? 4).u8(1, 0, 1, 0, 7, 0, 4, 0, 0x82, 0, 3, 0, 0, 1);
  else if (gen === 25) o.u8(0x10, 0, 1, 0, 7, 0, 4, 0, 0x82, 0, 3, 0, 0, 1);
  else if (gen === 27 || gen === 28) o.u8(0x10, 0, 1, 0, 9, 0, 0x82, 0, 3, 0, 0, 1);
  else o.u8(0x11, 0, 1, 0, 9, 0, 0x83, 0, 3, 0, 0, 1);
  // 28: the class versions that tell it from 27 (the fifth from last 3), then its block (u32 m, m bytes); D is after it
  if (gen === 28) o.guid(cls).u16(6).u16(2).u16(3).u16(2).u16(3).u16(2).u16(1).u32(98).zeros(98);
  else o.guid(cls).u16(2).u16(1).u16(1);
  body(o, o.at);
  const start = o.at;
  // the object header's last u32: the first section's length
  o.patch32(35, start - 39);
  o.u32(0).u16(1);
  for (const [tag, kind, ...targets] of links) {
    o.u8(tag).guid(kind);
    if (tag === 0x01 || tag === 0x02) o.u32(targets.length);
    for (const t of targets) o.guid(t);
  }
  o.u8(0);
  o.patch32(start, o.at - start - 4);
  return Uint8Array.from(o.bytes);
}

/** The common header `pad` bytes after D; returns where the class part starts. */
function header(o: Out, gen: Gen, pad: number, layer: number, story: number): number {
  o.zeros(pad);
  const k = o.at;
  o.u8(3).u16(1).u32(layer).u16(story & 0xffff);
  if (gen === 25 || gen === 26) o.to(k + 0xf).u16(1).to(k + 0x15).u16(1).to(k + 0x1b).u32(42);
  else o.to(k + 0xb).u16(1).to(k + 0x11).u32(42);
  return o.at;
}

/** pen, line type, then zeros to the geometry (26 has 27's 28 bytes more) */
function drawn(o: Out, gen: Gen, c: number, pen: number, lineType: number): void {
  o.u8(pen, 0).u16(0xfffe).u16(1).u32(lineType).to(c + (gen === 25 ? 0x18 : 0x34));
}

/** a polygon: n, arcs, contours, dummy, points, arcs, contour ends */
function polygon(o: Out, contours: readonly (readonly number[])[], arcs: readonly (readonly [number, number, number])[], open = false): void {
  const n = contours.reduce((s, c) => s + c.length / 2, 0);
  o.u32(n).u32(arcs.length).u32(open ? 0 : contours.length).zeros(16);
  for (const c of contours) o.f64(...c);
  if (arcs.length) {
    o.zeros(16);
    for (const [from, to, angle] of arcs) o.u32(from + 1).u32(to + 1).f64(angle);
  }
  if (!open) {
    o.u32(0);
    let end = 0;
    for (const c of contours) o.u32((end += c.length / 2));
  }
}

// ---- the synthetic project ---------------------------------------------------------------------

const FLOOR_PLAN = "21e5a0f63b44da4eb20a7160cbe09115";
const SECTION = "509ae4f923d3a845bd880d6b82e6aa7a";
const plan = newGuid();
const section = newGuid();
const floor = newGuid();
const group = newGuid();
const parentGroup = newGuid();
const onPlan: Link[] = [
  [0x12, L.owner, plan],
  [0x12, L.floor, floor],
  [0x12, L.group, group],
];

const objects = new Map<string, ArchicadObject[]>();
function add(cls: string, data: Uint8Array, guid = newGuid()): string {
  let list = objects.get(cls);
  if (!list) objects.set(cls, (list = []));
  list.push({ guid, data });
  return guid;
}
add(FLOOR_PLAN, payload(FLOOR_PLAN, 25, (o) => o.zeros(8)), plan);
add(SECTION, payload(SECTION, 25, (o) => o.zeros(8)), section);

// lines in each version
const line25 = add(LINE, payload(LINE, 25, (o) => { const c = header(o, 25, 0, 4, 2); drawn(o, 25, c, 7, 3); o.f64(1, 2, 3.5, -4).u8(0); }, onPlan));
const line27 = add(LINE, payload(LINE, 27, (o) => { const c = header(o, 27, 0, 5, 0); drawn(o, 27, c, 8, 2); o.f64(-1, -2, 6, 7).u8(0); }, [[0x12, L.owner, section]]));
const line29 = add(LINE, payload(LINE, 29, (o) => { const c = header(o, 29, 28, 6, -1); drawn(o, 29, c, 9, 1); o.f64(0.5, 0.25, 0.75, 1).u8(0); }, [[0x12, L.owner, plan], [0x12, L.floor, floor]]));
// Archicad 26: 25's chain and header with the drawn part's version 4 and the geometry at c+0x34; a 25 line
// written with its drawn part's version (3) in the same chain keeps it at c+0x18
const line26 = add(LINE, payload(LINE, 26, (o) => { const c = header(o, 26, 0, 4, 1); drawn(o, 26, c, 1, 1); o.f64(0.579, 0.215, 0.515, 0.215).u8(0); }, onPlan));
const line25own = add(LINE, payload(LINE, 25, (o) => { const c = header(o, 25, 0, 4, 1); drawn(o, 25, c, 2, 1); o.f64(-3, 1, -5, 2).u8(0); }, onPlan, 3));
// a broken line: its geometry is cut short
add(LINE, payload(LINE, 25, (o) => { const c = header(o, 25, 0, 4, 2); drawn(o, 25, c, 7, 3); o.u8(1, 2); }));
const [LINE21, POLY21, DIM21] = [newGuid(), newGuid(), newGuid()];
// Archicad 21: no class GUID repeated (the versions of the class and its bases, then 04 00 03 00 00), the layer and story as u16s,
// the geometry 0x14 past the class part, as 22 has them. A line, a polyline, a dimension with its point and the point's own data.
{
  const chain = { drawn: [7, 1, 0, 0, 0, 0, 2, 0, 1, 0, 1, 0, 6, 0, 4, 0, 3, 0, 0], poly: [9, 0, 2, 0, 1, 0, 1, 0, 6, 0, 4, 0, 3, 0, 0], point: [1, 0, 3, 0, 0] };
  const payload21 = (cls: string, versions: readonly number[], body: (o: Out) => void, links: readonly Link[]): Uint8Array => {
    const o = new Out().guid(cls).u8(2, 0, 0).u32(7).u32(0).u32(9).u32(0).u32(0).u8(...versions);
    body(o);
    const start = o.at;
    o.patch32(35, start - 39);
    o.u32(0).u16(1);
    for (const [tag, kind, ...targets] of links) {
      o.u8(tag).guid(kind);
      if (tag === 0x01 || tag === 0x02) o.u32(targets.length);
      for (const t of targets) o.guid(t);
    }
    o.u8(0);
    o.patch32(start, o.at - start - 4);
    return Uint8Array.from(o.bytes);
  };
  const header21 = (o: Out, layer: number, story: number): number => {
    const k = o.at;
    o.u8(3).u16(layer).u16(story).to(k + 0xd).u16(1).to(k + 0x13).u32(42);
    return o.at;
  };
  const drawn21 = (o: Out, c: number, pen: number, lineType: number): void => void o.u8(pen, 0).u16(0xfffe).u16(1).u32(lineType).to(c + 0x14);
  add(LINE, payload21(LINE, chain.drawn, (o) => { drawn21(o, header21(o, 14, 1), 4, 2); o.f64(0.736, 0.142, 0.736, 0.015).u8(0); }, onPlan), LINE21);
  add(POLYLINE, payload21(POLYLINE, chain.poly, (o) => { drawn21(o, header21(o, 14, 1), 5, 0); o.u16(3).u16(0x3b).f64(0, 0, 3, 1); polygon(o, [[0, 0, 1, 0, 1, 2, 0, 0]], [], true); o.zeros(12); }, onPlan), POLY21);
  const [at, point] = [newGuid(), newGuid()];
  add(DIM_ELEM_DERIVED, payload21(DIM_ELEM_DERIVED, chain.point, (o) => o.f64(0.05, 3.525, 10.5, 7.6).zeros(60), [[0x12, L.dimDerived, point]]), at);
  add(DIM_ELEM, payload21(DIM_ELEM, chain.drawn, (o) => { header21(o, 0, 0); o.zeros(39).f64(0.4).zeros(8); }, [[0x11, L.dimDerived, at], [0x12, L.owner, plan]]), point);
  add(DIM, payload21(DIM, chain.poly, (o) => { header21(o, 55, 0); o.u8(0).f64(10.7, 7.6).zeros(2).f64(1, 0).zeros(40); }, [...onPlan, [0x01, L.dimParts, point]]), DIM21);
}
// an arc: quarter of an ellipse, clockwise
add(ARC, payload(ARC, 25, (o) => { const c = header(o, 25, 0, 4, 2); drawn(o, 25, c, 5, 1); o.f64(10, 20, 2, 0.5, 0.5, 0, Math.PI / 2).zeros(32).u8(1, 0); }, onPlan));
// a polyline with a curved middle edge (Archicad 27)
add(POLYLINE, payload(POLYLINE, 27, (o) => { const c = header(o, 27, 0, 4, 1); drawn(o, 27, c, 6, 2); o.u16(3).u16(0x39).f64(0, 0, 3, 1); polygon(o, [[0, 0, 1, 0, 2, 1, 3, 1]], [[1, 2, -Math.PI / 3]], true); o.zeros(12); }, onPlan));
// a polyline of three straight edges (Archicad 26)
add(POLYLINE, payload(POLYLINE, 26, (o) => { const c = header(o, 26, 0, 4, 1); drawn(o, 26, c, 6, 2); o.u16(3).u16(0x3b).f64(0, 0, 3, 1); polygon(o, [[0, 0, 1, 0, 2, 1, 3, 1]], [], true); o.zeros(12); }, onPlan));
// a spline of three points (Archicad 25)
add(SPLINE, payload(SPLINE, 25, (o) => { const c = header(o, 25, 0, 4, 1); drawn(o, 25, c, 6, 2); o.u8(1, 1).u16(0).u32(3).f64(0, 0, 1, 1, 2, 0).f64(0, 0.5, 0.3, 0.4, 0.4, 0, 0.5, 0, -0.3).u32(3).u32(1).u32(2).u32(3); }, onPlan));

// a fill: a square with a square hole and a curved edge on the outline (Archicad 29)
const note = newGuid();
add(HATCH, payload(HATCH, 29, (o) => {
  const c = header(o, 29, 24, 4, 1);
  o.to(c).str("F-1");
  const q = o.at;
  o.u16(2).u16(2).u32(0).f64(1, 2).f64(1, 0, 0, 1).f64(0).u8(0, 0, 2, 1);
  const lenAt = o.at;
  o.u32(0);
  const block = o.at;
  o.u8(1, 0x1f, 0).f64(0, 0, 4, 4);
  polygon(o, [[0, 0, 4, 0, 4, 4, 0, 4, 0, 0], [1, 1, 1, 2, 2, 2, 2, 1, 1, 1]], [[1, 2, 0.5]]);
  o.zeros(10);
  o.patch32(lenAt, o.at - block);
  if (lenAt !== q + 0x44) throw new Error("fill layout");
  // the tail before the links: contour pen, line type, shown, fill, pens
  const t = o.at;
  o.u8(11, 0).u16(0xfffe).u16(1).u32(5).u8(1, 0).u16(1).u32(3).u8(12, 0).u16(0xfffe).u16(0xffff).zeros(8).to(t + 72);
}, [...onPlan, [0x11, L.note, note]]));

// a text: one paragraph, centred, one run (Archicad 25)
const content = "Ab\rCd";
add(WORD, payload(WORD, 25, (o) => {
  const c = header(o, 25, 0, 4, 1);
  o.u8(1, 3);
  const lAt = o.at;
  o.u32(0).f64(Math.PI / 6, 1, 1).u8(0).u32(11).str(content).u32(1);
  const par = new Out();
  par.u32(0).u32(content.length).u32(1).zeros(24).f64(-1).u32(1).u32(content.length - 1).u32(1);
  par.u16(1).u32(0).u32(content.length).u16(1).u32(0x10).u16(1).u32(0).str("Font").str("").str("Font").u32(0).u16(1).u32(1).u32(11).f64(2.5).u32(14);
  par.u32(0).u32(1).f64(3);
  o.u8(1, 1).u32(par.at).u8(...par.bytes);
  o.f64(1);
  o.patch32(lAt, o.at - (c + 6));
  o.f64(5, 6, 3, 1.5).zeros(24);
}, onPlan));

// a dimension of two points (Archicad 25): one free point, one following an element
const derivedA = add(DIM_ELEM_DERIVED, payload(DIM_ELEM_DERIVED, 25, (o) => o.zeros(16).f64(1, 3).zeros(80)));
const derivedB = add(DIM_ELEM_DERIVED, payload(DIM_ELEM_DERIVED, 25, (o) => o.zeros(16).f64(4, 3).zeros(80)));
const dim = newGuid();
const elemA = add(DIM_ELEM, payload(DIM_ELEM, 25, (o) => { const c = header(o, 25, 0, 4, 1); o.to(c).f64(1, 0).zeros(40).u8(2); }, [[0x12, L.dimDerived, derivedA], [0x12, L.dimParts, dim]]));
const elemB = add(DIM_ELEM, payload(DIM_ELEM, 25, (o) => { const c = header(o, 25, 0, 4, 1); o.to(c).f64(0, 0).zeros(40).u8(3); }, [[0x12, L.dimDerived, derivedB], [0x12, L.dimParts, dim], [0x12, L.dimMeasured, line25]]));
add(DIM, payload(DIM, 25, (o) => { const c = header(o, 25, 8, 4, 1); o.to(c).u8(0).f64(0, 3, 1, 0, 2).zeros(16); }, [...onPlan, [0x01, L.dimParts, elemB, elemA]]), dim);

// a level dimension (Archicad 29)
const levelData = add(LEV_DIM_DERIVED, payload(LEV_DIM_DERIVED, 29, (o) => o.zeros(12).f64(2.75).zeros(24)));
add(LEV_DIM, payload(LEV_DIM, 29, (o) => { const c = header(o, 29, 32, 4, 1); o.to(c).zeros(12).f64(8, 9, 0.2, 2).zeros(20); }, [...onPlan, [0x12, L.levelDerived, levelData], [0x12, L.levelFloor, floor]]));

// a zone (Archicad 27)
const stamp = newGuid();
add(ROOM, payload(ROOM, 27, (o, D) => {
  o.to(D + 89).str("Hall").str("7");
  const ne = o.at;
  o.f64(0.1, 2.6).to(ne + 63).f64(0, 0, 5, 3);
  polygon(o, [[0, 0, 5, 0, 5, 3, 0, 3, 0, 0]], []);
  o.zeros(40);
}, [[0x12, L.owner, plan], [0x12, L.floor, floor], [0x12, L.stamp, stamp]]));

// a zone (Archicad 28): the same after the block
add(ROOM, payload(ROOM, 28, (o, D) => {
  o.to(D + 89).str("Kitchen").str("8");
  const ne = o.at;
  o.f64(0.1, 2.4).to(ne + 63).f64(0, 0, 4, 3);
  polygon(o, [[0, 0, 4, 0, 4, 3, 0, 3, 0, 0]], []);
  o.zeros(40);
}, [[0x12, L.owner, plan], [0x12, L.floor, floor]]));

// a camera (Archicad 29)
add(CAMERA, payload(CAMERA, 29, (o, D) => {
  o.to(D + 37).str("Cam");
  const e = o.at;
  o.f64(1, 2, 1.6, 4, 6, 1.6).to(e + 81).f64(60).zeros(20);
}));

// a camera (Archicad 27): its name 16 bytes earlier, its view cone a byte later
add(CAMERA, payload(CAMERA, 27, (o, D) => {
  o.to(D + 21).str("Cam27");
  const e = o.at;
  o.f64(1, 2, 1.55, 4, 6, 1.55).to(e + 82).f64(110).zeros(20);
}));

add(HOTSPOT, payload(HOTSPOT, 25, (o) => { const c = header(o, 25, 0, 4, 1); o.to(c).f64(3, 4, 0).u32(9).zeros(8); }, onPlan));
add(GROUP, payload(GROUP, 25, (o) => o.zeros(40), [[0x01, L.group, line25, line27], [0x12, L.group, parentGroup]]), group);
add(LABEL, payload(LABEL, 25, (o) => { const c = header(o, 25, 0, 4, 1); o.to(c).zeros(40); }, [...onPlan, [0x11, L.labelText, newGuid()], [0x12, L.labelElement, line29]]));



// ---- the made-up project as it is, then each payload cut short and changed -----------------------

sameDrafting("made-up project", objects);
{
  // interior elevations' names: the name and the ID there, one of them empty, both, and the ID cut short
  const INTERIOR = "a577a69b48ab93468133e819cec8e262";
  const named = (name: string, id: string): number[] => new Out().guid(INTERIOR).to(61).str(name).str(id).bytes;
  const list = [named("01", "IE-04 Hall"), named(" ", "IE-05"), named("Kitchen", ""), named("", ""), named("02", "IE-04 Hall").slice(0, 80), named("02", "").slice(0, 40)].map((b) => ({ guid: newGuid(), data: Uint8Array.from(b) }));
  sameDrafting("interior elevations", new Map([[INTERIOR, list]]));
}
void [line26, line25own]; // read by the made-up payloads only through their links, not here
{
  // what the made-up project decodes to, so the comparison above is known to reach every element kind
  const r = readDraftingTs(objects) as unknown as Record<string, { length: number }>;
  const kinds = ["lines", "arcs", "polylines", "splines", "fills", "texts", "dimensions", "levelDimensions", "zones", "cameras", "hotspots", "groups", "labels"];
  console.log(`made-up project decodes to ${kinds.map((k) => `${k} ${r[k].length}`).join(", ")}; problems ${JSON.stringify((r as unknown as { problems: unknown }).problems)}`);
}
let frameProbes = 0;
for (const [cls, list] of objects) {
  for (const [i, o] of list.entries()) {
    sameProbe(`frameOf ${cls} ${i}`, 240, o.data, () => frameOf(o.data));
    sameProbe(`linksOf ${cls} ${i}`, 241, o.data, () => linksOf(o.data));
    frameProbes++;
    // seeded variants: a cut short, and bytes changed (a link list, a count or a coordinate in the way)
    for (let k = 0; k < 14; k++) {
      let v: Uint8Array;
      if (k % 2 === 0) v = o.data.slice(0, int(o.data.length + 1));
      else {
        v = o.data.slice();
        for (let f = 1 + int(4); f > 0 && v.length; f--) v[int(v.length)] = pick([0, 1, 2, 3, 4, 0x11, 0x12, 0x7f, 0x80, 0xff]);
      }
      sameDrafting(`made-up ${cls} ${i} variant ${k}`, withObject(objects, cls, i, v));
      sameProbe(`frameOf variant ${cls} ${i}`, 240, v, () => frameOf(v));
      sameProbe(`linksOf variant ${cls} ${i}`, 241, v, () => linksOf(v));
    }
  }
}
check(failures === 0, `made-up drafting payloads, their frames and links, cut and changed (${frameProbes} payloads, 14 variants each)`);

// ---- the public projects ----------------------------------------------------------------------------

const roots = process.env.ARCHICAD_SAMPLES
  ? [process.env.ARCHICAD_SAMPLES]
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

const projects = roots.flatMap(filesUnder);
const wantedAll = new Set<string>([...DRAFTING_CLASSES, ...ATTRIBUTE_CLASSES]);
const dbClasses = [...DRAFTING_CLASSES].filter((c) => !DRAFTING_CLASS_NAMES.has(c));
const lineTypes: ArchicadLineType[] = [];
let largest = { path: "", size: 0 };
const failuresBefore = failures;
for (const [i, path] of projects.entries()) {
  const size = statSync(path).size;
  if (size > largest.size) largest = { path, size };
  const objects = objectsInFile(readFileSync(path), wantedAll);
  const label = `file ${i + 1}`;
  sameDrafting(`${label} as read`, objects);
  let drafting = 0;
  for (const [cls, list] of objects) {
    if (!DRAFTING_CLASSES.has(cls)) continue;
    for (const o of list) {
      drafting++;
      sameProbe(`frameOf ${label}`, 240, o.data, () => frameOf(o.data));
      sameProbe(`linksOf ${label}`, 241, o.data, () => linksOf(o.data));
    }
  }
  const attributes = outcome(() => readAttributes(objects));
  if ("value" in attributes) lineTypes.push(...(attributes.value as ArchicadAttributes).lineTypes);
  if (size < 20 * 1024 * 1024) {
    // a sample of each drafting element class, each cut short and changed, read with the databases alone
    for (const [cls, list] of objects) {
      if (!DRAFTING_CLASS_NAMES.has(cls)) continue;
      const step = Math.max(1, Math.floor(list.length / 12));
      for (let idx = 0; idx < list.length; idx += step) {
        const o = list[idx];
        for (let k = 0; k < 6; k++) {
          let v: Uint8Array;
          if (k % 2 === 0) v = o.data.slice(0, Math.floor((o.data.length * (k + 1)) / 7));
          else {
            v = o.data.slice();
            for (let f = 1 + int(3); f > 0 && v.length; f--) v[int(v.length)] = pick([0, 1, 2, 0x11, 0x12, 0xff, 0x80]);
          }
          const small = new Map<string, ArchicadObject[]>();
          for (const c of dbClasses) small.set(c, [...(objects.get(c) ?? [])]);
          small.set(cls, [{ guid: o.guid, data: v }]);
          sameDrafting(`${label} ${cls} sample ${idx} variant ${k}`, small);
        }
      }
    }
  }
  console.log(`${label}: ${(size / 1048576).toFixed(1)} MB, ${drafting} drafting objects read`);
}
check(failures === failuresBefore, `the public projects: op 70 as read, every drafting object's frame and links, and the sampled variants (${projects.length} files)`);

// ---- line types and symbols ---------------------------------------------------------------------------

/** A made-up line type: a dashed one, a symbol one (its runs and pieces), or solid, with odd periods and lengths. */
function madeLineType(n: number): ArchicadLineType {
  const kind = pick(["dashed", "dashed", "symbol", "symbol", "solid"]);
  const items = Array.from({ length: int(7) }, () => {
    const k = pick(["run", "run", "segment", "circle", "arc"]);
    if (k === "run") return { kind: k, start: num(), length: num() };
    if (k === "segment") return { kind: k, from: { x: num(), y: num() }, to: { x: num(), y: num() } };
    if (k === "circle") return { kind: k, centre: { x: num(), y: num() }, radius: num() };
    return { kind: k, centre: { x: num(), y: num() }, radius: num(), from: num(), to: num() };
  });
  return {
    guid: `${n}`.padStart(32, "0"),
    index: n,
    name: `made-up ${n}`,
    kind,
    scaled: rand() < 0.3,
    defineScale: 1,
    period: period(),
    height: 1,
    segments: Array.from({ length: int(7) }, () => ({ start: num(), length: num() })),
    symbol: kind === "symbol" ? { items, unread: int(2) } : null,
  } as unknown as ArchicadLineType;
}
for (let n = 0; n < 500; n++) lineTypes.push(madeLineType(n));

let styles = 0;
let laid = 0;
/** laySymbols on one path, style, unit and budget: the TypeScript's shapes, periods, overBudget and budget left, to the bit. */
function sameLay(label: string, path: { x: number; y: number }[], style: SymbolStyle, unit: number, budget: number): void {
  styles++;
  sameProbe(`laySymbols ${label}`, 245, [path, style, unit, { left: budget }], () => {
    const b = { left: budget };
    const r = laySymbols(path, style, unit, b);
    return { shapes: r.shapes, periods: r.periods, overBudget: r.overBudget, left: b.left };
  });
}
function madePath(): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let p = { x: num(), y: num() };
  for (let i = int(6); i > 0; i--) {
    if (rand() < 0.15) out.push({ ...p });
    else {
      p = { x: rand() < 0.05 ? NaN : num(), y: num() };
      out.push(p);
    }
  }
  return out;
}
function madeStyle(): SymbolStyle {
  const pieces = Array.from({ length: 1 + int(4) }, () => {
    const k = pick(["segment", "circle", "arc"]);
    if (k === "segment") return { kind: k, from: { x: num(), y: num() }, to: { x: num(), y: num() } };
    if (k === "circle") return { kind: k, centre: { x: num(), y: num() }, radius: num() };
    return { kind: k, centre: { x: num(), y: num() }, radius: num(), from: num(), to: num() };
  });
  return { period: period(), scaled: rand() < 0.3, pieces, alone: rand() < 0.5, unread: 0 } as unknown as SymbolStyle;
}
const shapesForPaths: unknown[] = [];
for (const t of lineTypes) {
  const label = `line type ${t.name}`;
  sameProbe(`dashesOfLineType ${label}`, 242, t, () => dashesOfLineType(t));
  sameProbe(`symbolStyleOf ${label}`, 243, t, () => symbolStyleOf(t));
  const style = symbolStyleOf(t);
  if (!style) continue;
  sameProbe(`symbolUnit ${label}`, 244, [style, 1.5], () => symbolUnit(style, 1.5));
  for (const budget of [0, 1, 3, 40, 300]) {
    for (const unit of [symbolUnit(style, 1), symbolUnit(style, 0.02), 2.5, NaN]) {
      const path = madePath();
      sameLay(label, path, style, unit, budget);
      if (rand() < 0.2) {
        const lay = laySymbols(path, style, unit, { left: budget });
        for (const s of lay.shapes.slice(0, 4)) shapesForPaths.push(s);
      }
    }
  }
  laid++;
}
for (let n = 0; n < 300; n++) {
  const style = madeStyle();
  const budget = pick([0, 1, 2, 5, 40, 500]);
  sameLay(`made-up style ${n}`, madePath(), style, pick([1, 0.5, 2.5, Infinity, NaN, 1000]), budget);
  const paper = pick([1, 0.02, 3.7]);
  sameProbe(`symbolUnit made-up ${n}`, 244, [style, paper], () => symbolUnit(style, paper));
  styles++;
}
check(failures === 0, `line types through dashesOfLineType and symbolStyleOf (${lineTypes.length} line types, ${laid} symbol types laid), laySymbols (${styles} runs, budgets to 500)`);

// pathOf on drafted shapes and made-up ones
const madeShapes: unknown[] = [
  { kind: "line", a: { x: 0, y: 0 }, b: { x: 3, y: 4 } },
  { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: true },
  { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], closed: false },
  { kind: "polygon", points: [], closed: true },
  { kind: "arc", center: { x: 1, y: 1 }, radius: 2, startAngle: 30, sweepAngle: 90 },
  { kind: "arc", center: { x: 1, y: 1 }, radius: 2, radiusY: 1, startAngle: -45, sweepAngle: -270 },
  { kind: "arc", center: { x: 0, y: 0 }, radius: 5, startAngle: 0, sweepAngle: 0.5 },
  { kind: "arc", center: { x: 0, y: 0 }, radius: 5, startAngle: 0, sweepAngle: 360 },
  { kind: "arc", center: { x: 0, y: 0 }, radius: NaN, startAngle: 0, sweepAngle: 1e3 },
  { kind: "arc", center: { x: 0, y: 0 }, radius: 1, radiusY: null, startAngle: 0, sweepAngle: 45 },
  { kind: "circle", center: { x: 0, y: 0 }, radius: 1 },
];
for (const [i, s] of [...madeShapes, ...shapesForPaths].entries()) sameProbe(`pathOf ${i}`, 246, s, () => pathOf(s as Parameters<typeof pathOf>[0]));
check(failures === 0, `pathOf on ${madeShapes.length} made-up shapes and ${shapesForPaths.length} laid ones`);

// ---- picture names and averages -------------------------------------------------------------------

const names = ["Brick.jpg", "brick", "  Wood Grain.PNG ", "a.b.c", "x.jpeg", "y.jpg2", "z.abcde", "trail.", ".png", "", "...", "Gras.bmp  ", "name.tif\t", "A.b", "tab\tx.gif", "0.9a", "..jpg", "x..jpg", "Ünïcode.png", "wall ½.jpg"];
for (const n of names) sameProbe(`imageFileKey ${JSON.stringify(n)}`, 247, n, () => imageFileKey(n));
for (let k = 0; k < 80; k++) {
  const n = 4 * pick([0, 1, 2, 7, 100, 1000]) + pick([0, 0, 1, 3]);
  const px = new Uint8Array(n);
  for (let i = 0; i < n; i++) px[i] = int(256);
  for (let i = 3; i < n; i += 4) if (k % 5 === 0) px[i] = 0;
  sameProbe(`averageOf ${k}`, 248, px, () => averageOf(new Uint8ClampedArray(px)));
}
check(failures === 0, "imageFileKey on 20 names (one past ASCII handed to TypeScript) and averageOf on 80 pictures");

// ---- the routed readDrafting, with the module and without it -----------------------------------------

const withModule = outcome(() => readDrafting(objects));
await wasm.use(null);
const withoutModule = outcome(() => readDrafting(objects));
const notUsed = !wasm.inUse();
await wasm.use(bytes);
const tsMade = outcome(() => readDraftingTs(objects));
check(differ(withModule, tsMade) === "" && differ(withoutModule, tsMade) === "" && notUsed, "readDrafting routed: with the module and without it, the same as readDraftingTs");

// ---- timings ----------------------------------------------------------------------------------------

function best(f: () => unknown, runs: number): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let k = 0; k < runs; k++) f();
    b = Math.min(b, (performance.now() - t0) / runs);
  }
  return b;
}
function timed(label: string, big: ObjectsByClass, runs: number): void {
  const count = [...big].reduce((n, [c, l]) => (DRAFTING_CLASSES.has(c) ? n + l.length : n), 0);
  const ts = best(() => readDraftingTs(big), runs);
  const raw = best(() => wasm.strict(70, objectsFor(big, DRAFTING_CLASSES)), runs);
  const routed = best(() => readDrafting(big), runs);
  console.log(`time op 70 on ${label} (${count.toLocaleString("en")} drafting objects): readDraftingTs ${ts.toFixed(2)} ms; module op 70 with its class map ${raw.toFixed(2)} ms; routed readDrafting ${routed.toFixed(2)} ms; each warm, best of 3 of ${runs} runs`);
}
if (largest.path) {
  const big = objectsInFile(readFileSync(largest.path), DRAFTING_CLASSES);
  timed(`the largest public project, ${largest.path.split("/").pop()} (${(largest.size / 1048576).toFixed(1)} MB)`, big, 3);
}
{
  // a big made-up file: the made-up project's elements, 1,500 times over with new GUIDs
  const many = new Map<string, ArchicadObject[]>();
  for (const [cls, list] of objects) {
    const out: ArchicadObject[] = [];
    for (let r = 0; r < 1500; r++) for (const o of list) out.push({ guid: r === 0 ? o.guid : newGuid(), data: o.data });
    many.set(cls, out);
  }
  timed("a big made-up file (the made-up project 1,500 times)", many, 3);
  sameDrafting("big made-up file", many);
}

console.log(`archicadDraftingWasm: ${compared.toLocaleString("en")} comparisons, ${draftingCompared} of them whole reads, ${handedOver} handed to TypeScript`);
console.log(failures === 0 ? "archicadDraftingWasm: all checks pass" : `archicadDraftingWasm: ${failures} failed`);
if (failures) process.exitCode = 1;
