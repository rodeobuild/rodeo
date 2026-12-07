// Checks the MicroStation V7 B-spline surface reader under Node. Run from web/:
//   npx tsx src/import/dgnSurfaces.check.ts
// The built checks need no files: small surfaces written here in bytes (a bilinear patch, a rational
// one, and refused ones). With DGN_SAMPLES set to a folder, it also finds samp4.dgn (DGNLib's MicroStation
// samples, Apache-2.0) and checks its 196 surfaces: each chain ends where its descriptor says, every row
// has the header's pole count, and each surface's range block is its control net's bounds within 3 UOR.
// The surfaces are then sampled: each one starts and ends on its corner poles (clamped, open in both
// directions) and every sampled point lies inside the control net's bounds.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDgn } from "./dgn.ts";
import { scan, u16, vax32 } from "./dgnViews.ts";
import { readBsplineSurface, sampleSurface, surfaceChainEnd, type BsplineSurface } from "./dgnSurfaces.ts";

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
function header(chainBytes: number, o: { order: number; rational: boolean; closed?: boolean; cols: number; knotsU: number; vOrder: number; rows: number; knotsV: number; bounds?: number }): Uint8Array {
  return element(24, 58, 1, (b) => {
    w32vax(b, 36, (chainBytes + 58 - 40) / 2);
    let flags = (o.order - 2) & 0xf;
    flags |= 0x10;
    if (o.rational) flags |= 0x40;
    if (o.closed) flags |= 0x80;
    w16(b, 40, flags);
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

// refused, each with its reason: trimmed, closed, a knot outside 0 to 1, a missing pole row
const trimmed = readOne(surface({ order: 2, rational: false, cols: 2, knotsU: 0, vOrder: 2, rows: 2, knotsV: 0, bounds: 1 }, [poleRow(CORNER[0]), poleRow(CORNER[1])]));
check(typeof trimmed === "string" && trimmed.startsWith("trimmed"), `a trimmed surface is refused with its reason (${typeof trimmed === "string" ? trimmed : "read"})`);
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
    let surfaces = 0, chainOk = 0, rowsOk = 0, rangeOk = 0, read = 0, trimmedN = 0, cornerOk = 0, inside = 0, worstRange = 0;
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
      if (typeof surf === "string") {
        if (surf.startsWith("trimmed")) trimmedN++;
        continue;
      }
      read++;
      const g = sampleSurface(surf, 2);
      const first = g[0][0], last = g[g.length - 1][g[0].length - 1];
      const p00 = surf.poles[0][0], pEnd = surf.poles[surf.poles.length - 1][surf.poles[0].length - 1];
      const close = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) < 2 && Math.abs(a[2] - b[2]) < 2;
      if (close(first, p00) && close(last, pEnd)) cornerOk++;
      // every sampled point lies within the control net's bounds (the convex hull property)
      let ok = true;
      for (const row of g) for (const p of row) for (let c = 0; c < 3; c++) if (p[c] < lo[c] - 2 || p[c] > hi[c] + 2) ok = false;
      if (ok) inside++;
    }
    console.log(`samp4.dgn: ${surfaces} surfaces, ${read} read, ${trimmedN} trimmed (boundaries not applied), chains ending on their descriptor ${chainOk}, pole rows per header ${rowsOk}, ranges within 3 UOR ${rangeOk} (worst ${worstRange.toFixed(2)})`);
    check(surfaces === 196 && chainOk === 196 && rowsOk === 196, "all 196 surfaces have their chain and rows as their headers say");
    check(rangeOk === 196, "every surface's range block is its control net's bounds within 3 UOR");
    check(read + trimmedN === 196, `every surface is read or counted as trimmed (${read} read, ${trimmedN} trimmed)`);
    check(cornerOk === read, `every read surface starts and ends on its corner poles (${cornerOk} of ${read})`);
    check(inside === read, `every sampled point lies within its control net's bounds (${inside} of ${read})`);
  }
}

if (failures > 0) {
  console.log(`${failures} dgn surface check(s) failed`);
  process.exit(1);
}
console.log("all dgn surface checks passed");
