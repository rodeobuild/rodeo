// Checks that every plan export carries a PDF page placed in a drawing, or says it left it out, and that none of the Rust
// module's exports writes such a drawing without it. The page's drawing itself needs a canvas, so a stand-in PNG is used here.
// The drawings are made up (vwx's placedPdf.fixtures.ts). Run from web/:
//   node --expose-gc --import tsx src/app/placedPages.check.ts

import { readFileSync } from "node:fs";
import { encodePng } from "@rodeo.build/codecs";
import { exportDxfHeld, exportDxfParts } from "@rodeo.build/dxf/write";
import { openPdf } from "@rodeo.build/pdf/read";
import { exportPdf, exportPdfHeld, layersPage, layersPageHeld } from "@rodeo.build/pdf/write";
import { exportSvg, exportSvgHeld } from "@rodeo.build/svg/write";
import { openVwx } from "@rodeo.build/vwx";
import { setPageDrawer, withHeldImages } from "@rodeo.build/vwx/held";
import { addPlacedPdf, pdfDrawing } from "../../packages/vwx/src/placedPdf.fixtures.ts";
import { wasm } from "@rodeo.build/vwx/wasm";
import { writeAs } from "../convert/write.ts";
import type { HeadlessDrawing } from "../convert/types.ts";
import { onPage } from "./placedPages.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../../packages/vwx/vwx.wasm", import.meta.url)));
const png = encodePng(2, 2, 3, Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]));
const drawn = <T>(doc: Parameters<typeof withHeldImages>[0], fn: () => T | Promise<T>): Promise<T> => {
  setPageDrawer(async () => png);
  return withHeldImages(doc, fn).finally(() => setPageDrawer(null));
};

const BASE = { width: 4000, height: 2000, at: { x: 1000, y: 500 } };
const upright = pdfDrawing();
const uprightId = addPlacedPdf(upright.s, upright.layer, BASE);
const turned = pdfDrawing();
addPlacedPdf(turned.s, turned.layer, { ...BASE, angle: 90 });

// ---- carried ------------------------------------------------------------------------------------------------------------

{
  const page = await drawn(upright.s.doc, () => layersPage(upright.s.doc, [upright.layer], 50));
  // 4000 by 2000 mm at 1:50 is 80 by 40 mm on paper
  const k = 72 / 25.4;
  const cm = /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) [-\d.]+ [-\d.]+ cm\s+\/\S+ Do/.exec(page?.content ?? "");
  check(!!cm && Math.abs(+cm[1] - 80 * k) < 0.01 && +cm[2] === 0 && +cm[3] === 0 && Math.abs(+cm[4] - 40 * k) < 0.01, `the page a PDF, EPS or metafile is written from has it at its size (${cm?.slice(1).join(" ")})`);
  const t = await drawn(turned.s.doc, () => layersPage(turned.s.doc, [turned.layer], 50));
  const tm = /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) [-\d.]+ [-\d.]+ cm\s+\/\S+ Do/.exec(t?.content ?? "");
  check(!!tm && +tm[1] === 0 && Math.abs(+tm[2] - 80 * k) < 0.01 && Math.abs(+tm[3] + 40 * k) < 0.01 && +tm[4] === 0, `a turned one is turned (${tm?.slice(1).join(" ")})`);

  const notes: string[] = [];
  const pdf = await drawn(upright.s.doc, () => exportPdf(upright.s.doc, { notes }));
  const back = await (await openPdf(pdf)).page(0);
  check(back.pictures.length === 1 && notes.length === 0, "a PDF export has it as a picture, with nothing to say");

  const svg = await drawn(upright.s.doc, () => exportSvg(upright.s.doc, [upright.layer]));
  check(/<image /.test(svg) && !/matrix\(/.test(svg), "so does an SVG");
  const tsvg = await drawn(turned.s.doc, () => exportSvg(turned.s.doc, [turned.layer]));
  check(/matrix\(/.test(tsvg) && /<image /.test(tsvg), "where a turned one is placed through a matrix");
  upright.s.setAttributes([uprightId], { fillOpacity: 40, penOpacity: 40 });
  const faint = await drawn(upright.s.doc, () => exportSvg(upright.s.doc, [upright.layer]));
  check(/<g opacity="0?\.4"/.test(faint), "and one at 40 % is drawn at 40 %");
  upright.s.undo();
}

// ---- left out, and said -------------------------------------------------------------------------------------------------

{
  const doc = upright.s.doc;
  const drawing = { session: upright.s, name: "made-up.vwx", from: "vwx" } as unknown as HeadlessDrawing;
  for (const format of ["pdf", "svg", "dxf", "eps", "emf"]) {
    const { notes, bytes } = await writeAs(drawing, format);
    check(bytes.length > 0 && notes.some((n) => /picture|image/.test(n)), `with nothing to draw it, a converted ${format.toUpperCase()} says so (${notes.join("; ")})`);
  }
  const report: Record<string, number> = {};
  await drawn(doc, () => exportDxfParts(doc, { report }));
  check(Object.entries(report).some(([why, n]) => /picture/.test(why) && n === 1), "a DXF, which holds no pictures, says so drawn or not");
}

// ---- the module's own exports -------------------------------------------------------------------------------------------

{
  const plain = pdfDrawing();
  plain.s.addObject(plain.layer, { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 100 });
  const inSymbol = pdfDrawing();
  inSymbol.s.createSymbol([addPlacedPdf(inSymbol.s, inSymbol.layer, BASE)], "Logo");
  for (const [what, d, writes] of [["with none", plain, true], ["with one", upright, false], ["with one in a symbol", inSymbol, false]] as const) {
    const doc = openVwx(d.s.doc.toBytes(), "again.vwx").doc;
    const got = [exportPdfHeld(doc, {}, true), layersPageHeld(doc, [d.layer], 50, true), exportSvgHeld(doc, [d.layer], true), exportDxfHeld(doc, {}, true)].map((x) => x !== null && x !== undefined);
    check(got.every((g) => g === writes), `a drawing ${what} is ${writes ? "written by the module" : "handed over"} (PDF, page, SVG, DXF: ${got.join(" ")})`);
    const one = layersPage(openVwx(d.s.doc.toBytes(), "once.vwx").doc, [d.layer], 50);
    check(one !== null && one.images === (writes ? 0 : 1), `its page made in one call counts ${writes ? "no picture" : "the picture"}`);
  }
}

// ---- where the screen is on the page ------------------------------------------------------------------------------------

{
  const page = upright.s.doc.object(`${uprightId}/pdf`)!.shape!.page!;
  const at = onPage(page, [{ x: 10, y: 90 }, { x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 90 }]);
  const p = at?.({ x: 20, y: 50 });
  check(!!p && Math.abs(p.x - 0.5) < 1e-9 && Math.abs(p.y - 0.25) < 1e-9, "a point on screen is found on a turned page");
  check(onPage(page, [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 1 }]) === null, "a page with no area has none");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
