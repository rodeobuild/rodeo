// Node check of the viewport class overrides (viewportOverrides.ts). Run from web/: npx tsx src/app/viewportOverrides.check.ts

import assert from "node:assert/strict";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx, type BBox } from "@rodeo.build/vwx";
import { decodeGraphics, encodeGraphics, graphicPatch, graphicsOf, setGraphics, withClass, type Graphics } from "./viewportOverrides.ts";

// the text round-trips; a class with nothing set is left out; a damaged part is skipped
{
  const g: Graphics = new Map([
    [7, { fill: 12, pen: 3, weight: 25, opacity: 60 }],
    [2, { fill: 4 }],
    [9, {}],
  ]);
  const text = encodeGraphics(g);
  assert.equal(text, "2:4,,,;7:12,3,25,60");
  const back = decodeGraphics(text);
  assert.deepEqual([...back.keys()], [2, 7]);
  assert.deepEqual(back.get(7), { fill: 12, pen: 3, weight: 25, opacity: 60 });
  assert.deepEqual(back.get(2), { fill: 4, pen: undefined, weight: undefined, opacity: undefined });
  // a part with a bad number is skipped, the others still apply
  const damaged = decodeGraphics("3:x,,,;4:,,,150;5:,8,,50;bogus;6:-1,,,");
  assert.deepEqual([...damaged.keys()], [5]);
  assert.equal(damaged.get(5)?.pen, 8);
  assert.equal(damaged.get(5)?.opacity, 50);
  assert.equal(encodeGraphics(new Map()), "");
}

// what an override sets: only the settings switched on
{
  const colours = ["#000000", "#ff0000", "#00ff00", "#0000ff"];
  const colour = (i: number): string => colours[i] ?? "#ffffff";
  const fillOnly = graphicPatch({ fill: 1 }, colour);
  assert.deepEqual(fillOnly.attrs, {});
  assert.deepEqual(fillOnly.style, { fillFore: "#ff0000", fillBack: "#ff0000" });
  const all = graphicPatch({ fill: 1, pen: 3, weight: 50, opacity: 40 }, colour);
  assert.deepEqual(all.attrs, { lineWeight: 50, fillOpacity: 40, penOpacity: 40 });
  assert.deepEqual(all.style, { fillFore: "#ff0000", fillBack: "#ff0000", pen: "#0000ff" });
  assert.deepEqual(graphicPatch({ weight: 0 }, colour).attrs, { lineWeight: 0 });
}

assert.equal(withClass(new Map(), 3, {}).size, 0, "nothing set is no override");
assert.equal(withClass(new Map([[3, { fill: 1 }]]), 3, {}).size, 0, "clearing a class drops it");

// stored in the drawing: attached to the viewport, read back, one revision per change
{
  const s = openVwx(blankDrawing("mm"));
  const design = s.doc.layers().find((l) => l.kind !== "sheet")!.id;
  const sheet = s.createLayer("A-1", "sheet");
  const box: BBox = { x0: 0, y0: 0, x1: 200, y1: 100 };
  const vp = s.createViewport(sheet, { scale: 100, box, at: { x: 0, y: 0 }, layers: [{ id: design, visibility: "visible" }], classes: [] });
  assert.deepEqual([...graphicsOf(s.doc, vp).keys()], []);
  const before = s.doc.revision();
  s.batch(() => setGraphics(s, vp, new Map([[2, { fill: 1, weight: 25 }]])));
  assert.ok(s.doc.revision() > before, "a change moves the revision");
  const got = graphicsOf(s.doc, vp);
  assert.deepEqual(got.get(2), { fill: 1, weight: 25, pen: undefined, opacity: undefined });
  s.batch(() => setGraphics(s, vp, new Map([[2, { pen: 5 }], [4, { opacity: 30 }]])));
  assert.deepEqual([...graphicsOf(s.doc, vp).keys()], [2, 4]);
  assert.equal(graphicsOf(s.doc, vp).get(2)?.fill, undefined);
  // a second viewport starts with none of them
  const vp2 = s.createViewport(sheet, { scale: 50, box, at: { x: 0, y: 0 }, layers: [{ id: design, visibility: "visible" }], classes: [] });
  assert.equal(graphicsOf(s.doc, vp2).size, 0);
  // the saved bytes read the overrides back
  const reopened = openVwx(s.doc.toBytes());
  const viewport = reopened.doc.viewport(vp);
  assert.ok(viewport, "the viewport is in the saved drawing");
  assert.deepEqual(graphicsOf(reopened.doc, vp).get(4), { fill: undefined, pen: undefined, weight: undefined, opacity: 30 });
}

console.log("viewportOverrides.check: all checks passed");
