// Checks the MicroStation V7 shared cells (types 34 and 35) under Node. Run from web/:
//   npx tsx packages/dgn/src/dgnCells.check.ts
// The built checks need no files: a 2D file with a definition and instances, written here in bytes.
// With DGN_SAMPLES set to a folder, it also finds samp7.dgn (DGNLib's 16 definitions and 485 instances,
// Apache-2.0) under that folder and checks every instance's placed range block against its definition's
// elements placed by the instance's matrix and origin, within 3 UOR (the largest gap is 1.5 UOR).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDgn } from "./read.ts";
import type { DxfDrawing, DxfEntity } from "@rodeo.build/dxf/read";
import { scan, vax32 } from "./dgnViews.ts";
import { sharedDefinitionEnd, sharedGeometry, sharedName, sharedPlacement } from "./dgnCells.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

// ---- writing V7 bytes (the same layouts dgn.check.ts writes) --------------------------------------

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

/** A VAX D-float, the inverse of the reader's. */
function wDouble(b: Uint8Array, o: number, v: number): void {
  if (v === 0) return;
  const sign = v < 0 ? 0x80 : 0;
  const a = Math.abs(v);
  const floorLog = Math.floor(Math.log2(a));
  const exponent = floorLog + 1 + 128;
  const t = a / 2 ** (floorLog + 1);
  const fraction = BigInt(Math.round((t - 0.5) * 2 * 2 ** 55));
  const hi = Number(fraction >> 48n) & 0x7f;
  b[o] = hi | ((exponent & 1) << 7);
  b[o + 1] = ((exponent >> 1) & 0x7f) | sign;
  w16(b, o + 2, Number((fraction >> 32n) & 0xffffn));
  w16(b, o + 4, Number((fraction >> 16n) & 0xffffn));
  w16(b, o + 6, Number(fraction & 0xffffn));
}

interface Sym {
  level?: number;
  colour?: number;
}

/** One element: its four-byte header and the symbology at bytes 34 and 35. */
function element(type: number, size: number, sym: Sym, fill: (b: Uint8Array) => void): Uint8Array {
  const b = new Uint8Array(size);
  b[0] = (sym.level ?? 0) & 0x3f;
  b[1] = type & 0x7f;
  w16(b, 2, (size - 4) / 2);
  b[35] = sym.colour ?? 0;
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

/** A 2D TCB with 1000 UOR to the master unit (10 subunits of 100 UOR) and the origin at (1, 2) master units. */
function tcb2d(): Uint8Array {
  return element(9, 1536, { level: 8 }, (b) => {
    b[1214] = 0x10;
    w32vax(b, 1112, 10);
    w32vax(b, 1116, 100);
    b[1120] = "m".charCodeAt(0);
    b[1122] = "m".charCodeAt(0);
    b[1123] = "m".charCodeAt(0);
    [1240, 1248, 1256].forEach((o, i) => wDouble(b, o, [1, 2, 0][i] * 1000));
  });
}

/** A line (type 3) with two 2D points from byte 36. */
function line2d(a: number[], c: number[], sym: Sym): Uint8Array {
  return element(3, 52, sym, (b) => {
    w32vax(b, 36, a[0]);
    w32vax(b, 40, a[1]);
    w32vax(b, 44, c[0]);
    w32vax(b, 48, c[1]);
  });
}

function writeName(b: Uint8Array, name: string): void {
  for (let i = 0; i < name.length && i < 6; i++) b[164 + i] = name.charCodeAt(i);
}

/** A shared cell definition (34): 180 bytes, its total words at 36 and the name at 164; its elements follow it. */
function definition(name: string, kids: Uint8Array[], sym: Sym): Uint8Array {
  const kidBytes = kids.reduce((n, k) => n + k.length, 0);
  const totalWords = (180 - 38 + kidBytes) / 2;
  const head = element(34, 180, sym, (b) => {
    w16(b, 36, totalWords);
    writeName(b, name);
  });
  return concat([head, ...kids]);
}

/** A shared cell instance (35) in a 2D file: a 2 by 2 matrix (a, b, c, d) at 76, 84, 92 and 100, origin (x, y) at 148. */
function instance2d(name: string, m: number[], origin: number[], sym: Sym): Uint8Array {
  return element(35, 180, sym, (b) => {
    wDouble(b, 76, m[0]);
    wDouble(b, 84, m[1]);
    wDouble(b, 92, m[2]);
    wDouble(b, 100, m[3]);
    const dv = new DataView(b.buffer);
    dv.setInt32(148, origin[0], true);
    dv.setInt32(152, origin[1], true);
    writeName(b, name);
  });
}

function linesOf(d: DxfDrawing): DxfEntity[] {
  return d.entities.filter((e) => e.type === "LINE");
}

// ---- built files -------------------------------------------------------------------------------

const BOX = definition("BOX", [line2d([0, 0], [1000, 0], { level: 3 })], { level: 9 });

// one instance: scaled by 2 and turned a quarter turn, at (5000, 1000) UOR
const one = parseDgn(concat([tcb2d(), BOX, instance2d("BOX", [0, -2, 2, 0], [5000, 1000], { level: 4 })]));
const oneLines = linesOf(one);
check(oneLines.length === 1, `a shared cell instance draws its definition's line once (got ${oneLines.length})`);
const l1 = oneLines[0];
check(!!l1 && l1.shape.kind === "line" && near(l1.shape.a.x, 4) && near(l1.shape.a.y, -1) && near(l1.shape.b.x, 4) && near(l1.shape.b.y, 1),
  `the instance's matrix and origin place the line: (4, -1) to (4, 1) m (got ${l1 && l1.shape.kind === "line" ? JSON.stringify([l1.shape.a, l1.shape.b]) : "none"})`);
check(!!l1 && l1.layer === "Level 3", "the line keeps its own level, not the instance's");

// the definition itself is not drawn where it sits: no line at (0,0)-(1000,0) UOR, i.e. (-1,-2) to (0,-2) m
check(!oneLines.some((e) => e.shape.kind === "line" && near(e.shape.a.x, -1) && near(e.shape.a.y, -2)), "the definition is not drawn at its own place");
check(one.skipped["type 34"] === undefined && one.skipped["type 35"] === undefined, "neither a definition nor an instance is counted as skipped");

// two instances: each placed on its own
const two = parseDgn(concat([tcb2d(), BOX, instance2d("BOX", [1, 0, 0, 1], [0, 0], { level: 4 }), instance2d("BOX", [1, 0, 0, 1], [3000, 0], { level: 4 })]));
check(linesOf(two).length === 2, `two instances of one definition draw two lines (got ${linesOf(two).length})`);
const xs = linesOf(two).map((e) => e.shape.kind === "line" ? e.shape.a.x : NaN).sort((p, q) => p - q);
check(xs.length === 2 && near(xs[0], -1) && near(xs[1], 2), `each instance is placed at its own origin (got ${JSON.stringify(xs)})`);

// a definition with no instance draws nothing and is not counted as skipped
const lone = parseDgn(concat([tcb2d(), BOX]));
check(linesOf(lone).length === 0 && lone.skipped["type 34"] === undefined, "a definition with no instance draws nothing and is not skipped");

// an instance whose definition is missing is counted as skipped
const orphan = parseDgn(concat([tcb2d(), instance2d("NOPE", [1, 0, 0, 1], [0, 0], { level: 4 })]));
check(linesOf(orphan).length === 0 && orphan.skipped["shared cell (no definition)"] === 1, "an instance with no definition is counted as skipped");

// a mirrored matrix (determinant below zero) is drawn as placed, not refused
const TICK = definition("TICK", [line2d([0, 1000], [1000, 2000], { level: 3 })], { level: 9 });
const mirror = parseDgn(concat([tcb2d(), TICK, instance2d("TICK", [1, 0, 0, -1], [0, 0], { level: 4 })]));
const ml = linesOf(mirror)[0];
check(!!ml && ml.shape.kind === "line" && near(ml.shape.a.x, -1) && near(ml.shape.a.y, -3) && near(ml.shape.b.x, 0) && near(ml.shape.b.y, -4),
  `a mirrored instance draws its line mirrored: (-1, -3) to (0, -4) m (got ${ml && ml.shape.kind === "line" ? JSON.stringify([ml.shape.a, ml.shape.b]) : "none"})`);

// the names are read from byte 164 with a six-character limit
const probe = instance2d("BOXLONGNAME", [1, 0, 0, 1], [0, 0], { level: 4 });
const probeEl = scan(probe)[0];
check(sharedName(probe, probeEl) === "BOXLON", "a shared cell name is read up to six characters");
check(sharedDefinitionEnd(BOX, scan(BOX)[0]) === 180 + 52, "a definition's elements end 38 + 2 x totlength bytes into it (here the line's end, byte 232)");
const placedProbe = sharedPlacement(instance2d("BOX", [0, -2, 2, 0], [5000, 1000], {}), scan(instance2d("BOX", [0, -2, 2, 0], [5000, 1000], {}))[0], 2);
check(near(placedProbe.m[1], -2) && near(placedProbe.o[0], 5000), "a 2D instance's matrix and origin are read (row-major, origin in UORs)");

// ---- samp7.dgn, when a folder is given -----------------------------------------------------------

const samples = process.env.DGN_SAMPLES;
if (samples) {
  const find = (dir: string): string | null => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) {
        const hit = find(p);
        if (hit) return hit;
      } else if (n === "samp7.dgn") return p;
    }
    return null;
  };
  const file = find(samples);
  if (!file) {
    check(false, "samp7.dgn is in DGN_SAMPLES");
  } else {
    const b = new Uint8Array(readFileSync(file));
    const els = scan(b);
    const dimension: 2 | 3 = (b[1214] & 0x40) !== 0 ? 3 : 2;
    const defs = new Map<string, number[]>();
    els.forEach((e, i) => {
      if (e.type !== 34 || e.deleted) return;
      const end = sharedDefinitionEnd(b, e);
      const kids: number[] = [];
      for (let j = i + 1; j < els.length && els[j].at < end; j++) kids.push(j);
      defs.set(sharedName(b, e), kids);
    });
    let instances = 0;
    let verified = 0;
    let textOnly = 0;
    let worst = 0;
    const failed: string[] = [];
    for (const e of els) {
      if (e.type !== 35 || e.deleted) continue;
      instances++;
      const p = sharedPlacement(b, e, dimension);
      const kids = defs.get(p.name);
      if (!kids) {
        failed.push(`${p.name}: no definition`);
        continue;
      }
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      let approximated = false;
      for (const k of kids) {
        const c = els[k];
        if (c.deleted || c.type === 12 || c.type === 14) continue; // complex headers: their parts are the points
        let pts = sharedGeometry(b, c, dimension);
        if (pts === null) {
          // text and anything else with no geometry here: its own range block, as its corners
          approximated = true;
          const r = [0, 1, 2, 3, 4, 5].map((i) => (vax32(b, c.at + 4 + 4 * i) >>> 0) - 2 ** 31);
          pts = [];
          for (let m = 0; m < 8; m++) pts.push([m & 1 ? r[3] : r[0], m & 2 ? r[4] : r[1], m & 4 ? r[5] : r[2]]);
        }
        for (const q of pts) {
          const x = [0, 1, 2].map((row) => p.m[3 * row] * q[0] + p.m[3 * row + 1] * q[1] + p.m[3 * row + 2] * q[2] + p.o[row]);
          for (let a = 0; a < 3; a++) {
            lo[a] = Math.min(lo[a], x[a]);
            hi[a] = Math.max(hi[a], x[a]);
          }
        }
      }
      const r = [0, 1, 2, 3, 4, 5].map((i) => (vax32(b, e.at + 4 + 4 * i) >>> 0) - 2 ** 31);
      const gap = Math.max(Math.abs(lo[0] - r[0]), Math.abs(lo[1] - r[1]), Math.abs(lo[2] - r[2]), Math.abs(hi[0] - r[3]), Math.abs(hi[1] - r[4]), Math.abs(hi[2] - r[5]));
      worst = Math.max(worst, gap);
      if (approximated) textOnly++;
      if (gap <= 3) verified++;
      else failed.push(`${p.name}: placed range is ${gap.toFixed(1)} UOR from the placed definition`);
    }
    console.log(`samp7.dgn: ${dimension}D, ${defs.size} definitions, ${instances} instances, ${verified} placed ranges agree within 3 UOR (worst ${worst.toFixed(2)} UOR), ${textOnly} with a text child checked on its range corners`);
    check(defs.size === 16 && instances === 485, "samp7.dgn has 16 definitions and 485 instances");
    check(verified === instances, `every shared cell instance's placed range equals its definition's placed elements (${failed.slice(0, 5).join("; ")})`);
  }
}

if (failures > 0) {
  console.log(`${failures} dgn shared cell check(s) failed`);
  process.exit(1);
}
console.log("all dgn shared cell checks passed");
