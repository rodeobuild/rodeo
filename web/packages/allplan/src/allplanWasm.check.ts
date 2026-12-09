// Checks allplan.wasm (the Rust in ../rust) against read.ts and allplanColours.ts: the same drawing, model, colour table or
// error message, to the bit. Run from web/:
//   npx tsx packages/allplan/src/allplanWasm.check.ts </dev/null
// On drawing files made up here in both layouts (the specification's and Allplan 2027's): every body form (prisms, open
// surfaces, explicit boundaries with holes, clip volumes, bodies without faces, matrices), element, macro definition with
// its representation, placement, line, polyline, arc and text record, padding, attribute blocks, junk between records, each
// file cut short and with bytes changed; on the drawing files of ~/Desktop/openvwx-scratch/version-samples/allplan (or
// ALLPLAN_SAMPLES), each read with its project's animation.cfg colours where it has one; on colour tables (made up, and the
// samples' animation.cfg, cut and changed); on one big drawing, timed TS then wasm, each alone; and on the routing of
// index.ts. A trap fails the check. `npx tsx scripts/rust.ts check` makes sure allplan.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { differ } from "@rodeo.build/format";
import * as T from "./read.ts";
import { readColourTable as colourTs } from "./allplanColours.ts";
import * as R from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../allplan.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `allplan.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing -------------------------------------------------------------------------------------------------------

// op numbers as rust/src/lib.rs lists them
const OP = { parseAllplan: 0, readColourTable: 1, readAllplan: 2 } as const;

type Out = { ok: unknown } | { err: string } | { trap: string };
function runTs(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}
function runRust(op: number, input: unknown): Out {
  try {
    return { ok: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { err: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
// how the TypeScript side ended, so that a section that only errors (both sides alike) shows as such
let readOk = 0;
let readErr = 0;
// what the successful drawing reads held, summed: the record kinds the made-up files reach
const reached: Record<string, number> = Object.create(null);
function tally(key: string, n: number): void {
  if (n > 0) reached[key] = (reached[key] ?? 0) + n;
}
function compare(label: string, op: number, input: unknown, ts: () => unknown): void {
  const t = runTs(ts);
  const r = runRust(op, input);
  compared++;
  if ("ok" in t) readOk++;
  else readErr++;
  if (op === OP.readAllplan && "ok" in t) {
    const d = t.ok as T.AllplanDrawing;
    tally("bodies", d.bodies.length);
    tally("bodies linked to an element", d.bodies.filter((b) => b.element !== null).length);
    tally("auxiliary bodies", d.bodies.filter((b) => b.auxiliary).length);
    tally("open surfaces", d.bodies.filter((b) => b.open).length);
    tally("explicit boundaries (kind 4)", d.bodies.filter((b) => b.kind === 4).length);
    tally("prisms (kind 0 or 1)", d.bodies.filter((b) => b.kind !== 4 && !b.open).length);
    tally("bodies with a box", d.bodies.filter((b) => b.box !== null).length);
    tally("elements", d.elements.length);
    tally("macros", d.macros.length);
    tally("placed macros", d.placements.filter((p) => typeof p.placed === "object").length);
    tally("placements not placed", d.placements.filter((p) => typeof p.placed === "string").length);
    tally("lines", d.lines.length);
    tally("arcs", d.arcs.length);
    tally("texts", d.texts.length);
    tally("texts found by scan", d.texts.filter((x) => x.found === "scan").length);
    tally("texts with a size", d.texts.filter((x) => x.size !== null).length);
    tally("macro copies left out", d.macroCopies);
    tally("arcs or texts of a 3D element left out", d.arcsWith3d + d.textsWith3d);
    tally("lines of a 3D element left out", d.linesWith3d);
    tally("clip volumes left out", d.skippedClip);
    tally("bodies without faces left out", d.skippedNoFaces);
    tally("unreadable bodies left out", d.skippedUnreadable);
    tally("unreadable lines", d.linesUnreadable);
    tally("unreadable arcs", d.arcsUnreadable);
    tally("unreadable texts", d.textsUnreadable);
    tally("2027 drawings", d.version === 3 ? 1 : 0);
  }
  const d = differ(r, t);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
}
function report(section: string, before: number, t0: number): void {
  const n = compared - before;
  const secs = (performance.now() - t0) / 1000;
  console.log(`     ${section}: ${n.toLocaleString("en")} compared in ${secs.toFixed(1)} s (read: ${readOk} ok, ${readErr} with an error so far)`);
}

// ---- the drawing files made up here ------------------------------------------------------------------------------------

let seed = 20261209;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <X,>(a: readonly X[]): X => a[int(a.length)]!;
const coord = (): number => (rand() - 0.5) * 20000;

interface Lay {
  /** bytes of a record header */
  H: number;
  /** the high nibble of byte 7 of a header */
  mark: number;
  page: number;
  units: number;
  version: number;
  spec: boolean;
}
const SPEC: Lay = { H: 40, mark: 0x50, page: 0x7ff8, units: 2, version: 2, spec: true };
const Y27: Lay = { H: 56, mark: 0x60, page: 0xfff8, units: 4, version: 3, spec: false };

const dv = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

interface RecOpts {
  cls: number;
  key?: [number, number];
  count?: number;
  aux?: boolean;
  color?: number;
  /** the u32 at 28 of the header: a macro number or a placement's number */
  hdr28?: number;
  payload?: Uint8Array;
}

/** One element record: its header (§3) with the count and length fields, then its payload past the header. */
function record(L: Lay, o: RecOpts): Uint8Array {
  const count = o.count ?? 0;
  const p = o.payload ?? new Uint8Array(0);
  const size = Math.ceil(Math.max(16 * count, p.length) / 8) * 8;
  const out = new Uint8Array(L.H + size);
  out.set(p, L.H);
  const v = dv(out);
  out[0] = 0x08;
  out[1] = o.aux ? 1 : 0;
  out[4] = o.cls;
  out[7] = L.mark;
  v.setUint16(12, o.key?.[1] ?? 0, true);
  v.setUint16(14, count, true);
  const n8 = (size - 16 * count) / 8;
  if (L.spec) {
    out[17] = (n8 >> 16) & 0xff;
    out[18] = n8 & 0xff;
    out[19] = (n8 >> 8) & 0xff;
  } else {
    out[17] = n8 & 0xff;
    out[18] = (n8 >> 8) & 0xff;
    out[19] = (n8 >> 16) & 0xff;
  }
  v.setUint16(20, o.color ?? 0, true);
  v.setUint32(24, o.key?.[0] ?? 0, true);
  if (o.hdr28 !== undefined) v.setUint32(28, o.hdr28, true);
  return out;
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** A body record (§5): its payload past the header, laid out as the reader reads it. */
interface BodyOpts {
  key: [number, number];
  aux?: boolean;
  color?: number;
  kind: number;
  form: number;
  v: number;
  nm?: 0 | 12;
  matrix?: number[];
  /** stored vertices (slot 0 first for kind 4, which leaves it unused) */
  verts: number[][];
  box?: number[];
  edges?: [number, number][];
  sizes?: number[];
  entries?: number[];
  f?: number;
}
function body(L: Lay, o: BodyOpts): Uint8Array {
  const nm = o.nm ?? 0;
  const h = 24 + 8 * nm;
  const verticesAt = h + (o.kind === 0 ? 24 : 32);
  const boxAt = verticesAt + 24 * o.verts.length;
  const topoAt = boxAt + 48;
  const e = o.edges?.length ?? 0;
  // a prism has one face list entry (f = 1) unless the test says otherwise; f = 0 is a body without faces
  const f = o.f ?? o.sizes?.length ?? 1;
  const l = o.entries?.length ?? 0;
  const pl = new Uint8Array(topoAt + 8 * e + 8 * f + 8 * l + 8);
  const p = dv(pl);
  pl[0] = 0x1e;
  pl[1] = nm;
  pl[2] = 0x03;
  pl[3] = o.kind;
  for (let i = 0; i < nm; i++) p.setFloat64(24 + 8 * i, o.matrix?.[i] ?? (i % 5 === 0 ? 1 : 0), true);
  p.setUint16(h, o.form, true);
  p.setInt32(h + 4, o.v, true);
  p.setUint32(h + 8, e, true);
  p.setUint32(h + 12, f, true);
  p.setUint32(h + 16, l, true);
  o.verts.forEach((q, i) => {
    for (let k = 0; k < 3; k++) p.setFloat64(verticesAt + 24 * i + 8 * k, q[k] ?? 0, true);
  });
  for (let i = 0; i < 6; i++) p.setFloat64(boxAt + 8 * i, o.box?.[i] ?? 0, true);
  (o.edges ?? []).forEach(([a, b], i) => {
    p.setInt32(topoAt + 8 * i, a, true);
    p.setInt32(topoAt + 8 * i + 4, b, true);
  });
  (o.sizes ?? []).forEach((s, i) => p.setFloat64(topoAt + 8 * e + 8 * i, s, true));
  (o.entries ?? []).forEach((k, i) => p.setFloat64(topoAt + 8 * e + 8 * f + 8 * i, k, true));
  return record(L, { cls: 0xc6, key: o.key, aux: o.aux, color: o.color, payload: pl });
}

/** Faces (each a list of loops of 1-based vertex indices) as the edge table and loop entries of §5.3. */
function topology(faces: number[][][]): { edges: [number, number][]; sizes: number[]; entries: number[] } {
  const edges: [number, number][] = [];
  const index = new Map<string, number>();
  const sizes: number[] = [];
  const entries: number[] = [];
  for (const face of faces) {
    let size = 0;
    for (const cycle of face) {
      for (let i = 0; i < cycle.length; i++) {
        const a = cycle[i]!;
        const b = cycle[(i + 1) % cycle.length]!;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        let idx = index.get(key);
        if (idx === undefined) {
          edges.push([a, b]);
          idx = edges.length;
          index.set(key, idx);
        }
        const [sa, sb] = edges[idx - 1]!;
        entries.push(sa === a && sb === b ? idx : -idx);
        size++;
      }
    }
    sizes.push(size);
  }
  return { edges, sizes, entries };
}

const CUBE_FACES: number[][][] = [
  [[1, 2, 3, 4]],
  [[5, 6, 7, 8]],
  [[1, 2, 6, 5]],
  [[2, 3, 7, 6]],
  [[3, 4, 8, 7]],
  [[4, 1, 5, 8]],
];

/** A random body of one of the forms and kinds the reader reads, or one it doesn't. */
function randomBody(L: Lay): Uint8Array {
  const key: [number, number] = rand() < 0.2 ? [0, 0] : [1 + int(6), 1 + int(5)];
  const aux = rand() < 0.2;
  const color = pick([0, 0, 1, 2, 3, 7, 300]);
  const nm = rand() < 0.3 ? (12 as const) : (0 as const);
  const matrix = nm ? [1, 0, 0, 0, 1, 0, 0, 0, 1, 100 * rand(), 50 * rand(), 0] : undefined;
  const kindChoice = int(14);
  if (kindChoice < 4) {
    // a prism of form 0x0301 with sides
    const hh = 3 + int(6);
    const verts: number[][] = [];
    for (let i = 0; i < hh; i++) verts.push([coord(), coord(), 0]);
    for (let i = 0; i < hh; i++) verts.push([verts[i]![0]!, verts[i]![1]!, 3000 + coord() / 10]);
    return body(L, { key, aux, color, nm, matrix, kind: 0, form: 0x0301, v: -2 * hh, verts, box: [-1e4, -1e4, 0, 1e4, 1e4, 3000] });
  }
  if (kindChoice < 5) {
    // a prism of form 0x0301 without sides, and one of another form that isn't read (unreadable)
    const hh = 3 + int(4);
    const verts: number[][] = [];
    for (let i = 0; i < 2 * hh; i++) verts.push([coord(), coord(), coord()]);
    return body(L, { key, aux, color, nm, matrix, kind: 0, form: 0x0301, v: 2 * hh, verts });
  }
  if (kindChoice < 6) {
    const verts: number[][] = [];
    for (let i = 0; i < 8; i++) verts.push([coord(), coord(), coord()]);
    return body(L, { key, aux, color, kind: 0, form: 0x0302, v: -8, verts });
  }
  if (kindChoice < 7) {
    // kind 1: a prism with the 8 constant bytes before the vertices
    const hh = 3 + int(4);
    const verts: number[][] = [];
    for (let i = 0; i < 2 * hh; i++) verts.push([coord(), coord(), coord()]);
    return body(L, { key, aux, color, nm, matrix, kind: 1, form: pick([0, 0x0301]), v: pick([-2 * hh, 2 * hh]), verts });
  }
  if (kindChoice < 9) {
    // kind 4: an explicit boundary, the cube or a face with a hole (slot 0 unused)
    const faces = rand() < 0.5 ? CUBE_FACES : [[[1, 2, 3, 4], [5, 6, 7]]];
    const n = faces === CUBE_FACES ? 8 : 7;
    const verts: number[][] = [[0, 0, 0]];
    for (let i = 0; i < n; i++) verts.push([coord() / 10, coord() / 10, i === 4 ? 0 : coord() / 10]);
    const t = topology(faces);
    return body(L, { key, aux, color, nm, matrix, kind: 4, form: 0, v: n, verts, box: [-1e3, -1e3, -1e3, 1e3, 1e3, 1e3], ...t, f: t.sizes.length });
  }
  if (kindChoice < 10) {
    // an open surface (form 0x0201, kind 0): explicit faces indexed from 1 over |V| stored vertices
    const faces = [[[1, 2, 3]]];
    const verts = [
      [coord(), coord(), 0],
      [coord(), coord(), 0],
      [coord(), coord(), 10],
    ];
    const t = topology(faces);
    return body(L, { key, aux, color, kind: 0, form: 0x0201, v: 3, verts, ...t, f: t.sizes.length });
  }
  if (kindChoice < 11) {
    return body(L, { key, aux, color, kind: 0, form: 0x0701, v: 4, verts: [[0, 0, 0]] });
  }
  if (kindChoice < 12) {
    // no faces: f = 0
    return body(L, { key, aux, color, kind: 4, form: 0, v: 3, verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], f: 0 });
  }
  if (kindChoice < 13) {
    // a body with a kind the reader doesn't read, or an unknown count of bytes
    return body(L, { key, aux, color, kind: 2, form: 0, v: 4, verts: [[0, 0, 0]] });
  }
  // an explicit boundary whose records point out of range (edge 9 of 3)
  const verts: number[][] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return body(L, { key, aux, color, kind: 4, form: 0, v: 3, verts, edges: [[1, 2], [2, 3], [3, 9]], sizes: [3], entries: [1, 2, 3] });
}

function utf16(s: string, units: number): Uint8Array {
  const out = new Uint8Array(2 * units);
  for (let i = 0; i < Math.min(s.length, units); i++) {
    out[2 * i] = s.charCodeAt(i) & 0xff;
    out[2 * i + 1] = s.charCodeAt(i) >> 8;
  }
  return out;
}

const NAMES = ["Wall", "Door 1", "Slab\\", "Column", "Window", "  ", "", "Ünïcode", "Beam", "Stair part"];

/** An element record (§8.2): name, quantities and the type mark, or a record without the `||||` mark. */
function element(L: Lay, key: [number, number]): Uint8Array {
  const pl = new Uint8Array(300);
  if (rand() < 0.85) pl.set([0x7c, 0x7c, 0x7c, 0x7c], 8);
  pl.set(utf16(pick(NAMES), 36), 32);
  const dvp = dv(pl);
  for (let i = 0; i < 5; i++) dvp.setFloat64(104 + 8 * i, rand() * 4, true);
  pl[280] = pick([0x81, 0x41, 0]);
  pl[282] = pick([1, 1, 3, 4, 6, 7, 0x0a, 0x5a]);
  pl[283] = pick([1, 1, 2, 3, 0x16, 0x17, 0]);
  return record(L, { cls: pick([0xef, 0xef, 0x6f]), key, payload: pl });
}

/** A placement (0xEB, §9.2): its number, name, and the matrix in its last 104 bytes. */
function placement(L: Lay, number: number): Uint8Array {
  const pl = new Uint8Array(160);
  if (rand() < 0.9) pl.set([0x7c, 0x7c, 0x7c, 0x7c], 8);
  pl.set(utf16(pick(NAMES), 32), 16);
  const dvp = dv(pl);
  for (let i = 0; i < 12; i++) dvp.setFloat64(pl.length - 104 + 8 * i, i % 4 === 0 ? 1 : rand() * 100, true);
  return record(L, { cls: 0xeb, hdr28: number, payload: pl });
}

/** A macro definition (0x5A, §9.1): its name, and its representation (0x50) with the bodies of its 3D form. */
function macroWith(L: Lay, number: number, recs: Uint8Array[]): Uint8Array {
  const bodies = concat(recs);
  const rep = new Uint8Array(176 + bodies.length);
  rep[41] = 1;
  rep.set(bodies, 176);
  const repRec = record(L, { cls: 0x50, payload: rep });
  const pl = new Uint8Array(64 + repRec.length);
  if (rand() < 0.9) pl.set([0x7c, 0x7c, 0x7c, 0x7c], 8);
  pl.set(utf16(pick(NAMES), 16), 32);
  pl.set(repRec, 64);
  return record(L, { cls: 0x5a, hdr28: number, payload: pl });
}

function line(L: Lay, key: [number, number]): Uint8Array {
  const n = rand() < 0.6 ? 2 : 2 + int(5);
  const cls = n === 2 && rand() < 0.5 ? 0x82 : 0x84;
  const pl = new Uint8Array(16 * n);
  const dvp = dv(pl);
  for (let i = 0; i < n; i++) {
    dvp.setFloat64(16 * i, rand() < 0.02 ? 2e7 : coord(), true);
    dvp.setFloat64(16 * i + 8, coord(), true);
  }
  return record(L, { cls: rand() < 0.05 ? 0x82 : cls, key, count: n, payload: pl });
}

function arc(L: Lay, key: [number, number]): Uint8Array {
  const pl = new Uint8Array(40);
  const dvp = dv(pl);
  const radius = rand() < 0.1 ? -1 : 100 + rand() * 900;
  [coord(), coord(), rand() * 6, radius, rand() < 0.8 ? radius : 2 * radius].forEach((x, i) => dvp.setFloat64(8 * i, x, true));
  return record(L, { cls: 0x88, key, count: 1, payload: pl });
}

const TEXTS = ["Kitchen", "Room 1.02", "Ab", "x", "2,50 m²", "  ", "Ünit"];
function text(L: Lay, key: [number, number]): Uint8Array {
  const pl = new Uint8Array(240);
  const dvp = dv(pl);
  for (let i = 0; i < 14; i++) dvp.setFloat64(8 * i, coord() / 4, true);
  dvp.setFloat64(144, rand() < 0.9 ? 35 : -1, true);
  dvp.setFloat64(152, rand() < 0.9 ? 25 : 0, true);
  const s = utf16(pick(TEXTS), 16);
  const at = rand() < 0.5 ? 112 : 128;
  pl.set(s, at);
  return record(L, { cls: 0x8c, key, count: 7, payload: pl });
}

/** An attribute block (§3 item 2) with `k` bytes of data. */
function attribute(k: number): Uint8Array {
  const out = new Uint8Array(8 + Math.ceil((2 * k) / 8) * 8);
  out[2] = k;
  out[6] = 0xbe;
  for (let i = 8; i < out.length; i++) out[i] = int(256);
  return out;
}

/** A random drawing file of one layout: its records in sequence, with padding, attributes and junk between them. */
function drawingFile(L: Lay, name: string, items: number): Uint8Array {
  const parts: Uint8Array[] = [];
  const keys: [number, number][] = [];
  const numbers: number[] = [];
  for (let i = 0; i < items; i++) {
    const key: [number, number] = [1 + int(6), 1 + int(5)];
    const c = int(40);
    if (c < 10) parts.push(randomBody(L));
    else if (c < 14) parts.push(element(L, key));
    else if (c < 16) {
      const number = 1 + int(4);
      numbers.push(number);
      const recs = Array.from({ length: 1 + int(3) }, () => randomBody(L));
      parts.push(macroWith(L, number, recs));
      // Allplan 2027 writes a copy of the bodies at the top level with key 0 (the reader matches them by their bytes past the header)
      if (!L.spec && rand() < 0.7)
        for (const r of recs) {
          const c0 = r.slice();
          dv(c0).setUint32(24, 0, true);
          parts.push(c0);
        }
    } else if (c < 20) parts.push(placement(L, numbers.length && rand() < 0.8 ? pick(numbers) : 1 + int(9)));
    else if (c < 24) parts.push(line(L, key));
    else if (c < 26) parts.push(arc(L, key));
    else if (c < 28) parts.push(text(L, key));
    else if (c < 30) parts.push(new Uint8Array(8 * (1 + int(3))));
    else if (c < 31) parts.push(attribute(int(12)));
    else if (c < 33) parts.push(Uint8Array.from({ length: 4 + int(40) }, () => int(256)));
    else parts.push(randomBody(L));
    keys.push(key);
  }
  return drawingStream(L, name, concat(parts));
}

/** The file around a stream of element records: its header, its name page, and its pages (or table, in 2027). */
function drawingStream(L: Lay, name: string, stream: Uint8Array): Uint8Array {
  const streamPages = Math.max(1, Math.ceil(stream.length / L.page));
  if (L.spec) {
    const pages = 2 + streamPages + 1;
    const file = new Uint8Array(12 + pages * L.page);
    const v = dv(file);
    file.set([0x52, 0x02]);
    v.setUint16(2, L.version, true);
    v.setUint16(4, L.page, true);
    v.setUint16(8, pages * L.units, true);
    file[10] = 8;
    file[11] = 8;
    file.set(utf16(name, 70), 12 + L.page + 4);
    file.set(stream, 12 + 2 * L.page);
    return file;
  }
  // Allplan 2027: the name on page 1, the stream on pages 2.. listed in the table after the last page
  const pages = 2 + streamPages;
  const tableAt = 12 + pages * L.page;
  const file = new Uint8Array(tableAt + 64);
  const v = dv(file);
  file.set([0x52, 0x02]);
  v.setUint16(2, L.version, true);
  v.setUint16(4, L.page, true);
  v.setUint16(8, pages * L.units, true);
  file[10] = 8;
  file[11] = 8;
  file.set(utf16(name, 70), 12 + L.page + 4);
  for (let i = 0; i < streamPages; i++) {
    const at = 12 + (2 + i) * L.page;
    file.set(stream.subarray(i * L.page, Math.min(stream.length, (i + 1) * L.page)), at);
  }
  v.setUint16(tableAt, 1, true);
  for (let i = 1; i <= streamPages && i < 16; i++) v.setUint16(tableAt + 2 * i, 1 + i, true);
  return file;
}

/** The same file cut short, or with a few bytes changed. */
function cut(b: Uint8Array): Uint8Array {
  return b.subarray(0, int(b.length + 1));
}
function changed(b: Uint8Array): Uint8Array {
  const out = b.slice();
  for (let i = 0, n = 1 + int(6); i < n; i++) out[int(out.length)] = int(256);
  return out;
}

// ---- sections ------------------------------------------------------------------------------------------------------

function sectionFiles(label: string, files: Uint8Array[]): void {
  const t0 = performance.now();
  const before = compared;
  for (const f of files) {
    compare(label, OP.readAllplan, [f], () => T.readAllplan(f));
    compare(label, OP.parseAllplan, [f, null], () => T.parseAllplan(f));
  }
  report(label, before, t0);
}

const t0 = performance.now();
{
  // errors and plain shapes: empty, short, a layout file, a wrong header, a drawing with nothing in it
  const npl = drawingStream(SPEC, "layout", new Uint8Array(0));
  npl[2] = 0;
  npl[3] = 0;
  const wrong = new Uint8Array(200).fill(0x41);
  wrong.set([0x52, 0x02], 0);
  const empty = drawingStream(SPEC, "empty", new Uint8Array(0));
  const named = drawingStream(SPEC, "Only padding", new Uint8Array(64));
  sectionFiles("error and shape files", [new Uint8Array(0), new Uint8Array(11), npl, wrong, empty, named, new Uint8Array([0x52, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 8, 8])]);
}

const made: Uint8Array[] = [];
for (let k = 0; k < 1400; k++) made.push(drawingFile(SPEC, `Ground floor ${k}`, 4 + int(28)));
for (let k = 0; k < 600; k++) made.push(drawingFile(Y27, `Level ${k}`, 4 + int(28)));
sectionFiles("made-up drawing files", made);
const variants: Uint8Array[] = [];
for (const f of made.slice(0, 1000)) variants.push(cut(f), changed(f));
sectionFiles("made-up files cut or changed", variants);

// the public samples (each with its project's animation.cfg, when it has one)
const SAMPLES = process.env.ALLPLAN_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/allplan");
function listNdw(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listNdw(p, out);
    else if (/\.ndw$/i.test(e.name)) out.push(p);
  }
  return out;
}
const sampleFiles = listNdw(SAMPLES, []).sort();
console.log(`     ${sampleFiles.length} drawing files in ${SAMPLES}`);
{
  const t1 = performance.now();
  const before = compared;
  let withColours = 0;
  for (const p of sampleFiles) {
    const f = new Uint8Array(readFileSync(p));
    compare(basename(p), OP.readAllplan, [f], () => T.readAllplan(f));
    const cfg = join(dirname(p), "animation.cfg");
    const colours = existsSync(cfg) ? colourTs(new Uint8Array(readFileSync(cfg))) : undefined;
    if (colours) withColours++;
    compare(basename(p), OP.parseAllplan, [f, colours ?? null], () => T.parseAllplan(f, colours));
  }
  console.log(`     ${withColours} of them read with a project's colour table`);
  report("public samples", before, t1);
}
const samplesDone = performance.now();

// colour tables: the samples' animation.cfg files, cut and changed, and made-up ones
{
  const t2 = performance.now();
  const before = compared;
  const cfgs: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "animation.cfg") cfgs.push(p);
    }
  };
  walk(SAMPLES);
  for (const p of cfgs) {
    const f = new Uint8Array(readFileSync(p));
    // each variant is made once, then given to both sides
    const short = cut(f);
    const altered = changed(f);
    compare(p, OP.readColourTable, [f], () => colourTs(f));
    compare(p, OP.readColourTable, [short], () => colourTs(short));
    compare(p, OP.readColourTable, [altered], () => colourTs(altered));
  }
  for (let k = 0; k < 300; k++) {
    const entries: Uint8Array[] = [];
    const gap = pick([2, 4]);
    const n = 1 + int(12);
    for (let i = 0; i < n; i++) {
      const num = int(100000);
      const name = utf16(`*${num}`, 2 + `${num}`.length);
      const len = new Uint8Array([name.length & 0xff, name.length >> 8]);
      const rgb = new Uint8Array([int(256), int(256), int(256)]);
      const numb = new Uint8Array([num & 0xff, (num >> 8) & 0xff, (num >> 16) & 0xff, (num >>> 24) & 0xff]);
      entries.push(concat([len, name, new Uint8Array(gap), numb, rgb, new Uint8Array(3)]));
    }
    const cfg = concat([new Uint8Array([1, 0, 1, 0, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11]), ...entries]);
    const short = cut(cfg);
    const altered = changed(cfg);
    compare(`made-up colour table ${k}`, OP.readColourTable, [cfg], () => colourTs(cfg));
    compare(`made-up colour table ${k} cut`, OP.readColourTable, [short], () => colourTs(short));
    compare(`made-up colour table ${k} changed`, OP.readColourTable, [altered], () => colourTs(altered));
  }
  report("colour tables", before, t2);
}

// one big drawing, timed: TS, then the wasm, each alone
{
  const parts: Uint8Array[] = [];
  for (let i = 0; i < 30000; i++) parts.push(randomPrism(i));
  const big = drawingStream(SPEC, "Big drawing", concat(parts));
  function randomPrism(i: number): Uint8Array {
    // a hexagon of radius 400 mm at the grid cell of this prism, 3 m high
    const hh = 6;
    const cx = (i % 100) * 1000;
    const cy = Math.floor(i / 100) * 1000;
    const ring = Array.from({ length: hh }, (_, k) => [cx + 400 * Math.cos((k * Math.PI) / 3), cy + 400 * Math.sin((k * Math.PI) / 3)]);
    const verts: number[][] = [...ring.map(([x, y]) => [x, y, 0]), ...ring.map(([x, y]) => [x, y, 3000])];
    return body(SPEC, { key: [1 + (i % 50), 1 + (i % 7)], kind: 0, form: 0x0301, v: -2 * hh, verts, color: i % 3 === 0 ? 7 : 0 });
  }
  // each alone: the first result is dropped before the second is timed
  const tsRun = performance.now();
  const tsOut = T.parseAllplan(big);
  const tsSecs = (performance.now() - tsRun) / 1000;
  const rsRun = performance.now();
  const rustOut = wasm.strict(OP.parseAllplan, [big, null]);
  const rustSecs = (performance.now() - rsRun) / 1000;
  const d = differ(rustOut, tsOut);
  check(!d, `big drawing (${(big.length / 1048576).toFixed(1)} MB, 30,000 prisms): the same model`);
  console.log(`     big drawing: TS ${tsSecs.toFixed(2)} s, wasm ${rustSecs.toFixed(2)} s`);
}

// routing: with the module taken away, index.ts's functions give read.ts's results
{
  const probe = made[0]!;
  const cfg = sampleFiles.map((p) => join(dirname(p), "animation.cfg")).find((c) => existsSync(c));
  const colours = cfg ? colourTs(new Uint8Array(readFileSync(cfg))) : undefined;
  await wasm.use(null);
  check(!wasm.inUse(), "without the module, the slot is off");
  const same = (a: unknown, b: unknown): boolean => !differ(a, b);
  check(same(R.parseAllplan(probe, colours), T.parseAllplan(probe, colours)), "routing: parseAllplan gives read.ts's model");
  check(same(R.readAllplan(probe), T.readAllplan(probe)), "routing: readAllplan gives read.ts's drawing");
  check(same(R.readColourTable(new Uint8Array(0)), colourTs(new Uint8Array(0))), "routing: readColourTable gives the colour reader's table");
  await wasm.use(bytes);
  check(wasm.inUse(), "routing: the module is back");
  check(same(R.parseAllplan(probe, colours), T.parseAllplan(probe, colours)), "routing: with the module, parseAllplan still gives read.ts's model");
}

console.log("     reached by the drawings that read (summed over all of them):");
for (const [k, n] of Object.entries(reached)) console.log(`       ${k}: ${n.toLocaleString("en")}`);
check(compared > 0, `${compared.toLocaleString("en")} comparisons in all`);
check(!firstDiff, `every comparison to the bit${firstDiff ? `: first difference ${firstDiff}` : ""}`);
console.log(`     total ${((performance.now() - t0) / 1000).toFixed(1)} s (samples ${((samplesDone - t0) / 1000).toFixed(1)} s to the sample sweep's end)`);
if (failures) {
  console.log(`${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("all allplanWasm checks passed");
