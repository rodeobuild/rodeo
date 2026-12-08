// Checks the placement of a PDF underlay's page under Node. Run from web/:
//   npx tsx src/import/underlayPlace.check.ts
// The DXF is built here, in memory: a PDFUNDERLAY at (100, 50) with scales 2 and 3 and a 30 degree turn (the
// frame's corners are worked out by hand below, from the rule in underlayFrame.ts: one unit is 72 points, the
// page's lower left corner is the insertion point, x along the turned scaled x axis, y along the turned scaled y
// axis). The page is a one-page PDF built here too (504 by 648 points: a blue rectangle, a diagonal line and
// the word "Hi" at 40, 40), read by the PDF reader and placed with framePageShapes, unclipped and clipped to a
// boundary that cuts the rectangle and the line and drops the word. Then the clip geometry alone: a square cut
// to an L-shaped boundary, a triangle wholly outside a rectangle, an open line cut by it.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Pt } from "@rodeo.build/vwx/types";
import { parseDwg } from "@rodeo.build/dwg/read";
import { parseDxf } from "@rodeo.build/dxf/read";
import { openPdf } from "@rodeo.build/pdf/read";
import { clipShape, isConvexRing } from "@rodeo.build/pdf/pageClip";
import { clipWorld, framePageShapes, pageWorld } from "./underlayFrame.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const TOL = 1e-6;
const near = (a: number, b: number): boolean => Math.abs(a - b) < TOL;
const samePt = (a: Pt, b: Pt): boolean => near(a.x, b.x) && near(a.y, b.y);
/** every point of `want` has a point of `got` at its place, in any order */
const sameSet = (got: readonly Pt[], want: readonly Pt[]): boolean => got.length === want.length && want.every((w) => got.some((g) => samePt(g, w)));

/** A DXF with one PDFUNDERLAY on the plan's layer "0" and its PDFDEFINITION (plan.pdf, page 1). */
function underlayDxf(clip: readonly (readonly [number, number])[] | null, normal?: readonly [number, number, number]): string {
  const pairs: [number, string][] = [
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "PDFUNDERLAY"], [8, "0"], [340, "275"],
    [10, "100"], [20, "50"], [30, "0"],
    [41, "2"], [42, "3"], [43, "1"], [50, "30"],
    [280, clip ? "1" : "0"], [281, "100"], [282, "0"],
  ];
  if (normal) pairs.push([210, String(normal[0])], [220, String(normal[1])], [230, String(normal[2])]);
  for (const [x, y] of clip ?? []) pairs.push([11, String(x)], [21, String(y)]);
  pairs.push(
    [0, "ENDSEC"],
    [0, "SECTION"], [2, "OBJECTS"], [0, "PDFDEFINITION"], [5, "275"], [1, "plan.pdf"], [2, "1"], [0, "ENDSEC"], [0, "EOF"],
  );
  return pairs.map(([c, v]) => `${c}\n${v}\n`).join("");
}

/** A one-page PDF, 504 by 648 points, with its content stream as given. */
function buildPdf(content: string): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 504 648] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const PAGE = "0 0 1 rg\n100 100 200 300 re\nf\n0 0 0 RG\n2 w\n0 0 m 504 648 l S\nBT /F1 24 Tf 40 40 Td (Hi) Tj ET\n";

// the frame's corners by hand: origin (100, 50); ex = 2 * (cos 30, sin 30); ey = 3 * (-sin 30, cos 30)
const c30 = Math.cos(Math.PI / 6);
const ex = { x: 2 * c30, y: 2 * 0.5 };
const ey = { x: -3 * 0.5, y: 3 * c30 };
const at = (u: number, v: number): Pt => ({ x: 100 + u * ex.x + v * ey.x, y: 50 + u * ex.y + v * ey.y });

// 1. the placement transform
{
  const drawing = parseDxf(underlayDxf(null));
  const frame = drawing.underlayFrames?.[0];
  check(frame !== undefined && frame.file === "plan.pdf" && frame.page === "1" && frame.upright && frame.clip === null,
    "an unclipped PDF underlay gives a frame with its file, page 1, upright, and no clip");
  const world = frame ? pageWorld(frame, 1) : null;
  const corners: [Pt, Pt, Pt, Pt] = [
    { x: 0, y: 0 }, { x: 504, y: 0 }, { x: 0, y: 648 }, { x: 504, y: 648 },
  ].map((p) => world?.(p) ?? { x: NaN, y: NaN }) as [Pt, Pt, Pt, Pt];
  check(samePt(corners[0], at(0, 0)) && samePt(corners[1], at(7, 0)) && samePt(corners[2], at(0, 9)) && samePt(corners[3], at(7, 9)),
    `the page's corners at insertion (100, 50), scales 2 and 3, a 30 degree turn: (${corners.map((p) => `${p.x.toFixed(4)}, ${p.y.toFixed(4)}`).join(") (")})`);
  check(samePt(corners[1], { x: 112.124356, y: 57 }) && samePt(corners[2], { x: 86.5, y: 73.382686 }),
    "the 504 by 648 point page is 7 by 9 units: its right corner is 7 units along the turned x axis, its top 9 along the turned y axis");
  // a non-upright normal is not drawn in place
  const tilted = parseDxf(underlayDxf(null, [0, 0, -1]));
  check(tilted.underlayFrames?.[0]?.upright === false, "a PDF underlay whose normal is -Z is not upright (not drawn in place)");
}

// 2. the clip boundary, as file units: (1, 1), (3, 1), (3, 4), (1, 4), placed by the same transform
{
  const drawing = parseDxf(underlayDxf([[1, 1], [3, 1], [3, 4], [1, 4]]));
  const frame = drawing.underlayFrames?.[0];
  const box = frame ? clipWorld(frame, 1) : null;
  check(box !== null && sameSet(box, [at(1, 1), at(3, 1), at(3, 4), at(1, 4)]), "a clip boundary is placed by the frame's axes, scaled and turned");
  check(drawing.entities.some((e) => e.type === "PDFUNDERLAY" && e.shape.kind === "polyline") && drawing.skipped.PDFUNDERLAY === 1,
    "the clip outline is still the reader's entity, and the underlay counts as skipped until its page is drawn");
}

// 3. a built one-page PDF placed in the frame, unclipped and then clipped
const pdf = await openPdf(buildPdf(PAGE));
const page = await pdf.page(0);
const fillRings = (rings: Pt[][]): { points: Pt[]; holes: boolean }[] => rings.map((points) => ({ points, holes: false }));
{
  const frame = parseDxf(underlayDxf(null)).underlayFrames?.[0];
  if (!frame) throw new Error("no frame");
  const placed = await framePageShapes(page, frame, 1, fillRings, { lines: true, text: true, pictures: true });
  const polys = placed.shapes.filter((s) => s.kind === "polygon");
  const lines = placed.shapes.filter((s) => s.kind === "line");
  const texts = placed.shapes.filter((s) => s.kind === "text");
  check(polys.length === 1 && lines.length === 1 && texts.length === 1, `unclipped: the page gives a rectangle, a line and a word (${placed.shapes.length} shapes)`);
  const rect = polys[0];
  if (rect?.kind === "polygon") {
    const want = [[100, 100], [300, 100], [300, 400], [100, 400]].map(([x, y]) => pageWorld(frame, 1)({ x, y }));
    check(sameSet(rect.points, want), "the rectangle is placed at the page's own points, through the frame's transform");
  }
  const t = texts[0];
  check(t?.kind === "text" && samePt(t.at, pageWorld(frame, 1)({ x: 40, y: 40 })) && t.text === "Hi", "the word is anchored at its page point (40, 40) through the frame");
  check(placed.skipped["outside the clip"] === undefined, "unclipped: nothing is cut away");
}
{
  // the boundary cuts the rectangle to x 100 to 216 and y 100 to 288 (page points), the line to x 72 to 216, and drops the word at x 40
  const frame = parseDxf(underlayDxf([[1, 1], [3, 1], [3, 4], [1, 4]])).underlayFrames?.[0];
  if (!frame) throw new Error("no frame");
  const placed = await framePageShapes(page, frame, 1, fillRings, { lines: true, text: true, pictures: true });
  const rect = placed.shapes.find((s) => s.kind === "polygon");
  const line = placed.shapes.find((s) => s.kind === "line");
  const world = pageWorld(frame, 1);
  check(rect?.kind === "polygon" && sameSet(rect.points, [[100, 100], [216, 100], [216, 288], [100, 288]].map(([x, y]) => world({ x, y }))),
    "clipped: the rectangle is cut to the boundary (x 100 to 216, y 100 to 288 in page points)");
  const k = 648 / 504;
  check(line?.kind === "line" && sameSet([line.a, line.b], [world({ x: 72, y: 72 * k }), world({ x: 216, y: 216 * k })]),
    "clipped: the diagonal is cut where it enters and leaves the boundary, from (72, 92.57) to (216, 277.71)");
  check(!placed.shapes.some((s) => s.kind === "text") && placed.skipped["outside the clip"] === 1,
    "clipped: the word at x 40 lies outside and is dropped, counted as outside the clip");
}

// 4. the clip geometry alone
{
  const L: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }];
  check(!isConvexRing(L) && isConvexRing([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]), "an L-shaped boundary is not convex; a rectangle is");
  const square: Pt[] = [{ x: -5, y: -5 }, { x: 15, y: -5 }, { x: 15, y: 15 }, { x: -5, y: 15 }];
  const cut = clipShape({ kind: "polygon", points: square, closed: true }, L, false);
  const area = (pts: readonly Pt[]): number => Math.abs(pts.reduce((s, p, i) => s + (pts[i].x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * p.y), 0)) / 2;
  const total = cut.parts.reduce((s, p) => s + (p.kind === "polygon" ? area(p.points) : 0), 0);
  check(cut.outcome === "cut" && near(total, 64), `a square cut to an L-shaped boundary keeps the L (area 64, got ${total.toFixed(4)})`);
  const rect: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const away = clipShape({ kind: "polygon", points: [{ x: 20, y: 20 }, { x: 30, y: 20 }, { x: 25, y: 30 }], closed: true }, rect, true);
  check(away.outcome === "dropped" && away.parts.length === 0, "a triangle wholly outside a rectangle is dropped");
  const through = clipShape({ kind: "polygon", points: [{ x: -5, y: 5 }, { x: 15, y: 5 }], closed: false }, rect, true);
  check(through.outcome === "cut" && through.parts.length === 1 && through.parts[0].kind === "line"
    && samePt(through.parts[0].kind === "line" ? through.parts[0].a : { x: NaN, y: NaN }, { x: 0, y: 5 }), "an open path across a rectangle is cut to the part inside it");
  const word = clipShape({ kind: "text", at: { x: 5, y: 5 }, text: "a", height: 1 }, rect, true);
  check(word.outcome === "kept" && word.parts.length === 1, "a text whose anchor is inside is kept");
}

// 5. with DWG_SAMPLES and DXF_SAMPLES (folders of public files): the DWG's underlay frames are the DXF twin's
{
  const dwgDir = process.env.DWG_SAMPLES;
  const dxfDir = process.env.DXF_SAMPLES;
  const dwgFile = dwgDir ? join(dwgDir, "AC1018", "Underlay.dwg") : "";
  const dxfFile = dxfDir ? join(dxfDir, "AC1018", "Underlay.dxf") : "";
  if (!dwgFile || !dxfFile || !existsSync(dwgFile) || !existsSync(dxfFile)) {
    console.log("skip the DWG twin check (set DWG_SAMPLES and DXF_SAMPLES to the public folders)");
  } else {
    const fromDwg = parseDwg(new Uint8Array(readFileSync(dwgFile))).underlayFrames ?? [];
    const fromDxf = parseDxf(readFileSync(dxfFile, "utf8")).underlayFrames ?? [];
    const close = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
    const same = fromDwg.length === 3 && fromDxf.length === 3 && fromDwg.every((f, i) => {
      const g = fromDxf[i];
      const clipSame = (f.clip === null && g.clip === null) || (f.clip !== null && g.clip !== null && f.clip.length === g.clip.length && f.clip.every((p, k) => close(p, g.clip![k])));
      return f.file === g.file && f.page === g.page && close(f.origin, g.origin) && close(f.ex, g.ex) && close(f.ey, g.ey) && clipSame && f.fade === g.fade && f.upright === g.upright;
    });
    check(same, "AC1018/Underlay.dwg: its three PDF underlay frames equal the DXF twin's (file, page, origin, axes, clip, fade, normal)");
  }
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures > 0) process.exit(1);
