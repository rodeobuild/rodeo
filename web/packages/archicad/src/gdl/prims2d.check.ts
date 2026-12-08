// Checks the 2D commands: each hand case is a small GDL script run through the parser and the
// interpreter, and the plan items it makes are looked at. Run with
// `npx tsx packages/archicad/src/gdl/prims2d.check.ts` from web/.

import { parse } from "./parser.ts";
import { run } from "./interp.ts";
import { defaultState, Model3, Plan2, Space, type Body, type PlanItem, type Value } from "./runtime.ts";
import { setProjectSource, textStyle } from "./prims2d.ts";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`ok ${name}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ` (${detail})` : ""}`);
  }
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const pt = (p: readonly number[], q: readonly number[]): boolean => near(p[0], q[0]) && near(p[1], q[1]);

/** A unit cube with its faces counter-clockwise seen from outside. */
function unitCube(): Body {
  const quads: number[][][] = [
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  ];
  return { closed: true, faces: quads.map((q) => ({ pts: q as [number, number, number][], material: 0 })) };
}

interface Result {
  readonly items: PlanItem[];
  readonly warnings: Map<string, number>;
}

/** Runs a 2D script; `bodies` gives PROJECT2 its 3D and `globals` the part's globals. */
function exec(src: string, opts: { bodies?: Body[]; globals?: Record<string, Value>; plan?: Plan2 } = {}): Result & { plan: Plan2 } {
  const space = new Space();
  const plan = opts.plan ?? new Plan2(space);
  if (opts.bodies) setProjectSource(plan, () => opts.bodies!);
  const warnings = new Map<string, number>();
  run(parse(src), {
    script: "2d",
    vars: new Map(),
    globals: new Map(Object.entries(opts.globals ?? {}).map(([k, v]) => [k.toUpperCase(), v])),
    space,
    model: new Model3(space),
    plan,
    state: defaultState(),
    buffer: [],
    warnings,
  });
  return { items: plan.out, warnings, plan };
}

const lines = (items: PlanItem[]): Extract<PlanItem, { k: "line" }>[] => items.filter((i): i is Extract<PlanItem, { k: "line" }> => i.k === "line");
const polys = (items: PlanItem[]): Extract<PlanItem, { k: "poly" }>[] => items.filter((i): i is Extract<PlanItem, { k: "poly" }> => i.k === "poly");

// ---- lines and rectangles -----------------------------------------------------------------------

{
  const r = exec("LINE2 0, 0, 1, 2");
  const l = lines(r.items);
  check("LINE2 makes one line", l.length === 1 && pt(l[0].a, [0, 0]) && pt(l[0].b, [1, 2]), JSON.stringify(r.items));
  check("LINE2 has no warnings", r.warnings.size === 0, [...r.warnings.keys()].join(","));
}

{
  const r = exec("RECT2 0, 0, 2, 1");
  const p = polys(r.items);
  check("RECT2 is one closed four-point ring", p.length === 1 && p[0].contours[0].length === 4 && p[0].edges[0].every(Boolean));
  check("RECT2 with fill 0 is not filled", p.length === 1 && p[0].fill === null);
}

{
  const r = exec("FILL 2\nRECT2 0, 0, 2, 1");
  const p = polys(r.items);
  check("RECT2 with FILL 2 is filled with pattern 2", p.length === 1 && p[0].fill !== null && p[0].fill.pattern === 2);
}

// ---- arcs and circles ----------------------------------------------------------------------------

{
  // RESOL 36 divides a quarter turn into 9 segments: 10 points from 0 to 90 degrees.
  const r = exec("ARC2 0, 0, 1, 0, 90");
  const p = polys(r.items);
  const ring = p[0]?.contours[0] ?? [];
  check("ARC2 90 degrees at RESOL 36 has 10 points", ring.length === 10, `got ${ring.length}`);
  check("ARC2 runs from alpha to beta", ring.length === 10 && pt(ring[0], [1, 0]) && pt(ring[9], [0, 1]));
  check("ARC2 is open (its closing edge is hidden)", p[0]?.edges[0][9] === false && p[0]?.edges[0][0] === true);
}

{
  const r = exec("RESOL 8\nARC2 0, 0, 1, 0, 180");
  const ring = polys(r.items)[0]?.contours[0] ?? [];
  check("ARC2 180 degrees at RESOL 8 has 5 points", ring.length === 5, `got ${ring.length}`);
}

{
  const r = exec("RESOL 12\nCIRCLE2 0, 0, 2");
  const p = polys(r.items);
  check("CIRCLE2 at RESOL 12 is a 12-point closed ring", p.length === 1 && p[0].contours[0].length === 12 && p[0].edges[0].every(Boolean));
  check("CIRCLE2 points lie on the circle", p.length === 1 && p[0].contours[0].every((q) => near(Math.hypot(q[0], q[1]), 2)));
}

{
  // An arc whose end is below its start goes anticlockwise through 360 degrees: from 270 to 90 is a quarter turn.
  const ring = polys(exec("RESOL 36\nARC2 0, 0, 1, 270, 90").items)[0]?.contours[0] ?? [];
  check("ARC2 from 270 to 90 is a half turn through 0", ring.length === 19 && pt(ring[9], [1, 0]), `got ${ring.length}`);
}

// ---- polygons ------------------------------------------------------------------------------------

{
  // POLY2_ 4 with method 1 + 4: the square's four sides are all drawn.
  const r = exec("POLY2_ 4, 1+4, 0,0,1, 2,0,1, 2,2,1, 0,2,1");
  const p = polys(r.items);
  check("POLY2_ square has four points and all edges", p.length === 1 && p[0].contours[0].length === 4 && p[0].edges[0].every(Boolean));
}

{
  // Method 1 alone leaves the polygon open, so the closing edge is not drawn.
  const r = exec("POLY2_ 4, 1, 0,0,1, 2,0,1, 2,2,1, 0,2,1");
  const p = polys(r.items);
  check("POLY2_ open with method 1 hides its closing edge", p.length === 1 && p[0].edges[0][3] === false && p[0].edges[0][2] === true);
}

{
  // A square with a square hole: the hole closes with a -1 point that repeats the first point.
  // The outline is closed by a -1 row too (it repeats the first point), then the hole's points follow.
  const r = exec("POLY2_ 10, 1+2+4, 0,0,1, 4,0,1, 4,4,1, 0,4,1, 0,0,-1, 1,1,1, 2,1,1, 2,2,1, 1,2,1, 1,1,-1");
  const p = polys(r.items);
  check("POLY2_ with a hole gives two contours", p.length === 1 && p[0].contours.length === 2, `got ${p[0]?.contours.length}`);
  check("POLY2_ hole has four points", p.length === 1 && p[0].contours[1]?.length === 4);
  check("POLY2_ hole is drawn", p.length === 1 && p[0].edges[1]?.every(Boolean) === true);
}

{
  // A radius-and-angle status (2001: radius 1, turning 90 degrees from the last point) is divided by RESOL:
  // 9 segments at RESOL 36, so the four points become 3 + 9 + 1 = 12 on the way round.
  const r = exec("RESOL 36\nPOLY2_ 4, 1+4, 0,0,1, 2,0,1, 1,90,2001, 0,2,1");
  const p = polys(r.items);
  check("POLY2_ with a radius-arc status divides the arc by RESOL", p.length === 1 && p[0].contours[0].length === 12, `got ${p[0]?.contours[0]?.length}`);
  check("POLY2_ with an arc status has no warnings", r.warnings.size === 0, [...r.warnings.keys()].join(","));
}

{
  // POLY2_B with fill pens: fill 2, fill pen 5, background 6.
  const r = exec("FILL 2\nPOLY2_B 3, 1+2+4, 5, 6, 0,0,1, 1,0,1, 0,1,1");
  const p = polys(r.items);
  check("POLY2_B fills with pattern and pens", p.length === 1 && p[0].fill !== null && p[0].fill.pattern === 2 && p[0].fill.pen === 5 && p[0].fill.background === 6, JSON.stringify(p[0]?.fill));
}

{
  // POLY2_B{5}: thirteen values come before the points (count, method, two flags, the pens, seven more).
  const r = exec("FILL 2\nPOLY2_B{5} 3, 1+2+4, 2, 3, 5, 6, 0,0,1,0,0,1,0, 0,0,1, 1,0,1, 0,1,1");
  const p = polys(r.items);
  check("POLY2_B{5} reads its pens after the flags", p.length === 1 && p[0].fill?.pen === 5 && p[0].fill?.background === 6 && p[0].contours[0].length === 3, JSON.stringify(p[0]?.fill));
}

{
  // POLY2_B{2}: count, method and the two pens, then the points.
  const r = exec("FILL 2\nPOLY2_B{2} 3, 1+2+4, 7, 8, 0,0,1, 1,0,1, 0,1,1");
  const p = polys(r.items);
  check("POLY2_B{2} reads its pens", p.length === 1 && p[0].fill?.pen === 7 && p[0].contours[0].length === 3);
}

{
  // POLY2 (no status): x and y pairs.
  const r = exec("POLY2 3, 1, 0,0, 1,0, 0,1");
  const p = polys(r.items);
  check("POLY2 reads x and y pairs", p.length === 1 && p[0].contours[0].length === 3);
}

{
  // A fill-only polygon with an empty fill draws nothing.
  const r = exec("POLY2_ 3, 2, 0,0,1, 1,0,1, 0,1,1");
  check("POLY2_ with method 2 and fill 0 draws nothing", r.items.length === 0);
}

// ---- attributes ----------------------------------------------------------------------------------

{
  const r = exec("PEN 4\nLINE2 0,0,1,0");
  check("PEN sets the pen a line is drawn in", lines(r.items)[0]?.pen === 4);
}

{
  const r = exec("LINE_TYPE 3\nLINE2 0,0,1,0\nSET LINE_TYPE 5\nLINE2 0,0,1,1");
  const l = lines(r.items);
  check("LINE_TYPE and SET LINE_TYPE set the line type", l.length === 2 && l[0].lineType === 3 && l[1].lineType === 5);
}

{
  const r = exec("DEFINE STYLE \"Arial\" 2, 0.25, 0\nSET STYLE \"arial\"\nTEXT2 1, 2, \"hi\"");
  const t = r.items.find((i) => i.k === "text");
  check("DEFINE STYLE records font and size", textStyle(r.plan, "ARIAL")?.size === 0.25 || textStyle(r.plan, "Arial")?.size === 0.25, JSON.stringify(textStyle(r.plan, "ARIAL")));
  check("TEXT2 carries its style", t?.k === "text" && t.style === "ARIAL", JSON.stringify(t));
}

// ---- text ------------------------------------------------------------------------------------------

{
  const r = exec("DEFINE STYLE \"s\" \"Arial\", 3, 7, 0\nSET STYLE \"s\"\nTEXT2 1, 2, \"hi\"");
  const t = r.items.find((i) => i.k === "text");
  check("TEXT2 takes its style's anchor and size", t?.k === "text" && t.anchor === 7 && t.size === 3, JSON.stringify(t));
}

{
  const r = exec("TEXT2 1, 2, \"hi\"");
  const t = r.items[0];
  check("TEXT2 places its text", t?.k === "text" && pt(t.at, [1, 2]) && t.text === "hi" && t.angle === 0, JSON.stringify(t));
}

{
  // a zone stamp's way of writing: a paragraph per row, put in a text block and written by RICHTEXT2
  const r = exec(`n = "Kitchen" : s = "12.5"
PEN 1
paragraph "P1" 2, 0, 0, 0, 1, 0
  pen 4
  set style "big"
  n + " " + "1"
endparagraph
paragraph "P2" 2, 0, 0, 0, 1, 0
  s
  " m2"
endparagraph
textblock "T1" 0.05, 5, 90, 1, 1, 0, "P1", "P2"
richtext2 1, 2, "T1"
LINE2 0, 0, 1, 0
richtext2 0, 0, "none"`);
  const t = r.items.filter((i) => i.k === "text");
  const l = lines(r.items);
  check("RICHTEXT2 writes its text block's paragraphs, a line each, in the first's pen and style, at its angle", t[0]?.k === "text" && t[0].text === "Kitchen 1\r12.5 m2" && pt(t[0].at, [1, 2]) && t[0].pen === 4 && t[0].style === "big" && t[0].angle === 90, JSON.stringify(t[0]));
  check("a paragraph's pen doesn't change the part's", l[0]?.pen === 1, JSON.stringify(l[0]));
  check("RICHTEXT2 of a block never defined writes nothing", t.length === 1, JSON.stringify(t[1]));
}

{
  const r = exec(`DEFINE STYLE "big" "Arial", 3, 1, 0
paragraph "P" 1, 0, 0, 0, 1, 0
  set style "big"
  "abcde\\nab"
endparagraph
textblock "T" 0, 1, 0, 1, 1, 0, "P"
n = request("TEXTBLOCK_INFO", "T", w, h)
TEXT2 0, 0, n
TEXT2 0, 0, w
TEXT2 0, 0, h`);
  const t = r.items.flatMap((i) => (i.k === "text" ? [Number(i.text)] : []));
  check("TEXTBLOCK_INFO gives a block's size in mm: a line its style's size tall, 0.6 of it a character", t[0] === 2 && Math.abs(t[1] - 9) < 1e-9 && t[2] === 6, JSON.stringify(t));
}

// ---- stacking ---------------------------------------------------------------------------------------

{
  const r = exec("ADD2 1, 0\nLINE2 0,0, 1,0");
  const l = lines(r.items);
  check("ADD2 moves the line", l.length === 1 && pt(l[0].a, [1, 0]) && pt(l[0].b, [2, 0]), JSON.stringify(l));
}

{
  const r = exec("ROT2 90\nLINE2 0,0, 1,0");
  const l = lines(r.items);
  check("ROT2 turns the line", l.length === 1 && pt(l[0].a, [0, 0]) && pt(l[0].b, [0, 1]), JSON.stringify(l));
}

{
  const r = exec("ADD2 1, 0\nROT2 90\nLINE2 0,0, 1,0\nDEL 2\nLINE2 0,0, 1,0");
  const l = lines(r.items);
  check("DEL undoes ADD2 and ROT2", l.length === 2 && pt(l[1].b, [1, 0]), JSON.stringify(l));
}

// ---- PROJECT2 ----------------------------------------------------------------------------------------

{
  // The top view of a unit cube is its square outline: four lines, the top face's edges.
  const r = exec("PROJECT2 3, 0, 2", { bodies: [unitCube()] });
  const l = lines(r.items);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
  check("PROJECT2 top view of a cube is four outline lines", l.length === 4, `got ${l.length}`);
  check("PROJECT2 top view outline is the unit square", l.length === 4 && l.every((s) => corners.some((c) => pt(s.a, c)) && corners.some((c) => pt(s.b, c))));
  check("PROJECT2 top view has no warnings", r.warnings.size === 0, [...r.warnings.keys()].join(","));
}

{
  // The bottom view mirrors x, so the square lies on the other side of the origin.
  const r = exec("PROJECT2 -3, 0, 2", { bodies: [unitCube()] });
  const l = lines(r.items);
  check("PROJECT2 bottom view mirrors x", l.length === 4 && l.every((s) => s.a[0] <= 1e-9 && s.a[0] >= -1 - 1e-9), JSON.stringify(l.slice(0, 1)));
}

{
  // The cube's faces point outward, which the view relies on.
  const cube = unitCube();
  const outward = cube.faces.every((f) => {
    const c = f.pts.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4, s[2] + p[2] / 4], [0, 0, 0]);
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < f.pts.length; i++) {
      const a = f.pts[i], b = f.pts[(i + 1) % f.pts.length];
      x += (a[1] - b[1]) * (a[2] + b[2]);
      y += (a[2] - b[2]) * (a[0] + b[0]);
      z += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return x * (c[0] - 0.5) + y * (c[1] - 0.5) + z * (c[2] - 0.5) > 0;
  });
  check("cube faces are counter-clockwise from outside", outward);
}

{
  // A cut at 0.5 (GLOB_CSTORY_ELEV) gives the square section, filled only when fill is set.
  const r = exec("PROJECT2{3} 3, 0, 2, 15", { bodies: [unitCube()], globals: { GLOB_CSTORY_ELEV: 0.5 } });
  const cuts = polys(r.items).filter((p) => p.contours.length === 1 && p.contours[0].length === 4 && p.edges[0].every(Boolean));
  check("PROJECT2{3} cut at 0.5 gives the square section", cuts.length === 1 && cuts[0].contours[0].every((q) => near(q[0], 0) || near(q[0], 1)), JSON.stringify(cuts[0]?.contours));
}

{
  // With parts 1 + 2 + 4 + 8 and a fill, the visible top face is filled as well.
  const r = exec("FILL 1\nPROJECT2{3} 3, 0, 2, 15", { bodies: [unitCube()], globals: { GLOB_CSTORY_ELEV: 0.5 } });
  check("PROJECT2{3} with a fill fills the visible top", polys(r.items).some((p) => p.fill !== null));
}

{
  // Parts 8 only: view edges and no cut.
  const r = exec("PROJECT2{3} 3, 0, 2, 8", { bodies: [unitCube()], globals: { GLOB_CSTORY_ELEV: 0.5 } });
  check("PROJECT2{3} with parts 8 has only the outline", lines(r.items).length === 4 && polys(r.items).length === 0);
}

{
  const r = exec("PROJECT2 3, 0, 2");
  check("PROJECT2 without a 3D source warns and draws nothing", r.items.length === 0 && r.warnings.get("PROJECT2 has no 3D to project") === 1, [...r.warnings.keys()].join(","));
}

{
  const r = exec("PROJECT2 2, 0, 2", { bodies: [unitCube()] });
  check("PROJECT2 with an unread code warns", r.items.length === 0 && [...r.warnings.keys()].some((k) => k.startsWith("PROJECT2 projection 2")));
}

{
  // DRAWINDEX and the other notes draw nothing and warn nothing.
  const r = exec("DRAWINDEX 10\nLINE_PROPERTY 0\nHOTSPOT2 0,0\nHOTLINE2 0,0,1,1\nHOTARC2 0,0,1,0,90\nFRAGMENT2 1,1\nWALLHOLE2 1,2,0,-1");
  check("notes draw nothing and warn nothing", r.items.length === 0 && r.warnings.size === 0, [...r.warnings.keys()].join(","));
}

console.log(failed === 0 ? `all passed (${passed})` : `${failed} failed, ${passed} passed`);
if (failed) process.exitCode = 1;
