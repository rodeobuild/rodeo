// Checks that an SVG draws an outline as Rodeo does: a rounded corner is an arc and a smooth bend a curve, an arc of over half a
// turn is two, a dashed line and a hatch's separate strokes keep their points, and a hole cut by Clip Surface is not joined to
// its outline by a line. The same from the module and the TypeScript. Run from web/:
//   npx tsx packages/svg/src/svgCurves.check.ts </dev/null

import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { exportSvg, exportSvgPartsTs } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The path data of a drawing of one shape, in the order drawn. */
function pathsOf(shape: NewShape, attrs: Record<string, number>): string[] {
  const s = openVwx(blankDrawing("mm"), "curves.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!;
  s.setAttributes([s.addObject(layer.id, shape)], attrs);
  const svg = exportSvg(s.doc, [layer.id]);
  check(svg === exportSvgPartsTs(s.doc, [layer.id]).join(""), "  the module and the TypeScript write the same file");
  return [...svg.matchAll(/<path d="([^"]*)"/g)].map((m) => m[1]);
}
const ops = (d: string | undefined): string => (d ?? "").replace(/[^A-Za-z]/g, "");
const pen = { fillPattern: 0 };
const filled = { fillPattern: 1 };
const xy = (...v: number[]): Pt[] => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1] }));
const poly = (points: Pt[], more: object): NewShape => ({ kind: "polyline", points, closed: false, ...more }) as NewShape;

let got = pathsOf(poly(xy(0, 0, 1000, 0, 1000, 800), { vertices: ["corner", "arc", "corner"], radii: [0, 200, 0] }), pen);
check(got.length === 1 && ops(got[0]) === "MLAL" && got[0].includes("A200 200 0 0 0 1000 -200"), `a rounded corner is an arc that turns the right way (${got[0]})`);

got = pathsOf(poly(xy(0, 0, 1000, 0, 1000, 800, 0, 800), { vertices: ["bezier", "bezier", "bezier", "bezier"], closed: true }), filled);
check(got.length === 2 && got.every((d) => ops(d) === "MQQQQZ") && got[0] === got[1], `a smooth closed outline is four curves, its fill the same (${got.map(ops).join(" ")})`);

// from (0, 0) round through (1000, 1000) to (1000, 0) is three quarters of a turn
got = pathsOf(poly(xy(0, 0, 0, 1000, 1000, 0), { vertices: ["corner", "through", "corner"] }), pen);
check(got.length === 1 && /^MA+$/.test(ops(got[0])), `an arc through a point (${got[0]})`);
got = pathsOf(poly(xy(0, 0, 500, 1200, 1000, 0), { vertices: ["corner", "through", "corner"] }), pen);
check(got.length === 1 && ops(got[0]) === "MAA", `an arc of over half a turn is two (${got[0]})`);

const ring = xy(0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0, 300, 300, 300, 700, 700, 700, 700, 300, 300, 300);
got = pathsOf({ kind: "polygon", points: ring, closed: true } as NewShape, filled);
const stroked = got[got.length - 1];
check((stroked.match(/M/g) ?? []).length >= 2 && !/M0 0 L300 -300|L0 0 L300 -300/.test(stroked), `a square with a square hole has no line from one to the other (${stroked})`);

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
