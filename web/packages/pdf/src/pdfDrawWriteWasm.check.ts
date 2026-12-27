// Checks the PDF drawing's pure step in Rust (vwx/rust/src/pdf_write/write_draw.rs, operation 210, drawPagesTs) against write.ts's
// drawPagesTs, to the bit, and the whole file (writePdf, operation 202) on the module's pages against writePdfTs on the
// TypeScript's. Run from web/:
//   npx tsx packages/pdf/src/pdfDrawWriteWasm.check.ts
// Made-up drawings (seeded, plain data, every case the drawing branches on): every shape kind (paths, arcs of every
// sweep, text of every kind and face, pictures PNG and unknown), attributes with every fill pattern (solid, bitmap,
// hatch, gradient, see-through), every line style and dash, markers, drop shadows shared and apart, clipped viewports,
// holes, grayed items, empty layers, sheets with and without a page, views, NaN and huge coordinates, every Han choice
// and option, and a missing colour (the message must match). Then the Vectorworks samples under
// ~/Desktop/openvwx-scratch/version-samples/vwx (every PDF_DRAW_STRIDE-th file, default 3) with every layer, the design
// layers, every PDF version and both Han choices. A trap or a difference is a failure; a hand-off is counted (the
// TypeScript answers it). Timed warm, the largest sample and a 100,000-object drawing, both ways.

import { savedBefore2013 } from "@rodeo.build/vwx/container";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  drawPagesInput,
  drawPagesOutput,
  drawPdf,
  gatherDrawing,
  PDF_VERSIONS,
  writePdfData,
  writePdfTs,
  type DrawData,
  type DrawOptions,
  type PageSpec,
  type PaperMm,
  type PdfParts,
  type PdfVersion,
  PDF_DEFAULT,
} from "./write.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

let failures = 0;
let compared = 0;
let handed = 0;
const handedWhy = new Map<string, number>();
let errors = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

/** mulberry32: a seeded generator, so a failing case can be run again. */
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

/** A 1 x 1 PNG (a red pixel), and a 2 x 2 one with alpha. */
const PNG_RED = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
const PNG_ALPHA = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAAB2gOkBAAAAFUlEQVR4nGNgYPj/n4GBgYHhPwMDA8N/AA0IAgFQk1C4AAAAAElFTkSuQmCC", "base64"));

const COLOURS = ["#ff0000", "#00ff00", "#0000ff", "#000000", "#ffffff", "#123456", "#ABCDEF", "red", "#12345", "#zzzzzz", "#00000080"];
const FONTS = ["Arial", "Arial Narrow", "Helvetica Condensed", "Times", "Gill Sans Compressed", "Verdana"];
const TEXTS = ["Plan", "", "Café – é", "Привет", "Ωμέγα", "日本語 テキスト", "emoji 😀", "tab\tx", "line one\nline two", "\u0007bell", "%%1%% (x) \\", "A".repeat(120)];

/** Made-up drawing data and specs, from a seed: plain objects, as the drawing's gathering gives them. */
function madeUp(seed: number): { data: DrawData; specs: PageSpec[]; paper: PaperMm | undefined; options: DrawOptions; han: "JP" | "CN" } {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const chance = (p: number): boolean => r() < p;
  const num = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const pt = (): { x: number; y: number } => ({ x: num(-300, 300), y: num(-300, 300) });
  const box = (): { x0: number; y0: number; x1: number; y1: number } => {
    const a = pt();
    const b = pt();
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  };

  // the palette: indices 0 to 11, most in use; sometimes one is left out, so the gathering's gap throws the same message
  const colors = new Map<number, string>();
  for (let i = 0; i < 12; i++) colors.set(i, pick(COLOURS));
  if (chance(0.04)) colors.delete(Math.floor(r() * 12));
  const hatchGround = 10;
  const hatchPage = 11;
  const gradient = 12;
  const hatches = [
    [10, { lines: [{ base: { x: 0, y: 0 }, period: { x: 0, y: 4 }, offset: { x: 1, y: 0 }, dash: 1, color: 1, weight: 0.5 }, { base: pt(), period: { x: 3, y: 3 }, offset: { x: 0, y: 1 }, dash: 0.5, color: 2, weight: 0 }], page: false, background: 4 }],
    [11, { lines: [{ base: { x: 0, y: 0 }, period: { x: 6, y: 0 }, offset: { x: 0, y: 2 }, dash: 0.4, color: 0, weight: 1 }], page: true, background: 3 }],
  ] as [number, unknown][];
  const stops = Array.from({ length: Math.floor(r() * 5) }, (_, k) => ({ at: k === 0 ? 0 : num(-0.2, 1.2), color: pick(COLOURS), opacity: 1, midpoint: pick([0.5, 0.3, 0.9, 0.0001]) }));
  const data: DrawData = {
    colors,
    fonts: FONTS,
    lineTypes: [
      { style: -1, name: "dash", dashes: [0.1, 0.05] },
      { style: -2, name: "odd", dashes: [0.2] },
      { style: -3, name: "none", dashes: [] },
      { style: -4, name: "zero", dashes: [0, 0] },
      { style: -5, name: "bad", dashes: [1, Number.NaN, 3] },
    ],
    hatchGrounds: [
      [hatchGround, 4],
      [hatchPage, 3],
    ],
    hatches: hatches as DrawData["hatches"],
    gradients: [[gradient, stops]] as unknown as DrawData["gradients"],
    groups: [],
  };
  const layerIds = ["L1", "L2", "L3", "L4", "layer é"];
  data.groups = layerIds.map((id, order) => ({ id, key: `L${order + 1}`, name: pick(["Walls", "Dims", "Café", "", "q(x)"]), order }));

  const shadowPool = [0, 1, 2].map((k) => ({ blur: pick([0, 0.5, 2]), offset: pick([0, 1, 4]), angle: k * 90, color: pick([0, 1, 5]), opacity: pick([0, 30, 100, 150]) }));

  const attrs = (): Record<string, unknown> | null => {
    if (chance(0.06)) return null;
    const a: Record<string, unknown> = {
      lineStyle: pick([0, 2, -1, -2, -3, -4, -5, -9]),
      lineWeight: pick([0, 0.1, 3, 50, Number.NaN]),
      fillPattern: pick([0, 1, 2, 35, -10, -11, -12, -99, 0.5]),
      fillFore: pick([0, 1, 2, 5]),
      fillBack: pick([0, 3, 4, 7]),
      penFore: pick([0, 1, 2, 3, 6]),
    };
    if (chance(0.3)) a.penOpacity = pick([undefined, 0, 50, 100, 150, Number.NaN]);
    if (chance(0.3)) a.fillOpacity = pick([undefined, 0, 50, 100, 150]);
    return a;
  };
  const geom = (): Record<string, unknown> => {
    const k = pick(["path", "path", "arc", "text", "image", "image"]);
    if (k === "path") {
      const n = Math.floor(r() * 6);
      return { kind: "path", pts: Array.from({ length: n }, pt), closed: chance(0.5), fills: chance(0.5) };
    }
    if (k === "arc") {
      return {
        kind: "arc",
        c: pt(),
        rx: pick([1, 20, 0, -5, Number.NaN, 1e9]),
        ry: pick([1, 3, 0, -2]),
        a0: pick([0, 45, -90, 720.5]),
        sweep: pick([90, -90, 360, -360, 450, 0, 180.5, Number.NaN, 33]),
        closed: chance(0.5),
      };
    }
    if (k === "text") {
      const lines = Array.from({ length: Math.floor(r() * 4) }, () => ({ x: num(-200, 200), y: num(-200, 200), text: pick(TEXTS) }));
      return {
        kind: "text",
        lines,
        size: pick([0.5, 2, 5, 0, 1e-6]),
        angle: pick([0, 30, -90, 180]),
        hAlign: pick([1, 2, 3]),
        fontIndex: pick([undefined, 0, 1, 2, 9, -1, 1.5]),
        bold: chance(0.3),
        italic: chance(0.3),
        underline: chance(0.2),
      };
    }
    const bytes = pick([PNG_RED, PNG_ALPHA, Uint8Array.from([0xff, 0xd8, 0x00]), Uint8Array.from([1, 2, 3, 4]), PNG_RED]);
    return { kind: "image", box: box(), bytes, ref: 0 };
  };
  const shadows = shadowPool.map((s) => ({ ...s }));
  const marker = (): Record<string, unknown> => {
    const k = pick(["polygon", "circle", "segment"]);
    if (k === "polygon") return { kind: "polygon", points: Array.from({ length: 3 }, pt) };
    if (k === "circle") return { kind: "circle", center: pt(), r: pick([1, 3, 0]) };
    return { kind: "segment", a: pt(), b: pt() };
  };
  const item = (layer: string): Record<string, unknown> => {
    const it: Record<string, unknown> = { geom: geom(), attrs: attrs(), grayed: chance(0.15), layer };
    if (chance(0.2)) it.clip = { ...box(), ...(chance(0.4) ? { outline: Array.from({ length: pick([2, 3, 5]) }, pt) } : {}) };
    if (chance(0.15)) it.style = { ...(chance(0.7) ? { pen: pick(COLOURS) } : {}), ...(chance(0.6) ? { fillBack: pick([...COLOURS, ""]) } : {}), ...(chance(0.3) ? { fillFore: pick(COLOURS) } : {}) };
    if (chance(0.12)) it.markers = Array.from({ length: 1 + Math.floor(r() * 3) }, marker);
    if (chance(0.2)) it.shadow = { ...pick(shadows), ...{} };
    if (chance(0.05)) it.hole = true;
    if (chance(0.05)) it.holes = Array.from({ length: Math.floor(r() * 3) }, () => ({ kind: "path", pts: Array.from({ length: 3 }, pt), closed: true, fills: true }));
    if (chance(0.06)) it.textFill = Array.from({ length: 4 }, pt);
    if (chance(0.2)) it.fillMap = { origin: pt(), u: pt(), v: pt(), shape: pick([1, 2]) };
    if (chance(0.5)) it.scales = { page: pick([1, 0.5, 2]), pattern: pick([1, 3, 0]) };
    return it;
  };
  const specs: PageSpec[] = [];
  const nLayers = 1 + Math.floor(r() * 4);
  for (let k = 0; k < nLayers; k++) {
    const id = layerIds[k % layerIds.length]!;
    const design = chance(0.7);
    const layer = design
      ? { id, name: "L", title: "", kind: "design", scale: pick([50, 100, 0, Number.NaN, 1]), visibility: "visible" }
      : { id, name: "A-101", title: "Plan", kind: "sheet", scale: 50, visibility: "visible", ...(chance(0.7) ? { page: pick([{ width: 210, height: 297 }, { width: 420, height: 297 }, { width: 0, height: 0 }]) } : {}) };
    const items = Array.from({ length: Math.floor(r() * 14) }, () => item(id));
    specs.push({ kind: "layer", layer, items, box: chance(0.1) ? null : box() } as unknown as PageSpec);
  }
  for (let k = 0; k < Math.floor(r() * 3); k++) {
    const items = Array.from({ length: Math.floor(r() * 8) }, () => item(layerIds[Math.floor(r() * layerIds.length)]!));
    specs.push({ kind: "view", box: chance(0.2) ? { x0: 0, y0: 0, x1: 0, y1: 5 } : box(), scale: pick([1, 50, 0, Number.NaN, 200]), items } as unknown as PageSpec);
  }
  const paper = pick<PaperMm | undefined>([undefined, undefined, { width: 210, height: 297 }, { width: 279.4, height: 431.8 }, { width: 0, height: 1 }]);
  const options: DrawOptions = { shadows: chance(0.7), shadingsOk: chance(0.8), optionalContent: chance(0.7) };
  return { data, specs, paper, options, han: chance(0.2) ? "CN" : "JP" };
}

/** Compares the module's pure step with drawPagesTs for one drawing; a gap or a throw must give the same message. */
function sameDrawing(label: string, d: { data: DrawData; specs: PageSpec[]; paper: PaperMm | undefined; options: DrawOptions; han: "JP" | "CN" }): unknown {
  compared++;
  let want: unknown = undefined;
  let wantError: string | null = null;
  try {
    want = drawPagesOutput(d.data, d.specs, d.paper, d.options, d.han);
  } catch (e) {
    wantError = (e as Error).message;
  }
  const input = drawPagesInput(d.data, d.specs, d.paper, d.options, d.han);
  let got: unknown = undefined;
  let gotError: string | null = null;
  try {
    got = wasm.strict(210, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript || /unpaired surrogate/.test((e as Error).message)) {
      handed++;
      // each hand-over names the field that took it (the caller's file and line, from util::handed)
      const why = (e as Error).message;
      handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
      return undefined;
    }
    gotError = (e as Error).message;
  }
  if (wantError !== null || gotError !== null) {
    errors++;
    if (wantError !== gotError) fail(`${label}: error ${JSON.stringify(gotError)} is not ${JSON.stringify(wantError)}`);
    return undefined;
  }
  const diff = differ(want, got, "draw");
  if (diff) fail(`${label}: ${diff}`);
  return got;
}

// ---- made-up drawings ------------------------------------------------------------------------------------------

const MADE_UP = Math.max(1, Number(process.env.PDF_DRAW_CASES ?? 1500));
let before = failures;
for (let seed = 1; seed <= MADE_UP; seed++) sameDrawing(`made-up ${seed}`, madeUp(seed));
console.log(`${failures === before ? "ok  " : "FAIL"} ${MADE_UP} made-up drawings: drawPagesTs the same with the module (${handed} handed over so far, ${errors} with a message)`);
for (const [why, n] of [...handedWhy].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  handed ${n}x: ${why}`);

// ---- malformed input: wrong-type values anywhere in what the module is given (drawPagesInput's output, changed after
// it is made). The module must not trap (unreachable, an out-of-bounds read, a stack overflow): a trap breaks the
// module for every later call. It answers, hands over, or refuses; the TypeScript is not asked, as the input is not
// one the drawing makes.
/** Every slot of a plain value (an object's key or an array's index) as [container, key], depth first. */
function slots(v: unknown, out: [any, string][]): [any, string][] {
  if (v === null || typeof v !== "object" || v instanceof Map || ArrayBuffer.isView(v)) return out;
  for (const k of Object.keys(v as object)) {
    out.push([v, k]);
    slots((v as any)[k], out);
  }
  return out;
}
const WRONG: unknown[] = [5, -1, 0.5, "x", "", null, undefined, true, false, [], [1, 2], [[1, "a"]], [1, 2, 3, 4], {}, { x: 1 }, [{ x: 1 }], NaN, Infinity];
const MALFORMED = Math.max(0, Number(process.env.PDF_DRAW_MALFORMED ?? 400));
before = failures;
// the cases that trapped before: a number where a shadow, a fill mapping or a hatch's line list is an object
for (const extra of [{ shadow: 5 }, { fillMap: 5 }, { fillMap: { origin: 1, u: { x: 0, y: 0 }, v: { x: 0, y: 0 }, shape: 1 } }, { fillMap: null, shadow: "x" }]) {
  const d = madeUp(1);
  const input = drawPagesInput(d.data, d.specs, d.paper, d.options, d.han) as Record<string, any>;
  input.specs.push({ kind: "view", box: { x0: 0, y0: 0, x1: 1, y1: 1 }, scale: 1, items: [{ geom: { kind: "path", pts: [{ x: 0, y: 0 }, { x: 5, y: 5 }], closed: true, fills: true }, attrs: { lineStyle: 0, lineWeight: 1, fillPattern: 0, fillFore: 0, fillBack: 0, penFore: 0 }, grayed: false, layer: "L1", clip: null, style: null, markers: null, shadow: null, hole: false, holes: null, textFill: null, fillMap: null, scales: null, ...extra }] });
  try {
    wasm.strict(210, input);
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) fail(`${JSON.stringify(extra)}: the module trapped (${(e as Error).message})`);
  }
}
let malformed = 0;
let malformedHanded = 0;
let malformedRefused = 0;
let malformedValues = 0;
for (let seed = 1; seed <= MALFORMED; seed++) {
  const r = rng(seed * 7919 + 17);
  const d = madeUp(seed);
  const input = drawPagesInput(d.data, d.specs, d.paper, d.options, d.han) as Record<string, any>;
  const sl = slots(input, []);
  const changes = 1 + Math.floor(r() * 3);
  for (let k = 0; k < changes; k++) {
    const [box, key] = sl[Math.floor(r() * sl.length)]!;
    box[key] = WRONG[Math.floor(r() * WRONG.length)];
  }
  malformed++;
  try {
    wasm.strict(210, input);
    malformedValues++;
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) fail(`malformed ${seed}: the module trapped (${(e as Error).message})`);
    else if (e instanceof HandedToTypeScript) malformedHanded++;
    else malformedRefused++;
  }
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${malformed} malformed inputs: ${malformedValues} answered, ${malformedHanded} handed over, ${malformedRefused} refused, none trapped`);

// ---- the Vectorworks samples -----------------------------------------------------------------------------------

const SAMPLES = join(process.env.HOME ?? "/Users/cal", "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.PDF_DRAW_STRIDE ?? 3));
function vwxFiles(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) vwxFiles(p, out);
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (name.endsWith(".vwx") && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}
let files: string[] = [];
try {
  files = vwxFiles(SAMPLES, []);
} catch {
  console.log("no Vectorworks samples on this machine: the made-up drawings only");
}
const openSample = (path: string) => openVwx(new Uint8Array(readFileSync(path)), path.split("/").pop() ?? "sample.vwx").doc;

/** The parts of the file from the module's drawing: its pages and text fonts, and the layers its pages use (drawPdf's). */
function partsOf(out: Record<string, any>, data: DrawData, version: PdfVersion, title: string): PdfParts {
  const pages = out.pages.map((p: any) => ({
    width: p.width,
    height: p.height,
    content: p.content,
    states: new Map<string, string>(p.states),
    shadings: new Map<string, string>(p.shadings),
    images: new Set<string>(p.images),
    fonts: new Set<string>(p.fonts),
    groups: new Set<string>(p.groups),
  }));
  const byId = new Map<string, any>();
  for (const g of data.groups as any[]) byId.set(g.id, g);
  const used = (out.usedGroups as string[]).map((id) => byId.get(id)).sort((a, b) => a.order - b.order);
  return [pages, out.images, title, version, out.textFonts, version !== "1.4" ? used : []] as unknown as PdfParts;
}

/** The file the module gives for a drawing: operation 210 (the Han choice redone as drawPdf does), then 202 on its pages. */
function fileOfModule(d: { data: DrawData; specs: PageSpec[]; options: DrawOptions }, opts: Parameters<typeof gatherDrawing>[1]): Uint8Array | null {
  const version = opts?.version ?? PDF_DEFAULT;
  let out = wasm.strict(210, drawPagesInput(d.data, d.specs, opts?.pageSize, d.options, "JP")) as Record<string, any>;
  if (out.wantsCn) out = wasm.strict(210, drawPagesInput(d.data, d.specs, opts?.pageSize, d.options, "CN")) as Record<string, any>;
  if (out.pages.length === 0) return null;
  const parts = partsOf(out, d.data, version, opts?.title ?? "");
  return wasm.strict(202, writePdfData(...parts)) as Uint8Array;
}

let samples = 0;
let placedPdfs = 0;
let wholeFiles = 0;
before = failures;
for (let i = 0; i < files.length; i += stride) {
  const path = files[i]!;
  const doc = openSample(path);
  samples++;
  for (const version of PDF_VERSIONS) {
    const variants: Parameters<typeof gatherDrawing>[1][] = [{ version }];
    if (version === "1.7") variants.push({ version, layerIds: doc.layers().map((l) => l.id) });
    for (const opts of variants) {
      const d = gatherDrawing(doc, opts);
      // a placed PDF page is only ever drawn by the TypeScript: the module hands such a drawing over before this step
      if (d.specs.some((s) => s.items.some((it) => it.geom.kind === "image" && it.geom.page))) {
        placedPdfs++;
        continue;
      }
      for (const han of ["JP", "CN"] as const) {
        const got = sameDrawing(`${path} ${version} ${han}`, { ...d, paper: opts?.pageSize, han });
        if (han === "JP" && got && (got as { wantsCn?: boolean }).wantsCn) sameDrawing(`${path} ${version} CN`, { ...d, paper: opts?.pageSize, han: "CN" });
      }
      // the whole file: writePdf (202) on the module's pages against writePdfTs on drawPdf's
      const want = writePdfTs(...drawPdf(doc, opts));
      let got: Uint8Array | null = null;
      try {
        got = fileOfModule(d, opts);
      } catch (e) {
        if (e instanceof HandedToTypeScript) handed++;
        else fail(`${path} ${version} file: ${(e as Error).message}`);
      }
      if (got) {
        wholeFiles++;
        compared++;
        const diff = differ(want, got);
        if (diff) fail(`${path} ${version} file: ${diff}`);
      }
    }
  }
}
console.log(`${failures === before ? "ok  " : "FAIL"} ${samples} Vectorworks samples (stride ${stride}), ${wholeFiles} files: the drawing and the file the same with the module${placedPdfs ? ` (${placedPdfs} with a placed PDF left out)` : ""}`);

// ---- timing: drawPdf and writePdf, warm, the gathering and the copies in and out included -----------------------

function time(fn: () => unknown, runs: number): number {
  fn();
  let best = Infinity;
  for (let k = 0; k < runs; k++) {
    const t = performance.now();
    fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}
function timeDoc(doc: ReturnType<typeof openSample>, label: string, size: number): void {
  const routed = (): unknown => {
    const d = gatherDrawing(doc, { version: "1.6" });
    const out = wasm.strict(210, drawPagesInput(d.data, d.specs, undefined, d.options, "JP")) as Record<string, any>;
    const parts = partsOf(out, d.data, "1.6", "");
    return wasm.strict(202, writePdfData(...parts));
  };
  const ts = (): unknown => writePdfTs(...drawPdf(doc, { version: "1.6" }));
  const t = { module: time(routed, 3), ts: time(ts, 3) };
  console.log(`time ${label}${size ? ` (${size} bytes in the file)` : ""}: drawPdf + writePdf module ${t.module.toFixed(1)} ms, TypeScript ${t.ts.toFixed(1)} ms`);
}
// the largest sample that draws a page of content (of every file, not only the strided ones), so the timing is real
const bySize = [...files].sort((a, b) => statSync(b).size - statSync(a).size);
for (const path of bySize) {
  const doc = openSample(path);
  const bytes = writePdfTs(...drawPdf(doc, { version: "1.6" })).length;
  if (bytes > 20000) {
    timeDoc(doc, "largest drawn sample", bytes);
    break;
  }
}

/** A made-up drawing of 100,000 objects on one layer, with text and hatches. */
function bigDrawing(n: number): { doc: ReturnType<typeof openVwx>["doc"] } {
  const s = openVwx(blankDrawing("mm"), "big.vwx");
  const plan = s.doc.layers()[0]!.id;
  for (let k = 0; k < n; k++) {
    if (k % 10 === 0) s.addObject(plan, { kind: "text", text: "Room " + k, at: { x: k, y: 0 }, height: 4 });
    else s.addObject(plan, { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 } });
  }
  return { doc: s.doc };
}
{
  const big = bigDrawing(100000).doc;
  timeDoc(big, "made-up drawing of 100,000 objects with text", 0);
  // where the routed time goes: the gathering (TypeScript), the copy in, the module's drawing, and the TypeScript's drawing
  const d = gatherDrawing(big, { version: "1.6" });
  const input = drawPagesInput(d.data, d.specs, undefined, d.options, "JP");
  // an operation that does nothing with its input: what writing the input into WebAssembly costs by itself
  const wire = (): unknown => {
    try {
      return wasm.strict(299, input);
    } catch {
      return null;
    }
  };
  console.log(`  parts (100,000 objects): gather ${time(() => gatherDrawing(big, { version: "1.6" }), 3).toFixed(1)} ms, copy in ${time(() => drawPagesInput(d.data, d.specs, undefined, d.options, "JP"), 3).toFixed(1)} ms, writing it into WebAssembly ${time(wire, 3).toFixed(1)} ms, module 210 ${time(() => wasm.strict(210, input), 3).toFixed(1)} ms (reading it ${time(() => wasm.strict(213, input), 3).toFixed(1)} ms, drawing without the pages' copy out ${time(() => wasm.strict(214, input), 3).toFixed(1)} ms), TypeScript drawPagesTs ${time(() => drawPagesOutput(d.data, d.specs, undefined, d.options, "JP"), 3).toFixed(1)} ms`);
}

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} comparisons, ${handed} handed to the TypeScript, ${errors} with a message, ${failures} failure${failures === 1 ? "" : "s"}`);
if (failures > 0) process.exit(1);
