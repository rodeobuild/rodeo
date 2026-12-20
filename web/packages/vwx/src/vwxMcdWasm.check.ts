// Checks the MiniCAD 7 reader in Rust (rust/src/mcd.rs, operations 1150 to 1156) against mcd.ts to the bit, and times it.
// Run from web/: npx tsx packages/vwx/src/vwxMcdWasm.check.ts
//   MCD_SAMPLES=/path/to/folder also reads every .mcd there (default: the local sample folder, when it is there); the
//   samples are local tests only, so only counts are printed, never a name.
//
// - seeded MiniCAD files made here: layers (Pascal names, 80-bit scales, some that don't read), every object type mcd.ts
//   reads at its size and at others, symbol definitions holding objects and instances placing them (turned, mirrored,
//   scaled, degenerate), groups, stray closers and unknown types; and each damaged (bytes changed, cut short);
// - readMcd, mcdShapes(readMcd), mcdRecords, isMcd and looksLikeMcd on each, and similarity on seeded boxes;
// - mcdOpen (1152), readMcd (1150) and the shapes (1151) timed against the TypeScript: the module loses (the read and
//   its shapes cross back as objects), so the reader is probe-only; the numbers are in docs/formats/vwx.md.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { isMcd, looksLikeMcd, mcdRecords, mcdShapes, readMcd, similarity } from "./mcd.ts";
import { best } from "./vwxViewports.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let failures = 0;
let compared = 0;
let handed = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) {
    failures++;
    if (failures < 30) console.log(`FAIL ${what}`);
  }
};

function mod(op: number, args: unknown[]): unknown {
  try {
    return wasm.strict(op, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    throw e;
  }
}

function ts(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

/** The module's answer against the TypeScript's: the same value, or handed over where the TypeScript throws. */
function same(what: string, got: unknown, want: unknown): void {
  const threw = typeof want === "object" && want !== null && "threw" in want;
  if (got === "handed") {
    handed++;
    return;
  }
  compared++;
  if (threw) return check(false, `${what}: the TypeScript throws (${(want as { threw: string }).threw}), the module answers`);
  const d = differ(got, want);
  check(d === "", `${what}: ${d}`);
}

/** A seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r = rng(1997);
const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

// ---- a MiniCAD 7 file made up ------------------------------------------------------------------------------

const MARK = 0x05792ca4;

/** A record of `type`, `size` bytes, its other bytes from `fill`. */
function rec(type: number, size: number, fill: (dv: DataView, b: Uint8Array) => void = () => {}): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 8; i < size; i++) b[i] = r() < 0.5 ? 0 : int(0, 255);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, size);
  dv.setUint32(4, r() < 0.9 ? MARK : 0);
  b[0x0d] = type;
  fill(dv, b);
  return b;
}
const coord = (): number => (r() < 0.1 ? pick([0, -1, 2 ** 31 - 1, -(2 ** 31)]) : int(-40_000_000, 40_000_000));
const putPoint = (dv: DataView, at: number): void => {
  if (at + 8 > dv.byteLength) return;
  dv.setInt32(at, coord());
  dv.setInt32(at + 4, coord());
};
/** an 80-bit extended real holding `v` (or random bytes) */
function putExtended(dv: DataView, at: number, v: number): void {
  if (at + 10 > dv.byteLength) return;
  if (r() < 0.15) return;
  if (v === 0) return void dv.setUint16(at, 0);
  const e = Math.floor(Math.log2(Math.abs(v)));
  dv.setUint16(at, (v < 0 ? 0x8000 : 0) | (e + 16383));
  dv.setBigUint64(at + 2, BigInt(Math.round((Math.abs(v) / 2 ** e) * 2 ** 52)) << 11n);
  if (r() < 0.05) dv.setUint16(at, int(0, 0xffff));
}
const sizeOr = (size: number): number => (r() < 0.08 ? pick([size - 2, size + 2, 20, size + 8]) : size);

function layer(): Uint8Array {
  return rec(31, pick([0x8a, 0x8a, 0x90, 0x60, 0x4e, 0x50]), (dv, b) => {
    const n = r() < 0.1 ? 0 : int(1, 24);
    if (0x4e < b.length) b[0x4e] = n;
    for (let i = 0; i < n && 0x4f + i < b.length; i++) b[0x4f + i] = r() < 0.04 ? int(0, 0x1f) : r() < 0.1 ? int(0x80, 0xff) : int(0x20, 0x7e);
    putExtended(dv, 0x80, pick([1, 2, 4, 24, 48, 96, 100, 192, 1200, 0, -1, 1e-320, 0.5]));
  });
}
function leaf(): Uint8Array {
  switch (pick(["line", "rect", "oval", "round", "arc", "polygon", "polyline", "text", "other", "group"])) {
    case "line":
      return rec(2, sizeOr(46), (dv) => (putPoint(dv, 0x1a), putPoint(dv, 0x22)));
    case "rect":
      return rec(3, sizeOr(42), (dv) => (putPoint(dv, 0x1a), putPoint(dv, 0x22)));
    case "oval":
      return rec(4, sizeOr(42), (dv) => (putPoint(dv, 0x1a), putPoint(dv, 0x22)));
    case "round":
      return rec(13, sizeOr(50), (dv) => {
        putPoint(dv, 0x1a);
        putPoint(dv, 0x22);
        if (dv.byteLength >= 50) dv.setInt32(0x2a, int(-1000, 3_000_000)), dv.setInt32(0x2e, int(-1000, 3_000_000));
      });
    case "arc":
      return rec(6, sizeOr(80), (dv) => {
        putPoint(dv, 0x1a);
        putPoint(dv, 0x22);
        if (r() < 0.6) {
          // a circle's box
          const y = coord() >> 1;
          const x = coord() >> 1;
          const d = int(1, 5_000_000);
          if (dv.byteLength >= 0x2a) dv.setInt32(0x1a, y), dv.setInt32(0x1e, x), dv.setInt32(0x22, y + d), dv.setInt32(0x26, x + d);
        }
        if (dv.byteLength >= 80) dv.setInt32(0x48, Math.round(int(-720, 720) * 65536 * r())), dv.setInt32(0x4c, pick([0, 360 * 65536, -360 * 65536, 90 * 65536, int(-500, 500) * 65536 + int(0, 65535)]));
      });
    case "polygon": {
      const n = int(0, 9);
      return rec(5, r() < 0.1 ? 46 + 8 * n + 4 : 46 + 8 * n, (dv) => {
        dv.setUint16(0x2a, int(0, 3));
        dv.setUint16(0x2c, n);
        for (let i = 0; i < n; i++) putPoint(dv, 0x2e + 8 * i);
      });
    }
    case "polyline": {
      const n = int(0, 9);
      return rec(21, r() < 0.1 ? 46 + 18 * n + 2 : 46 + 18 * n, (dv, b) => {
        dv.setUint16(0x2a, int(0, 3));
        dv.setUint16(0x2c, n);
        for (let i = 0; i < n; i++) {
          const at = 0x2e + 18 * i;
          if (at + 18 > b.length) break;
          putPoint(dv, at);
          b[at + 8] = r() < 0.8 ? 0x80 : 0;
          b[at + 9] = int(0, 6);
          dv.setInt32(at + 10, int(-100, 2_000_000));
        }
      });
    }
    case "text": {
      const chars = int(0, 30);
      return rec(10, 0x4a + chars + int(0, 4), (dv, b) => {
        putPoint(dv, 0x1a);
        b.fill(0, 0x4a);
        const lead = r() < 0.2;
        let at = 0x4a;
        if (lead) (b[at] = int(0, 0x1f)), (b[at + 1] = int(0, 255)), (at += 2);
        for (let i = 0; i < chars && at < b.length; i++, at++) b[at] = r() < 0.03 ? int(0, 0x1f) : r() < 0.1 ? int(0x80, 0xff) : r() < 0.05 ? 0x0d : int(0x20, 0x7e);
      });
    }
    case "group":
      return rec(11, 26);
    default:
      return rec(pick([7, 30, 33, 35, 54, 99, 120, 200]), int(20, 60));
  }
}
const names: number[] = [];
function definition(out: Uint8Array[]): void {
  const name = r() < 0.2 && names.length ? pick(names) : int(1, 400);
  names.push(name);
  out.push(
    rec(16, pick([60, 42, 30]), (dv) => {
      dv.setUint16(0x0e, name);
      putPoint(dv, 0x1a);
      putPoint(dv, 0x22);
      if (r() < 0.2 && dv.byteLength >= 42) dv.setInt32(0x22, dv.getInt32(0x1a)), dv.setInt32(0x26, dv.getInt32(0x1e));
    }),
  );
  for (let i = int(0, 8); i > 0; i--) out.push(r() < 0.1 ? instance() : leaf());
  out.push(rec(0, 20));
}
function instance(): Uint8Array {
  return rec(15, sizeOr(108), (dv) => {
    if (dv.byteLength >= 0x2e) dv.setUint16(0x2c, names.length && r() < 0.85 ? pick(names) : int(1, 400));
    putPoint(dv, 0x1a);
    putPoint(dv, 0x22);
    if (r() < 0.1 && dv.byteLength >= 0x2a) dv.setInt32(0x22, dv.getInt32(0x1a)), dv.setInt32(0x26, dv.getInt32(0x1e));
  });
}
/** A MiniCAD 7 file of about `objects` objects. */
function madeMcd(objects: number): Uint8Array {
  names.length = 0;
  const out: Uint8Array[] = [];
  const head = new Uint8Array(0x822);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, 0x822);
  for (let i = 8; i < head.length; i++) head[i] = r() < 0.7 ? 0 : int(0, 255);
  out.push(head);
  let open = 0;
  if (r() < 0.3) out.push(leaf());
  let made = 0;
  while (made < objects) {
    const x = r();
    if (x < 0.05) out.push(layer());
    else if (x < 0.1) definition(out);
    else if (x < 0.16) out.push(instance());
    else if (x < 0.19) (out.push(rec(11, 26)), open++);
    else if (x < 0.21) (out.push(rec(0, 20)), open--);
    else out.push(leaf());
    made++;
  }
  for (; open > 0; open--) out.push(rec(0, 20));
  const total = out.reduce((n, b) => n + b.length, 0);
  const file = new Uint8Array(total);
  let at = 0;
  for (const b of out) file.set(b, at), (at += b.length);
  return file;
}

// ---- comparing ------------------------------------------------------------------------------------------------

let files = 0;
let objects = 0;
function compare(label: string, bytes: Uint8Array): void {
  files++;
  same(`${label} isMcd`, mod(1153, [bytes]), isMcd(bytes));
  same(`${label} looksLikeMcd`, mod(1154, [bytes.subarray(0, 12)]), looksLikeMcd(bytes.subarray(0, 12)));
  same(`${label} mcdRecords`, mod(1155, [bytes]), ts(() => mcdRecords(bytes)));
  const read = ts(() => readMcd(bytes));
  same(`${label} readMcd`, mod(1150, [bytes]), read);
  const shapes = ts(() => mcdShapes(read as ReturnType<typeof readMcd>));
  if (!(typeof read === "object" && read !== null && "threw" in read)) objects += (shapes as { shapes: unknown[] }).shapes.length;
  same(`${label} mcdShapes`, mod(1151, [bytes]), typeof read === "object" && read !== null && "threw" in read ? read : shapes);
}

const made: [string, Uint8Array][] = [];
for (let k = 0; k < 400; k++) made.push([`made-up ${k}`, madeMcd(int(0, 80))]);
const folder = process.env.MCD_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx/mcd-7");
const local: Uint8Array[] = existsSync(folder) ? readdirSync(folder).filter((n) => /\.mcd$/i.test(n)).sort().map((n) => new Uint8Array(readFileSync(join(folder, n)))) : [];
for (const [label, b] of made) compare(label, b);
local.forEach((b, i) => compare(`local sample ${i + 1}`, b));
let damaged = 0;
for (const [label, b] of [...made.slice(0, 150), ...local.map((b, i) => [`local sample ${i + 1}`, b] as [string, Uint8Array])]) {
  for (let k = 0; k < 6; k++) {
    const d = b.slice();
    for (let j = int(1, 8); j > 0; j--) d[int(Math.min(0x822, d.length - 1), d.length - 1)] = int(0, 255);
    compare(`${label} damaged ${k}`, r() < 0.3 ? d.subarray(0, int(0, d.length)) : d);
    damaged++;
  }
}
console.log(`ok   readMcd, mcdShapes, mcdRecords, isMcd, looksLikeMcd: ${made.length} made-up files, ${local.length} local samples, ${damaged} damaged copies (${objects} shapes)`);

for (let k = 0; k < 2000; k++) {
  const p = (): { x: number; y: number } => ({ x: r() < 0.1 ? 0 : (r() - 0.5) * 100, y: r() < 0.1 ? 0 : (r() - 0.5) * 100 });
  const [d0, d1, q0, q1] = [p(), p(), p(), p()];
  if (r() < 0.1) Object.assign(d1, d0);
  if (r() < 0.1) Object.assign(q1, q0);
  const points = Array.from({ length: int(0, 5) }, p);
  const f = similarity(d0, d1, q0, q1);
  same("similarity", mod(1156, [d0, d1, q0, q1, points]), points.map(f));
}
console.log("ok   similarity");

// ---- timing ---------------------------------------------------------------------------------------------------

const timed: [string, Uint8Array][] = [["a made-up 200,000 objects", madeMcd(200_000)]];
if (local.length) timed.unshift(["the largest local sample", local.reduce((a, b) => (b.length > a.length ? b : a))]);
timed.unshift(["a made-up 2,000 objects", madeMcd(2000)], ["a made-up 50 objects", madeMcd(50)]);
for (const [label, b] of timed) {
  const tsOnce = (): unknown => {
    const read = readMcd(b);
    return mcdShapes(read);
  };
  const tsWarm = best(5, tsOnce);
  const modWarm = best(5, () => wasm.strict(1152, [b]));
  const readOnly = [best(5, () => readMcd(b)), best(5, () => wasm.strict(1150, [b]))];
  const shapesOnly = best(5, () => wasm.strict(1151, [b]));
  console.log(`time ${label} (${(b.length / 1e6).toFixed(2)} MB): readMcd + mcdShapes ${tsWarm.toFixed(2)} ms TypeScript, ${modWarm.toFixed(2)} module (mcdOpen, warm best of 5)`);
  console.log(`     readMcd alone ${readOnly[0].toFixed(2)} ms against ${readOnly[1].toFixed(2)}; the shapes alone (1151) ${shapesOnly.toFixed(2)}`);
}

console.log(failures ? `${failures} failures (${compared} compared, ${handed} handed to the TypeScript)` : `all vwxMcdWasm checks pass (${compared} compared, ${handed} handed to the TypeScript)`);
if (failures) process.exit(1);
