// Checks BINARY (./binary.ts) on 3D binary sections built here in both layouts the sample parts use:
// two bodies (a unit cube and, above it, a tetrahedron) and a line body, read back exactly, drawn
// whole and one body at a time, under the coordinate stack, and a section that doesn't hold together
// refused rather than drawn wrong.
//   npx tsx packages/archicad/src/gdl/binary.check.ts

import { parse } from "./parser.ts";
import { run } from "./interp.ts";
import { defaultState, Model3, Plan2, Space, type Body, type Vec3 } from "./runtime.ts";
import { signedVolume } from "./prisms.ts";
import { readBinary3d, type Binary3d } from "./binary.ts";
import "./commands.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

interface Solid {
  verts: Vec3[];
  /** edges as 0-based corner pairs */
  edges: [number, number][];
  /** polygons as signed 1-based edges */
  pgons: number[][];
}

/** A B-rep of a polygon mesh: an edge per corner pair, each polygon walking its edges in its corners' order. */
function solid(verts: Vec3[], faces: number[][]): Solid {
  const edges: [number, number][] = [];
  const pgons = faces.map((f) =>
    f.map((a, i) => {
      const b = f[(i + 1) % f.length];
      const k = edges.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
      if (k >= 0) return edges[k][0] === a ? k + 1 : -(k + 1);
      edges.push([a, b]);
      return edges.length;
    }),
  );
  return { verts, edges, pgons };
}

const cube = solid(
  [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]],
);
const tetra = solid(
  [[0, 0, 2], [1, 0, 2], [0, 1, 2], [0, 0, 3]],
  [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]],
);
/** a line body: corners and an edge, no polygons */
const line: Solid = { verts: [[0, 0, 0], [0, 0, 5]], edges: [[0, 1]], pgons: [] };

/** A 3DBN section of the bodies in layout 4020 or 4012, laid out as the sample parts' sections are. */
function section(layout: 4020 | 4012, bodies: Solid[]): Uint8Array {
  const L = layout === 4020 ? { header: 0x54, record: 136, ranges: 0x30, pgon: 32, first: 4, edge: 24, a: 2 } : { header: 0x4c, record: 76, ranges: 0x24, pgon: 28, first: 3, edge: 20, a: 1 };
  const nP = bodies.reduce((s, b) => s + b.pgons.length, 0);
  const nPE = bodies.reduce((s, b) => s + b.pgons.reduce((t, p) => t + p.length, 0), 0);
  const nE = bodies.reduce((s, b) => s + b.edges.length, 0);
  const nV = bodies.reduce((s, b) => s + b.verts.length, 0);
  const pgonAt = L.header + bodies.length * L.record;
  const pedgeAt = pgonAt + nP * L.pgon, edgeAt = pedgeAt + nPE * 4, vertAt = edgeAt + nE * L.edge, normAt = vertAt + nV * 24;
  const size = normAt + nP * 24 + 64;
  const dv = new DataView(new ArrayBuffer(size));
  "NBD3WW".split("").forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint16(6, 0x11, true);
  [size, 1, layout, 0, bodies.length, nP, nPE, nE, nV, nP].forEach((x, i) => dv.setUint32(8 + 4 * i, x, true));
  let p = 0, pe = 0, e = 0, v = 0;
  bodies.forEach((b, k) => {
    const r = L.header + k * L.record + L.ranges;
    const bpe = b.pgons.reduce((t, q) => t + q.length, 0);
    const ranges = b.pgons.length ? [p + 1, p + b.pgons.length, pe + 1, pe + bpe, e + 1, e + b.edges.length, v + 1, v + b.verts.length, p + 1, p + b.pgons.length] : [0, -1, 0, -1, e + 1, e + b.edges.length, v + 1, v + b.verts.length, 0, -1];
    ranges.forEach((x, i) => dv.setInt32(r + 4 * i, x, true));
    let local = 0;
    b.pgons.forEach((q, i) => {
      const o = pgonAt + L.pgon * (p + i);
      dv.setInt32(o + 4 * L.first, local, true);
      dv.setInt32(o + 4 * L.first + 4, local + q.length - 1, true);
      q.forEach((s, j) => dv.setInt32(pedgeAt + 4 * (pe + local + j), s, true));
      local += q.length;
    });
    b.edges.forEach(([a, c], i) => {
      const o = edgeAt + L.edge * (e + i) + 4 * L.a;
      dv.setInt32(o, a, true);
      dv.setInt32(o + 4, c, true);
    });
    b.verts.forEach((q, i) => q.forEach((x, j) => dv.setFloat64(vertAt + 24 * (v + i) + 8 * j, x, true)));
    p += b.pgons.length;
    pe += bpe;
    e += b.edges.length;
    v += b.verts.length;
  });
  return new Uint8Array(dv.buffer);
}

/** Runs a 3D script with the part's binary model and returns the bodies it made and the warnings it counted. */
function bodiesOf(src: string, model: Binary3d | null): { out: Body[]; warnings: Map<string, number> } {
  const space = new Space();
  const m = new Model3(space);
  const warnings = new Map<string, number>();
  run(parse(src), { script: "3d", vars: new Map(), globals: new Map(), space, model: m, plan: new Plan2(space), state: defaultState(), buffer: [], warnings, binary: () => model });
  return { out: m.out, warnings };
}

const volume = (out: Body[]): number => out.reduce((s, b) => s + signedVolume(b.faces), 0);
const zs = (out: Body[]): number[] => out.flatMap((b) => b.faces.flatMap((f) => f.pts.map((q) => q[2])));

for (const layout of [4020, 4012] as const) {
  const m = readBinary3d(section(layout, [cube, tetra, line]));
  check(m !== null && m.bodies.length === 3, `${layout}: the section's three bodies are read`);
  if (!m) continue;
  check(JSON.stringify(m.bodies[0].verts) === JSON.stringify(cube.verts) && JSON.stringify(m.bodies[1].verts) === JSON.stringify(tetra.verts), `${layout}: each body's corners are its own, counted from its first`);
  check(JSON.stringify(m.bodies[1].pgons) === JSON.stringify(tetra.pgons) && m.bodies[1].edges.length === tetra.edges.length, `${layout}: the second body's polygons name its own edges`);
  check(m.bodies[2].pgons.length === 0, `${layout}: a line body has no polygons`);

  const all = bodiesOf("BINARY 0, 1", m);
  check(all.out.length === 2 && all.out.every((b) => b.closed) && Math.abs(volume(all.out) - (1 + 1 / 6)) < 1e-9, `${layout}: BINARY draws both solids closed, volume 1 + 1/6 (got ${volume(all.out).toFixed(6)})`);
  const two = bodiesOf("BINARY 0, 1, 2", m);
  check(two.out.length === 1 && Math.abs(volume(two.out) - 1 / 6) < 1e-9, `${layout}: BINARY 0, 1, 2 draws the second body alone`);
  const moved = bodiesOf("ADDZ 10\nMULZ 2\nBINARY 0, 1, 1", m);
  check(Math.min(...zs(moved.out)) === 10 && Math.max(...zs(moved.out)) === 12 && Math.abs(volume(moved.out) - 2) < 1e-9, `${layout}: BINARY draws under the coordinate stack`);
}

{
  const bad = section(4020, [cube]);
  // an edge naming a corner past its body's last
  new DataView(bad.buffer).setInt32(0x54 + 136 + 6 * 32 + 24 * 4 + 4 * 2, 99, true);
  check(readBinary3d(bad) === null, "a section whose edge names a missing corner is refused");
  check(readBinary3d(section(4020, [cube]).subarray(0, 300)) === null, "a cut-off section is refused");
  const odd = section(4020, [cube]);
  new DataView(odd.buffer).setUint32(0x10, 5000, true);
  check(readBinary3d(odd) === null, "an unknown layout is refused");
  const none = bodiesOf("BINARY 0, 1", null);
  check(none.out.length === 0 && (none.warnings.get("BINARY: no binary 3D data in the part") ?? 0) === 1, "BINARY in a part without binary data draws nothing and says so");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
