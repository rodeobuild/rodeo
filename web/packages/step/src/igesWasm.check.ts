// Checks step.wasm's IGES text side (rust/src/iges.rs, igeswire.rs, the probe operations 20 to 29 in igesprobe.rs)
// against igesRead.ts and igesWire.ts, to the bit, or the same error. Run from web/:
//   npx tsx packages/step/src/igesWasm.check.ts </dev/null
// On the public IGES samples (IGES_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/iges, recursively), on
// made-up IGES files that exercise every entity type the readers read (lines, arcs, conics, splines, NURBS curves and
// surfaces, notes, levels, properties, colours, units by flag and by name, Hollerith strings with delimiters in them,
// custom delimiters, subfigures, composites, solids), on the same files cut short and with columns changed, and on
// made-up records for fieldsOf. The largest sample is timed both ways. IGES_WASM_ROUNDS scales the made-up files
// (default 1).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { decodeLatin1, differ, HandedToTypeScript } from "@rodeo.build/format";
import * as R from "./igesRead.ts";
import * as W from "./igesWire.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function fail(what: string): void {
  failures++;
  if (failures <= 30) console.log(`FAIL ${what}`);
}

const bytes = readFileSync(new URL("../step.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) throw new Error("step.wasm did not start");
console.log(`ok   step.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Out = { ok: unknown } | { error: string } | { trap: string } | { handed: string };

/** Runs f: its value, or the message it threw; a trap and a hand-off to the TypeScript are told apart. */
function run(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handed = 0;
const perOp = new Map<number, number>();
/** How often the made-up and sample files reach each path (files with a non-zero count), and each type's entities. */
const cover = new Map<string, number>();
const bump = (k: string, n: number): void => {
  if (n > 0) cover.set(k, (cover.get(k) ?? 0) + 1);
};
const entityTypes = new Map<number, number>();
const drawnKinds = new Set<string>();

/** Op `op` on `input` against the TypeScript `ts`: the same value to the bit, or the same error. */
function compare(op: number, input: unknown, what: string, ts: () => unknown): void {
  compared++;
  perOp.set(op, (perOp.get(op) ?? 0) + 1);
  const a = run(ts);
  const b = run(() => wasm.strict(op, input));
  if ("handed" in b) {
    handed++;
    return;
  }
  if ("trap" in b) return fail(`${what}: the module traps: ${b.trap}`);
  if ("trap" in a || "handed" in a) return fail(`${what}: the TypeScript ${"trap" in a ? "traps" : "hands over"}`);
  if ("error" in a || "error" in b) {
    if ("error" in a && "error" in b && a.error === b.error) return;
    return fail(`${what}: error ${"error" in a ? JSON.stringify(a.error) : "none"} is not ${"error" in b ? JSON.stringify(b.error) : "a value"}`);
  }
  const d = differ(a.ok, b.ok);
  if (d) fail(`${what}: ${d}`);
}

// ---- the TypeScript side of each probe: plain values in the probe's own shape -------------------------------

/** A read file as the probe gives it: its Map as pairs. */
function plainFile(f: R.IgesFile): unknown {
  return { global: f.global, entities: [...f.entities.entries()], missing: f.missing };
}

/** Per-entity functions on every entity, as probe 21 gives them. */
function perEntityTs(f: R.IgesFile): unknown {
  const out: unknown[] = [];
  for (const e of f.entities.values()) {
    out.push({
      pointer: e.pointer,
      lineEnds: R.lineEnds(e) ?? null,
      curvePoints: R.curvePoints(e) ?? null,
      arcSamples: R.arcSamples(e, 64),
      conicSamples: R.conicSamples(e, 64),
      curveSamples: R.curveSamples(e, 64) ?? null,
      patchCorners: R.patchCorners(e) ?? null,
      vertexList: R.vertexList(e),
      edgeList: R.edgeList(e),
      loopEdges: R.loopEdges(e),
      notesOfEntity: R.notesOfEntity(e),
      cubicSplineSamples: W.cubicSplineSamples(e, 8) ?? null,
      propertiesAt0: R.propertiesAt(e, 0),
      propertiesAt3: R.propertiesAt(e, 3),
      nameOf: R.nameOf(f, e.pointer),
      colourOf: R.colourOf(f, e.pointer) ?? null,
    });
  }
  return out;
}

/**
 * read.ts's IGES text side as operation 55 gives it, each part read as read.ts read it before the operation: levelsOfIges
 * (its own reading, a throw anywhere giving null), wireOfBytes, and unitScaled's sizes (rawDiagonal and the unit, or none
 * when the text doesn't read). read.ts decodes with TextDecoder("latin1"), as here.
 */
function textSideTs(data: Uint8Array): unknown {
  const decode = () => R.readIgesText(new TextDecoder("latin1").decode(data));
  let file: R.IgesFile | null;
  try {
    file = decode();
  } catch {
    file = null;
  }
  let levels: unknown = null;
  try {
    const f = decode();
    const list = R.levelledOf(f);
    levels = list.some((l) => l.level !== 0) ? { list, unitMm: R.unitMillimetresOf(f.global), names: R.levelNamesOf(f) } : null;
  } catch {
    levels = null;
  }
  return { readable: file !== null, levels, wire: W.wireOfBytes(data), raw: file ? (R.rawDiagonal(file) ?? null) : null, unitMm: file ? R.unitMillimetresOf(file.global) : null };
}

/** Runs one file through every probe that takes its bytes, against the TypeScript. */
function checkFile(data: Uint8Array, what: string, perFile = true): void {
  const text = decodeLatin1(data);
  compare(55, [data], `${what} op 55 readIges's text side`, () => textSideTs(data));
  compare(20, data, `${what} op 20 readIgesText`, () => plainFile(R.readIgesText(text)));
  let f: R.IgesFile | null = null;
  try {
    f = R.readIgesText(text);
  } catch {
    f = null;
  }
  // the readers past readIgesText only apply to a file it reads
  if (!f) {
    for (const op of [21, 22, 23, 24, 25, 26, 27]) compare(op, data, `${what} op ${op}`, () => R.readIgesText(text));
    compare(28, data, `${what} op 28 wireOfBytes`, () => W.wireOfBytes(data));
    return;
  }
  const file = f;
  compare(21, data, `${what} op 21 per entity`, () => perEntityTs(file));
  for (const e of file.entities.values()) entityTypes.set(e.type, (entityTypes.get(e.type) ?? 0) + 1);
  bump("solids", R.solidsOf(file).length);
  bump("trimmed surfaces", R.trimmedOf(file).length);
  bump("notes", R.notesOf(file).length);
  bump("polylines", R.polylinesOf(file).length);
  bump("levelled parts", R.levelledOf(file).length);
  bump("level names", R.levelNamesOf(file).size);
  bump("missing pointers", file.missing.length);
  const wire = W.wireOfBytes(data);
  if (wire) {
    bump("wire lines", wire.lines.length);
    bump("wire points", wire.points.length);
    bump("wire texts", wire.texts.length);
    bump("wire skipped", Object.keys(wire.skipped).length);
    for (const k of Object.keys(wire.drawn)) drawnKinds.add(k);
  }
  if (!perFile) return;
  compare(22, data, `${what} op 22 solidsOf`, () => R.solidsOf(file));
  compare(23, data, `${what} op 23 trimmedOf`, () => R.trimmedOf(file));
  compare(24, data, `${what} op 24 notesOf`, () => R.notesOf(file));
  compare(25, data, `${what} op 25 polylinesOf`, () => R.polylinesOf(file));
  compare(26, data, `${what} op 26 levelledOf`, () => R.levelledOf(file));
  compare(27, data, `${what} op 27 levelNamesOf`, () => [...R.levelNamesOf(file)]);
  compare(28, data, `${what} op 28 wireOfBytes`, () => W.wireOfBytes(data));
  compare(29, [4, data], `${what} misc 4 rawDiagonal`, () => R.rawDiagonal(file) ?? null);
  compare(29, [3, data], `${what} misc 3 unitMillimetresOf`, () => R.unitMillimetresOf(file.global));
  const levels = R.levelledOf(file);
  compare(29, [6, data, R.unitMillimetresOf(file.global), "", [0, 0, 0], [10, 10, 10]], `${what} misc 6 levelOfPart`, () =>
    R.levelOfPart(levels, R.unitMillimetresOf(file.global), "", { lo: [0, 0, 0], hi: [10, 10, 10] }),
  );
  if (levels[0]) {
    const l = levels[0];
    compare(29, [6, data, 25.4, l.name, l.lo, l.hi], `${what} misc 6 levelOfPart named`, () =>
      R.levelOfPart(levels, 25.4, l.name, { lo: l.lo, hi: l.hi }),
    );
  }
  const w = W.wireOfBytes(data);
  if (w) compare(29, [7, data], `${what} misc 7 textShapesOf`, () => W.textShapesOf(w));
}

// ---- made-up files ---------------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failing file can be run again. */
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

interface Gen {
  r(): number;
  pick<T>(xs: readonly T[]): T;
  int(lo: number, hi: number): number;
  num(): number;
}

function gen(seed: number): Gen {
  const r = rng(seed);
  return {
    r,
    pick: <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T,
    int: (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)),
    num: () => Math.round((r() * 200 - 100) * 1000) / 1000,
  };
}

/** A number as an IGES file writes it: plain, fixed, a D or E exponent, or a leading point. */
function fmt(g: Gen, x: number): string {
  const k = g.int(0, 9);
  if (k < 3) return String(Math.round(x));
  if (k < 5) return x.toFixed(3);
  if (k === 5) return x.toExponential(4).toUpperCase().replace("E", "D");
  if (k === 6) return x.toExponential(3);
  if (k === 7) return `${x}`.replace(/^(-?)0\./, "$1.");
  if (k === 8) return `+${Math.abs(Math.round(x))}`;
  return x.toFixed(2);
}

/** A Hollerith string with a count, which may hold the delimiters. */
function hol(s: string): string {
  return `${s.length}H${s}`;
}

/** A parameter: a number, text (plain or Hollerith), or nothing. */
function param(g: Gen, x: number | string | null): string {
  if (x === null) return "";
  if (typeof x === "number") return fmt(g, x);
  if (g.r() < 0.5) return hol(x);
  return x;
}

interface Ent {
  type: number;
  form: number;
  level: number;
  colour: number;
  status: string;
  transform: number;
  params: (number | string | null)[];
}

/** The parameters for one entity type, shaped as the readers read them; `ref` is a pointer to an entity of the file. */
function paramsFor(g: Gen, type: number, form: number, ref: () => number, nameText: () => string, hasText: boolean): (number | string | null)[] {
  const n = () => g.num();
  const coords = (k: number): number[] => Array.from({ length: k }, n);
  switch (type) {
    case 110:
      return coords(6);
    case 100:
      return [n(), n(), n(), ...coords(4)];
    case 104: {
      const ellipse = g.r() < 0.7;
      const a = ellipse ? 1 + g.r() * 3 : g.num();
      const c = ellipse ? 1 + g.r() * 3 : g.num();
      const b = ellipse ? g.r() * 0.5 : g.num();
      return [a, b, c, g.num() / 10, g.num() / 10, -1 - g.r() * 4, n(), n(), n(), n(), n()];
    }
    case 106: {
      const cnt = g.int(0, 6);
      if (form === 12) return [0, cnt, ...coords(3 * cnt)];
      return [0, cnt, n(), ...coords(2 * cnt)];
    }
    case 112: {
      const segs = g.int(1, 4);
      const dims = g.r() < 0.5 ? 3 : 2;
      const knots = Array.from({ length: segs + 1 }, (_, i) => i);
      const groups = segs + (g.r() < 0.5 ? 1 : 0);
      const coefs = coords(4 * dims * groups);
      return [3, 2, 0, segs, ...knots, ...coefs];
    }
    case 116:
      return [n(), n(), n(), ref()];
    case 126: {
      const k = g.int(2, 5);
      const m = g.int(1, Math.min(3, k));
      const knots: number[] = [];
      let kv = 0;
      for (let i = 0; i < k + m + 2; i++) {
        kv += g.r() < 0.3 ? 0 : g.r();
        knots.push(kv);
      }
      const weights = Array.from({ length: k + 1 }, () => 0.5 + g.r());
      return [k, m, g.int(0, 1), g.int(0, 1), g.int(0, 1), g.int(0, 1), ...knots, ...weights, ...coords(3 * (k + 1))];
    }
    case 128: {
      const k1 = g.int(1, 3);
      const k2 = g.int(1, 3);
      const m1 = g.int(1, Math.min(2, k1));
      const m2 = g.int(1, Math.min(2, k2));
      const kn1 = Array.from({ length: k1 + m1 + 2 }, (_, i) => i);
      const kn2 = Array.from({ length: k2 + m2 + 2 }, (_, i) => i);
      const weights = Array.from({ length: (k1 + 1) * (k2 + 1) }, () => 1 + g.r());
      return [k1, k2, m1, m2, 0, 0, 0, 0, 0, ...kn1, ...kn2, ...weights, ...coords(3 * (k1 + 1) * (k2 + 1))];
    }
    case 142:
      return [0, ref(), ref(), ref(), 0];
    case 144: {
      const n2 = g.int(0, 2);
      const extra = Array.from({ length: n2 }, () => ref());
      return [ref(), 0, n2, ref(), ...extra, 0, g.int(0, 2), ...Array.from({ length: 2 }, () => ref())];
    }
    case 186:
      return [ref(), 1, 0, 0, g.int(0, 1), ref()];
    case 514: {
      const cnt = g.int(0, 3);
      const out: (number | string | null)[] = [cnt];
      for (let i = 0; i < cnt; i++) out.push(ref(), g.int(0, 1));
      return out;
    }
    case 510:
      return [ref(), 1, 1, ref()];
    case 508: {
      const cnt = g.int(0, 3);
      const out: (number | string | null)[] = [cnt];
      for (let i = 0; i < cnt; i++) out.push(0, ref(), g.int(1, 3), g.int(0, 1), g.int(0, 1) === 0 ? 0 : 1);
      return out;
    }
    case 504: {
      const cnt = g.int(0, 3);
      const out: (number | string | null)[] = [cnt];
      for (let i = 0; i < cnt; i++) out.push(ref(), ref(), g.int(1, 3), ref(), g.int(1, 3));
      return out;
    }
    case 502: {
      const cnt = g.int(0, 4);
      return [cnt, ...coords(3 * cnt)];
    }
    case 212: {
      const strings = g.int(1, 2);
      const out: (number | string | null)[] = [strings];
      for (let i = 0; i < strings; i++) {
        const text = nameText();
        out.push(text.length, n(), Math.abs(n()), 1002, 1.5708, g.r() < 0.8 ? 0 : 0.5, 0, 0, n(), n(), n(), text);
      }
      return out;
    }
    case 406:
      if (form === 3) return [2, g.int(1, 3), nameText()];
      if (form === 15) return [1, hasText ? nameText() : null];
      return [1, nameText()];
    case 314:
      return [g.int(0, 100), g.int(0, 100), g.int(0, 100), nameText()];
    case 124:
      return [1, 0, 0, n(), 0, 1, 0, n(), 0, 0, 1, n()];
    case 308:
      return [0, nameText(), 2, ref(), ref()];
    case 408:
      return [ref(), n(), n(), n(), g.r() < 0.2 ? 0 : 1 + g.r()];
    case 102: {
      const cnt = g.int(0, 3);
      return [cnt, ...Array.from({ length: cnt }, ref)];
    }
    default:
      return coords(g.int(0, 4));
  }
}

const TYPES = [110, 100, 104, 106, 112, 116, 126, 128, 142, 144, 186, 514, 510, 508, 504, 502, 212, 406, 314, 124, 308, 408, 102, 118, 200];
const FORMS = [0, 0, 0, 1, 2, 3, 11, 12, 15];

/** An IGES file's text: S, G, D, P and T lines of the given made-up entities, with the given delimiters. */
function makeFile(seed: number): string {
  const g = gen(seed);
  const pd = g.r() < 0.8 ? "," : g.pick(["/", "*", "|"]);
  const rd = g.r() < 0.8 ? ";" : g.pick(["!", "~"]);
  const count = g.int(2, 24);
  const pointers = Array.from({ length: count }, (_, k) => 2 * k + 1);
  const ref = (): number => {
    const k = g.r();
    if (k < 0.75) return g.pick(pointers);
    if (k < 0.85) return 0;
    return g.pick([-1, 9999, 1.5, 2]);
  };
  const names = ["PART", "Ebene 01", "A,B", "x;y", "", "LAYER-1", "123", "a H b"];
  const nameText = (): string => g.pick(names);
  const ents: Ent[] = [];
  for (let k = 0; k < count; k++) {
    const type = g.pick(TYPES);
    const form = type === 106 || type === 406 || type === 110 ? g.pick(FORMS) : type === 126 ? g.pick([0, 0, 1]) : 0;
    const level = g.r() < 0.2 ? 0 : g.int(1, 3);
    const colour = g.r() < 0.6 ? 0 : g.r() < 0.5 ? g.int(1, 7) : -g.int(1, 6) * 2 + 1;
    const status = `00${g.r() < 0.2 ? "01" : "00"}0000`;
    const transform = g.r() < 0.1 ? ref() : 0;
    const params = paramsFor(g, type, form, ref, nameText, g.r() < 0.7);
    ents.push({ type, form, level, colour, status, transform, params });
  }
  // a share of the files get a whole solid (vertices, an edge list, a loop, a face, a shell, the 186) and a trimmed
  // surface (a 128 patch, a 126 curve, a 142 boundary, the 144), with the pointers between them right
  if (count >= 10 && g.r() < 0.6) {
    const slots = [...Array(count).keys()].sort(() => g.r() - 0.5).slice(0, 10);
    const p = slots.map((k) => 2 * k + 1); // the pointers of the ten slots
    const set = (slot: number, type: number, params: (number | string | null)[]): void => {
      const e = ents[slot];
      if (!e) return;
      e.type = type;
      e.form = 0;
      e.params = params;
    };
    const [vl, el, lp, fc, sh, cu, bd, pt] = [p[0], p[1], p[2], p[3], p[4], p[6], p[7], p[9]];
    set(slots[0] ?? 0, 502, [3, 0, 0, 0, 10, 0, 0, 10, 10, 0]); // vertices
    set(slots[1] ?? 0, 504, [1, cu, vl, 1, vl, 3]); // an edge list: the curve, its ends
    set(slots[2] ?? 0, 508, [1, 0, el, 1, 1, 0]); // a loop: one edge, run forwards
    set(slots[3] ?? 0, 510, [0, 1, 1, lp]); // a face: its surface (none), its loop
    set(slots[4] ?? 0, 514, [1, fc, 1]); // a shell: one face, outward
    set(slots[5] ?? 0, 186, [sh, 1, 0, 0, 0]); // the solid
    set(slots[6] ?? 0, 126, [1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 10, 0, 0]); // a degree-1 curve
    set(slots[7] ?? 0, 142, [0, 0, 0, cu, 0]); // a trimmed surface's boundary, its model-space curve
    set(slots[8] ?? 0, 144, [pt, 0, 0, bd, 0, 0]); // the trimmed surface
    set(slots[9] ?? 0, 128, [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 10, 0, 0, 0, 10, 0, 10, 10, 0, 0, 10, 0]); // the patch
  }
  // the global section: the delimiters, then the fields the readers read (13 the unit flag, 14 its name, 22 the version)
  const unitFlag = g.pick(["1", "2", "4", "5", "6", "7", "8", "9", "10", "11", "3", "0", "2.0"]);
  const unitName = g.pick(["MM", "IN", "CM", "M", "FT", "UIN", "XX", "um"]);
  const fields: string[] = [`1H${pd}`, `1H${rd}`, hol("prod"), hol("file.igs"), hol("sys"), hol("pre"), "32", "38", "6", "308", "15", "38", "6", unitFlag, hol(unitName), "32", "0.0001", "10000.0", hol("20260101.000000"), "0.001", "100.0", hol("me"), g.pick(["11", "9", "6", "10"]), "5.3"];
  const gText = `${fields.join(pd)}${rd}`;
  const lines: string[] = [];
  const blank = " ".repeat(72);
  lines.push(`${blank}S${"1".padStart(7)}`);
  const gChunks = gText.match(/.{1,72}/gs) ?? [""];
  gChunks.forEach((c, i) => lines.push(`${c.padEnd(72)}G${String(i + 1).padStart(7)}`));
  // the directory: two lines per entity, nine 8-character fields each
  let seq = 0;
  const dirLines: string[] = [];
  const paramLines: string[] = [];
  ents.forEach((e, k) => {
    const pointer = 2 * k + 1;
    const body = [String(e.type), ...e.params.map((p) => param(g, p))].join(pd) + rd;
    const a = [e.type, 0, 0, 0, e.level, 0, e.transform, 0, e.status].map((v) => String(v).padStart(8));
    const b = [e.type, 1, e.colour, 0, e.form, 0, 0, 0, 0].map((v) => String(v).padStart(8));
    seq = pointer;
    dirLines.push(`${a.join("").slice(0, 72)}D${String(seq).padStart(7)}`);
    dirLines.push(`${b.join("").slice(0, 72)}D${String(seq + 1).padStart(7)}`);
    const chunks = body.match(/.{1,64}/gs) ?? [""];
    for (const c of chunks) paramLines.push(`${c.padEnd(64)}${String(pointer).padStart(8)}P${String(paramLines.length + 1).padStart(7)}`);
  });
  lines.push(...dirLines, ...paramLines);
  lines.push(`${blank}T${"1".padStart(7)}`);
  return lines.join(g.r() < 0.1 ? "\r\n" : "\n") + "\n";
}

/** The file cut short and with columns or characters changed, as the samples can be damaged. */
function mutate(seed: number, text: string): string {
  const g = gen(seed * 7919 + 13);
  let t = text;
  const k = g.int(0, 2);
  if (k === 0) t = t.slice(0, g.int(0, t.length));
  if (k === 1) {
    const chars = t.split("");
    const n = g.int(1, 12);
    for (let i = 0; i < n; i++) chars[g.int(0, chars.length - 1)] = g.pick(["0", "9", " ", ",", ";", "H", "D", "E", ".", "-", "+", "1", "ÿ", "\u0080", "x"]);
    t = chars.join("");
  }
  if (k === 2) {
    const lines = t.split("\n");
    const i = g.int(0, lines.length - 1);
    const line = lines[i] ?? "";
    const at = g.int(0, Math.max(0, line.length - 1));
    lines[i] = line.slice(0, at) + g.pick(["99999999", "-3", "1.5D+02", "2", "0", "1000000000000", ""]).padEnd(8).slice(0, 8) + line.slice(at + 8);
    t = lines.join("\n");
  }
  return t;
}

// ---- run ---------------------------------------------------------------------------------------------------------

const rounds = Number(process.env.IGES_WASM_ROUNDS ?? 1);
const files = 400 * rounds;

// made-up files, and mutants of them
const dump = process.env.IGES_DUMP;
for (let s = 1; s <= files; s++) {
  const text = makeFile(s);
  if (dump) writeFileSync(join(dump, `made-up-${s}.igs`), text, "latin1");
  checkFile(new Uint8Array(Buffer.from(text, "latin1")), `made-up ${s}`);
  if (s % 2 === 0) {
    const cut = mutate(s, text);
    checkFile(new Uint8Array(Buffer.from(cut, "latin1")), `made-up ${s} cut or changed`);
  }
}
console.log(`ok   ${files} made-up files and their cut or changed copies`);

// made-up records for fieldsOf: Hollerith counts, delimiters inside strings, spaces, D exponents, empty fields
const alphabet = ["0", "1", "2", "5", "9", "H", "H", " ", ",", ";", "/", "!", ".", "e", "E", "d", "D", "+", "-", "a", "é", "\u0080", " "];
for (let s = 1; s <= 3000 * rounds; s++) {
  const g = gen(s * 31);
  const len = g.int(0, 40);
  let rec = "";
  for (let i = 0; i < len; i++) rec += g.pick(alphabet);
  const pd = g.pick([",", "/"]);
  const rd = g.pick([";", "!"]);
  const data = new Uint8Array(Buffer.from(rec, "latin1"));
  compare(29, [0, data, pd.charCodeAt(0), rd.charCodeAt(0)], `fieldsOf ${s}`, () => R.fieldsOf(decodeLatin1(data), pd, rd));
}
console.log(`ok   ${3000 * rounds} made-up records through fieldsOf`);

// units by name and by flag, and unitCorrection
for (const name of ["MM", "mm", "In", "inch", "feet", "ft", "UIN", "um", "xx", "", "m", "KM", "mil", "Ünits", "ß"]) {
  compare(29, [1, name], `unitMillimetres ${name}`, () => R.unitMillimetres(name));
}
for (const flag of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 12, -1, 2.5, NaN]) {
  compare(29, [2, flag], `unitFlagMillimetres ${flag}`, () => R.unitFlagMillimetres(flag) ?? null);
}
for (let s = 1; s <= 500 * rounds; s++) {
  const g = gen(s * 97);
  const seen = g.r() * 1000;
  const raw = g.pick([g.r() * 1000, 1, 0, 25.4 * g.r()]);
  const expected = g.pick([1, 25.4, 304.8, 0.001]);
  compare(29, [5, seen, raw, expected], `unitCorrection ${s}`, () => {
    const c = R.unitCorrection(seen, raw, expected);
    return { factor: c.factor, applied: c.applied };
  });
}

// the largest sample, timed both ways; every sample, cut and changed, is checked the same way
const samplesDir = process.env.IGES_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/iges");
const sampleFiles: string[] = [];
function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (statSync(p).isFile()) sampleFiles.push(p);
  }
}
walk(samplesDir);
let biggest = "";
let biggestSize = 0;
for (const p of sampleFiles) {
  const data = new Uint8Array(readFileSync(p));
  if (data.length > biggestSize) {
    biggest = p;
    biggestSize = data.length;
  }
  checkFile(data, `sample ${p.slice(samplesDir.length + 1)}`);
  const cut = mutate(p.length, Buffer.from(data).toString("latin1"));
  checkFile(new Uint8Array(Buffer.from(cut, "latin1")), `sample ${p.slice(samplesDir.length + 1)} cut or changed`);
}
console.log(`ok   ${sampleFiles.length} public samples and their cut or changed copies (${samplesDir})`);

if (biggest) {
  const data = new Uint8Array(readFileSync(biggest));
  const text = decodeLatin1(data);
  const time = (f: () => unknown): number => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const tsMs = time(() => W.wireOfBytes(data));
  const rustMs = time(() => wasm.strict(28, data));
  console.log(`time ${biggest.slice(samplesDir.length + 1)} (${data.length.toLocaleString("en")} bytes): wireOfBytes ${rustMs.toFixed(1)} ms in Rust, ${tsMs.toFixed(1)} ms in TypeScript`);
  const tsRead = time(() => R.readIgesText(text));
  const rustRead = time(() => wasm.strict(20, data));
  console.log(`time readIgesText ${rustRead.toFixed(1)} ms in Rust, ${tsRead.toFixed(1)} ms in TypeScript`);
}

console.log(`cover ${[...cover.entries()].map(([k, n]) => `${k} ${n}`).join(", ")}`);
console.log(`cover entity types ${[...entityTypes.entries()].sort((a, b) => a[0] - b[0]).map(([t, n]) => `${t}:${n}`).join(" ")}`);
console.log(`cover drawn ${[...drawnKinds].sort().join(" ")}`);
console.log(`compared ${compared} outputs; ${handed} handed to the TypeScript`);
for (const [op, n] of [...perOp.entries()].sort((a, b) => a[0] - b[0])) console.log(`     op ${op}: ${n}`);
if (failures > 0) {
  console.log(`FAIL ${failures} differences`);
  process.exit(1);
}
console.log("ok   every output the same to the bit");
