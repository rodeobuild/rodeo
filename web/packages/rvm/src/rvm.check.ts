// Checks the AVEVA RVM reader under Node. Run from web/:
//   npx tsx packages/rvm/src/rvm.check.ts </dev/null
// Builds RVM files in code, in the binary layout (chunk ids, offsets, big-endian numbers, strings in words), one primitive of
// each kind with a rigid matrix, and checks each one's faces against the exact shape: bounds after the matrix, the surface
// area (flat shapes exactly, curved ones against the area of their exact surface, integrated numerically, within 1 per cent)
// and, for the closed ones, the volume and that its faces point out. Then the groups, their names and colours, transparency,
// the .att attributes, the top-level primitive, and the refusals (a text RVM, a bad offset, a truncated file, an unknown
// kind and chunk). With RVM_SAMPLES set to a folder, every .rvm under it is read (with the .att beside it of the same name)
// and a row printed: groups, parts, faces, lines, skipped, warnings. The brief's real files come from there.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseRvmAtt, readRvm } from "./read.ts";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, rel: number) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(b));

/** A writer for the binary layout: chunks whose offset is patched to the end of their body. */
class W {
  readonly bytes: number[] = [];
  private readonly dv = new DataView(new ArrayBuffer(8));
  u8(v: number): void {
    this.bytes.push(v & 255);
  }
  u32(v: number): void {
    for (const s of [24, 16, 8, 0]) this.bytes.push((v >>> s) & 255);
  }
  f32(v: number): void {
    this.dv.setFloat32(0, v, false);
    for (let i = 0; i < 4; i++) this.bytes.push(this.dv.getUint8(i));
  }
  str(s: string): void {
    const words = Math.ceil((s.length + 1) / 4);
    this.u32(words);
    for (let i = 0; i < words * 4; i++) this.bytes.push(i < s.length ? s.charCodeAt(i) : 0);
  }
  /** a chunk header: the id as four letters after three zero bytes each, the offset (patched by end), and the value 1 */
  begin(id: string): number {
    const start = this.bytes.length;
    for (const c of id) this.bytes.push(0, 0, 0, c.charCodeAt(0));
    this.u32(0);
    this.u32(1);
    return start;
  }
  end(start: number): void {
    const at = start + 16;
    const next = this.bytes.length;
    this.bytes[at] = (next >>> 24) & 255;
    this.bytes[at + 1] = (next >>> 16) & 255;
    this.bytes[at + 2] = (next >>> 8) & 255;
    this.bytes[at + 3] = next & 255;
  }
  done(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
/** a rotation of a quarter turn about z, then a move: local (x, y, z) goes to (1000 - y, 2000 + x, 3000 + z) */
const RIGID = [0, 1, 0, -1, 0, 0, 0, 0, 1, 1000, 2000, 3000];

function head(w: W): void {
  const s = w.begin("HEAD");
  w.u32(2);
  w.str("AVEVA check");
  w.str("written in code");
  w.str("2026-12-07");
  w.str("check");
  w.str("UTF-8");
  w.end(s);
}
function modl(w: W): void {
  const s = w.begin("MODL");
  w.u32(1);
  w.str("/PROJ");
  w.str("/CHECK");
  w.end(s);
}
function endChunk(w: W): void {
  const s = w.begin("END:");
  w.u32(1);
  w.end(s);
}
/** a group: CNTB with its name, a translation, a material and (from version 3) a transparency; its children; CNTE */
function group(w: W, name: string, material: number, body: () => void, version = 2, transparency = 0): void {
  const s = w.begin("CNTB");
  w.u32(version);
  w.str(name);
  w.f32(0);
  w.f32(0);
  w.f32(0);
  w.u32(material);
  if (version > 2) {
    w.u8(transparency);
    w.u8(0);
    w.u8(0);
    w.u8(0);
  }
  w.end(s);
  body();
  const e = w.begin("CNTE");
  w.u32(2);
  w.end(e);
}
/** a primitive of `kind`: its matrix and a zero bounding box, then `params`; OBST and INSU add a transparency byte first */
function prim(w: W, kind: number, m: number[], params: number[], id = "PRIM", transparency = 0): void {
  const s = w.begin(id);
  w.u32(1);
  w.u32(kind);
  for (const v of m) w.f32(v);
  for (let i = 0; i < 6; i++) w.f32(0);
  if (id === "OBST" || id === "INSU") {
    w.u8(transparency);
    w.u8(0);
    w.u8(0);
    w.u8(0);
  }
  for (const v of params) w.f32(v);
  w.end(s);
}
/** a facet group: its polygons, each its contours, each its vertices (with a zero normal) */
function facets(w: W, polygons: number[][][][], id = "PRIM"): void {
  const s = w.begin(id);
  w.u32(1);
  w.u32(11);
  for (const v of IDENT) w.f32(v);
  for (let i = 0; i < 6; i++) w.f32(0);
  w.u32(polygons.length);
  for (const poly of polygons) {
    w.u32(poly.length);
    for (const contour of poly) {
      w.u32(contour.length);
      for (const p of contour) {
        for (const c of p) w.f32(c);
        w.f32(0);
        w.f32(0);
        w.f32(0);
      }
    }
  }
  w.end(s);
}
function file(build: (w: W) => void): Uint8Array {
  const w = new W();
  head(w);
  modl(w);
  build(w);
  endChunk(w);
  return w.done();
}

type Tri = number[];
/** every face of a tree, group by group, with the group path for each */
function allFaces(node: MeshTreeNode, path: string[] = []): { path: string[]; faces: Tri[]; color?: { r: number; g: number; b: number }; opacity?: number }[] {
  const out: { path: string[]; faces: Tri[]; color?: { r: number; g: number; b: number }; opacity?: number }[] = [];
  for (const p of node.parts) out.push({ path, faces: facesOf(p), color: p.color, opacity: p.opacity });
  for (const g of node.groups) out.push(...allFaces(g, [...path, g.name]));
  return out;
}
const facesOfFile = (r: MeshFile): Tri[] => (r.tree ? allFaces(r.tree.top).flatMap((x) => x.faces) : []);
const area = (faces: Tri[]): number =>
  faces.reduce((s, f) => {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = f as [number, number, number, number, number, number, number, number, number];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    return s + 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }, 0);
const volume = (faces: Tri[]): number =>
  faces.reduce((s, f) => {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = f as [number, number, number, number, number, number, number, number, number];
    return s + (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }, 0);
function bounds(faces: Tri[]): number[] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const f of faces)
    for (let i = 0; i < 9; i++) {
      const k = i % 3;
      lo[k] = Math.min(lo[k]!, f[i]!);
      hi[k] = Math.max(hi[k]!, f[i]!);
    }
  return [...lo, ...hi];
}
/** the area of a parametric surface by midpoint sums: its point at (u, v), with the cross product's length */
function paramArea(p: (u: number, v: number) => [number, number, number], u0: number, u1: number, v0: number, v1: number, n = 500): number {
  const du = (u1 - u0) / n;
  const dv = (v1 - v0) / n;
  let s = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const u = u0 + (i + 0.5) * du;
      const v = v0 + (j + 0.5) * dv;
      const h = 1e-6;
      const pu = p(u + h, v), pu0 = p(u - h, v), pv = p(u, v + h), pv0 = p(u, v - h);
      const a = [(pu[0] - pu0[0]) / (2 * h), (pu[1] - pu0[1]) / (2 * h), (pu[2] - pu0[2]) / (2 * h)];
      const b = [(pv[0] - pv0[0]) / (2 * h), (pv[1] - pv0[1]) / (2 * h), (pv[2] - pv0[2]) / (2 * h)];
      const c = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
      s += Math.hypot(c[0]!, c[1]!, c[2]!) * du * dv;
    }
  return s;
}

const SAMPLES = process.env.RVM_SAMPLES;

// 1. one primitive of each kind, under a rigid matrix: bounds, area, volume and outward faces
function single(kind: number, params: number[], m: number[] = RIGID): MeshFile {
  return readRvm(file((w) => group(w, "/ONE", 13, () => prim(w, kind, m, params))), "one.rvm");
}

{
  const r = single(2, [1000, 2000, 3000]);
  const f = facesOfFile(r);
  const b = bounds(f);
  check(f.length === 12, `box: 12 triangles (${f.length})`);
  check(near(area(f), 2 * (1000 * 2000 + 2000 * 3000 + 1000 * 3000), 1e-9), `box: area ${area(f).toFixed(1)} is the exact 22,000,000`);
  check(near(b[0]!, 1000 - 1000, 1e-6) && near(b[3]!, 1000 + 1000, 1e-6) && near(b[1]!, 2000 - 500, 1e-6) && near(b[4]!, 2000 + 500, 1e-6) && near(b[2]!, 3000 - 1500, 1e-6) && near(b[5]!, 3000 + 1500, 1e-6), `box: bounds after the quarter turn and move [${b.map((x) => x.toFixed(1)).join(", ")}]`);
  check(near(volume(f), 6e9, 1e-9), `box: outward, volume ${volume(f).toExponential(3)} is +6e9`);
}
{
  const f = facesOfFile(single(1, [2000, 1000, 1000, 500, 0, 0, 1000]));
  const exact = 2 * (1000 + 500) / 2 * Math.hypot((2000 - 1000) / 2, 1000) + 2 * (2000 + 1000) / 2 * Math.hypot((1000 - 500) / 2, 1000) + 2000 * 1000 + 1000 * 500;
  check(near(area(f), exact, 1e-6), `pyramid: frustum area ${area(f).toFixed(0)} is ${exact.toFixed(0)}`);
  check(volume(f) > 0, `pyramid: closed and outward (volume ${volume(f).toExponential(3)})`);
}
{
  // a rectangular torus: swept 90 degrees, inner 500, outer 1000, height 200
  const a = Math.PI / 2;
  const f = facesOfFile(single(3, [500, 1000, 200, a]));
  const exact = a * 200 * 1500 + a * (1000 * 1000 - 500 * 500) + 2 * 500 * 200;
  check(near(area(f), exact, 0.005), `rectangular torus: area ${area(f).toFixed(0)} is ${exact.toFixed(0)} within 0.5%`);
  const full = facesOfFile(single(3, [500, 1000, 200, 2 * Math.PI], IDENT));
  check(volume(full) > 0 && near(volume(full), Math.PI * (1000 * 1000 - 500 * 500) * 200, 0.005), `rectangular torus, full turn: closed, volume ${volume(full).toExponential(4)}`);
}
{
  // a circular torus: centre radius 2000, tube 300, a half turn (open, two caps) and a full turn (closed)
  const half = facesOfFile(single(4, [2000, 300, Math.PI]));
  const halfExact = Math.PI * (2 * Math.PI * 2000 * 300) + 2 * Math.PI * 300 * 300;
  check(near(area(half), halfExact, 0.005), `circular torus, half turn: area ${area(half).toFixed(0)} is ${halfExact.toFixed(0)} (the sweep and two caps)`);
  const full = facesOfFile(single(4, [2000, 300, 2 * Math.PI], IDENT));
  check(near(area(full), 4 * Math.PI * Math.PI * 2000 * 300, 0.005), `circular torus, full turn: area ${area(full).toFixed(0)} is ${(4 * Math.PI * Math.PI * 2000 * 300).toFixed(0)}`);
  check(volume(full) > 0 && near(volume(full), 2 * Math.PI * Math.PI * 2000 * 300 * 300, 0.005), `circular torus, full turn: closed and outward (volume ${volume(full).toExponential(4)})`);
}
{
  // an elliptical dish: the half ellipsoid with semi-axes 1000, 1000, 500, open at its rim
  const exact = paramArea((u, v) => [1000 * Math.sin(u) * Math.cos(v), 1000 * Math.sin(u) * Math.sin(v), 500 * Math.cos(u)], 0, Math.PI / 2, 0, 2 * Math.PI, 300);
  const f = facesOfFile(single(5, [1000, 500]));
  check(near(area(f), exact, 0.01), `elliptical dish: area ${area(f).toFixed(0)} is ${exact.toFixed(0)} within 1%`);
}
{
  // a spherical dish: base radius 800, height 200 (sphere radius 1700)
  const rs = (800 * 800 + 200 * 200) / (2 * 200);
  const arc = Math.asin(800 / rs);
  const exact = paramArea((u, v) => [rs * Math.sin(u) * Math.cos(v), rs * Math.sin(u) * Math.sin(v), rs * Math.cos(u) + 200 - rs], 0, arc, 0, 2 * Math.PI, 300);
  const f = facesOfFile(single(6, [800, 200]));
  check(near(area(f), exact, 0.01), `spherical dish: area ${area(f).toFixed(0)} is ${exact.toFixed(0)} within 1%`);
}
{
  const f = facesOfFile(single(9, [2000]));
  check(near(area(f), 4 * Math.PI * 1000 * 1000, 0.01), `sphere: area ${area(f).toFixed(0)} is ${(4 * Math.PI * 1e6).toFixed(0)} within 1%`);
  check(volume(f) > 0 && near(volume(f), 4 / 3 * Math.PI * 1e9, 0.01), `sphere: outward, volume ${volume(f).toExponential(4)}`);
}
{
  const f = facesOfFile(single(7, [800, 400, 1000, 0, 0, 0, 0, 0, 0]));
  const exact = Math.PI * 1200 * Math.hypot(400, 1000) + Math.PI * (800 * 800 + 400 * 400);
  check(near(area(f), exact, 0.01), `snout: area ${area(f).toFixed(0)} is ${exact.toFixed(0)} within 1%`);
  check(volume(f) > 0 && near(volume(f), Math.PI * 1000 / 3 * (800 * 800 + 800 * 400 + 400 * 400), 0.01), `snout: closed and outward (volume ${volume(f).toExponential(4)})`);
}
{
  const f = facesOfFile(single(8, [500, 1000]));
  check(near(area(f), 2 * Math.PI * 500 * 1000 + 2 * Math.PI * 500 * 500, 0.01), `cylinder: area ${area(f).toFixed(0)} is ${(2 * Math.PI * 500 * 1000 + 2 * Math.PI * 500 * 500).toFixed(0)} within 1%`);
  check(volume(f) > 0 && near(volume(f), Math.PI * 500 * 500 * 1000, 0.01), `cylinder: outward, volume ${volume(f).toExponential(4)}`);
}
{
  // a matrix that scales by 0.001 makes the world metres (as Huldra's do): a cylinder of 500 mm radius and 1000 mm height
  // comes out in metres, the frame says 1000 millimetres a unit, and its facets are fine enough (not three-sided)
  const metric = [0.001, 0, 0, 0, 0.001, 0, 0, 0, 0.001, 2, 3, 4];
  const r = single(8, [500, 1000], metric);
  const f = facesOfFile(r);
  const exact = 2 * Math.PI * 0.5 * 1 + 2 * Math.PI * 0.25;
  check(r.frame?.mm === 1000, "metric world: the frame says 1000 millimetres a unit");
  check(near(area(f), exact, 0.01), `metric world: cylinder area ${area(f).toFixed(4)} m2 is ${exact.toFixed(4)} within 1%`);
  const b = bounds(f);
  // an inscribed polygon may fall short of the exact extent by its sag (0.5 mm, here 0.0005 m)
  check(near(b[0]!, 1.5, 1e-3) && near(b[1]!, 2.5, 1e-3) && near(b[2]!, 3.5, 1e-3) && near(b[3]!, 2.5, 1e-3) && near(b[4]!, 3.5, 1e-3) && near(b[5]!, 4.5, 1e-3), `metric world: bounds [${b.map((x) => x.toFixed(3)).join(", ")}]`);
  check(f.length > 200, `metric world: the facets follow the 0.5 mm sag (${f.length} triangles, not three-sided)`);
}
{
  // a line: its two ends, a along the x axis from the origin to b, under the rigid matrix
  const r = single(10, [0, 1000]);
  const lines = r.tree!.top.groups[0]!.lines ?? [];
  check(lines.length === 1 && lines[0]!.points.length === 6, "line: one line of two points");
  const p = lines[0]!.points;
  check(near(p[0]!, 1000, 1e-6) && near(p[1]!, 2000, 1e-6) && near(p[2]!, 3000, 1e-6) && near(p[3]!, 1000, 1e-6) && near(p[4]!, 2000 + 1000, 1e-6), `line: ends after the matrix [${p.map((x) => x.toFixed(0)).join(", ")}]`);
  check(facesOfFile(r).length === 0, "line: no faces");
}
{
  // facet groups: a triangle, a convex quad, a square with a square hole, and an L (concave)
  const tri = [[[0, 0, 0], [1000, 0, 0], [0, 1000, 0]]];
  const quadP = [[[[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0]]]];
  const hole = [[
    [[0, 0, 0], [2000, 0, 0], [2000, 2000, 0], [0, 2000, 0]],
    [[500, 500, 0], [1500, 500, 0], [1500, 1500, 0], [500, 1500, 0]],
  ]];
  const L = [[[[0, 0, 0], [2000, 0, 0], [2000, 1000, 0], [1000, 1000, 0], [1000, 2000, 0], [0, 2000, 0]]]];
  const r = readRvm(file((w) => group(w, "/FACETS", 1, () => {
    facets(w, [tri, quadP[0]!, hole[0]!, L[0]!]);
  })), "facets.rvm");
  const f = facesOfFile(r);
  const expected = 0.5 * 1000 * 1000 + 1000 * 1000 + (2000 * 2000 - 1000 * 1000) + (2000 * 1000 + 1000 * 1000);
  check(near(area(f), expected, 1e-6), `facet groups: area ${area(f).toFixed(0)} is ${expected.toFixed(0)} (triangle, quad, holed square, L)`);
  const up = f.every((t) => {
    const [ax, ay, , bx, by, , cx, cy] = t as number[];
    return (bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!) >= -1e-6;
  });
  check(up, "facet groups: every triangle keeps its polygon's winding (+z here)");
}

// 2. groups, names, colours, transparency and the top-level primitive
{
  const r = readRvm(file((w) => {
    group(w, "/PLANT", 13, () => {
      prim(w, 2, IDENT, [1000, 1000, 1000]);
      group(w, "/PIPE-1", 251, () => prim(w, 8, IDENT, [50, 2000]));
      group(w, "/EMPTY", 0, () => {});
      group(w, "/ZERO", 0, () => prim(w, 2, IDENT, [0, 0, 1000]));
    });
    group(w, "/UNK", 999, () => prim(w, 2, IDENT, [1000, 1000, 1000]));
    group(w, "/GLASS", 10, () => {
      group(w, "/PANE", 10, () => prim(w, 2, IDENT, [1000, 1000, 10]));
      prim(w, 2, IDENT, [500, 500, 500], "OBST", 50);
    }, 3, 30);
    prim(w, 2, IDENT, [100, 100, 100]);
  }), "tree.rvm");
  const top = r.tree!.top;
  const names = top.groups.map((g) => g.name);
  check(JSON.stringify(names) === JSON.stringify(["/PLANT", "/UNK", "/GLASS"]), `groups: top level ${JSON.stringify(names)}`);
  const plant = top.groups[0]!;
  check(plant.parts.length === 1 && near(plant.parts[0]!.color!.r, 0xa8 / 255, 1e-6), "groups: /PLANT takes material 13's grey (0xa8a8a8)");
  check(plant.groups.map((g) => g.name).join() === "/PIPE-1", "groups: the empty group /EMPTY and the zero-area box are left out (only /PIPE-1 remains)");
  check(r.skipped["box with no area"] === 1, "groups: the line-thin box (no area) is counted as skipped");
  const pipe = plant.groups[0]!;
  check(near(pipe.parts[0]!.color!.r, 0xf4 / 255, 1e-6) && near(pipe.parts[0]!.color!.g, 0xa5 / 255, 1e-6) && near(pipe.parts[0]!.color!.b, 0x5e / 255, 1e-6), "groups: /PIPE-1 is SandyBrown 0xf4a55e");
  const unk = top.groups[1]!;
  check(near(unk.parts[0]!.color!.r, 0x78 / 255, 1e-6), "groups: material 999 is not in the table and the group takes the top's grey 0x787878");
  check(Array.isArray(r.warnings) && r.warnings.some((w) => w.includes("material 999")), "groups: an unknown material is warned once");
  const glass = top.groups[2]!;
  const panes = allFaces(glass);
  check(panes.every((p) => p.opacity === undefined || near(p.opacity, 0.7, 1e-6) || near(p.opacity, 0.5, 1e-6)), "transparency: a version 3 group at 30 makes its boxes 0.7 opaque, inherited by the child");
  check(panes.some((p) => p.path.join("/").endsWith("/PANE") && p.opacity !== undefined && near(p.opacity, 0.7, 1e-6)), "transparency: the child /PANE inherits 0.7");
  check(panes.some((p) => p.opacity !== undefined && near(p.opacity, 0.5, 1e-6)), "transparency: an OBST at 50 is 0.5 opaque");
  check(top.parts.length === 1 && faceCount(top.parts[0]!) === 12, "top: a primitive at the model's top sits in the top node");
}

// 3. attributes, from a .att beside the model
{
  const att = [
    "CADC_Attributes_File v1.0 , start: NEW , end: END , name_end: := , sep: &end&",
    "NEW Header Information",
    "  Source:= PDMS Data &end& Date:= 12 11 2019",
    "END",
    "NEW /PLANT",
    "         Name:=  /PLANT",
    "        Weight(kg):=  0.349 &end& Type:= 'SCTN'",
    "    :MATERIAL::=  S431R B",
    "END",
    "NEW /NOPE",
    "  Name:= nothing",
    "END",
  ].join("\n");
  const groups = parseRvmAtt(att);
  check(groups.size === 2 && !groups.has("Header Information"), "att: two groups, the header is not one of them");
  check(groups.get("/PLANT")?.Name === "/PLANT" && groups.get("/PLANT")?.["Weight(kg)"] === "0.349" && groups.get("/PLANT")?.Type === "SCTN", "att: keys and values, the &end& separators, quotes stripped");
  check(groups.get("/PLANT")?.[":MATERIAL:"] === "S431R B", "att: a key with colons keeps them");
  const r = readRvm(file((w) => group(w, "/PLANT", 13, () => prim(w, 2, IDENT, [1000, 1000, 1000]))), "tree.rvm", att);
  const plant = r.tree!.top.groups[0] as { attributes?: Record<string, string> };
  check(plant.attributes?.Name === "/PLANT", "att: /PLANT's model group takes its attributes");
  const pieces = (r.tree!.top.groups[0] as { parts: { extras?: unknown }[] }).parts;
  const shown = (pieces[0]?.extras as { sets?: Record<string, { name: string; value: unknown }[]> } | undefined)?.sets?.["AVEVA attributes"];
  check(pieces.length > 0 && shown?.find((p) => p.name === "Type")?.value === "SCTN" && shown.find((p) => p.name === "Weight(kg)")?.value === "0.349", "att: the group's parts carry its attributes as the AVEVA attributes set, for Object Info");
  check(Array.isArray(r.warnings) && r.warnings.some((w) => w.includes("1 attribute group")), "att: an attribute group that matches no group is warned");
}

// 4. refusals
function refuses(bytes: Uint8Array, what: string, words: string): void {
  try {
    readRvm(bytes, "bad.rvm");
    check(false, `refused: ${what}`);
  } catch (e) {
    check((e as Error).message.includes(words), `refused: ${what} ("${(e as Error).message.slice(0, 90)}")`);
  }
}
{
  const text = new TextEncoder().encode("HEAD\n   1\nAspose.3D\n");
  refuses(text, "a text RVM", "text RVM");
}
refuses(new TextEncoder().encode("AAAA not an rvm at all, just text and more text to fill it up enough"), "a file that is not an RVM", "is not an RVM file");
{
  const good = file((w) => group(w, "/G", 13, () => prim(w, 2, IDENT, [1, 1, 1])));
  const bad = new Uint8Array(good);
  // the PRIM inside /G: its next offset is pushed one byte past where its body ends
  const at = Array.from({ length: bad.length - 4 }, (_, i) => i).find((i) => bad[i + 3] === 0x50 && bad[i + 7] === 0x52 && bad[i + 11] === 0x49 && bad[i + 15] === 0x4d);
  if (at === undefined) throw new Error("no PRIM found in the test file");
  bad[at + 16 + 3] = bad[at + 16 + 3]! + 1;
  refuses(bad, "a chunk whose offset does not match its body", "after chunk PRIM");
  refuses(good.slice(0, good.length - 40), "a file cut short", "ends inside");
}
{
  refuses(file((w) => group(w, "/G", 13, () => prim(w, 42, IDENT, [1, 2]))), "a primitive kind the layout does not have", "not in the RVM layout");
  refuses(file((w) => {
    const s = w.begin("CNTB");
    w.u32(2);
    w.str("/G");
    for (let i = 0; i < 3; i++) w.f32(0);
    w.u32(13);
    w.end(s);
    const x = w.begin("XXXX");
    w.u32(1);
    w.end(x);
  }), "an unknown chunk in a group", "is not one the RVM reader knows");
}
{
  // a top-level END: with no groups, and the trailing bytes after it, read as an empty model
  const r = readRvm(file(() => {}), "empty.rvm");
  check(r.tree!.top.groups.length === 0 && r.tree!.top.parts.length === 0, "empty model: no groups, no parts");
}

// 5. the real files, when RVM_SAMPLES names a folder: one row per file with its .att beside it
function walk(dir: string, out: string[]): void {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.rvm$/i.test(f)) out.push(p);
  }
}
if (SAMPLES) {
  const files: string[] = [];
  walk(SAMPLES, files);
  for (const p of files) {
    const stem = p.replace(/\.rvm$/i, "");
    const attPath = ["att", "ATT"].map((e) => `${stem}.${e}`).find((c) => existsSync(c));
    const name = p.slice(SAMPLES.length + 1);
    let row: string;
    try {
      const t0 = Date.now();
      const r = readRvm(new Uint8Array(readFileSync(p)), name, attPath ? readFileSync(attPath) : undefined);
      let groups = 0;
      let parts = 0;
      let faces = 0;
      let lines = 0;
      const walkNode = (n: MeshTreeNode) => {
        groups++;
        parts += n.parts.length;
        for (const q of n.parts) faces += faceCount(q);
        lines += n.lines?.length ?? 0;
        for (const g of n.groups) walkNode(g);
      };
      for (const g of r.tree!.top.groups) walkNode(g);
      row = `groups ${groups} parts ${parts} faces ${faces} lines ${lines} skipped ${JSON.stringify(r.skipped)} warnings ${JSON.stringify(r.warnings ?? [])} att ${attPath ? "yes" : "no"} in ${Date.now() - t0} ms`;
    } catch (e) {
      row = `ERR ${(e as Error).message.slice(0, 160)}`;
    }
    console.log(`file ${name} ${row}`);
  }
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
