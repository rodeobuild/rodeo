// Checks that a DXF draws an outline as Rodeo does: a rounded corner is one arc, a smooth closed curve is arcs that stay on it,
// strokes whose joins are hidden (a DXF hatch pattern comes in as one polyline of them) stay apart, and a hole cut by Clip
// Surface is not joined to its outline by a line. In every version, and the same from the module and the TypeScript. Run from web/:
//   npx tsx packages/dxf/src/dxfCurves.check.ts </dev/null

import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { bulgeTo } from "./read.ts";
import { DXF_VERSIONS, exportDxf, exportDxfPartsTs, type DxfVersion } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

interface Drawn {
  type: string;
  closed: boolean;
  pts: { p: Pt; bulge: number }[];
}

/** The entities a drawing of one shape is written as: their type, vertices and bulges. */
function entitiesOf(shape: NewShape, attrs: Record<string, number>, version: DxfVersion): Drawn[] {
  const s = openVwx(blankDrawing("mm"), "curves.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!;
  s.setAttributes([s.addObject(layer.id, shape)], attrs);
  const text = exportDxf(s.doc, { version });
  check(text === exportDxfPartsTs(s.doc, { version }).join(""), `  ${version}: the module and the TypeScript write the same file`);
  const lines = text.slice(text.indexOf("\nENTITIES\n") + 10).split("\n");
  const out: Drawn[] = [];
  for (let i = 0; i + 1 < lines.length && lines[i + 1] !== "ENDSEC"; i += 2) {
    const [code, value] = [Number(lines[i]), lines[i + 1]];
    if (code === 0 && value !== "VERTEX" && value !== "SEQEND") out.push({ type: value, closed: false, pts: [] });
    const e = out[out.length - 1];
    if (!e) continue;
    if (code === 70 && (e.type === "LWPOLYLINE" || (e.type === "POLYLINE" && !e.pts.length))) e.closed = value === "1";
    if (code === 0 && value === "POLYLINE") e.closed = false;
    if (code === 10 && !(e.type === "POLYLINE" && lines[i - 1] === "1")) e.pts.push({ p: { x: Number(value), y: NaN }, bulge: 0 });
    if (code === 11 && e.type === "LINE") e.pts.push({ p: { x: Number(value), y: NaN }, bulge: 0 });
    if ((code === 20 || (code === 21 && e.type === "LINE")) && e.pts.length) e.pts[e.pts.length - 1].p.y = Number(value);
    if (code === 42 && e.pts.length) e.pts[e.pts.length - 1].bulge = Number(value);
  }
  return out;
}
const pen = { fillPattern: 0 };
const filled = { fillPattern: 1 };
const xy = (...v: number[]): Pt[] => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1] }));
const poly = (points: Pt[], more: object): NewShape => ({ kind: "polyline", points, closed: false, ...more }) as NewShape;
const near = (a: number, b: number, by = 1e-5): boolean => Math.abs(a - b) <= by;

for (const version of DXF_VERSIONS) {
  const lw = version === "r12" ? "POLYLINE" : "LWPOLYLINE";
  let got = entitiesOf(poly(xy(0, 0, 1000, 0, 1000, 800), { vertices: ["corner", "arc", "corner"], radii: [0, 200, 0] }), pen, version);
  const b = got[0]?.pts.map((v) => v.bulge) ?? [];
  check(got.length === 1 && got[0].type === lw && b.length === 4 && b[0] === 0 && near(b[1], Math.tan(Math.PI / 8)) && b[2] === 0, `${version}: a rounded corner is one quarter turn (${got[0]?.type} ${b.join(" ")})`);

  // a closed curve through the middles of a square's sides: each quarter is a parabola with the corner as its control point
  got = entitiesOf(poly(xy(0, 0, 1000, 0, 1000, 1000, 0, 1000), { vertices: ["bezier", "bezier", "bezier", "bezier"], closed: true }), filled, version);
  const curve = got.find((e) => e.type === lw)!;
  const on: Pt[] = [curve.pts[0].p];
  curve.pts.forEach((v, i) => bulgeTo(on, v.p, curve.pts[(i + 1) % curve.pts.length].p, v.bulge));
  // in the quarter at (0, 0), sqrt(x) + sqrt(y) = sqrt(500) on that parabola's own axes
  const off = Math.max(
    ...on.map(({ x, y }) => {
      const [u, v] = [500 - Math.abs(x - 500), 500 - Math.abs(y - 500)];
      const d = Math.sqrt(Math.max(u, 0)) + Math.sqrt(Math.max(v, 0)) - Math.sqrt(500);
      // the distance across the curve: the formula's value over its slope
      return Math.abs(d) / Math.hypot(0.5 / Math.sqrt(Math.max(u, 0.01)), 0.5 / Math.sqrt(Math.max(v, 0.01)));
    }),
  );
  check(curve.closed && curve.pts.length === 32 && off < 0.05, `${version}: a smooth closed curve is ${curve.pts.length} arcs, at most ${off.toFixed(3)} mm off a 1 m one`);

  got = entitiesOf(poly(xy(0, 0, 1000, 0, 0, 500, 1000, 500, 0, 1000, 1000, 1000), { hidden: [1, 3] }), pen, version);
  check(got.length === 3 && got.every((e) => e.type === "LINE" && e.pts[0].p.y === e.pts[1].p.y), `${version}: three strokes are three level lines (${got.map((e) => e.type).join(" ")})`);

  const ring = xy(0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0, 300, 300, 300, 700, 700, 700, 700, 300, 300, 300);
  got = entitiesOf({ kind: "polygon", points: ring, closed: true } as NewShape, filled, version).filter((e) => e.type !== "HATCH");
  check(got.length === 2 && got.every((e) => e.type === lw && e.closed && e.pts.length === 4), `${version}: a square with a square hole is two outlines (${got.map((e) => `${e.type} ${e.pts.length}`).join(", ")})`);
}

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
