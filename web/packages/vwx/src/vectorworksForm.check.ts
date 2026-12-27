// Checks that a .vwx Rodeo writes keeps to what Vectorworks' own files hold (vectorworksForm.ts). Run from web/:
//   npx tsx packages/vwx/src/vectorworksForm.check.ts
//   ROSETTA_DIR=<vwx-rosetta folder> npx tsx packages/vwx/src/vectorworksForm.check.ts   also every public Rosetta file,
//   which Vectorworks saved: the rules must find nothing wrong in one, and saving it must leave it byte for byte as it was.
// Every drawing here is made by the check itself. That Vectorworks opens one isn't proven by it: only that they hold to
// what its files hold.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { whitePng } from "./builtins.ts";
import { u16, u32 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { formFaults, readForm, typeOf } from "./formTree.ts";
import { kindOf } from "./formSkeleton.ts";
import { openVwx } from "./index.ts";
import { OLD_BLANK_BASE64 } from "./oldBlankTemplate.ts";
import { splitRecords } from "./records.ts";
import type { EditSession, Pt } from "./types.ts";
import { lintVectorworks } from "./vectorworksLint.ts";
import { madeHeader } from "./yearExport.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const P = (x: number, y: number): Pt => ({ x, y });
const recordsOf = (bytes: Uint8Array): Uint8Array[] => splitRecords(readContainer(bytes).raw).map((r) => r.data);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const previews = (): Map<number, Uint8Array> => new Map([[256, whitePng(256, 256)], [64, whitePng(64, 64)]]);
const designLayer = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;
const newDrawing = (): EditSession => openVwx(blankDrawing("mm"), "check.vwx");

// ---- a drawing of each kind of resource and object ------------------------------------------------------------

const KINDS: readonly (readonly [string, (s: EditSession, layer: string) => void])[] = [
  ["nothing", () => undefined],
  ["a line", (s, l) => void s.addObject(l, { kind: "line", a: P(0, 0), b: P(1000, 500) })],
  ["a hatch in use", (s, l) => {
    const h = s.createHatch("Hatch A", { lines: [{ base: P(0, 0), period: P(10, 0), offset: P(0, 4), dash: 1, color: 257, weight: 4 }], page: true, background: 256 }, previews());
    s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 }, undefined, { fillPattern: -h });
  }],
  ["a line type in use", (s, l) => {
    const t = s.createLineType("Dash A", [0.25, 0.1], new Map());
    s.addObject(l, { kind: "line", a: P(0, 0), b: P(1000, 500) }, undefined, { lineStyle: -t });
  }],
  ["a gradient", (s) => void s.createGradient("Gradient A", [{ at: 0, color: "#ff0000", opacity: 1, midpoint: 0.5 }, { at: 1, color: "#0000ff", opacity: 1, midpoint: 0.5 }], previews())],
  ["classes and layers", (s) => {
    s.createClass("Walls-Outside");
    s.createLayer("Upper", "design", 100);
    s.createLayer("S-1", "sheet");
  }],
  ["a viewport on a sheet", (s, l) => {
    s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 });
    const sheet = s.createLayer("S-1", "sheet");
    s.createViewport(sheet, { scale: 50, box: { x0: -50, y0: -50, x1: 50, y1: 50 }, at: P(500, 250), layers: [{ id: l, visibility: "visible" }], classes: [] });
  }],
  ["a record format on an object", (s, l) => {
    const f = s.createRecordFormat("Asset", [{ name: "Note", kind: "text", value: "a" }]);
    s.attachRecord([s.addObject(l, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 })], f);
  }],
];

for (const [name, draw] of KINDS) {
  const s = newDrawing();
  draw(s, designLayer(s));
  const out = s.doc.toVectorworksBytes();
  const wrong = lintVectorworks(readContainer(out).header, recordsOf(out));
  check(wrong.length === 0, `${name}: nothing no genuine file holds${wrong.length ? ` (${wrong.slice(0, 4).join("; ")})` : ""}`);
  const again = openVwx(out, "check.vwx").doc;
  check(same(again.toVectorworksBytes(), out), `${name}: opened again and saved, the same file`);
}

// ---- a drawing started from Rodeo's old blank ------------------------------------------------------------------

{
  const blank = Uint8Array.from(atob(OLD_BLANK_BASE64), (c) => c.charCodeAt(0));
  const s = openVwx(blank, "old.vwx");
  const layer = designLayer(s);
  s.createClass("Old Class");
  const [orange] = s.addColors(["#c86432"]);
  const rect = s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 500 }, undefined, { fillPattern: 1, fillFore: orange, fillBack: orange });
  const before = recordsOf(s.doc.toBytes());
  check(madeHeader(readContainer(blank).header) !== null, "the old blank's header is made a Vectorworks 2026 one");
  check(formFaults(before).length > 0 && lintVectorworks(readContainer(s.doc.toBytes()).header, before).length > 5, "as Rodeo keeps it, the drawing lacks what every genuine file has");
  const out = s.doc.toVectorworksBytes();
  const wrong = lintVectorworks(readContainer(out).header, recordsOf(out));
  check(wrong.length === 0, `saved, it has it all${wrong.length ? ` (${wrong.slice(0, 4).join("; ")})` : ""}`);
  const doc = openVwx(out, "old.vwx").doc;
  const l = doc.layers().find((x) => x.kind === "design")!;
  const drawn = doc.objects(l.id).find((o) => o.id === rect);
  check(doc.layers().length === 1 && l.name === s.doc.layers()[0].name && drawn !== undefined, "its layer and rectangle are still there");
  check(drawn?.attrs?.fillPattern === 1 && doc.color(drawn.attrs.fillBack).toLowerCase() === "#c86432", "the rectangle keeps the colour the person picked");
  check(doc.classes().some((c) => c.name === "Old Class"), "and the class they made");
}

// ---- the lists themselves --------------------------------------------------------------------------------------

{
  const s = newDrawing();
  for (let i = 0; i < 12; i++) s.createClass(`Class ${i}`);
  const form = readForm(recordsOf(s.doc.toVectorworksBytes()))!;
  const document = form.document.find((n) => typeOf(n.data) === 33)!.data;
  const list = form.document.find((n) => typeOf(n.data) === 57)!;
  const highest = Math.max(...list.members.map((n) => u16(n.data, 0x1a)));
  check(u32(document, 0x50) > highest, "the document's next free name index is past every name in use");
  check(form.document.some((n) => kindOf(n.data) === "76:NDCD"), "the colour table is there");
}

// ---- Vectorworks' own files ------------------------------------------------------------------------------------

const rosetta = process.env.ROSETTA_DIR;
if (!rosetta || !existsSync(rosetta)) console.log("skip Rosetta's files: set ROSETTA_DIR to a checkout of github.com/lkraider/vwx-rosetta");
else {
  const files = (readdirSync(rosetta, { recursive: true }) as string[]).filter((f) => f.endsWith(".vwx")).sort();
  let clean = 0;
  let kept = 0;
  const said: string[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(readFileSync(join(rosetta, f)));
    const c = readContainer(bytes);
    const records = splitRecords(c.raw).map((r) => r.data);
    const wrong = lintVectorworks(c.header, records);
    if (wrong.length === 0) clean++;
    else if (said.length < 6) said.push(`${f}: ${wrong.slice(0, 2).join("; ")}`);
    const doc = openVwx(bytes, "x.vwx").doc;
    if (same(doc.toVectorworksBytes(), doc.toBytes())) kept++;
  }
  check(files.length > 0 && clean === files.length, `the rules find nothing wrong in ${clean} of ${files.length} files Vectorworks saved ${said.join(" | ")}`);
  check(kept === files.length, `${kept} of ${files.length} are saved as they were`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
