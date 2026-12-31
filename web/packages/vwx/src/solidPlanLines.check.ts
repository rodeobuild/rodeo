// A solid's plan lines (solidPlanLines.ts): the edges of its body from above, and which solids show them (model.ts's
// showsEdges and edgesShowOnLayer), in TypeScript and in the module, to the bit. Made-up bodies and records, no file. Run from web/:
//   npx tsx packages/vwx/src/solidPlanLines.check.ts

import { readFileSync } from "node:fs";
import { setF64, setU16, setU32 } from "./bytes.ts";
import * as M from "./model.ts";
import { Rec } from "./records.ts";
import { solidPlanLines } from "./solidPlanLines.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const DIRECTORY = 0x5a;
const BASE = 0x60;

/** A body record of polylines: section 0 their points, 14 the runs of two points and 13 the longer ones. */
function body(runs: number[][][]): Uint8Array {
  const entry = (list: { n: number; first: number }[]): Uint8Array => {
    const b = new Uint8Array(6 * list.length);
    list.forEach((e, i) => (setU16(b, 6 * i, e.n), setU32(b, 6 * i + 2, e.first)));
    return b;
  };
  const points = runs.flat();
  const xyz = new Uint8Array(24 * points.length);
  points.forEach((p, i) => p.forEach((v, k) => setF64(xyz, 24 * i + 8 * k, v)));
  let first = 0;
  const all = runs.map((r) => ({ n: r.length, first: (first += r.length) - r.length }));
  const sections: [number, Uint8Array][] = [
    [0, xyz],
    [13, entry(all.filter((e) => e.n > 2))],
    [14, entry(all.filter((e) => e.n === 2))],
  ];
  const at0 = DIRECTORY + 6 * 16;
  const d = new Uint8Array(at0 + sections.reduce((n, [, b]) => n + b.length, 0));
  setU16(d, DIRECTORY, sections.length);
  setU32(d, DIRECTORY + 2, d.length - BASE);
  for (let i = 1; i < 16; i++) setU16(d, DIRECTORY + 6 * i, 0xffff);
  let at = at0;
  sections.forEach(([id, b], i) => {
    setU16(d, DIRECTORY + 6 * (i + 1), id);
    setU32(d, DIRECTORY + 6 * (i + 1) + 2, at - BASE);
    d.set(b, at);
    at += b.length;
  });
  d[0x19] = 114;
  return d;
}

/** The twelve edges of a box, each drawn the way it comes. */
function box(x: number, y: number, z: number, w: number, d: number, h: number): number[][][] {
  const c = (i: number): number[] => [x + (i & 1 ? w : 0), y + (i & 2 ? d : 0), z + (i & 4 ? h : 0)];
  const out: number[][][] = [];
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) out.push([c(i), c(i | bit)]);
  return out;
}

/** A record of `type` holding `kids` (its aux list ends at the last of `aux`, the kids at a terminator), as a file's tree has them. */
function rec(type: number, aux: Rec[] = [], kids: Rec[] = [], data?: Uint8Array): Rec {
  const d = data ?? new Uint8Array(0x200);
  d[0x19] = type;
  const r = new Rec(d);
  r.children = [...aux, ...kids, ...(kids.length ? [rec(0)] : [])];
  r.children.forEach((k, i) => {
    k.parent = r;
    k.data[8] = i === aux.length - 1 || i === r.children.length - 1 ? 0 : 1;
  });
  return r;
}
const bodyRec = (runs: number[][][]): Rec => rec(114, [], [], body(runs));
/** A rectangle: something with an outline. */
function outline(): Rec {
  const r = rec(3);
  [10, 0, 0, 20].forEach((v, i) => setF64(r.data, 0x68 + 8 * i, v));
  return r;
}

/** The module's answer to a tree op about `asked`, one of the records under `top`. */
function inModule(op: number, top: Rec, asked: Rec, ...args: unknown[]): unknown {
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
const same = (a: unknown, b: unknown): boolean => {
  if (!a || !b) return (a ?? null) === (b ?? null);
  const [p, q] = [Float64Array.from(a as ArrayLike<number>), Float64Array.from(b as ArrayLike<number>)];
  return p.length === q.length && p.every((v, i) => Object.is(v, q[i]));
};

{
  const lines = solidPlanLines([body(box(5, 6, 7, 10, 20, 30))], null)!;
  check(lines.length === 16, `a box from above is four lines: its uprights are none, its foot under its top is not drawn twice (${lines.length / 4})`);
  const xs = [...lines].filter((_, i) => i % 2 === 0);
  const ys = [...lines].filter((_, i) => i % 2 === 1);
  check(Math.min(...xs) === 5 && Math.max(...xs) === 15 && Math.min(...ys) === 6 && Math.max(...ys) === 26, "they are where the box stands");
  // stood up: turned a quarter about x, y goes up and z to -y
  const stood = solidPlanLines([body(box(0, 0, 0, 10, 20, 30))], [1, 0, 0, 0, 0, 1, 0, -1, 0, 100, 0, 0])!;
  const sy = [...stood].filter((_, i) => i % 2 === 1);
  check(stood.length === 16 && Math.min(...sy) === -30 && Math.max(...sy) === 0, "tilted by a placement, it shows the side that is then on top");
  const curve = solidPlanLines([body([[[0, 0, 0], [1, 2, 0], [3, 3, 0]], [[3, 3, 9], [1, 2, 9]]])], null)!;
  check(same(curve, [0, 0, 1, 2, 1, 2, 3, 3]), "a curved edge is its points in turn, and an edge over part of it, drawn the other way, is not drawn again");
  check(same(solidPlanLines([body([[[0, 0, 0], [NaN, 2, 0], [3, 3, 0], [4, 3, 0]]])], null), [3, 3, 4, 3]), "a point that isn't a number ends no line");
  check(solidPlanLines([new Uint8Array(0x200)], null) === null && solidPlanLines([], null) === null, "no body, or one with no edges, gives none");
  // more than the first table holds, each once
  const grid = Array.from({ length: 3000 }, (_, i) => [[i % 60, Math.floor(i / 60), 0], [(i % 60) + 0.5, Math.floor(i / 60), 0]]);
  check(solidPlanLines([body([...grid, ...grid])], null)!.length === 4 * 3000, "3,000 edges met twice are 3,000 lines");
}

{
  const solid = (): Rec => rec(113, [bodyRec(box(0, 0, 0, 10, 10, 10))]);
  const cut = (...kids: Rec[]): Rec => rec(84, [bodyRec(box(0, 0, 0, 10, 10, 10))], kids);
  const extrude = (): Rec => rec(24, [], [outline()]);
  const cases: [string, Rec, Rec, boolean][] = [];
  const on = (what: string, asked: Rec, shows: boolean, hold: (r: Rec) => Rec = (r) => r): void => void cases.push([what, rec(31, [], [hold(asked)]), asked, shows]);
  on("a NURBS surface on a layer shows its edges", solid(), true);
  on("one in a group in a group does", solid(), true, (r) => rec(11, [], [rec(11, [], [r])]));
  on("one in a wall doesn't: the wall has its own plan", solid(), false, (r) => rec(68, [], [r]));
  on("nor one in a group in a wall", solid(), false, (r) => rec(68, [], [rec(11, [], [r])]));
  on("nor one in a roof or slab", solid(), false, (r) => rec(71, [], [r]));
  on("nor one in a plug-in object", solid(), false, (r) => rec(86, [], [r]));
  on("nor one that is a part of another solid", solid(), false, (r) => cut(r));
  on("one with no body shows its sides (vwxNurbsSurface.check.ts)", rec(113), true);
  on("one with no body that is trimmed has none to show", rec(113, [rec(111)]), false);
  on("a subtraction kept as its result alone shows its edges", cut(), true);
  on("one of two extrudes is drawn by their outlines", cut(extrude(), extrude()), false);
  on("one of an extrude and a NURBS surface shows its edges", cut(extrude(), solid()), true);
  on("one of a group of extrudes is drawn by their outlines", cut(extrude(), rec(11, [], [extrude()])), false);
  on("an extrude is drawn by its outline", extrude(), false);
  for (const [what, top, asked, shows] of cases) {
    const ts = M.edgesShowOnLayer(asked);
    check(ts === shows && inModule(838, top, asked) === shows, what);
  }
  const s = solid();
  const layer = rec(31, [], [s]);
  check(M.meshPlan(s)!.length === 16 && same(M.meshPlan(s), inModule(797, layer, s)), "its lines are the module's to the bit");
  check(M.meshPlan(s) === M.meshPlan(s), "and are made once");
  // moved, its body's points change and its own record doesn't
  s.children[0].data = body(box(100, 0, 0, 10, 10, 10));
  check(Math.min(...M.meshPlan(s)!) === 0 && Math.max(...M.meshPlan(s)!) === 110, "a solid whose body moved shows where it is now");
  const tilt = [0.8, 0.1, 0.6, -0.2, 0.9, 0.3, -0.55, -0.35, 0.7, 12.5, -7.25, 3];
  const placed = M.placedMeshPlan(s, tilt)!;
  check(!placed.upright && placed.lines.length === 4 * 12, `tilted, all twelve edges show (${placed.lines.length / 4})`);
  check(same(placed.lines, inModule(801, layer, s, tilt)), "and are the module's to the bit");
  const spin = Array.from({ length: 40 }, (_, k) => [[Math.cos(k), Math.sin(k), k / 7], [Math.cos(k + 1) * 3, Math.sin(k * 2), -k], [k / 3, 1 / (k + 1), 0.1]]);
  const odd = rec(113, [bodyRec(spin)]);
  const held = rec(31, [], [odd]);
  check(same(M.meshPlan(odd), inModule(797, held, odd)) && same(M.meshPlanThrough(odd, tilt), inModule(801, held, odd, tilt)), "so are 80 slanting edges', as stored and tilted");
}

console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
