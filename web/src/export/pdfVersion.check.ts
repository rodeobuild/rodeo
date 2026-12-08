// Checks the PDF versions exportPdf writes (1.4, 1.5, 1.6 and 1.7) under Node. Run from web/:
//   npx tsx src/export/pdfVersion.check.ts
// The drawing is built in code: a 1:100 plan with a line, a half-transparent filled polygon and a text, and a
// 1:1 layer with a 6000 mm line, over 200 inches long, so its page is bigger than a viewer takes. Each version
// is read back with Rodeo's own reader. Before 1.6 there is no /UserUnit, so that page is scaled down to fit and
// exportPdf says so in its notes. The default is 1.6 and is the file it has always been. Pages within 200 inches
// differ between versions only in the header.

import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { fixtureDrawing } from "../convert/fixture.ts";
import { exportPdf, PDF_DEFAULT, PDF_VERSIONS, type PdfVersion } from "@rodeo.build/pdf/write";
import { openPdf, type PdfPage } from "@rodeo.build/pdf/read";

import assert from "node:assert/strict";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const text = (b: Uint8Array): string => new TextDecoder("latin1").decode(b);
const count = (s: string, part: string): number => s.split(part).length - 1;
/** The file with its header version (8 bytes, the same length in every version) swapped, for comparing bytes. */
function withHeader(b: Uint8Array, v: PdfVersion): Uint8Array {
  const out = b.slice();
  out.set(new TextEncoder().encode(`%PDF-${v}`), 0);
  return out;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The drawing the version checks write: a plan at 1:100, and a 1:1 layer with a line over 200 inches long. */
function versionDrawing() {
  const s = openVwx(blankDrawing("mm"), "versions.vwx");
  const plan = s.doc.layers()[0].id;
  s.renameLayer(plan, "Plan");
  const red = s.addColors(["#cc3333"])[0];
  s.addObject(plan, { kind: "line", a: { x: 0, y: 0 }, b: { x: 2000, y: 0 } });
  s.addObject(plan, { kind: "polygon", points: [{ x: 0, y: 1000 }, { x: 1000, y: 1000 }, { x: 1000, y: 2000 }, { x: 0, y: 2000 }], closed: true }, undefined, {
    fillPattern: 1,
    fillFore: red,
    fillBack: red,
    fillOpacity: 50,
  });
  s.addObject(plan, { kind: "text", at: { x: 0, y: -600 }, text: "Rodeo", height: 250 });
  const full = s.createLayer("Full size", "design", 1);
  s.addObject(full, { kind: "line", a: { x: 0, y: 0 }, b: { x: 6000, y: 0 } });
  return s.doc;
}

const doc = versionDrawing();
const out = new Map<PdfVersion, Uint8Array>();
const notes = new Map<PdfVersion, string[]>();
for (const v of PDF_VERSIONS) {
  const n: string[] = [];
  out.set(v, exportPdf(doc, { version: v, notes: n }));
  notes.set(v, n);
}

// ---- the default and the version list ------------------------------------------------------

check(PDF_DEFAULT === "1.6" && PDF_VERSIONS.join(" ") === "1.4 1.5 1.6 1.7", "PDF_VERSIONS is 1.4 to 1.7 and PDF_DEFAULT is 1.6");
check(same(exportPdf(doc), out.get("1.6")!), "a call with no version gives exactly the 1.6 file");
check(text(exportPdf(doc)).startsWith("%PDF-1.6\n"), "the default file's header says 1.6");
assert.throws(() => exportPdf(doc, { version: "2.0" as PdfVersion }), /Rodeo doesn't write PDF 2\.0 \(it writes 1\.4, 1\.5, 1\.6, 1\.7\)/);
check(true, "an id that is not in the list throws Rodeo's message");

// ---- each version: header, pages, UserUnit, notes, read-back ------------------------------------

const readBack = new Map<PdfVersion, { pages: PdfPage[] }>();
for (const v of PDF_VERSIONS) {
  const bytes = out.get(v)!;
  const s = text(bytes);
  check(s.startsWith(`%PDF-${v}\n`), `${v}: the header says %PDF-${v}`);
  const file = await openPdf(bytes);
  const pages = [await file.page(0), await file.page(1)];
  readBack.set(v, { pages });
  check(file.pages === 2, `${v}: two pages, one per layer (${file.pages})`);
  const userUnits = count(s, "/UserUnit");
  const mayUserUnit = v === "1.6" || v === "1.7";
  check(mayUserUnit ? userUnits === 1 : userUnits === 0, `${v}: /UserUnit appears ${userUnits} time(s), ${mayUserUnit ? "only on the big page" : "not at all"}`);
  // the reader applies a page's user unit, so the big page reads back at its true size
  const big = Math.max(pages[1].width, pages[1].height);
  if (mayUserUnit) check(count(s, "/UserUnit 2") === 1 && Math.abs(big - (6020 * 72) / 25.4) < 0.01, `${v}: the big page reads back at 17064.6 points, written on a user unit of 2 (${big.toFixed(3)})`);
  else check(Math.abs(big - 14400) < 0.01, `${v}: the big page is scaled to exactly 14400 points on its longer side (${big.toFixed(3)})`);
  const n = notes.get(v)!;
  if (mayUserUnit) check(n.length === 0, `${v}: no note, since a page this size is written with /UserUnit`);
  else check(n.length === 1 && n[0].startsWith("1 page is larger than 200 inches, which PDF " + v + " can't hold"), `${v}: one note says the big page is scaled to fit (${n[0] ?? "none"})`);
  const fills = pages.flatMap((p) => p.paths).filter((p) => p.fill !== null).length;
  const lines = pages.flatMap((p) => p.paths).filter((p) => p.fill === null && p.stroke !== null).length;
  const texts = pages.flatMap((p) => p.texts).map((t) => t.text);
  check(lines === 2 && fills === 1, `${v}: reads back 2 lines and 1 filled polygon (${lines} and ${fills})`);
  check(texts.length === 1 && texts[0] === "Rodeo", `${v}: reads back the text "Rodeo" (${texts.join(", ")})`);
  check(s.includes("/Type /ExtGState") && s.includes("/ca 0.5"), `${v}: the half-transparent polygon has its ExtGState (constant alpha 0.5)`);
}

// ---- pages within 200 inches are the same file apart from the header ---------------------------------

{
  const small = fixtureDrawing().session.doc;
  const base = exportPdf(small);
  check(text(base).startsWith("%PDF-1.6\n"), "the fixture's default file is 1.6");
  // 1.4 has no layers (optional content came in with 1.5), so it is the 1.6 file less its layer marks and groups
  const v14 = text(exportPdf(small, { version: "1.4" }));
  check(!v14.includes("/OCProperties") && !v14.includes(" BDC") && !v14.includes("/Type /OCG") && text(base).includes("/OCProperties"), "the fixture as 1.4 has no layers, where 1.6 has them");
  check(same(withHeader(exportPdf(small, { version: "1.5" }), "1.6"), base), "the fixture as 1.5 is the 1.6 file with only the header changed");
  check(same(withHeader(exportPdf(small, { version: "1.7" }), "1.6"), base), "the fixture as 1.7 is the 1.6 file with only the header changed");
  const n: string[] = [];
  exportPdf(small, { version: "1.4", notes: n });
  check(n.length === 0, "the fixture as 1.4 has no note (nothing is scaled)");
}

// ---- 1.7 is 1.6 with its header changed; the big page keeps its user unit -----------------------------

check(same(withHeader(out.get("1.7")!, "1.6"), out.get("1.6")!), "1.7 is the 1.6 file with only the header changed");

check(
  readBack.get("1.4")!.pages[0].width === readBack.get("1.6")!.pages[0].width &&
    readBack.get("1.5")!.pages[0].height === readBack.get("1.6")!.pages[0].height,
  "the plan page reads back at the same size in every version",
);

console.log(failures === 0 ? "all PDF version checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
