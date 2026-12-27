// Checks the ticks of a linear dimension (vwxDimension.ts) under Node. Run from web/:
//   npx tsx src/import/vwxDimension.check.ts
// Built in, with no file: a 848-byte dimension record laid out here at the offsets the page gives (the
// linear dimension of annotation.dimension.linear: points (5.5, 3.25) and (47, 11.75), a 6.5 mm offset,
// horizontal, a 79.375 mm size), with the children a linear dimension stores (three lines, a text, aux
// records). Its two ticks are checked against the POLYLINEs of Vectorworks' DWG export of that case, typed
// here as the DWG has them (mm). A radial dimension (two lines), an angular one (arcs) and a record of
// another size give no ticks.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { angularDimensionFacts, dimensionFactsOf, dimensionKindOf, dimensionTicks, linearDimensionFacts, radialDimensionFacts, type DimensionChild } from "@rodeo.build/vwx/vwxDimension";
import { Model, objectChildren } from "@rodeo.build/vwx/model";
import { parseDwg } from "@rodeo.build/dwg/read";
import type { Pt, Shape } from "@rodeo.build/vwx/types";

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

/** Children of these record types with nothing in them. */
const childrenOf = (types: readonly number[]): { type: number; data: Uint8Array }[] => types.map((type) => ({ type, data: new Uint8Array(4) }));
const LINEAR_CHILDREN = childrenOf([2, 2, 2, 11, 0, 76]);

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
  // the side a dimension line lies on: up, or to the right of a vertical one, whichever way the dimension runs
  const line = (x0: number, y0: number, x1: number, y1: number): { type: number; data: Uint8Array } => {
    const data = new Uint8Array(140);
    const dv = new DataView(data.buffer);
    [y0, x0, y1, x1].forEach((v, i) => dv.setFloat64(0x68 + 8 * i, v, true));
    return { type: 2, data };
  };
  const middle = (s: Shape): Pt => ({ x: (s.points[0].x + s.points[1].x) / 2, y: (s.points[0].y + s.points[1].y) / 2 });
  const cases: [string, Pt, Pt, Pt][] = [
    ["rightwards", { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 7 }],
    ["leftwards", { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 7 }],
    ["upwards", { x: 0, y: 0 }, { x: 0, y: 100 }, { x: 7, y: 0 }],
    ["downwards", { x: 0, y: 100 }, { x: 0, y: 0 }, { x: 7, y: 100 }],
    ["up and to the left", { x: 0, y: 0 }, { x: -60, y: 80 }, { x: 5.6, y: 4.2 }],
  ];
  for (const [way, a, b, foot] of cases) {
    const u = { x: (b.x - a.x) / 100, y: (b.y - a.y) / 100 };
    const ticks = dimensionTicks(dimensionRecord(a, b, 7, u, 1), LINEAR_CHILDREN);
    const m = ticks && middle(ticks[0]);
    check(!!m && near(m.x, foot.x) && near(m.y, foot.y), `an offset of 7 on a dimension that runs ${way} puts its first tick at (${foot.x}, ${foot.y})`);
  }
  // a drawing Rodeo saved before: the offset along the left-hand normal, its line drawn on the left
  const old = dimensionRecord({ x: 0, y: 0 }, { x: 0, y: 100 }, 7, { x: 0, y: 1 }, 1);
  const kids = [line(0, 0, -9, 0), line(0, 100, -9, 100), line(-7, 0, -7, 100)];
  const ticks = dimensionTicks(old, kids);
  check(!!ticks && near(middle(ticks[0]).x, -7), "the ticks go where the drawn dimension line is when the record puts it on the other side");
}

{
  // a radial dimension: two leader lines and no ticks
  const rec = dimensionRecord({ x: 10, y: 10 }, { x: 20, y: 10 }, 5, { x: 1, y: 0 }, 79.375);
  check(dimensionTicks(rec, childrenOf([2, 2, 11, 0, 76])) === null, "a dimension with two line children (a radial's leaders) gets no ticks");
}

{
  // an angular dimension: its arcs
  const rec = dimensionRecord({ x: 0, y: 40 }, { x: 40, y: 0 }, 25, { x: 0, y: 1 }, 79.375);
  check(dimensionTicks(rec, childrenOf([6, 6, 11, 0, 76])) === null, "a dimension with arc children (an angular one) gets no ticks");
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
function dimensionLines(data: Uint8Array, children: readonly DimensionChild[], textWidth: number): Shape[] | null {
  const f = linearDimensionFacts(data, children);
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
const LINEAR_KIDS = childrenOf([2, 2, 2, 11]);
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
  check(dimensionLines(rec, childrenOf([2, 2, 11]), 300) === null, "a dimension with fewer than three line children gets no dimension line");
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
      const f = linearDimensionFacts(r.data, objectChildren(r));
      if (!f) continue;
      const under = new Set(model.objects(layer.id).filter((x) => x.parentId === o.id).map((x) => x.id));
      const texts = model.objects(layer.id).filter((x) => x.type === 10 && x.shape?.kind === "text" && x.parentId && (under.has(x.parentId) || x.parentId === o.id));
      const textWidth = texts.reduce((w, t) => Math.max(w, t.shape?.bbox ? t.shape.bbox.x1 - t.shape.bbox.x0 : 0), 0);
      const pieces = dimensionLines(r.data, objectChildren(r), textWidth) ?? [];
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


// ---- angular, radius and diameter records --------------------------------------------------------------
// The kind at +0x9c tells them apart (0 linear, 3 radius, 4 diameter, 5 three-point angular). The built records below
// are the rosetta cases' own layouts, typed here: a three-point angular one with its vertex (0, 0) (the centre of its
// two arcs, stored (y, x) at +0xb0 of each arc), its measured points (40, 0) and (0, 40) and offset 25 along (-1, 0);
// a radius from (10, 10), the centre, to (20, 10) on the circle; and a diameter from (0, 10) to (20, 10).

/** A child record with the given type and a body holding `centre` (y, x) at +0xb0 when it is an arc. */
function arcChild(centre: Pt): { type: number; data: Uint8Array } {
  const d = new Uint8Array(210);
  const dv = new DataView(d.buffer);
  dv.setFloat64(0xb0, centre.y, true);
  dv.setFloat64(0xb8, centre.x, true);
  return { type: 6, data: d };
}

/** A dimension record of `kind` at +0x9c, with its fixed fields set as dimensionRecord sets them. */
function kindRecord(kind: number, p1: Pt, p2: Pt, offset: number, dir: Pt): Uint8Array {
  const d = dimensionRecord(p1, p2, offset, dir, 79.375);
  new DataView(d.buffer).setUint16(0x9c, kind, true);
  return d;
}

{
  // the kind is the u16 before the first point: a point whose low bytes are not zero (y 0.1 is 9a 99 ... in its first two
  // bytes) leaves it as it is, where a u32 would read 0x999a0005; private samples' points are mostly of this kind
  const rec = kindRecord(5, { x: 40.123456789, y: 0.1 }, { x: 0, y: 40 }, 25, { x: 0, y: 1 });
  check(dimensionKindOf(rec) === 5 && new DataView(rec.buffer).getUint32(0x9c, true) !== 5, "the kind is a u16: a first point with non-zero low bytes leaves it 5");
  check(dimensionKindOf(kindRecord(0, { x: 1.1, y: 2.2 }, { x: 3.3, y: 2.2 }, 1, { x: 1, y: 0 })) === 0, "a linear record with non-round points reads kind 0");
}

{
  const rec = kindRecord(5, { x: 40, y: 0 }, { x: 0, y: 40 }, 25, { x: 0, y: 1 });
  const kids = [arcChild({ x: 0, y: 0 }), arcChild({ x: 0, y: 0 }), { type: 11, data: new Uint8Array(204) }];
  check(dimensionKindOf(rec) === 5, "the three-point angular record's kind (+0x9c) reads as 5");
  const f = angularDimensionFacts(rec, kids);
  check(f !== null && f.kind === "angular", "a kind 5 record with arcs gives angular facts");
  if (f && f.kind === "angular") {
    check(f.a.x === 40 && f.a.y === 0 && f.b.x === 0 && f.b.y === 40, "the measured points (groups 13 and 14) read from +0x9e to +0xb6");
    check(f.vertex.x === 0 && f.vertex.y === 0, "the vertex (group 15) is the arcs' centre");
    check(Math.abs(f.arc.x + 25) < 1e-9 && Math.abs(f.arc.y) < 1e-9, "the arc point (group 10) is the vertex moved the offset along (-u.y, u.x), (-25, 0) as the DWG has it");
  }
  check(angularDimensionFacts(rec, [arcChild({ x: 0, y: 0 }), arcChild({ x: 1, y: 0 })]) === null, "arcs with different centres give no angular facts");
  check(angularDimensionFacts(rec, [{ type: 11, data: new Uint8Array(204) }]) === null, "a kind 5 record with no arc gives no angular facts");
  check(angularDimensionFacts(kindRecord(0, { x: 40, y: 0 }, { x: 0, y: 40 }, 25, { x: 0, y: 1 }), kids) === null, "a linear kind (0) is not angular, even with arcs");
  check(angularDimensionFacts(rec, [{ type: 2, data: new Uint8Array(140) }, arcChild({ x: 0, y: 0 })]) !== null, "a line child beside the arc does not stop the angular facts");
  const viaKind = dimensionFactsOf(rec, kids);
  check(viaKind !== null && "kind" in viaKind && viaKind.kind === "angular", "dimensionFactsOf gives the angular facts for kind 5");
}

{
  // a radius: the first point is the centre and the second is on the circle; the leaders are two lines
  const rad = kindRecord(3, { x: 10, y: 10 }, { x: 20, y: 10 }, 5, { x: 1, y: 0 });
  const dia = kindRecord(4, { x: 0, y: 10 }, { x: 20, y: 10 }, 5, { x: 1, y: 0 });
  const lines = [2, 2, 11, 0];
  const r = radialDimensionFacts(rad, lines);
  check(r !== null && r.kind === "radial" && r.diameter === false, "kind 3 gives a radius");
  check(r !== null && r.a.x === 10 && r.a.y === 10 && r.b.x === 20 && r.b.y === 10, "a radius's points (groups 10 and 15) read as the record stores them");
  const d = radialDimensionFacts(dia, lines);
  check(d !== null && d.kind === "radial" && d.diameter === true, "kind 4 gives a diameter");
  check(d !== null && d.a.x === 0 && d.b.x === 20, "a diameter's two points read the same way");
  check(radialDimensionFacts(rad, [2, 11, 0]) === null, "a radial record with one leader gives no radial facts");
  check(radialDimensionFacts(rad, [2, 2, 6, 11]) === null, "a radial record with an arc child gives no radial facts");
  check(radialDimensionFacts(kindRecord(3, { x: 1, y: 1 }, { x: 1, y: 1 }, 5, { x: 1, y: 0 }), lines) === null, "coincident points give no radial facts");
  check(radialDimensionFacts(kindRecord(5, { x: 10, y: 10 }, { x: 20, y: 10 }, 5, { x: 1, y: 0 }), lines) === null, "kind 5 is not radial");
  const viaRadial = dimensionFactsOf(rad, [{ type: 2, data: new Uint8Array(140) }, { type: 2, data: new Uint8Array(140) }]);
  check(viaRadial !== null && "kind" in viaRadial && viaRadial.kind === "radial", "dimensionFactsOf gives the radial facts for kind 3");
  const lin = dimensionRecord({ x: 5.5, y: 3.25 }, { x: 47, y: 11.75 }, 6.5, { x: 1, y: 0 }, 79.375);
  const linFacts = dimensionFactsOf(lin, LINEAR_CHILDREN);
  check(linFacts !== null && !("kind" in linFacts) && JSON.stringify(linFacts) === JSON.stringify(linearDimensionFacts(lin, LINEAR_CHILDREN)), "a linear record (kind 0) still gives the linear facts");
  check(dimensionKindOf(new Uint8Array(847)) === null, "a record that is not 848 bytes has no kind");
}

{
  // the rosetta cases: every angular and radius or diameter record's points are its DWG DIMENSION's, and a radius is
  // kind 3 beside the DWG's kind 4 (radius) and a diameter kind 4 beside the DWG's 3 (diameter)
  const rosetta = process.env.ROSETTA_DIR;
  if (rosetta) {
    const filesDir = `${rosetta}/files`;
    const cases = readdirSync(filesDir).filter((c) => existsSync(`${filesDir}/${c}/${c}.visible-only.dwg`) && existsSync(`${filesDir}/${c}/${c}.v2023.vwx`));
    let angularN = 0, angularOk = 0, radialN = 0, radialOk = 0;
    for (const c of cases) {
      const file = `${filesDir}/${c}/${c}.v2023.vwx`;
      const model = new Model(new Uint8Array(readFileSync(file)), file);
      const dwg = parseDwg(new Uint8Array(readFileSync(`${filesDir}/${c}/${c}.visible-only.dwg`)));
      const k = dwg.mmPerUnit ?? 1;
      const dwgDims = ((dwg as unknown as { dimensions?: { code: number; value: string }[][] }).dimensions ?? []).map((pairs) => {
        const pt = (code: number): Pt | undefined => {
          const x = pairs.find((p) => p.code === code);
          const y = pairs.find((p) => p.code === code + 10);
          return x && y ? { x: Number(x.value) * k, y: Number(y.value) * k } : undefined;
        };
        return { type: Number(pairs.find((p) => p.code === 70)?.value ?? NaN) & 7, p10: pt(10), p13: pt(13), p14: pt(14), p15: pt(15) };
      });
      const near = (p: Pt, q: Pt | undefined): boolean => !!q && Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
      for (const layer of model.layers()) for (const o of model.objects(layer.id)) {
        if (o.type !== 63) continue;
        const r = model.rec(o.id);
        if (!r) continue;
        const f = dimensionFactsOf(r.data, objectChildren(r));
        if (!f || !("kind" in f)) continue;
        if (f.kind === "angular") {
          angularN++;
          const d = dwgDims.find((dd) => dd.type === 5 && near(f.a, dd.p13) && near(f.b, dd.p14));
          if (d && near(f.vertex, d.p15) && near(f.arc, d.p10)) angularOk++;
        } else {
          radialN++;
          const d = dwgDims.find((dd) => (dd.type === 3 || dd.type === 4) && near(f.a, dd.p10) && near(f.b, dd.p15));
          if (d && d.type === (f.diameter ? 3 : 4)) radialOk++;
        }
      }
    }
    console.log(`rows: ${cases.length} cases, ${angularN} angular and ${radialN} radius or diameter records`);
    check(angularN > 0 && angularOk === angularN, `rosetta: each angular record's 13, 14, 15 and 10 are its DWG DIMENSION's (${angularOk} of ${angularN})`);
    check(radialN > 0 && radialOk === radialN, `rosetta: each radius or diameter's 10 and 15 are its DWG DIMENSION's, with the DWG kind it says (${radialOk} of ${radialN})`);
  }
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxDimension checks passed");
