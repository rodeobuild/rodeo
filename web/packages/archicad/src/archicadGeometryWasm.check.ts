// Checks archicad.wasm's geometry operations (../rust/src/geometry.rs) against geometry.ts, to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadGeometryWasm.check.ts </dev/null
// Operations: 40 readGeometry, 41 readDrawing, 42 fillContours and the helpers 130 to 133 (findImage, readRoles,
// arcEdge, readPlacement). Made-up VirtSy payloads (thousands, seeded): valid drawings with NaN, infinities, zero and
// huge values, degenerate contours, arcs with equal ends, sweeps past a turn, counts out of range; each also cut short
// and with bytes changed. Public projects under ARCHICAD_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/pln
// and .../plan, recursively; never committed): readGeometry as read, and each VirtSy object cut short and changed (on
// the files under 20 MB). Timed: readGeometry, module against TypeScript, on the largest project. Nothing from the files is
// printed. `npx tsx scripts/rust.ts check` makes sure archicad.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { arcEdge, fillContours, findImage, GEOMETRY_CLASSES, geometryFrom, readDrawing, readGeometry, readGeometryTs, readPlacement, readRoles, VIRTSY_CLASS, type GeometryRows, type ViewKind } from "./geometry.ts";
import { objectsInFile, OBJECT_DATA, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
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
let differences = 0;
let firstDiff = "";
let sharedElements = 0;
let notShared = 0;
function same(label: string, ts: () => unknown, rust: () => unknown): void {
  compared++;
  const d = differ(outcome(rust), outcome(ts));
  if (d) {
    differences++;
    if (!firstDiff) firstDiff = `${label}: ${d}`;
  }
}

// ---- made-up payloads ----------------------------------------------------------------------------

let seed = 1307;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

/** A coordinate: mostly small finite values, sometimes the special ones, sometimes a grid value that repeats (degenerate contours). */
function coord(): number {
  const r = rand();
  if (r < 0.06) return pick([NaN, Infinity, -Infinity, -0, 0]);
  if (r < 0.12) return pick([1e300, -1e300, 1e7, -1e7, 2e7]);
  if (r < 0.4) return int(3);
  return (rand() - 0.5) * 40;
}

/** An arc's angle: mostly within a turn, sometimes past two turns, NaN or infinite, or equal to a whole turn. */
function angle(): number {
  const r = rand();
  if (r < 0.04) return pick([NaN, Infinity, -Infinity, 1e18, -5 * Math.PI]);
  if (r < 0.1) return pick([0, -0, 2 * Math.PI, Math.PI, 4 * Math.PI, -4 * Math.PI]);
  return (rand() - 0.5) * 4 * Math.PI;
}

class Bytes {
  readonly b: number[] = [];
  get length(): number {
    return this.b.length;
  }
  u8(...v: number[]): this {
    for (const x of v) this.b.push(x & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  f64(...v: number[]): this {
    const dv = new DataView(new ArrayBuffer(8));
    for (const x of v) {
      dv.setFloat64(0, x, true);
      for (let i = 0; i < 8; i++) this.b.push(dv.getUint8(i));
    }
    return this;
  }
  guid(h: string): this {
    for (let i = 0; i < 32; i += 2) this.b.push(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  bytes(o: Bytes): this {
    for (const x of o.b) this.b.push(x);
    return this;
  }
  padTo(from: number, size: number): this {
    return this.zeros(from + size - this.b.length);
  }
}

const g = (c: string): string => c.repeat(32);
/** A made-up object GUID (32 hex digits) from a number. */
const guidOf = (n: number): string => (n & 0xff).toString(16).padStart(2, "0").repeat(16);
const ROLE_ELEMENT = "78f39898252c2e4686b95e6b7a9aa0e4";
const ROLE_VIEW = "d1895284f49c9b4c9180744cbf6834f9";
const ROLE_HOLDER = "107f08794bfd834c95165e790a7e4519";
const ROLE_IE_HOLDER = "294db7dfcde461478bf6dd4a9c0452e8";
const ROLE_GROUP = "80b955a819fd60458bc17a2b82c4f5aa";
const SECTION_CLASS = "509ae4f923d3a845bd880d6b82e6aa7a";
const FILL = g("f");
const HOT_ID = g("1");
const VIEWS = [SECTION_CLASS, "10b74ffbc8089546a420a4c142e04d33", "623bfe0d0da5434fb05cc99ed9f5aeed", "c2bb4499e6c5e440a0a96ccc782f0e90"];

/** A vector image with a random mix of records, as geometry.check.ts's builder lays them out. */
// set by virtsy: the fills of Archicad 23 (version 2, 4 bytes shorter, no 7-byte tail)
let fill23 = false;

function vectorImage(): Bytes {
  const nH = int(3);
  const nL = int(4);
  const nA = int(3);
  const nP = int(3);
  const nF = int(3);
  const texts = rand() < 0.2 ? 1 : 0;
  const counts = new Array<number>(12).fill(0);
  counts[0] = nH;
  counts[1] = nL;
  counts[2] = nA;
  counts[4] = nF;
  counts[9] = texts;
  counts[10] = nP;
  // the header: box (sometimes inverted or NaN), the scale, flags, a size, the counts, the versions
  const v = new Bytes().u32(0x80).u8(1, 0x24, 0x6d, 0x6d);
  if (rand() < 0.1) v.f64(NaN, -1, 4, 3);
  else v.f64(-20 + int(5), -20 + int(5), 20, 20);
  v.u8(0).u32(50).u32(0).u32(0);
  for (const n of counts) v.u32(n);
  for (let i = 0; i < 12; i++) v.u16(0x2500);
  for (let h = 0; h < nH; h++) {
    const at = v.u8(2).u32(80).length;
    v.zeros(20).f64(coord(), coord(), coord(), coord()).padTo(at, 53).guid(HOT_ID);
  }
  for (let l = 0; l < nL; l++) {
    const at = v.u8(3).u32(60).length;
    v.u8(1, 0).u16(int(12)).padTo(at, 16).f64(coord(), coord(), coord(), coord()).padTo(at, 54);
  }
  for (let a = 0; a < nA; a++) {
    const at = v.u8(4).u32(120).length;
    v.u8(1, 0).u16(9).padTo(at, 14).u8(1).f64(coord(), coord(), Math.abs(coord()) + 0.1, rand() < 0.5 ? 0 : coord(), 1, angle(), angle(), coord(), coord()).padTo(at, 107);
  }
  for (let f = 0; f < nF; f++) {
    v.u8(6).u32(24);
    v.u8(1, 0, 0, 0).guid(FILL);
  }
  if (texts) v.u8(11).u32(240).zeros(213);
  for (let p = 0; p < nP; p++) {
    const n = 2 + int(5);
    const arcRefs: number[] = [];
    for (let k = 1; k < n - 1; k++) if (rand() < 0.4) arcRefs.push(k);
    const at = v.u8(12).u32(300).length;
    v.u8(1, 0, 0, 0).u16(int(12)).padTo(at, 16).u32(n).u32(arcRefs.length).u32(48).u32(0).u32(16).u32(0);
    for (let k = 0; k < n; k++) v.f64(coord(), coord());
    for (const k of arcRefs) v.u32(k).u32(k + 1).f64(angle());
    v.zeros(2);
  }
  v.u8(0).u32(0);
  if (texts) v.u16(1).u32(1).u16(1).u32(4).u16(0x46).u16(0x6f).u16(0x6e).u16(0x74).zeros(3);
  else v.zeros(9);
  if (nF) {
    v.u16(1).u32(nF);
    for (let f = 0; f < nF; f++) {
      v.guid(FILL);
      let at = v.length;
      // from its pen on, a version 2 fill has every field 4 bytes earlier
      const o = at - (fill23 ? 4 : 0);
      v.u8(fill23 ? 2 : 3, 1).padTo(o, 10).u16(int(256)).padTo(o, 14).u16(int(300)).padTo(o, 31).u16([0, 0xffff, 1008, int(256)][int(4)]!).padTo(o, 37).u16(int(65536)).u16(0x8080).u16(0xffff).padTo(o, 55);
      const nc = 3 + int(12);
      // points: sometimes a repeated point (zero-length edges), sometimes a grid
      const pts: [number, number][] = [];
      for (let k = 0; k < nc; k++) pts.push(rand() < 0.2 && k ? pts[k - 1]! : [coord(), coord()]);
      v.u32(nc);
      for (const [x, y] of pts) v.f64(x, y);
      const nArc = rand() < 0.5 ? 0 : 1 + int(2);
      v.u16(1).u32(nArc);
      for (let k = 0; k < nArc; k++) v.u32(int(nc)).u32(0).f64(angle());
      // contour ends: 0, then increasing indices; the last one is the final point
      const ends = [0];
      while (ends[ends.length - 1]! < nc - 1 && rand() < 0.7) ends.push(Math.min(nc - 1, ends[ends.length - 1]! + 2 + int(5)));
      if (rand() < 0.1) ends.push(int(nc + 2));
      v.u16(1).u32(ends.length);
      for (const e of ends) v.u32(e);
      // its pattern: as it comes, or placed from an origin along two vectors
      at = v.length;
      if (rand() < 0.5) v.f64(0, 0, 1, coord()).u16(0).u16(2).u32(11).f64(0, 0, 1, 0, 0, 1);
      else v.f64(0, 0, 1, 0).u16(int(4)).u16(2).u32(int(128)).f64(coord(), coord(), coord(), coord(), coord(), coord());
      v.padTo(at, 100).guid(FILL);
      if (!fill23) v.zeros(7);
    }
  }
  return v;
}

const TURN = Math.PI / 6;
const ROTATION = [Math.cos(TURN), -Math.sin(TURN), 0, 4, Math.sin(TURN), Math.cos(TURN), 0, 5, 0, 0, 1, -0.5];

/** A whole VirtSy object: class GUID, object header, framework, vector image, placement, closing list. */
function virtsy(): Uint8Array {
  const b = new Bytes().guid(VIRTSY_CLASS).u8(2, 0, 0).u32(1).zeros(4).u32(1).zeros(4).u32(0);
  if (b.length !== OBJECT_DATA) throw new Error("object header");
  // the layout: 23 and 25 (the 25-style tail), 26 (27's head, one byte more before the flags), 27
  const ac25 = rand() < 0.3;
  const layout = ac25 ? (rand() < 0.5 ? 23 : 25) : rand() < 0.3 ? 26 : 27;
  fill23 = layout === 23;
  if (layout === 23 || layout === 25) b.u8(layout === 23 ? 0x0c : 0x0d, 0, 1, 0, 1, 0, 7, 0, 4, 0, 0x82, 0, 3, 0, 0, 1).guid(VIRTSY_CLASS).zeros(24).u8(0, 0, 9, 1);
  else b.u8(layout === 26 ? 0x0f : 0x11, 0, 1, 0, 1, 0, 9, 0, 0x83, 0, 3, 0, 0, 1).guid(VIRTSY_CLASS).zeros(30).u8(1, 0, 9, 1);
  const image = vectorImage();
  b.u32(image.length).bytes(image);
  const element = rand() < 0.1 ? "" : g(pick(["a", "b", "e"]));
  if (layout === 23 || layout === 25) b.u16(5).guid(element || g("a")).guid(g("9")).u8(rand() < 0.3 ? 1 : 0).zeros(17).u16(1);
  else b.guid(g("8")).guid(element || g("a")).guid(g("9")).u8(rand() < 0.3 ? 1 : 0).zeros(16).u16(1);
  const origin = [coord(), coord()];
  b.f64(...origin);
  if (layout === 23 || layout === 25 || layout === 26) b.u8(0);
  b.u16(0);
  const r = rand();
  if (r < 0.3) b.f64(...ROTATION);
  else if (r < 0.4) b.f64(1, 0, 0, 0, Math.SQRT1_2, Math.SQRT1_2, 0, 0, 0, 0, 1, 0);
  else if (r < 0.45) b.f64(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0);
  else b.f64(...new Array<number>(12).fill(0));
  b.f64(0, 0, 0).zeros(10);
  const roles = new Bytes().u8(1, 0);
  if (rand() < 0.95) roles.u8(0x12).guid(ROLE_ELEMENT).guid(element || g("a"));
  roles.u8(0x01).guid(g("7")).u32(2).guid(g("6")).guid(g("5"));
  roles.u8(0x12).guid(ROLE_VIEW).guid(rand() < 0.7 ? g("c") : pick(VIEWS));
  roles.u8(0x11).guid(pick([ROLE_HOLDER, ROLE_IE_HOLDER])).guid(g("d"));
  roles.u8(0x12).guid(ROLE_GROUP).guid(g("e"));
  roles.u8(0);
  b.u32(roles.length).bytes(roles);
  return Uint8Array.from(b.b);
}

/** Cut short and changed: some bytes replaced, the tail cut, or both. */
function mutate(d: Uint8Array): Uint8Array {
  let out = d;
  const r = rand();
  if (r < 0.3) out = out.slice(0, int(out.length + 1));
  if (r > 0.2) {
    out = out.slice();
    const k = 1 + int(4);
    for (let i = 0; i < k && out.length; i++) out[int(out.length)] = pick([0, 1, 3, 9, 0x12, 0x11, 0x80, 0xff, int(256)]);
  }
  return out;
}

// ---- probes and the made-up drawings -------------------------------------------------------------

/** The view kinds of a project's view objects, by object GUID, as readGeometry makes them. */
function kindsOf(objects: ObjectsByClass): Map<string, ViewKind> {
  const out = new Map<string, ViewKind>();
  const classes: [string, ViewKind][] = [
    [SECTION_CLASS, "section"],
    ["10b74ffbc8089546a420a4c142e04d33", "elevation"],
    ["623bfe0d0da5434fb05cc99ed9f5aeed", "interiorElevation"],
    ["c2bb4499e6c5e440a0a96ccc782f0e90", "document3d"],
    ["a577a69b48ab93468133e819cec8e262", "interiorElevation"],
  ];
  for (const [cls, kind] of classes) for (const o of objects.get(cls) ?? []) out.set(o.guid, kind);
  return out;
}

/** A list of [id, bytes] pairs as readGeometry takes them, for the VirtSy class (and the view class of a drawing's view). */
function objectsOf(payloads: readonly [string, Uint8Array][]): Map<string, ArchicadObject[]> {
  return new Map([
    [VIRTSY_CLASS, payloads.map(([guid, data]) => ({ guid, data }))],
    [SECTION_CLASS, [{ guid: g("c"), data: new Uint8Array(64) }]],
  ]);
}

const KINDS_FOR_READ = new Map<string, ViewKind>([[g("c"), "section"]]);

const SAMPLE_CAP = 300;
const made = 1500;
let madeDecoded = 0;
let madeRefused = 0;
for (let t = 0; t < made; t++) {
  const d = virtsy();
  const id = guidOf(t);
  const kinds = rand() < 0.5 ? KINDS_FOR_READ : undefined;
  // as made
  same("readDrawing", () => readDrawing(id, d, kinds), () => wasm.strict(41, [id, d, kinds ?? null]));
  if ("value" in outcome(() => readDrawing(id, d, kinds))) madeDecoded++;
  else madeRefused++;
  // fills of the drawing, and a fill index past the end
  const k = int(3);
  same("fillContours", () => fillContours(readDrawing("", d).fills, k), () => wasm.strict(42, [d, k]));
  // cut and changed
  const m = mutate(d);
  same("readDrawing (cut or changed)", () => readDrawing(id, m, kinds), () => wasm.strict(41, [id, m, kinds ?? null]));
  // the helpers on the same bytes
  same("findImage", () => findImage(m), () => wasm.strict(130, [m]));
  same("readRoles", () => readRoles(m), () => wasm.strict(131, [m]));
  const x = [coord(), coord(), coord(), coord(), angle()] as const;
  same("arcEdge", () => {
    const out: number[] = [];
    arcEdge(out, x[0], x[1], x[2], x[3], x[4]);
    return Float64Array.from(out);
  }, () => wasm.strict(132, [...x]));
  const imageEnd = int(m.length + 40);
  const rolesAt = int(m.length + 40);
  const layout = (rand() < 0.5 ? 25 : rand() < 0.5 ? 26 : 27) as 25 | 26 | 27;
  same("readPlacement", () => readPlacement(m, imageEnd, rolesAt, layout), () => wasm.strict(133, [m, imageEnd, rolesAt, layout]));
  // the whole read of a few made-up objects
  if (t % 5 === 0) {
    const batch: [string, Uint8Array][] = [];
    for (let i = 0; i < 1 + int(6); i++) batch.push([guidOf(t * 7 + i), rand() < 0.4 ? mutate(virtsy()) : virtsy()]);
    const objects = objectsOf(batch);
    same("readGeometry (made up)", () => readGeometryTs(objects), () => geometryFrom(wasm.strict(40, objectsFor(objects, new Set(GEOMETRY_CLASSES))) as GeometryRows));
    // byElement's lists hold the very drawings `drawings` does, with the module as in readGeometryTs
    const g = readGeometry(objects);
    const all = new Set(g.drawings);
    sharedElements += g.byElement.size;
    if (![...g.byElement.values()].every((list) => list.every((d) => all.has(d)))) notShared++;
  }
}
check(sharedElements > 0 && notShared === 0, `with the module, byElement holds the drawings themselves (${sharedElements} elements, ${notShared} reads that copy)`);
check(differences === 0, `made-up payloads agree (${compared} comparisons; ${madeDecoded} as made decode, ${madeRefused} refused)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
compared = 0;
differences = 0;

// ---- public projects ------------------------------------------------------------------------------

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

const wanted = new Set<string>(GEOMETRY_CLASSES);
const projects = roots.flatMap(filesUnder);
let largest = { path: "", size: 0 };
for (const p of projects) {
  const size = statSync(p).size;
  if (size > largest.size) largest = { path: p, size };
}
let samplePayloads = 0;
for (const [i, path] of projects.entries()) {
  const size = statSync(path).size;
  const file = readFileSync(path);
  const objects: ObjectsByClass = objectsInFile(file, wanted);
  const virt = objects.get(VIRTSY_CLASS) ?? [];
  samplePayloads += virt.length;
  // as read: the whole readGeometry, the module against the TypeScript
  same(`file ${i + 1} readGeometry`, () => readGeometryTs(objects), () => geometryFrom(wasm.strict(40, objectsFor(objects, wanted)) as GeometryRows));
  if (size < 20 * 1024 * 1024) {
    // cut short and changed: a sample of the VirtSy objects, each read on its own, and the whole read with some changed
    const sample = virt.length <= SAMPLE_CAP ? virt : Array.from({ length: SAMPLE_CAP }, () => virt[int(virt.length)]!);
    const kinds = kindsOf(objects);
    for (const o of sample) {
      const m = mutate(o.data);
      same(`file ${i + 1} readDrawing (cut or changed)`, () => readDrawing(o.guid, m, kinds), () => wasm.strict(41, [o.guid, m, kinds]));
    }
    const changed = new Map(objects);
    changed.set(VIRTSY_CLASS, virt.map((o) => (rand() < 0.1 ? { guid: o.guid, data: mutate(o.data) } : o)));
    same(`file ${i + 1} readGeometry (some changed)`, () => readGeometryTs(changed), () => geometryFrom(wasm.strict(40, objectsFor(changed, wanted)) as GeometryRows));
  }
  const decoded = readGeometryTs(objects).drawings.length;
  console.log(`file ${i + 1}: ${virt.length} VirtSy objects (${decoded} drawings read), ${(size / 1048576).toFixed(1)} MB`);
}
check(differences === 0, `public projects agree (${compared} comparisons over ${samplePayloads} VirtSy objects)${firstDiff ? `: ${firstDiff}` : ""}`);

// ---- the public readGeometry, with the module and without it --------------------------------------------

{
  const objects = objectsInFile(readFileSync(largest.path), wanted);
  const withModule = outcome(() => readGeometry(objects));
  await wasm.use(null);
  check(!wasm.inUse(), "without the module, readGeometry is the TypeScript");
  const withoutModule = outcome(() => readGeometry(objects));
  const d = differ(withModule, withoutModule) || differ(withoutModule, outcome(() => readGeometryTs(objects)));
  check(!d, `readGeometry gives the same with the module and without it${d ? `: ${d}` : ""}`);
  await wasm.use(bytes);
  check(wasm.inUse(), "archicad.wasm is back in use");
}

// ---- timing: readGeometry on the largest project, warm ----------------------------------------------------

if (largest.size > 0) {
  const objects = objectsInFile(readFileSync(largest.path), wanted);
  const count = objects.get(VIRTSY_CLASS)?.length ?? 0;
  // the median of 25 warm runs each, the class map's copy included in the module's
  const median = (f: () => unknown): number => {
    f();
    const times: number[] = [];
    for (let i = 0; i < 25; i++) {
      const t0 = performance.now();
      f();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return times[12]!;
  };
  const ts = median(() => readGeometryTs(objects));
  const rust = median(() => {
    if (wasm.call(40, objectsFor(objects, wanted)) === NO_WASM) throw new Error("the module was not used");
  });
  const routed = median(() => readGeometry(objects));
  console.log(`timing, largest project (${count} VirtSy objects): TypeScript ${ts.toFixed(2)} ms, module ${rust.toFixed(2)} ms, readGeometry with the module ${routed.toFixed(2)} ms (medians of 25 warm runs)`);
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
