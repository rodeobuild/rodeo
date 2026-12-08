// Checks the MicroStation V7 B-spline surface reader under Node. Run from web/:
//   npx tsx packages/dgn/src/dgnSurfaces.check.ts
// The built checks need no files: small surfaces written here in bytes (a bilinear patch, a rational
// one, trimmed ones and refused ones). The trimmed patch is flat (z = y / 10 over a unit square of UV), so
// its area is known: each unit of UV is 1e6 * sqrt(1.01) UOR². A hole square in the middle and a kept
// triangle must draw that area to 1e-6, and no triangle's centre may lie outside the kept region. With
// DGN_SAMPLES set to a folder, it also finds samp4.dgn (DGNLib's MicroStation samples, Apache-2.0) and
// checks its 196 surfaces: each chain ends where its descriptor says, every row has the header's pole
// count, each surface's range block is its control net's bounds within 3 UOR, and every surface is read.
// The untrimmed ones are sampled: each starts and ends on its corner poles. The trimmed ones are cut:
// every triangle's centre lies in the kept region the loops and holeOrigin give.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDgn } from "./read.ts";
import { scan, u16, vax32, type Pt3 } from "./dgnViews.ts";
import { meshSurface, pointInRing, readBsplineSurface, sampleSurface, surfaceChainEnd, type BsplineSurface, type SurfaceMesh, type UV } from "./dgnSurfaces.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;

// ---- writing V7 bytes -----------------------------------------------------------------------------

function w16(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >> 8) & 0xff;
}

function w32vax(b: Uint8Array, o: number, v: number): void {
  b[o] = (v >>> 16) & 0xff;
  b[o + 1] = (v >>> 24) & 0xff;
  b[o + 2] = v & 0xff;
  b[o + 3] = (v >>> 8) & 0xff;
}

function element(type: number, size: number, level: number, fill: (b: Uint8Array) => void): Uint8Array {
  const b = new Uint8Array(size);
  b[0] = level & 0x3f;
  b[1] = type & 0x7f;
  w16(b, 2, (size - 4) / 2);
  fill(b);
  return b;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A 3D TCB with 1000 UOR to the master unit and no global origin. */
function tcb3d(): Uint8Array {
  return element(9, 1536, 8, (b) => {
    b[1214] = 0x40;
    w32vax(b, 1112, 10);
    w32vax(b, 1116, 100);
    b[1120] = "m".charCodeAt(0);
    b[1122] = "m".charCodeAt(0);
  });
}

/** A surface's header (24): 58 bytes; the descriptor counts the chain's bytes from byte 40. */
function header(chainBytes: number, o: { order: number; rational: boolean; closed?: boolean; hole?: boolean; cols: number; knotsU: number; vOrder: number; rows: number; knotsV: number; bounds?: number }): Uint8Array {
  return element(24, 58, 1, (b) => {
    w32vax(b, 36, (chainBytes + 58 - 40) / 2);
    let flags = (o.order - 2) & 0xf;
    flags |= 0x10;
    if (o.rational) flags |= 0x40;
    if (o.closed) flags |= 0x80;
    w16(b, 40, flags);
    if (o.hole) w16(b, 32, 0x8000);
    w16(b, 42, o.cols);
    w16(b, 44, o.knotsU);
    w16(b, 48, (o.vOrder - 2) & 0xf);
    w16(b, 50, o.rows);
    w16(b, 52, o.knotsV);
    w16(b, 56, o.bounds ?? 0);
  });
}

/** A knot element (26): the U knots, then the V knots, each as an integer over 2^31 - 1 (VAX middle-endian). */
function knots(values: number[]): Uint8Array {
  return element(26, 36 + 4 * values.length, 1, (b) => values.forEach((v, i) => w32vax(b, 36 + 4 * i, Math.round(v * 2147483647))));
}

/** A pole row (21): count at 36 and the poles (x, y, z in UORs) from 38. */
function poleRow(poles: number[][]): Uint8Array {
  return element(21, 38 + 12 * poles.length, 1, (b) => {
    w16(b, 36, poles.length);
    poles.forEach((p, i) => {
      w32vax(b, 38 + 12 * i, p[0]);
      w32vax(b, 42 + 12 * i, p[1]);
      w32vax(b, 46 + 12 * i, p[2]);
    });
  });
}

/** A weight row (28): one weight per pole from byte 36, as an integer over 2^31 - 1. */
function weightRow(weights: number[]): Uint8Array {
  return element(28, 36 + 4 * weights.length, 1, (b) => weights.forEach((w, i) => w32vax(b, 36 + 4 * i, Math.round(w * 2147483647))));
}

/** A boundary element (25): its number at 36, its point count at 38, then the UV points (U, V) from 40 as integers over 2^31 - 1. */
function boundary(number: number, pts: UV[]): Uint8Array {
  return element(25, 40 + 8 * pts.length, 1, (b) => {
    w16(b, 36, number);
    w16(b, 38, pts.length);
    pts.forEach((p, i) => {
      w32vax(b, 40 + 8 * i, Math.round(p[0] * 2147483647));
      w32vax(b, 44 + 8 * i, Math.round(p[1] * 2147483647));
    });
  });
}

// ---- built surfaces -------------------------------------------------------------------------------

/** A surface: its header, then its chain. The descriptor is worked out from the chain's bytes. */
function surface(opts: Parameters<typeof header>[1], parts: Uint8Array[]): Uint8Array {
  const chainBytes = parts.reduce((n, p) => n + p.length, 0);
  return concat([header(chainBytes, opts), ...parts]);
}

/** A bilinear patch of 2 by 2 poles, uniform and open: the plane z = y / 10 over the square 0 to 1000 UOR. */
const CORNER = [[[0, 0, 0], [1000, 0, 0]], [[0, 1000, 100], [1000, 1000, 100]]];
function patch(rational: boolean, weights?: number[][]): Uint8Array {
  const parts: Uint8Array[] = [];
  CORNER.forEach((r, i) => {
    parts.push(poleRow(r));
    if (rational) parts.push(weightRow(weights ? weights[i] : [1, 1]));
  });
  return surface({ order: 2, rational, cols: 2, knotsU: 0, vOrder: 2, rows: 2, knotsV: 0 }, parts);
}

function readOne(bytes: Uint8Array): BsplineSurface | string {
  const els = scan(bytes);
  const h = els[0];
  const end = surfaceChainEnd(bytes, h);
  const kids = els.slice(1).filter((e) => e.at < end);
  return readBsplineSurface(bytes, h, kids, 3);
}

const flat = readOne(patch(false));
check(typeof flat !== "string", `a 2 by 2 bilinear patch is read (${typeof flat === "string" ? flat : "read"})`);
if (typeof flat !== "string") {
  const grid = sampleSurface(flat, 2);
  const c00 = grid[0][0], c11 = grid[grid.length - 1][grid[0].length - 1];
  check(near(c00[0], 0) && near(c00[1], 0) && near(c00[2], 0), `the patch starts on its corner pole (got ${c00.map((x) => x.toFixed(2))})`);
  check(near(c11[0], 1000) && near(c11[1], 1000) && near(c11[2], 100), `the patch ends on its far corner pole (got ${c11.map((x) => x.toFixed(2))})`);
  const mid = grid[Math.floor(grid.length / 2)][Math.floor(grid[0].length / 2)];
  check(near(mid[0], 500, 1e-6) && near(mid[1], 500, 1e-6) && near(mid[2], 50, 1e-6), `the centre of a bilinear patch is the average of its poles (got ${mid.map((x) => x.toFixed(3))})`);
}

// a rational patch whose poles all weigh 1 matches the plain patch; a heavier corner pulls the surface to it
const same = readOne(patch(true));
if (typeof same === "string") check(false, `a rational patch is read (${same})`);
else {
  const g = sampleSurface(same, 2);
  const m = g[Math.floor(g.length / 2)][Math.floor(g[0].length / 2)];
  check(near(m[0], 500, 1e-6) && near(m[2], 50, 1e-6), "weights of one give the same centre as a plain patch");
}
const heavy = readOne(patch(true, [[0.25, 1], [1, 1]]));
if (typeof heavy === "string") check(false, `a rational patch with a light corner is read (${heavy})`);
else {
  const g = sampleSurface(heavy, 2);
  const m = g[Math.floor(g.length / 2)][Math.floor(g[0].length / 2)];
  check(m[0] > 600 && m[1] > 500, `a light corner pulls the centre away from it (x 615 expected, got ${m.map((x) => x.toFixed(1))})`);
}

// ---- trims --------------------------------------------------------------------------------------

/** The 3D area of a mesh's polygons: each polygon fanned into triangles. */
function area3(polys: readonly (readonly Pt3[])[]): number {
  let total = 0;
  for (const poly of polys) {
    for (let i = 1; i + 1 < poly.length; i++) {
      const a = poly[0], b = poly[i], c = poly[i + 1];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cx = u[1] * v[2] - u[2] * v[1];
      const cy = u[2] * v[0] - u[0] * v[2];
      const cz = u[0] * v[1] - u[1] * v[0];
      total += Math.hypot(cx, cy, cz) / 2;
    }
  }
  return total;
}

/** The UV area of a mesh's polygons (fanned). */
function areaUV(polys: readonly (readonly UV[])[]): number {
  let total = 0;
  for (const poly of polys) {
    for (let i = 1; i + 1 < poly.length; i++) {
      const a = poly[0], b = poly[i], c = poly[i + 1];
      total += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    }
  }
  return total;
}

/** The signed area of a ring in UV (shoelace). */
function shoelace(ring: readonly UV[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** A polygon's centre in UV (the mean of its corners). */
const centreUV = (poly: readonly UV[]): UV => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];

/** The 3D area of the flat test patch per unit of UV: |Su x Sv| = 1e6 * sqrt(1.01). */
const PATCH_AREA_PER_UV = 1e6 * Math.sqrt(1.01);

/** A trimmed patch: the flat patch with the given boundaries, each {number, points}, and the holeOrigin bit. */
function trimmedPatch(bounds: { number: number; pts: UV[] }[], hole: boolean): Uint8Array {
  const parts: Uint8Array[] = [...bounds.map((x) => boundary(x.number, x.pts)), poleRow(CORNER[0]), poleRow(CORNER[1])];
  return surface({ order: 2, rational: false, hole, cols: 2, knotsU: 0, vOrder: 2, rows: 2, knotsV: 0, bounds: bounds.length }, parts);
}

const SQUARE_HOLE = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75], [0.25, 0.25]] as UV[];
const TRIANGLE = [[0.1, 0.1], [0.9, 0.1], [0.5, 0.9], [0.1, 0.1]] as UV[];

/** Each triangle of a trimmed mesh: its centre lies in the kept region (inside the square, outside the holes; or inside the loops). */
function centresKept(mesh: SurfaceMesh, loops: readonly (readonly UV[])[], holes: boolean): number {
  let outside = 0;
  for (const poly of mesh.uv) {
    const c = centreUV(poly);
    const inSquare = c[0] >= 0 && c[0] <= 1 && c[1] >= 0 && c[1] <= 1;
    const inLoop = loops.some((l) => pointInRing(c, l));
    const kept = holes ? inSquare && !inLoop : inLoop;
    if (!kept) outside++;
  }
  return outside;
}

// a square hole in the middle: the drawn area is the square less the hole, to 1e-6
{
  const sq = readOne(trimmedPatch([{ number: 1, pts: SQUARE_HOLE }], true));
  if (typeof sq === "string") check(false, `a surface with a hole loop is read (${sq})`);
  else {
    const mesh = meshSurface(sq, 4);
    if (typeof mesh === "string") check(false, `a surface with a hole loop is cut (${mesh})`);
    else {
      const expected = 0.75 * PATCH_AREA_PER_UV;
      const got = area3(mesh.polygons);
      check(Math.abs(got - expected) / expected < 1e-6, `a square hole leaves the square less the hole (expected ${expected.toFixed(3)}, drew ${got.toFixed(3)})`);
      check(centresKept(mesh, [SQUARE_HOLE], true) === 0, `no triangle lies in the hole (${mesh.polygons.length} triangles)`);
    }
  }
}

// a kept triangle: only its inside is drawn, to 1e-6
{
  const tri = readOne(trimmedPatch([{ number: 1, pts: TRIANGLE }], false));
  if (typeof tri === "string") check(false, `a surface with a kept loop is read (${tri})`);
  else {
    const mesh = meshSurface(tri, 4);
    if (typeof mesh === "string") check(false, `a surface with a kept loop is cut (${mesh})`);
    else {
      const expected = 0.32 * PATCH_AREA_PER_UV;
      const got = area3(mesh.polygons);
      check(Math.abs(got - expected) / expected < 1e-6, `a kept triangle draws its own area (expected ${expected.toFixed(3)}, drew ${got.toFixed(3)})`);
      check(centresKept(mesh, [TRIANGLE], false) === 0, `no triangle lies outside the kept triangle (${mesh.polygons.length} triangles)`);
    }
  }
}

// the same hole through the file reader: the drawn area is 0.75 of the plain patch's, to 1e-6
{
  const plain = area3(polygonsOf(parseDgn(concat([tcb3d(), patch(false)]))));
  const holed = area3(polygonsOf(parseDgn(concat([tcb3d(), trimmedPatch([{ number: 1, pts: SQUARE_HOLE }], true)]))));
  check(plain > 0 && Math.abs(holed / plain - 0.75) < 1e-6, `the file's hole mesh is 0.75 of the plain patch in the parsed drawing (got ${(holed / plain).toFixed(9)})`);
}

// refused, each with its reason: a loop that does not close, nested loops, a trim with no area, a count that disagrees
{
  const open = readOne(trimmedPatch([{ number: 1, pts: [[0.2, 0.2], [0.8, 0.2], [0.5, 0.8]] }], false));
  check(typeof open === "string" && open.startsWith("boundary 1 does not close"), `an open boundary is refused with its reason (${typeof open === "string" ? open : "read"})`);
  const nested = readOne(trimmedPatch([{ number: 1, pts: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9], [0.1, 0.1]] }, { number: 2, pts: SQUARE_HOLE }], true));
  check(typeof nested !== "string" && (() => { const m = meshSurface(nested, 4); return typeof m === "string" && m.startsWith("nested"); })(), "a loop inside a hole loop is refused with its reason");
  const full = readOne(trimmedPatch([{ number: 1, pts: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]] }], true));
  check(typeof full !== "string" && (() => { const m = meshSurface(full, 4); return typeof m === "string" && m.startsWith("the trim leaves no area"); })(), "a hole that covers the whole surface leaves no area and is refused");
  const badCount = readOne(surface({ order: 2, rational: false, hole: true, cols: 2, knotsU: 0, vOrder: 2, rows: 2, knotsV: 0, bounds: 2 }, [boundary(1, SQUARE_HOLE), poleRow(CORNER[0]), poleRow(CORNER[1])]));
  check(typeof badCount === "string" && badCount.startsWith("boundary count disagrees"), `a boundary count that disagrees with the header is refused (${typeof badCount === "string" ? badCount : "read"})`);
}

// refused, each with its reason: closed, a knot outside 0 to 1, a missing pole row
const closed = readOne(surface({ order: 2, rational: false, closed: true, cols: 2, knotsU: 0, vOrder: 2, rows: 2, knotsV: 0 }, [poleRow(CORNER[0]), poleRow(CORNER[1])]));
check(typeof closed === "string" && closed.startsWith("closed"), `a closed surface is refused with its reason (${typeof closed === "string" ? closed : "read"})`);
const outside = readOne(surface({ order: 3, rational: false, cols: 4, knotsU: 1, vOrder: 2, rows: 2, knotsV: 0 },
  [knots([1.5]), poleRow([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]), poleRow([[0, 1, 0], [1, 1, 0], [2, 1, 0], [3, 1, 0]])]));
check(typeof outside === "string" && outside.startsWith("knot outside"), `a knot outside 0 to 1 is refused (${typeof outside === "string" ? outside : "read"})`);
const missing = readOne(surface({ order: 2, rational: false, cols: 2, knotsU: 0, vOrder: 2, rows: 2, knotsV: 0 }, [poleRow(CORNER[0])]));
check(typeof missing === "string" && missing.startsWith("pole row missing"), `a surface with a pole row missing is refused (${typeof missing === "string" ? missing : "read"})`);

// the parser: a patch in a file is one mesh of one quad, and its pole rows are not drawn as lines
{
  const d = parseDgn(concat([tcb3d(), patch(false)]));
  check(d.meshes.length === 1 && d.meshes[0].faces.length === 16, `a one-span patch is one mesh of 4 by 4 quads (got ${d.meshes.length} meshes, ${d.meshes[0]?.faces.length} faces)`);
  check(!d.entities.some((e) => e.type === "BSPLINE POLE" || e.type === "LINE"), "the pole rows are not drawn as lines");
}

/** The faces of a parsed drawing's surface meshes, as corner lists (flat x, y, z per face). */
function polygonsOf(d: ReturnType<typeof parseDgn>): Pt3[][] {
  return d.meshes.flatMap((m) => m.faces.map((f) => {
    const out: Pt3[] = [];
    for (let i = 0; i + 2 < f.length; i += 3) out.push([f[i], f[i + 1], f[i + 2]]);
    return out;
  }));
}

// ---- samp4.dgn, when a folder is given -----------------------------------------------------------

const samples = process.env.DGN_SAMPLES;
if (samples) {
  const find = (dir: string): string | null => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) {
        const hit = find(p);
        if (hit) return hit;
      } else if (n === "samp4.dgn") return p;
    }
    return null;
  };
  const file = find(samples);
  if (!file) {
    check(false, "samp4.dgn is in DGN_SAMPLES");
  } else {
    const bytes = new Uint8Array(readFileSync(file));
    const els = scan(bytes);
    let surfaces = 0, chainOk = 0, rowsOk = 0, rangeOk = 0, read = 0, trimmedN = 0, trimmedRead = 0, cornerOk = 0, inside = 0, worstRange = 0, trimOutside = 0;
    const notCut: string[] = [];
    for (let i = 0; i < els.length; i++) {
      const h = els[i];
      if (h.type !== 24 || h.deleted) continue;
      surfaces++;
      const end = surfaceChainEnd(bytes, h);
      const kids: typeof els = [];
      for (let j = i + 1; j < els.length && els[j].at < end; j++) kids.push(els[j]);
      if (kids.length && kids[kids.length - 1].end === end) chainOk++;
      const npv = u16(bytes, h.at + 50);
      const rowCount = kids.filter((e) => e.type === 21).length;
      if (rowCount === npv) rowsOk++;
      // the range block against the control net's bounds
      const rows = kids.filter((e) => e.type === 21);
      const pts: number[][] = [];
      for (const r of rows) {
        const n = u16(bytes, r.at + 36);
        for (let c = 0; c < n; c++) pts.push([vax32(bytes, r.at + 38 + 12 * c), vax32(bytes, r.at + 42 + 12 * c), vax32(bytes, r.at + 46 + 12 * c)]);
      }
      const lo = [0, 1, 2].map((c) => Math.min(...pts.map((p) => p[c])));
      const hi = [0, 1, 2].map((c) => Math.max(...pts.map((p) => p[c])));
      const rg = [0, 1, 2, 3, 4, 5].map((q) => (vax32(bytes, h.at + 4 + 4 * q) >>> 0) - 2 ** 31);
      const gap = Math.max(Math.abs(lo[0] - rg[0]), Math.abs(lo[1] - rg[1]), Math.abs(lo[2] - rg[2]), Math.abs(hi[0] - rg[3]), Math.abs(hi[1] - rg[4]), Math.abs(hi[2] - rg[5]));
      worstRange = Math.max(worstRange, gap);
      if (gap <= 3) rangeOk++;
      const surf = readBsplineSurface(bytes, h, kids, 3);
      if (typeof surf === "string") continue;
      read++;
      const trimmed = surf.trim !== null;
      if (trimmed) trimmedN++;
      const mesh = meshSurface(surf, 2);
      if (typeof mesh === "string") {
        console.log(`  surface at ${h.at}: counted, not cut (${mesh})`);
        notCut.push(mesh);
        continue;
      }
      if (trimmed) trimmedRead++;
      // every drawn point lies within the control net's bounds (the convex hull property)
      let ok = true;
      for (const poly of mesh.polygons) for (const p of poly) for (let c = 0; c < 3; c++) if (p[c] < lo[c] - 2 || p[c] > hi[c] + 2) ok = false;
      if (ok) inside++;
      if (!trimmed) {
        const g = sampleSurface(surf, 2);
        const first = g[0][0], last = g[g.length - 1][g[0].length - 1];
        const p00 = surf.poles[0][0], pEnd = surf.poles[surf.poles.length - 1][surf.poles[0].length - 1];
        const close = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) < 2 && Math.abs(a[2] - b[2]) < 2;
        if (close(first, p00) && close(last, pEnd)) cornerOk++;
        continue;
      }
      // the trimmed surface: each triangle's centre lies in the kept region
      const loops = surf.trim!.loops;
      const outsideN = centresKept(mesh, loops, surf.trim!.holes);
      trimOutside += outsideN;
      const area = area3(mesh.polygons);
      const uvKept = areaUV(mesh.uv);
      const box = [0, 1, 2].map((c) => [Math.min(...mesh.polygons.flat().map((p) => p[c])), Math.max(...mesh.polygons.flat().map((p) => p[c]))]);
      const loopArea = loops.map((l) => Math.abs(shoelace(l)));
      console.log(`  trimmed surface at ${h.at}: holes=${surf.trim!.holes} loops=${loops.length} (UV areas ${loopArea.map((a) => a.toFixed(4)).join(", ")}) kept UV area ${uvKept.toFixed(4)} triangles ${mesh.polygons.length} 3D area ${area.toFixed(1)} UOR² box x ${box[0].map((x) => x.toFixed(1)).join(" to ")} y ${box[1].map((x) => x.toFixed(1)).join(" to ")} z ${box[2].map((x) => x.toFixed(1)).join(" to ")} centres outside ${outsideN}`);
    }
    console.log(`samp4.dgn: ${surfaces} surfaces, ${read} read (${trimmedN} trimmed, ${trimmedRead} cut to their loops), chains ending on their descriptor ${chainOk}, pole rows per header ${rowsOk}, ranges within 3 UOR ${rangeOk} (worst ${worstRange.toFixed(2)})`);
    check(surfaces === 196 && chainOk === 196 && rowsOk === 196, "all 196 surfaces have their chain and rows as their headers say");
    check(rangeOk === 196, "every surface's range block is its control net's bounds within 3 UOR");
    check(read === 196, `every surface is read (${read} of 196)`);
    check(trimmedN === 5, `samp4 has five trimmed surfaces (${trimmedN})`);
    check(trimmedRead === 3 && notCut.length === 2 && notCut.every((r) => r.startsWith("boundaries cross")), `three trimmed surfaces are cut and the two whose loop touches itself are counted with their reason (${trimmedRead} cut, ${notCut.length} not cut)`);
    check(trimOutside === 0, `no triangle of a trimmed surface lies outside its kept region (${trimOutside} outside)`);
    check(cornerOk === read - trimmedN, `every untrimmed surface starts and ends on its corner poles (${cornerOk} of ${read - trimmedN})`);
    check(inside === trimmedRead + (read - trimmedN), `every drawn point lies within its control net's bounds (${inside} of the ${trimmedRead + (read - trimmedN)} cut)`);
  }
}

if (failures > 0) {
  console.log(`${failures} dgn surface check(s) failed`);
  process.exit(1);
}
console.log("all dgn surface checks passed");
