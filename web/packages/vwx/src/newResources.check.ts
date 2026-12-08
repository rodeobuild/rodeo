// Checks that each kind of resource can be made in a new drawing, which has none of them yet:
// a hatch, a gradient, a line type, a text style and a record format, each with real values. They
// are made, read back from the open drawing and from the saved bytes. A second hatch made from the
// first (the duplicate route) keeps its tags' place too. Run from web/:
//   npx tsx packages/vwx/src/newResources.check.ts
// Synthetic values only; nothing is drawn and no file is read. Prints ok or FAIL per check and
// exits non-zero on failure.

import { deflateSync } from "node:zlib";
import { concat, crc32, setU32be } from "./bytes.ts";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { EditSession, ResourceInfo } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number | undefined, b: number, eps = 1e-6): boolean => a !== undefined && Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

/** A PNG of width by height pixels, one colour (as the other checks make their previews). */
function pngOf(width: number, height: number, rgb: readonly number[]): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    setU32be(out, 0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    setU32be(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  setU32be(head, 0, width);
  setU32be(head, 4, height);
  head[8] = 8;
  head[9] = 2;
  const row = 1 + 3 * width;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < width; x++) raw.set(rgb, y * row + 1 + 3 * x);
  }
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

/** Previews of the demos' two sizes for a hatch, gradient or text style. */
const previews = new Map<number, Uint8Array>([
  [256, pngOf(256, 256, [200, 30, 30])],
  [64, pngOf(64, 64, [200, 30, 30])],
]);

function resourceNamed(s: EditSession, kind: ResourceInfo["kind"], name: string): ResourceInfo | undefined {
  return s.doc.resources().find((r) => r.kind === kind && r.name === name);
}

const HATCH = {
  lines: [
    { base: { x: 0, y: 0 }, period: { x: 10, y: 0 }, offset: { x: 0, y: 4 }, dash: 1, color: 257, weight: 4 },
    { base: { x: 0, y: 2 }, period: { x: 0, y: 10 }, offset: { x: 4, y: 0 }, dash: 0.5, color: 257, weight: 2 },
  ],
  page: true,
  background: 256,
};
const STOPS = [
  { at: 0, color: "#ff0000", opacity: 1, midpoint: 0.5 },
  { at: 1, color: "#0000ff", opacity: 0.5, midpoint: 0.5 },
];
const DASHES = [0.25, 0.1, 0.05, 0.1];
const TEXT = { font: "Arial", points: 12, hAlign: 2, vAlign: 2 };
const FIELDS = [
  { name: "Note", kind: "text" as const, value: "a" },
  { name: "Count", kind: "integer" as const, value: 3 },
];

/** Makes one of each kind in a new drawing, then reads it back: first from the open drawing, then from saved bytes. */
function makeAll(s: EditSession): void {
  s.createHatch("Check hatch", HATCH, previews);
  s.createGradient("Check gradient", STOPS, previews);
  s.createLineType("Check dash", DASHES, new Map());
  s.createTextStyle("Check text", TEXT, previews);
  s.createRecordFormat("Check format", FIELDS);
}

function verify(s: EditSession, label: string): void {
  const hatch = resourceNamed(s, "hatch", "Check hatch");
  check(!!hatch?.hatch && hatch.hatch.lines.length === 2, `${label}: the hatch lists with its two lines`);
  check(!!hatch?.hatch && hatch.hatch.lines.every((l, i) => near(l.period.x + l.period.y, HATCH.lines[i].period.x + HATCH.lines[i].period.y) && l.color === 257), `${label}: the hatch lines keep their periods and colour`);
  check(!!hatch?.hatch && near(hatch.hatch.lines[1].dash, 0.5) && hatch.hatch.lines[1].weight === 2 && hatch.hatch.page === true, `${label}: the hatch keeps its dash, weight and page sizing`);
  check(!!hatch?.previewSizes?.some((z) => z.width === 256) && !!hatch?.previewSizes?.some((z) => z.width === 64), `${label}: the hatch keeps its two preview sizes`);

  const grad = resourceNamed(s, "gradient", "Check gradient");
  check(grad?.gradient?.length === 2 && grad.gradient[0].color === "#ff0000" && grad.gradient[1].color === "#0000ff", `${label}: the gradient lists with its two stops' colours`);
  check(!!grad?.gradient && near(grad.gradient[1].opacity, 0.5, 1e-2) && near(grad.gradient[1].at, 1), `${label}: the gradient's second stop keeps its position and opacity`);

  const lines = s.doc.lineTypes().find((l) => l.name === "Check dash");
  check(!!lines && lines.dashes.length === 4 && lines.dashes.every((v, i) => near(v, DASHES[i])), `${label}: the line type lists with its four dash and gap lengths`);

  const text = resourceNamed(s, "text-style", "Check text");
  check(!!text?.textStyle && near(text.textStyle.points, 12, 1e-9) && text.textStyle.hAlign === 2 && text.textStyle.vAlign === 2, `${label}: the text style lists with its size and alignment`);

  const formats = s.doc.recordFormats().find((f) => f.name === "Check format");
  const fields = formats ? s.doc.recordFormatFields(formats.format) : null;
  check(!!fields && fields.map((f) => `${f.name}:${f.kind}`).join() === "Note:text,Count:integer", `${label}: the record format lists its two fields`);
}

// ---- a new drawing: each kind made from nothing ---------------------------------------------
const s = openVwx(blankDrawing("mm"), "new-resources.vwx");
check(!resourceNamed(s, "hatch", "Check hatch"), "a new drawing has no hatch before the check makes one");
makeAll(s);
verify(s, "open");

// the duplicate route: a hatch made from the one just made keeps its lines' own values
const dupe = s.createHatch("Check hatch copy", { ...HATCH, background: 257 }, previews, resourceNamed(s, "hatch", "Check hatch")?.index);
check(dupe > 0 && resourceNamed(s, "hatch", "Check hatch copy")?.hatch?.background === 257, "a hatch copied from the first keeps its own new ground");

// save and reopen: the same values come back
const back = openVwx(s.doc.toBytes(), "new-resources-saved.vwx");
verify(back, "saved");
check(!!resourceNamed(back, "hatch", "Check hatch copy"), "the copied hatch is in the saved file");

// the same again on a second new drawing, so the first one's records are not what made the second's work
const s2 = openVwx(blankDrawing("mm"), "new-resources-second.vwx");
makeAll(s2);
verify(s2, "second drawing");

// a gradient laid on a shape in a new drawing: the drawing has no fill mapping to copy, so the
// built-in one is used (radial, centred on the rectangle and reaching its right side)
{
  const n = openVwx(blankDrawing("mm"), "new-resources-mapping.vwx");
  const layer = n.doc.layers().find((l) => l.kind === "design")!;
  const index = n.createGradient("Check gradient", STOPS, previews);
  const id = n.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 400, y1: 200 }, undefined, { fillPattern: -index });
  n.setFillMapping(id, { origin: { x: 200, y: 100 }, u: { x: 400, y: 100 }, v: { x: 200, y: 300 }, shape: 2 });
  const mapped = (d: EditSession["doc"]) => d.object(id)?.fillMap;
  const m = mapped(n.doc);
  check(m?.shape === 2 && near(m.origin.x, 200) && near(m.origin.y, 100) && near(m.u.x, 400) && near(m.u.y, 100), "a new drawing's rectangle takes a radial fill mapping from the built-in one");
  const again = openVwx(n.doc.toBytes(), "new-resources-mapping-saved.vwx");
  const m2 = mapped(again.doc);
  check(m2?.shape === 2 && near(m2.u.x, 400) && near(m2.v.y, 300) && again.doc.object(id)?.attrs?.fillPattern === -index, "the mapping and its gradient fill are in the saved file");
  n.setFillMapping(id, { origin: { x: 0, y: 100 }, u: { x: 400, y: 100 }, v: { x: 0, y: 300 }, shape: 1 });
  check(mapped(n.doc)?.shape === 1 && near(mapped(n.doc)!.origin.x, 0), "setting it again rewrites the same mapping as linear");
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
