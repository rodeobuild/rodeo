// Checks the Houdini geometry reader under Node. Run from web/:
//   npx tsx packages/houdini/src/houdini.check.ts </dev/null
// Builds small .geo texts and .bgeo binaries in code (the same tree written as JSON text and as binary JSON, the way
// Houdini lays it out: flat key-and-value lists, paged point data, short token names, uniform arrays, packed bits) and
// checks parts, triangles, bounds, colours, groups, the open curve count and the refusals. With HOUDINI_SAMPLES set to a
// folder, every .geo and .bgeo under it is read (recursively) and a row printed: version, parts, faces, skipped, and for a
// .bgeo with a .geo twin in the same folder, whether both read the same.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { readHoudiniGeo } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-4) => Math.abs(a - b) <= tol;
/** the faces of every part, in order, without the part names (a test's file names differ from the stems it was written as) */
const faceList = (r: MeshModel) => JSON.stringify(r.parts.map((p) => facesOf(p)));
/** whether two meshes have the same parts and faces, with each coordinate within `tol` (a .bgeo stores 32-bit floats) */
function sameMesh(a: MeshModel, b: MeshModel, tol = 1e-5): boolean {
  if (a.parts.length !== b.parts.length) return false;
  return a.parts.every((p, i) => {
    const q = b.parts[i]!;
    if (faceCount(p) !== faceCount(q) || p.name !== q.name) return false;
    return facesOf(p).every((f, k) => f.length === facesOf(q)[k]!.length && f.every((x, j) => Math.abs(x - facesOf(q)[k]![j]!) <= tol));
  });
}
/** a file's parts: its flat parts, or its tree's top parts when it comes as a tree (with curves or loose points) */
const partsOf = (r: MeshModel) => (r.tree ? r.tree.top.parts : r.parts);
const triCount = (r: MeshModel) => partsOf(r).reduce((a, p) => a + faceCount(p), 0);
const enc = (s: string) => new TextEncoder().encode(s);

function bounds(r: MeshModel): [number, number][] {
  return [0, 1, 2].map((ax) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of r.parts) for (const f of facesOf(p)) for (let i = ax; i < f.length; i += 3) {
      lo = Math.min(lo, f[i]!);
      hi = Math.max(hi, f[i]!);
    }
    return [lo, hi];
  });
}
function area(r: MeshModel): number {
  let a = 0;
  for (const p of r.parts) for (const f of facesOf(p)) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = f as number[];
    const ux = bx! - ax!, uy = by! - ay!, uz = bz! - az!;
    const vx = cx! - ax!, vy = cy! - ay!, vz = cz! - az!;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    a += Math.sqrt(x * x + y * y + z * z) / 2;
  }
  return a;
}

// ---- a tree in Houdini's own layout, written as JSON text or as binary JSON -------------------

type Tree = unknown;
interface Mesh {
  points: number[][];
  /** each polygon's point numbers, one per vertex in order */
  polys: number[][];
  /** the polygons' closed flags (a Poly), default true */
  closed?: boolean[];
  /** a Polygon_run for all polygons (true), or one Poly per polygon (false) */
  run?: boolean;
  /** primitive groups: name and a flag per polygon */
  groups?: { name: string; flags: boolean[]; rle?: boolean }[];
  /** per-polygon material names (shop_materialpath) */
  materials?: string[];
  /** a Cd colour per point (class point) or per vertex (class vertex) */
  cd?: { cls: "point" | "vertex"; colours: number[][] };
  /** the point positions paged into pages of this many, packing xyz and w, with w constant on every page */
  pagedP?: number;
}

function meshTree(m: Mesh): Tree {
  const pointIdx: number[] = [];
  const counts: number[] = [];
  for (const p of m.polys) {
    counts.push(p.length);
    pointIdx.push(...p);
  }
  const nv = pointIdx.length;
  const np = m.points.length;
  const pointAttrs: unknown[] = [];
  if (m.pagedP) {
    const size = 4;
    const pageSize = m.pagedP;
    const pages = Math.ceil(np / pageSize);
    const raw: number[] = [];
    for (let pg = 0; pg < pages; pg++) {
      const base = pg * pageSize;
      const n = Math.min(pageSize, np - base);
      // pack 0 (xyz): non-constant, element by element
      for (let e = 0; e < n; e++) for (let c = 0; c < 3; c++) raw.push(m.points[base + e]![c]!);
      // pack 1 (w): constant on the page, one value
      raw.push(1);
    }
    pointAttrs.push(["scope", "public", "type", "numeric", "name", "P", "options", {}], [
      "size", size, "storage", "fpreal32",
      "values", ["size", size, "storage", "fpreal32", "pagesize", pageSize, "packing", [3, 1],
        "constantpageflags", [new Array(pages).fill(false), new Array(pages).fill(true)],
        "rawpagedata", raw],
    ]);
  } else {
    pointAttrs.push(["scope", "public", "type", "numeric", "name", "P", "options", {}], [
      "size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", m.points],
    ]);
  }
  const pointList: unknown[] = [[pointAttrs[0], pointAttrs[1]]];
  const vertexList: unknown[] = [];
  const attributes: unknown[] = [];
  if (m.cd) {
    const n = m.cd.cls === "point" ? np : nv;
    const attr = [["scope", "public", "type", "numeric", "name", "Cd", "options", { type: { type: "string", value: "color" } }],
      ["size", 3, "storage", "fpreal32", "defaults", ["size", 0, "storage", "int64", "values", []],
        "values", ["size", 3, "storage", "fpreal32", "tuples", m.cd.colours.slice(0, n)]]];
    if (m.cd.cls === "point") pointList.push(attr);
    else vertexList.push(attr);
  }
  attributes.push("pointattributes", pointList);
  if (vertexList.length) attributes.push("vertexattributes", vertexList);
  if (m.materials) {
    const names = [...new Set(m.materials)];
    const idx = m.materials.map((x) => names.indexOf(x));
    attributes.push("primitiveattributes", [[
      ["scope", "public", "type", "string", "name", "shop_materialpath", "options", {}],
      ["size", 1, "storage", "int32", "strings", names, "indices", ["size", 1, "storage", "int32", "arrays", [idx]]],
    ]]);
  }
  const prims: unknown[] = [];
  if (m.run !== false) {
    prims.push([["type", "Polygon_run"], ["startvertex", 0, "nprimitives", m.polys.length, "nvertices_rle", rle(counts)]]);
  } else {
    let v = 0;
    m.polys.forEach((p, i) => {
      prims.push([["type", "Poly"], ["vertex", p.map((_, k) => v + k), "closed", m.closed?.[i] ?? true]]);
      v += p.length;
    });
  }
  const tree: unknown[] = [
    "fileversion", "16.5.268", "hasindex", false, "pointcount", np, "vertexcount", nv, "primitivecount", m.polys.length,
    "topology", ["pointref", ["indices", pointIdx]],
    "attributes", attributes,
    "primitives", prims,
  ];
  if (m.groups) {
    tree.push("primitivegroups", m.groups.map((g) => [
      ["name", g.name],
      ["selection", ["unordered", g.rle ? ["boolRLE", runs(g.flags)] : ["i8", g.flags.map((f) => (f ? 1 : 0))]]],
    ]));
  }
  return tree;
}

/** Houdini's nvertices_rle: pairs of (corners, how many polygons have them). */
function rle(counts: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < counts.length) {
    let j = i;
    while (j < counts.length && counts[j] === counts[i]) j++;
    out.push(counts[i]!, j - i);
    i = j;
  }
  return out;
}
/** boolRLE: pairs of (how many, the flag). */
function runs(flags: boolean[]): (number | boolean)[] {
  const out: (number | boolean)[] = [];
  let i = 0;
  while (i < flags.length) {
    let j = i;
    while (j < flags.length && flags[j] === flags[i]) j++;
    out.push(j - i, flags[i]!);
    i = j;
  }
  return out;
}

/** The same tree written as binary JSON: 0x7f, the magic, then typed tokens. Keys and repeated strings go in token definitions. */
class BinWriter {
  private out: number[] = [];
  private tokens = new Map<string, number>();
  private nextId = 0;
  constructor(
    private readonly little: boolean,
    private readonly shortNames: Record<string, string>,
  ) {
    this.out.push(0x7f);
    const magic = little ? [0x4e, 0x53, 0x4a, 0x62] : [0x62, 0x4a, 0x53, 0x4e];
    this.out.push(...magic);
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.out);
  }
  private num(n: number, bytes: number): void {
    const b: number[] = [];
    let v = BigInt(n);
    for (let i = 0; i < bytes; i++) {
      b.push(Number(v & 0xffn));
      v >>= 8n;
    }
    this.out.push(...(this.little ? b : b.reverse()));
  }
  private length(n: number): void {
    if (n < 0xf1) this.out.push(n);
    else if (n <= 0xffff) {
      this.out.push(0xf2);
      this.num(n, 2);
    } else {
      this.out.push(0xf4);
      this.num(n, 4);
    }
  }
  private text(s: string): void {
    const b = enc(s);
    this.length(b.length);
    this.out.push(...b);
  }
  /** a string used as a key or a repeated value: a token, defined once, referenced after */
  private token(s: string): void {
    const seen = this.tokens.get(s);
    if (seen !== undefined) {
      this.out.push(0x26);
      this.length(seen);
      return;
    }
    const id = this.nextId++;
    this.tokens.set(s, id);
    this.out.push(0x2b);
    this.length(id);
    this.text(this.shortNames[s] ?? s);
    this.out.push(0x26);
    this.length(id);
  }
  value(v: unknown): void {
    if (v === null) this.out.push(0x00);
    else if (v === true) this.out.push(0x31);
    else if (v === false) this.out.push(0x30);
    else if (typeof v === "number") {
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) {
        this.out.push(0x13);
        this.num(v < 0 ? v + 2 ** 32 : v, 4);
      } else {
        this.out.push(0x19);
        const f = new DataView(new ArrayBuffer(4));
        f.setFloat32(0, v, this.little);
        for (let i = 0; i < 4; i++) this.out.push(f.getUint8(i));
      }
    } else if (typeof v === "string") {
      this.out.push(0x27);
      this.text(v);
    } else if (Array.isArray(v)) {
      if (v.length >= 3 && v.every((x) => typeof x === "number")) {
        this.uniform(v as number[]);
      } else if (v.length >= 3 && v.every((x) => typeof x === "boolean")) {
        this.uniformBool(v as boolean[]);
      } else {
        // strings in even places are keys of a flat key-and-value list, and short-named strings are always tokens
        this.out.push(0x5b);
        v.forEach((x, i) => {
          if (typeof x === "string" && (i % 2 === 0 || x in this.shortNames)) this.token(x);
          else this.value(x);
        });
        this.out.push(0x5d);
      }
    } else if (typeof v === "object") {
      this.out.push(0x7b);
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        this.token(k);
        this.value(x);
      }
      this.out.push(0x7d);
    }
  }
  private uniform(v: number[]): void {
    const int = v.every((x) => Number.isInteger(x) && Math.abs(x) < 2 ** 31);
    this.out.push(0x40, int ? 0x13 : 0x19);
    this.length(v.length);
    for (const x of v) {
      if (int) this.num(x < 0 ? x + 2 ** 32 : x, 4);
      else {
        const f = new DataView(new ArrayBuffer(4));
        f.setFloat32(0, x, this.little);
        for (let i = 0; i < 4; i++) this.out.push(f.getUint8(i));
      }
    }
  }
  private uniformBool(v: boolean[]): void {
    this.out.push(0x40, 0x10);
    this.length(v.length);
    for (let i = 0; i < v.length; i += 32) {
      let word = 0;
      for (let k = 0; k < 32 && i + k < v.length; k++) if (v[i + k]) word |= 1 << k;
      this.num(word >>> 0, 4);
    }
  }
}

/** The tree written as binary JSON: keys and repeated strings as tokens. */
function writeTree(tree: unknown, little = true, shortNames: Record<string, string> = {}): Uint8Array {
  const w = new BinWriter(little, shortNames);
  w.value(tree);
  return w.bytes();
}

const json = (t: unknown) => JSON.stringify(t);

// ---- the checks --------------------------------------------------------------------------------

const CUBE_POINTS = [
  [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5],
  [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5],
];
const CUBE_QUADS = [[1, 0, 2, 3], [3, 2, 4, 5], [5, 4, 6, 7], [7, 6, 0, 1], [1, 7, 5, 3], [6, 0, 2, 4]];

// 1. the cube, as text: 6 quads, 12 triangles, bounds 1 wide
{
  const cube = meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS });
  const r = readHoudiniGeo(enc(json(cube)), "cube.geo");
  check(r.parts.length === 1 && triCount(r) === 12, `cube .geo: 1 part, 12 triangles (got ${r.parts.length} parts, ${triCount(r)})`);
  const b = bounds(r);
  check(b.every(([lo, hi]) => near(lo, -0.5) && near(hi, 0.5)), `cube .geo: bounds +-0.5 on each axis (${JSON.stringify(b)})`);
  check(near(area(r), 6), `cube .geo: surface area 6 (got ${area(r).toFixed(4)})`);
  check(r.frame?.mm === 1000 && r.frame?.yUp === true, "cube .geo: frame is metres, y up");
  check(Object.keys(r.skipped).length === 0, "cube .geo: nothing skipped");
  // the same cube as Poly primitives, one per face
  const polyCube = readHoudiniGeo(enc(json(meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, run: false }))), "cube_poly.geo");
  check(triCount(polyCube) === 12 && near(area(polyCube), 6), "cube as one Poly per face (run false): 12 triangles, area 6");
}

// 2. binary JSON, little and big endian, the same cube: same parts and faces as the text
{
  const tree = meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS });
  const text = readHoudiniGeo(enc(json(tree)), "cube.geo");
  const le = readHoudiniGeo(writeTree(tree, true), "cube.bgeo");
  const be = readHoudiniGeo(writeTree(tree, false), "cube_be.bgeo");
  check(faceList(le) === faceList(text), "cube .bgeo (little endian): same parts and faces as the .geo");
  check(faceList(be) === faceList(text), "cube .bgeo (big endian, bJSN magic): same parts and faces as the .geo");
}

// 3. paged point data (the form Houdini writes in .bgeo): 4 points in pages of 3, packing xyz and a constant w
{
  const quad = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [0, 1, 0], [0, 1, 0]];
  const polys = [[0, 1, 2, 3]];
  const plain = readHoudiniGeo(enc(json(meshTree({ points: quad, polys }))), "quad.geo");
  const paged = readHoudiniGeo(writeTree(meshTree({ points: quad, polys, pagedP: 3 }), true), "quad_paged.bgeo");
  check(plain.parts.length === 1 && triCount(plain) === 2, "paged quad: plain text reads 2 triangles");
  check(faceList(paged) === faceList(plain), "paged P (pages of 3, xyz packed, w constant): same faces as unpaged");
  check(near(area(paged), 2), `paged quad: area 2 (got ${area(paged).toFixed(4)})`);
}

// 4. Houdini 16's short token names: a key written as "s_v" is startvertex, "p_r" is Polygon_run
{
  const tree = meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS });
  const short = readHoudiniGeo(writeTree(tree, true, { startvertex: "s_v", nprimitives: "n_p", nvertices_rle: "r_v", Polygon_run: "p_r" }), "cube16.bgeo");
  check(triCount(short) === 12 && near(area(short), 6), "short token names (s_v, n_p, r_v, p_r): cube reads as in full names");
}

// 5. a concave polygon (an L of area 3) comes in as its triangles
{
  const L = [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
  const r = readHoudiniGeo(enc(json(meshTree({ points: L, polys: [[0, 1, 2, 3, 4, 5]] }))), "L.geo");
  check(triCount(r) === 4, `concave L hexagon: 4 triangles (got ${triCount(r)})`);
  check(near(area(r), 3), `concave L hexagon: area 3 (got ${area(r).toFixed(4)})`);
}

// 6. primitive groups: a part per group, with the rest in the file's own name
{
  const flags = [false, false, false, false, true, false];
  const r = readHoudiniGeo(enc(json(meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, groups: [{ name: "top", flags }] }))), "groups.geo");
  const top = r.parts.find((p) => p.name === "top");
  check(!!top && faceCount(top) === 2, `primitive group "top": one quad, 2 triangles (got ${facesOfMaybe(top).length})`);
  check(triCount(r) === 12, "primitive groups: all 12 triangles still come in");
  const rleR = readHoudiniGeo(writeTree(meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, groups: [{ name: "top", flags, rle: true }] }), true), "groups_rle.bgeo");
  check(faceList(rleR) === faceList(r), "boolRLE group selection reads the same as i8");
}

// 7. material names: shop_materialpath names the parts
{
  const mats = ["/mat/red", "/mat/red", "/mat/red", "/mat/red", "/mat/blue", "/mat/blue"];
  const r = readHoudiniGeo(enc(json(meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, materials: mats }))), "mats.geo");
  const names = r.parts.map((p) => p.name).sort();
  check(JSON.stringify(names) === JSON.stringify(["/mat/blue", "/mat/red"]), `shop_materialpath names the parts (got ${JSON.stringify(names)})`);
  check(facesOfMaybe(r.parts.find((p) => p.name === "/mat/red")).length === 8, "the red part has 4 quads, 8 triangles");
}

// 8. Cd colours: a point colour averages over a polygon's corners; the part takes it; two colours make two parts
{
  const colours = [[1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]];
  const r = readHoudiniGeo(enc(json(meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, cd: { cls: "point", colours } }))), "cd.geo");
  check(r.parts.length >= 2, `Cd by point: the two colours make separate parts (got ${r.parts.length})`);
  const red = r.parts.find((p) => p.color && p.color.r > 0.9 && p.color.b < 0.1);
  check(!!red, "Cd by point: a red part with red's colour");
  const vtx = [...Array(24)].map((_, i) => (i < 12 ? [0.5, 0.5, 0.5] : [0, 0, 1]));
  const rv = readHoudiniGeo(enc(json(meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, cd: { cls: "vertex", colours: vtx } }))), "cdv.geo");
  check(rv.parts.every((p) => p.color !== undefined), "Cd by vertex: every part has a colour");
}

// 9. an open polygon is a curve: a 3D polyline through its points, in a tree turned z up; the unused point 7 is not drawn
{
  const r = readHoudiniGeo(enc(json(meshTree({ points: CUBE_POINTS, polys: [[0, 1, 3, 2], [4, 5, 6]], run: false, closed: [true, false] }))), "open.geo");
  const line = r.tree?.top.lines?.[0];
  check(r.tree?.top.lines?.length === 1 && line?.closed === false && line.points.length === 9, `an open polygon is one open 3D polyline of 3 points (got ${JSON.stringify(r.tree?.top.lines)})`);
  const p4 = CUBE_POINTS[4]!;
  check(!!line && line.points[0] === p4[0] && line.points[1] === -p4[2] && line.points[2] === p4[1], "the polyline is turned z up: (x, y, z) to (x, −z, y)");
  check(triCount(r) === 2 && r.frame?.yUp === false && !r.tree?.top.points && !r.tree?.top.clouds, `the quad's 2 triangles come with it, z up, and no loose points (got ${triCount(r)}, skipped ${JSON.stringify(r.skipped)})`);
}

// 9b. a file of points alone (particles) comes in as a point cloud, turned z up
{
  const r = readHoudiniGeo(enc(json(meshTree({ points: [[1, 2, 3], [4, 5, 6]], polys: [] }))), "particles.geo");
  const clouds = r.tree?.top.clouds ?? [];
  const at = clouds.map((c) => [...c.xyz].join(",")).join(" ");
  check(clouds.length === 1 && at === "1,-3,2,4,-6,5" && clouds[0]?.name === "particles" && !r.tree?.top.points, `points alone: one cloud of two points, z up (got ${at}, skipped ${JSON.stringify(r.skipped)})`);
}

// 10. gzip: a .geo.gz reads as its .geo
{
  const tree = meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS });
  const gz = new Uint8Array(gzipSync(Buffer.from(json(tree))));
  const r = readHoudiniGeo(gz, "cube.geo.gz");
  check(triCount(r) === 12, "a gzipped .geo reads (12 triangles)");
}

// 11. refusals: each is a clear error, never a crash
function refuses(label: string, bytes: Uint8Array, name: string, must: RegExp): void {
  try {
    readHoudiniGeo(bytes, name);
    check(false, `${label}: refused`);
  } catch (e) {
    const msg = (e as Error).message;
    check(must.test(msg), `${label}: refused with a clear message (${msg.slice(0, 110)})`);
  }
}
refuses(".bgeo.sc (Blosc)", enc("anything"), "cube.bgeo.sc", /re-save/);
refuses(".bgeo.lzma", enc("anything"), "cube.bgeo.lzma", /re-save/);
refuses("classic PGEOMETRY", enc("PGEOMETRY!\n"), "old.geo", /classic Houdini format/);
refuses("classic Bgeo", enc("Bgeo\x00\x00\x00"), "old.bgeo", /classic Houdini format/);
refuses("binary magic not known", Uint8Array.from([0x7f, 0x01, 0x02, 0x03, 0x04, 0x5b]), "bad.bgeo", /not the binary JSON magic/);
refuses("not Houdini", enc("hello world"), "hello.geo", /not a Houdini geometry file/);
refuses("no positions", enc(json(["fileversion", "16.5.1", "pointcount", 0, "vertexcount", 0, "primitivecount", 0, "topology", ["pointref", ["indices", []]], "attributes", [], "primitives", []])), "nop.geo", /no point positions/);

// 12. a .bgeo missing its tokens is refused, not read as zeros
{
  const bad = Uint8Array.from([0x7f, 0x4e, 0x53, 0x4a, 0x62, 0x5b, 0x26, 0x05, 0x5d]);
  refuses("a token reference before its definition", bad, "tok.bgeo", /before it is defined/);
}

// 13. polygon soups: the standalone PolySoup form, and the run form (runtype PolySoup, one item per soup), each a cube
// of 6 quads from its polyinfo (sides per block, count per block, then the vertices); a soup of a triangle and a quad
{
  const flat = CUBE_QUADS.flat();
  // polyinfo takes vertex numbers (0..23), which the topology maps to points
  const info = [[4], [6], flat.map((_, i) => i)];
  const standalone = ["fileversion", "16.5.268", "hasindex", false, "pointcount", 8, "vertexcount", 24, "primitivecount", 1,
    "topology", ["pointref", ["indices", flat]],
    "attributes", ["pointattributes", [[["scope", "public", "type", "numeric", "name", "P", "options", {}], ["size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", CUBE_POINTS]]]]],
    "primitives", [[["type", "PolySoup"], ["vertex", flat.map((_, i) => i), "polyinfo", info]]]];
  const r = readHoudiniGeo(enc(json(standalone)), "soup.geo");
  check(triCount(r) === 12 && near(area(r), 6), `PolySoup (standalone): 6 quads from polyinfo, 12 triangles, area 6 (got ${triCount(r)}, ${area(r).toFixed(4)}, skipped ${JSON.stringify(r.skipped)})`);
  const run = JSON.parse(json(standalone));
  run[run.indexOf("primitives") + 1] = [[["type", "run", "runtype", "PolySoup", "varyingfields", ["vertex", "polyinfo"], "uniformfields", {}],
    [[flat.map((_, i) => i), info]]]];
  const rr = readHoudiniGeo(enc(json(run)), "soup_run.geo");
  check(triCount(rr) === 12 && near(area(rr), 6) && faceList(rr) === faceList(r), "PolySoup as a run (runtype PolySoup): same faces as the standalone form");
  // a mixed soup: one triangle block and one quad block (the square 0..3 in the xy plane), 3 triangles in all
  const sq = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 0], [3, 0, 0], [2, 1, 0]];
  const mixed = ["fileversion", "16.5.268", "hasindex", false, "pointcount", 7, "vertexcount", 7, "primitivecount", 1,
    "topology", ["pointref", ["indices", [0, 1, 2, 3, 4, 5, 6]]],
    "attributes", ["pointattributes", [[["scope", "public", "type", "numeric", "name", "P", "options", {}], ["size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", sq]]]]],
    "primitives", [[["type", "PolySoup"], ["vertex", [0, 1, 2, 3, 4, 5, 6], "polyinfo", [[3, 4], [1, 1], [4, 5, 6, 0, 1, 2, 3]]]]]];
  const m = readHoudiniGeo(enc(json(mixed)), "mixed_soup.geo");
  check(triCount(m) === 3, `a soup of a triangle and a quad: 3 triangles (got ${triCount(m)})`);
}

// 14. packed geometry is placed by its point, pivot and 3x3 transform (row vectors: world = point + (x - pivot) x M).
// A cube inside a packed primitive (its embedded detail) is checked against numbers worked out here by hand.
function packedFile(M: number[], pivot: number[], at: number[]): Uint8Array {
  const detail = ["fileversion", "16.5.268", "hasindex", false, "pointcount", 8, "vertexcount", 24, "primitivecount", 6,
    "topology", ["pointref", ["indices", CUBE_QUADS.flat()]],
    "attributes", ["pointattributes", [[["scope", "public", "type", "numeric", "name", "P", "options", {}], ["size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", CUBE_POINTS]]]]],
    "primitives", [[["type", "Polygon_run"], ["startvertex", 0, "nprimitives", 6, "nvertices_rle", [4, 6]]]]];
  const outer = ["fileversion", "16.5.268", "hasindex", false, "pointcount", 1, "vertexcount", 1, "primitivecount", 1,
    "topology", ["pointref", ["indices", [0]]],
    "attributes", ["pointattributes", [[["scope", "public", "type", "numeric", "name", "P", "options", {}], ["size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", [at]]]]]],
    "primitives", [[["type", "PackedGeometry"], ["parameters", { embedded: "embed:0x1" }, "pivot", pivot, "transform", M, "vertex", 0]]],
    "sharedprimitivedata", ["PackedGeometry", ["gu:embeddedgeo", "embed:0x1", detail]]];
  return enc(json(outer));
}
{
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const r0 = readHoudiniGeo(packedFile(id, [0, 0, 0], [10, 0, 0]), "pack.geo");
  check(triCount(r0) === 12 && near(bounds(r0)[0]![0], 9.5) && near(bounds(r0)[0]![1], 10.5), `packed cube at x 10, identity: x from 9.5 to 10.5 (got ${JSON.stringify(bounds(r0)[0])})`);
  const sx = readHoudiniGeo(packedFile([2, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0], [10, 0, 0]), "pack.geo");
  check(near(bounds(sx)[0]![0], 9) && near(bounds(sx)[0]![1], 11), `packed cube scaled x2 at x 10: x from 9 to 11 (got ${JSON.stringify(bounds(sx)[0])})`);
  const piv = readHoudiniGeo(packedFile(id, [0.5, 0, 0], [10, 0, 0]), "pack.geo");
  check(near(bounds(piv)[0]![0], 9) && near(bounds(piv)[0]![1], 10), `packed cube with pivot x 0.5 at x 10: x from 9 to 10 (got ${JSON.stringify(bounds(piv)[0])})`);
  // rows are the detail's axes: the corner (0.5, -0.5, 0.5) under rows (0,1,0), (-1,0,0), (0,0,1) goes to (0.5, 0.5, 0.5), + 10 in x
  const rot = readHoudiniGeo(packedFile([0, 1, 0, -1, 0, 0, 0, 0, 1], [0, 0, 0], [10, 0, 0]), "pack.geo");
  const hit = rot.parts.some((p) => facesOf(p).some((f) => { for (let i = 0; i < f.length; i += 3) if (near(f[i]!, 10.5) && near(f[i + 1]!, 0.5) && near(f[i + 2]!, 0.5)) return true; return false; }));
  check(hit, "packed rotation: row-vector convention, the corner (0.5, -0.5, 0.5) lands at (10.5, 0.5, 0.5)");
}

// 15. a PackedDisk is counted by the kind of file it names, never opened
{
  const disk = ["fileversion", "16.5.268", "hasindex", false, "pointcount", 1, "vertexcount", 1, "primitivecount", 1,
    "topology", ["pointref", ["indices", [0]]],
    "attributes", ["pointattributes", [[["scope", "public", "type", "numeric", "name", "P", "options", {}], ["size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", [[0, 0, 0]]]]]]],
    "primitives", [[["type", "PackedDisk"], ["parameters", { filename: "sphere.bgeo", expandfilename: false }, "pivot", [0, 0, 0], "transform", [1, 0, 0, 0, 1, 0, 0, 0, 1], "vertex", 0]]]];
  const r = readHoudiniGeo(enc(json(disk)), "disk.geo");
  check(triCount(r) === 0 && r.skipped["packed disk primitive (.bgeo file)"] === 1, `PackedDisk names its file's kind and is not opened (skipped ${JSON.stringify(r.skipped)})`);
}

// 16. point groups: a points-only file's points take the first point group they are in as their class, one cloud a group
{
  const pg = ["fileversion", "16.5.268", "hasindex", false, "pointcount", 3, "vertexcount", 0, "primitivecount", 0,
    "topology", ["pointref", ["indices", []]],
    "attributes", ["pointattributes", [[["scope", "public", "type", "numeric", "name", "P", "options", {}], ["size", 3, "storage", "fpreal32", "values", ["size", 3, "storage", "fpreal32", "tuples", [[1, 2, 3], [4, 5, 6], [7, 8, 9]]]]]]],
    "primitives", [],
    "pointgroups", [[["name", "near"], ["selection", ["unordered", ["i8", [1, 0, 1]]]]]]];
  const r = readHoudiniGeo(enc(json(pg)), "pointgroups.geo");
  const clouds = r.tree?.top.clouds ?? [];
  const near = clouds.find((c) => c.tag === "near");
  const rest = clouds.find((c) => c.tag === undefined);
  check(clouds.length === 2 && [...(near?.xyz ?? [])].join() === "1,-3,2,7,-9,8" && [...(rest?.xyz ?? [])].join() === "4,-6,5", `point group "near": points 1 and 3 are its cloud, 2 is another (got ${JSON.stringify(clouds.map((c) => [c.tag, [...c.xyz]]))})`);
}

// 17. an ordered primitive group lists the primitive numbers in the group: the cube's faces 0 and 2 (4 triangles)
{
  const tree = meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS, groups: [{ name: "two", flags: [] }] }) as unknown[];
  const gi = tree.indexOf("primitivegroups");
  (tree[gi + 1] as unknown[][])[0] = [["name", "two"], ["selection", ["ordered", [0, 2]]]];
  const r = readHoudiniGeo(enc(json(tree)), "ordered.geo");
  const two = r.parts.find((p) => p.name === "two");
  check(!!two && faceCount(two) === 4, `ordered selection [0, 2]: a part of 4 triangles (got ${facesOfMaybe(two).length}, parts ${JSON.stringify(r.parts.map((p) => p.name))})`);
}

// 18. stringarray, arraydata and dictionary attributes: the walk reads the mesh past them, and the dictionary kinds are counted
{
  const tree = meshTree({ points: CUBE_POINTS, polys: CUBE_QUADS }) as unknown[];
  const at = tree[tree.indexOf("attributes") + 1] as unknown[];
  const pl = at[at.indexOf("pointattributes") + 1] as unknown[];
  pl.push(
    [["scope", "public", "type", "arraydata", "name", "arr", "options", {}], ["storage", "fpreal32", "size", 1, "values", [[1, 2, 3], [4], [5, 6]]]],
    [["scope", "public", "type", "stringarray", "name", "strs", "options", {}], ["storage", "int32", "size", 1, "strings", ["a", "b", "c"], "indices", [[0, 1], [2]]]],
    [["scope", "public", "type", "dictarray", "name", "dd", "options", {}], ["storage", "int32", "size", 1, "dicts", [{ sample: { type: "int", value: 0 } }]]],
  );
  const r = readHoudiniGeo(enc(json(tree)), "arrays.geo");
  check(triCount(r) === 12 && near(area(r), 6), `arraydata and stringarray read past: the cube is unchanged (got ${triCount(r)} triangles)`);
  check(r.skipped["dictarray attribute"] === 1, `a dictarray attribute is counted as left out (skipped ${JSON.stringify(r.skipped)})`);
}

// ---- real files, when a folder is given --------------------------------------------------------

const samples = process.env.HOUDINI_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(geo|bgeo)(\.gz)?$/i.test(f)) files.push(p);
    }
  };
  walk(samples);
  files.sort();
  for (const p of files) {
    const name = p.slice(samples.length + 1);
    const version = (() => {
      const head = readFileSync(p).subarray(0, 400).toString("latin1");
      const m = /fileversion\x00?[^\w]{0,6}?"?([0-9][0-9.]*)"?/.exec(head) ?? /fileversion"?,?\s*"([0-9.]+)"/.exec(head);
      return m?.[1] ?? "?";
    })();
    let row: string;
    try {
      const r = readHoudiniGeo(new Uint8Array(readFileSync(p)), p.split("/").pop()!);
      row = `parts ${r.parts.length} faces ${triCount(r)} skipped ${JSON.stringify(r.skipped)}`;
      const twin = p.replace(/\.bgeo$/i, ".geo");
      if (/\.bgeo$/i.test(p) && existsSync(twin)) {
        const t = readHoudiniGeo(new Uint8Array(readFileSync(twin)), twin.split("/").pop()!);
        row += ` twin ${sameMesh(t, r, 1e-4) ? "same" : "DIFFERENT"}`;
      }
    } catch (e) {
      row = `ERR ${(e as Error).message.slice(0, 140)}`;
    }
    console.log(`file ${name} version ${version} ${row}`);
  }
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
