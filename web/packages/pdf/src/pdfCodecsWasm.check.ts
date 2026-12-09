// Checks pdf.wasm (the Rust in ../rust) against the TypeScript it routes: the fax decoder (pdfFax.ts), the standard
// security handler (pdfCrypt.ts), the ICC readers (pdfIcc.ts), JBIG2 (pdfJbig2.ts) and JPEG 2000 (pdfJpx.ts). Run from web/:
//   npx tsx packages/pdf/src/pdfCodecsWasm.check.ts </dev/null
// Each section compares the module with the TypeScript on made-up inputs (valid and damaged, cut and scrambled), on
// the public PDF samples (every picture stream and encrypted file the package's own reader hands to these routines,
// caught by wrapping wasm.call while openPdf reads each sample), and on one big input, timed alone for each.
// PDF_CODECS_ROUNDS scales the made-up counts (default 1). A trap counts as a failure; a hand-off to the TypeScript
// (`to_typescript`) is counted and printed, not failed.

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { ccittFax, ccittFaxDetail, ccittFaxDetailTs, ccittFaxTs, faxParmsTs, faxRunCodes } from "./pdfFax.ts";
import { openPdf } from "./read.ts";
import {
  aesCbcDecryptTs,
  aesCbcEncryptTs,
  decryptWithTs,
  fileKeyOfTs,
  hashFor,
  md5Ts,
  objectKeyTs,
  openStandardTs,
  rc4Ts,
  sha256Ts,
  sha384Ts,
  sha512Ts,
  type CryptMethod,
  type StandardSecurity,
  userEntryOfTs,
} from "./pdfCrypt.ts";
import { clamp01, iccCmykColor as iccCmykColorTs, iccColor as iccColorTs, labToSrgb, labToSrgbFrom as labToSrgbFromTs, srgbEncode, type Curve, type IccCmykColor, type IccColor } from "./pdfIcc.ts";
import { jbig2DetailTs, jbig2Ts } from "./pdfJbig2.ts";
import { decodeJpxPlanes, decodeJpxPlanesTs, decodeJpxTs, splitJpx, splitJpxIndexTs, splitJpxTs } from "./pdfJpx.ts";
import { wasm } from "./wasm.ts";

const wasmBytes = readFileSync(new URL("../pdf.wasm", import.meta.url));
await wasm.use(wasmBytes);
console.log(`pdf.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes): ${wasm.inUse() ? "in use" : "NOT in use"}`);
if (!wasm.inUse()) process.exit(1);

const ROUNDS = Number(process.env.PDF_CODECS_ROUNDS ?? 1);
const SAMPLES = process.env.PDF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/pdf`;


// ---- ICC plans: pdf.wasm's icc.rs parses a profile into a plan (its tone curves, matrices and lut tables), kept for the
// PDF parser's port to Rust. The editor keeps pdfIcc.ts (a profile is parsed once, and its colour functions run per pixel
// in JavaScript), so the plan is checked here by building pdfIcc.ts's colour functions from it and comparing their colours.

type PlanCurve = { kind: "identity" } | { kind: "gamma"; gamma: number } | { kind: "table"; table: number[] } | { kind: "para"; fn: number; p: number[] };

/** The tone curve of a plan's curve (the closures of curveOfTs). */
function curveFromPlan(c: PlanCurve): Curve {
  if (c.kind === "identity") return (x) => x;
  if (c.kind === "gamma") {
    const gamma = c.gamma;
    return (x) => Math.pow(clamp01(x), gamma);
  }
  if (c.kind === "table") {
    const table = c.table;
    const n = table.length;
    return (x) => {
      const pos = clamp01(x) * (n - 1);
      const i = Math.min(n - 2, Math.floor(pos));
      const f = pos - i;
      return table[i] * (1 - f) + table[i + 1] * f;
    };
  }
  const [g, a, bb, c2, d, e, f] = c.p;
  const pw = (x: number): number => Math.pow(Math.max(0, x), g);
  switch (c.fn) {
    case 0:
      return (x) => pw(clamp01(x));
    case 1:
      return (x) => (x >= -bb / a ? pw(a * x + bb) : 0);
    case 2:
      return (x) => (x >= -bb / a ? pw(a * x + bb) + c2 : c2);
    case 3:
      return (x) => (x >= d ? pw(a * x + bb) : c2 * x);
    default:
      return (x) => (x >= d ? pw(a * x + bb) + e : c2 * x + f);
  }
}

/** The colour function of a profile's plan from iccColor in pdf.wasm. */
function colorFromPlan(p: { kind: "srgb" | "gray" | "rgb"; curve?: PlanCurve; curves?: PlanCurve[]; m?: number[] }): IccColor {
  if (p.kind === "srgb") return { rgb: (r, g, bl) => [r, g, bl] };
  if (p.kind === "gray") {
    const curve = curveFromPlan(p.curve!);
    return {
      rgb: (r) => {
        const y = srgbEncode(clamp01(curve(r)));
        return [y, y, y];
      },
    };
  }
  const curves = p.curves!.map(curveFromPlan);
  const mf = p.m!;
  const m = [mf.slice(0, 3), mf.slice(3, 6), mf.slice(6, 9)];
  return {
    rgb: (x, y, z) => {
      const lin = [curves[0](x), curves[1](y), curves[2](z)].map(clamp01);
      return [0, 1, 2].map((i) => srgbEncode(clamp01(m[i][0] * lin[0] + m[i][1] * lin[1] + m[i][2] * lin[2]))) as [number, number, number];
    },
  };
}

/** The colour function of a CMYK profile's plan from iccCmykColor in pdf.wasm (the arithmetic of iccCmykColorTs). */
function cmykFromPlan(p: { grid: number; wide: boolean; inTables: number[][]; clut: number[]; outTables: number[][] }): IccCmykColor {
  const grid = p.grid;
  const table = (t: number[]): Curve => {
    const n = t.length;
    return (x) => {
      const pos = clamp01(x) * (n - 1);
      const i = Math.min(n - 2, Math.floor(pos));
      const f = pos - i;
      return t[i] * (1 - f) + t[i + 1] * f;
    };
  };
  const inCurves = p.inTables.map(table);
  const outCurves = p.outTables.map(table);
  const clut = p.clut;
  const outCh = 3;
  const strides = [grid ** 3 * outCh, grid ** 2 * outCh, grid * outCh, outCh];
  return {
    rgb: (c, m, y, k) => {
      const x = [c, m, y, k].map((t, ch) => inCurves[ch](t));
      const pos = x.map((t) => clamp01(t) * (grid - 1));
      const lo = pos.map((q) => Math.min(grid - 2, Math.floor(q)));
      const frac = pos.map((q, i) => q - lo[i]);
      const out = [0, 0, 0];
      for (let corner = 0; corner < 16; corner++) {
        let weight = 1;
        let index = 0;
        for (let d = 0; d < 4; d++) {
          const up = (corner >> d) & 1;
          weight *= up ? frac[d] : 1 - frac[d];
          index += (lo[d] + up) * strides[d];
        }
        if (weight === 0) continue;
        for (let ch = 0; ch < 3; ch++) out[ch] += weight * clut[index + ch];
      }
      const enc = out.map((t, ch) => outCurves[ch](t));
      const lab = p.wide
        ? [(enc[0] * 65535 * 100) / 65280, (enc[1] * 65535) / 256 - 128, (enc[2] * 65535) / 256 - 128]
        : [enc[0] * 100, enc[1] * 255 - 128, enc[2] * 255 - 128];
      return labToSrgb(lab[0], lab[1], lab[2]);
    },
  };
}

// ---- harness ----------------------------------------------------------------------------------------------------

type Out = { ok: unknown } | { err: string } | { trap: string } | { handed: string };

/** What a call gives: its value, its error's message, a trap (Rust side only) or a hand-off to the TypeScript. */
function outcome(f: () => unknown, rust: boolean): Out {
  try {
    return { ok: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    if (rust && (e instanceof WebAssembly.RuntimeError || e instanceof RangeError)) return { trap: String((e as Error).message) };
    return { err: (e as Error).message };
  }
}

/** The first place two values differ, comparing byte arrays with Buffer.compare (differ walks every element). */
function diffOf(a: unknown, b: unknown, at = ""): string {
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return `${at}: ${a.length} bytes are not ${b.length}`;
    if (Buffer.compare(a, b) === 0) return "";
    let i = 0;
    while (a[i] === b[i]) i++;
    return `${at}[${i}]: ${a[i]} is not ${b[i]}`;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !ArrayBuffer.isView(a) && !Array.isArray(a) && !(a instanceof Map)) {
    const ka = Object.keys(a).join(","), kb = Object.keys(b).join(",");
    if (ka !== kb) return `${at}: keys ${ka} are not ${kb}`;
    for (const k of Object.keys(a)) {
      const d = diffOf((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
      if (d) return d;
    }
    return "";
  }
  return differ(a, b, at);
}

const stats = { cases: 0, handed: 0, fails: 0 };
const firstFails: string[] = [];
function fail(label: string, what: string): void {
  stats.fails++;
  if (firstFails.length < 20) firstFails.push(`${label}: ${what}`);
}

/** TypeScript's value or message against the module's: the same to the bit, or the same words. */
function compare(label: string, ts: () => unknown, rust: () => unknown): void {
  const a = outcome(ts, false);
  const b = outcome(rust, true);
  stats.cases++;
  if ("handed" in b) {
    stats.handed++;
    return;
  }
  if ("trap" in b) return fail(label, `the module trapped: ${b.trap}`);
  if ("ok" in a && "ok" in b) {
    const d = diffOf(a.ok, b.ok);
    if (d) fail(label, d);
    return;
  }
  if ("err" in a && "err" in b && a.err === b.err) return;
  fail(label, `TypeScript ${"err" in a ? `throws "${a.err}"` : "gives a value"}, the module ${"err" in b ? `throws "${b.err}"` : "gives a value"}`);
}

function section(name: string, before: number, startedAt: number): void {
  const failed = stats.fails - before;
  console.log(`${failed === 0 ? "ok  " : "FAIL"} ${name} (${((Date.now() - startedAt) / 1000).toFixed(1)} s, ${failed} failures)`);
  if (failed) for (const f of firstFails.slice(-failed)) console.log(`     ${f}`);
}

// ---- seeded made-up inputs --------------------------------------------------------------------------------------

let seed = 9521;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;

/** A bit string (of 0s and 1s) packed most significant bit first, padded with zeros to a whole byte. */
function packBits(bits: string): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i] === "1") out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** A row of runs, alternating from white, as the one-dimensional codes of T.4 (with a line's end-of-line when asked). */
function oneDRows(columns: number, rows: number, eol: boolean): string {
  let s = "";
  for (let r = 0; r < rows; r++) {
    if (eol) s += "000000000001";
    let left = columns;
    let black = false;
    while (left > 0) {
      const run = Math.min(left, rand() < 0.1 ? int(2700) : int(Math.max(2, Math.ceil(columns / 3))) + (rand() < 0.5 ? 0 : 1));
      s += faxRunCodes(run, black).join("");
      left -= run;
      black = !black;
    }
  }
  return s;
}

/** Random bits in the shape of two-dimensional coding: mode codes most often, then runs. */
function randomBits(n: number): string {
  let s = "";
  while (s.length < n) s += rand() < 0.5 ? (rand() < 0.5 ? "1" : "011") : rand() < 0.5 ? "0000000000" + (rand() < 0.5 ? "1" : "") : (rand() < 0.5 ? "010" : "001");
  return s.slice(0, n);
}

function randomParms(): Record<string, unknown> {
  const p: Record<string, unknown> = {
    K: pick([-1, -1, -1, 0, 0, 1, 2, -2, 0.5, -0.5, NaN, undefined]),
    Columns: pick([1, 2, 7, 8, 9, 16, 33, 100, 1728, 1800, 2561, 2600, 0, -3, 1.5, NaN, undefined]),
    Rows: pick([0, 0, 1, 3, 5, 10, 0.5, -1, 1000, undefined]),
    EncodedByteAlign: rand() < 0.2,
    EndOfLine: rand() < 0.2,
    EndOfBlock: rand() < 0.5,
    BlackIs1: rand() < 0.3,
    DamagedRowsBeforeError: int(3),
  };
  if (rand() < 0.02) p.K = "1";
  return p;
}

/** The made-up fax streams: valid one- and two-dimensional rows, random bits, then cut short or scrambled. */
function madeUpFax(): { data: Uint8Array; parms: Record<string, unknown> } {
  const parms = randomParms();
  const columns = pick([8, 9, 16, 37, 100, 1728, 2600]);
  let bits: string;
  const r = rand();
  if (r < 0.4) bits = oneDRows(columns, 1 + int(6), rand() < 0.3);
  else if (r < 0.7) bits = oneDRows(columns, 1 + int(3), false) + "000000000001000000000001";
  else bits = randomBits(8 + int(400));
  const data = packBits(bits);
  const c = rand();
  if (c < 0.15 && data.length) return { data: data.subarray(0, int(data.length)), parms };
  if (c < 0.25 && data.length) {
    const d = data.slice();
    for (let k = 0; k < 1 + int(3); k++) d[int(d.length)] ^= 1 << int(8);
    return { data: d, parms };
  }
  return { data, parms };
}

// ---- sections ---------------------------------------------------------------------------------------------------

const t0 = Date.now();
let before = stats.fails;

// fax: the module against the TypeScript on made-up streams and parms, with each entry point
{
  const started = Date.now();
  const n = 3000 * ROUNDS;
  for (let k = 0; k < n; k++) {
    const { data, parms } = madeUpFax();
    compare(`fax detail #${k}`, () => ccittFaxDetailTs(data, parms as never), () => wasm.strict(0, [data, parms]));
    if (k % 3 === 0) compare(`fax bits #${k}`, () => ccittFaxTs(data, parms as never), () => wasm.strict(1, [data, parms]));
  }
  // faxParms on odd options and pictures
  const opts: unknown[] = [null, undefined, {}, { K: -1 }, { K: "1" }, { Columns: 8, Rows: "x", BlackIs1: true }, { K: Infinity, Columns: NaN, EndOfBlock: 0 }, { Columns: -2.7, DamagedRowsBeforeError: 4.9, EncodedByteAlign: true }];
  const pics: unknown[] = [null, undefined, { width: 16, height: 4 }, { width: 0.5, height: 2 }, { width: Infinity, height: 3.9 }, { width: "8", height: 1 }, { width: true }, {}];
  for (const o of opts) for (const pic of pics) compare(`faxParms ${JSON.stringify(o)} ${JSON.stringify(pic)}`, () => faxParmsTs(o as never, pic as never), () => wasm.strict(2, [o, pic]));
  section(`fax made-up streams and parms (${n.toLocaleString("en")} streams, entry points by turn)`, before, started);
  before = stats.fails;
}

// the module's call for the TypeScript's routed names: after wasm.use(null) they give the TypeScript's values
{
  const started = Date.now();
  const sample = new Uint8Array([0x10, 0x20, 0x30, 0xff]);
  const parms = { K: 0, Columns: 8, Rows: 4, EncodedByteAlign: false, EndOfLine: false, EndOfBlock: true, BlackIs1: false, DamagedRowsBeforeError: 0 };
  const viaModule = ccittFax(sample, parms);
  await wasm.use(null);
  const off = ccittFax(sample, parms);
  const detailOff = ccittFaxDetail(sample, parms);
  await wasm.use(wasmBytes);
  const back = ccittFax(sample, parms);
  const d = diffOf(viaModule, off) || diffOf(off, ccittFaxTs(sample, parms)) || diffOf(back, off);
  if (d) fail("routing", d);
  if (!detailOff || typeof detailOff.rows !== "number") fail("routing", "ccittFaxDetail gives no rows with the module off");
  section("routing: with the module off the routed names give the TypeScript's values", before, started);
  before = stats.fails;
}

// ---- the digests, RC4, AES and the standard security handler (pdfCrypt.ts) --------------------------------------

/** Bytes of a length, from the seeded generator. */
function bytesOf(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = int(256);
  return b;
}

/** A valid revision 2 to 4 or 5 to 6 security dictionary (with the empty user password), and its file key. */
function validStandard(): { s: Record<string, unknown>; key: Uint8Array } {
  const rev = pick([2, 2, 3, 3, 4, 4, 5, 6, 6]);
  const id0 = bytesOf(pick([0, 16, 16, 32]));
  const p = pick([-4, 3904, 0xfffffffc | 0, 2 ** 31 + 5, 1.5, 4294967295]);
  const encryptMetadata = rand() < 0.5;
  if (rev >= 5) {
    const key = bytesOf(32);
    const vs = bytesOf(8);
    const ks = bytesOf(8);
    const empty = new Uint8Array(0);
    const uHash = hashFor(rev, empty, vs, empty);
    const u = new Uint8Array(48);
    u.set(uHash.subarray(0, 32), 0);
    u.set(vs, 32);
    u.set(ks, 40);
    const intermediate = hashFor(rev, empty, ks, empty);
    const ue = aesCbcEncryptTs(intermediate, new Uint8Array(16), key);
    return { s: { revision: rev, keyBytes: 32, o: bytesOf(48), u, ue, p, id0, encryptMetadata }, key };
  }
  const n = rev === 2 ? 5 : pick([5, 6, 8, 12, 16]);
  const base = { revision: rev, keyBytes: n, o: bytesOf(32), u: new Uint8Array(32), ue: new Uint8Array(0), p, id0, encryptMetadata } as unknown as StandardSecurity;
  const key = fileKeyOfTs(base);
  const entry = userEntryOfTs(rev, key, id0);
  const u = rev === 2 ? entry : Uint8Array.from([...entry.subarray(0, 16), ...bytesOf(16)]);
  return { s: { ...base, u }, key };
}

/** A security dictionary as made up or damaged: valid ones, each field changed, cut, or given a stray type. */
function madeUpStandard(): Record<string, unknown> {
  const { s } = validStandard();
  const r = rand();
  if (r < 0.3) return s;
  const t = { ...s };
  const field = pick(["o", "u", "ue", "id0", "revision", "keyBytes", "p", "encryptMetadata"]);
  if (r < 0.6) {
    const v = t[field];
    if (v instanceof Uint8Array && v.length) t[field] = v.subarray(0, int(v.length));
    else if (typeof v === "number") t[field] = pick([0, 1, 2, 3, 4, 5, 6, 7, -1, 16.5, NaN, 1e20]);
  } else if (r < 0.8) {
    const v = t[field];
    if (v instanceof Uint8Array && v.length) {
      const c = v.slice();
      c[int(c.length)] ^= 1 << int(8);
      t[field] = c;
    }
  } else {
    t[field] = pick([undefined, null, "2", true, 0, NaN, 3.7]);
  }
  return t;
}

{
  const started = Date.now();
  for (let len = 0; len <= 300; len++) {
    const d = bytesOf(len);
    compare(`md5 ${len} bytes`, () => md5Ts(d), () => wasm.strict(3, [d]));
    compare(`sha256 ${len} bytes`, () => sha256Ts(d), () => wasm.strict(7, [d]));
    compare(`sha384 ${len} bytes`, () => sha384Ts(d), () => wasm.strict(8, [d]));
    compare(`sha512 ${len} bytes`, () => sha512Ts(d), () => wasm.strict(9, [d]));
  }
  for (let k = 0; k < 40 * ROUNDS; k++) {
    const d = bytesOf(int(20000));
    compare(`md5 long #${k}`, () => md5Ts(d), () => wasm.strict(3, [d]));
    compare(`sha512 long #${k}`, () => sha512Ts(d), () => wasm.strict(9, [d]));
    compare(`sha256 long #${k}`, () => sha256Ts(d), () => wasm.strict(7, [d]));
  }
  for (let k = 0; k < 3000 * ROUNDS; k++) {
    const key = bytesOf(int(20));
    const data = bytesOf(int(300));
    compare(`rc4 #${k}`, () => rc4Ts(key, data), () => wasm.strict(4, [key, data]));
  }
  const KEYS = [0, 1, 15, 16, 16, 16, 17, 24, 24, 31, 32, 32, 33];
  for (let k = 0; k < 4000 * ROUNDS; k++) {
    const key = bytesOf(pick(KEYS));
    const iv = bytesOf(pick([16, 16, 16, 0, 5, 20]));
    const data = bytesOf(pick([0, 15, 16, 17, 32, 48, int(200)]));
    const unpad = rand() < 0.5;
    compare(`aes decrypt #${k}`, () => aesCbcDecryptTs(key, iv, data, unpad), () => wasm.strict(5, [key, iv, data, unpad]));
    compare(`aes encrypt #${k}`, () => aesCbcEncryptTs(key, iv, data), () => wasm.strict(6, [key, iv, data]));
  }
  for (let k = 0; k < 800 * ROUNDS; k++) {
    const { key } = validStandard();
    const s = madeUpStandard();
    compare(`fileKeyOf #${k}`, () => fileKeyOfTs(s as never), () => wasm.strict(10, [s]));
    const id0 = bytesOf(int(20));
    const rev = pick([2, 3, 4, 5, 6, NaN]);
    const key2 = rand() < 0.2 ? new Uint8Array(0) : bytesOf(pick([5, 16]));
    compare(`userEntryOf #${k}`, () => userEntryOfTs(rev, key2, id0), () => wasm.strict(11, [rev, key2, id0]));
    compare(`userEntryOf valid #${k}`, () => userEntryOfTs(2, key, id0), () => wasm.strict(11, [2, key, id0]));
  }
  for (let k = 0; k < 1200 * ROUNDS; k++) {
    const { s } = validStandard();
    const m = rand() < 0.3 ? madeUpStandard() : s;
    compare(`openStandard #${k}`, () => openStandardTs(m as never), () => wasm.strict(12, [m]));
  }
  for (let k = 0; k < 1500 * ROUNDS; k++) {
    const key = bytesOf(pick([0, 5, 16, 32]));
    const num = pick([0, 1, 255, 256, 65536, 2 ** 31, -1, 7.9, NaN, 4294967296 + 3]);
    const gen = pick([0, 1, 65535, -2, 0.5, NaN]);
    const aes = rand() < 0.5;
    compare(`objectKey #${k}`, () => objectKeyTs(key, num, gen, aes), () => wasm.strict(13, [key, num, gen, aes]));
    const method = pick(["rc4", "aesv2", "aesv3", "other", undefined]) as CryptMethod;
    const data = bytesOf(pick([0, 15, 16, 17, 32, 48, 300]));
    compare(`decryptWith ${String(method)} #${k}`, () => decryptWithTs(method, key, num, gen, data), () => wasm.strict(14, [method, key, num, gen, data]));
  }
  section(`digests, RC4, AES and the security handler (made up and damaged)`, before, started);
  before = stats.fails;
}

// ---- the ICC readers (pdfIcc.ts) -------------------------------------------------------------------------------

/** An ICC profile of a colour space and a connection space, with the tags given (each a signature and its bytes). */
function iccProfile(space: string, pcs: string, tags: [string, Uint8Array][]): Uint8Array {
  const dir = 132 + 12 * tags.length;
  const parts: Uint8Array[] = [];
  let at = dir;
  const entries: number[][] = [];
  for (const [, data] of tags) {
    entries.push([at, data.length]);
    parts.push(data);
    at += (data.length + 3) & ~3;
  }
  const out = new Uint8Array(at);
  const dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode(space.padEnd(4)).subarray(0, 4), 16);
  out.set(new TextEncoder().encode(pcs.padEnd(4)).subarray(0, 4), 20);
  dv.setUint32(128, tags.length);
  tags.forEach(([sig, ], i) => {
    const rec = 132 + 12 * i;
    out.set(new TextEncoder().encode(sig.padEnd(4)).subarray(0, 4), rec);
    dv.setUint32(rec + 4, entries[i][0]);
    dv.setUint32(rec + 8, entries[i][1]);
  });
  parts.forEach((p, i) => out.set(p, entries[i][0]));
  return out;
}

const i32 = (v: number): Uint8Array => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, Math.round(v * 65536) | 0);
  return b;
};
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const sig4 = (s: string): Uint8Array => new TextEncoder().encode(s.padEnd(4)).subarray(0, 4);
const u32 = (v: number): Uint8Array => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0);
  return b;
};
const u16 = (v: number): Uint8Array => {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff);
  return b;
};

/** An XYZ tag: the colourant values. */
const xyzTag = (x: number, y: number, z: number): Uint8Array => cat(sig4("XYZ "), new Uint8Array(4), i32(x), i32(y), i32(z));
/** A curv tag: an identity (0 entries), a gamma (1), or a table of entries 0 to 65535. */
const curvTag = (values: number[]): Uint8Array => cat(sig4("curv"), new Uint8Array(4), u32(values.length), ...values.map((v) => u16(v)));
/** A para tag of kind fn with its parameters. */
const paraTag = (fn: number, p: number[]): Uint8Array => cat(sig4("para"), new Uint8Array(4), u16(fn), u16(0), ...p.map((v) => i32(v)));
/** A desc tag holding text (ASCII, with a NUL). */
const descTag = (text: string): Uint8Array => cat(sig4("desc"), new Uint8Array(4), u32(text.length + 1), new TextEncoder().encode(text), new Uint8Array(1));

/** A random tone curve tag: identity, gamma, a table or a parametric curve (sometimes of a kind that is not read). */
function curveTag(): Uint8Array {
  const r = rand();
  if (r < 0.1) return curvTag([]);
  if (r < 0.2) return curvTag([Math.floor(rand() * 512)]);
  if (r < 0.45) return curvTag(Array.from({ length: 2 + int(20) }, (_, i) => Math.min(65535, Math.round((i / 20) ** 2 * 65535 * (0.5 + rand())))));
  const fn = pick([0, 1, 2, 3, 4, 4, 0, 5]);
  const params = [1 + rand() * 2, 0.5 + rand(), rand() * 0.1, rand() * 0.2, 0.04 + rand() * 0.1, rand() * 0.1, rand() * 0.1];
  return paraTag(fn, params.slice(0, pick([1, 3, 4, 5, 7])));
}

/** A matrix/TRC RGB profile, a gray one, or a profile named sRGB; sometimes with a tag left out or cut short. */
function madeUpRgbOrGray(): { b: Uint8Array; arity: number } {
  const r = rand();
  if (r < 0.2) {
    const gray = iccProfile("GRAY", "XYZ ", [["kTRC", curveTag()]]);
    return { b: gray, arity: 1 };
  }
  const prim = [
    [0.4361 + rand() * 0.01, 0.2225, 0.0139],
    [0.3851, 0.7169 + rand() * 0.01, 0.0971],
    [0.1431, 0.0606, 0.7141 + rand() * 0.01],
  ];
  let tags: [string, Uint8Array][] = [
    ["rXYZ", xyzTag(prim[0][0], prim[0][1], prim[0][2])],
    ["gXYZ", xyzTag(prim[1][0], prim[1][1], prim[1][2])],
    ["bXYZ", xyzTag(prim[2][0], prim[2][1], prim[2][2])],
    ["rTRC", curveTag()],
    ["gTRC", curveTag()],
    ["bTRC", curveTag()],
  ];
  if (rand() < 0.1) tags = tags.filter(() => rand() < 0.8);
  if (rand() < 0.05) tags.push(["desc", descTag(pick(["sRGB IEC61966-2.1", "a profile", "sRGB"]))]);
  const b = iccProfile("RGB ", "XYZ ", tags);
  if (rand() < 0.1) return { b: b.subarray(0, int(b.length)), arity: 3 };
  return { b, arity: 3 };
}

/** A lut8 (mft1) or lut16 (mft2) CMYK profile with a Lab connection space, as made up. */
function madeUpCmyk(): { b: Uint8Array; arity: number } {
  const wide = rand() < 0.5;
  const grid = pick([2, 2, 3, 4, 2, 0, 1, 5, 255]);
  const nIn = wide ? pick([2, 5, 256, 0, 1]) : 256;
  const nOut = wide ? pick([2, 9, 256, 0]) : 256;
  const sample = (): Uint8Array => (wide ? u16(Math.floor(rand() * 65536)) : Uint8Array.of(Math.floor(rand() * 256)));
  const points = Math.pow(grid, 4) * 3;
  const body = cat(
    sig4(wide ? "mft2" : "mft1"),
    new Uint8Array(4),
    Uint8Array.of(pick([4, 4, 4, 3]), pick([3, 3, 3, 4]), grid, 0),
    new Uint8Array(36),
    ...(wide ? [u16(nIn), u16(nOut)] : []),
    ...Array.from({ length: (wide ? 4 * nIn + 3 * nOut : 4 * 256 + 3 * 256) + (grid === 255 ? 0 : points) }, () => sample()),
  );
  const tagName = pick(["A2B1", "A2B0", "A2B1"]);
  const profile = iccProfile("CMYK", rand() < 0.9 ? "Lab " : "XYZ ", [[tagName, body]]);
  if (rand() < 0.15) return { b: profile.subarray(0, int(profile.length)), arity: 4 };
  return { b: profile, arity: 4 };
}

/** The colours a profile's function gives at the points, as numbers (or null for no function). */
function iccSamples(col: { rgb(...c: number[]): [number, number, number] } | null, pts: number[][]): unknown {
  return col ? pts.map((p) => col.rgb(...p)) : null;
}

/** Points for a profile of `arity` components: corners, a few mid values, seeded ones, and some out of range. */
function iccPoints(arity: number): number[][] {
  const pts: number[][] = [];
  const vals = [0, 1, 0.5, -0.2, 1.3];
  if (arity <= 4) {
    for (let k = 0; k < 2 ** arity; k++) pts.push(Array.from({ length: arity }, (_, d) => ((k >> d) & 1 ? 1 : 0)));
  }
  for (let k = 0; k < 40; k++) pts.push(Array.from({ length: arity }, () => (rand() < 0.3 ? pick(vals) : rand())));
  return pts;
}

/** A profile's function from the TypeScript, and from the module's plan, at the same points: the same colours to the bit. */
function compareIcc(label: string, b: Uint8Array, arity: number, tsFn: (b: Uint8Array) => { rgb(...c: number[]): [number, number, number] } | null, op: number, fromPlan: (p: never) => { rgb(...c: number[]): [number, number, number] }): void {
  const pts = iccPoints(arity);
  const a = outcome(() => tsFn(b), false);
  const r = outcome(() => wasm.strict(op, [b]), true);
  stats.cases++;
  if ("handed" in r) {
    stats.handed++;
    return;
  }
  if ("trap" in r) return fail(label, `the module trapped: ${r.trap}`);
  if (!("ok" in a) || !("ok" in r)) return fail(label, `TypeScript ${"err" in a ? a.err : "gives a value"}; the module ${"err" in r ? r.err : "gives a value"}`);
  if ((a.ok === null) !== (r.ok === null)) return fail(label, `null is ${a.ok === null} in TypeScript, ${r.ok === null} in the module`);
  if (a.ok === null) return;
  const d = diffOf(iccSamples(a.ok as never, pts), iccSamples(fromPlan(r.ok as never), pts));
  if (d) fail(label, d);
}

{
  const started = Date.now();
  for (let k = 0; k < 1500 * ROUNDS; k++) {
    const { b, arity } = madeUpRgbOrGray();
    compareIcc(`icc RGB/gray profile #${k}`, b, arity, iccColorTs, 15, colorFromPlan);
  }
  for (let k = 0; k < 800 * ROUNDS; k++) {
    const { b, arity } = madeUpCmyk();
    compareIcc(`icc CMYK profile #${k}`, b, arity, iccCmykColorTs, 16, cmykFromPlan);
  }
  for (let k = 0; k < 2000 * ROUNDS; k++) {
    const white = rand() < 0.3 ? [0.9642, 1, 0.8249] : rand() < 0.5 ? [0.96422, 1, 0.82521] : [rand() * 2, rand() * 1.5, rand() * 2];
    const lab = [rand() * 120 - 10, rand() * 300 - 150, rand() * 300 - 150];
    const args = [white, lab[0], lab[1], lab[2]] as const;
    const t = labToSrgbFromTs(...args);
    const rust = outcome(() => wasm.strict(17, [...args]), true);
    stats.cases++;
    if ("handed" in rust) stats.handed++;
    else if ("ok" in rust) {
      const d = diffOf(t, rust.ok);
      if (d) fail(`labToSrgbFrom #${k}`, d);
    } else fail(`labToSrgbFrom #${k}`, "trap or error");
  }
  section("ICC profiles: the plans give the same colours at the same points", before, started);
  before = stats.fails;
}

// ---- the public samples -----------------------------------------------------------------------------------------

/** The wrapped calls: each routed call the package's reader makes is compared with its TypeScript while it reads. */
// ---- JBIG2 (pdfJbig2.ts): made-up segment streams of every type, cut and changed ----------------------------------

const jbBe32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const jbRnd = (n: number): number[] => Array.from({ length: n }, () => int(256));
/** A segment (7.2): number, type, referred segments (short form, the sizes the number implies), page, length, data. */
function jbSegment(num: number, type: number, refs: number[], page: number, data: number[]): number[] {
  const refSize = num <= 256 ? 1 : num <= 65536 ? 2 : 4;
  const refBytes = refs.flatMap((r) => (refSize === 1 ? [r & 0xff] : refSize === 2 ? [(r >>> 8) & 0xff, r & 0xff] : jbBe32(r)));
  return [...jbBe32(num), type & 0x3f, refs.length << 5, ...refBytes, page & 0xff, ...jbBe32(data.length), ...data];
}
/** A region's information field (7.4.1): width, height, x, y, and the external combination operator. */
const jbInfo = (w: number, h: number, x: number, y: number, op: number): number[] => [...jbBe32(w), ...jbBe32(h), ...jbBe32(x), ...jbBe32(y), op];
const jbSmall = (): number => 1 + int(40);
/** The data of a segment of a type: its header fields as the standard gives them, then random bytes. */
function jbData(type: number): number[] {
  switch (type) {
    case 48:
      return [...jbBe32(jbSmall()), ...jbBe32(rand() < 0.1 ? 0xffffffff : jbSmall()), ...jbBe32(0), ...jbBe32(0), int(256), 0, 0];
    case 49:
    case 51:
      return [];
    case 50:
      return jbRnd(int(3));
    case 4:
    case 6:
    case 7: {
      // a text region: flags with SBHUFF and SBREFINE and SBRTEMPLATE as they come, then the fields those imply
      const huff = rand() < 0.5;
      const refine = rand() < 0.5;
      const rt0 = rand() < 0.5;
      const flags = (int(65536) & ~0x8003) | (huff ? 1 : 0) | (refine ? 2 : 0) | (rt0 ? 0 : 0x8000);
      return [
        ...jbInfo(jbSmall(), jbSmall(), int(30), int(30), int(8)),
        flags >> 8,
        flags & 0xff,
        ...(huff ? jbRnd(2) : []),
        ...(refine && rt0 ? jbRnd(4) : []),
        ...jbBe32(1 + int(12)),
        ...jbRnd(20 + int(200)),
      ];
    }
    case 0: {
      // a symbol dictionary: flags, the AT bytes and the refinement AT bytes they imply, the symbol counts, random data
      const flags = int(65536);
      const huff = (flags & 1) === 1;
      const refagg = ((flags >> 1) & 1) === 1;
      const template = (flags >> 10) & 3;
      const rt0 = ((flags >> 12) & 1) === 0;
      return [
        flags >> 8,
        flags & 0xff,
        ...(huff ? [] : jbRnd(template === 0 ? 8 : 2)),
        ...(refagg && rt0 ? jbRnd(4) : []),
        ...jbBe32(int(7)),
        ...jbBe32(1 + int(6)),
        ...jbRnd(20 + int(200)),
      ];
    }
    case 16:
      // a pattern dictionary: flags (MMR, template), the pattern size, GRAYMAX, random data
      return [int(8), 1 + int(8), 1 + int(8), ...jbBe32(int(16)), ...jbRnd(10 + int(200))];
    case 20:
    case 22:
    case 23:
      // a halftone region: its fields (7.4.5.1), then random data
      return [
        ...jbInfo(jbSmall(), jbSmall(), int(30), int(30), int(8)),
        int(256),
        ...jbBe32(1 + int(12)),
        ...jbBe32(1 + int(12)),
        ...jbBe32(int(2048)),
        ...jbBe32(int(2048)),
        ...[int(512) >> 8, int(512) & 0xff],
        ...[int(512) >> 8, int(512) & 0xff],
        ...jbRnd(20 + int(200)),
      ];
    case 36:
    case 38:
    case 39:
      // a generic region: flags, its AT bytes for the template, random data (or MMR)
      return [...jbInfo(jbSmall(), jbSmall(), int(30), int(30), int(8)), int(16), ...jbRnd(20 + int(200))];
    case 40:
    case 42:
    case 43:
      return [...jbInfo(jbSmall(), jbSmall(), int(30), int(30), int(8)), int(4), ...jbRnd(4), ...jbRnd(20 + int(200))];
    case 53:
      // a code table: flags, the range, and random lines
      return [int(256), ...jbBe32(int(20) - 10), ...jbBe32(int(20)), ...jbRnd(20 + int(100))];
    default:
      return jbRnd(int(40));
  }
}
const JB_TYPES = [0, 4, 6, 7, 16, 20, 22, 23, 36, 38, 39, 40, 42, 43, 48, 49, 50, 52, 53, 62, 1, 2, 3, 9, 41, 44, 47, 54, 63];
/** A stream of segments of the given types (page info first), each referring to a few earlier segments. */
function jbStream(types: number[]): Uint8Array {
  const out: number[] = [...jbSegment(0, 48, [], 1, jbData(48))];
  const nums: number[] = [0];
  types.forEach((type, k) => {
    const num = k + 1 + (rand() < 0.05 ? 300 : 0);
    const refs = nums.filter(() => rand() < 0.3).slice(0, 4);
    out.push(...jbSegment(num, type, refs, rand() < 0.9 ? 1 : 0, jbData(type)));
    nums.push(num);
  });
  if (rand() < 0.3) out.push(...jbSegment(900, 51, [], 1, []));
  return Uint8Array.from(out);
}
{
  const started = Date.now();
  const w = 40;
  const h = 40;
  let n = 0;
  // every segment type, three streams each, and then mixed streams with a globals stream
  for (const type of JB_TYPES) {
    for (let k = 0; k < 3 * ROUNDS; k++) {
      const data = jbStream([type, type, pick(JB_TYPES)]);
      compare(`jbig2 type ${type} #${k}`, () => jbig2DetailTs(data, null, w, h), () => wasm.strict(19, [data, null, w, h]));
      n++;
    }
  }
  for (let k = 0; k < 900 * ROUNDS; k++) {
    const types = Array.from({ length: 1 + int(8) }, () => pick(JB_TYPES));
    const data = jbStream(types);
    const globals = rand() < 0.4 ? jbStream([0, 16, 53]) : null;
    const gw = pick([w, w, 1, 64, 0]);
    const gh = pick([h, h, 1, 33]);
    compare(`jbig2 mixed #${k}`, () => jbig2DetailTs(data, globals, gw, gh), () => wasm.strict(19, [data, globals, gw, gh]));
    n++;
    if (k % 3 === 0) {
      // the same stream cut short, and with a few bytes changed: damage must give the same rows and counts
      const cut = data.slice(0, int(data.length));
      compare(`jbig2 cut #${k}`, () => jbig2DetailTs(cut, globals, gw, gh), () => wasm.strict(19, [cut, globals, gw, gh]));
      const changed = Uint8Array.from(data);
      for (let c = 0; c < 1 + int(4); c++) changed[int(changed.length)] = int(256);
      compare(`jbig2 changed #${k}`, () => jbig2DetailTs(changed, globals, gw, gh), () => wasm.strict(19, [changed, globals, gw, gh]));
      compare(`jbig2 bits #${k}`, () => jbig2Ts(changed, globals, gw, gh), () => wasm.strict(18, [changed, globals, gw, gh]));
      n += 3;
    }
  }
  section(`JBIG2 made-up segment streams: ${n.toLocaleString("en")} checked (every type, cut, changed)`, before, started);
  before = stats.fails;
}

// ---- JPEG 2000 (pdfJpx.ts): made-up codestreams and JP2 files, cut, changed and wrapped in every box ---------------------
// The made-up files come from OpenJPEG's opj_compress (when it is installed: the section says so when it is not): raw
// pictures of 1 to 4 components, 8 and 16 bits, signed and unsigned, with every progression order, tiles, tile-parts,
// precincts, code-block sizes and styles, layers, offsets, component transforms, reversible and irreversible coding,
// SOP and EPH, and a region of interest. The fixtures of pdfJpx.check.ts are added, and each file is also wrapped in
// JP2 boxes of many kinds (colr, pclr, cmap, cdef, and the XL and zero-length box lengths).

/** The fixtures of pdfJpx.check.ts (its CASES), read from its text: codestreams and a JP2 file. */
function jpxFixtures(): Uint8Array[] {
  const text = readFileSync(new URL("./pdfJpx.check.ts", import.meta.url), "utf8");
  const out: Uint8Array[] = [];
  for (const m of text.matchAll(/name: "[^"]+",[\s\S]*?b64: "([^"]+)"/g)) out.push(new Uint8Array(Buffer.from(m[1]!, "base64")));
  return out;
}

const jxBe = (n: number, bytes: number): Uint8Array => {
  const out = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) out[bytes - 1 - i] = Math.floor(n / 256 ** i) & 255;
  return out;
};
const jxCat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const jxBox = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const body = jxCat(parts);
  const out = new Uint8Array(8 + body.length);
  out.set(jxBe(out.length, 4), 0);
  out.set(Buffer.from(type, "latin1"), 4);
  out.set(body, 8);
  return out;
};

/** A JP2 file around a codestream: colr, palette, component map and channel definitions, in many shapes. */
function jp2Wrap(cs: Uint8Array, variant: number): Uint8Array {
  const sig = jxBox("jP  ", Uint8Array.of(0x0d, 0x0a, 0x87, 0x0a));
  const ftyp = jxBox("ftyp", Buffer.from("jp2 "), jxBe(0, 4), Buffer.from("jp2 "));
  const ihdr = jxBox("ihdr", jxBe(64, 4), jxBe(64, 4), jxBe(3, 2), Uint8Array.of(7, 7, 0, 0));
  const colr = variant % 5 === 4 ? jxBox("colr", Uint8Array.of(2, 0, 0), new Uint8Array(12)) : jxBox("colr", Uint8Array.of(1, 0, 0), jxBe(pick([16, 17, 18, 12, 99, 16]), 4));
  const parts: Uint8Array[] = [ihdr, colr];
  if (variant % 3 === 0) {
    const rows = 1 + int(3);
    const cols = 1 + int(3);
    const bits = Array.from({ length: cols }, () => pick([1, 4, 8, 8, 12, 16, 24, 32, 40]));
    const bytesOf = bits.map((b) => Math.ceil(b / 8));
    const entries: number[] = [];
    for (let e = 0; e < rows; e++) for (let j = 0; j < cols; j++) for (let k = 0; k < bytesOf[j]!; k++) entries.push(int(256));
    parts.push(
      jxBox(
        "pclr",
        jxBe(rows, 2),
        Uint8Array.of(cols),
        Uint8Array.from(bits.map((b) => (b - 1) | (rand() < 0.2 ? 0x80 : 0))),
        Uint8Array.from(entries),
      ),
    );
    if (rand() < 0.9) {
      const n = 1 + int(4);
      const map: number[] = [];
      for (let k = 0; k < n; k++) map.push(...jxBe(int(4), 2), pick([0, 1, 1]), int(cols + 1));
      if (rand() < 0.25) map.push(0);
      parts.push(jxBox("cmap", Uint8Array.from(map)));
    }
  } else if (rand() < 0.6) {
    const n = 1 + int(4);
    const map: number[] = [];
    for (let k = 0; k < n; k++) map.push(...jxBe(int(4), 2), pick([0, 0, 1]), int(3));
    if (rand() < 0.2) map.push(1, 2, 3);
    parts.push(jxBox("cmap", Uint8Array.from(map)));
  }
  if (rand() < 0.7) {
    const n = 1 + int(3);
    const defs: number[] = [];
    for (let k = 0; k < n; k++) defs.push(...jxBe(int(4), 2), ...jxBe(pick([0, 1, 1, 2, 2, 5]), 2), ...jxBe(int(4), 2));
    parts.push(jxBox("cdef", jxBe(n, 2), Uint8Array.from(defs)));
  }
  const header = jxBox("jp2h", ...parts);
  const jp2c = variant % 4 === 1 ? jxCat([jxBe(1, 4), Buffer.from("jp2c"), jxBe(16 + cs.length, 8), cs]) : variant % 4 === 2 ? jxCat([jxBe(0, 4), Buffer.from("jp2c"), cs]) : jxBox("jp2c", cs);
  return jxCat([sig, ftyp, header, jp2c]);
}

/** Options for opj_compress, one set per made-up file (a few are for the refusals: a region of interest, packed headers). */
const OPJ_OPTIONS: string[][] = [
  ["-I"],
  ["-r", "20"],
  ["-r", "40,20,10"],
  ["-r", "30,10", "-I"],
  ["-I", "-n", "0"],
  ["-I", "-n", "6"],
  ["-r", "12", "-n", "5", "-b", "16,16"],
  ["-I", "-t", "16,16"],
  ["-r", "12", "-t", "33,17", "-n", "3"],
  ["-I", "-p", "RLCP"],
  ["-I", "-p", "RPCL"],
  ["-I", "-p", "PCRL"],
  ["-I", "-p", "CPRL"],
  ["-r", "15", "-p", "RPCL", "-c", "16,16"],
  ["-r", "15", "-p", "PCRL", "-c", "[16,16],[8,8]"],
  ["-I", "-c", "[32,32],[8,8]", "-n", "4"],
  ["-I", "-b", "8,8"],
  ["-r", "8", "-b", "16,32"],
  ["-I", "-M", "1"],
  ["-r", "9", "-M", "2"],
  ["-I", "-M", "4"],
  ["-r", "9", "-M", "8"],
  ["-I", "-M", "16"],
  ["-r", "9", "-M", "32"],
  ["-I", "-M", "63"],
  ["-r", "9", "-M", "63", "-n", "5"],
  ["-I", "-SOP", "-EPH"],
  ["-r", "9", "-SOP", "-p", "RPCL", "-TP", "R"],
  ["-I", "-mct", "0"],
  ["-r", "9", "-mct", "0"],
  ["-I", "-d", "3,5"],
  ["-r", "15", "-d", "2,1", "-t", "20,9"],
  ["-I", "-ROI", "c=0,U=2"],
  ["-r", "9", "-TP", "C"],
  ["-I", "-n", "2", "-t", "8,8", "-p", "CPRL", "-c", "8,8"],
];

/** The picture shapes opj_compress is given raw: components, bits, signed, and the size. */
const OPJ_PICTURES = [
  { name: "gray8", w: 37, h: 29, nc: 1, bits: 8, signed: false },
  { name: "rgb8", w: 67, h: 45, nc: 3, bits: 8, signed: false },
  { name: "gray16", w: 33, h: 21, nc: 1, bits: 16, signed: false },
  { name: "gray12s", w: 26, h: 24, nc: 1, bits: 12, signed: true },
  { name: "rgb4", w: 20, h: 19, nc: 4, bits: 8, signed: false },
];

function opjPicture(pic: (typeof OPJ_PICTURES)[number]): Uint8Array {
  const bytes = pic.bits > 8 ? 2 : 1;
  const out = new Uint8Array(pic.w * pic.h * pic.nc * bytes);
  let o = 0;
  for (let y = 0; y < pic.h; y++) {
    for (let x = 0; x < pic.w; x++) {
      for (let c = 0; c < pic.nc; c++) {
        const v = Math.floor(rand() * (1 << pic.bits)) ^ ((x * 7 + y * 3 + c * 40) & ((1 << pic.bits) - 1));
        for (let b = 0; b < bytes; b++) out[o++] = (v >> (8 * b)) & 255;
      }
    }
  }
  return out;
}

const OPJ = spawnSync("opj_compress", ["-h"], { encoding: "utf8" });
const HAVE_OPJ = OPJ.error === undefined;
if (!HAVE_OPJ) console.log("     opj_compress is not installed: the made-up codestreams are the fixtures and their mutants only");

/** Encodes raw samples with opj_compress; null when it refuses the options (the refusal is the test, not a failure). */
function opjEncode(dir: string, name: string, pic: (typeof OPJ_PICTURES)[number], args: string[], ext: string): Uint8Array | null {
  const input = join(dir, `${name}.raw`);
  const output = join(dir, `${name}.${ext}`);
  writeFileSync(input, opjPicture(pic));
  const format = `${pic.w},${pic.h},${pic.nc},${pic.bits},${pic.signed ? "s" : "u"}@${Array.from({ length: pic.nc }, () => "1x1").join(":")}`;
  const res = spawnSync("opj_compress", ["-i", input, "-F", format, "-o", output, ...args], { encoding: "utf8" });
  if (res.status !== 0) return null;
  return new Uint8Array(readFileSync(output));
}

/** Cut short, a few bytes changed, and the first bytes (the SIZ, COD and QCD segments) changed: each one checked. */
function jpxMutants(base: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let k = 0; k < 2 * ROUNDS; k++) out.push(base.slice(0, int(base.length)));
  for (let k = 0; k < 3 * ROUNDS; k++) {
    const c = Uint8Array.from(base);
    for (let j = 0; j < 1 + int(4); j++) c[int(c.length)] = int(256);
    out.push(c);
  }
  for (let k = 0; k < 3 * ROUNDS; k++) {
    const c = Uint8Array.from(base);
    c[int(Math.min(base.length, 110))] = int(256);
    out.push(c);
  }
  return out;
}

/** The five JPEG 2000 entry points, each as the TypeScript's call and the module's. */
function jpxCalls(data: Uint8Array): [string, () => unknown, () => unknown][] {
  return [
    ["planes", () => decodeJpxPlanesTs(data, true), () => wasm.strict(20, [data, true])],
    ["planes raw", () => decodeJpxPlanesTs(data, false), () => wasm.strict(20, [data, false])],
    ["image", () => decodeJpxTs(data), () => wasm.strict(21, [data])],
    ["index", () => splitJpxIndexTs(data), () => wasm.strict(22, [data])],
    ["split", () => splitJpxTs(data), () => wasm.strict(23, [data])],
  ];
}

{
  const started = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "jpx-check-"));
  const made: Uint8Array[] = [];
  let refused = 0;
  if (HAVE_OPJ) {
    for (const [pi, pic] of OPJ_PICTURES.entries()) {
      for (const [oi, args] of OPJ_OPTIONS.entries()) {
        const ext = (pi + oi) % 4 === 0 ? "jp2" : "j2k";
        const data = opjEncode(dir, `${pic.name}_${oi}`, pic, args, ext);
        if (data) made.push(data);
        else refused++;
      }
    }
  }
  rmSync(dir, { recursive: true, force: true });
  const fixtures = jpxFixtures();
  // each codestream in a JP2 file, in several shapes
  const wraps: Uint8Array[] = [];
  for (const [i, cs] of [...fixtures, ...made].entries()) {
    if (!(cs[0] === 0xff && cs[1] === 0x4f)) continue;
    for (let v = 0; v < 2 * ROUNDS; v++) wraps.push(jp2Wrap(cs, i + v));
  }
  const inputs = [...fixtures, ...made, ...wraps];
  console.log(`     ${made.length} made-up files from opj_compress (${refused} option sets it refuses), ${fixtures.length} fixtures, ${wraps.length} JP2 wrappers`);
  let n = 0;
  for (const base of inputs) {
    for (const data of [base, ...jpxMutants(base)]) {
      for (const [what, ts, rust] of jpxCalls(data)) {
        compare(`jpx ${what} (${data.length} bytes)`, ts, rust);
        n++;
      }
    }
  }
  section(`JPEG 2000 made-up files: ${n.toLocaleString("en")} calls checked (every option, cut, changed, boxed)`, before, started);
  before = stats.fails;
}

// the routed JPEG 2000 names: with the module off they give the TypeScript's values
{
  const started = Date.now();
  const data = jpxFixtures()[0]!;
  const viaModule = decodeJpxPlanes(data, true);
  const viaModuleSplit = splitJpx(data);
  await wasm.use(null);
  const off = decodeJpxPlanes(data, true);
  const offSplit = splitJpx(data);
  await wasm.use(wasmBytes);
  const d = diffOf(viaModule, off) || diffOf(viaModuleSplit, offSplit) || diffOf(off, decodeJpxPlanesTs(data, true));
  if (d) fail("routing", d);
  section("routing: with the module off the routed JPEG 2000 names give the TypeScript's values", before, started);
  before = stats.fails;
}

// one big picture (2000 x 2000 RGB, irreversible), timed both ways, each alone
{
  const started = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "jpx-big-"));
  const cs = HAVE_OPJ ? opjEncode(dir, "big", { name: "big", w: 2000, h: 2000, nc: 3, bits: 8, signed: false }, ["-r", "20", "-n", "5"], "j2k") : null;
  rmSync(dir, { recursive: true, force: true });
  if (!cs) {
    console.log("     big JPEG 2000 picture: not run (opj_compress is not installed or refused it)");
  } else {
    console.log(`     big JPEG 2000 picture: 2000 x 2000 RGB, irreversible (-r 20, 5 levels): ${cs.length.toLocaleString("en")} bytes`);
    const planesDigest = (v: ReturnType<typeof decodeJpxPlanesTs>): string => {
      const h = createHash("sha256");
      for (const p of v.planes) h.update(Buffer.from(p.buffer, p.byteOffset, p.byteLength));
      return h.update(JSON.stringify([v.width, v.height, v.bits, v.colour, v.alpha, v.premultiplied])).digest("hex");
    };
    timedBig("jpx planes (2000 x 2000 RGB)", () => decodeJpxPlanesTs(cs, true), () => wasm.strict(20, [cs, true]) as never, planesDigest);
    const imageDigest = (v: ReturnType<typeof decodeJpxTs>): string => createHash("sha256").update(v.samples).update(JSON.stringify([v.width, v.height, v.components, v.colour])).digest("hex");
    timedBig("jpx 8-bit samples (2000 x 2000 RGB)", () => decodeJpxTs(cs), () => wasm.strict(21, [cs]) as never, imageDigest);
  }
  section("big JPEG 2000 picture: timed", before, started);
  before = stats.fails;
}
const TS_OF: Record<number, (...args: unknown[]) => unknown> = {
  0: (d, p) => ccittFaxDetailTs(d as Uint8Array, p as never),
  1: (d, p) => ccittFaxTs(d as Uint8Array, p as never),
  2: (o, pic) => faxParmsTs(o as never, pic as never),
  3: (d) => md5Ts(d as Uint8Array),
  4: (k, d) => rc4Ts(k as Uint8Array, d as Uint8Array),
  5: (k, iv, d, u) => aesCbcDecryptTs(k as Uint8Array, iv as Uint8Array, d as Uint8Array, u as boolean),
  6: (k, iv, d) => aesCbcEncryptTs(k as Uint8Array, iv as Uint8Array, d as Uint8Array),
  7: (d) => sha256Ts(d as Uint8Array),
  8: (d) => sha384Ts(d as Uint8Array),
  9: (d) => sha512Ts(d as Uint8Array),
  10: (s) => fileKeyOfTs(s as StandardSecurity),
  11: (r, k, i) => userEntryOfTs(r as number, k as Uint8Array, i as Uint8Array),
  12: (s) => openStandardTs(s as StandardSecurity),
  13: (k, n, g, a) => objectKeyTs(k as Uint8Array, n as number, g as number, a as boolean),
  14: (m, k, n, g, d) => decryptWithTs(m as CryptMethod, k as Uint8Array, n as number, g as number, d as Uint8Array),
  15: (b) => iccColorTs(b as Uint8Array),
  16: (b) => iccCmykColorTs(b as Uint8Array),
  17: (w, l, a, b) => labToSrgbFromTs(w as readonly number[], l as number, a as number, b as number),
  18: (d, g, w, h) => jbig2Ts(d as Uint8Array, g as Uint8Array | null, w as number, h as number),
  19: (d, g, w, h) => jbig2DetailTs(d as Uint8Array, g as Uint8Array | null, w as number, h as number),
  20: (d, p) => decodeJpxPlanesTs(d as Uint8Array, p as boolean),
  21: (d) => decodeJpxTs(d as Uint8Array),
  22: (d) => splitJpxIndexTs(d as Uint8Array),
  23: (d) => splitJpxTs(d as Uint8Array),
};
const realCall = wasm.call;
const hookCounts = new Map<number, number>();
let hooking = false;
wasm.call = (op: number, input: unknown): unknown => {
  const tsFn = TS_OF[op];
  if (!hooking || !tsFn) return realCall(op, input);
  hookCounts.set(op, (hookCounts.get(op) ?? 0) + 1);
  const args = input as unknown[];
  // the module's value (or its refusal), checked against the TypeScript's, then given back as the routing gives it
  const rust = outcome(() => wasm.strict(op, input), true);
  const ts = outcome(() => tsFn(...args), false);
  stats.cases++;
  if ("handed" in rust) {
    stats.handed++;
    return NO_WASM;
  }
  if ("trap" in rust) {
    fail(`sample op ${op}`, `the module trapped: ${rust.trap}`);
    return NO_WASM;
  }
  if ("ok" in rust && "ok" in ts && (op === 15 || op === 16)) {
    // a profile's plan is compared through the colours its function gives at the same points
    const pts = iccPoints(op === 15 ? 3 : 4);
    const fromPlan = op === 15 ? colorFromPlan : cmykFromPlan;
    const d = diffOf(iccSamples(ts.ok as never, pts), iccSamples(rust.ok === null ? null : fromPlan(rust.ok as never), pts));
    if (d) fail(`sample op ${op}`, d);
    return rust.ok;
  }
  if ("ok" in rust && "ok" in ts) {
    const d = diffOf(ts.ok, rust.ok);
    if (d) fail(`sample op ${op}`, d);
    return rust.ok;
  }
  if ("err" in rust && "err" in ts && rust.err === ts.err) throw new Error(rust.err);
  fail(`sample op ${op}`, `TypeScript ${"err" in ts ? `throws "${ts.err}"` : "gives a value"}, the module ${"err" in rust ? `throws "${rust.err}"` : "gives a value"}`);
  return NO_WASM;
};

/** The sample PDFs, recursively (every folder under the samples folder). */
function pdfFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) pdfFiles(p, out);
    else if (/\.pdf$/i.test(name)) out.push(p);
  }
  return out;
}

{
  const started = Date.now();
  // only the files that can carry one of the four routed codecs (JBIG2, fax, encryption, ICC): a marker in the bytes;
  // the sweep of every file took too long for the budget, and the rest hold nothing these routines read
  const all = pdfFiles(SAMPLES);
  const files = all.filter((f) => /JBIG2Decode|CCITTFaxDecode|\/Encrypt|ICCBased|JPXDecode/.test(Buffer.from(readFileSync(f)).toString("latin1")));
  console.log(`     ${files.length.toLocaleString("en")} of ${all.length.toLocaleString("en")} sample PDFs under ${SAMPLES} carry a routed codec's marker`);
  let read = 0;
  let errors = 0;
  hooking = true;
  for (const [i, file] of files.entries()) {
    try {
      const doc = await openPdf(new Uint8Array(readFileSync(file)));
      // the pictures are read when their page is drawn: every page (up to 200) is read
      for (let pg = 0; pg < Math.min(doc.pages, 200); pg++) await doc.page(pg);
      read++;
    } catch {
      errors++;
    }
    if (i % 200 === 199) console.log(`     ... ${i + 1} of ${files.length} read`);
  }
  hooking = false;
  console.log(`     read ${read} files (${errors} the reader refuses); calls caught: ${[...hookCounts].map(([op, n]) => `op ${op}: ${n}`).join(", ") || "none"}`);
  section("public samples: every routed call the reader makes, compared", before, started);
  before = stats.fails;
}

/** One big input, timed for the TypeScript and then for the module, each alone: the outputs are compared by their hashes
 * so the first is not held while the second runs. */
function timedBig<T>(label: string, ts: () => T, rust: () => T, digest: (v: T) => string): void {
  let t = performance.now();
  let out: T | undefined = ts();
  const tsMs = performance.now() - t;
  const h = digest(out);
  out = undefined;
  t = performance.now();
  out = rust();
  const rustMs = performance.now() - t;
  const h2 = digest(out);
  console.log(`     ${label}: TypeScript ${tsMs.toFixed(0)} ms, module ${rustMs.toFixed(0)} ms (${(tsMs / rustMs).toFixed(2)}x)`);
  if (h !== h2) fail(label, "the module's output differs from the TypeScript's on the big input");
  stats.cases++;
}

{
  const started = Date.now();
  let bits = "";
  for (let k = 0; k < 4; k++) bits += oneDRows(2600, 15000, k % 2 === 1);
  const data = packBits(bits);
  const parms = { K: 0, Columns: 2600, Rows: 0, EncodedByteAlign: false, EndOfLine: false, EndOfBlock: true, BlackIs1: false, DamagedRowsBeforeError: 0 };
  const sha = (v: { bits: Uint8Array }): string => createHash("sha256").update(v.bits).update(String(v.bits.length)).digest("hex");
  console.log(`     big fax stream: ${data.length.toLocaleString("en")} bytes, 60,000 rows of 2,600 columns`);
  timedBig("fax big stream (ccittFaxDetail)", () => ccittFaxDetailTs(data, parms as never), () => wasm.strict(0, [data, parms]) as never, sha);
  section("big fax stream: timed", before, started);
  before = stats.fails;
}

{
  const started = Date.now();
  const big = bytesOf(16 * 1024 * 1024);
  const hashOf = (v: Uint8Array): string => createHash("sha256").update(v).digest("hex");
  const key = bytesOf(16);
  const iv = bytesOf(16);
  timedBig("md5 of 16 MB", () => md5Ts(big), () => wasm.strict(3, [big]) as Uint8Array, hashOf);
  timedBig("rc4 of 16 MB", () => rc4Ts(key, big), () => wasm.strict(4, [key, big]) as Uint8Array, hashOf);
  timedBig("sha512 of 16 MB", () => sha512Ts(big), () => wasm.strict(9, [big]) as Uint8Array, hashOf);
  timedBig("aes-128 decryption of 16 MB", () => aesCbcDecryptTs(key, iv, big, false), () => wasm.strict(5, [key, iv, big, false]) as Uint8Array, hashOf);
  section("big crypt inputs: timed", before, started);
  before = stats.fails;
}

// ---- summary ----------------------------------------------------------------------------------------------------

console.log(`${stats.cases.toLocaleString("en")} comparisons; ${stats.handed} handed to the TypeScript; ${stats.fails} failures (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
for (const f of firstFails) console.log(`     ${f}`);
process.exit(stats.fails === 0 ? 0 : 1);
