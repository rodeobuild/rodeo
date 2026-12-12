// The writers' copy-in, timed (2026-12-12): what a Rust svg, dxf or pdf writer would pay to write a drawing the editor
// holds. For a vwx file and a made-up drawing, each TypeScript export is split into its gather (which reads the live
// drawing) and its pure step, and set against the module's pure step with the gather's wire copied in, and against the
// Model's own records copied into a module (HeldMirror.open, the copy vwx.wasm already holds). With WIRE=1 it times the
// wire alone instead: its encode and decode on each side, the Rust side through svg.wasm's timing probes 38 (decode) and
// 39 (decode, then encode), which any crate's wire would cost the same, as format's Value code is shared.
//   npx tsx scripts/writer-copy-in.ts [file.vwx] [made-up objects, default 200000]
//   WIRE=1 npx tsx scripts/writer-copy-in.ts [file.vwx] [made-up objects]
import { readFileSync } from "node:fs";
import { decodeValue, encodeValue, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Attributes, NewShape, VwxDocument } from "@rodeo.build/vwx/types";
import { wasm as vwxWasm } from "../packages/vwx/src/wasm.ts";
import { wasm as svgWasm } from "../packages/svg/src/wasm.ts";
import { wasm as dxfWasm } from "../packages/dxf/src/wasm.ts";
import { wasm as pdfWasm } from "../packages/pdf/src/wasm.ts";
import { designShown, gatherSvg, svgFromGather } from "../packages/svg/src/write.ts";
import { gatherDxf } from "../packages/dxf/src/dxfGather.ts";
import { dxfFromGather } from "../packages/dxf/src/write.ts";
import { drawPagesInput, drawPdf, gatherDrawing, writePdfData, writePdfTs } from "../packages/pdf/src/write.ts";

await vwxWasm.use(readFileSync(new URL("../packages/vwx/vwx.wasm", import.meta.url)));
await svgWasm.use(readFileSync(new URL("../packages/svg/svg.wasm", import.meta.url)));
await dxfWasm.use(readFileSync(new URL("../packages/dxf/dxf.wasm", import.meta.url)));
await pdfWasm.use(readFileSync(new URL("../packages/pdf/pdf.wasm", import.meta.url)));

const sample = process.argv[2] ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/vwx/found-2026-12-07/Ladybug-sample_v2018.vwx`;
const madeUp = Number(process.argv[3] ?? 200000);

function best(runs: number, f: () => unknown): number {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const handed = new Set<string>();
const note = (v: unknown, k: string): unknown => (v === NO_WASM && handed.add(k), v);
const ms = (v: number): string => (v < 10 ? v.toFixed(1) : v.toFixed(0));
const mb = (n: number): string => (n / 1e6).toFixed(1);

function made(n: number): VwxDocument {
  let seed = 7;
  const r = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const s = openVwx(blankDrawing("mm"), "made-up.vwx");
  const layer = s.doc.layers()[0].id;
  const chunk = 20000;
  for (let at = 0; at < n; at += chunk) {
    const shapes: NewShape[] = [];
    const attrs: Partial<Attributes>[] = [];
    for (let i = at; i < Math.min(n, at + chunk); i++) {
      const x = Math.floor(r() * 50000);
      const y = Math.floor(r() * 50000);
      const k = i % 6;
      if (k === 0) shapes.push({ kind: "rect", x0: x, y0: y, x1: x + 400, y1: y + 250 });
      else if (k === 1) shapes.push({ kind: "line", a: { x, y }, b: { x: x + 600, y: y + 70 } });
      else if (k === 2) shapes.push({ kind: "polygon", points: [{ x, y }, { x: x + 300, y }, { x: x + 150, y: y + 250 }], closed: true });
      else if (k === 3) shapes.push({ kind: "polyline", points: [{ x, y }, { x: x + 300, y: y + 200 }, { x: x + 500, y }], closed: false });
      else if (k === 4) shapes.push({ kind: "arc", center: { x, y }, radius: 200, startAngle: 0, sweepAngle: 200 });
      else shapes.push({ kind: "text", at: { x, y }, text: `Room ${i}`, height: 10, hAlign: 1, angle: 0 });
      attrs.push({ fillPattern: [0, 1, 1, 35][i % 4], fillFore: 257, fillBack: 256, penFore: 257, lineStyle: [2, 2, -1][i % 3], lineWeight: [1, 4, 12][i % 3] } as Partial<Attributes>);
    }
    s.addObjects(layer, shapes, undefined, attrs);
  }
  return s.doc;
}

function wire(label: string, doc: VwxDocument, runs: number): void {
  const ids = designShown(doc);
  const gP = gatherDrawing(doc, {});
  const wires: [string, unknown][] = [
    ["svg gather", gatherSvg(doc, ids)],
    ["dxf gather", [gatherDxf(doc, { version: "2018" })]],
    ["pdf draw input", drawPagesInput(gP.data, gP.specs, undefined, gP.options, "JP")],
    ["pdf file input", writePdfData(...drawPdf(doc, {}))],
  ];
  console.log(`\n## ${label}: the wire's own cost`);
  console.log("| wire | MB | JS encode | Rust decode (op 38 − JS encode) | Rust encode (op 39 − op 38 − JS decode of it) | JS decode |");
  console.log("|---|---|---|---|---|---|");
  for (const [k, v] of wires) {
    const b = encodeValue(v);
    const enc = best(runs, () => encodeValue(v));
    const dec = best(runs, () => decodeValue(b));
    const t38 = best(runs, () => svgWasm.strict(38, v));
    const t39 = best(runs, () => svgWasm.strict(39, v));
    console.log(`| ${k} | ${mb(b.length)} | ${ms(enc)} | ${ms(t38 - enc)} | ${ms(t39 - t38 - dec)} | ${ms(dec)} |`);
  }
}

function bench(label: string, doc: VwxDocument, runs: number): void {
  console.log(`\n## ${label}`);
  handed.clear();
  // the Model's own records into a module: what vwx.wasm's mirror holds (one copy of every record)
  const m = doc as unknown as { datas: Uint8Array[]; heldMirror(): unknown; mirror: unknown };
  const recBytes = m.datas.reduce((n, d) => n + d.length, 0);
  const mirror = best(runs, () => {
    m.mirror = null;
    return m.heldMirror();
  });
  console.log(`records: ${m.datas.length} records, ${mb(recBytes)} MB; held mirror opened in ${ms(mirror)} ms`);

  const ids = designShown(doc);
  const gS = gatherSvg(doc, ids);
  const svg = {
    gather: best(runs, () => gatherSvg(doc, ids)),
    pure: best(runs, () => svgFromGather(gS)),
    encode: best(runs, () => encodeValue(gS)),
    bytes: encodeValue(gS).length,
    module: best(runs, () => note(svgWasm.call(30, gS), "svg")),
    wireDecode: ((b) => best(runs, () => decodeValue(b)))(encodeValue(gS)),
    outDecode: ((b) => best(runs, () => decodeValue(b)))(encodeValue(svgFromGather(gS))),
  };
  const dOpts = { version: "2018" as const };
  const gD = gatherDxf(doc, dOpts);
  const dxf = {
    gather: best(runs, () => gatherDxf(doc, dOpts)),
    pure: best(runs, () => dxfFromGather(gD, {})),
    encode: best(runs, () => encodeValue([gD])),
    bytes: encodeValue([gD]).length,
    module: best(runs, () => note(dxfWasm.call(148, [gD]), "dxf")),
    wireDecode: ((b) => best(runs, () => decodeValue(b)))(encodeValue([gD])),
    outDecode: ((b) => best(runs, () => decodeValue(b)))(encodeValue(dxfFromGather(gD, {}))),
  };
  // pdf: the gather, then the drawing step (drawPdf minus its gather; module op 210), then the file (writePdfTs; op 202)
  const gP = gatherDrawing(doc, {});
  const input = drawPagesInput(gP.data, gP.specs, undefined, gP.options, "JP");
  const parts = drawPdf(doc, {});
  const fileIn = writePdfData(...parts);
  const pdfGather = best(runs, () => gatherDrawing(doc, {}));
  const pdfDraw = best(runs, () => drawPdf(doc, {})) - pdfGather;
  const pdf = {
    gather: pdfGather,
    pure: pdfDraw + best(runs, () => writePdfTs(...parts)),
    encode: best(runs, () => encodeValue(input)) + best(runs, () => encodeValue(fileIn)),
    bytes: encodeValue(input).length + encodeValue(fileIn).length,
    module: best(runs, () => note(pdfWasm.call(210, input), "pdf draw")) + best(runs, () => note(pdfWasm.call(202, fileIn), "pdf write")),
    wireDecode: ((a, b) => best(runs, () => decodeValue(a)) + best(runs, () => decodeValue(b)))(encodeValue(input), encodeValue(fileIn)),
    outDecode: ((b) => best(runs, () => decodeValue(b)))(encodeValue(writePdfTs(...parts))),
  };
  console.log("| writer | TS gather | TS pure step | TS export | wire MB | wire encode | module op (wire in, out) | module export (TS gather + op) | wire decode (JS, proxy) | output decode | module compute (op − encode − wire decode − output decode) |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const [k, v] of [["svg", svg], ["dxf", dxf], ["pdf", pdf]] as const)
    console.log(`| ${k}${[...handed].some((h) => h.startsWith(k)) ? " (module handed to TS)" : ""} | ${ms(v.gather)} | ${ms(v.pure)} | ${ms(v.gather + v.pure)} | ${mb(v.bytes)} | ${ms(v.encode)} | ${ms(v.module)} | ${ms(v.gather + v.module)} | ${ms(v.wireDecode)} | ${ms(v.outDecode)} | ${ms(v.module - v.encode - v.wireDecode - v.outDecode)} |`);
}

const bytes = new Uint8Array(readFileSync(sample));
const pub = openVwx(bytes, "sample.vwx").doc;
if (process.env.WIRE) wire(`${sample.split("/").pop()}`, pub, 5);
else bench(`${sample.split("/").pop()} (${mb(bytes.length)} MB file)`, pub, 5);
const t = performance.now();
const big = made(madeUp);
console.log(`\nmade-up drawing of ${madeUp} objects built in ${((performance.now() - t) / 1000).toFixed(1)} s`);
if (process.env.WIRE) wire(`made-up drawing, ${madeUp} objects`, big, 3);
else bench(`made-up drawing, ${madeUp} objects`, big, 2);
