// Checks that a Rhino file draws an outline as Rodeo does: a rounded corner and a smooth bend are curves joined into one, and
// strokes whose joins are hidden (a DXF hatch pattern comes in as one polyline of them) stay apart. Run from web/:
//   npx tsx packages/rhino/src/rhinoCurves.check.ts </dev/null

import rhino3dm from "rhino3dm";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { flatOf } from "@rodeo.build/vwx/scene3d";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { parse3dm, type Rhino } from "./read.ts";
import { export3dm } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const rhino: Rhino = await rhino3dm();

/** The Rhino file of a drawing of one shape. */
function fileOf(shape: NewShape): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "curves.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!;
  s.setAttributes([s.addObject(layer.id, shape)], { fillPattern: 0 });
  return export3dm({ layers: [] }, flatOf(s.doc, new Set([layer.id])), new Map([[layer.id, layer.name]]), rhino, "8");
}

/** A drawing of one shape as the curves of its Rhino file: each one's length and ends, whether it closes, and points along it. */
function curvesOf(shape: NewShape): { kind: string; length: number; closed: boolean; ends: number[][]; along: number[][] }[] {
  const file = rhino.File3dm.fromByteArray(fileOf(shape))!;
  const out = [];
  for (let i = 0; i < file.objects().count; i++) {
    const c = file.objects().get(i).geometry() as InstanceType<Rhino["PolyCurve"]>;
    const [t0, t1] = c.domain as unknown as [number, number];
    const along = Array.from({ length: 65 }, (_, k) => c.pointAt(t0 + ((t1 - t0) * k) / 64));
    const length = along.reduce((n, p, k) => (k ? n + Math.hypot(p[0] - along[k - 1][0], p[1] - along[k - 1][1]) : 0), 0);
    out.push({ kind: c.constructor.name, length, closed: c.isClosed, ends: [c.pointAtStart, c.pointAtEnd], along });
  }
  return out;
}
const xy = (...v: number[]): Pt[] => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1] }));
const poly = (points: Pt[], more: object): NewShape => ({ kind: "polyline", points, closed: false, ...more }) as NewShape;

let got = curvesOf(poly(xy(0, 0, 1000, 0, 1000, 800), { vertices: ["corner", "arc", "corner"], radii: [0, 200, 0] }));
const on = (p: number[]): number => (p[0] > 800.001 && p[1] < 199.999 ? Math.abs(Math.hypot(p[0] - 800, p[1] - 200) - 200) : 0);
check(got.length === 1 && got[0].kind === "PolyCurve" && got[0].along.every((p) => on(p) < 1e-6) && got[0].along.some((p) => p[0] > 850 && p[1] < 150), `a rounded corner is an arc between two lines (${got.map((c) => c.kind).join()})`);
check(Math.abs(got[0].ends[1][0] - 1000) < 1e-6 && Math.abs(got[0].ends[1][1] - 800) < 1e-6, `it ends where the outline does (${got[0].ends[1]})`);

got = curvesOf(poly(xy(0, 0, 1000, 0, 1000, 1000, 0, 1000), { vertices: ["bezier", "bezier", "bezier", "bezier"], closed: true }));
// each quarter is a parabola: on its own axes, sqrt(x) + sqrt(y) = sqrt(500)
const off = Math.max(...(got[0]?.along ?? []).map(([x, y]) => Math.abs(Math.sqrt(500 - Math.abs(x - 500)) + Math.sqrt(500 - Math.abs(y - 500)) - Math.sqrt(500))));
check(got.length === 1 && got[0].closed && off < 1e-6, `a smooth closed outline is one closed curve, exactly (${off})`);

got = curvesOf(poly(xy(0, 0, 1000, 0, 0, 500, 1000, 500, 0, 1000, 1000, 1000), { hidden: [1, 3] }));
check(got.length === 3 && got.every((c) => Math.abs(c.length - 1000) < 1e-6 && c.ends[0][1] === c.ends[1][1]), `three strokes are three level lines (${got.map((c) => c.length.toFixed(0)).join(" ")})`);

// read back, a joined curve keeps the corners between its pieces, which points at even steps along it would cut off
const corners = xy(0, 0, 1000, 0, 1000, 800, 300, 800, 300, 500);
const back = parse3dm(fileOf(poly(corners, { vertices: ["corner", "arc", "corner", "corner", "corner"], radii: [0, 200, 0, 0, 0] })), rhino);
const read = (back.tree?.top.shapes ?? []).flatMap((x) => ("points" in x.shape ? [x.shape.points] : []));
const has = (x: number, y: number): boolean => read[0]?.some((p) => Math.hypot(p.x - x, p.y - y) < 1e-6) ?? false;
check(read.length === 1 && has(800, 0) && has(1000, 200) && has(1000, 800) && has(300, 800) && has(300, 500), `read back, every corner is where it was (${read[0]?.length} points)`);
check(read[0]?.every((p) => !(p.x > 800.001 && p.y < 199.999) || Math.abs(Math.hypot(p.x - 800, p.y - 200) - 200) < 1e-6) ?? false, "and the rounded one is on its arc");

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
