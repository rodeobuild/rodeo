// Checks the PDF pages placed in a drawing (placedPdf.ts): the block that holds the file, where the page goes, its crop, and what
// an unreadable one shows. Everything is made up (placedPdf.fixtures.ts). Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/placedPdf.check.ts

import { readFileSync } from "node:fs";
import { drawnPage, setPageDrawer, withHeldImages } from "./held.ts";
import { openVwx } from "./index.ts";
import { guidOf, mapShape, type Model } from "./model.ts";
import { readPdfBlock, turnedCorners } from "./placedPdf.ts";
import { addPlacedPdf, blockBody, madeUpPdf, pdfDrawing, usualBlock, type MadeUp } from "./placedPdf.fixtures.ts";
import type { Rec } from "./records.ts";
import type { ObjectInfo, Pt, VwxDocument } from "./types.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const same = (a: readonly Pt[] | undefined, b: readonly (readonly [number, number])[]): boolean => !!a && a.length === b.length && a.every((p, i) => near(p.x, b[i][0]) && near(p.y, b[i][1]));
const show = (a: readonly Pt[] | undefined): string => (a ?? []).map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

// ---- the block ---------------------------------------------------------------------------------------------------------

const file = madeUpPdf();
/** the record: 0x50 bytes of header, then the body */
const record = (body: Uint8Array): Uint8Array => {
  const d = new Uint8Array(0x50 + body.length);
  d.set(body, 0x50);
  return d;
};
const equal = (a: Uint8Array | undefined, b: Uint8Array): boolean => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
{
  const three = readPdfBlock(record(blockBody(usualBlock(file))));
  check(equal(three?.file, file) && three?.page === 1, "a block of three keys gives the file and page 1");
  const five = readPdfBlock(record(blockBody([[1, 1, file], [3, 8, [0]], [4, 8, [2]], [5, 8, [1]], [6, 0x13, [0]]])));
  check(equal(five?.file, file) && five?.page === 2, "one of five keys gives the file and its page number");
  check(readPdfBlock(record(blockBody([[1, 1, file]])))?.page === 1, "one with no page number is page 1");
  check(readPdfBlock(record(blockBody([[1, 1, file], [4, 8, [0]]])))?.page === 1, "a page number of 0 is page 1");
  check(readPdfBlock(record(blockBody([[4, 8, [1]]]))) === null, "one with no file gives none");
  check(readPdfBlock(record(blockBody([[1, 1, new Uint8Array(40)]]))) === null, "one whose file is no PDF gives none");
  check(readPdfBlock(record(blockBody([[1, 8, [1, 2, 3]]]))) === null, "one whose file is of another type gives none");
  const whole = record(blockBody(usualBlock(file)));
  let thrown = 0;
  let given = 0;
  for (let n = 0; n < whole.length; n++) {
    try {
      if (readPdfBlock(whole.subarray(0, n))) given++;
    } catch {
      thrown++;
    }
  }
  check(thrown === 0 && given < 60, `cut anywhere, it never throws (${given} cuts after the file's end still give it)`);
  const far = whole.slice();
  far.set([0xff, 0xff, 0xff, 0xff], 0x62);
  check(readPdfBlock(far) === null, "an offset past its end gives none");
}

// ---- where the page goes ------------------------------------------------------------------------------------------------

const objectsOf = (doc: VwxDocument, layer: string, id: string): ObjectInfo[] => doc.objects(layer).filter((o) => o.id === id || o.parentId === id);
const BASE: MadeUp = { width: 400, height: 200, at: { x: 1000, y: 500 } };
{
  const { s, layer } = pdfDrawing();
  const id = addPlacedPdf(s, layer, BASE);
  const [own, frame, page, ...more] = objectsOf(s.doc, layer, id);
  check(own?.type === 86 && frame?.kind === "rect" && page?.id === `${id}/pdf` && more.length === 0, "it lists the plug-in, its frame and its page");
  check(page?.kind === "image" && page.parentId === id && same(page.shape?.corners, [[1000, 400], [1400, 400], [1400, 600], [1000, 600]]), `the page fills the frame (${show(page?.shape?.corners)})`);
  const p = page?.shape?.page;
  check(p?.page === 1 && equal(p.file, file) && p.outline === null && p.region.x0 === 0 && p.region.y1 === 1, "the whole of page 1 shows");
  check(page?.shape?.image === undefined && drawnPage(p!) === undefined, "it has no picture until one is drawn");
  check(!!page?.shape && turnedCorners(page.shape as never) === null, "an upright one needs no turning");

  // the same page is the same object as long as its record is there: what is drawn of it is kept by it
  s.moveObjects([id], 10, 0);
  const moved = s.doc.object(`${id}/pdf`)?.shape;
  check(moved?.page === p && same(moved?.corners, [[1010, 400], [1410, 400], [1410, 600], [1010, 600]]), "moved, it is the same page in a new place");

  s.setAttributes([id], { fillOpacity: 40, penOpacity: 40 });
  check(s.doc.object(`${id}/pdf`)?.attrs?.fillOpacity === 40, "it shows its object's opacity");
}
{
  const { s, layer } = pdfDrawing();
  const id = addPlacedPdf(s, layer, { ...BASE, at: { x: 0, y: 0 }, angle: 90 });
  const shape = s.doc.object(`${id}/pdf`)?.shape;
  check(same(shape?.corners, [[100, 0], [100, 400], [-100, 400], [-100, 0]]), `turned a quarter, so are its corners (${show(shape?.corners)})`);
  check(!!shape && turnedCorners(shape as never) !== null, "and it is drawn through them");
  s.transformObjects([id], { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  const flipped = s.doc.object(`${id}/pdf`)?.shape?.corners;
  check(same(flipped, [[-100, 0], [-100, 400], [100, 400], [100, 0]]), `mirrored, they are mirrored (${show(flipped)})`);
}

// ---- crops --------------------------------------------------------------------------------------------------------------

{
  const { s, layer } = pdfDrawing();
  const box = [{ x: 100, y: -50 }, { x: 300, y: -50 }, { x: 300, y: 50 }, { x: 100, y: 50 }];
  const id = addPlacedPdf(s, layer, { ...BASE, at: { x: 0, y: 0 }, crop: box });
  const parts = objectsOf(s.doc, layer, id);
  const page = parts.find((o) => o.shape?.page);
  const r = page?.shape?.page?.region;
  check(parts.length === 3 && !!r && near(r.x0, 0.25) && near(r.x1, 0.75) && near(r.y0, 0.25) && near(r.y1, 0.75) && page?.shape?.page?.outline === null, "a box crop shows its part of the page, with no outline to cut by");
  check(same(page?.shape?.corners, [[100, -50], [300, -50], [300, 50], [100, 50]]), `in its place (${show(page?.shape?.corners)})`);
  const frame = parts.find((o) => o.parentId === id && !o.shape?.page);
  check(near(frame?.shape?.bbox?.x0 ?? 0, 100) && near(frame?.shape?.bbox?.x1 ?? 0, 300) && frame?.attrs?.lineStyle === 0, "its outline is the crop's, with no line");

  const corner = addPlacedPdf(s, layer, { ...BASE, at: { x: 0, y: 0 }, crop: [{ x: 0, y: -100 }, { x: 400, y: -100 }, { x: 0, y: 100 }] });
  const cut = s.doc.object(`${corner}/pdf`)?.shape?.page;
  check(same(cut?.outline ?? undefined, [[0, 0], [1, 0], [0, 1]]), `a triangular one cuts the page by its outline (${show(cut?.outline ?? undefined)})`);

  const wide = addPlacedPdf(s, layer, { ...BASE, at: { x: 0, y: 0 }, crop: [{ x: -50, y: -150 }, { x: 200, y: -150 }, { x: 200, y: 150 }, { x: -50, y: 150 }] });
  const over = s.doc.object(`${wide}/pdf`)?.shape;
  check(over?.page?.outline === null && near(over.page.region.x0, 0) && near(over.page.region.x1, 0.5) && same(over.corners, [[0, -100], [200, -100], [200, 100], [0, 100]]), "one past the page's edges shows the page up to them");

  const off = addPlacedPdf(s, layer, { ...BASE, at: { x: 0, y: 0 }, crop: [{ x: 500, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 50 }] });
  check(!s.doc.object(`${off}/pdf`) && objectsOf(s.doc, layer, off).length === 2, "one off the page shows none of it");
}

// ---- one that can't be read ---------------------------------------------------------------------------------------------

for (const [what, block] of [
  ["no file", blockBody([[4, 8, [1]]])],
  ["a file that is no PDF", blockBody(usualBlock(new Uint8Array(100)))],
] as const) {
  const { s, layer } = pdfDrawing();
  const id = addPlacedPdf(s, layer, { ...BASE, block });
  const parts = objectsOf(s.doc, layer, id);
  check(parts.length === 2 && parts[1].kind === "rect", `with ${what}, its frame shows as before`);
}

// ---- symbols, viewports, the file ---------------------------------------------------------------------------------------

{
  const { s, layer } = pdfDrawing();
  const id = addPlacedPdf(s, layer, BASE);
  s.createSymbol([id], "Logo");
  const inst = s.doc.objects(layer).filter((o) => o.shape?.page);
  check(inst.length === 1 && same(inst[0].shape?.corners, [[1000, 400], [1400, 400], [1400, 600], [1000, 600]]), `in a symbol it shows where it was (${show(inst[0]?.shape?.corners)})`);
  s.transformObjects([s.doc.objects(layer).find((o) => o.type === 15)!.id], { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 });
  const turned = s.doc.objects(layer).find((o) => o.shape?.page)?.shape?.corners;
  check(same(turned, [[-400, 1000], [-400, 1400], [-600, 1400], [-600, 1000]]), `the symbol turned, so is the page (${show(turned)})`);

  const sheet = s.createLayer("Sheet 1", "sheet");
  const none = s.doc.classes().find((c) => c.name === "None")!.index;
  s.createViewport(sheet, { scale: 50, box: { x0: -700, y0: 900, x1: -300, y1: 1500 }, at: { x: -500, y: 1200 }, layers: [{ id: layer, visibility: "visible" }], classes: [{ index: none, visibility: "visible" }] });
  // a viewport draws its layers' objects through its placement (mapShape), as the canvas and the exports do
  const view = s.doc.viewports(sheet)[0];
  const placed = s.doc.objects(layer).find((o) => o.shape?.page)?.shape;
  const seen = view && placed && mapShape(placed, view.m);
  const c = seen?.corners;
  check(!!c && near(Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y), 400 / 50) && near(Math.hypot(c[3].x - c[0].x, c[3].y - c[0].y), 200 / 50), `a 1:50 viewport shows it at 1:50 (${show(c)})`);
  check(!!seen?.page && seen.page === placed?.page, "and it is the same page there");
}
{
  const { s, layer } = pdfDrawing();
  const id = addPlacedPdf(s, layer, { ...BASE, crop: [{ x: 0, y: -100 }, { x: 400, y: -100 }, { x: 0, y: 100 }] });
  const recs = (doc: VwxDocument): Rec[] => (doc as unknown as { recs: Rec[] }).recs;
  // opened, shown, exported and saved: what a file goes through
  const opened = openVwx(s.doc.toBytes(), "opened.vwx");
  const before = recs(opened.doc).map((r) => r.data.slice());
  await withHeldImages(opened.doc, () => opened.doc.objects(layer).length);
  const again = openVwx(opened.doc.toBytes(), "again.vwx");
  const after = recs(again.doc);
  check(after.length === before.length && after.every((r, i) => equal(r.data, before[i])), `saved and opened again, all ${before.length} records are as they were`);
  check(again.doc.object(`${id}/pdf`)?.shape?.page?.page === 1, "and the page is found again");
  // the module leaves such a drawing's lists to the TypeScript, so it can't list one without its page
  const model = again.doc as Model;
  const held = model.heldMirror();
  const src = (model as unknown as { layerRecs: Rec[]; indexSource(l: unknown[], notes: null, changed: null): { fromModule: (() => { handOver?: unknown }[] | null) | null } });
  const lists = held ? src.indexSource(src.layerRecs.map((rec) => ({ rec, id: guidOf(rec), counted: true })), null, null).fromModule?.() : null;
  check(!!lists && lists.some((l) => l.handOver), "the Rust index hands the placed PDF over");
}

// ---- pictures of pages, for exports -------------------------------------------------------------------------------------

{
  const { s, layer } = pdfDrawing();
  const id = addPlacedPdf(s, layer, BASE);
  const asked: string[] = [];
  setPageDrawer(async (page, w, h) => {
    asked.push(`${page.page} ${w} ${h}`);
    return Uint8Array.of(1, 2, 3);
  });
  const during = await withHeldImages(s.doc, () => s.doc.object(`${id}/pdf`)?.shape?.image?.length);
  check(during === 3 && asked.join() === "1 8 4", `an export has it drawn at its size on paper (${asked.join()})`);
  check(s.doc.object(`${id}/pdf`)?.shape?.image === undefined, "and lets it go after");
  setPageDrawer(() => Promise.reject(new Error("no")));
  check((await withHeldImages(s.doc, () => s.doc.object(`${id}/pdf`)?.shape?.image)) === undefined, "one that can't be drawn has no picture, and nothing is thrown");
  setPageDrawer(null);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
