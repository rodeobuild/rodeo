// Checks that Export SVG draws a named hatch's lines over its ground as the canvas does: each line family in its own
// colour and weight, clipped to the shape, a page hatch at the layer's scale, and a turned fill mapping. Each drawing is
// built in the check and its paths are read back from the SVG text; a family's segments must match the canvas's lines
// (hatchLines.ts hatchStrokes, the rules of app/renderer.ts drawHatch) to 1e-3, the writer's rounding. Run from web/:
//   npx tsx packages/svg/src/svgHatch.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { FillMapping, HatchFill, Pt } from "@rodeo.build/vwx/types";
import { hatchStrokes } from "@rodeo.build/vwx/hatchLines";
import { exportSvg } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Two line families: a solid red one of weight 1 mil and a dashed blue one of weight 2 mils, over `ground`. */
function twoFamilies(colour: (css: string) => number, ground: string, page: boolean): HatchFill {
  return {
    page,
    background: colour(ground),
    lines: [
      { base: { x: 0, y: 0 }, period: { x: 38.1, y: 57.15 }, offset: { x: 6.35, y: -19.05 }, dash: 1, color: colour("#ff0000"), weight: 1 },
      { base: { x: 0, y: 12.7 }, period: { x: -31.75, y: 76.2 }, offset: { x: 12.7, y: 3.175 }, dash: 0.4, color: colour("#0000ff"), weight: 2 },
    ],
  };
}

/** A hatch on one rectangle (0 0 30 20 by default), in a design layer of 1:`scale` or the first layer. */
function hatchDrawing(o: { ground?: string; page?: boolean; scale?: number; box?: [number, number, number, number]; map?: FillMapping }) {
  const s = openVwx(blankDrawing("mm"), "svg-hatch.vwx");
  const colour = (css: string): number => s.addColors([css])[0];
  const hatch = twoFamilies(colour, o.ground ?? "#ffffff", o.page ?? false);
  const index = s.createHatch("Check hatch", hatch, new Map());
  const layer = o.scale ? s.createLayer(`Scale ${o.scale}`, "design", o.scale) : s.doc.layers()[0].id;
  const [x0, y0, x1, y1] = o.box ?? [0, 0, 30, 20];
  const id = s.addObject(layer, { kind: "rect", x0, y0, x1, y1 }, undefined, { fillPattern: -index });
  if (o.map) s.setFillMapping(id, o.map);
  const svg = exportSvg(s.doc, [layer]);
  const rings: Pt[][] = [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]];
  return { svg, hatch, rings, doc: s.doc, map: o.map, k: o.page ? (o.scale ?? 1) : 1, box: [x0, y0, x1, y1] as const };
}

/** The segments of the hatch paths in one colour, read back from the SVG text and turned to drawing coordinates (y up). */
function hatchSegments(svg: string, colour: string): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (const m of svg.matchAll(/<path d="([^"]*)" fill="none" stroke="([^"]*)" stroke-width="([^"]*)"/g)) {
    if (m[2] !== colour) continue;
    for (const seg of m[1].matchAll(/M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)/g)) {
      out.push([{ x: Number(seg[1]), y: -Number(seg[2]) }, { x: Number(seg[3]), y: -Number(seg[4]) }]);
    }
  }
  return out;
}

/** Each segment of `a` matches one of `b` at either end, to 1e-3, and the two lists are the same length. */
function sameStrokes(a: readonly (readonly [Pt, Pt])[], b: readonly (readonly [Pt, Pt])[]): boolean {
  if (a.length !== b.length) return false;
  const near = (p: Pt, q: Pt): boolean => Math.abs(p.x - q.x) <= 1e-3 && Math.abs(p.y - q.y) <= 1e-3;
  const used = new Array<boolean>(b.length).fill(false);
  for (const [p, q] of a) {
    const k = b.findIndex((s, i) => !used[i] && ((near(s[0], p) && near(s[1], q)) || (near(s[0], q) && near(s[1], p))));
    if (k < 0) return false;
    used[k] = true;
  }
  return true;
}

function widthOf(svg: string, colour: string): number[] {
  return [...svg.matchAll(/<path d="[^"]*" fill="none" stroke="([^"]*)" stroke-width="([^"]*)"/g)].filter((m) => m[1] === colour).map((m) => Number(m[2]));
}

/** The file's hatch segments, family by family (in the hatch's order), read back and checked against the canvas's lines. */
function matchesCanvas(d: ReturnType<typeof hatchDrawing>, label: string): void {
  const red = d.doc.color(d.hatch.lines[0].color);
  const blue = d.doc.color(d.hatch.lines[1].color);
  const canvas = hatchStrokes(d.hatch, d.map, d.rings, d.k);
  const got = [hatchSegments(d.svg, red), hatchSegments(d.svg, blue)];
  check(canvas.length === 2, `${label}: the canvas lays both families in the rectangle (${canvas.map((f) => f.segments.length).join(", ")} segments)`);
  check(canvas.every((f, i) => sameStrokes(f.segments, got[i])), `${label}: each family's lines read back as the canvas's, to 1e-3`);
  const [x0, y0, x1, y1] = d.box;
  const inside = got.flat().every(([p, q]) => [p, q].every((v) => v.x >= x0 - 1e-3 && v.x <= x1 + 1e-3 && v.y >= y0 - 1e-3 && v.y <= y1 + 1e-3));
  check(inside, `${label}: every line lies inside the rectangle`);
}

// (1) a white ground, one layer of scale 1: two families read back as the canvas's lines, each in its own colour
const plain = hatchDrawing({});
matchesCanvas(plain, "plain rectangle");
check(plain.svg.includes(`fill="${plain.doc.color(256)}"`) || plain.svg.includes('fill="#ffffff"'), "plain: the ground is still painted under the lines");
// a family is drawn at its weight in paper millimetres (a hairline is 0.0353 mm), scaled by the layer as a pen is
const layerScale = plain.doc.layers()[0].scale;
check(widthOf(plain.svg, plain.doc.color(plain.hatch.lines[0].color))[0] === Number((0.0353 * layerScale).toFixed(3)), `plain: a 1 mil family is a hairline on paper, ${layerScale} times over (${(0.0353 * layerScale).toFixed(3)} mm)`);
check(widthOf(plain.svg, plain.doc.color(plain.hatch.lines[1].color))[0] === Number((0.0508 * layerScale).toFixed(3)), `plain: a 2 mil family is 0.0508 mm on paper, ${layerScale} times over`);

// (2) a yellow ground: the ground is the fill, the families are drawn over it
const yellow = hatchDrawing({ ground: "#ffff00" });
matchesCanvas(yellow, "yellow ground");
check(yellow.svg.includes('fill="#ffff00"'), "yellow: the ground is painted in its colour");

// (3) a page hatch on a 1:50 layer: its lines are 50 times the hatch's own size, and the families are 50 times as thick
const page = hatchDrawing({ page: true, scale: 50, box: [0, 0, 1500, 1000] });
matchesCanvas(page, "page hatch 1:50");
check(widthOf(page.svg, page.doc.color(page.hatch.lines[1].color))[0] === Number((0.0508 * 50).toFixed(3)), "page: a 2 mil family is 2.54 mm on a 1:50 layer, as its pens are");

// (4) a turned fill mapping, skewed so its u and v are not square to each other
const turned: FillMapping = { origin: { x: 100, y: 100 }, u: { x: 170.71, y: 170.71 }, v: { x: 70, y: 180 }, shape: 1 };
const t = hatchDrawing({ box: [0, 0, 300, 300], map: turned });
matchesCanvas(t, "turned mapping");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
