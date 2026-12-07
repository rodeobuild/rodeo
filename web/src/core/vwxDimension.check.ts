// Checks the ticks of a linear dimension (vwxDimension.ts) under Node. Run from web/:
//   npx tsx src/core/vwxDimension.check.ts
// Built in, with no file: a 848-byte dimension record laid out here at the offsets the page gives (the
// linear dimension of annotation.dimension.linear: points (5.5, 3.25) and (47, 11.75), a 6.5 mm offset,
// horizontal, a 79.375 mm size), with the children a linear dimension stores (three lines, a text, aux
// records). Its two ticks are checked against the POLYLINEs of Vectorworks' DWG export of that case, typed
// here as the DWG has them (mm). A radial dimension (two lines), an angular one (arcs) and a record of
// another size give no ticks.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dimensionTicks, linearDimensionFacts } from "./vwxDimension.ts";
import { Model, objectChildren } from "./model.ts";
import { parseDwg } from "../import/dwg.ts";
import type { Pt, Shape } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

/** A type-63 record of 848 bytes with its fixed fields set (points (y, x), offset, direction (y, x), size). */
function dimensionRecord(p1: Pt, p2: Pt, offset: number, dir: Pt, size: number): Uint8Array {
  const d = new Uint8Array(848);
  const dv = new DataView(d.buffer);
  dv.setFloat64(0x9e, p1.y, true);
  dv.setFloat64(0xa6, p1.x, true);
  dv.setFloat64(0xae, p2.y, true);
  dv.setFloat64(0xb6, p2.x, true);
  dv.setFloat64(0xbe, offset, true);
  dv.setFloat64(0xc6, dir.y, true);
  dv.setFloat64(0xce, dir.x, true);
  dv.setFloat64(0xe6, size, true);
  return d;
}

const LINEAR_CHILDREN = [2, 2, 2, 11, 0, 76];

/** The ticks as the DWG has them: the first at the first measured point, the second at the second. */
const DWG_TICKS: [Pt, Pt][] = [
  [
    { x: 61.62660075668221, y: 65.87660075668221 },
    { x: -50.62660075668221, y: -46.37660075668221 },
  ],
  [
    { x: -9.126600756682215, y: -46.3766007566822 },
    { x: 103.12660075668222, y: 65.8766007566822 },
  ],
];

/** True when the tick's two ends are the DWG's two, in either order. */
function sameEnds(s: Shape, want: [Pt, Pt]): boolean {
  const [a, b] = s.points;
  const at = (p: Pt, q: Pt): boolean => near(p.x, q.x) && near(p.y, q.y);
  return (at(a, want[0]) && at(b, want[1])) || (at(a, want[1]) && at(b, want[0]));
}

{
  const rec = dimensionRecord({ x: 5.5, y: 3.25 }, { x: 47, y: 11.75 }, 6.5, { x: 1, y: 0 }, 79.375);
  const ticks = dimensionTicks(rec, LINEAR_CHILDREN);
  check(ticks !== null && ticks.length === 2, "a linear dimension gives two ticks");
  if (ticks) {
    check(ticks.every((s) => s.kind === "line" && s.points.length === 2 && !s.closed), "each tick is a two-point line");
    check(sameEnds(ticks[0], DWG_TICKS[0]), "the first tick is the DWG's, to 1e-9 mm, at the dimension line's end (5.5, 9.75)");
    check(sameEnds(ticks[1], DWG_TICKS[1]), "the second tick is the DWG's, to 1e-9 mm, at (47, 9.75)");
    const [a, b] = ticks[0].points;
    check(near(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), "a tick runs at 45 degrees to the dimension line");
    check(ticks[0].bbox !== null && near(ticks[0].bbox.x1, Math.max(a.x, b.x)) && near(ticks[0].bbox.y0, Math.min(a.y, b.y)), "a tick's bounds are its ends'");
  }
}

{
  // a radial dimension: two leader lines and no ticks
  const rec = dimensionRecord({ x: 10, y: 10 }, { x: 20, y: 10 }, 5, { x: 1, y: 0 }, 79.375);
  check(dimensionTicks(rec, [2, 2, 11, 0, 76]) === null, "a dimension with two line children (a radial's leaders) gets no ticks");
}

{
  // an angular dimension: its arcs
  const rec = dimensionRecord({ x: 0, y: 40 }, { x: 40, y: 0 }, 25, { x: 0, y: 1 }, 79.375);
  check(dimensionTicks(rec, [6, 6, 11, 0, 76]) === null, "a dimension with arc children (an angular one) gets no ticks");
}

{
  check(dimensionTicks(new Uint8Array(847), LINEAR_CHILDREN) === null, "a record that is not 848 bytes gets no ticks");
  const rec = dimensionRecord({ x: 5.5, y: 3.25 }, { x: 47, y: 11.75 }, 6.5, { x: 1, y: 0 }, 79.375);
  new DataView(rec.buffer).setFloat64(0xc6, 0.5, true);
  check(dimensionTicks(rec, LINEAR_CHILDREN) === null, "a direction that is not a unit vector gets no ticks");
}

// ---- Vectorworks' DWG export of the dimension line -------------------------------------------------------
// The DWG export redraws a linear dimension's line from the record instead of writing its stored children, and
// this is its rule, kept here as the check's own model of the export (Rodeo draws the stored children, which
// follow the dimension standard: in private samples they run 1, 0.02, 0.04 or 3 times the +0xe6 size past the
// ends, so this rule is the export's, not the drawing's). With s the size (+0xe6) and g = 181/128 s (a fixed-point
// square root of two: the 45-degree tick's reach along the line), three pieces when the text is no wider than the
// span, five overlapping ones when it is wider.
const DIM_SIZE = 0xe6;
const f64At = (d: Uint8Array, at: number): number => new DataView(d.buffer, d.byteOffset + at, 8).getFloat64(0, true);
/**
 * The pieces of a linear dimension's dimension line, in millimetres, as two-point line shapes that replace its
 * stored line children in Vectorworks' DWG export. `textWidth` is the width of its text (its frame, in millimetres); when it is wider
 * than the measured span, the text sits outside the span and the line has five pieces, otherwise three.
 * Null when the record is not a linear dimension's (linearDimensionFacts), its size (+0xe6) is not a length,
 * or the text width is not a number.
 */
function dimensionLines(data: Uint8Array, childTypes: readonly number[], textWidth: number): Shape[] | null {
  const f = linearDimensionFacts(data, childTypes);
  if (!f) return null;
  const size = f64At(data, DIM_SIZE);
  if (!(Number.isFinite(size) && size > 0) || !(textWidth >= 0)) return null;
  const { a, u, offset } = f;
  const span = (f.b.x - f.a.x) * u.x + (f.b.y - f.a.y) * u.y;
  const reach = (size * 181) / 128;
  const normal = { x: -u.y, y: u.x };
  // a point of the dimension line `t` millimetres along it from the first measured point
  const at = (t: number): Pt => ({ x: a.x + t * u.x + offset * normal.x, y: a.y + t * u.y + offset * normal.y });
  const pieces: [number, number][] =
    textWidth > span
      ? [
          [0, span],
          [-2 * reach, -reach],
          [-reach, size],
          [span - size, span + reach],
          [span + reach, span + 2 * reach],
        ]
      : ([
          [-size, reach],
          [reach, span - reach],
          [span - reach, span + size],
        ] as [number, number][]).filter(([t0, t1]) => t1 > t0);
  return pieces.map(([t0, t1]) => {
    const points = [at(t0), at(t1)];
    return {
      kind: "line",
      points,
      closed: false,
      bbox: {
        x0: Math.min(points[0].x, points[1].x),
        y0: Math.min(points[0].y, points[1].y),
        x1: Math.max(points[0].x, points[1].x),
        y1: Math.max(points[0].y, points[1].y),
      },
    };
  });
}


// ---- the dimension line's pieces (dimensionLines) ---------------------------------------------------------
// The DWG's dimension-line LINEs of each case, typed as the DWG has them (mm, full precision), with the text
// width Rodeo's text frame gives (mm). Each record below is the one the case stores.
const SIZE = 79.375;
const LINEAR_KIDS = [2, 2, 2, 11];
const DWG_LINES: { name: string; p1: Pt; p2: Pt; offset: number; textWidth: number; pieces: [number, number][] }[] = [
  {
    name: "annotation.dimension.linear (text wider than the span: five pieces)",
    p1: { x: 5.5, y: 3.25 }, p2: { x: 47, y: 11.75 }, offset: 6.5, textWidth: 485.6,
    pieces: [[5.5, 47], [159.2412109375, 271.482421875], [-106.74121093749999, -218.98242187499997], [-32.375, 159.2412109375], [84.875, -106.74121093749999]],
  },
  {
    name: "annotation.dimension.associative (five pieces)",
    p1: { x: 0, y: 0 }, p2: { x: 40, y: 0 }, offset: -8, textWidth: 239.7,
    pieces: [[0, 40], [152.2412109375, 264.482421875], [-112.24121093749999, -224.48242187499997], [-39.375, 152.2412109375], [79.375, -112.24121093749999]],
  },
  {
    name: "document.units.mm (text narrower than the span: three pieces)",
    p1: { x: 25.4, y: 50.8 }, p2: { x: 406.4, y: 50.8 }, offset: -25.4, textWidth: 297.8,
    pieces: [[-53.975, 137.64121093749998], [137.64121093749998, 294.1587890625], [294.1587890625, 485.775]],
  },
  {
    name: "document.layer_scale.1_50 (three pieces)",
    p1: { x: 0, y: 0 }, p2: { x: 2000, y: 0 }, offset: -300, textWidth: 395.9,
    pieces: [[-79.375, 112.24121093749999], [112.24121093749999, 1887.7587890625], [1887.7587890625, 2079.375]],
  },
];
for (const c of DWG_LINES) {
  const rec = dimensionRecord(c.p1, c.p2, c.offset, { x: 1, y: 0 }, SIZE);
  const got = dimensionLines(rec, LINEAR_KIDS, c.textWidth) ?? [];
  // each piece is the DWG's line between the two x positions, on the dimension line (y = offset line)
  const want = c.pieces.map(([x0, x1]) => ({ a: { x: x0, y: c.p1.y + c.offset }, b: { x: x1, y: c.p1.y + c.offset } }));
  const same = got.length === want.length && want.every((w) => got.some((s) => sameEnds(s, [w.a, w.b])));
  check(same, `${c.name}: its ${want.length} dimension-line pieces are the DWG's, to 1e-9 mm`);
}

{
  // a text wider than the span gives five pieces, narrower gives three
  const rec = dimensionRecord({ x: 0, y: 0 }, { x: 381, y: 0 }, -25.4, { x: 1, y: 0 }, SIZE);
  check(dimensionLines(rec, LINEAR_KIDS, 300)?.length === 3, "a text narrower than a 381 mm span gives three pieces");
  check(dimensionLines(rec, LINEAR_KIDS, 400)?.length === 5, "a text wider than a 381 mm span gives five pieces");
  check(dimensionLines(rec, [2, 2, 11], 300) === null, "a dimension with fewer than three line children gets no dimension line");
  check(dimensionLines(rec, LINEAR_KIDS, NaN) === null, "a text width that is not a number gets no dimension line");
}

// ---- the public corpus, when given (ROSETTA_DIR) ---------------------------------------------------------
// Every linear dimension of the 2023 saves that has a visible-only DWG: its dimension-line LINEs on the
// Dimension layer are matched against the pieces, both ways, to 1e-6 mm.
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const filesDir = `${rosetta}/files`;
  const cases = readdirSync(filesDir).filter((c) => existsSync(`${filesDir}/${c}/${c}.visible-only.dwg`) && existsSync(`${filesDir}/${c}/${c}.v2023.vwx`));
  let rows = 0;
  let bad = 0;
  for (const c of cases) {
    const file = `${filesDir}/${c}/${c}.v2023.vwx`;
    const model = new Model(new Uint8Array(readFileSync(file)), file);
    const dwg = parseDwg(new Uint8Array(readFileSync(`${filesDir}/${c}/${c}.visible-only.dwg`)));
    const k = dwg.mmPerUnit ?? 1;
    for (const layer of model.layers()) for (const o of model.objects(layer.id)) {
      if (o.type !== 63) continue;
      const r = model.rec(o.id);
      if (!r) continue;
      const f = linearDimensionFacts(r.data, objectChildren(r).map((x) => x.type));
      if (!f) continue;
      const under = new Set(model.objects(layer.id).filter((x) => x.parentId === o.id).map((x) => x.id));
      const texts = model.objects(layer.id).filter((x) => x.type === 10 && x.shape?.kind === "text" && x.parentId && (under.has(x.parentId) || x.parentId === o.id));
      const textWidth = texts.reduce((w, t) => Math.max(w, t.shape?.bbox ? t.shape.bbox.x1 - t.shape.bbox.x0 : 0), 0);
      const pieces = dimensionLines(r.data, objectChildren(r).map((x) => x.type), textWidth) ?? [];
      // the dimension line: the DWG's LINEs on the Dimension layer whose ends lie on the line through the measured points
      const n = { x: -f.u.y, y: f.u.x };
      const onLine = (p: Pt) => Math.abs((p.x - f.a.x) * n.x + (p.y - f.a.y) * n.y - f.offset) < 1e-6;
      const dwgLines = (dwg.entities as unknown as { type: string; layer?: string; shape: { a?: Pt; b?: Pt } }[])
        .filter((e) => e.type === "LINE" && e.layer === "Dimension" && e.shape.a && e.shape.b)
        .map((e) => ({ a: { x: e.shape.a!.x * k, y: e.shape.a!.y * k }, b: { x: e.shape.b!.x * k, y: e.shape.b!.y * k } }))
        .filter((l) => onLine(l.a) && onLine(l.b));
      const near = (p: Pt, q: Pt) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
      const sameLine = (s: Shape, l: { a: Pt; b: Pt }) => {
        const [p, q] = s.points;
        return (near(p, l.a) && near(q, l.b)) || (near(p, l.b) && near(q, l.a));
      };
      const ok = pieces.length === dwgLines.length && pieces.every((s) => dwgLines.some((l) => sameLine(s, l))) && dwgLines.every((l) => pieces.some((s) => sameLine(s, l)));
      rows++;
      if (!ok) bad++;
      console.log(`row ${c} dimension ${o.id.slice(0, 8)}: text ${textWidth.toFixed(1)} mm, span ${((f.b.x - f.a.x) * f.u.x + (f.b.y - f.a.y) * f.u.y).toFixed(2)} mm; rodeo ${pieces.length} pieces, dwg ${dwgLines.length} | ${ok ? "agrees" : "DIFFERS"}`);
    }
  }
  check(rows > 0, `rosetta: ${rows} linear dimensions read`);
  check(bad === 0, `rosetta: every linear dimension's pieces are the DWG's dimension-line LINEs (${bad} differ)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxDimension checks passed");
