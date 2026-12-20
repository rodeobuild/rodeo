// svg.wasm's SVG writer (operation 30, write.rs) against the TypeScript's svgFromGather, to the bit: the parts of the
// text, compared with `differ` (on a mismatch, the first differing part). Three sources, all read through the same
// gatherSvg the editor's writer uses:
//   1. every SVG_STRIDE-th public Vectorworks sample (default 3; under ~/Desktop/openvwx-scratch/version-samples/vwx,
//      recursively), each with its design layers and with all of them;
//   2. blank drawings with seeded made-up objects (rects, lines, polygons, polylines with hidden edges, arcs, texts
//      with XML specials, pictures PNG and JPEG and unknown) through openVwx's own addObjects;
//   3. seeded made-up gathers that reach every branch the writer takes: hatches (page, mapped, unmapped), gradients
//      (linear, radial, uneven midpoints), shadows (shared and separate), clips with and without outlines, style
//      overrides, dash styles (odd lists, zero lists), markers, holes, fades, wireframes, non-finite numbers.
//   4. the writer's small pieces on their own (num, xmlEscape, sanitizeId, uniqueId, dashPattern, dashedSvg, pathData,
//      visiblePathData) on seeded made-up input, operations 31 to 37 of svg.wasm.
// Gathers the TypeScript throws on are handed to it: the module must hand them over too (counted, not compared).
// A gathered string with a lone surrogate cannot go to the module (wasm.strict throws); those are counted, not compared.
// A trap or any difference fails. Run from web/:
//   npx tsx packages/svg/src/svgWriteWasm.check.ts
// Environment: SVG_SAMPLES (folder), SVG_STRIDE (default 3), SVG_CASES (made-up gathers, default 400), SVG_DOCS (made-up
// drawings, default 25).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { Attributes, DropShadow, GradientStop, NewShape, Pt } from "@rodeo.build/vwx/types";
import { parseSvg } from "./index.ts";
import { wasm } from "./wasm.ts";
import {
  dashedSvg,
  dashPattern,
  designShown,
  gatherSvg,
  num,
  pathData,
  sanitizeId,
  svgFromGather,
  type SvgGather,
  uniqueId,
  visiblePathData,
  xmlEscape,
} from "./write.ts";

await wasm.use(readFileSync(new URL("../svg.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("svg.wasm did not start");

const t0 = performance.now();
let compared = 0;
let handed = 0;
let thrown = 0;
let failures = 0;

/** Waits for a module the last call trapped in to be started again (a trapped instance is spent). */
async function settle(): Promise<void> {
  for (let i = 0; i < 1000 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 10));
}

/** The module's parts for a gather, or null when the gather holds a lone surrogate (handed to the TypeScript). */
function viaModule(g: SvgGather): string[] | null {
  try {
    return wasm.strict(30, g) as string[];
  } catch (e) {
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) return null;
    throw e;
  }
}

/**
 * Compares the module's parts with svgFromGather's for one gather. Where the TypeScript throws on the gather, the module
 * must hand the gather over (so the TypeScript throws there too); a module that writes a file instead is a failure.
 */
async function compare(label: string, g: SvgGather, readBack = false): Promise<void> {
  let want: string[] | null = null;
  let wantError: string | null = null;
  try {
    want = svgFromGather(g);
  } catch (e) {
    wantError = (e as Error).message;
  }
  let got: string[] | null;
  try {
    got = viaModule(g);
  } catch (e) {
    await settle();
    failures++;
    console.log(`FAIL ${label}: the module threw (${(e as Error).message})`);
    return;
  }
  if (wantError !== null) {
    if (got === null) thrown++;
    else {
      failures++;
      console.log(`FAIL ${label}: the TypeScript throws (${wantError}) but the module wrote the file`);
    }
    return;
  }
  if (got === null) {
    handed++;
    return;
  }
  compared++;
  const d = differ(want, got);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d.slice(0, 400)}`);
    return;
  }
  if (readBack) {
    // the package's own reader on both texts: the same drawing, read back (the texts are equal, so this is a formality)
    const d2 = differ(parseSvg(want!.join("")), parseSvg(got.join("")));
    if (d2) {
      failures++;
      console.log(`FAIL ${label}: read back differently: ${d2.slice(0, 400)}`);
    }
  }
}

// ---- seeded made-up data ------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Coordinates are drawing-sized (millimetres, a few hundred metres at most): a dash runs along a line one dash at a time,
// so an infinite or astronomical coordinate, or a dash a sliver of a unit long, would run the TypeScript and the module
// for minutes on a made-up line no drawing holds. Non-finite values go only in fields the writer reads once.
const COORDS = [0, -0, 1, -1, 0.5, 2.25, 10, -37.125, 100, 250.875, -499.5, 1e-7, -0.0004];
const NAMES = ["plain", "a&b<c>\"d'e", "é ü 日本", "x".repeat(300), "", "  ", "tab\there", "emoji 😀", "\u0001ctl\u0008", "￾￿", "1st layer/x"];
const TEXTS = ["Hello", "a & b <c> \"q\" 'x'", "line1\r\nline2\rline3\nline4", "", "日本語 é", "trailing\n", "\t\u0002"];
const FONTS = ["Helvetica", "O'Brien Sans", "", "Times & Co", "Arial Narrow"];
const COLOURS = ["#ff0000", "#00ff00", "#0000ff", "#123456", "#ABCDEF", "rgb(1,2,3)", "red", "", "#000000"];

/** The gather's shared tables, made for one seed: palette, dashes, hatches, gradients, shadows and fonts. */
function tables(r: () => number) {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const num = (): number => (r() < 0.8 ? Math.round(r() * 200 - 60) / 4 : pick(COORDS));
  const colours = Array.from({ length: 10 }, (_, i) => ({ index: i + 1, css: pick(COLOURS) }));
  if (r() < 0.2) colours.push({ index: 1, css: "#ffffff" }); // a duplicate index: the later one wins, as Map does
  const lineTypes = [
    { style: -1, dashes: [5, 2] },
    { style: -2, dashes: [3] },
    { style: -3, dashes: [] },
    { style: -4, dashes: [0, 0] },
    { style: -5, dashes: [1.5, 0.5, 2] },
    { style: -6, dashes: [0.25, 0] },
  ];
  const hatches = [1, 2, 3].map((index) => ({
    index,
    hatch: {
      lines: Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({
        base: { x: num(), y: num() },
        period: { x: 2 + Math.floor(r() * 9), y: r() < 0.5 ? 0 : 1 + Math.floor(r() * 5) },
        offset: { x: num(), y: 1 + Math.floor(r() * 6) },
        dash: r() < 0.5 ? 1 : 0.5,
        color: 1 + Math.floor(r() * 9),
        weight: pick([0, 1, 4, 20]),
      })),
      page: r() < 0.4,
      background: 1 + Math.floor(r() * 9),
    },
  }));
  const stopsList = [1, 2].map((index) => ({
    index,
    stops: (r() < 0.5
      ? [{ at: 0, color: pick(COLOURS), opacity: 1, midpoint: 0.5 }, { at: 1, color: pick(COLOURS), opacity: 0.5, midpoint: 0.5 }]
      : [
          { at: 1, color: pick(COLOURS), opacity: 1, midpoint: pick([0.25, 0.9]) },
          { at: 0, color: pick(COLOURS), opacity: pick([1, 0.5]), midpoint: pick([0.5, 0.001, 0.999]) },
          { at: 0.5, color: pick(COLOURS), opacity: 0, midpoint: 0.5 },
        ]) as GradientStop[],
  }));
  const shadows: DropShadow[] = [0, 1, 2].map(() => ({
    blur: pick([0, 0.5, 3]),
    offset: pick([0, 2, 5]),
    angle: pick([0, 45, 90, 200]),
    color: 1 + Math.floor(r() * 9),
    opacity: pick([50, 100, 25]),
  }));
  return { colours, lineTypes, hatches, stopsList, shadows, fonts: [...FONTS] };
}

/** One made-up entry (SvgEntry's keys as gatherSvg writes them). */
function entry(r: () => number, t: ReturnType<typeof tables>) {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const p = (): Pt => ({ x: pick(COORDS) * (r() < 0.5 ? 1 : 0.3), y: pick(COORDS) * (r() < 0.5 ? 1 : 0.3) });
  const bbox = { x0: -5, y0: -5, x1: 20 + Math.floor(r() * 60), y1: 15 + Math.floor(r() * 60) };
  const kindRoll = r();
  let shape: Record<string, unknown>;
  if (kindRoll < 0.12) shape = { kind: "line", points: [p(), p()], closed: false, bbox };
  else if (kindRoll < 0.24) shape = { kind: "rect", points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }], closed: true, bbox };
  else if (kindRoll < 0.34) shape = { kind: "polygon", points: Array.from({ length: 1 + Math.floor(r() * 5) }, p), closed: r() < 0.7, bbox };
  else if (kindRoll < 0.46) {
    const n = 2 + Math.floor(r() * 4);
    shape = { kind: "polyline", points: Array.from({ length: n }, p), closed: r() < 0.4, hidden: r() < 0.4 ? [0, Math.floor(r() * n)] : undefined, bbox };
  } else if (kindRoll < 0.56) {
    shape = {
      kind: "arc",
      center: p(),
      rx: pick([5, 10, -8, 0, NaN]),
      ry: pick([5, 3, -4, 10]),
      startAngle: pick([0, 30, -90, 200]),
      sweepAngle: pick([360, -360, 90, 270, 0, 180, -120, 720, 45]),
      bbox,
    };
  } else if (kindRoll < 0.72) {
    const text = pick(TEXTS);
    shape = {
      kind: "text",
      text,
      lines: text.split(/\r\n|\r|\n/),
      anchor: p(),
      textSize: pick([2, 3.5, 10]),
      textAngle: pick([0, 30, -45, NaN]),
      hAlign: pick([1, 2, 3]),
      vAlign: pick([1, 2, 3]),
      fontIndex: pick([0, 1, 2, 3, 9, undefined]),
      bold: r() < 0.3,
      italic: r() < 0.3,
      underline: r() < 0.2,
      bbox,
    };
  } else if (kindRoll < 0.84) {
    const jpeg = r() < 0.4;
    const bytes = jpeg ? [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3] : r() < 0.7 ? [0x89, 0x50, 0x4e, 0x47, 9, 9] : [7, 7];
    shape = { kind: "image", image: new Uint8Array(bytes), imageMime: r() < 0.6 ? (jpeg ? "image/jpeg" : "image/png") : undefined, bbox };
  } else if (kindRoll < 0.9) shape = { kind: "locus", at: p(), bbox };
  else shape = { kind: "rect", points: [{ x: 1, y: 1 }, { x: 9, y: 1 }], closed: r() < 0.5, bbox };
  const attrs =
    r() < 0.12
      ? null
      : ({
          lineStyle: pick([2, 0, -1, -2, -3, -4, -6, 5]),
          lineWeight: pick([0, 1, 5, 40, 250, NaN]),
          fillPattern: pick([0, 1, 2, 35, 7, -1, -2, -3, -9]),
          fillFore: pick([1, 2, 3, 99]),
          fillBack: pick([1, 4, 5, 8]),
          penFore: pick([1, 2, 3, 77]),
          penOpacity: pick([100, 50, 0, 150]),
          fillOpacity: pick([100, 50, 0, -5]),
        } as unknown as Attributes);
  const style = r() < 0.5 ? undefined : { fillPattern: pick([undefined, 0, 1, -2]), fillBack: pick([undefined, "#00ff00", ""]), pen: pick([undefined, "#ff00ff"]), lineStyle: pick([undefined, -1, 2]) };
  const fillMap = r() < 0.5 ? undefined : { origin: p(), u: p(), v: p(), shape: pick([1, 2]) };
  const scaleValue = pick([1, 0.02, 50, 0.5]);
  // an index the shadows list does not have (or not a whole number) casts no shadow, as shadows[i] is undefined there
  const shadowIndex = r() < 0.4 ? undefined : r() < 0.05 ? pick([-1, 3, 0.5]) : Math.floor(r() * t.shadows.length);
  return {
    classIndex: Math.floor(r() * 4),
    className: pick(["Walls", "Doors & Windows", "", "Class é"]),
    classGrayed: r() < 0.2,
    shape,
    scale: scaleValue,
    lineStyle: r() < 0.6 ? pick([2, 0, -1, -2, -3, -4, -5, -6]) : undefined,
    attrs,
    wireframe: r() < 0.1,
    style,
    hole: r() < 0.1,
    nested: r() < 0.2,
    holes: r() < 0.2 ? [[p(), p(), p()]] : [],
    fillMap,
    hatchMap: fillMap && r() < 0.5 ? fillMap : undefined,
    patternScale: r() < 0.3 ? pick([1, 2, 0.5]) : undefined,
    markers:
      r() < 0.3
        ? {
            start: r() < 0.5 ? { style: pick(["arrow", "dot", "slash", "bogus"]), size: pick([1, 3, 0]), angle: pick([0, 30]), width: pick([1, 0.5]) } : undefined,
            end: r() < 0.5 ? { style: pick(["arrow", "dot", "slash"]), size: 2, angle: pick([0, 90, -45]), width: 1 } : undefined,
          }
        : undefined,
    clip: r() < 0.2 ? { x0: -10, y0: -10, x1: 25, y1: 30, outline: r() < 0.5 ? [p(), p(), p(), p()] : undefined } : undefined,
    shadow: shadowIndex,
    fade: r() < 0.15,
    own: r() < 0.6,
  };
}

/** A made-up gather: a few layers of made-up entries over the tables above. */
function gather(seed: number): SvgGather {
  const r = rng(seed);
  const t = tables(r);
  const layers = Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({
    name: NAMES[Math.floor(r() * NAMES.length)],
    title: r() < 0.5 ? "" : NAMES[Math.floor(r() * NAMES.length)],
    entries: Array.from({ length: Math.floor(r() * 45) }, () => entry(r, t)),
  }));
  return {
    layers,
    shadows: t.shadows,
    colors: t.colours,
    lineTypes: t.lineTypes,
    fonts: t.fonts,
    hatches: t.hatches,
    stops: t.stopsList,
  } as unknown as SvgGather;
}

// ---- 1. the public samples -----------------------------------------------------------------------------------------

const sampleDir = process.env.SVG_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.SVG_STRIDE ?? 3));
const cases = Math.max(0, Number(process.env.SVG_CASES ?? 400));
const docs = Math.max(0, Number(process.env.SVG_DOCS ?? 25));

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
let largest: { file: string; size: number; g: SvgGather } | null = null;
let samples = 0;
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(file));
  const name = file.split("/").pop() ?? file;
  let doc;
  try {
    doc = openVwx(bytes, name).doc;
  } catch {
    continue; // it does not open: the reader's own check covers that
  }
  samples++;
  const all = doc.layers().map((l) => l.id);
  for (const ids of [designShown(doc), all]) {
    const g = gatherSvg(doc, ids);
    await compare(`${name} [${ids.length} layers]`, g, true);
    if (!largest || bytes.length > largest.size) largest = { file, size: bytes.length, g };
  }
}
console.log(`samples: ${samples} of ${files.length} opened, ${compared} compared so far, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// ---- 2. blank drawings with made-up objects ----------------------------------------------------------------------

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

for (let d = 0; d < docs; d++) {
  const r = rng(1000 + d);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const s = openVwx(blankDrawing("mm"), `made-up-${d}.vwx`);
  const layer = s.doc.layers()[0].id;
  const shapes: NewShape[] = [];
  const attrs: Partial<Attributes>[] = [];
  for (let i = 0; i < 30; i++) {
    const x = Math.floor(r() * 300) - 50;
    const y = Math.floor(r() * 300) - 50;
    const k = Math.floor(r() * 9);
    if (k === 0) shapes.push({ kind: "rect", x0: x, y0: y, x1: x + 40, y1: y + 25 });
    else if (k === 1) shapes.push({ kind: "line", a: { x, y }, b: { x: x + 60, y: y + 7 } });
    else if (k === 2) shapes.push({ kind: "polygon", points: [{ x, y }, { x: x + 30, y }, { x: x + 15, y: y + 25 }], closed: true });
    else if (k === 3) shapes.push({ kind: "polyline", points: [{ x, y }, { x: x + 30, y: y + 20 }, { x: x + 50, y }], closed: r() < 0.5, hidden: [1] });
    else if (k === 4) shapes.push({ kind: "arc", center: { x, y }, radius: 20, startAngle: pick([0, 45]), sweepAngle: pick([360, 90, 200]) });
    else if (k === 5)
      shapes.push({ kind: "text", at: { x, y }, text: pick(TEXTS.filter((t) => t !== "")), height: 6 + Math.floor(r() * 10), hAlign: pick([1, 2, 3]), angle: pick([0, 25]) });
    else if (k === 6) shapes.push({ kind: "image", x0: x, y0: y, x1: x + 30, y1: y + 20, bytes: r() < 0.5 ? PNG : JPEG, mime: r() < 0.5 ? "image/png" : "image/jpeg", width: 2, height: 2 });
    else shapes.push({ kind: "roundrect", x0: x, y0: y, x1: x + 30, y1: y + 20, rx: 3, ry: 3 });
    attrs.push({
      fillPattern: pick([0, 1, 1, 35, 7]),
      fillFore: pick([257, 258]),
      fillBack: pick([256, 259]),
      fillOpacity: pick([100, 40]),
      penFore: 257,
      lineStyle: pick([2, 2, -1, -2]),
      lineWeight: pick([0, 1, 4, 12]),
    } as Partial<Attributes>);
  }
  try {
    s.addObjects(layer, shapes, undefined, attrs);
  } catch (e) {
    console.log(`skip made-up drawing ${d}: ${(e as Error).message}`);
    continue;
  }
  for (const ids of [designShown(s.doc), [layer]]) await compare(`made-up drawing ${d} [${ids.length}]`, gatherSvg(s.doc, ids), true);
}
console.log(`made-up drawings: ${docs} drawn, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// ---- 3. made-up gathers -------------------------------------------------------------------------------------------

for (let c = 0; c < cases; c++) await compare(`gather ${c}`, gather(7000 + c));
// the handful of cases the generator does not reach: a lone surrogate (handed to the TypeScript) and an empty drawing
const lone = gather(1);
lone.layers.push({ name: "bad\uD800", title: "", entries: [] } as never);
const handedBefore = handed;
await compare("lone surrogate in a layer name", lone);
if (handed === handedBefore) {
  failures++;
  console.log("FAIL a lone surrogate was not handed to the TypeScript");
}
await compare("empty", { layers: [], shadows: [], colors: [], lineTypes: [], fonts: [], hatches: [], stops: [] } as unknown as SvgGather);
// gathers the TypeScript throws on (a layer with no name, a layer with no entries list, no colours at all): the module
// must hand each over, so the TypeScript throws the same way; the count must match, or the cases test nothing
const brokenCases: SvgGather[] = [
  { ...gather(2), layers: [{ name: undefined, title: "", entries: [] }] } as unknown as SvgGather,
  { ...gather(3), layers: [{ name: "L", title: "", entries: undefined }] } as unknown as SvgGather,
  { ...gather(4), colors: undefined } as unknown as SvgGather,
];
const thrownBefore = thrown;
for (const [i, g] of brokenCases.entries()) await compare(`TypeScript throws, case ${i}`, g);
if (thrown - thrownBefore !== brokenCases.length) {
  failures++;
  console.log(`FAIL ${thrown - thrownBefore} of ${brokenCases.length} broken gathers made the TypeScript throw`);
}

console.log(
  `cases: ${compared} compared, ${handed} handed to the TypeScript (lone surrogates), ${thrown} where the TypeScript throws and the module hands over, ` +
    `${failures} failure(s), ${((performance.now() - t0) / 1000).toFixed(1)} s`,
);

// ---- 4. probes of the writer's small pieces, on made-up input ------------------------------------------------------

const probes = { n: 0, bad: 0 };
/** Compares one probe's module value with the TypeScript's, to the bit (the first difference is printed). */
function probe(label: string, want: unknown, op: number, input: unknown): void {
  probes.n++;
  const got = wasm.strict(op, input);
  const d = differ(want, got);
  if (d) {
    probes.bad++;
    failures++;
    console.log(`FAIL probe ${label}: ${d.slice(0, 300)}`);
  }
}

{
  const r = rng(555);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const SPECIAL = [NaN, Infinity, -Infinity, 1e21, 1e-7, -0, 0.0005, 0.0015, 2.5e-3, 123456789.1234, 0.1 + 0.2, -1e-300, 5e-324, 1.0005, 0.9995, 1.23456e21, -2.5, 0.125];
  for (let c = 0; c < 300; c++) {
    const xs = Array.from({ length: Math.floor(r() * 12) }, () => (r() < 0.2 ? pick(SPECIAL) : pick(COORDS) * (r() < 0.5 ? 1 : 1000) + (r() < 0.3 ? 0.0005 : 0)));
    probe(`num ${c}`, xs.map(num), 31, xs);
  }
  const STRINGS = [...NAMES, ...TEXTS, "", "a b", "日本", "😀x", "-_-", "clip", "&amp;", "￾", "\u0000", "x\u0007y", "ü", "10 %"];
  for (let c = 0; c < 300; c++) {
    const xs = Array.from({ length: Math.floor(r() * 8) }, () => pick(STRINGS));
    probe(`xmlEscape ${c}`, xs.map(xmlEscape), 32, xs);
    probe(`sanitizeId ${c}`, xs.map(sanitizeId), 33, xs);
  }
  const BASES = ["clip", "shadow", "layer", "a-2", "a", "layer-2", "clip-3", "", "x y"];
  for (let c = 0; c < 200; c++) {
    const xs = Array.from({ length: Math.floor(r() * 120) }, () => pick(BASES));
    const used = new Set<string>();
    probe(`uniqueId ${c}`, xs.map((b) => uniqueId(b, used)), 34, xs);
  }
  const STYLES = [-1, -2, -3, -4, -5, -6, 2, 0];
  for (let c = 0; c < 300; c++) {
    const lineTypes = STYLES.slice(0, 1 + Math.floor(r() * STYLES.length)).map((style) => ({
      style,
      dashes: Array.from({ length: Math.floor(r() * 5) }, () => pick([0, 0.25, 1, 1.5, 2, 5, -1, NaN])),
    }));
    const lineStyle = r() < 0.15 ? undefined : pick([...STYLES, -9, 1.5]);
    const scale = pick([1, 0.02, 50, 0.5, 0, NaN]);
    const want = dashPattern(lineStyle, new Map(lineTypes.map((t): [number, number[]] => [t.style, t.dashes])), scale);
    probe(`dash ${c}`, want, 35, { lineStyle, scale, dashes: lineTypes });
  }
  for (let c = 0; c < 300; c++) {
    const n = 1 + Math.floor(r() * 6);
    const points = Array.from({ length: n }, () => ({ x: pick(COORDS), y: pick(COORDS) }));
    const closed = r() < 0.5;
    const pattern = Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick([0.25, 0, 2, 5, 1.5]));
    if (!pattern.some((d) => d > 0)) pattern[0] = 1;
    const pen = { color: pick(COLOURS), width: pick([0.1, 0.35, 1]), opacity: pick([1, 0.5, 0]) };
    probe(`dashed ${c}`, dashedSvg(points, closed, pattern, pen), 36, { points, closed, pattern, pen });
  }
  // lines too long to cut into dashes (infinite, or more than MAX_DASH_CYCLES cycles) are drawn solid, on both sides,
  // and still end; a line just under the cap is cut
  {
    const pen = { color: "#000000", width: 0.35, opacity: 1 };
    const far: [string, { x: number; y: number }[], number[]][] = [
      ["infinite", [{ x: 0, y: 0 }, { x: Infinity, y: 0 }], [1, 1]],
      ["1e21 long", [{ x: 0, y: 0 }, { x: 1e21, y: 0 }], [2, 5]],
      ["NaN end", [{ x: 0, y: 0 }, { x: NaN, y: 3 }], [1, 1]],
      ["just over the cap", [{ x: 0, y: 0 }, { x: 2_000_001, y: 0 }], [1, 1]],
      ["just under the cap", [{ x: 0, y: 0 }, { x: 0, y: 1_999_999 }], [1, 1]],
    ];
    for (const [what, points, pattern] of far) {
      const t0 = performance.now();
      const want = dashedSvg(points, false, pattern, pen);
      probe(`dashed, ${what} (${(performance.now() - t0).toFixed(0)} ms)`, want, 36, { points, closed: false, pattern, pen });
    }
  }
  for (let c = 0; c < 300; c++) {
    const n = Math.floor(r() * 7);
    const points = Array.from({ length: n }, () => ({ x: pick(COORDS), y: pick(COORDS) }));
    const closed = r() < 0.5;
    if (r() < 0.5) probe(`pathData ${c}`, pathData(points, closed), 37, { points, closed });
    else {
      const hidden = Array.from({ length: Math.floor(r() * 4) }, () => pick([0, 1, 2, 3, 7]));
      probe(`visiblePathData ${c}`, visiblePathData(points, hidden, closed), 37, { points, closed, hidden });
    }
  }
  console.log(`probes: ${probes.n} compared, ${probes.bad} different`);
}

// ---- timings ------------------------------------------------------------------------------------------------------

/**
 * Warm runs, in milliseconds, of the TypeScript's pure step and of the module's (copy in and out included): the best of
 * three, or one run after a warm-up for a drawing too big to run three times.
 */
function timeBoth(label: string, g: SvgGather, runs = 3): void {
  const time = (f: () => unknown): number => {
    if (runs === 1) f(); // the warm-up
    let best = Infinity;
    for (let i = 0; i < runs; i++) {
      const a = performance.now();
      f();
      best = Math.min(best, performance.now() - a);
    }
    return best;
  };
  const tsMs = time(() => svgFromGather(g));
  const modMs = time(() => wasm.strict(30, g));
  console.log(`${label}: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms (warm, ${runs === 1 ? "one run" : `best of ${runs}`}, pure step only)`);
}

if (largest) timeBoth(`largest sample ${largest.file.split("/").pop()}`, largest.g);
// a drawing of 100,000 objects, the made-up objects above (hatched and dashed among the rest), one layer
{
  const r = rng(42);
  const t = tables(r);
  const big = {
    // most objects solid, a tenth hatched: a hatch is a line per period across the object, so hatching them all would
    // write gigabytes of lines and time the hatch rather than the writer
    layers: [
      {
        name: "big",
        title: "",
        entries: Array.from({ length: Math.max(1, Number(process.env.SVG_BIG ?? 100000)) }, () => {
          const e = entry(r, t);
          if (e.attrs && r() < 0.9) e.attrs = { ...e.attrs, fillPattern: [1, 2, 0][Math.floor(r() * 3)] } as Attributes;
          return e;
        }),
      },
    ],
    shadows: t.shadows,
    colors: t.colours,
    lineTypes: t.lineTypes,
    fonts: t.fonts,
    hatches: t.hatches,
    stops: t.stopsList,
  } as unknown as SvgGather;
  timeBoth(`made-up drawing of ${big.layers[0].entries.length} objects`, big, 1);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all svg writer (wasm) checks pass");
