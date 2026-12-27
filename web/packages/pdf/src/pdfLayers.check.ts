// Checks that exportPdf writes each drawing layer as a PDF layer (an optional content group, ISO 32000-1 8.11): the
// catalogue's /OCProperties with every group, and /D with /Order in the drawing's layer order and /ON; each page's
// content marking each run of items drawn on one layer as /OC /L<n> BDC … EMC; the page's /Properties naming those
// groups. The drawings are built here and written through exportPdf. Each file is read back with Rodeo's PDF reader,
// where each path and text must come back on the layer it was drawn on, and its structure is parsed from the bytes.
// PDF 1.4 has no layers, so its file has none (and no note). Set PDF_LAYERS_OUT to a folder to keep
// the files, for an outside reader (pypdf, pdftoppm).
// Run from web/:
//   npx tsx packages/pdf/src/pdfLayers.check.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { openPdf, type PdfPage } from "./read.ts";
import { exportPdf, type PdfVersion } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The file as text, with each deflated page drawing inflated in place (the writer deflates a page's content stream). */
function expanded(bytes: Uint8Array): string {
  const s = new TextDecoder("latin1").decode(bytes);
  const re = /\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
  let out = "";
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + m[0].length;
    const end = start + Number(m[1]);
    out += s.slice(last, start) + inflateSync(Buffer.from(s.slice(start, end), "latin1")).toString("latin1");
    last = end;
    re.lastIndex = end;
  }
  return out + s.slice(last);
}
const text = (b: Uint8Array): string => expanded(b);
/** Equal as values, nested arrays included. */
const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean => JSON.stringify(a) === JSON.stringify(b);
const outDir = process.env.PDF_LAYERS_OUT;
function keep(name: string, bytes: Uint8Array): void {
  if (!outDir) return;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, name), bytes);
}

// ---- reading the written bytes ------------------------------------------------------------------

/** The file's numbered objects by number: the text between "n 0 obj" and "endobj" (a stream's dictionary and data). */
function objectsOf(s: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const m of s.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) out.set(Number(m[1]), m[2]);
  return out;
}

/** The text of a PDF literal string, with its escapes (\( \) \\ and octal) read back. */
function literalOf(raw: string): string {
  return raw.replace(/\\([()\\])|\\([0-7]{3})/g, (_, ch: string | undefined, oct: string | undefined) => ch ?? String.fromCharCode(parseInt(oct ?? "0", 8)));
}

const refsOf = (s: string): number[] => [...s.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));

interface Marks {
  /** the layer names of the marked runs, in content order */
  runs: string[];
  /** every BDC has its EMC, and the nesting never goes negative */
  balanced: boolean;
  /** each /OC key the content names that the page's /Properties does not name, or the group of which has no name */
  unknown: string[];
  /** the content's q and Q operators pair up */
  graphicsStateBalanced: boolean;
}

interface PageStructure {
  marks: Marks;
  /** the page's /Properties: key (L1 …) to the group's object number */
  props: Map<string, number>;
}

interface Structure {
  /** the catalogue's /OCProperties, or null when there is none */
  oc: { ocgs: string[]; order: string[]; on: string[] } | null;
  /** the groups' names in object order */
  groupNames: string[];
  pages: PageStructure[];
}

/** Parses the file's catalogue, groups and pages from its bytes; the groups are named by their /Name. */
function structureOf(bytes: Uint8Array): Structure {
  const s = text(bytes);
  const objs = objectsOf(s);
  const rootNumber = Number(/\/Root (\d+) 0 R/.exec(s)![1]);
  const catalogue = objs.get(rootNumber)!;
  const names = new Map<number, string>();
  const groupNames: string[] = [];
  for (const [n, body] of objs) {
    const m = /\/Type \/OCG \/Name \(((?:\\.|[^\\)])*)\)/.exec(body);
    if (m) {
      names.set(n, literalOf(m[1]));
      groupNames.push(literalOf(m[1]));
    }
  }
  const oc = /\/OCProperties << \/OCGs \[([^\]]*)\] \/D << \/Order \[([^\]]*)\] \/ON \[([^\]]*)\] >> >>/.exec(catalogue);
  const nameOf = (list: string): string[] => refsOf(list).map((n) => names.get(n) ?? `#${n}`);
  const pagesNumber = Number(/\/Pages (\d+) 0 R/.exec(catalogue)![1]);
  const kids = refsOf(/\/Kids \[([^\]]*)\]/.exec(objs.get(pagesNumber)!)![1]);
  const pages = kids.map((kid): PageStructure => {
    const body = objs.get(kid)!;
    const contents = Number(/\/Contents (\d+) 0 R/.exec(body)![1]);
    const propsBody = /\/Properties << ([^>]*) >>/.exec(body)?.[1] ?? "";
    const props = new Map([...propsBody.matchAll(/\/(L\d+) (\d+) 0 R/g)].map((m): [string, number] => [m[1], Number(m[2])]));
    const cbody = objs.get(contents)!;
    const stream = cbody.slice(cbody.indexOf("stream\n") + 7, cbody.lastIndexOf("\nendstream"));
    const runs: string[] = [];
    const unknown: string[] = [];
    let depth = 0;
    let balanced = true;
    let q = 0;
    let Q = 0;
    for (const line of stream.split("\n")) {
      const bdc = /^\/OC \/(L\d+) BDC$/.exec(line);
      if (bdc) {
        depth++;
        const group = props.get(bdc[1]);
        if (group === undefined) unknown.push(bdc[1]);
        else runs.push(names.get(group) ?? `#${group}`);
      } else if (line.includes("BDC") || line.includes("BMC")) unknown.push(line);
      else if (line === "EMC") {
        depth--;
        if (depth < 0) balanced = false;
      } else if (line === "q") q++;
      else if (line === "Q") Q++;
    }
    if (depth !== 0) balanced = false;
    return { marks: { runs, balanced, unknown, graphicsStateBalanced: q === Q }, props };
  });
  return {
    oc: oc ? { ocgs: nameOf(oc[1]), order: nameOf(oc[2]), on: nameOf(oc[3]) } : null,
    groupNames,
    pages,
  };
}

/** Reads the file back with Rodeo's reader: each page's paths and texts with their layer names. */
async function readBack(bytes: Uint8Array): Promise<PdfPage[]> {
  const file = await openPdf(bytes);
  const pages: PdfPage[] = [];
  for (let i = 0; i < file.pages; i++) pages.push(await file.page(i));
  return pages;
}

/** The layer each path and text of a read-back page comes back on, in paint order (paths, then texts, as the reader lists them). */
const layersOf = (p: PdfPage): (string | undefined)[] => [...p.paths.map((x) => x.layer), ...p.texts.map((t) => t.layer)];

// ---- the drawings --------------------------------------------------------------------------------

/** Two design layers with a line each: Walls, then Dims (scale 1:50). */
function twoLayers() {
  const s = openVwx(blankDrawing("mm"), "layers.vwx");
  const walls = s.doc.layers()[0].id;
  s.renameLayer(walls, "Walls");
  s.addObject(walls, { kind: "line", a: { x: 0, y: 0 }, b: { x: 2000, y: 0 } });
  const dims = s.createLayer("Dims", "design", 50);
  s.addObject(dims, { kind: "line", a: { x: 0, y: 500 }, b: { x: 2000, y: 500 } });
  return { doc: s.doc, layers: ["Walls", "Dims"] };
}

/** A sheet A-101 whose one viewport shows two design layers, Plan and Site, and which has a text of its own. */
function sheetDrawing() {
  const s = openVwx(blankDrawing("mm"), "sheet.vwx");
  const plan = s.doc.layers()[0].id;
  s.renameLayer(plan, "Plan");
  s.addObject(plan, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } });
  const site = s.createLayer("Site", "design", 50);
  s.addObject(site, { kind: "line", a: { x: 0, y: 400 }, b: { x: 1000, y: 400 } });
  const sheet = s.createLayer("A-101", "sheet");
  s.createViewport(sheet, {
    scale: 50,
    box: { x0: 0, y0: 0, x1: 60, y1: 30 },
    at: { x: 500, y: 200 },
    layers: [
      { id: plan, visibility: "visible" },
      { id: site, visibility: "visible" },
    ],
    classes: [],
  });
  s.addObject(sheet, { kind: "text", at: { x: 5, y: 5 }, text: "Title", height: 4 });
  return { doc: s.doc, sheet, layers: ["Plan", "Site", "A-101"] };
}

/** Four viewports on one sheet, each showing one design layer: Odd, Even, Odd, Even. The items alternate layers. */
function alternatingDrawing() {
  const s = openVwx(blankDrawing("mm"), "alternate.vwx");
  const odd = s.doc.layers()[0].id;
  s.renameLayer(odd, "Odd");
  const even = s.createLayer("Even", "design", 50);
  s.addObject(odd, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } });
  s.addObject(even, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } });
  const sheet = s.createLayer("A-102", "sheet");
  const shown = [odd, even, odd, even];
  // the sheet's page is drawn about its origin (its centre), so the four boxes are kept inside the page's 210 mm either side
  shown.forEach((id, i) => {
    const x0 = -150 + i * 70;
    s.createViewport(sheet, {
      scale: 50,
      box: { x0, y0: 0, x1: x0 + 60, y1: 30 },
      at: { x: 500, y: 0 },
      layers: [{ id, visibility: "visible" }],
      classes: [],
    });
  });
  return { doc: s.doc, sheet, layers: ["Odd", "Even", "A-102"] };
}

// ---- A: two design layers, one page each --------------------------------------------------------

{
  const { doc, layers } = twoLayers();
  const bytes = exportPdf(doc);
  keep("layers-two.pdf", bytes);
  const st = structureOf(bytes);
  check(text(bytes).startsWith("%PDF-1.6\n"), "A: the default file is 1.6, which has layers");
  check(st.oc !== null, "A: the catalogue has /OCProperties");
  check(st.oc !== null && sameList(st.oc.ocgs, layers), `A: /OCGs names the two layers in the drawing's order (${st.oc?.ocgs.join(", ")})`);
  check(st.oc !== null && sameList(st.oc.order, layers), `A: /Order lists them in the layer order (${st.oc?.order.join(", ")})`);
  check(st.oc !== null && sameList(st.oc.on, layers), "A: /ON lists every group, so all are on by default");
  check(sameList(st.groupNames, layers), "A: each group is an /OCG object named as its layer");
  const pages = await readBack(bytes);
  check(pages.length === 2, `A: two pages, one per layer (${pages.length})`);
  check(sameList(pages.map((p) => p.layers), [[layers[0]], [layers[1]]]), "A: each page's read-back layers are its own layer's name");
  check(sameList(pages.map((p) => layersOf(p)), [[layers[0]], [layers[1]]]), "A: each line comes back on the layer it was drawn on");
  check(st.pages.every((p) => p.marks.balanced && p.marks.unknown.length === 0), "A: every BDC is closed by an EMC, and every /OC names a group in /Properties");
  check(sameList(st.pages.map((p) => p.marks.runs), [[layers[0]], [layers[1]]]), "A: each page marks one run, named by its layer");
  check(st.pages.every((p) => p.marks.graphicsStateBalanced), "A: the content's q and Q pair up");
  check(st.pages.every((p) => p.props.size === 1), "A: each page's /Properties names only the group it draws");
}

// ---- B: a sheet with a viewport showing two design layers, and a text of its own --------------------

{
  const { doc, sheet, layers } = sheetDrawing();
  const bytes = exportPdf(doc, { layerIds: [sheet] });
  keep("layers-sheet.pdf", bytes);
  const st = structureOf(bytes);
  const pages = await readBack(bytes);
  check(pages.length === 1, "B: the sheet is one page");
  check(sameList(layersOf(pages[0]), ["Plan", "Site", "A-101"]), `B: the viewport's Plan and Site lines and the sheet's text come back on their layers (${layersOf(pages[0]).join(", ")})`);
  check(pages[0].texts.length === 1 && pages[0].texts[0].text === "Title", "B: the sheet's text reads back as Title");
  check(pages[0].paths.length === 2, `B: two lines, one from each design layer (${pages[0].paths.length})`);
  check(st.oc !== null && sameList(st.oc.ocgs, layers) && sameList(st.oc.order, layers), "B: the groups are the sheet's layer and the two design layers, in the drawing's order, Site included though it has no page of its own");
  check(st.pages.length === 1 && sameList(st.pages[0].marks.runs, layers), "B: the sheet's content marks three runs: Plan, Site, then the sheet's own text");
  check(st.pages[0].marks.balanced && st.pages[0].marks.unknown.length === 0, "B: the runs are closed, and each names a group in /Properties");
}

// ---- C: items alternating between two layers keep their drawing order ----------------------------

{
  const { doc, sheet, layers } = alternatingDrawing();
  const bytes = exportPdf(doc, { layerIds: [sheet] });
  keep("layers-alternating.pdf", bytes);
  const st = structureOf(bytes);
  const pages = await readBack(bytes);
  check(pages.length === 1 && pages[0].paths.length === 4, `C: four lines on the sheet's one page (${pages[0]?.paths.length})`);
  check(sameList(pages[0].paths.map((p) => p.layer), ["Odd", "Even", "Odd", "Even"]), "C: the lines come back Odd, Even, Odd, Even: the drawing order is kept");
  check(st.pages.length === 1 && sameList(st.pages[0].marks.runs, ["Odd", "Even", "Odd", "Even"]), "C: one marked run per change of layer (four runs, the layers in drawing order)");
  // the sheet has no items of its own here, so only the two design layers the viewports show are groups
  check(st.oc !== null && sameList(st.oc.ocgs, layers.slice(0, 2)) && sameList(st.oc.order, layers.slice(0, 2)), "C: the groups are the two layers drawn, in the layer order; the sheet has none, as it draws nothing of its own");
  check(st.pages[0].marks.balanced && st.pages[0].marks.unknown.length === 0, "C: every run is closed and named in /Properties");
}

// ---- D: a single layer still gets its group, and a name with brackets is written as its text ----

{
  const s = openVwx(blankDrawing("mm"), "one.vwx");
  const only = s.doc.layers()[0].id;
  s.renameLayer(only, "Ceiling (north)");
  s.addObject(only, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } });
  const bytes = exportPdf(s.doc);
  keep("layers-one.pdf", bytes);
  const st = structureOf(bytes);
  const pages = await readBack(bytes);
  check(st.oc !== null && sameList(st.oc.ocgs, ["Ceiling (north)"]), "D: a drawing with one layer has one group, named with its brackets");
  check(pages.length === 1 && sameList(layersOf(pages[0]), ["Ceiling (north)"]), "D: the line reads back on Ceiling (north)");
  check(st.pages[0].marks.runs.length === 1 && st.pages[0].marks.balanced, "D: one marked run, closed");
}

// ---- E: versions: 1.4 has no layers, 1.5 and 1.7 have them ----------------------------------------

{
  const { doc, layers } = twoLayers();
  for (const v of ["1.5", "1.7"] as PdfVersion[]) {
    const bytes = exportPdf(doc, { version: v });
    const st = structureOf(bytes);
    const pages = await readBack(bytes);
    check(st.oc !== null && sameList(st.oc.ocgs, layers), `E: ${v} has the two groups in /OCProperties`);
    check(sameList(pages.map((p) => layersOf(p)), [[layers[0]], [layers[1]]]), `E: ${v} reads back each line on its layer`);
  }
  const notes: string[] = [];
  const bytes14 = exportPdf(doc, { version: "1.4", notes });
  keep("layers-two-14.pdf", bytes14);
  const s14 = text(bytes14);
  check(s14.startsWith("%PDF-1.4\n"), "E: the 1.4 file says 1.4");
  check(!s14.includes("/OCProperties") && !s14.includes("/Type /OCG"), "E: the 1.4 file has no optional content objects");
  check(!s14.includes("BDC") && !s14.includes("/OC /") && !s14.includes("/Properties"), "E: the 1.4 content has no marks and its pages name no properties");
  const pages14 = await readBack(bytes14);
  check(pages14.length === 2 && pages14.every((p) => p.layers.length === 0 && layersOf(p).length === 1 && layersOf(p).every((l) => l === undefined)), "E: the 1.4 file's two lines read back, each with no layer");
  check(notes.length === 0, `E: the 1.4 export adds no note (${notes.join(" | ")})`);
}

// ---- F: a drawing with nothing drawn writes no optional content at all ----------------------------

{
  const s = openVwx(blankDrawing("mm"), "empty.vwx");
  const notes: string[] = [];
  const bytes = exportPdf(s.doc, { notes });
  const t = text(bytes);
  check(!t.includes("/OCProperties") && !t.includes("/Type /OCG") && !t.includes("BDC"), "F: a blank drawing has no optional content");
  check(notes.length === 0, "F: and no note");
}

console.log(failures === 0 ? "all PDF layer checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
