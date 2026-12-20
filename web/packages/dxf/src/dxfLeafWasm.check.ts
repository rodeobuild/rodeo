// Checks the leaf functions of dxf.wasm (probe operations 10 to 19 in ../rust/src/leaf.rs) against the TypeScript: the proxy
// graphics (dwgProxy.ts: proxyGraphic, proxyStyle), the clipped inserts (xclip.ts: clipOf, clipEntities), the OLE pictures
// (olePicture.ts: hexBytes, oleFrameCorners, olePictureOf), the thickened faces (dxfThick.ts) and read.ts's
// withProxyGraphics and imageKey. The same values to the bit, or the same error message. Run from web/:
//   npx tsx packages/dxf/src/dxfLeafWasm.check.ts </dev/null
// Made-up inputs (a seeded generator: every record kind, the cases the comments name, the same inputs cut short and with
// bytes or values changed), and every public sample under DXF_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/dxf,
// recursively): each proxy's graphic, each clipped insert's boundary and its drawing's shapes, each OLE frame, and each
// file's proxies through withProxyGraphics. A trap, a difference, or a message that differs fails. A hand-off to the
// TypeScript (HandedToTypeScript) is counted, not compared.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { entriesOf, fromHex, imageKey, parseDxf, proxyGraphicHex, readPairs, sectionsOf, withProxyGraphics } from "./read.ts";
import { proxyGraphic, proxyStyle } from "./dwgProxy.ts";
import { clipEntities, clipOf } from "./xclip.ts";
import { hexBytes, oleFrameCorners, olePictureOf } from "./olePicture.ts";
import { thickenedFaces } from "./dxfThick.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing one call ---------------------------------------------------------------------------------------------

const counts: Record<string, { compared: number; handed: number; diffs: number }> = {};
let firstDiff = "";
const firstHanded: Record<string, string> = {};

/** The TypeScript's result or message, and the module's on the same arguments (op, args as an array). */
function same(group: string, op: number, args: unknown[], ts: () => unknown): void {
  const c = (counts[group] ??= { compared: 0, handed: 0, diffs: 0 });
  let tsOut: { ok?: unknown; error?: string };
  try {
    tsOut = { ok: ts() };
  } catch (e) {
    tsOut = { error: (e as Error).message };
  }
  let rust: { ok?: unknown; error?: string; handed?: boolean };
  try {
    rust = { ok: wasm.strict(op, args) };
  } catch (e) {
    // a string with a lone surrogate cannot cross to WebAssembly: the module never sees it, as a hand-off
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) rust = { handed: true };
    else if (e instanceof WebAssembly.RuntimeError) rust = { error: `TRAP ${e.message}` };
    else rust = { error: (e as Error).message };
  }
  c.compared++;
  if (rust.handed) {
    c.handed++;
    firstHanded[group] ??= JSON.stringify(args, (_k, v) => (v instanceof Uint8Array ? `bytes(${v.length})` : v)).slice(0, 500);
    return;
  }
  let d: string;
  if (tsOut.error !== undefined || rust.error !== undefined) {
    d = tsOut.error === rust.error ? "" : `error ${JSON.stringify(rust.error)} is not ${JSON.stringify(tsOut.error)}`;
  } else {
    d = differ(rust.ok, tsOut.ok);
  }
  if (d) {
    c.diffs++;
    if (!firstDiff) firstDiff = `${group}: ${d}`;
  }
}

// ---- a seeded generator ---------------------------------------------------------------------------------------------

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261209);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
const coord = (): number => pick([0, 1, -1, 0.5, 2.5, 100, -37.25, 1e-7, 3e5, -0, rand() * 1000 - 500, rand() * 2 - 1]);
const normal = (): number[] =>
  pick<number[]>([[0, 0, 1], [0, 0, 1], [0, 0, -1], [0, 1, 0], [1, 0, 0], [0.01, 0, 1], [0.5, 0.5, 0.5], [0, 0, 0], [rand() - 0.5, rand() - 0.5, rand() - 0.5]]);

function doubles(vals: number[]): Uint8Array {
  const out = new Uint8Array(vals.length * 8);
  const v = new DataView(out.buffer);
  vals.forEach((x, i) => v.setFloat64(i * 8, x, true));
  return out;
}
function u32s(vals: number[]): Uint8Array {
  const out = new Uint8Array(vals.length * 4);
  const v = new DataView(out.buffer);
  vals.forEach((x, i) => v.setUint32(i * 4, x >>> 0, true));
  return out;
}
function cat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const randBytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => Math.floor(rand() * 256));

// ---- proxy graphics ---------------------------------------------------------------------------------------------------

const KINDS = [2, 4, 6, 7, 9, 10, 11, 38, 14, 22, 23, 24, 16, 18, 19, 20, 33, 34, 51, 29, 30, 31, 5, 99];
const COLOUR_WORDS = [0, 1, 256, 257, 0xffffffff, 0xc2123456, 0xc3000011, 0xc1000000, 0xc0000000, 0x7fffffff, 2111, 2112, 0xfffff000, 0xfffffffe, 3];

/** One record's data for a kind, mostly well formed, sometimes short or odd. */
function recordData(kind: number): Uint8Array {
  if (rand() < 0.06) return randBytes(int(0, 12));
  switch (kind) {
    case 2: // CIRCLE: centre, radius, normal
      return cat(doubles([coord(), coord(), coord(), coord()]), doubles(normal()));
    case 4: {
      // CIRCULAR_ARC: centre, radius, normal, start vector, sweep
      const n = normal();
      return cat(doubles([coord(), coord(), coord(), coord(), n[0], n[1], n[2]]), doubles([coord(), coord(), coord(), pick([0, 1.2, -2, 3.5, 6.3, Math.PI])]));
    }
    case 10: // TEXT: insertion, normal, direction, height, width, oblique, then the text
      return cat(doubles([coord(), coord(), coord(), ...normal(), coord(), coord(), coord(), pick([1, 2.5, 0.2, 0]), pick([1, 0.5, -1, 0]), pick([0, 0.2, 1.5])]), latin1Text(), new Uint8Array(1), pad4());
    case 11: // TEXT2: as TEXT, the text, then lengths and doubles
      return cat(doubles([coord(), coord(), coord(), ...normal(), coord(), coord(), coord()]), latin1Text(), new Uint8Array(1), pad4(), randBytes(4), doubles([pick([1, 2, 0]), pick([1, 0.5, 3]), pick([0, 0.3])]), randBytes(int(0, 16)));
    case 38: // UNICODE TEXT: UTF-16 with a two-byte end
      return cat(doubles([coord(), coord(), coord(), ...normal(), coord(), coord(), coord()]), utf16Text(), randBytes(int(0, 40)));
    case 9: {
      // SHELL: vertices, then faces as signed edge counts and indices
      const nv = int(0, 6);
      const verts: number[] = [];
      for (let i = 0; i < nv * 3; i++) verts.push(coord());
      const faces: number[] = [];
      const nf = int(0, 4);
      for (let f = 0; f < nf; f++) {
        const edges = pick([3, 4, 3, 5, 0, 2, -3, -4]);
        faces.push(edges);
        const n = Math.abs(edges);
        for (let k = 0; k < n; k++) faces.push(rand() < 0.1 ? nv + 1 : int(0, Math.max(0, nv - 1)));
      }
      const entries = faces.reduce((n, e) => n + 1 + Math.abs(e), 0);
      return cat(u32s([nv]), doubles(verts), u32s([entries]), u32s(faces.map((x) => x >>> 0)), randBytes(int(0, 3)));
    }
    case 6:
    case 7: {
      const count = int(0, 6);
      const pts: number[] = [];
      for (let i = 0; i < count; i++) pts.push(coord(), coord(), 0);
      return cat(u32s([count]), doubles(pts));
    }
    case 33:
      return randBytes(int(0, 60));
    case 24:
      return rand() < 0.8 ? doubles([pick([1, 0.5, 2.5, 0, -1])]) : randBytes(int(0, 8));
    case 51:
    case 14:
    case 22:
    case 23:
    case 20:
    case 19:
    case 34:
      return rand() < 0.85 ? u32s([pick(COLOUR_WORDS)]) : randBytes(int(0, 3));
    default:
      return randBytes(int(0, 24));
  }
}

/** Zero bytes, 0 to 3 of them, as a text record pads to its four-byte boundary. */
function pad4(): Uint8Array {
  return new Uint8Array(int(0, 3));
}

function latin1Text(): Uint8Array {
  const n = int(0, 12);
  return Uint8Array.from({ length: n }, () => pick([0x41, 0x20, 0xe9, 0x80, 0x9f, 0xa0, 0xff, 0x7e, 0x30]));
}

function utf16Text(): Uint8Array {
  const s = pick(["", "A", "Ünïcode ✓", "🙂x", "\u{ffff}", "tab\tend", "\uFEFFbom", "\ud800lone", "x\udc00"]);
  const units: number[] = [];
  for (let i = 0; i < s.length; i++) units.push(s.charCodeAt(i));
  if (rand() < 0.2) units.push(0);
  const out = new Uint8Array(units.length * 2 + 2);
  const v = new DataView(out.buffer);
  units.forEach((u, i) => v.setUint16(i * 2, u, true));
  return out;
}

/** A graphic: an 8-byte header, then records whose sizes count their own 8 header bytes. */
function graphicBytes(): Uint8Array {
  const recs: Uint8Array[] = [];
  const n = int(0, 12);
  for (let i = 0; i < n; i++) {
    const kind = pick(KINDS);
    const data = recordData(kind);
    const rec = new Uint8Array(8 + data.length);
    const v = new DataView(rec.buffer);
    v.setUint32(0, rec.length, true);
    v.setUint32(4, kind, true);
    rec.set(data, 8);
    recs.push(rec);
  }
  const body = cat(...recs);
  const out = new Uint8Array(8 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, out.length, true);
  v.setUint32(4, n, true);
  out.set(body, 8);
  return out;
}

/** The same graphic cut short, with a byte changed, or with a record's size wrong. */
function spoil(b: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.3) return b.slice(0, int(0, b.length));
  const out = b.slice();
  if (r < 0.7 && out.length > 0) out[int(0, out.length - 1)] = int(0, 255);
  else if (out.length >= 8) new DataView(out.buffer).setUint32(int(0, out.length - 4), pick([0, 4, 7, 8, 9, 0xffffffff, out.length]), true);
  return out;
}

const proxyPairCodes = [6, 8, 48, 60, 62, 67, 370, 420, 1, 10, 50];
const pairOf = (code: number): { code: number; value: string } => ({ code, value: pick(["1", "-2", "0", "256", "abc", "1.5", "", "NaN", "-0"]) });

for (let i = 0; i < 700; i++) {
  const b = graphicBytes();
  same("proxyGraphic", 10, [b], () => proxyGraphic(b));
  if (i % 3 === 0) {
    const s = spoil(b);
    same("proxyGraphic", 10, [s], () => proxyGraphic(s));
  }
}
for (let i = 0; i < 300; i++) {
  const own = Array.from({ length: int(0, 6) }, () => pairOf(pick(proxyPairCodes)));
  const set = Array.from({ length: int(0, 4) }, () => pairOf(pick([62, 420, 370, 48, 1, 6])));
  same("proxyStyle", 11, [own, set], () => proxyStyle(own, set));
}
// the ACAD_PROXY_ENTITY's graphic as read.ts gives it, in a made-up DXF: the same records, the hex in 310 lines
function hexLines(b: Uint8Array, _old: boolean): string[] {
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const lines: string[] = [];
  for (let i = 0; i < hex.length; i += 120) lines.push("310", (rand() < 0.2 ? "  " : "") + hex.slice(i, i + 120) + (rand() < 0.2 ? " " : ""));
  return lines;
}
function proxyDxf(b: Uint8Array, old: boolean): string {
  return [
    "0", "SECTION", "2", "ENTITIES",
    "0", "LINE", "8", "0", "10", "1", "20", "2", "11", "3", "21", "4",
    "0", "ACAD_PROXY_ENTITY", "8", "PX", "62", String(int(0, 256)), "370", "25", "48", "0.5", "60", "0", "67", "0",
    ...(rand() < 0.4 ? ["420", String(0xc2000000 + int(0, 0xffffff))] : []),
    old ? "92" : "160", String(b.length),
    ...hexLines(b, old),
    old ? "93" : "161", "7", "310", "ffff",
    "0", "ENDSEC", "0", "EOF", "",
  ].join("\n");
}
for (let i = 0; i < 80; i++) {
  const text = proxyDxf(graphicBytes(), rand() < 0.5);
  same("withProxyGraphics", 18, [text], () => withProxyGraphicsMapped(text));
}
/** read.ts's withProxyGraphics on a file's entries, as the probe gives them. */
function withProxyGraphicsMapped(input: string | Uint8Array): { type: string; pairs: unknown }[] {
  return withProxyGraphics(entriesOf(readPairs(input))).map((e) => ({ type: e.type, pairs: e.pairs }));
}
for (let i = 0; i < 200; i++) {
  const alphabet = ["a", "B", "/", "\\", " ", ".", "é", "ß", "Σ", "1", "\u{1f642}", "\t", "\u{d800}"];
  const s = Array.from({ length: int(0, 12) }, () => pick(alphabet)).join("");
  same("imageKey", 19, [s], () => imageKey(s));
}

// ---- clipped inserts: clipOf and clipEntities -------------------------------------------------------------------------

const CLIP_VALUES = ["", " 1 ", "0", "1", "2", "0.5", "1e2", "NaN", "abc", "-0", "100", "2.5e-7", "1 2", "0x10", "Infinity", "-3"];
function clipPairs(): { code: number; value: string }[] {
  const out: { code: number; value: string }[] = [];
  if (rand() < 0.9) out.push({ code: 71, value: pick(["1", "0", "", "2", " 1 ", "x"]) });
  const points = int(0, 5);
  for (let i = 0; i < points; i++) {
    out.push({ code: 10, value: pick(rand() < 0.7 ? ["0", "10", "-5", "3.5", "100"] : CLIP_VALUES) });
    out.push({ code: 20, value: pick(rand() < 0.7 ? ["0", "10", "-5", "3.5", "100"] : CLIP_VALUES) });
  }
  if (rand() < 0.2) out.push({ code: 20, value: "7" });
  const forties = rand() < 0.6 ? 24 : int(0, 30);
  for (let i = 0; i < forties; i++) out.push({ code: 40, value: rand() < 0.75 ? pick(["1", "0", "0.5", "-2", "10", "0.25"]) : pick(CLIP_VALUES) });
  if (rand() < 0.3) out.push({ code: 210, value: "0" });
  return out;
}
for (let i = 0; i < 500; i++) {
  const pairs = clipPairs();
  same("clipOf", 12, [pairs], () => clipOf(pairs));
}

const ptIn = (lo: number, hi: number): { x: number; y: number } => ({ x: lo + rand() * (hi - lo), y: lo + rand() * (hi - lo) });
/** Shapes in the canonical key order shape_value writes (differ compares keys in order). */
function randShape(): Record<string, unknown> {
  const span = pick([10, 100, 1000]);
  switch (int(0, 7)) {
    case 0:
      return { kind: "point", at: ptIn(-span, span), ...(rand() < 0.3 ? { z: coord() } : {}) };
    case 1:
      return { kind: "line", a: ptIn(-span, span), b: ptIn(-span, span), ...(rand() < 0.3 ? { z: [coord(), coord()] } : {}) };
    case 2: {
      const n = int(2, 7);
      const points = Array.from({ length: n }, () => ptIn(-span, span));
      return { kind: "polyline", points, closed: rand() < 0.5 };
    }
    case 3:
      return {
        kind: "arc",
        center: ptIn(-span / 2, span / 2),
        radius: pick([1, 5, span / 3, 0.5]),
        ...(rand() < 0.3 ? { radiusY: pick([2, 0.5]) } : {}),
        startAngle: pick([0, 45, -30, 170, 300]),
        sweepAngle: pick([360, 90, -90, 270, 45, 180, 359.9, 0]),
      };
    case 4:
      return { kind: "text", at: ptIn(-span, span), text: pick(["t", "Hello", ""]), height: 2.5, rotation: pick([0, 45]), hAlign: pick([0, 1, 2]), vAlign: 1, ...(rand() < 0.3 ? { font: "arial.ttf" } : {}) };
    case 5:
      return {
        kind: "picture",
        corners: [ptIn(-span, span), ptIn(-span, span), ptIn(-span, span), ptIn(-span, span)],
        clip: rand() < 0.4 ? Array.from({ length: 3 }, () => ptIn(-span, span)) : null,
        file: "a.png",
        bytes: Uint8Array.from([1, 2, 3]),
        ...(rand() < 0.3 ? { inverted: true, fade: 50 } : {}),
      };
    case 6:
      return {
        kind: "fill",
        rings: Array.from({ length: int(1, 2) }, () => Array.from({ length: int(3, 6) }, () => ptIn(-span, span))),
      };
    default:
      return {
        kind: "strokes",
        segments: Array.from({ length: int(1, 4) }, () => [ptIn(-span, span), ptIn(-span, span)]),
      };
  }
}
function randPoly(): { x: number; y: number }[] {
  if (rand() < 0.4) {
    const x0 = coord();
    const y0 = coord();
    const w = pick([10, 50, 100]);
    return [
      { x: x0, y: y0 },
      { x: x0 + w, y: y0 },
      { x: x0 + w, y: y0 + w },
      { x: x0, y: y0 + w },
    ];
  }
  const n = int(3, 8);
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    const r = rand() < 0.5 ? 60 : 30 + rand() * 40;
    return { x: Math.cos(a) * r + 50, y: Math.sin(a) * r + 50 };
  });
}
/** A shape with its keys in the order the probe's encoder writes them. */
function canon(s: Record<string, unknown>): Record<string, unknown> {
  const order: Record<string, string[]> = {
    point: ["kind", "at", "z"],
    line: ["kind", "a", "b", "z"],
    polyline: ["kind", "points", "closed", "z"],
    picture: ["kind", "corners", "clip", "file", "bytes", "inverted", "fade", "brightness", "contrast", "transparent"],
    arc: ["kind", "center", "radius", "radiusY", "startAngle", "sweepAngle"],
    text: ["kind", "at", "text", "height", "rotation", "hAlign", "vAlign", "font", "widthFactor", "oblique"],
    fill: ["kind", "rings"],
    strokes: ["kind", "segments"],
  };
  const out: Record<string, unknown> = {};
  for (const k of order[s.kind as string]) if (s[k] !== undefined) out[k] = s[k];
  return out;
}
/** clipEntities as the TypeScript runs it, on the shapes (each in its own entity) and returns the shapes after the cut. */
function clipTs(shapes: Record<string, unknown>[], from: number, poly: { x: number; y: number }[]): unknown {
  const list = shapes.map((s) => ({ shape: s }));
  clipEntities(list as never, from, poly);
  return list.map((e) => e.shape);
}

for (let i = 0; i < 500; i++) {
  const shapes = Array.from({ length: int(1, 10) }, () => canon(randShape()));
  const poly = randPoly();
  const from = int(0, shapes.length);
  same("clipEntities", 13, [shapes, poly, from], () => clipTs(shapes, from, poly));
}

// ---- thickened faces ---------------------------------------------------------------------------------------------------

function pt3(): { x: number; y: number; z: number } {
  return { x: coord(), y: coord(), z: coord() };
}
for (let i = 0; i < 500; i++) {
  const n = int(0, 12);
  const base = Array.from({ length: n }, () => (rand() < 0.2 ? { x: 1, y: 2, z: 0 } : pt3()));
  const closed = rand() < 0.5;
  const up = pick([{ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -2 }, { x: 0.3, y: -0, z: 0.9 }, pt3()]);
  const plan = rand() < 0.3 ? null : Array.from({ length: rand() < 0.8 ? n : int(0, 10) }, () => ({ x: coord(), y: coord() }));
  same("thickenedFaces", 17, [base, closed, up, plan], () => thickenedFaces(base, closed, up, plan));
}
for (let i = 0; i < 60; i++) {
  // an arc's outline (the points of a circle, closed or not) as the walls of a thickened arc
  const n = int(4, 90);
  const sweep = pick([360, 90, 270, 45]) * (Math.PI / 180);
  const base = Array.from({ length: n + (sweep >= 2 * Math.PI ? 0 : 1) }, (_, k) => ({ x: 10 * Math.cos((sweep * k) / n), y: 10 * Math.sin((sweep * k) / n), z: 0 }));
  const plan = base.map((p) => ({ x: p.x, y: p.y }));
  same("thickenedFaces", 17, [base, sweep >= 2 * Math.PI, { x: 0, y: 0, z: 3 }, plan], () => thickenedFaces(base, sweep >= 2 * Math.PI, { x: 0, y: 0, z: 3 }, plan));
}

// ---- OLE pictures ------------------------------------------------------------------------------------------------------

const FREE = 0xffffffff;
const NOSTREAM = 0xffffffff;
const FATSECT = 0xfffffffd;
const END = 0xfffffffe;

/** A version 3 compound file holding the named streams, each stored in the regular FAT (padded to at least 4096 bytes). */
function buildCompound(streams: [string, Uint8Array][]): Uint8Array {
  const size = 512;
  const padded = streams.map(([, d]) => {
    const out = new Uint8Array(Math.max(4096, Math.ceil(d.length / size) * size));
    out.set(d);
    return out;
  });
  const total = 2 + padded.reduce((n, p) => n + p.length / size, 0);
  const out = new Uint8Array(size + total * size);
  const v = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  v.setUint16(0x18, 0x3e, true);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, 1, true);
  v.setUint32(0x30, 1, true);
  v.setUint32(0x38, 4096, true);
  v.setUint32(0x3c, END, true);
  v.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, i === 0 ? 0 : FREE, true);
  const fat = size;
  for (let i = 0; i < size / 4; i++) v.setUint32(fat + i * 4, FREE, true);
  v.setUint32(fat, FATSECT, true);
  v.setUint32(fat + 4, END, true);
  const starts: number[] = [];
  let next = 2;
  for (const p of padded) {
    const n = p.length / size;
    starts.push(next);
    for (let k = 0; k < n; k++) v.setUint32(fat + (next + k) * 4, k === n - 1 ? END : next + k + 1, true);
    next += n;
  }
  const dir = 2 * size;
  const entry = (k: number, name: string, type: number, left: number, right: number, child: number, start: number, length: number): void => {
    const at = dir + k * 128;
    for (let i = 0; i < name.length; i++) v.setUint16(at + i * 2, name.charCodeAt(i), true);
    v.setUint16(at + 64, (name.length + 1) * 2, true);
    out[at + 66] = type;
    out[at + 67] = 1;
    v.setUint32(at + 68, left, true);
    v.setUint32(at + 72, right, true);
    v.setUint32(at + 76, child, true);
    v.setUint32(at + 116, start, true);
    v.setUint32(at + 120, length, true);
  };
  entry(0, "Root Entry", 5, NOSTREAM, NOSTREAM, streams.length ? 1 : NOSTREAM, END, 0);
  streams.forEach(([name], j) => entry(j + 1, name, 2, NOSTREAM, j + 1 < streams.length ? j + 2 : NOSTREAM, NOSTREAM, starts[j], padded[j].length));
  padded.forEach((p, j) => out.set(p, (starts[j] + 1) * size));
  return out;
}

/** A 24-bit bottom-up DIB (or a 12-byte core header when core is set), width by height. */
function buildDib(width: number, height: number, core: boolean): Uint8Array {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const head = core ? 12 : 40;
  const out = new Uint8Array(head + stride * height);
  const v = new DataView(out.buffer);
  v.setUint32(0, head, true);
  if (core) {
    v.setUint16(4, width, true);
    v.setUint16(6, height, true);
    v.setUint16(8, 1, true);
    v.setUint16(10, 24, true);
  } else {
    v.setInt32(4, width, true);
    v.setInt32(8, height, true);
    v.setUint16(12, 1, true);
    v.setUint16(14, 24, true);
    v.setUint32(20, stride * height, true);
  }
  for (let row = 0; row < height; row++) {
    const y = height - 1 - row;
    for (let x = 0; x < width; x++) {
      const at = head + row * stride + x * 3;
      out[at] = (x * 30 + y) & 255;
      out[at + 1] = (y * 40) & 255;
      out[at + 2] = ((x + y) * 10) & 255;
    }
  }
  return out;
}

/** An OLE presentation stream (MS-OLEDS): a clipboard format, the target device (size 4 for none) and the picture. */
function presentation(format: number, data: Uint8Array, device: number): Uint8Array {
  // the aspect words start after the device block (8 + its size, at least 4); the picture's size is 24 past them
  const q = 8 + Math.max(4, device);
  const out = new Uint8Array(q + 28 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0xffffffff, true);
  v.setUint32(4, format, true);
  v.setUint32(8, device, true);
  v.setUint32(q, 1, true);
  v.setUint32(q + 24, data.length, true);
  out.set(data, q + 28);
  return out;
}

/** The OLE object's data: the header (a word, then four corners as x, y and z doubles), then the compound file at 128. */
function oleData(corners: [number, number][], compound: Uint8Array | null): Uint8Array {
  const head = new Uint8Array(128 + (compound ? compound.length : 0));
  const v = new DataView(head.buffer);
  v.setUint16(0, 1, true);
  corners.forEach(([x, y], k) => {
    v.setFloat64(2 + 24 * k, x, true);
    v.setFloat64(10 + 24 * k, y, true);
    v.setFloat64(18 + 24 * k, 0, true);
  });
  if (compound) head.set(compound, 128);
  return head;
}

const RECT: [number, number][] = [
  [10, 20],
  [18, 20],
  [18, 26],
  [10, 26],
];

function oleCase(): Uint8Array {
  const w = int(1, 9);
  const h = int(1, 7);
  const dib = buildDib(w, h, rand() < 0.2);
  const streams: [string, Uint8Array][] = [];
  const pick2 = rand();
  if (pick2 < 0.8) streams.push(["\u0002OlePres000", presentation(pick([8, 8, 8, 3, 14, 2]), rand() < 0.9 ? dib : randBytes(int(0, 40)), pick([0, 4, 8, 16]))]);
  if (rand() < 0.15) streams.push(["\u0001Ole10Native", randBytes(int(0, 30))]);
  if (rand() < 0.05) streams.push(["\u0002OlePres000", presentation(8, dib, 4)]);
  const corners: [number, number][] = rand() < 0.85 ? RECT : [[0, 0], [1, 0], [1, 1], [coord(), 1]];
  const compound = rand() < 0.9 ? buildCompound(streams) : randBytes(int(0, 600));
  let data = oleData(corners as [number, number][], compound);
  if (rand() < 0.1) data = data.slice(0, int(0, data.length));
  if (rand() < 0.1) data[int(0, data.length - 1)] = int(0, 255);
  return data;
}
for (let i = 0; i < 300; i++) {
  const data = rand() < 0.1 ? randBytes(int(0, 300)) : oleCase();
  same("olePictureOf", 14, [data], () => olePictureOf(data));
  same("oleFrameCorners", 16, [data], () => oleFrameCorners(data));
}
for (let i = 0; i < 200; i++) {
  const chunks = Array.from({ length: int(0, 4) }, () => pick(["00", "ff", "AB", "0g", "abc", "", " 1f ", "2A3b", "x", "12"]));
  same("hexBytes", 15, [chunks], () => hexBytes(chunks));
}

// ---- samples ------------------------------------------------------------------------------------------------------------

function filesUnder(folder: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.dxf$/i.test(name)) out.push(path);
  }
  return out;
}
const SAMPLES = process.env.DXF_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dxf");
const sampleFiles = existsSync(SAMPLES) ? filesUnder(SAMPLES) : [];
let sampleProxies = 0;
let sampleClips = 0;
let sampleOles = 0;
let sampleShapes = 0;
for (const file of sampleFiles) {
  const bytes = readFileSync(file);
  let pairs: ReturnType<typeof readPairs>;
  try {
    pairs = readPairs(bytes);
  } catch {
    // a file the reader refuses: the module must refuse it with the same message
    same("sample withProxyGraphics", 18, [bytes], () => withProxyGraphicsMapped(bytes));
    continue;
  }
  const entries = entriesOf(pairs);
  // every proxy's graphic, and the file's proxies through withProxyGraphics
  for (const e of entries) {
    if (e.type !== "ACAD_PROXY_ENTITY") continue;
    const hex = proxyGraphicHex(e.pairs);
    if (hex.length === 0) continue;
    const graphic = fromHex(hex);
    sampleProxies++;
    same("sample proxyGraphic", 10, [graphic], () => proxyGraphic(graphic));
  }
  if (entries.some((e) => e.type === "ACAD_PROXY_ENTITY")) same("sample withProxyGraphics", 18, [bytes], () => withProxyGraphicsMapped(bytes));
  // every OLE frame: its data's bytes, corners and picture
  for (const e of entries) {
    if (e.type !== "OLEFRAME" && e.type !== "OLE2FRAME") continue;
    const chunks = e.pairs.filter((p) => p.code === 310).map((p) => p.value.trim());
    same("sample hexBytes", 15, [chunks], () => hexBytes(chunks));
    const data = hexBytes(chunks);
    if (!data) continue;
    sampleOles++;
    same("sample olePictureOf", 14, [data], () => olePictureOf(data));
    same("sample oleFrameCorners", 16, [data], () => oleFrameCorners(data));
  }
  // every clipped insert's boundary, and the drawing's shapes cut to it
  const objects = sectionsOf(pairs).get("OBJECTS");
  const objectEntries = objects ? entriesOf(objects) : [];
  for (const o of objectEntries) {
    if (o.type !== "SPATIAL_FILTER") continue;
    same("sample clipOf", 12, [o.pairs], () => clipOf(o.pairs));
    const poly = clipOf(o.pairs);
    if (!poly) continue;
    sampleClips++;
    let drawing: ReturnType<typeof parseDxf> | null = null;
    try {
      drawing = parseDxf(bytes);
    } catch {
      drawing = null;
    }
    if (!drawing) continue;
    const shapes = drawing.entities.map((e) => canon(e.shape as unknown as Record<string, unknown>));
    sampleShapes += shapes.length;
    for (const from of [0, Math.floor(shapes.length / 2)]) same("sample clipEntities", 13, [shapes, poly, from], () => clipTs(shapes, from, poly));
  }
}

// ---- report -------------------------------------------------------------------------------------------------------------

const groups = Object.entries(counts);
for (const [group, c] of groups) {
  console.log(`     ${group}: ${c.compared} compared, ${c.handed} handed to the TypeScript, ${c.diffs} different`);
  if (c.diffs > 0) failures++;
}
console.log(`     samples: ${sampleFiles.length} files, ${sampleProxies} proxies, ${sampleOles} OLE frames, ${sampleClips} clipped inserts, ${sampleShapes} shapes cut`);
for (const [group, example] of Object.entries(firstHanded)) console.log(`     first hand-off in ${group}: ${example}`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);
check(failures === 0, `leaf probes (ops 10 to 19) agree with the TypeScript on every input`);
if (failures > 0) process.exitCode = 1;
