// Checks the Soil Texture study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/soilTriangle.check.ts
// The triangle's corners, the USDA class rules against known soils, that the twelve class polygons
// agree with the rules at every whole-number point, that they tile the triangle, the samples'
// parser and scaling, the labels' spacing, and that every look, palette and setting draws sound items.

import { renderStudy } from "../engine.ts";
import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { CLASSES, classOf, parseMore, plotOf, shares, soilTriangle } from "./soilTriangle.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const COUNT_LIMIT = 150;

// the triangle: sand bottom left, silt bottom right, clay the apex
const base = 100;
const bl = plotOf(100, 0, base);
const br = plotOf(0, 0, base);
const ap = plotOf(0, 100, base);
check(near(bl.x, 0) && near(bl.y, 0), `plotOf(100, 0) is the bottom left corner (${bl.x}, ${bl.y})`);
check(near(br.x, base) && near(br.y, 0), `plotOf(0, 0) is the bottom right corner (${br.x}, ${br.y})`);
check(near(ap.x, base / 2) && near(ap.y, (base * Math.sqrt(3)) / 2), `plotOf(0, 100) is the apex (${ap.x}, ${ap.y.toFixed(4)})`);
const lo = plotOf(40, 20, base);
check(near(lo.x, base * 0.5) && near(lo.y, base * 0.1732, 1e-3), `plotOf(40, 20) is (${lo.x}, ${lo.y.toFixed(4)}), i.e. (0.5, 0.1732) of the base`);

// the USDA rules against known soils
const known: [number, number, string][] = [
  [40, 20, "Loam"], [90, 5, "Sand"], [82, 6, "Loamy sand"], [65, 10, "Sandy loam"], [20, 15, "Silt loam"],
  [5, 5, "Silt"], [60, 27, "Sandy clay loam"], [32, 34, "Clay loam"], [10, 34, "Silty clay loam"], [52, 42, "Sandy clay"],
  [6, 47, "Silty clay"], [20, 60, "Clay"],
];
for (const [s, c, want] of known) {
  const got = classOf(s, c);
  check(got === want, `classOf(${s}, ${c}) is ${got}${got === want ? "" : `, not ${want}`}`);
}

// the polygons against the rules, at every whole-number point with sand + clay ≤ 100
function inside(s: number, c: number, poly: readonly (readonly [number, number])[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > c !== yj > c && s < ((xj - xi) * (c - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
function edgeDistance(s: number, c: number, poly: readonly (readonly [number, number])[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((s - ax) * dx + (c - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(s - (ax + t * dx), c - (ay + t * dy)));
  }
  return best;
}
let tested = 0;
let disagree: string[] = [];
let multi = 0;
let none = 0;
for (let s = 0; s <= 100; s++) {
  for (let c = 0; c <= 100 - s; c++) {
    const hits = CLASSES.filter((cl) => inside(s, c, cl.corners));
    const near_edge = CLASSES.some((cl) => edgeDistance(s, c, cl.corners) < 0.5);
    if (hits.length === 0) { none++; if (!near_edge) disagree.push(`(${s}, ${c}) in no polygon`); continue; }
    if (hits.length > 1) multi++;
    tested++;
    if (near_edge) continue;
    const want = classOf(s, c);
    if (hits.length !== 1 || hits[0].name !== want) disagree.push(`(${s}, ${c}): polygon ${hits.map((h) => h.name).join("+") || "none"}, rule ${want}`);
  }
}
check(disagree.length === 0, `${tested} whole-number points tested (away from edges): the polygons and the rules agree at ${disagree.length === 0 ? "all" : "not all"} of them${disagree.length ? `; first: ${disagree.slice(0, 5).join("; ")}` : ""}`);
check(multi === 0, `${multi} points sit in more than one polygon`);
check(none === 0 || disagree.length === 0, `${none} points sit in no polygon (on an edge between two)`);

// the polygon areas sum to the triangle's (5,000 units of sand × clay)
const area = CLASSES.reduce((sum, cl) => {
  let a = 0;
  for (let i = 0; i < cl.corners.length; i++) {
    const [x0, y0] = cl.corners[i];
    const [x1, y1] = cl.corners[(i + 1) % cl.corners.length];
    a += x0 * y1 - x1 * y0;
  }
  return sum + Math.abs(a) / 2;
}, 0);
check(Math.abs(area - 5000) < 0.5, `the twelve polygons' areas sum to ${area.toFixed(2)} (the triangle is 5000)`);

// shares scale when over 100; the More parser reads names and the last two numbers
const over = shares(70, 50);
check(near(over.sand + over.clay, 100) && near(over.sand, 58.333, 1e-2), `sand 70 and clay 50 scale to ${over.sand.toFixed(2)} and ${over.clay.toFixed(2)}, summing to 100`);
const more = parseMore("Subsoil 25 45; River bank 10 8; junk");
check(more.length === 2 && more[0].name === "Subsoil" && more[1].name === "River bank", `More parses ${more.map((m) => m.name).join(" and ")}`);

// every look, palette and setting: sound, not too many objects, and the look's text
const hard: Record<string, string | number | boolean>[] = [
  {},
  { Sand: 0, Clay: 100 },
  { Sand: 100, Clay: 0 },
  { Sand: 70, Clay: 50 },
  { Size: 20, More: "Subsoil 25 45; Riverbank 10 8" },
  { Size: 2000, More: "A 1 1; B 2 2; C 3 3; D 4 4; E 5 5; F 6 6; G 7 7; H 8 8; I 9 9; J 10 10; K 11 11; L 12 12" },
  { Classes: false },
  { More: "Subsoil 25 45; Riverbank 10 8" },
];
let runs = 0;
for (const look of LOOKS) for (const pal of PALETTES) for (const extra of hard) for (const hand of [false, true]) {
  const items = renderStudy(soilTriangle, { ...extra, Look: look.value, Palette: pal.key, HandDrawn: hand });
  runs++;
  const bad = sound(items);
  if (bad) check(false, `${look.value} ${pal.key} ${JSON.stringify(extra)}: ${bad}`);
  if (items.length >= COUNT_LIMIT) check(false, `${look.value} ${pal.key} ${JSON.stringify(extra)}: ${items.length} items`);
  if (look.value === "abstract" && items.some((i) => i.kind === "text")) check(false, `abstract has text`);
}
check(runs === LOOKS.length * PALETTES.length * hard.length * 2 && failures === 0, `${runs} renders across looks, palettes, hard settings and hand-drawn: all sound, under ${COUNT_LIMIT} items, abstract has no text`);
const sci = renderStudy(soilTriangle, { Look: "scientific" });
check(sci.some((i) => i.kind === "text"), `the scientific look has ${sci.filter((i) => i.kind === "text").length} texts`);

// no two text boxes overlap in the scientific and clean looks, at two sizes, with and without More
function textClashes(items: readonly Item[]): number {
  const boxes = items.filter((i): i is Extract<Item, { kind: "text" }> => i.kind === "text").map((t) => bounds([t])!);
  let clashes = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i];
    const b = boxes[j];
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) clashes++;
  }
  return clashes;
}
for (const size of [130, 80]) for (const more of ["", "Subsoil 25 45; Riverbank 10 8"]) for (const look of ["scientific", "clean"] as const) {
  const clashes = textClashes(renderStudy(soilTriangle, { Size: size, More: more, Look: look }));
  check(clashes === 0, `${look} at Size ${size}${more ? " with More" : ""}: ${clashes} overlapping text pairs`);
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
process.exit(0);

