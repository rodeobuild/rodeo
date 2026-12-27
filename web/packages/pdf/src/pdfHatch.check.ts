// Checks that Export PDF draws a named hatch's lines over its ground as the canvas does, clipped to the shape, and that a
// gradient is a PDF shading (axial or radial, with its stops and its place). The file is read back: the content streams
// are uncompressed, so each hatch family's stroked segments are parsed by colour and compared in page points with the
// canvas's lines (hatchLines.ts hatchStrokes) placed by the object's own outline, to 0.002 pt (the writer's three decimals).
// Run from web/:
//   npx tsx packages/pdf/src/pdfHatch.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { FillMapping, GradientStop, HatchFill, Pt } from "@rodeo.build/vwx/types";
import { hatchStrokes } from "@rodeo.build/vwx/hatchLines";
import { inflateSync } from "node:zlib";
import { exportPdf } from "./write.ts";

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

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The writer's rounding, in page points: three decimals, so half a thousandth of a point each way. */
const TOL_PT = 0.002;

/** Two line families: a solid red one of weight 1 mil and a dashed blue one of weight 2 mils, over a white ground. */
function twoFamilies(colour: (css: string) => number): HatchFill {
  return {
    page: false,
    background: colour("#ffffff"),
    lines: [
      { base: { x: 0, y: 0 }, period: { x: 38.1, y: 57.15 }, offset: { x: 6.35, y: -19.05 }, dash: 1, color: colour("#ff0000"), weight: 1 },
      { base: { x: 0, y: 12.7 }, period: { x: -31.75, y: 76.2 }, offset: { x: 12.7, y: 3.175 }, dash: 0.4, color: colour("#0000ff"), weight: 2 },
    ],
  };
}

const num = (v: number): string => String(Number(v.toFixed(3)));
/** A colour as the "r g b" operands the content writes it with. */
function operandsOf(css: string): string {
  const v = parseInt(css.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => num(c / 255)).join(" ");
}

/** A page's subpaths by stroke colour (the operands set by RG), and the subpaths of its B and f fills. */
function readContent(text: string): { strokes: Map<string, Pt[][]>; fills: Pt[][] } {
  const strokes = new Map<string, Pt[][]>();
  const fills: Pt[][] = [];
  let colour = "";
  let sub: Pt[] = [];
  let pending: Pt[][] = [];
  for (const line of text.split("\n")) {
    if (line.endsWith(" RG")) colour = line.slice(0, -3);
    else if (/^-?[\d.]+ -?[\d.]+ m$/.test(line)) {
      if (sub.length >= 2) pending.push(sub);
      const [x, y] = line.split(" ");
      sub = [{ x: Number(x), y: Number(y) }];
    } else if (/^-?[\d.]+ -?[\d.]+ l$/.test(line)) {
      const [x, y] = line.split(" ");
      sub.push({ x: Number(x), y: Number(y) });
    } else if (line === "S" || line === "B" || line === "f" || line === "n" || line === "W n") {
      if (sub.length >= 2) pending.push(sub);
      if (line === "S") strokes.set(colour, [...(strokes.get(colour) ?? []), ...pending]);
      if (line === "B" || line === "f") fills.push(...pending);
      pending = [];
      sub = [];
    }
  }
  return { strokes, fills };
}

/** The outlines a page draws: its filled paths and its black-stroked paths (a gradient's outline is only stroked). */
function outlinesOf(text: string): Pt[][] {
  const { strokes, fills } = readContent(text);
  return [...fills, ...(strokes.get("0 0 0") ?? [])];
}

/** Each segment of `a` matches one of `b` at either end, to `tol`, and the two lists are the same length. */
function sameStrokes(a: readonly (readonly [Pt, Pt])[], b: readonly (readonly [Pt, Pt])[], tol: number): boolean {
  if (a.length !== b.length) return false;
  const near = (p: Pt, q: Pt): boolean => Math.abs(p.x - q.x) <= tol && Math.abs(p.y - q.y) <= tol;
  const used = new Array<boolean>(b.length).fill(false);
  for (const [p, q] of a) {
    const k = b.findIndex((s, i) => !used[i] && ((near(s[0], p) && near(s[1], q)) || (near(s[0], q) && near(s[1], p))));
    if (k < 0) return false;
    used[k] = true;
  }
  return true;
}

/** The page map of a drawing: x_pt = k x + ox, from its outline's extent against the box it was drawn in. */
function pageMap(paths: Pt[][], box: readonly [number, number, number, number]): { k: number; ox: number; oy: number } | null {
  const path = paths.find((p) => p.length >= 4);
  if (!path) return null;
  const xs = path.map((p) => p.x);
  const ys = path.map((p) => p.y);
  const [x0, y0, x1] = box;
  const k = (Math.max(...xs) - Math.min(...xs)) / (x1 - x0);
  return { k, ox: Math.min(...xs) - k * x0, oy: Math.min(...ys) - k * y0 };
}

/** A rectangle (0 0 30 20 by default) with a two-family hatch, on a layer of 1:`scale`, or the first layer. */
function hatchDrawing(o: { scale?: number; page?: boolean; box?: [number, number, number, number]; map?: FillMapping }) {
  const s = openVwx(blankDrawing("mm"), "pdf-hatch.vwx");
  const colour = (css: string): number => s.addColors([css])[0];
  const hatch = twoFamilies(colour);
  hatch.page = o.page ?? false;
  const index = s.createHatch("Check hatch", hatch, new Map());
  const layer = o.scale ? s.createLayer(`Scale ${o.scale}`, "design", o.scale) : s.doc.layers()[0].id;
  const [x0, y0, x1, y1] = o.box ?? [0, 0, 30, 20];
  const id = s.addObject(layer, { kind: "rect", x0, y0, x1, y1 }, undefined, { fillPattern: -index });
  if (o.map) s.setFillMapping(id, o.map);
  const text = expanded(exportPdf(s.doc, { layerIds: [layer] }));
  const rings: Pt[][] = [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]];
  return { text, doc: s.doc, hatch, rings, k: o.page ? (o.scale ?? 1) : 1, box: [x0, y0, x1, y1] as const };
}

/** The file's family segments against the canvas's lines for the same rectangle, both in page points. */
function matchesCanvas(d: ReturnType<typeof hatchDrawing>, label: string, map: FillMapping | undefined): void {
  const { strokes } = readContent(d.text);
  const pm = pageMap(outlinesOf(d.text), d.box);
  check(pm !== null && pm.k > 0, `${label}: the rectangle's outline is in the file, to place its hatch by`);
  if (!pm) return;
  const fwd = (p: Pt): Pt => ({ x: p.x * pm.k + pm.ox, y: p.y * pm.k + pm.oy });
  const canvas = hatchStrokes(d.hatch, map, d.rings, d.k);
  check(canvas.length === 2, `${label}: the canvas lays both families in the rectangle (${canvas.map((f) => f.segments.length).join(", ")} segments)`);
  canvas.forEach((fam, i) => {
    const css = d.doc.color(fam.family.color);
    const got = (strokes.get(operandsOf(css)) ?? []).map((sub) => [sub[0], sub[sub.length - 1]] as const);
    const want = fam.segments.map(([p, q]) => [fwd(p), fwd(q)] as const);
    check(sameStrokes(want, got, TOL_PT), `${label}: family ${i + 1} (${css}) reads back as the canvas's ${fam.segments.length} segments, to ${TOL_PT} pt`);
  });
  const [x0, y0, x1, y1] = d.box;
  const corners = [fwd({ x: x0, y: y0 }), fwd({ x: x1, y: y1 })];
  const inside = [...strokes.values()].flat().every((sub) => sub.every((p) =>
    p.x >= corners[0].x - TOL_PT && p.x <= corners[1].x + TOL_PT && p.y >= corners[0].y - TOL_PT && p.y <= corners[1].y + TOL_PT));
  check(inside, `${label}: every line lies inside the rectangle`);
}

// (1) a rectangle on a 1:1 layer, two families
const oneToOne = hatchDrawing({ scale: 1 });
matchesCanvas(oneToOne, "1:1 rectangle", undefined);
// the outline is stroked after the hatch's lines, as the canvas draws it: the last stroke colour set is the pen's, after
// both families' colours, and a stroke follows it
{
  const lines = oneToOne.text.split("\n");
  const lastFamily = Math.max(lines.lastIndexOf(`${operandsOf("#ff0000")} RG`), lines.lastIndexOf(`${operandsOf("#0000ff")} RG`));
  const lastColour = lines.reduce((at, l, i) => (l.endsWith(" RG") ? i : at), -1);
  check(lastFamily >= 0 && lastColour > lastFamily && lines.indexOf("S", lastColour) > lastColour, `the outline is stroked after the hatch's lines (its pen set at line ${lastColour}, the last family's at ${lastFamily})`);
}
// the families are drawn at their weights in paper points (never scaled): 1 mil is 0.1 pt, the minimum, and 2 mils 0.144 pt
const weights = [...oneToOne.text.matchAll(/RG\n([\d.]+) w\n/g)].map((m) => Number(m[1]));
check(weights.length === 2 && Math.abs(weights[0] - 0.1) < 1e-9 && Math.abs(weights[1] - 0.144) < 1e-9,
  `1:1: the families are drawn at their weights on paper (${weights.join(", ")} pt)`);

// (2) a turned fill mapping, skewed so its u and v are not square to each other
const turned: FillMapping = { origin: { x: 100, y: 100 }, u: { x: 170.71, y: 170.71 }, v: { x: 70, y: 180 }, shape: 1 };
matchesCanvas(hatchDrawing({ scale: 1, box: [0, 0, 300, 300], map: turned }), "turned mapping", turned);

// (3) a page hatch on a 1:50 layer: its lines are 50 times the hatch's own size
matchesCanvas(hatchDrawing({ scale: 50, page: true, box: [0, 0, 1500, 1000] }), "page hatch 1:50", undefined);

// (4) gradients as shadings: a linear one (axis from the origin to u) with three stops, and a radial one centred on its origin
function gradientDrawing(map: FillMapping, stops: GradientStop[]) {
  const s = openVwx(blankDrawing("mm"), "pdf-gradient.vwx");
  const grad = s.createGradient("Check gradient", stops, new Map());
  const layer = s.doc.layers()[0].id;
  const box = [0, 0, 400, 200] as const;
  const id = s.addObject(layer, { kind: "rect", x0: box[0], y0: box[1], x1: box[2], y1: box[3] }, undefined, { fillPattern: -grad });
  s.setFillMapping(id, map);
  const text = expanded(exportPdf(s.doc, { layerIds: [layer] }));
  return { text, box };
}
const STOPS: GradientStop[] = [
  { at: 0, color: "#ffffff", opacity: 1, midpoint: 0.5 },
  { at: 0.3125, color: "#ffff00", opacity: 1, midpoint: 0.5 },
  { at: 1, color: "#000000", opacity: 1, midpoint: 0.5 },
];
const linearMap: FillMapping = { origin: { x: 0, y: 0 }, u: { x: 400, y: 0 }, v: { x: 0, y: 200 }, shape: 1 };
const lin = gradientDrawing(linearMap, STOPS);
const pmL = pageMap(outlinesOf(lin.text), lin.box);
const coordsL = /\/ShadingType 2 \/ColorSpace \/DeviceRGB \/Coords \[([^\]]+)\]/.exec(lin.text);
check(coordsL !== null && pmL !== null, "linear: the page has an axial shading (ShadingType 2)");
if (coordsL && pmL) {
  const [ax, ay, bx, by] = coordsL[1].split(" ").map(Number);
  check(Math.abs(ax - pmL.ox) <= TOL_PT && Math.abs(ay - pmL.oy) <= TOL_PT && Math.abs(bx - (pmL.ox + 400 * pmL.k)) <= TOL_PT && Math.abs(by - pmL.oy) <= TOL_PT,
    `linear: the shading runs from the origin to the u end (${ax}, ${ay} to ${bx}, ${by})`);
}
const bounds = /\/Bounds \[([\d.]+)\]/.exec(lin.text);
check(bounds !== null && Math.abs(Number(bounds[1]) - 0.3125) < 1e-3, "linear: the three stops are a stitching function with its middle stop at 0.3125");
check((lin.text.match(/\/FunctionType 2/g) ?? []).length === 2, "linear: two exponential segments join the three colours");
check(/\/Sh1 sh/.test(lin.text) && /\/Shading << \/Sh1 /.test(lin.text), "linear: the page names the shading in its resources and paints it with sh");

const radialMap: FillMapping = { origin: { x: 200, y: 100 }, u: { x: 400, y: 100 }, v: { x: 200, y: 300 }, shape: 2 };
const rad = gradientDrawing(radialMap, STOPS);
const pmR = pageMap(outlinesOf(rad.text), rad.box);
const coordsR = /\/ShadingType 3 \/ColorSpace \/DeviceRGB \/Coords \[([^\]]+)\]/.exec(rad.text);
check(coordsR !== null && pmR !== null, "radial: the page has a radial shading (ShadingType 3)");
if (coordsR && pmR) {
  const [cx, cy, r0, dx, dy, r1] = coordsR[1].split(" ").map(Number);
  check(Math.abs(cx - (pmR.ox + 200 * pmR.k)) <= TOL_PT && Math.abs(cy - (pmR.oy + 100 * pmR.k)) <= TOL_PT && r0 === 0 && Math.abs(dx - cx) <= TOL_PT && Math.abs(dy - cy) <= TOL_PT,
    "radial: the circle is centred on the origin, starting at radius 0");
  check(Math.abs(r1 - 200 * pmR.k) <= TOL_PT, `radial: its radius reaches u (${r1} pt, the distance from the origin to u)`);
}
check(/\/Extend \[true true\]/.test(rad.text), "radial: the shading extends past its ends, as the canvas paints the colour there");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
