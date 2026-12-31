// NURBS surfaces (type 113): moved, turned, mirrored and scaled with their body, its Parasolid part and their boxes
// (nurbsSurface.ts, xtMove.ts), and drawn from their points with no body (nurbsMesh.ts), in TypeScript and in the module, to
// the bit. A made-up part holding every type a part can, seeded maps, damaged data, and with the public vwx-rosetta files
// (VWX_ROSETTA, default ~/Desktop/openvwx-scratch/version-samples/vwx-rosetta/files) every surface in them, and those on
// a layer moved each way in the drawing, saved and opened again. Run from web/:
//   npx tsx packages/vwx/src/vwxNurbsSurface.check.ts

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { bodySections, bodyWire } from "./bodyWire.ts";
import { f64, setF64, setU16, setU32 } from "./bytes.ts";
import { Session } from "./edit.ts";
import { liftRecord, planMap, transformRecord, translateRecord, turnMap, type Turn3D } from "./encode.ts";
import * as M from "./model.ts";
import { objectTriangles } from "./model3d.ts";
import { isBareSurface, surfaceFaces } from "./nurbsMesh.ts";
import { boxAt, carrySurface, isSavedMesh, keptBox, moveSurfacePoints, NURBS_SURFACE, shiftSurfacePart, surfaceBox, type SurfacePart } from "./nurbsSurface.ts";
import { Rec } from "./records.ts";
import { wasm } from "./wasm.ts";
import { moveXt, XT_FIELDS, type Map3 } from "./xtMove.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

let failures = 0;
let compared = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
/** The module's answer to `op` against the TypeScript's, errors by their message. */
function both(op: number, args: unknown[], ts: () => unknown, what: string): void {
  const run = (f: () => unknown): unknown => {
    try {
      return f();
    } catch (e) {
      if (e instanceof HandedToTypeScript) throw e;
      return { error: (e as Error).message };
    }
  };
  compared++;
  const why = differ(run(() => wasm.strict(op, args)), run(ts));
  if (why) check(false, `${what}: ${why}`);
}

let seed = 1;
const random = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) / 2 ** 24;
const between = (a: number, b: number): number => a + (b - a) * random();

const turn = (axis: number, a: number): number[] => {
  const [s, c] = [Math.sin(a), Math.cos(a)];
  return axis === 2 ? [c, -s, 0, s, c, 0, 0, 0, 1] : [1, 0, 0, 0, c, -s, 0, s, c];
};
const times = (a: number[], b: number[]): number[] => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]));
const size = (x: number, y: number): number[] => [x, 0, 0, 0, y, 0, 0, 0, 1];
const MAPS: [string, Map3][] = [
  ["a shift", [...size(1, 1), 1234.5, -987.25, 300]],
  ["a turn in plan", [...turn(2, 0.6), 500, 100, 0]],
  ["a turn in 3D", [...times(turn(2, 0.6), turn(0, 1.1)), -50, 20, 1000]],
  ["a mirror", [...size(-1, 1), 300, 0, 0]],
  ["a turned mirror", [...times(turn(2, 2.5), size(1, -1)), 10, 20, -5]],
  ["a scale in plan", [...size(2, 2), 0, 0, 0]],
  ["a stretch", [...times(turn(2, 0.4), size(2.5, 0.5)), 5, 6, 7]],
  ["a mirrored stretch", [...times(size(-1.5, 0.7), turn(2, 1)), 5, 6, 0]],
];

// ---- a Parasolid part with every type in it --------------------------------------------------------------------------

type Values = Record<number, number | number[]>;
interface Made {
  type: number;
  /** the numbers of its last field, when their count varies */
  many?: number[];
  /** the values of some of its fields, by their place in the layout; the rest are zero, or a number for f and v */
  values?: Values;
}
/** The bytes of a part: its nodes numbered from 2, each type's layout the first time (0xff, or `edits` for a type). */
function part(nodes: readonly Made[], edits: Record<number, number[]> = PLAIN, base = 2): Uint8Array {
  const out: number[] = [];
  const raw = (n: number, write: (v: DataView) => void): void => {
    const b = new Uint8Array(n);
    write(new DataView(b.buffer));
    out.push(...b);
  };
  const u16 = (x: number): void => raw(2, (v) => v.setUint16(0, x));
  const i32 = (x: number): void => raw(4, (v) => v.setInt32(0, x));
  const text = (s: string): void => void out.push(...[...s].map((c) => c.charCodeAt(0)));
  const pointer = (x: number): void => {
    if (x < 32767) return u16(x);
    const hi = Math.floor(x / 32767);
    raw(4, (v) => (v.setInt16(0, -(x - 32767 * hi) - 1), v.setInt16(2, hi)));
  };
  out.push(0x50, 0x53, 0, 0);
  u16(3);
  text("abc");
  i32(23);
  text("SCH_1300000_13006".padStart(23, "_"));
  u16(200);
  i32(0);
  const met = new Set<number>();
  nodes.forEach(({ type, many, values = {} }, i) => {
    u16(type);
    if (!met.has(type)) out.push(...(edits[type] ?? [0xff]));
    met.add(type);
    if (many) i32(many.length);
    pointer(i + base);
    let k = 0;
    for (const word of XT_FIELDS[type].split(" ")) {
      const star = word[0] === "*";
      const letter = star ? word[1] : word[0];
      if (letter === "x") {
        k++;
        continue;
      }
      const [count, held] = star ? [1, many!.length] : /^.:/.test(word) ? [1, Number(word.slice(2))] : [Number(word.slice(1) || 1), 1];
      for (let c = 0; c < count; c++, k++) {
        const given = values[k];
        for (let h = 0; h < held; h++) {
          const own = star ? many![h] : Array.isArray(given) ? undefined : given;
          if (letter === "p") pointer(own ?? 0);
          else if (letter === "d") i32(own ?? 0);
          else if (letter === "n" || letter === "w") u16(own ?? 0);
          else if (letter === "c" || letter === "l" || letter === "u") out.push(own ?? 0);
          else {
            const list = Array.isArray(given) ? given : Array.from({ length: letter === "v" ? 3 : letter === "i" ? 2 : 1 }, () => own ?? between(-0.5, 0.5));
            for (const x of list) raw(8, (v) => v.setFloat64(0, x));
          }
        }
      }
    }
  });
  u16(1);
  pointer(0);
  return Uint8Array.from(out);
}

/** Type 70 as Vectorworks' schemas have it, without the two fields whose size isn't known (its base layout isn't read). */
const PLAIN: Record<number, number[]> = { 70: [7, ...[..."CCCCDCCDCZ"].map((c) => c.charCodeAt(0))] };
const LEFT_OUT = -31415800000000;
const [PLUS] = [0x2b];
const unit = (): number[] => {
  const v = [between(-1, 1), between(-1, 1), between(-1, 1)];
  return v.map((x) => x / Math.hypot(...v));
};
/** Two directions at right angles. */
const axes = (): [number[], number[]] => {
  const [n, a] = [unit(), unit()];
  const x = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
  return [n, x.map((v) => v / Math.hypot(...x))];
};
const numbers = (n: number): number[] => Array.from({ length: n }, () => between(-1, 1));

/** Nodes for a sheet body: one of every type, those with round shapes in it when `round`, its curves on each kind of surface. */
function everyType(round: boolean): Made[] {
  const nodes: Made[] = [];
  const add = (m: Made): number => nodes.push(m) + 1;
  add({ type: 12, values: { 12: 1, 14: 3, 15: 1 } });
  const surfaces: number[] = [];
  const [n, x] = axes();
  surfaces.push(add({ type: 50, values: { 6: PLUS, 8: n, 9: x } }));
  for (const [dim, rational] of [[3, 0], [4, 1]]) {
    const vertices = add({ type: 45, many: numbers(dim * 6) });
    const nurbs = add({ type: 126, values: { 10: rational, 13: round ? 2 : 8, 14: dim, 15: vertices } });
    const data = add({ type: 125 });
    surfaces.push(add({ type: 124, values: { 6: PLUS, 7: nurbs, 8: data } }));
  }
  if (round) {
    const [a, b, c, d] = [axes(), axes(), axes(), axes()];
    surfaces.push(add({ type: 51, values: { 6: PLUS, 8: a[0], 9: 0.1, 10: a[1] } }));
    surfaces.push(add({ type: 52, values: { 6: PLUS, 8: b[0], 9: 0.1, 10: 0.5, 11: 0.8, 12: b[1] } }));
    surfaces.push(add({ type: 53, values: { 6: PLUS, 8: 0.1, 9: c[0], 10: c[1] } }));
    surfaces.push(add({ type: 54, values: { 6: PLUS, 8: d[0], 9: 0.3, 10: 0.1, 11: d[1] } }));
    const [e, f] = [axes(), axes()];
    add({ type: 31, values: { 8: e[0], 9: e[1], 10: 0.2 } });
    add({ type: 32, values: { 8: f[0], 9: f[1], 10: 0.2, 11: 0.1 } });
  }
  for (const s of surfaces) {
    add({ type: 14, values: { 2: random() < 0.5 ? LEFT_OUT : 1e-8, 7: s, 8: PLUS } });
    for (const [dim, rational] of [[2, 0], [3, 1]]) {
      const vertices = add({ type: 45, many: numbers(dim * 4) });
      const nurbs = add({ type: 136, values: { 2: dim, 7: rational, 8: 1, 9: vertices } });
      const curve = add({ type: 134, values: { 6: PLUS, 7: nurbs } });
      const on = add({ type: 137, values: { 6: PLUS, 7: s, 8: curve, 10: random() < 0.5 ? LEFT_OUT : 1e-7 } });
      add({ type: 133, values: { 7: on, 8: numbers(3), 9: [LEFT_OUT, LEFT_OUT, LEFT_OUT], 10: 0, 11: 1 } });
    }
  }
  for (const [dim, rational] of [[3, 0], [4, 1]]) {
    const vertices = add({ type: 45, many: numbers(dim * 5) });
    const nurbs = add({ type: 136, values: { 2: dim, 7: rational, 8: round ? 1 : 4, 9: vertices } });
    add({ type: 134, values: { 6: PLUS, 7: nurbs } });
  }
  const line = add({ type: 30, values: { 6: PLUS, 8: unit() } });
  add({ type: 133, values: { 7: line, 10: -0.25, 11: 0.75 } });
  add({ type: 29 });
  add({ type: 16, values: { 2: 1e-6 } });
  add({ type: 18, values: { 6: 1e-6 } });
  add({ type: 80, many: [1, 2], values: { 3: 0 } });
  for (const type of [13, 15, 17, 19, 70, 135, 141]) add({ type });
  for (const type of [74, 79, 81, 82, 83, 84, 98, 127, 128]) add({ type, many: [1, 2, 3] });
  return nodes;
}

const movedPart = (xt: Uint8Array, m: Map3): { d: Uint8Array; r: unknown } => {
  const d = xt.slice();
  return { d, r: moveXt(d, m) };
};
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

for (const round of [false, true]) {
  const nodes = everyType(round);
  const types = new Set(nodes.map((k) => k.type));
  if (round) check(Object.keys(XT_FIELDS).every((t) => types.has(Number(t))), "the made-up part holds every type");
  for (const base of [2, 32_700]) {
    // (its pointers are from 2: past 32,767 only its own numbers are)
    const xt = part(base === 2 ? nodes : nodes.filter((k) => [12, 29, 30, 50, 80].includes(k.type)), PLAIN, base);
    for (const [what, m] of MAPS) {
      const stretches = /scale|stretch/.test(what);
      const { d, r } = movedPart(xt, m);
      check(r === (round && base === 2 && stretches ? "round" : null) && same(d, xt) === (r !== null), `${what} of a part ${round ? "with" : "without"} round shapes, numbered from ${base}: ${r ?? "moved"}`);
      both(468, [xt, m], () => movedPart(xt, m), what);
    }
  }
}

{
  // there and back is where it was, near enough
  const xt = part(everyType(true));
  const numbersOf = (d: Uint8Array): number[] => Array.from({ length: d.length - 7 }, (_, i) => new DataView(d.buffer, d.byteOffset).getFloat64(i));
  const there = movedPart(xt, MAPS[2][1]).d;
  const r = MAPS[2][1];
  const back = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => r[3 * j + i]));
  const home = movedPart(there, [...back, ...[0, 1, 2].map((i) => -(back[3 * i] * r[9] + back[3 * i + 1] * r[10] + back[3 * i + 2] * r[11]))]).d;
  const [a, b] = [numbersOf(xt), numbersOf(home)];
  // (every eight bytes are compared as a number: those that aren't one differ by nothing, or were never read as one)
  let off = 0;
  for (let i = 0; i < xt.length; i++) if (xt[i] !== home[i]) off = Math.max(off, Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].filter((k) => i - k >= 0 && i - k < a.length).map((k) => Math.abs(a[i - k] - b[i - k])).filter(Number.isFinite)));
  check(off < 1e-12, `turned in 3D and back, a part is as it was (${off.toExponential(1)})`);

  const solid = everyType(false);
  solid[0].values![14] = 1;
  const mirror = MAPS[3][1];
  const whole = part(solid);
  check(movedPart(whole, mirror).r === "unread" && movedPart(whole, MAPS[1][1]).r === null, "a solid isn't mirrored, but turns");
  both(468, [whole, mirror], () => movedPart(whole, mirror), "a solid mirrored");
  const wants = everyType(false).map((k) => (k.type === 80 ? { ...k, values: { 3: 1 } } : k));
  const hears = part(wants);
  check(movedPart(hears, MAPS[0][1]).r === "unread", "nor does a part go with an attribute that wants to hear of it");
  both(468, [hears, MAPS[0][1]], () => movedPart(hears, MAPS[0][1]), "an attribute that wants to hear");
}

{
  // layouts that a later schema changed: an attribute's owners (Vectorworks' own), and ones that can't be
  const letters = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
  const owners = (n: number): number[] => [7, ...letters("CCCCCDI"), 12, ...letters("legal_owners"), 0, 0, 0, n, 1, ...letters("l"), ...letters("CZ")];
  const line: Made = { type: 30, values: { 8: unit() } };
  const def = (extra: number): Uint8Array => {
    // the base layout's 14 owners, with as many more bytes as the changed one has
    const plain = part([line, { type: 80, many: [1, 2] }], { 80: owners(18) });
    const at = plain.length - 4 - 2 - 14;
    return Uint8Array.from([...plain.subarray(0, at), ...new Array(extra).fill(0), ...plain.subarray(at)]);
  };
  check(moveXt(def(3), MAPS[1][1]) === null, "a part whose attributes keep 17 kinds of owner moves");
  check(moveXt(def(4), MAPS[1][1]) === "unread", "and one that doesn't come out even doesn't");
  const odd: [string, Uint8Array][] = [
    ["owners", def(3)],
    ["owners, not even", def(4)],
    ["a place's layout changed", part([line], { 30: [9, ...letters("CCCCCCCCCZ")] })],
    ["a field whose size isn't known", part([{ type: 70 }], {})],
    ["no fields", part([{ type: 80, many: [1] }], { 80: [0, ...letters("Z")] })],
    ["fields after the last", part([{ type: 80, many: [1] }], { 80: [8, ...letters("CCCCCCCA"), 1, 120, 0, 0, 0, 1, 1, ...letters("d"), ...letters("Z")] })],
    ["an edit not known", part([{ type: 80, many: [1] }], { 80: [1, ...letters("Q")] })],
    ["another schema", part([line]).map((b, i, all) => (all[i + 1] === 0 && b === 54 && all[i - 1] === 48 ? 55 : b))],
    ["nothing", new Uint8Array(0)],
  ];
  for (const [what, xt] of odd) for (const [, m] of MAPS.slice(0, 3)) both(468, [xt, m], () => movedPart(xt, m), what);
  // damage: a byte changed here and there, and cut short
  for (const round of [false, true]) {
    const xt = part(everyType(round));
    for (let i = 0; i < 1500; i++) {
      const d = xt.slice(0, random() < 0.1 ? Math.floor(random() * xt.length) : xt.length);
      for (let k = 0; k <= random() * 3; k++) if (d.length) d[Math.floor(random() * d.length)] = random() < 0.5 ? Math.floor(random() * 256) : 0xff;
      const [, m] = MAPS[i % MAPS.length];
      both(468, [d, m], () => movedPart(d, m), `damage ${i}`);
      const { d: after, r } = movedPart(d, m);
      if (r !== null && !same(after, d)) check(false, `damage ${i}: refused, but changed`);
    }
  }
}

// ---- the surface's own records ---------------------------------------------------------------------------------------

/** A surface's record: its points (x, y, z, w; weighted as it holds them), and even knots clamped at the ends. */
function surface(nu: number, nv: number, du: number, dv: number, at: (i: number, j: number) => number[]): Uint8Array {
  const [ku, kv] = [nu + du + 1, nv + dv + 1];
  const d = new Uint8Array(0xb0 + 32 * nu * nv + 8 * (ku + kv));
  d[0x19] = NURBS_SURFACE;
  [nu, nv, ku, kv, du, dv].forEach((v, k) => setU32(d, 0x98 + 4 * k, v));
  let o = 0xb0;
  const put = (v: number): void => (setF64(d, o, v), void (o += 8));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const [x, y, z, w = 1] = at(i, j);
    [x * w, y * w, z * w, w].forEach(put);
  }
  for (const [n, p] of [[nu, du], [nv, dv]]) for (let i = 0; i < n + p + 1; i++) put(Math.min(Math.max(i - p, 0), n - p));
  const b = surfaceBox(d);
  if (b) [b[4], b[0], b[1], b[3]].forEach((v, k) => setF64(d, 0x68 + 8 * k, v));
  return d;
}
/** The dictionary with its 3D box. */
function boxRecord(b: number[]): Uint8Array {
  const d = new Uint8Array(0x60 + 16 + 54);
  d[0x19] = 76;
  d.set([..."TDMD"].map((c) => c.charCodeAt(0)), 0x50);
  d.set([..."sncb"].map((c) => c.charCodeAt(0)), 0x56);
  setU16(d, 0x5a, 1);
  setU16(d, 0x60, 1);
  setU32(d, 0x62, 16);
  setU16(d, 0x70, 6);
  setU32(d, 0x72, 6);
  b.forEach((v, k) => setF64(d, 0x76 + 8 * k, v));
  return d;
}
/** A body of points and a Parasolid part. */
function body(points: number[][], xt: Uint8Array): Uint8Array {
  const at = 0x5a + 6 * 16;
  const d = new Uint8Array(at + 24 * points.length + xt.length);
  d[0x19] = 114;
  setU16(d, 0x5a, 2);
  setU32(d, 0x5c, d.length - 0x60);
  for (let i = 1; i < 16; i++) setU16(d, 0x5a + 6 * i, 0xffff);
  setU16(d, 0x60, 0);
  setU32(d, 0x62, at - 0x60);
  setU16(d, 0x66, 19);
  setU32(d, 0x68, at + 24 * points.length - 0x60);
  points.flat().forEach((v, i) => setF64(d, at + 8 * i, v));
  d.set(xt, at + 24 * points.length);
  return d;
}

const carried = (d: Uint8Array, parts: readonly SurfacePart[], m: Map3): { d: Uint8Array; parts: Uint8Array[]; r: unknown } => {
  const own = d.slice();
  const kids = parts.map((c) => ({ type: c.type, data: c.data.slice() }));
  const r = carrySurface(own, kids, m);
  return { d: own, parts: kids.map((c) => c.data), r };
};
/** Every function on one surface, with every map, in both. */
function surfaceBoth(d: Uint8Array, parts: readonly SurfacePart[], what: string): void {
  both(472, [d, parts], () => keptBox(d, parts), `${what}: keptBox`);
  for (const [name, m] of MAPS) {
    both(469, [d, m], () => { const o = d.slice(); return { d: o, r: moveSurfacePoints(o, m) }; }, `${what}: moveSurfacePoints, ${name}`);
    both(470, [d, parts, m], () => carried(d, parts, m), `${what}: carrySurface, ${name}`);
    const a = { a: m[0], b: m[3], c: m[1], d: m[4], e: m[9], f: m[10] };
    both(444, [d, NURBS_SURFACE, a], () => transformRecord(d, NURBS_SURFACE, a), `${what}: transformRecord, ${name}`);
  }
  for (const c of parts) both(471, [c.data, c.type, [10, -20.5, 3]], () => { const o = c.data.slice(); return { d: o, r: shiftSurfacePart(o, c.type, [10, -20.5, 3]) }; }, `${what}: shiftSurfacePart of a ${c.type}`);
  both(425, [d, NURBS_SURFACE, 12.5, -3], () => { const o = d.slice(); return { d: o, r: translateRecord(o, NURBS_SURFACE, 12.5, -3) }; }, `${what}: translateRecord`);
  both(423, [d, NURBS_SURFACE, 250, false], () => { const o = d.slice(); liftRecord(o, NURBS_SURFACE, 250); return { d: o, r: undefined }; }, `${what}: liftRecord`);
}

/** The module's answer to a tree op about `asked`, one of the records under `top`. */
function inTree(op: number, top: Rec, asked: Rec, ...args: unknown[]): unknown {
  const recs: Rec[] = [];
  const walk = (r: Rec): void => {
    r.index = recs.length;
    recs.push(r);
    r.children.forEach(walk);
  };
  walk(top);
  const out = wasm.strict(op, [recs.map((r) => r.data), Int32Array.from(recs.map((r) => (r.parent ? r.parent.index : -1))), [[asked.index, ...args]]]) as [boolean, unknown][];
  return out[0][1];
}
function rec(type: number, kids: Rec[] = [], data = new Uint8Array(0x200)): Rec {
  data[0x19] = type;
  const r = new Rec(data);
  r.children = kids;
  for (const k of kids) k.parent = r;
  return r;
}
/** A record as the layer's own object: `aux` its children. */
function onLayer(d: Uint8Array, aux: Rec[] = []): { layer: Rec; r: Rec } {
  const r = rec(NURBS_SURFACE, aux, Uint8Array.from(d));
  aux.forEach((k, i) => (k.data[8] = i === aux.length - 1 ? 0 : 1));
  return { layer: rec(31, [r, rec(0)]), r };
}

const flat = surface(2, 2, 1, 1, (i, j) => [100 * i, 50 * j, 5]);
const dome = surface(5, 4, 3, 2, (i, j) => [100 * i, 80 * j, 60 * Math.sin(i) * j, 1 + 0.3 * ((i + j) % 3)]);
// a cylinder's side: a full turn of nine points, its seam where it starts
const S = Math.SQRT1_2;
const ring = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0]];
const pipe = surface(9, 2, 2, 1, (i, j) => [40 * ring[i][0], 40 * ring[i][1], 200 * j, i % 2 ? S : 1]);
// (its knots are double at each quarter)
[0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4].forEach((k, i) => setF64(pipe, 0xb0 + 32 * 18 + 8 * i, k));
const fan = surface(3, 2, 1, 1, (i, j) => (j ? [10 * i, 20, 0] : [0, 0, 0]));
const trim = { type: 111, data: rec(111).data };

{
  const xt = part(everyType(false));
  const edges = body([[0, 0, 5], [80, 0, 5], [80, 30, 5]], xt);
  const b = surfaceBox(dome)!;
  for (const [what, d, parts] of [
    ["a flat one alone", flat, []],
    ["a dome with its box and body", dome, [{ type: 76, data: boxRecord(b) }, { type: 114, data: edges }]],
    ["a trimmed dome", dome, [{ type: 114, data: edges }, { type: 76, data: boxRecord([0, 0, 5, 80, 30, 5]) }, trim]],
    ["a trimmed one with no body", dome, [trim, { type: 76, data: boxRecord(b) }]],
    ["a pipe", pipe, [{ type: 114, data: body([[1, 2, 3]], part(everyType(true))) }]],
    ["one cut short", dome.slice(0, 300), [{ type: 76, data: boxRecord(b) }]],
    ["one of no points", surface(2, 2, 1, 1, () => [NaN, 0, 0]), []],
  ] as [string, Uint8Array, SurfacePart[]][]) surfaceBoth(d, parts, what);

  const [, m] = MAPS[2];
  const kids = [{ type: 114, data: edges }, { type: 76, data: boxRecord([0, 0, 5, 80, 30, 5]) }, trim];
  const own = dome.slice();
  moveSurfacePoints(own, m);
  const { d, parts } = carried(own, kids, m);
  const p = f64(edges, bodySections(edges)!.get(0)![0] + 24);
  const at = bodySections(parts[0])!.get(0)![0] + 24;
  check(Math.abs(f64(parts[0], at) - (m[0] * p + m[2] * 5 + m[9])) < 1e-9, "a turned surface's body turns with it");
  const box = Array.from({ length: 6 }, (_, k) => f64(parts[1], boxAt(parts[1]) + 8 * k));
  check(!differ(box, keptBox(d, [{ type: 114, data: parts[0] }, trim])) && f64(d, 0x70) === box[0] && f64(d, 0x68) === box[4], "a trimmed one's boxes are its body's");
  check(same(parts[2], trim.data), "and its trim, on the surface, stays as it is");
  const alone = carried(own, [], m).d;
  check(f64(alone, 0x70) === surfaceBox(own)![0], "one with no trim has its points' box");
}

{
  // drawn from its points
  const area = (t: Float64Array): number => {
    let sum = 0;
    for (let i = 0; i < t.length; i += 9) {
      const [u, v] = [[0, 1, 2].map((k) => t[i + 3 + k] - t[i + k]), [0, 1, 2].map((k) => t[i + 6 + k] - t[i + k])];
      sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    }
    return sum;
  };
  const f = surfaceFaces(flat)!;
  check(f.triangles.length === 18 && area(f.triangles) === 5000 && f.edges.length === 24, "a flat surface is two triangles and four sides");
  const g = surfaceFaces(pipe)!;
  check(Math.abs(area(g.triangles) / (2 * Math.PI * 40 * 200) - 1) < 0.005, "a round one of nine weighted points is round");
  const round = [...g.edges].filter((_, i) => i % 3 === 0).map((x, i) => Math.hypot(x, g.edges[3 * i + 1]));
  check(g.edges.length === 6 * 2 * 32 && round.every((r) => Math.abs(r - 40) < 1e-9), "with its two ends for sides, and no line at its seam");
  const h = surfaceFaces(fan)!;
  check(h.triangles.length === 18 && h.edges.length === 6 * 4, "one that comes to a point has no faces or side there");
  for (const [what, d] of [["flat", flat], ["dome", dome], ["pipe", pipe], ["fan", fan], ["short", dome.slice(0, 400)]] as const) {
    const { layer, r } = onLayer(d);
    const tilt = [0.8, 0.1, 0.6, -0.2, 0.9, 0.3, -0.55, -0.35, 0.7, 12.5, -7.25, 3];
    for (const [op, place] of [[797, null], [801, tilt]] as const) {
      const [ts, out] = [M.meshPlanThrough(r, place), inTree(op, layer, r, ...(place ? [place] : []))];
      check(ts === null ? !out : !!out && !differ(Float64Array.from(out as Float64Array), ts), `a ${what} one's sides in plan${place ? ", tilted" : ""}: ${ts ? ts.length / 4 : "none"}, the module's to the bit`);
    }
  }
  for (const [what, aux, shows] of [["no body", [], true], ["no body, but trimmed", [rec(111)], false]] as const) {
    const { layer, r } = onLayer(flat.slice(), [...aux]);
    check(M.edgesShowOnLayer(r) === shows && inTree(838, layer, r) === shows, `one with ${what} ${shows ? "shows" : "doesn't show"} in plan`);
  }
}

{
  const t: Turn3D = { rows: [[0.36, 0.48, -0.8], [-0.8, 0.6, 0], [0.48, 0.64, 0.6]], centre: [1000, -20, 3.3] };
  both(474, [t], () => turnMap(t), "turnMap");
  const a = { a: 0.3, b: -1, c: 2, d: 0.7, e: 100, f: -0.1 };
  both(473, [a, 5], () => planMap(a, 5), "planMap");
}

// ---- the public files' surfaces --------------------------------------------------------------------------------------

const rosetta = process.env.VWX_ROSETTA ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx-rosetta/files");
if (existsSync(rosetta)) {
  const count = { surfaces: 0, bare: 0, boxes: 0, moved: 0 };
  for (const dir of readdirSync(rosetta).sort()) {
    const file = join(rosetta, dir, `${dir}.v2023.vwx`);
    if (!existsSync(file)) continue;
    const doc = new M.Model(new Uint8Array(readFileSync(file)), file);
    for (const r of doc.recs) {
      if (r.type !== NURBS_SURFACE) continue;
      count.surfaces++;
      if (isBareSurface(r.type, r.children)) {
        count.bare++;
        if (!surfaceFaces(r.data)) check(false, `${dir}: a surface with no body doesn't read`);
      }
      const parts = r.children.map((c) => ({ type: c.type, data: c.data }));
      surfaceBoth(r.data, parts, dir);
      const b = keptBox(r.data, parts);
      if (b && [b[4], b[0], b[1], b[3]].every((v, k) => Math.abs(f64(r.data, 0x68 + 8 * k) - v) < 1e-3)) count.boxes++;
      const [, m] = MAPS[1];
      if (carried(r.data, parts, m).r === null) count.moved++;
    }
  }
  check(count.surfaces > 0 && count.moved === count.surfaces, `${count.moved} of the ${count.surfaces} surfaces in the public files turn with all they hold`);
  check(count.boxes / count.surfaces > 0.9, `the box each keeps is the one worked out for ${count.boxes}`);
  console.log(`     ${count.bare} of them have no body and are drawn from their points`);

  // moved in the drawing, as it is then and saved and opened again
  const [s, c] = [0.5, Math.sqrt(3) / 2];
  const plan = (m: Map3) => ({ a: m[0], b: m[3], c: m[1], d: m[4], e: m[9], f: m[10] });
  const flip: Map3 = [-1, 0, 0, 0, 1, 0, 0, 0, 1, 900, 0, 0];
  const turned: Map3 = [c, -s, 0, s, c, 0, 0, 0, 1, 300, 40, 0];
  const wide: Map3 = [2, 0, 0, 0, 0.5, 0, 0, 0, 1, 0, 0, 0];
  const moves: [string, Map3, (d: Session, id: string) => string | void][] = [
    ["moved", [1, 0, 0, 0, 1, 0, 0, 0, 1, 1500, -730.5, 0], (d, id) => d.moveObjects([id], 1500, -730.5)],
    ["raised", [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 20, 450], (d, id) => void d.moveObjects3D([id], 10, 20, 450)],
    ["turned", turned, (d, id) => d.transformObjects([id], plan(turned))],
    ["mirrored", flip, (d, id) => d.transformObjects([id], plan(flip))],
    ["stretched", wide, (d, id) => d.transformObjects([id], plan(wide))],
    ["turned in 3D", [1, 0, 0, 0, c, -s, 0, s, c, 0, 0, 0], (d, id) => void d.rotateObjects3D([id], [1, 0, 0], 30, [0, 0, 0])],
    ["duplicated", [1, 0, 0, 0, 1, 0, 0, 0, 1, 250, 125, 0], (d, id) => d.duplicateObjects([id], 250, 125)[0]],
    ["pasted", [1, 0, 0, 0, 1, 0, 0, 0, 1, 77, 11, 0], (d, id) => d.pasteObjects(d.doc.layers()[0].id, d.copyObjects([id]), 77, 11)[0]],
  ];
  const surfaceOf = (doc: M.Model, id: string): Rec => doc.recs.find((r) => r.type === NURBS_SURFACE && M.guidOf(r) === id)!;
  /** What a surface shows, each number of it: its edges' points and its faces', through m. */
  const shown = (doc: M.Model, r: Rec, m: Map3 | null): number[] => {
    const out: number[] = [];
    const add = (x: number, y: number, z: number): void => void out.push(...(m ? [0, 1, 2].map((k) => m[3 * k] * x + m[3 * k + 1] * y + m[3 * k + 2] * z + m[9 + k]) : [x, y, z]));
    for (const b of r.children) {
      const wire = b.type === 114 ? bodyWire(b.data) : null;
      for (let i = 0; wire && i < wire.length; ) for (const end = i + 1 + 3 * wire[i++]; i < end; i += 3) add(wire[i], wire[i + 1], wire[i + 2]);
    }
    if (!m || m[0] * m[4] === 1) for (const { triangles: q } of objectTriangles(doc, r)) for (let i = 0; i < q.length; i += 3) add(q[i], q[i + 1], q[i + 2]);
    return out;
  };
  /** How many meshes Vectorworks saved of a surface's body it holds; -1 when a list in it doesn't end where it should. */
  const savedMeshes = (r: Rec): number => {
    let n = 0;
    for (const o of [r, ...r.children.filter((c) => c.type === 114)]) {
      if (!o.children.every((c, i) => f64(c.data, 0x08) === 0 === (i === o.children.length - 1))) return -1;
      if (o !== r) n += o.children.filter((c) => isSavedMesh(c.type, c.data)).length;
    }
    return n;
  };
  const near = (a: number[], b: number[]): boolean => a.length > 0 && b.length >= a.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  for (const dir of ["nurbs.surface.rational", "nurbs.from_conversion.extrude", "solid.tapered_extrude.circle"]) {
    const file = join(rosetta, dir, `${dir}.v2023.vwx`);
    if (!existsSync(file)) continue;
    const bytes = new Uint8Array(readFileSync(file));
    const open = (): Session => new Session(new M.Model(bytes.slice(), dir));
    const first = open();
    const ids = first.doc.layers().flatMap((l) => first.doc.objects(l.id)).filter((o) => o.type === NURBS_SURFACE && !o.id.includes("/")).map((o) => o.id);
    const untouched = first.doc.toBytes();
    for (const [what, m, run] of moves) {
      let [held, kept, back, refused, stale, others] = [0, 0, 0, 0, 0, 0];
      for (const id of ids) {
        const d = open();
        let now: string;
        try {
          now = run(d, id) ?? id;
        } catch (e) {
          if (/round edges or faces/.test((e as Error).message) && same(d.doc.toBytes(), untouched)) refused++;
          continue;
        }
        const want = shown(first.doc, surfaceOf(first.doc, id), m);
        const r = surfaceOf(d.doc, now);
        const saved = d.doc.toBytes();
        const again = new M.Model(saved, dir);
        const r2 = surfaceOf(again, now);
        // its lines in plan, against those of the surface as it was, placed there
        const lines = [...M.meshPlanThrough(surfaceOf(first.doc, id), [0, 3, 6, 1, 4, 7, 2, 5, 8, 9, 10, 11].map((k) => m[k]))!];
        const drawn = [...M.meshPlan(r)!];
        if (near(want, shown(d.doc, r, null)) && lines.length === drawn.length && near(lines, drawn)) held++;
        if (r2 && near(want, shown(again, r2, null)) && !differ(M.meshPlan(r2), M.meshPlan(r))) kept++;
        // the meshes saved of its body, which are where it was, are gone; the other surfaces keep theirs
        if (savedMeshes(surfaceOf(first.doc, id)) < 1 || savedMeshes(r) !== 0 || !r2 || savedMeshes(r2) !== 0) stale++;
        if (ids.some((o) => (o !== id || now !== id) && savedMeshes(surfaceOf(again, o)) !== savedMeshes(surfaceOf(first.doc, o)))) others++;
        d.undo();
        if (same(d.doc.toBytes(), untouched)) back++;
      }
      check(held === ids.length - refused && kept === held && back === held && (refused === 0 || what === "stretched") && stale === 0 && others === 0, `${dir}: ${held} of ${ids.length} ${what} in the drawing${refused ? ` (${refused} refused, left as it was)` : ""}, ${kept} the same saved and opened again, ${back} undone`);
    }
  }
} else console.log("     (no public files here: made-up surfaces only)");

console.log(`${compared.toLocaleString("en")} answers compared; ${failures ? `${failures} failed` : "all ok"}`);
process.exit(failures ? 1 : 0);
