// Node check of the viewport class overrides (viewportOverrides.ts and vwx's viewportGraphics.ts). Run from web/:
//   npx tsx src/app/viewportOverrides.check.ts
// It covers the stored text, the edit and its record, a copy into another drawing (classes by name), the
// hidden record, and the PDF and SVG a sheet with a red pen override writes (the red is in the output).

import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type BBox, type EditSession } from "@rodeo.build/vwx";
import { decodeGraphics, encodeGraphics, graphicAttrs, graphicsOf, isInternalRecord, VIEWPORT_GRAPHICS_FORMAT, type Graphics } from "@rodeo.build/vwx/viewportGraphics";
import { exportPdf } from "@rodeo.build/pdf/write";
import { exportSvg } from "@rodeo.build/svg/write";
import { prepareGraphicsPaste, setGraphics, withClass } from "./viewportOverrides.ts";

// the stored text: by class name, percent-encoded; a bare number is read as an index (the first form)
{
  const names = new Map<number, string>([
    [7, "Walls: brick, 2"],
    [2, "Doors"],
  ]);
  const g: Graphics = new Map([
    [7, { fill: 12, pen: 3, weight: 25, opacity: 60 }],
    [2, { fill: 4 }],
    [9, {}],
  ]);
  const text = encodeGraphics(g, (i) => names.get(i));
  assert.equal(text, "=Doors:4,,,;=Walls%3A%20brick%2C%202:12,3,25,60");
  const back = decodeGraphics(text);
  assert.deepEqual(back, [
    { name: "Doors", graphic: { fill: 4 } },
    { name: "Walls: brick, 2", graphic: { fill: 12, pen: 3, weight: 25, opacity: 60 } },
  ]);
  // a class with no name in the drawing is left out
  assert.equal(encodeGraphics(g, () => undefined), "");
  // the first form (an index) still reads
  assert.deepEqual(decodeGraphics("2:4,,,"), [{ index: 2, graphic: { fill: 4 } }]);
  // a damaged part is skipped; the rest still apply
  const damaged = decodeGraphics("3:x,,,;4:,,,150;=Pen:,8,,50;bogus;6:-1,,,;=%E0%A4%A:,,5,");
  assert.deepEqual(
    damaged.map((d) => d.name ?? d.index),
    ["Pen"],
  );
  assert.equal(encodeGraphics(new Map(), () => "x"), "");
  assert.equal(isInternalRecord(VIEWPORT_GRAPHICS_FORMAT), true, "the overrides record is internal");
  assert.equal(isInternalRecord("Rodeo Associated Dimension"), false);
}

// what an override sets, as attributes (palette indices, weight, opacity); only what is set changes
{
  const attrs = { penFore: 1, fillFore: 2, fillBack: 2, lineWeight: 10, fillOpacity: 100, penOpacity: 100, fillPattern: 1 } as Parameters<typeof graphicAttrs>[0];
  assert.deepEqual(graphicAttrs(attrs, { fill: 5 }), { ...attrs, fillFore: 5, fillBack: 5 });
  assert.deepEqual(graphicAttrs(attrs, { pen: 9, weight: 0, opacity: 40 }), { ...attrs, penFore: 9, lineWeight: 0, fillOpacity: 40, penOpacity: 40 });
  assert.equal(graphicAttrs(null, { pen: 9 }), null);
}

assert.equal(withClass(new Map(), 3, {}).size, 0, "nothing set is no override");
assert.equal(withClass(new Map([[3, { fill: 1 }]]), 3, {}).size, 0, "clearing a class drops it");

// stored in the drawing: attached to the viewport, read back, one revision per change
const design = (s: EditSession): string => s.doc.layers().find((l) => l.kind !== "sheet")!.id;
{
  const s = openVwx(blankDrawing("mm"));
  const cls = s.doc.classes()[0].index;
  const clsName = s.doc.classes()[0].name;
  const sheet = s.createLayer("A-1", "sheet");
  const box: BBox = { x0: 0, y0: 0, x1: 200, y1: 100 };
  const vp = s.createViewport(sheet, { scale: 100, box, at: { x: 0, y: 0 }, layers: [{ id: design(s), visibility: "visible" }], classes: [{ index: cls, visibility: "visible" }] });
  assert.equal(graphicsOf(s.doc, vp).size, 0);
  const before = s.doc.revision();
  s.batch(() => setGraphics(s, vp, new Map([[cls, { fill: 1, weight: 25 }]])));
  assert.ok(s.doc.revision() > before, "a change moves the revision");
  assert.deepEqual(graphicsOf(s.doc, vp).get(cls), { fill: 1, weight: 25 });
  s.batch(() => setGraphics(s, vp, new Map([[cls, { pen: 5 }]])));
  assert.equal(graphicsOf(s.doc, vp).get(cls)?.fill, undefined);
  // the record is internal, so no record list shows it; the stored text keys the class by name
  const rec = s.doc.records(vp).find((r) => r.name === VIEWPORT_GRAPHICS_FORMAT);
  assert.ok(rec, "the record is attached");
  assert.equal(rec.fields[0].value, `=${encodeURIComponent(clsName)}:,5,,`);
  // a second viewport starts with none of them (a template's overrides are not copied)
  const vp2 = s.createViewport(sheet, { scale: 50, box, at: { x: 0, y: 0 }, layers: [{ id: design(s), visibility: "visible" }], classes: [{ index: cls, visibility: "visible" }] });
  assert.equal(graphicsOf(s.doc, vp2).size, 0);
  // the saved bytes read the overrides back
  const reopened = openVwx(s.doc.toBytes());
  assert.ok(reopened.doc.viewport(vp), "the viewport is in the saved drawing");
  assert.equal(graphicsOf(reopened.doc, vp).get(cls)?.pen, 5);
}

// a copy into another drawing: the overrides follow the class by name, whatever its index there
{
  const a = openVwx(blankDrawing("mm"));
  const clsIndex = a.createClass("Target");
  const cls = { index: clsIndex, name: "Target" };
  const sheetA = a.createLayer("A-1", "sheet");
  const vpA = a.createViewport(sheetA, { scale: 100, box: { x0: 0, y0: 0, x1: 200, y1: 100 }, at: { x: 0, y: 0 }, layers: [{ id: design(a), visibility: "visible" }], classes: [{ index: cls.index, visibility: "visible" }] });
  const [red] = a.addColors(["#ff0000"]);
  a.batch(() => setGraphics(a, vpA, new Map([[cls.index, { pen: red, weight: 60 }]])));
  const data = a.copyObjects([vpA]);

  const b = openVwx(blankDrawing("mm"));
  // the drawing has other classes first, so the class's index there differs from its index in a
  b.createClass("Other A");
  b.createClass("Other B");
  const sheetB = b.createLayer("A-1", "sheet");
  // as the Paste command does it: the overrides format first, then the paste (in one batch)
  const pasted = b.batch(() => {
    prepareGraphicsPaste(b, data);
    return b.pasteObjects(sheetB, data, 0, 0);
  });
  const vpB = pasted.find((id) => b.doc.viewport(id));
  assert.ok(vpB, "the viewport was pasted");
  const indexB = b.doc.classes().find((k) => k.name === cls.name)!.index;
  assert.notEqual(indexB, cls.index, "the class has another index in the other drawing");
  const g = graphicsOf(b.doc, vpB!).get(indexB);
  assert.ok(g, "the override is on the class of the same name");
  assert.equal(g.weight, 60);
  assert.equal(b.doc.color(g.pen!).toLowerCase(), "#ff0000");
}

// PDF and SVG of a sheet: the viewport's red pen is in the output, and not without the override
{
  const build = (withRed: boolean): EditSession => {
    const s = openVwx(blankDrawing("mm"));
    const cls = s.doc.classes()[0];
    const d = design(s);
    s.addObject(d, { kind: "rect", x0: 0, y0: 0, x1: 40000, y1: 30000 }, cls.index);
    const sheet = s.createLayer("A-1", "sheet");
    const vp = s.createViewport(sheet, { scale: 100, box: { x0: 0, y0: 0, x1: 400, y1: 300 }, at: { x: 20000, y: 15000 }, layers: [{ id: d, visibility: "visible" }], classes: [{ index: cls.index, visibility: "visible" }] });
    if (withRed) {
      const [red] = s.addColors(["#ff0000"]);
      s.batch(() => setGraphics(s, vp, new Map([[cls.index, { pen: red }]])));
    }
    return s;
  };
  const pdfText = (bytes: Uint8Array): string => {
    const buf = Buffer.from(bytes);
    const text = buf.toString("latin1");
    const parts = [text];
    const re = /stream\r?\n/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const start = m.index + m[0].length;
      const end = text.indexOf("endstream", start);
      if (end < 0) break;
      try {
        parts.push(inflateSync(buf.subarray(start, end)).toString("latin1"));
      } catch {
        // not a deflate stream
      }
    }
    return parts.join("\n");
  };
  const RED_PDF = /(^|\s)1(\.0+)?\s+0(\.0+)?\s+0(\.0+)?\s+(RG|rg)\b/m;

  const plain = build(false);
  const red = build(true);
  const sheetOf = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "sheet")!.id;

  assert.equal(RED_PDF.test(pdfText(exportPdf(plain.doc))), false, "PDF: no red without the override");
  assert.equal(RED_PDF.test(pdfText(exportPdf(red.doc))), true, "PDF: the viewport's red pen is written");

  const svgPlain = exportSvg(plain.doc, [sheetOf(plain)]);
  const svgRed = exportSvg(red.doc, [sheetOf(red)]);
  assert.equal(/#ff0000/i.test(svgPlain), false, "SVG: no red without the override");
  assert.equal(/#ff0000/i.test(svgRed), true, "SVG: the viewport's red pen is written");
}

console.log("viewportOverrides.check: all checks passed");
