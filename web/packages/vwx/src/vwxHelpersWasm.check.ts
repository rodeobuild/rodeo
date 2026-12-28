// Checks vwx.wasm (the drawing helpers' Rust in ../rust) against the TypeScript helpers, to the bit. Run from web/:
//   npx tsx packages/vwx/src/vwxHelpersWasm.check.ts </dev/null
// Every probe operation (rust/src/lib.rs lists them) runs on seeded made-up inputs: every shape kind, NaN, infinite,
// zero and huge coordinates and scales, empty and one-point paths, every hatch with and without a mapping, every marker
// style, text of every alignment, angle and line count, rotated and mirrored affines, colours and bit rows. Then the
// shapes, attributes, hatches, markers, text, planes and holes of every VWX_STRIDE-th public sample (default 5, under
// VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; VWX_STRIDE=1 takes all of them).
// (.vwx and .sta files; MiniCAD .mcd files are not read by openVwx.) VWX_ROUNDS scales the made-up inputs (default 1: about 1,500 per operation). A trap or a difference fails. A
// hand-off to the TypeScript (a bit row that is not a whole number) is counted, not failed. Ends with timings.
// `npx tsx scripts/rust.ts check` makes sure vwx.wasm was built from the Rust as it is.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { arcPoint, shapeBounds, shownBounds, unionBounds } from "./bounds.ts";
import { applyAffine, composeAffine } from "./encode.ts";
import { drawsPen, fillPatternBits, mixByBits } from "./attrs.ts";
import { hatchFamilies, hatchStrokes } from "./hatchLines.ts";
import { markerPathsTs } from "./markers.ts";
import { textBaselines } from "./geometry.ts";
import { textFillCorners, textIsFilled } from "./vwxTextFill.ts";
import { shadowOffset } from "./shadow.ts";
import { placedPlanLines } from "./planLines.ts";
import { isNarrowFont } from "./fonts.ts";
import { childrenByParent, holesOf, isHoleOf } from "./holes.ts";
import { openVwx } from "./index.ts";
import type { Affine, BBox, DropShadow, FillMapping, HatchFill, LineMarker, LineMarkers, ObjectInfo, Pt, Shape, ShapeKind } from "./types.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
let failures = 0;
let compared = 0;
const handed = new Map<number, number>();
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 12) shown.push(what);
}

/** The module's result for an operation against the TypeScript's, to the bit (`differ`). */
function same(op: number, input: unknown[], ts: () => unknown, label: string): void {
  compared++;
  if (compared % 300 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  let rust: unknown;
  const a = performance.now();
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed.set(op, (handed.get(op) ?? 0) + 1);
      return;
    }
    fail(`${label}: the module threw ${(e as Error).name}: ${(e as Error).message}`);
    return;
  }
  const b = performance.now();
  let want: unknown;
  try {
    want = ts();
  } catch (e) {
    fail(`${label}: the TypeScript threw ${(e as Error).message}`);
    return;
  }
  const c = performance.now();
  if (b - a > 200 || c - b > 200) console.log(`slow ${label}: module ${(b - a).toFixed(0)} ms, TypeScript ${(c - b).toFixed(0)} ms`);
  const d = differ(rust, want);
  if (d) fail(`${label}: ${d}`);
}

// ---- seeded made-up inputs ----------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure's seed reproduces it. */
class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const SPECIAL = [NaN, Infinity, -Infinity, 0, -0, 1e300, -1e300, 1e-300];

/** A coordinate: mostly ordinary, sometimes NaN, infinite, zero, -0, huge or tiny. */
function coord(r: Rng, scale = 100): number {
  if (r.chance(0.04)) return r.pick(SPECIAL);
  if (r.chance(0.3)) return r.int(-6, 6);
  return r.range(-scale, scale);
}

/**
 * A coordinate for the offsets a hatch steps its lines by: never a spacing under half a unit, which would make a family
 * of millions of lines over a box (familyStrokes visits every line, and no cap bounds the visits; see the report).
 */
function ordinary(r: Rng, scale = 100): number {
  if (r.chance(0.05)) return r.pick([NaN, Infinity, -Infinity, 0, -0]);
  const v = r.range(-scale, scale);
  return Math.abs(v) < 0.5 ? (v < 0 ? -0.5 : 0.5) : v;
}

function pt(r: Rng, scale = 100): Pt {
  return { x: coord(r, scale), y: coord(r, scale) };
}

function box(r: Rng): BBox {
  if (r.chance(0.05)) return { x0: NaN, y0: 0, x1: 1, y1: 1 };
  const x0 = coord(r, 60);
  const y0 = coord(r, 60);
  return { x0, y0, x1: x0 + r.range(0, 120), y1: y0 + r.range(0, 120) };
}

function affine(r: Rng): Affine {
  if (r.chance(0.1)) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  if (r.chance(0.1)) return { a: r.pick([0, NaN, 1e200, -1]), b: 0, c: 0, d: r.pick([0, 1, -1]), e: coord(r), f: coord(r) };
  const th = r.range(-Math.PI, Math.PI);
  const s = r.chance(0.2) ? r.pick([0, -1, 1e-9, 1e9]) : r.range(0.1, 3);
  const mirror = r.chance(0.25) ? -1 : 1;
  return { a: Math.cos(th) * s, b: Math.sin(th) * s, c: -Math.sin(th) * s * mirror, d: Math.cos(th) * s * mirror, e: coord(r), f: coord(r) };
}

const TEXTS = ["", "a", "two\nlines", "a\r\nb\rc", "x\n", "\n", "Rosetta Ä1 — 測試\nline two", "é"];
const KINDS: ShapeKind[] = ["line", "rect", "polygon", "polyline", "arc", "text", "image", "locus", "light"];

/** A decoded shape: every kind, every optional field present, absent, or undefined. */
function shape(r: Rng, kind: ShapeKind = r.pick(KINDS)): Shape {
  const n = r.chance(0.1) ? r.int(0, 1) : r.int(2, 7);
  const points: Pt[] = Array.from({ length: n }, () => pt(r));
  const s: Shape = { kind, points, closed: r.chance(0.5), bbox: r.chance(0.2) ? null : box(r) };
  if (r.chance(0.3)) s.hidden = Array.from({ length: r.int(0, 3) }, () => r.int(0, n));
  if (r.chance(0.2)) s.vertices = points.map((p) => ({ p, kind: r.pick(["corner", "bezier", "arc", "through", "cubic"]) as "corner", radius: coord(r) }));
  if (kind === "arc" || r.chance(0.2)) {
    if (r.chance(0.85)) s.center = pt(r);
    if (r.chance(0.9)) s.rx = r.chance(0.1) ? r.pick(SPECIAL) : r.range(0, 60);
    if (r.chance(0.8)) s.ry = r.chance(0.1) ? r.pick(SPECIAL) : r.range(0, 60);
    if (r.chance(0.7)) s.startAngle = r.chance(0.1) ? r.pick(SPECIAL) : r.range(-720, 720);
    if (r.chance(0.8)) s.sweepAngle = r.pick([360, -360, 0, 90, -90, 180, 270, 720, 45, NaN, 359.5, r.range(-400, 400)]);
  }
  if (kind === "text" || r.chance(0.15)) {
    s.text = r.pick(TEXTS);
    if (r.chance(0.5)) s.lines = s.text.split(/\r\n|\r|\n/);
    if (r.chance(0.9)) s.anchor = pt(r);
    if (r.chance(0.9)) s.textSize = r.pick([0, -1, NaN, 1, 12.5, 246.9, 1e300, r.range(0.1, 40)]);
    if (r.chance(0.8)) s.textAngle = r.pick([0, 12.5, 90, 180, 270, -45, NaN, r.range(-180, 180)]);
    if (r.chance(0.8)) s.hAlign = r.pick([1, 2, 3, 1, 4, 0]);
    if (r.chance(0.8)) s.vAlign = r.pick([1, 2, 3, 4, 5, 1, 6, 0]);
    if (r.chance(0.3)) s.fontIndex = r.int(0, 4);
    if (r.chance(0.3)) s.textStyle = r.pick([-2, 0, 3]);
    if (r.chance(0.3)) s.bold = r.chance(0.5);
    if (r.chance(0.3)) s.italic = r.chance(0.5);
    if (r.chance(0.2)) s.underline = r.chance(0.5);
  }
  if (kind === "image" && r.chance(0.6)) {
    s.image = Uint8Array.from({ length: r.int(0, 4) }, () => r.int(0, 255));
    s.imageMime = "image/png";
  }
  if (kind === "image" && r.chance(0.3)) s.heldImage = { table: r.int(0, 3), index: r.int(0, 9), length: r.int(0, 999), mime: r.int(0, 2), clear: r.chance(0.5) };
  if (kind === "light" || r.chance(0.05)) s.light = { kind: r.pick(["point", "directional", "spot"]) as "point", on: r.chance(0.7), aim: pt(r, 1) };
  if (r.chance(0.1)) s.roundRect = { corners: [pt(r), pt(r), pt(r), pt(r)], rx: coord(r), ry: coord(r) };
  return s;
}

function hatch(r: Rng): HatchFill {
  const lines = Array.from({ length: r.int(0, 4) }, () => ({
    base: pt(r, 60),
    period: { x: r.pick([0, 0.25, 1, 2.5, 10, -1, NaN, 1e300, 1e-300, r.range(0.5, 15)]), y: r.pick([0, 0, 0.5, 2, 1e-300]) },
    offset: { x: ordinary(r, 40), y: ordinary(r, 40) },
    dash: r.pick([0, 0.25, 0.5, 1, 2, NaN, -1, 0.01]),
    color: r.int(0, 9),
    weight: r.int(0, 50),
  }));
  return { lines, page: r.chance(0.5), background: r.int(0, 256) };
}

function mapping(r: Rng): FillMapping | undefined {
  if (r.chance(0.3)) return undefined;
  if (r.chance(0.1)) return { origin: pt(r), u: pt(r), v: pt(r), shape: 1 };
  const o = pt(r, 40);
  return { origin: o, u: { x: o.x + r.range(1, 30), y: o.y + coord(r, 5) }, v: { x: o.x + coord(r, 5), y: o.y + r.range(1, 30) }, shape: r.int(1, 2) };
}

function marker(r: Rng): LineMarker {
  return {
    style: r.pick(["arrow", "dot", "slash", "arrow", "bogus"] as const) as "arrow",
    size: r.chance(0.1) ? r.pick(SPECIAL) : r.pick([0, 1 / 16384, 0.125, 0.5, 2, 1e4, r.range(0, 3)]),
    angle: r.pick([0, 15, 45, 89.9, 90, 120, -30, NaN, r.range(0, 120)]),
    width: r.pick([0, 0.125, 1]),
  };
}

function markers(r: Rng): LineMarkers {
  const m: LineMarkers = {};
  if (r.chance(0.7)) m.start = marker(r);
  if (r.chance(0.7)) m.end = marker(r);
  return m;
}

function shadow(r: Rng): DropShadow {
  return { blur: coord(r, 2), offset: coord(r, 2), angle: r.pick([0, 135, 315, -90, NaN, r.range(-720, 720)]), color: r.int(0, 256), opacity: r.pick([0, 75, 100, 250, r.range(0, 100)]) };
}

/** A shape as shape.to_value writes it: its keys in types.ts's declared order, the optional ones left out when undefined. */
function declared(s: Shape): Record<string, unknown> {
  const pts = (ps: readonly Pt[] | undefined) => ps?.map((p) => ({ x: p.x, y: p.y }));
  const o: Record<string, unknown> = { kind: s.kind, points: pts(s.points), closed: s.closed, bbox: s.bbox ?? null };
  const set = (k: string, v: unknown) => {
    if (v !== undefined) o[k] = v;
  };
  set("hidden", s.hidden);
  set("vertices", s.vertices?.map((v) => ({ p: { x: v.p.x, y: v.p.y }, kind: v.kind, radius: v.radius })));
  set("center", s.center && { x: s.center.x, y: s.center.y });
  set("rx", s.rx);
  set("ry", s.ry);
  set("startAngle", s.startAngle);
  set("sweepAngle", s.sweepAngle);
  set("text", s.text);
  set("lines", s.lines);
  set("anchor", s.anchor && { x: s.anchor.x, y: s.anchor.y });
  set("textSize", s.textSize);
  set("textAngle", s.textAngle);
  set("hAlign", s.hAlign);
  set("vAlign", s.vAlign);
  set("fontIndex", s.fontIndex);
  set("textStyle", s.textStyle);
  set("bold", s.bold);
  set("italic", s.italic);
  set("underline", s.underline);
  set("image", s.image);
  set("imageMime", s.imageMime);
  set("heldImage", s.heldImage && { ...s.heldImage });
  set("light", s.light && { kind: s.light.kind, on: s.light.on, aim: { x: s.light.aim.x, y: s.light.aim.y } });
  set("roundRect", s.roundRect && { corners: s.roundRect.corners.map((p) => ({ x: p.x, y: p.y })), rx: s.roundRect.rx, ry: s.roundRect.ry });
  return o;
}

const COLOURS = ["#000000","#ffffff", "#ff0080", "#0A0b0C", "#123", "red", "#gggggg", "", "#1234567", "#ABCDEF"];

function bits(r: Rng): number[] {
  if (r.chance(0.5)) return [0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50];
  const rows = Array.from({ length: r.int(0, 9) }, () => r.pick([r.int(0, 255), r.int(-300, 300), 0, -0, 1023, NaN, Infinity, -Infinity, 2 ** 53 - 1, 2 ** 60]));
  if (r.chance(0.02)) rows.push(0.5);
  return rows;
}

const FONTS = ["Arial Narrow", "Helvetica Condensed", "Compressed", "NARROWFONT", "Arial", "", "Condenſed", "Times New Roman", "condensed bold", "Narrow", "Swis721 Cn BT", "Swis721 BdCnOul BT", "Noto Sans CN", "Myriad Pro Cond", "Second Hand", "cond_x", "écond", "Zurich Cn BTx"];

// ---- the operations on made-up inputs -----------------------------------------------------------------------------

const ROUNDS = Number(process.env.VWX_ROUNDS ?? 1);
const N = Math.max(1, Math.round(1500 * ROUNDS));

{
  const r = new Rng(1001);
  for (let i = 0; i < N; i++) {
    const c = pt(r), rx = coord(r), ry = coord(r), deg = r.pick([0, 90, 180, 270, 45, NaN, 1e300, r.range(-720, 720)]);
    same(0, [c, rx, ry, deg], () => arcPoint(c, rx, ry, deg), `arcPoint ${i}`);
    const s = shape(r);
    same(1, [s], () => shapeBounds(s), `shapeBounds ${i}`);
    const clip = r.chance(0.5) ? undefined : box(r);
    same(2, [s, clip ?? null], () => shownBounds(s, clip), `shownBounds ${i}`);
    const boxes = Array.from({ length: r.int(0, 3) }, () => box(r));
    same(3, [boxes], () => unionBounds(boxes), `unionBounds ${i}`);
    const m = affine(r), p = pt(r), inner = affine(r);
    same(4, [m, p], () => applyAffine(m, p), `applyAffine ${i}`);
    same(5, [m, inner], () => composeAffine(m, inner), `composeAffine ${i}`);
  }
}

{
  const r = new Rng(2002);
  for (let i = 0; i < N; i++) {
    const a = r.chance(0.1) ? (r.chance(0.5) ? undefined : null) : { lineStyle: r.pick([0, 2, -1, 3, NaN]), lineWeight: r.pick([0, 1, -1, 0.25, NaN]) };
    same(6, [a ?? null], () => drawsPen(a as never), `drawsPen ${i}`);
    const pattern = r.pick([35, 0, 1, 2, 36, NaN, r.int(-3, 40)]);
    same(7, [pattern], () => fillPatternBits(pattern), `fillPatternBits ${i}`);
    const fore = r.pick(COLOURS), back = r.pick(COLOURS), bs = bits(r);
    same(8, [fore, back, bs], () => mixByBits(fore, back, bs), `mixByBits ${i}`);
  }
}

{
  const r = new Rng(3003);
  for (let i = 0; i < N; i++) {
    // a scale of 0.01 or less would multiply a family's lines a hundredfold over a box (familyStrokes visits each one)
    const hat = hatch(r), map = mapping(r), b = box(r), k = r.pick([1, 2.5, 25.4, 0, NaN, r.range(0.1, 10)]);
    same(9, [hat, map ?? null, b, k], () => hatchFamilies(hat, map, b, k), `hatchFamilies ${i}`);
    const rings = Array.from({ length: r.int(0, 3) }, () => Array.from({ length: r.int(0, 6) }, () => pt(r, 60)));
    const max = r.chance(0.5) ? undefined : r.pick([0, 1, 5, 40, 500]);
    same(10, [hat, map ?? null, rings, k, max ?? null], () => hatchStrokes(hat, map, rings, k, max), `hatchStrokes ${i}`);
  }
}

{
  const r = new Rng(4004);
  for (let i = 0; i < N; i++) {
    const s = shape(r);
    const mk = markers(r), k = r.pick([1, 2.5, 25.4 * 0.5, 0, NaN, 1e6, r.range(0.1, 5)]);
    same(11, [s, mk, k], () => markerPathsTs(s, mk, k), `markerPaths ${i}`);
    same(12, [s], () => textBaselines(s), `textBaselines ${i}`);
    same(13, [s], () => textFillCorners(s), `textFillCorners ${i}`);
    const pattern = r.pick([0, 1, 35, NaN, r.int(0, 5)]), nested = r.chance(0.3);
    same(14, [pattern, nested], () => textIsFilled(pattern, nested), `textIsFilled ${i}`);
    const sh = shadow(r), sk = r.pick([1, 25.4, 0, 1e-9, NaN, r.range(0.1, 50)]);
    same(15, [sh, sk], () => shadowOffset(sh, sk), `shadowOffset ${i}`);
    const n = r.int(0, 9);
    const lines = r.chance(0.8) ? new Float64Array(Array.from({ length: n }, () => coord(r))) : undefined;
    const place = r.chance(0.5) ? affine(r) : undefined;
    const planned = { planLines: lines, planPlace: place };
    same(16, [planned], () => placedPlanLines(planned), `placedPlanLines ${i}`);
    const name = r.chance(0.1) ? undefined : r.pick(FONTS);
    same(17, [name ?? null], () => isNarrowFont(name), `isNarrowFont ${i}`);
  }
}

{
  const r = new Rng(5005);
  const obj = (): ObjectInfo => {
    const sh = r.chance(0.2) ? null : shape(r, r.pick(["polyline", "polygon", "line"] as const));
    const parent = r.pick([null, null, undefined, "p1", "p2", "", "constructor", "__proto__", "p1"]);
    return { id: `o${r.int(0, 9)}`, kind: r.pick(["polyline", "polygon", "line", "group"] as const), shape: sh, parentId: parent } as unknown as ObjectInfo;
  };
  for (let i = 0; i < N; i++) {
    const objs = Array.from({ length: r.int(0, 8) }, obj);
    const parent = r.chance(0.1) ? null : objs[0] ?? obj();
    const child = objs[r.int(0, Math.max(0, objs.length - 1))] ?? obj();
    same(18, [child, parent], () => isHoleOf(child, parent), `isHoleOf ${i}`);
    const owner = parent ?? obj();
    same(19, [owner, objs], () => holesOf(owner, objs), `holesOf ${i}`);
    same(20, [objs], () => childrenByParent(objs), `childrenByParent ${i}`);
  }
}

{
  const r = new Rng(6006);
  for (let i = 0; i < N; i++) {
    const s = shape(r);
    same(21, [s], () => declared(s), `shape ${i}`);
  }
}

// ---- the public samples -------------------------------------------------------------------------------------------

console.log(`made-up inputs: ${compared.toLocaleString("en")} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 5));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

const files = walk(sampleDir).filter((_, i) => i % stride === 0);
let samplesRead = 0;
let objectsSeen = 0;
let largest: { file: string; size: number; bytes: Uint8Array } | null = null;

for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  if (!largest || bytes.length > largest.size) largest = { file, size: bytes.length, bytes };
  let doc;
  try {
    doc = openVwx(bytes, file.split("/").pop()).doc;
  } catch (e) {
    console.log(`skip ${file.split("/").pop()}: it does not open (${(e as Error).message})`);
    continue;
  }
  samplesRead++;
  console.log(`opened ${file.split("/").pop()} (${bytes.length.toLocaleString("en")} bytes), ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  const label = (what: string) => `${file.split("/").pop()} ${what}`;
  for (const f of doc.fonts()) same(17, [f], () => isNarrowFont(f), label(`font ${f}`));
  const hatches = doc.resources().filter((x) => x.kind === "hatch" && x.hatch);
  for (const layer of doc.layers()) {
    const objs = doc.objects(layer.id);
    objectsSeen += objs.length;
    same(20, [objs], () => childrenByParent(objs), label(`childrenByParent ${layer.id}`));
    for (const parent of objs) {
      if (parent.kind !== "polyline") continue;
      const children = objs.filter((c) => c.parentId === parent.id);
      same(19, [parent, children], () => holesOf(parent, children), label(`holesOf ${parent.id}`));
      for (const c of children) same(18, [c, parent], () => isHoleOf(c, parent), label(`isHoleOf ${c.id}`));
    }
    for (const o of objs) {
      const s = o.shape;
      if (s) {
        same(1, [s], () => shapeBounds(s), label(`shapeBounds ${o.id}`));
        same(2, [s, o.clip ?? null], () => shownBounds(s, o.clip), label(`shownBounds ${o.id}`));
        same(21, [s], () => declared(s), label(`shape ${o.id}`));
        same(12, [s], () => textBaselines(s), label(`textBaselines ${o.id}`));
        same(13, [s], () => textFillCorners(s), label(`textFillCorners ${o.id}`));
        if (o.attrs) same(14, [o.attrs.fillPattern, false], () => textIsFilled(o.attrs!.fillPattern, false), label(`textIsFilled ${o.id}`));
        if (o.markers) same(11, [s, o.markers, 2.5], () => markerPathsTs(s, o.markers!, 2.5), label(`markerPaths ${o.id}`));
        if (s.points.length >= 3 && s.kind !== "arc" && hatches.length) {
          const hat = hatches[0]!.hatch!;
          same(10, [hat, o.fillMap ?? null, [s.points], 1, null], () => hatchStrokes(hat, o.fillMap, [s.points], 1), label(`hatchStrokes ${o.id}`));
        }
        if (s.points.length && hatches.length) {
          const hat = hatches[0]!.hatch!;
          const b = shapeBounds(s);
          if (b) same(9, [hat, o.fillMap ?? null, b, 1], () => hatchFamilies(hat, o.fillMap, b, 1), label(`hatchFamilies ${o.id}`));
        }
      }
      if (o.attrs) {
        const a = o.attrs;
        same(6, [a], () => drawsPen(a), label(`drawsPen ${o.id}`));
        same(7, [a.fillPattern], () => fillPatternBits(a.fillPattern), label(`fillPatternBits ${o.id}`));
        const bitsOf = fillPatternBits(a.fillPattern);
        if (bitsOf) {
          const fore = doc.color(a.fillFore), back = doc.color(a.fillBack);
          same(8, [fore, back, bitsOf], () => mixByBits(fore, back, bitsOf), label(`mixByBits ${o.id}`));
        }
      }
      if (o.shadow) same(15, [o.shadow, 2.5], () => shadowOffset(o.shadow!, 2.5), label(`shadowOffset ${o.id}`));
      if (o.planLines || o.planPlace) {
        const planned = { planLines: o.planLines, planPlace: o.planPlace };
        same(16, [planned], () => placedPlanLines(planned), label(`placedPlanLines ${o.id}`));
      }
    }
  }
}

// ---- timings ------------------------------------------------------------------------------------------------------

function timed(label: string, op: number, input: unknown[], ts: () => unknown): void {
  const t1 = performance.now();
  ts();
  const tsMs = performance.now() - t1;
  const t2 = performance.now();
  wasm.strict(op, input);
  const wasmMs = performance.now() - t2;
  console.log(`time ${label}: TypeScript ${tsMs.toFixed(1)} ms, vwx.wasm ${wasmMs.toFixed(1)} ms`);
}

{
  // a big made-up hatch: 6 families over a 400-point ring of 20,000 × 20,000 units
  const r = new Rng(7007);
  const ring: Pt[] = Array.from({ length: 400 }, (_, i) => ({ x: Math.cos((i / 400) * 2 * Math.PI) * 10000, y: Math.sin((i / 400) * 2 * Math.PI) * 10000 }));
  const hat: HatchFill = { lines: Array.from({ length: 6 }, (_, i) => ({ base: { x: 0, y: 0 }, period: { x: 0 + r.range(0, 1), y: 1 }, offset: { x: 0, y: 40 + i * 3 }, dash: i % 2 ? 0.5 : 1, color: i, weight: 1 })), page: false, background: 0 };
  timed("hatchStrokes, 6 families across a 400-point ring (50,000 segments at most)", 10, [hat, null, [ring], 1, null], () => hatchStrokes(hat, undefined, [ring], 1));
  const s: Shape = { kind: "text", points: [], closed: false, bbox: { x0: 0, y0: 0, x1: 100, y1: 10 }, text: "a\nb\nc", anchor: { x: 1, y: 2 }, textSize: 3, textAngle: 15, hAlign: 2, vAlign: 3 };
  timed("textBaselines, one text", 12, [s], () => textBaselines(s));
}
if (largest) {
  const doc = openVwx(largest.bytes, largest.file.split("/").pop()).doc;
  const all: Shape[] = [];
  for (const layer of doc.layers()) for (const o of doc.objects(layer.id)) if (o.shape) all.push(o.shape);
  const t1 = performance.now();
  all.map((s) => shapeBounds(s));
  const tsMs = performance.now() - t1;
  const t2 = performance.now();
  for (const s of all) wasm.strict(21, [s]);
  const wasmMs = performance.now() - t2;
  console.log(`time shapes of the largest sample (${largest.file.split("/").pop()}, ${all.length} shapes): TypeScript shapeBounds ${tsMs.toFixed(1)} ms, vwx.wasm shape round trip ${wasmMs.toFixed(1)} ms`);
}

// ---- report --------------------------------------------------------------------------------------------------------

if (!wasm.inUse()) fail("vwx.wasm did not load");
for (const line of shown) console.log(`FAIL ${line}`);
const handedTotal = [...handed.values()].reduce((a, b) => a + b, 0);
console.log(`${compared.toLocaleString("en")} comparisons over ${samplesRead} of ${files.length} samples (${objectsSeen.toLocaleString("en")} objects); ${handedTotal} handed to the TypeScript (${[...handed].map(([op, n]) => `op ${op}: ${n}`).join(", ") || "none"})`);
console.log(`${failures === 0 ? "ok  " : "FAIL"} vwx's drawing helpers agree with vwx.wasm to the bit: ${failures} difference(s) in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (failures) process.exit(1);
