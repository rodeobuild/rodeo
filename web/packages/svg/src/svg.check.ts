// Checks the SVG reader under Node. Run from web/:
//   npx tsx packages/svg/src/svg.check.ts
// Every SVG here is written in the check, with its expected numbers worked by hand (the notes say how),
// so the checks need no files. Round trip: a drawing written by Rodeo's own SVG writer (exportSvg) is read
// back. With SVG_SAMPLES set to a folder, every .svg in it (recursively) is read and one row per file is
// printed (entities by kind, skipped and notes); that walk needs files and prints, it does not fail.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Pt } from "@rodeo.build/vwx/types";
import { exportSvg } from "./write.ts";
import type { DxfDrawing, DxfEntity } from "@rodeo.build/dxf/read";
import { ringCrossings, splitAtCrossings } from "@rodeo.build/emf/emfClip";
import { parseSvg, parseSvgReport } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const SVG = (attrs: string, body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
/** The drawing of a viewBox of 0 0 10 10 at 10 mm: one user unit is one mm, y flipped about 10. */
const TEN = 'width="10mm" height="10mm" viewBox="0 0 10 10"';

const ofKind = (d: DxfDrawing, kind: string): DxfEntity[] => d.entities.filter((e) => e.shape.kind === kind);
/** The first ring of a fill entity, or no points when it is not one. */
const ringOf = (e: DxfEntity | undefined): Pt[] => (e && e.shape.kind === "fill" ? [...(e.shape.rings[0] ?? [])] : []);
const pts = (e: DxfEntity): Pt[] => (e.shape.kind === "polyline" ? [...e.shape.points] : []);
const hasPt = (list: readonly Pt[], x: number, y: number): boolean => list.some((p) => near(p.x, x, 1e-6) && near(p.y, y, 1e-6));
/** The area of a ring (shoelace, as a positive number). */
const areaOfRing = (ring: readonly Pt[]): number => {
  let a = 0;
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k];
    const q = ring[(k + 1) % ring.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
};
/** The areas of a drawing's fill rings, smallest first (a hole is a ring of its own). */
const fillRingAreas = (d: DxfDrawing): number[] =>
  ofKind(d, "fill").flatMap((e) => (e.shape.kind === "fill" ? e.shape.rings.map((r) => areaOfRing(r)) : [])).sort((a, b) => a - b);
/** The total area of a drawing's fill rings (for drawings with no holes). */
const areaOf = (d: DxfDrawing): number => fillRingAreas(d).reduce((s, a) => s + a, 0);
const bbox = (list: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } => ({
  x0: Math.min(...list.map((p) => p.x)),
  y0: Math.min(...list.map((p) => p.y)),
  x1: Math.max(...list.map((p) => p.x)),
  y1: Math.max(...list.map((p) => p.y)),
});

// ---- pictures, entities and units ----------------------------------------------------------------

/** A PNG header of w by h pixels (the IHDR is all the reader needs), as a base64 data URL. */
const pngUrl = (w: number, h: number): string => {
  const be = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13), 0x49, 0x48, 0x44, 0x52, ...be(w), ...be(h), 8, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
};
const pngBytes = (w: number, h: number): Uint8Array => Uint8Array.from(atob(pngUrl(w, h).split(",")[1]), (c) => c.charCodeAt(0));
const picturesOf = (d: DxfDrawing): Extract<DxfEntity["shape"], { kind: "picture" }>[] =>
  d.entities.flatMap((e) => (e.shape.kind === "picture" ? [e.shape] : []));
const cornersNear = (got: readonly Pt[], want: readonly Pt[]): boolean => got.length === want.length && want.every((w, i) => near(got[i].x, w.x, 1e-6) && near(got[i].y, w.y, 1e-6));

{
  // 2 by 1 pixels stretched into a box at (1, 2) 4 by 2 units, drawn at 10 mm over a 10-unit viewBox (y flipped about 10):
  // corners bottom left, bottom right, top right, top left
  const d = parseSvg(SVG(TEN, `<image x="1" y="2" width="4" height="2" preserveAspectRatio="none" href="${pngUrl(2, 1)}"/>`));
  const [p] = picturesOf(d);
  check(p !== undefined && cornersNear(p.corners, [{ x: 1, y: 6 }, { x: 5, y: 6 }, { x: 5, y: 8 }, { x: 1, y: 8 }]) && p.clip === null, `an embedded PNG is a picture on its box, corners bottom left first (${p ? JSON.stringify(p.corners) : "none"})`);
  check(p !== undefined && p.bytes.length > 20 && p.file === "" && d.skipped["image"] === undefined, "an embedded picture is not skipped and keeps its bytes");
}
{
  // meet: 2 by 1 pixels in a 4 by 4 box is 4 by 2, centred vertically (its top at 1 and bottom at 3 from the top)
  const d = parseSvg(SVG(TEN, `<image x="0" y="0" width="4" height="4" href="${pngUrl(2, 1)}"/>`));
  const [p] = picturesOf(d);
  check(p !== undefined && cornersNear(p.corners, [{ x: 0, y: 7 }, { x: 4, y: 7 }, { x: 4, y: 9 }, { x: 0, y: 9 }]), "a meet fit keeps the picture's proportion and centres it in the box");
}
{
  // slice: 2 by 1 pixels fill a 4 by 4 box at 4 times, so 2 units either side are cut by the box clip
  const d = parseSvg(SVG(TEN, `<image x="0" y="0" width="4" height="4" preserveAspectRatio="xMidYMid slice" href="${pngUrl(2, 1)}"/>`));
  const [p] = picturesOf(d);
  check(p !== undefined && cornersNear(p.corners, [{ x: -2, y: 6 }, { x: 6, y: 6 }, { x: 6, y: 10 }, { x: -2, y: 10 }]) && p.clip !== null && cornersNear(p.clip, [{ x: 0, y: 6 }, { x: 4, y: 6 }, { x: 4, y: 10 }, { x: 0, y: 10 }]), "a slice fit overflows the box and the box clips it");
}
{
  // the element's own transform moves its corners; with no width or height the picture's own size is used
  const d = parseSvg(SVG(TEN, `<g transform="translate(5 0)"><image x="0" y="0" href="${pngUrl(2, 1)}"/></g>`));
  const [p] = picturesOf(d);
  check(p !== undefined && cornersNear(p.corners, [{ x: 5, y: 9 }, { x: 7, y: 9 }, { x: 7, y: 10 }, { x: 5, y: 10 }]), `the transform moves the picture, and a missing size is the picture's (${p ? JSON.stringify(p.corners) : "none"})`);
}
{
  // a picture not given: its outline, its file listed in missingImages, counted as skipped
  const d = parseSvg(SVG(TEN, '<image x="0" y="0" width="2" height="2" href="pics/missing.png"/>'));
  check(d.missingImages?.length === 1 && d.missingImages[0] === "missing.png" && d.skipped["image"] === 1 && picturesOf(d).length === 0 && ofKind(d, "polyline").length === 1, "a picture not given is its outline, listed in missingImages and counted as skipped");
  // given beside the SVG (by upper-case name, folders dropped), it is a picture
  const given = parseSvgReport(SVG(TEN, '<image x="0" y="0" width="2" height="2" href="img/Photo.PNG"/>'), new Map([["PHOTO.PNG", pngBytes(2, 2)]]));
  const [g] = picturesOf(given.drawing);
  check(g !== undefined && g.file === "Photo.PNG" && given.drawing.missingImages === undefined, "a picture given beside the SVG is placed (its name matched without case or folders)");
}
{
  // an SVG picture is not a raster: its outline is drawn
  const d = parseSvg(SVG(TEN, `<image x="0" y="0" width="2" height="2" href="data:image/svg+xml;base64,${btoa("<svg/>")}"/>`));
  check(picturesOf(d).length === 0 && d.skipped["image"] === 1, "an SVG picture is drawn as its outline and counted");
}
{
  // DOCTYPE entities: a markup entity adds its element, an undeclared one is left as written
  const d = parseSvg(`<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY box "<rect x='0' y='0' width='5' height='5'/>"> ]><svg xmlns="http://www.w3.org/2000/svg" ${TEN}>&box;<text x="1" y="9">&nothere;</text></svg>`);
  check(ofKind(d, "fill").length === 1 && d.entities.some((e) => e.shape.kind === "text" && e.shape.text === "&nothere;"), "an entity from the DOCTYPE adds its markup, and an undeclared one is kept as written");
  const nested = parseSvgReport(`<!DOCTYPE svg [ <!ENTITY a "<rect x='0' y='0' width='5' height='5'/>"> <!ENTITY b "&a;&a;"> ]><svg xmlns="http://www.w3.org/2000/svg" ${TEN}>&b;</svg>`);
  check(nested.drawing.entities.filter((e) => e.shape.kind === "fill").length === 2, "entities nested in one another expand");
  const ext = parseSvgReport(`<!DOCTYPE svg [ <!ENTITY e SYSTEM "other.xml"> ]><svg xmlns="http://www.w3.org/2000/svg" ${TEN}><rect width="2" height="2"/></svg>`);
  check((ext.notes["external entity (not read)"] ?? 0) === 1 && ext.drawing.entities.length > 0, "an external entity is noted and not read");
  let laughed: string | null = null;
  try {
    // each entity holds ten of the one before, so the eighth is 10^8 characters: refused at once, not built
    let decl = `<!ENTITY e0 "0123456789">`;
    for (let i = 1; i < 8; i++) decl += ` <!ENTITY e${i} "${`&e${i - 1};`.repeat(10)}">`;
    parseSvgReport(`<!DOCTYPE svg [ ${decl} ]><svg xmlns="http://www.w3.org/2000/svg" ${TEN}>&e7;</svg>`);
  } catch (err) {
    laughed = err instanceof Error ? err.message : String(err);
  }
  check(laughed !== null && /expand to too much/.test(laughed), `a file whose entities grow past the limit is refused, not read (${laughed})`);
}
{
  // cap, ch and ic are the font's units: 0.72, 0.5 and 1 em of 16 px, here at 1 user unit per mm
  const d = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><rect x="0" y="0" width="1ic" height="1cap"/><rect x="50" y="0" width="1ch" height="1"/></svg>`);
  const fills = ofKind(d, "fill");
  const first = bbox(ringOf(fills[0]));
  check(near(first.x1 - first.x0, 16, 1e-6) && near(first.y1 - first.y0, 11.52, 1e-6), `cap and ic are read as 0.72 and 1 em (${(first.x1 - first.x0).toFixed(3)} by ${(first.y1 - first.y0).toFixed(3)})`);
  const second = bbox(ringOf(fills[1]));
  check(near(second.x1 - second.x0, 8, 1e-6), "ch is read as half an em");
}

// ---- refusal ----------------------------------------------------------------------------------

function refuses(text: string): string | null {
  try {
    parseSvg(text);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
const notSvg = refuses("<html><body/></html>");
check(notSvg !== null && /not an SVG file: the root element is <html>/.test(notSvg), `a non-SVG root is refused: ${notSvg}`);
const broken = refuses("<svg <<<");
check(broken !== null && /not an SVG file/.test(broken), `text that is not XML is refused: ${broken}`);

// ---- units and the flip -----------------------------------------------------------------------

{
  // 100 mm over 200 user units is 0.5 mm a unit; the rect fills the viewBox, so its ring is the box, upright
  const d = parseSvg(SVG('width="100mm" height="50mm" viewBox="0 0 200 100"', '<rect x="0" y="0" width="200" height="100" fill="red"/>'));
  check(near(d.mmPerUnit, 0.5, 1e-9), `mm per unit is 0.5 for 100 mm over 200 units (${d.mmPerUnit})`);
  const fill = ofKind(d, "fill")[0];
  const ring = ringOf(fill);
  const b = bbox([...ring]);
  check(near(b.x0, 0) && near(b.x1, 200) && near(b.y0, 0) && near(b.y1, 100), `the rect's ring is the viewBox box (${JSON.stringify(b)})`);
  check(hasPt([...ring], 0, 100), "the top-left of the SVG (y = 0) is the top of the drawing (y = 100)");
}
{
  // preserveAspectRatio none: 200 mm by 50 mm over a 100 by 100 viewBox stretches x by 4 against y
  const d = parseSvg(SVG('width="200mm" height="50mm" viewBox="0 0 100 100" preserveAspectRatio="none"', '<rect x="0" y="0" width="100" height="100" fill="red"/>'));
  const ring = ringOf(ofKind(d, "fill")[0]);
  const b = bbox(ring);
  check(near(b.x1, 400, 1e-6) && near(b.y1, 100, 1e-6) && near(d.mmPerUnit, 0.5, 1e-9), `preserveAspectRatio none stretches x to 400 units (${b.x1}), mm per unit 0.5`);
}
{
  // no viewBox: the width and height in px are the user units, 1 unit = 25.4/96 mm
  const d = parseSvg(SVG('width="96" height="96"', '<rect x="0" y="0" width="10" height="10" fill="red"/>'));
  check(near(d.mmPerUnit, 25.4 / 96, 1e-12), `no viewBox: 96 px is 25.4 mm (mm per unit ${d.mmPerUnit})`);
}

// ---- arcs: hand numbers ------------------------------------------------------------------------

{
  // M0 0 A1 1 0 0 1 2 0: centre (1,0), from angle pi to 2pi through (1,-1). Flipped about 10: centre (1,10),
  // starts at (0,10) at 180 degrees; the y-flip reverses the sweep, so it is -180 degrees.
  const d = parseSvg(SVG(TEN, '<path d="M0 0 A1 1 0 0 1 2 0" fill="none" stroke="black"/>'));
  const a = ofKind(d, "arc")[0];
  const s = a && a.shape.kind === "arc" ? a.shape : null;
  check(s !== null && near(s.center.x, 1) && near(s.center.y, 10) && near(s.radius, 1), "arc A1 1 0 0 1 2 0: centre (1,10), radius 1");
  check(s !== null && near(s.startAngle, 180) && near(s.sweepAngle, -180), `arc sweep -180 from 180 degrees (${s?.startAngle}, ${s?.sweepAngle})`);
}
{
  // M0 0 A2 2 0 0 1 2 0: centre (1, sqrt 3), from 240 to 300 degrees (a 60 degree sweep). Flipped: centre
  // (1, 10 - sqrt 3), start angle atan2(sqrt 3, -1) = 120 degrees, sweep -60 degrees, ending at (2,10).
  const d = parseSvg(SVG(TEN, '<path d="M0 0 A2 2 0 0 1 2 0" fill="none" stroke="black"/>'));
  const s = ofKind(d, "arc")[0]?.shape;
  check(s?.kind === "arc" && near(s.center.x, 1) && near(s.center.y, 10 - Math.sqrt(3)) && near(s.radius, 2), "small arc: centre (1, 10 - sqrt 3), radius 2");
  check(s?.kind === "arc" && near(s.startAngle, 120, 1e-6) && near(s.sweepAngle, -60, 1e-6), `small arc: start 120, sweep -60 (${s?.kind === "arc" ? s.startAngle : "-"}, ${s?.kind === "arc" ? s.sweepAngle : "-"})`);
}
{
  // the compact flags: "A2 2 0 01 2 0" is the same arc as "A2 2 0 0 1 2 0"
  const a = parseSvg(SVG(TEN, '<path d="M0 0 A2 2 0 0 1 2 0" fill="none" stroke="black"/>'));
  const b = parseSvg(SVG(TEN, '<path d="M0 0 A2 2 0 01 2 0" fill="none" stroke="black"/>'));
  check(JSON.stringify(a.entities) === JSON.stringify(b.entities), "compact arc flags (01) read as the spaced flags");
}
{
  // a circle stroked is one arc of 360 degrees; an ellipse that is not a circle is a closed polyline on the ellipse
  const c = parseSvg(SVG(TEN, '<circle cx="5" cy="5" r="3" fill="none" stroke="black"/>'));
  const s = ofKind(c, "arc")[0]?.shape;
  check(s?.kind === "arc" && near(s.radius, 3) && near(s.center.x, 5) && near(s.center.y, 5) && near(Math.abs(s.sweepAngle), 360), "circle stroke is an arc of 360 degrees");
  const e = parseSvg(SVG(TEN, '<ellipse cx="5" cy="5" rx="4" ry="2" fill="none" stroke="black"/>'));
  const p = pts(ofKind(e, "polyline")[0]);
  const onEllipse = p.every((q) => near(((q.x - 5) / 4) ** 2 + ((q.y - 5) / 2) ** 2, 1, 1e-9));
  check(p.length >= 60 && onEllipse && ofKind(e, "arc").length === 0, `ellipse stroke is a polyline on the ellipse (${p.length} points)`);
}

// ---- rounded corners ---------------------------------------------------------------------------

{
  // rect 0..10 with rx 2: the top-right corner arc has centre (8,2) and ends at (10,2), flipped to (10,8)
  const d = parseSvg(SVG(TEN, '<rect x="0" y="0" width="10" height="10" rx="2" fill="blue" stroke="none"/>'));
  const ring = ringOf(ofKind(d, "fill")[0]);
  const b = bbox(ring);
  check(hasPt(ring, 10, 8) && near(b.x0, 0) && near(b.x1, 10) && near(b.y0, 0) && near(b.y1, 10), "rounded rect: corner point (10,8) and the box 0..10");
  check(!hasPt(ring, 10, 10), "rounded rect: the sharp corner is cut away");
}

// ---- path commands -----------------------------------------------------------------------------

{
  // the relative path and its absolute form (worked by hand: M1 1, L3 1, H4, V2, C to (7,3), S to (9,3),
  // Q to (11,3), T to (13,3)) read to the same drawing
  const rel = parseSvg(SVG(TEN, '<path d="m1 1 l2 0 h1 v1 c1 0 2 1 3 1 s1 1 2 0 q1 0 2 0 t2 0 z" fill="none" stroke="black"/>'));
  const abs = parseSvg(SVG(TEN, '<path d="M1 1 L3 1 H4 V2 C5 2 6 3 7 3 S8 4 9 3 Q10 3 11 3 T13 3 Z" fill="none" stroke="black"/>'));
  check(JSON.stringify(rel.entities) === JSON.stringify(abs.entities) && abs.entities.length === 1, "relative commands (m l h v c s q t z) read as their absolute forms");
  const p = pts(abs.entities[0]);
  check(hasPt(p, 13, 7) && hasPt(p, 9, 7), "path points: (13,3) flips to (13,7); (9,3) to (9,7)");
}
{
  // a path with an error reads up to the error: "M0 0 L1 1 X 5" keeps the one segment
  const d = parseSvg(SVG(TEN, '<path d="M0 0 L1 1 X 5" fill="none" stroke="black"/>'));
  check(pts(d.entities[0]).length === 2, "a path reads up to its first error");
}

// ---- transforms ----------------------------------------------------------------------------------

{
  // translate(2,0) scale(2): (x,y) to (2+2x, 2y); the rect 0..1 becomes 2..4, flipped to y 6..10 -> 10-2y
  const d = parseSvg(SVG(TEN, '<g transform="translate(2,0) scale(2)"><rect x="0" y="0" width="1" height="1" fill="black" stroke="none"/></g>'));
  const ring = ringOf(ofKind(d, "fill")[0]);
  const b = bbox(ring);
  check(near(b.x0, 2) && near(b.x1, 4) && near(b.y0, 8) && near(b.y1, 10), `translate then scale: box 2..4 by 8..10 (${JSON.stringify(b)})`);
}
{
  // rotate(90 5 5) turns (6,5) to (5,6) and (7,5) to (5,7); flipped they are (5,4) and (5,3)
  const d = parseSvg(SVG(TEN, '<path transform="rotate(90 5 5)" d="M6 5 L7 5" fill="none" stroke="black"/>'));
  const p = pts(d.entities[0]);
  check(hasPt(p, 5, 4) && hasPt(p, 5, 3), "rotate(90 5 5) about a centre");
}
{
  // skewX(45): (0,1) to (1,1), flipped to (1,9)
  const d = parseSvg(SVG(TEN, '<path transform="skewX(45)" d="M0 0 L0 1" fill="none" stroke="black"/>'));
  check(hasPt(pts(d.entities[0]), 1, 9), "skewX(45) shears by tan 45 degrees");
}
{
  // matrix(1,0,0,1,3,4) moves (0,0) to (3,4), flipped to (3,6)
  const d = parseSvg(SVG(TEN, '<path transform="matrix(1 0 0 1 3 4)" d="M0 0 L0 0.001" fill="none" stroke="black"/>'));
  check(hasPt(pts(d.entities[0]), 3, 6), "matrix(a b c d e f) is read in its own order");
}

// ---- use, symbol and cycles --------------------------------------------------------------------

{
  // use x=2 y=3 under scale(2): the rect 0..1 becomes (4..6, 6..8), flipped to y 2..4
  const d = parseSvg(SVG(TEN, '<defs><rect id="r" width="1" height="1"/></defs><use href="#r" x="2" y="3" transform="scale(2)" fill="black" stroke="none"/>'));
  const b = bbox(ringOf(ofKind(d, "fill")[0]));
  check(near(b.x0, 4) && near(b.x1, 6) && near(b.y0, 2) && near(b.y1, 4), `use with x, y and a transform (${JSON.stringify(b)})`);
}
{
  // a symbol's viewBox 0 0 1 1 fitted into a use of 10 by 10: the unit square fills the box
  const d = parseSvg(SVG(TEN, '<symbol id="s" viewBox="0 0 1 1"><rect width="1" height="1" stroke="none" fill="black"/></symbol><use href="#s" width="10" height="10"/>'));
  const b = bbox(ringOf(ofKind(d, "fill")[0]));
  check(near(b.x0, 0) && near(b.x1, 10) && near(b.y0, 0) && near(b.y1, 10), "symbol with a viewBox fitted by use width and height");
}
{
  const d = parseSvg(SVG(TEN, '<use id="u" href="#u"/>'));
  check((d.skipped["use (cycle)"] ?? 0) === 1, "a use that uses itself is counted, not followed");
}

// ---- styles ------------------------------------------------------------------------------------

const fillOf = (body: string, rootAttrs = ""): number | undefined => {
  const d = parseSvg(SVG(`${TEN} ${rootAttrs}`, body));
  const f = ofKind(d, "fill")[0];
  return f ? f.style.color : undefined;
};
check(fillOf('<rect width="1" height="1" fill="#f00"/>') === 0xff0000, "fill #rgb");
check(fillOf('<rect width="1" height="1" fill="#1a2b3c"/>') === 0x1a2b3c, "fill #rrggbb");
check(fillOf('<rect width="1" height="1" fill="rgb(0, 128, 255)"/>') === 0x0080ff, "fill rgb()");
check(fillOf('<rect width="1" height="1" fill="rgb(100%, 0%, 0%)"/>') === 0xff0000, "fill rgb() with percentages");
check(fillOf('<rect width="1" height="1" fill="hsl(120, 100%, 25%)"/>') === 0x008000, "fill hsl() is rgb(0,128,0)");
check(fillOf('<rect width="1" height="1" fill="Navy"/>') === 0x000080, "fill a colour name, case free");
check(fillOf('<rect width="1" height="1" fill="#abc"/>') === 0xaabbcc, "fill #abc");
check(fillOf('<rect width="1" height="1" fill="currentColor"/>', 'color="#123456"') === 0x123456, "fill currentColor takes color");
check(fillOf('<rect width="1" height="1" fill="rgba(255,0,0,0.5)"/>') === 0xff0000, "fill rgba() keeps the colour");
check(fillOf('<rect width="1" height="1" fill="#f00" style="fill:#00f"/>') === 0x0000ff, "the style attribute beats the presentation attribute");
{
  const d = parseSvg(SVG(TEN, '<style>.a{fill:#ff0000} #b{fill:#008000} rect{stroke:blue}</style><rect class="a" width="1" height="1"/><rect id="b" class="a" width="1" height="1"/>'));
  const fills = ofKind(d, "fill").map((e) => e.style.color);
  check(fills[0] === 0xff0000 && fills[1] === 0x008000, "a sheet: .class then #id (the id is more specific)");
}
{
  // descendant (a space) and child (>) combinators match the element's ancestors; the rule that is left out is noted
  const fillsOf = (css: string, body: string): number[] =>
    ofKind(parseSvg(SVG(TEN, `<style>${css}</style>${body}`)), "fill").map((e) => e.style.color);
  const RED = 0xff0000;
  const GREEN = 0x00ff00;
  const BLACK = 0x000000;
  let f = fillsOf("g .a{fill:#ff0000}", '<g><rect class="a" width="1" height="1"/></g><rect class="a" x="2" width="1" height="1"/>');
  check(f[0] === RED && f[1] === BLACK, "a descendant rule (g .a) colours the rect inside a g and not the one outside");
  f = fillsOf("g .a{fill:#ff0000}", '<g><g><g><rect class="a" width="1" height="1"/></g></g></g>');
  check(f[0] === RED, "a descendant rule matches an ancestor several levels up");
  f = fillsOf("g > rect{fill:#00ff00}", '<g><rect width="1" height="1"/></g><rect x="2" width="1" height="1"/>');
  check(f[0] === GREEN && f[1] === BLACK, "a child rule (g > rect) colours a direct child and not the rect outside a g");
  f = fillsOf("svg > rect{fill:#00ff00}", '<g><rect width="1" height="1"/></g><rect x="2" width="1" height="1"/>');
  check(f[0] === BLACK && f[1] === GREEN, "a child rule does not match a rect that is a grandchild of svg");
  f = fillsOf("g > .a{fill:#ff0000}", '<g><g><rect class="a" width="1" height="1"/></g></g>');
  check(f[0] === RED, "a child rule whose parent is itself a g matches the rect in it");
  f = fillsOf("g > rect{fill:#00ff00} rect{fill:#ff0000}", '<g><rect width="1" height="1"/></g>');
  check(f[0] === GREEN, "specificity beats source order: g > rect (1 tag and 1 tag) over a later rect rule");
  f = fillsOf(".a{fill:#00ff00} g .a{fill:#ff0000}", '<g><rect class="a" width="1" height="1"/></g>');
  check(f[0] === RED, "a descendant rule (11) beats a class rule (10) earlier in the sheet");
  const { notes, drawing } = parseSvgReport(SVG(TEN, '<style>g + rect{fill:#0000ff} @media print{rect{fill:#ff0000}}</style><g/><rect width="1" height="1"/>'));
  check((notes["CSS selector not handled"] ?? 0) === 1 && (notes["CSS at-rule not handled"] ?? 0) === 1, "a sibling rule (g + rect) and an at-rule are noted, not applied");
  check(ofKind(drawing, "fill").length === 1 && ofKind(drawing, "fill")[0].style.color === BLACK, "the sibling rule is left out: the rect keeps its default fill");
}
check(ofKind(parseSvg(SVG(TEN, '<rect width="1" height="1" fill="black" display="none"/>')), "fill").length === 0, "display none is left out");
{
  const d = parseSvg(SVG(TEN, '<g visibility="hidden"><rect width="1" height="1" fill="black"/><rect visibility="visible" x="2" width="1" height="1" fill="black"/></g>'));
  check(ofKind(d, "fill").length === 1, "visibility hidden is left out, a visible child is kept");
}
{
  const d = parseSvg(SVG(TEN, '<rect width="1" height="1" fill="black" stroke="black" stroke-width="0.5" stroke-dasharray="2 1"/>'));
  const line = d.entities.find((e) => e.shape.kind === "polyline");
  check(line?.style.weight !== null && near(line?.style.weight ?? 0, 0.5, 1e-9), `stroke-width 0.5 is 0.5 mm (${line?.style.weight})`);
  check(line?.style.lineType?.dashes.length === 2 && near(line.style.lineType.dashes[0], 2) && near(line.style.lineType.dashes[1], -1), "stroke-dasharray 2 1 is dashes 2 and gap -1");
}
{
  const d = parseSvg(SVG(TEN, '<path d="M0 0 L1 1" fill="none" stroke="#00ff00" stroke-width="2" stroke-opacity="0.5"/>'));
  const { notes } = parseSvgReport(SVG(TEN, '<path d="M0 0 L1 1" fill="none" stroke="#00ff00" stroke-opacity="0.5"/>'));
  check(d.entities[0].style.color === 0x00ff00 && near(d.entities[0].style.opacity ?? 1, 0.5) && Object.keys(notes).length === 0, "a partly transparent stroke keeps its opacity 0.5, with no note");
  // a fill's colour alpha, fill-opacity and the opacity of the shape and of its group multiply
  const g = parseSvg(SVG(TEN, '<g opacity="0.5"><rect width="1" height="1" fill="rgba(255,0,0,0.8)" fill-opacity="0.5" opacity="0.5"/></g>'));
  const fill = g.entities.find((e) => e.shape.kind === "fill");
  check(near(fill?.style.opacity ?? 1, 0.1), `a fill's alpha, fill-opacity and its own and its group's opacity multiply to 0.1 (${fill?.style.opacity})`);
  const solid = parseSvg(SVG(TEN, '<rect width="1" height="1" fill="red"/>'));
  check(solid.entities[0].style.opacity === undefined, "an opaque fill has no opacity field");
}

// ---- gradients, pattern, clip, marker, image -----------------------------------------------------

// A gradient fill is laid as a Rodeo gradient (a map from its start to its end, in the drawing's frame) and keeps
// the middle stop's colour as its fallback. Hand numbers: TEN flips y about 10, so user (x, y) is drawing (x, 10 - y).
const THREE = '<stop offset="0" stop-color="#ff0000"/><stop offset="0.5" stop-color="#00ff00"/><stop offset="1" stop-color="#0000ff"/>';
const grad = (defs: string, body = '<rect width="1" height="1" fill="url(#g)" stroke="none"/>'): { drawing: DxfDrawing; notes: Record<string, number> } => parseSvgReport(SVG(TEN, `<defs>${defs}</defs>${body}`));
{
  const { drawing: d, notes } = grad(`<linearGradient id="g">${THREE}</linearGradient>`);
  const f = ofKind(d, "fill")[0]?.style;
  const g = f?.gradient;
  check(f?.color === 0x00ff00 && (notes["gradient fill (laid as a gradient)"] ?? 0) === 1 && (notes["gradient fill (middle stop)"] ?? 0) === 0, "a gradient fill is laid as a gradient, and the middle stop's colour stays the fallback (noted)");
  check(g !== undefined && g.map.shape === 1 && near(g.map.origin.x, 0) && near(g.map.origin.y, 10) && near(g.map.u.x, 1) && near(g.map.u.y, 10), `a bounding-box linear gradient runs from the box's left to its right, (0,10) to (1,10) (${g ? JSON.stringify(g.map) : "none"})`);
  check(g !== undefined && g.stops.length === 3 && g.stops[0].color === "#ff0000" && g.stops[2].color === "#0000ff" && near(g.stops[1].at, 0.5) && g.stops.every((st) => st.opacity === 1), "its stops keep their offsets and colours in order");
}
{
  const { drawing: d } = grad(`<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="2" y1="0" x2="100%" y2="0" gradientTransform="translate(0 1)">${THREE}</linearGradient>`, '<rect width="5" height="5" fill="url(#g)" stroke="none"/>');
  const g = ofKind(d, "fill")[0]?.style.gradient;
  // user space: (2,0) moved by translate(0 1) is (2,1), drawing (2,9); x2 100% of the 10-unit width, (10,1), drawing (10,9)
  check(g !== undefined && near(g.map.origin.x, 2) && near(g.map.origin.y, 9) && near(g.map.u.x, 10) && near(g.map.u.y, 9), `userSpaceOnUse with percent and gradientTransform: (2,9) to (10,9) (${g ? JSON.stringify(g.map) : "none"})`);
}
{
  const { drawing: d } = grad(`<linearGradient id="a">${THREE}</linearGradient><linearGradient id="b" href="#a" x2="0" y2="1"/>`, '<rect width="1" height="1" fill="url(#b)" stroke="none"/>');
  const g = ofKind(d, "fill")[0]?.style.gradient;
  check(g !== undefined && g.stops.length === 3 && g.stops[0].color === "#ff0000" && near(g.map.u.x, 0) && near(g.map.u.y, 9), `a gradient with no stops of its own takes them and its own end through href (${g ? JSON.stringify(g.map) : "none"})`);
}
{
  const { drawing: d } = grad('<radialGradient id="g"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#000000"/></radialGradient>', '<rect width="2" height="2" fill="url(#g)" stroke="none"/>');
  const g = ofKind(d, "fill")[0]?.style.gradient;
  // the box (0,0) to (2,2): centre (1,1), radius 1 in both axes; drawing centre (1,9), x reach (2,9), y reach (1,8)
  check(g !== undefined && g.map.shape === 2 && near(g.map.origin.x, 1) && near(g.map.origin.y, 9) && near(g.map.u.x, 2) && near(g.map.u.y, 9) && near(g.map.v.x, 1) && near(g.map.v.y, 8), `a bounding-box radial gradient is centred on the box with its radius reaching the edge (${g ? JSON.stringify(g.map) : "none"})`);
}
{
  const { notes } = grad('<radialGradient id="g" fx="0.1">' + THREE + '</radialGradient>');
  check((notes["radial gradient focal point (not drawn: its centre is used)"] ?? 0) === 1, "a focal point the map can't say is noted");
}
{
  const { drawing: d, notes } = grad(`<linearGradient id="g" spreadMethod="reflect">${THREE}</linearGradient>`);
  check((notes["gradient spreadMethod reflect or repeat (padded)"] ?? 0) === 1 && ofKind(d, "fill")[0]?.style.gradient !== undefined, "a reflect spread is noted and drawn padded");
}
{
  const { drawing: d } = grad('<linearGradient id="g" x1="0.5" x2="0.5" y1="0.5" y2="0.5">' + THREE + '</linearGradient>');
  const f = ofKind(d, "fill")[0]?.style;
  check(f?.color === 0x0000ff && f.gradient === undefined, "a gradient of no length is its last stop's colour, solid");
}
{
  const { drawing: d, notes } = grad('<linearGradient id="g"><stop offset="0" stop-color="#ff0000" stop-opacity="0.25"/><stop offset="1" stop-color="#0000ff"/></linearGradient>');
  const g = ofKind(d, "fill")[0]?.style.gradient;
  check(g !== undefined && near(g.stops[0].opacity, 0.25) && near(g.stops[1].opacity, 1) && (notes["gradient fill (laid as a gradient)"] ?? 0) === 1, "a stop's opacity is kept on the stop");
}
{
  const { drawing: d, notes } = grad(`<linearGradient id="g">${THREE}</linearGradient>`, '<rect width="1" height="1" fill="none" stroke="url(#g)"/>');
  const outline = d.entities.find((e) => e.shape.kind === "polyline");
  check(outline?.style.color === 0x00ff00 && outline.style.gradient === undefined && (notes["gradient on a stroke or text (middle stop)"] ?? 0) === 1, "a gradient stroke takes the middle stop's colour (noted, not laid)");
}
{
  const { drawing, notes } = parseSvgReport(SVG(TEN, '<defs><pattern id="p"><rect width="1" height="1"/></pattern></defs><rect width="1" height="1" fill="url(#p)"/>'));
  check(drawing.entities.length === 0 && (notes["pattern fill (not drawn)"] ?? 0) === 1, "a pattern fill is not drawn and is noted");
}
{
  // a clipPath of one rect (userSpaceOnUse, no transform) cuts what it clips to the rect: a rect 2 to 6 user units square,
  // drawn with y flipped about 10 (so y 2 to 6 is 4 to 8 in the drawing)
  const CLIP = '<defs><clipPath id="c"><rect x="2" y="2" width="4" height="4"/></clipPath></defs>';
  const box = (d: DxfDrawing): { x0: number; y0: number; x1: number; y1: number } => bbox(ofKind(d, "fill").flatMap((e) => ringOf(e)));
  const rect = parseSvg(SVG(TEN, `${CLIP}<rect width="10" height="10" fill="black" clip-path="url(#c)"/>`));
  const b = box(rect);
  check(ofKind(rect, "fill").length === 1 && near(b.x0, 2) && near(b.x1, 6) && near(b.y0, 4) && near(b.y1, 8), `a rect clipPath cuts a rect to its box (x ${b.x0} to ${b.x1}, y ${b.y0} to ${b.y1}, want 2 to 6 and 4 to 8)`);
  const { drawing: tri, notes: triNotes } = parseSvgReport(SVG(TEN, `${CLIP}<path d="M 0 0 L 10 10 L 0 10 Z" fill="black" clip-path="url(#c)"/>`));
  const pb = box(tri);
  check(ofKind(tri, "fill").length === 1 && near(pb.x0, 2) && near(pb.x1, 6) && near(pb.y0, 4) && near(pb.y1, 8) && (triNotes["clip-path (drawn unclipped)"] ?? 0) === 0, `a rect clipPath cuts a path to the rect (x ${pb.x0} to ${pb.x1}, y ${pb.y0} to ${pb.y1}, want 2 to 6 and 4 to 8)`);
  const grp = parseSvg(SVG(TEN, `${CLIP}<g clip-path="url(#c)"><rect width="10" height="10" fill="black"/></g>`));
  const gb = box(grp);
  check(near(gb.x0, 2) && near(gb.x1, 6) && near(gb.y0, 4) && near(gb.y1, 8), "a rect clipPath cuts a group's content to the rect");
  const circle = parseSvgReport(SVG(TEN, '<defs><clipPath id="c"><circle cx="5" cy="5" r="2"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c)"/>'));
  const ca = areaOf(circle.drawing);
  check(Math.abs(ca - Math.PI * 4) < 0.05 && (circle.notes["clip-path (drawn unclipped)"] ?? 0) === 0, `a circle clipPath cuts a rect to the circle's inside (area ${ca.toFixed(3)}, want pi x 4 = 12.566)`);
  const withTf = parseSvgReport(SVG(TEN, '<defs><clipPath id="c" transform="translate(1 0)"><rect x="2" y="2" width="4" height="4"/></clipPath></defs><rect width="10" height="10" fill="black" clip-path="url(#c)"/>'));
  const wt = box(withTf.drawing);
  check(near(wt.x0, 3) && near(wt.x1, 7) && near(wt.y0, 4) && near(wt.y1, 8) && (withTf.notes["clip-path (drawn unclipped)"] ?? 0) === 0, `a clipPath's transform moves its rect (x ${wt.x0} to ${wt.x1}, want 3 to 7)`);
  // the even-odd rule: a square with a square hole is a frame; the nonzero rule fills the hole when both squares turn the same way,
  // and cuts it out when the hole turns the other way
  const SQ = 'M 0 0 L 10 0 L 10 10 L 0 10 Z';
  const frame = (d: string, rule: string): number[] => fillRingAreas(parseSvgReport(SVG(TEN, `<defs><clipPath id="c"><path d="${d}"${rule}/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c)"/>`)).drawing);
  const eo = frame(`${SQ} M 3 3 L 7 3 L 7 7 L 3 7 Z`, ' clip-rule="evenodd"');
  check(eo.length === 2 && near(eo[0], 16) && near(eo[1], 100), `an evenodd clip with a hole cuts a rect to a frame (areas ${eo.map((a) => a.toFixed(2)).join(", ")}, want 16 and 100)`);
  const nzSame = frame(`${SQ} M 3 3 L 7 3 L 7 7 L 3 7 Z`, "");
  check(nzSame.length === 1 && near(nzSame[0], 100), `a nonzero clip whose hole turns the same way fills it (areas ${nzSame.map((a) => a.toFixed(2)).join(", ")}, want 100)`);
  const nzOpp = frame(`${SQ} M 3 3 L 3 7 L 7 7 L 7 3 Z`, "");
  check(nzOpp.length === 2 && near(nzOpp[0], 16) && near(nzOpp[1], 100), `a nonzero clip whose hole turns the other way is a frame (areas ${nzOpp.map((a) => a.toFixed(2)).join(", ")}, want 16 and 100)`);
  // two children are unioned: two disjoint 4 by 10 rects are 80 square units of a 10 by 10 rect
  const two = parseSvgReport(SVG(TEN, '<defs><clipPath id="c"><rect width="4" height="10"/><rect x="6" width="4" height="10"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c)"/>'));
  check(near(areaOf(two.drawing), 80), `two clipPath children are unioned (area ${areaOf(two.drawing).toFixed(3)}, want 80)`);
  // a clip-path on the clipPath itself intersects its region: a whole-rect clip cut to 2 to 6 leaves a 4 by 4 box
  const selfCp = parseSvgReport(SVG(TEN, '<defs><clipPath id="c2"><rect x="2" y="2" width="4" height="4"/></clipPath><clipPath id="c1" clip-path="url(#c2)"><rect width="10" height="10"/><circle cx="5" cy="5" r="100"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c1)"/>'));
  const sb = box(selfCp.drawing);
  check(near(areaOf(selfCp.drawing), 16) && near(sb.x0, 2) && near(sb.x1, 6), `a clip-path on the clipPath intersects its region (area ${areaOf(selfCp.drawing).toFixed(3)}, want 16)`);
  // objectBoundingBox fractions: 0 to 0.5 of the element's box (x 2 to 8, y 2 to 8 in user units) is x 2 to 5, and y 2 to 5
  // (drawn y flipped about 10: 5 to 8)
  const obb = parseSvgReport(SVG(TEN, '<defs><clipPath id="c" clipPathUnits="objectBoundingBox"><rect width="0.5" height="0.5"/></clipPath></defs><rect x="2" y="2" width="6" height="6" fill="black" stroke="none" clip-path="url(#c)"/>'));
  const ob = box(obb.drawing);
  check(near(ob.x0, 2) && near(ob.x1, 5) && near(ob.y0, 5) && near(ob.y1, 8) && (obb.notes["clip-path (drawn unclipped)"] ?? 0) === 0, `objectBoundingBox fractions map through the element's box (x ${ob.x0} to ${ob.x1}, y ${ob.y0} to ${ob.y1}, want 2 to 5 and 5 to 8)`);
  // an empty clip region draws nothing
  const empty = parseSvgReport(SVG(TEN, '<defs><clipPath id="c"><circle cx="5" cy="5" r="0"/></clipPath></defs><rect width="10" height="10" fill="black" clip-path="url(#c)"/>'));
  check(ofKind(empty.drawing, "fill").length === 0, "an empty clip region draws nothing");
  // a stroked open line is cut to its pieces inside a circle: the line y = 5 from x 0 to 10 is inside x 3 to 7
  const line = parseSvgReport(SVG(TEN, '<defs><clipPath id="k"><circle cx="5" cy="5" r="2"/></clipPath></defs><path d="M 0 5 L 10 5" fill="none" stroke="black" clip-path="url(#k)"/>'));
  const lp = ofKind(line.drawing, "polyline").flatMap(pts);
  check(ofKind(line.drawing, "polyline").length === 1 && lp.length === 2 && near(Math.min(...lp.map((p) => p.x)), 3) && near(Math.max(...lp.map((p) => p.x)), 7), `a stroked open path is cut to its piece inside the clip (x ${lp.map((p) => p.x.toFixed(3)).join(", ")}, want 3 and 7)`);
  // a stroked ring cut by a circle: the ring (centre 5, 5, radius 3) crosses the clip's edge (centre 4, 5, radius 3.5) at two
  // points, so its pieces are arcs inside the clip. No piece runs along the clip's edge: no segment has both its ends on
  // the edge (a distance from the centre (4, 5) of 3.5, to 0.02 for the clip's polygon)
  const ring = parseSvgReport(SVG(TEN, '<defs><clipPath id="k"><circle cx="4" cy="5" r="3.5"/></clipPath></defs><circle cx="5" cy="5" r="3" fill="none" stroke="black" clip-path="url(#k)"/>'));
  const segs: [Pt, Pt][] = [];
  for (const e of ofKind(ring.drawing, "polyline")) if (e.shape.kind === "polyline") for (let k = 0; k + 1 < e.shape.points.length; k++) segs.push([e.shape.points[k], e.shape.points[k + 1]]);
  const onEdge = (p: Pt): boolean => Math.abs(Math.hypot(p.x - 4, p.y - 5) - 3.5) < 0.02;
  check(segs.length > 0 && !segs.some(([p, q]) => onEdge(p) && onEdge(q)), `a stroked ring cut by a circle leaves pieces off the clip's edge (${segs.length} segments, want none with both ends on the edge)`);
  // a clip-path on a clipPath child that names no clipPath is ignored, and a clip-path that refers back to its own clipPath
  // is read without that link (resvg's masking/clipPath recursive and clip-path-on-children-referencing-a-non-clipPath-element)
  const childRef = parseSvgReport(SVG(TEN, '<defs><rect id="r" width="1" height="1"/><clipPath id="c"><rect width="5" height="10" clip-path="url(#r)"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c)"/>'));
  check(near(areaOf(childRef.drawing), 50) && (childRef.notes["clip-path (drawn unclipped)"] ?? 0) === 0, `a child clip-path naming no clipPath is ignored (area ${areaOf(childRef.drawing).toFixed(3)}, want 50)`);
  const cyc = parseSvgReport(SVG(TEN, '<defs><clipPath id="c" clip-path="url(#c)"><rect width="5" height="10"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c)"/>'));
  check(near(areaOf(cyc.drawing), 50), `a recursive clip-path is read without the link back (area ${areaOf(cyc.drawing).toFixed(3)}, want 50)`);
  // a text in a clipped group stays uncut and is noted
  const txt = parseSvgReport(SVG(TEN, '<defs><clipPath id="k"><circle cx="5" cy="5" r="2"/></clipPath></defs><g clip-path="url(#k)"><text x="1" y="5">hi</text></g>'));
  check(ofKind(txt.drawing, "text").length === 1 && (txt.notes["text in a clip-path is not cut to it"] ?? 0) === 1, "a text in a circle clip stays uncut and is noted");
  // a clipPath holding a text is not read: the element is drawn unclipped and noted
  const textCp = parseSvgReport(SVG(TEN, '<defs><clipPath id="c"><text x="0" y="5">a</text></clipPath></defs><rect width="10" height="10" fill="black" clip-path="url(#c)"/>'));
  check(areaOf(textCp.drawing) > 99.9 && (textCp.notes["clip-path (drawn unclipped)"] ?? 0) === 1, "a clipPath with a text child is drawn unclipped and noted");
}
{
  // an image whose bytes do not read as a picture is drawn stretched (its size is not in the header); foreignObject is skipped
  const d = parseSvg(SVG(TEN, '<image href="data:image/png;base64,AAAA" width="1" height="1"/><foreignObject><div/></foreignObject><frobnicate/>'));
  check(d.skipped["foreignObject"] === 1 && d.skipped["frobnicate"] === 1 && d.skipped["image"] === undefined && ofKind(d, "picture").length === 1, "an unreadable picture is stretched to its box; foreignObject and an unknown element are counted as skipped");
}
{
  const { notes } = parseSvgReport(SVG(TEN, '<marker id="m"><path d="M0 0"/></marker><path d="M0 0 L1 1" marker-end="url(#m)" stroke="black"/>'));
  check((notes["marker (not drawn)"] ?? 0) === 1, "a marker reference is noted and not drawn");
}
{
  // switch takes the first child that applies: the first has a required extension, so the second draws
  const d = parseSvg(SVG(TEN, '<switch><rect requiredExtensions="http://x" width="1" height="1" fill="#ff0000"/><rect width="1" height="1" fill="#00ff00"/></switch>'));
  check(ofKind(d, "fill").length === 1 && ofKind(d, "fill")[0].style.color === 0x00ff00, "switch draws the first child that applies");
}

{
  // the even-odd rule on one self-intersecting ring (resvg's painting/fill-rule/evenodd: the pentagram of 200 units): the
  // centre pentagon is a hole, so the fill is its five tips, five triangles, and the centre point lies in none of them
  const STAR = "M 100 20 l 50 160 l -130 -100 l 160 0 l -130 100 z";
  const inside = (ring: readonly Pt[], x: number, y: number): boolean => {
    let hit = false;
    for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
      const a = ring[k];
      const b = ring[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  };
  const star200 = (rule: string): DxfDrawing => parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="200mm" viewBox="0 0 200 200"><path d="${STAR}"${rule} fill="black" stroke="none"/></svg>`);
  const eo = star200(' fill-rule="evenodd"');
  const eoRings = ofKind(eo, "fill").flatMap((e) => (e.shape.kind === "fill" ? e.shape.rings : []));
  const centre = eoRings.some((r) => inside(r, 100, 100));
  // the rings are in the drawing's space, y up (the viewBox's y is 200 minus it): the centre is (100, 100) and the top tip's
  // triangle holds (100, 170), which is SVG (100, 30)
  const tip = eoRings.some((r) => inside(r, 100, 170));
  check(eoRings.length === 5 && eoRings.every((r) => r.length === 3) && !centre && tip, `an even-odd star has its centre as a hole: five triangles, the centre out, a tip in (${eoRings.length} rings, centre ${centre}, tip ${tip})`);
  // the nonzero star is one ring, filled whole by the renderer (its centre is inside the fill)
  const nz = star200(' fill-rule="nonzero"');
  const nzRings = ofKind(nz, "fill").flatMap((e) => (e.shape.kind === "fill" ? e.shape.rings : []));
  check(nzRings.length === 1 && nzRings[0].length === 5, `a nonzero star stays one ring of its five corners (${nzRings.length} rings, ${nzRings[0]?.length ?? 0} corners)`);
  // a simple ring under the even-odd rule is unchanged: four corners, one ring
  const sq = parseSvg(SVG(TEN, '<path d="M 1 1 L 9 1 L 9 9 L 1 9 Z" fill="black" fill-rule="evenodd" stroke="none"/>'));
  const sqRings = ofKind(sq, "fill").flatMap((e) => (e.shape.kind === "fill" ? e.shape.rings : []));
  check(sqRings.length === 1 && sqRings[0].length === 4 && near(areaOfRing(sqRings[0]), 64), `an even-odd simple ring is unchanged (${sqRings.length} ring, area ${sqRings[0] ? areaOfRing(sqRings[0]).toFixed(3) : "none"}, want 64)`);
  // clip: rect(...) on a nested svg: its viewport still cuts (4 by 4), the clip property is not applied and is noted
  const nestedClip = parseSvgReport(SVG(TEN, '<svg x="2" y="2" width="4" height="4" clip="rect(1,3,3,1)"><rect width="10" height="10" fill="black" stroke="none"/></svg>'));
  check(near(areaOf(nestedClip.drawing), 16) && (nestedClip.notes["clip property (not applied)"] ?? 0) === 1, `a clip rect on a nested svg is not applied, as resvg draws it: the viewport cut stays (area ${areaOf(nestedClip.drawing).toFixed(3)}, want 16, noted once)`);
  // clip: auto is the default and is left alone
  const nestedAuto = parseSvgReport(SVG(TEN, '<svg x="2" y="2" width="4" height="4" clip="auto"><rect width="10" height="10" fill="black" stroke="none"/></svg>'));
  check(near(areaOf(nestedAuto.drawing), 16) && (nestedAuto.notes["clip property (not applied)"] ?? 0) === 0, "clip: auto is left alone (no note)");
  // the root's clip-path cuts everything drawn in it: a rect clipPath cuts a black rect to its 4 by 4 box, a circle one to its disc
  const rootRect = parseSvgReport(SVG(`${TEN} clip-path="url(#c)"`, '<defs><clipPath id="c"><rect x="2" y="2" width="4" height="4"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none"/>'));
  const rb = bbox(ringOf(ofKind(rootRect.drawing, "fill")[0]));
  check(near(areaOf(rootRect.drawing), 16) && near(rb.x0, 2) && near(rb.x1, 6) && near(rb.y0, 4) && near(rb.y1, 8), `a root clip-path cuts the shapes drawn in it (area ${areaOf(rootRect.drawing).toFixed(3)}, want 16, x 2 to 6, y 4 to 8)`);
  const rootCircle = parseSvgReport(SVG(`${TEN} clip-path="url(#c)"`, '<defs><clipPath id="c"><circle cx="5" cy="5" r="2"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none"/>'));
  check(Math.abs(areaOf(rootCircle.drawing) - Math.PI * 4) < 0.05 && (rootCircle.notes["clip-path (drawn unclipped)"] ?? 0) === 0, `a root clip-path of a circle cuts to the disc (area ${areaOf(rootCircle.drawing).toFixed(3)}, want pi x 4 = 12.566)`);
  // a recursive clip-path chain, as resvg draws it (masking/clipPath recursive-indirect-on-child and -on-self, 200 units): the
  // three clips are read in turn and the link that closes the cycle is left out, so the green square is the three rects'
  // common part, x 60 to 160 and y 60 to 160 (area 10000); resvg's reference PNG shows that square
  const chain = (body: string): DxfDrawing => parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="200mm" viewBox="0 0 200 200">${body}</svg>`);
  const onChild = chain('<clipPath id="clip1"><rect x="40" y="20" width="120" height="160" clip-path="url(#clip2)"/></clipPath><clipPath id="clip2"><rect x="20" y="40" width="160" height="120" clip-path="url(#clip3)"/></clipPath><clipPath id="clip3"><rect x="60" y="60" width="120" height="120" clip-path="url(#clip1)"/></clipPath><rect x="62" y="62" width="96" height="96" fill="red"/><rect x="0" y="0" width="200" height="200" fill="green" clip-path="url(#clip1)"/>');
  const onSelf = chain('<clipPath id="clip1" clip-path="url(#clip2)"><rect x="40" y="20" width="120" height="160"/></clipPath><clipPath id="clip2" clip-path="url(#clip3)"><rect x="20" y="40" width="160" height="120"/></clipPath><clipPath id="clip3" clip-path="url(#clip1)"><rect x="60" y="60" width="120" height="120"/></clipPath><rect x="62" y="62" width="96" height="96" fill="red"/><rect x="0" y="0" width="200" height="200" fill="green" clip-path="url(#clip1)"/>');
  for (const [name, d] of [["on the child", onChild], ["on the clipPath", onSelf]] as const) {
    const green = ofKind(d, "fill").filter((e) => e.style.color === 0x008000);
    const gb = green.length === 1 ? bbox(ringOf(green[0])) : null;
    // drawing space is y up, so the SVG's y 60 to 160 is y 40 to 140
    check(green.length === 1 && near(areaOfRing(ringOf(green[0])), 10000) && gb !== null && near(gb.x0, 60) && near(gb.x1, 160) && near(gb.y0, 40) && near(gb.y1, 140), `a recursive clip-path chain ${name} is read without the link that closes it: the green square is x 60 to 160 (${green.length} green fill, area ${green[0] ? areaOfRing(ringOf(green[0])).toFixed(1) : "none"}, want 10000)`);
  }
}

// ---- layers --------------------------------------------------------------------------------------

{
  const body = `<g inkscape:groupmode="layer" inkscape:label="Walls" id="layer1"><rect width="1" height="1" fill="black" stroke="none"/><g><rect x="2" width="1" height="1" fill="black" stroke="none"/></g></g><g id="Layer_2"><rect x="4" width="1" height="1" fill="black" stroke="none"/></g><rect x="6" width="1" height="1" fill="black" stroke="none"/>`;
  const d = parseSvg(SVG(`${TEN} xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"`, body));
  const layers = ofKind(d, "fill").map((e) => e.layer);
  check(layers[0] === "Walls" && layers[1] === "Walls" && layers[2] === "Layer_2" && layers[3] === "0", `layers: Inkscape label, nested inherits, Illustrator top-level id, else "0" (${layers.join(",")})`);
}

// ---- text ----------------------------------------------------------------------------------------

{
  // x 2 y 4, middle anchor, size 2: the first run "Hi" is at (2,6) (y flipped), height 2 * 0.72 cap height.
  // The tspan at (5,6) rotated 90 is at (5,4), reads upward (world 270 degrees), keeps the middle anchor.
  const d = parseSvg(SVG(TEN, '<text x="2" y="4" font-size="2" text-anchor="middle" fill="black">Hi<tspan x="5" y="6" rotate="90">There</tspan></text>'));
  const t = d.entities.filter((e) => e.shape.kind === "text");
  const a = t[0]?.shape;
  const b = t[1]?.shape;
  check(t.length === 2, "text with a tspan gives one text per run");
  check(a?.kind === "text" && near(a.at.x, 2) && near(a.at.y, 6) && near(a.height, 2 * 0.72) && a.hAlign === 2 && near(a.rotation, 0), "text run: at (2,6), cap height 1.44, middle");
  check(b?.kind === "text" && near(b.at.x, 5) && near(b.at.y, 4) && b.text === "There" && near(b.rotation, 270, 1e-6), `tspan run: at (5,4), rotated to 270 (${b?.kind === "text" ? b.rotation : "-"})`);
}

// ---- round trip through Rodeo's own writer --------------------------------------------------------

{
  const s = openVwx(blankDrawing("mm"), "svg-read.vwx");
  const layer = s.doc.layers()[0].id;
  s.addObjects(layer, [
    { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 50 },
    { kind: "arc", center: { x: 300, y: 0 }, radius: 40, startAngle: 0, sweepAngle: 360 },
    { kind: "line", a: { x: 0, y: 200 }, b: { x: 100, y: 200 } },
  ]);
  const text = exportSvg(s.doc, [layer]);
  let d: DxfDrawing | null = null;
  try {
    d = parseSvg(text);
  } catch (err) {
    console.log(`     ${err instanceof Error ? err.message : err}`);
  }
  check(d !== null && d.entities.length > 0, `Rodeo's own SVG reads back (${d?.entities.length ?? 0} entities)`);
  if (d) {
    const kinds = d.entities.map((e) => e.shape.kind);
    check(kinds.includes("polyline") || kinds.includes("arc") || kinds.includes("fill"), `round trip: outlines and fills read (${[...new Set(kinds)].join(", ")})`);
    const r = parseSvgReport(text).notes;
    console.log(`     round-trip notes: ${JSON.stringify(r)}`);
  }
}

// ---- this session's reading: font-relative lengths, attribute selectors, viewport clips, paint-order, transform-origin

{
  // ex and em are the element's own font size (here 40 on the group, so 8ex is 160 user units), not the initial 16
  const d = parseSvg(SVG(TEN, '<g font-size="40"><rect x="0" y="0" width="8ex" height="1em" fill="#008000"/></g>'));
  // the viewBox is 10 units at 10 mm, so a user unit is a drawing unit here
  const ring = ringOf(ofKind(d, "fill")[0]);
  const b = bbox(ring);
  check(near(b.x1 - b.x0, 160) && near(b.y1 - b.y0, 40), `ex and em use the element's font size (8ex is 160 units wide, 1em is 40 high; got ${b.x1 - b.x0} by ${b.y1 - b.y0})`);
}

{
  // attribute selectors: [name] and [name=value] (quoted or not) match, and count as a class in specificity
  const d = parseSvg(SVG(TEN, '<style>rect[data-x="1"] { fill: #ff0000 } [data-y] { fill: #0000ff } rect[data-z=two] { fill: #00ff00 }</style>' +
    '<rect x="0" y="0" width="2" height="2" data-x="1"/><rect x="4" y="0" width="2" height="2" data-y=""/><rect x="0" y="4" width="2" height="2" data-z="two" data-x="1"/>'));
  const colours = ofKind(d, "fill").map((e) => e.style.color.toString(16).padStart(6, "0"));
  check(colours.join(",") === "ff0000,0000ff,00ff00", `attribute selectors match by presence and by value (${colours.join(", ")})`);
}

{
  // a nested svg clips what it draws to its viewport (overflow hidden): a 4 by 4 rect at 8 is cut to 2 units
  const d = parseSvg(SVG(TEN, '<svg x="0" y="0" width="5" height="5" viewBox="0 0 5 5"><rect x="4" y="4" width="4" height="4" fill="#000000"/></svg>'));
  // the nested viewBox is 5 units, so the drawing's 5 units of it are the inner box 4 to 5 on both axes
  const [f] = ofKind(d, "fill");
  const b = f ? bbox(ringOf(f)) : null;
  // the outer drawing flips y about its 10 units, so the inner 4 to 5 on y is 5 to 6 there
  check(b !== null && near(b.x0, 4) && near(b.x1, 5) && near(b.y0, 5) && near(b.y1, 6), `a nested svg cuts its content to its viewport (${b ? `x ${b.x0} to ${b.x1}, y ${b.y0} to ${b.y1}` : "no fill"})`);
  const e = parseSvg(SVG(TEN, '<svg x="0" y="0" width="5" height="5" overflow="visible" viewBox="0 0 5 5"><rect x="4" y="4" width="4" height="4" fill="#000000"/></svg>'));
  const [g] = ofKind(e, "fill");
  check(g !== undefined && near(bbox(ringOf(g)).x1, 8), "overflow visible keeps a nested svg's content whole");
}

{
  // paint-order: stroke first puts the stroke entity before the fill; the default keeps the fill first
  const first = parseSvg(SVG(TEN, '<rect x="1" y="1" width="2" height="2" fill="#ff0000" stroke="#0000ff" paint-order="stroke"/>'));
  const normal = parseSvg(SVG(TEN, '<rect x="1" y="1" width="2" height="2" fill="#ff0000" stroke="#0000ff"/>'));
  check(first.entities.map((e) => e.shape.kind).join(",") === "polyline,fill" && normal.entities.map((e) => e.shape.kind).join(",") === "fill,polyline", `paint-order "stroke" paints the stroke first; the default paints the fill first (${first.entities.map((e) => e.shape.kind).join(",")} / ${normal.entities.map((e) => e.shape.kind).join(",")})`);
}

{
  // transform-origin: a 2 by 2 square at 0 0 scaled by 2 about the viewBox's centre (5 5) lands at 5 - 2 * 5 = -5 .. -1
  const d = parseSvg(SVG(TEN, '<rect x="0" y="0" width="2" height="2" fill="#000000" transform="scale(2)" style="transform-origin: 5px 5px"/>'));
  const [f] = ofKind(d, "fill");
  const b = f ? bbox(ringOf(f)) : null;
  check(b !== null && near(b.x0, -5) && near(b.x1, -1), `transform-origin turns the transform about its point (x ${b?.x0} to ${b?.x1}, want -5 to -1)`);
  const k = parseSvg(SVG(TEN, '<rect x="0" y="0" width="2" height="2" fill="#000000" transform="scale(2)"/>'));
  const [h] = ofKind(k, "fill");
  const c = h ? bbox(ringOf(h)) : null;
  check(c !== null && near(c.x0, 0) && near(c.x1, 4), `without transform-origin the transform is about 0 0 (x ${c?.x0} to ${c?.x1})`);
}

{
  // what lies wholly inside a viewport is kept as drawn: a circle in a symbol stays an arc, a polygon stays closed
  const d = parseSvg(SVG(TEN, '<defs><symbol id="s" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3" fill="none" stroke="#000000"/><polygon points="1,1 3,1 3,3" fill="none" stroke="#000000"/></symbol></defs><use href="#s" x="0" y="0" width="10" height="10"/>'));
  const kinds = d.entities.map((e) => e.shape.kind);
  check(kinds.includes("arc"), `a circle inside a symbol's viewport stays an arc (${kinds.join(",")})`);
  const poly = d.entities.find((e) => e.shape.kind === "polyline");
  check(poly !== undefined && poly.shape.kind === "polyline" && poly.shape.closed === true, "a polygon inside a symbol's viewport stays closed");
}

// ---- clips of a figure that crosses itself, and the sweep that splits it (emfClip.ts) ---------------
{
  // the pentagram of the star block above, 200 units, as a clipPath cutting a black square of the same size
  const STAR = "M 100 20 l 50 160 l -130 -100 l 160 0 l -130 100 z";
  const clipped = (rule: string): DxfDrawing =>
    parseSvgReport(SVG("width=\"200mm\" height=\"200mm\" viewBox=\"0 0 200 200\"", `<defs><clipPath id="c"><path d="${STAR}"${rule}/></clipPath></defs><rect width="200" height="200" fill="black" stroke="none" clip-path="url(#c)"/>`)).drawing;
  const inRing = (ring: readonly Pt[], x: number, y: number): boolean => {
    let hit = false;
    for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
      const a = ring[k];
      const b = ring[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  };
  const ringsOfClip = (d: DxfDrawing): (readonly Pt[])[] => ofKind(d, "fill").flatMap((e) => (e.shape.kind === "fill" ? [...e.shape.rings] : []));
  // the even-odd clip of a star is its five tips: the centre (100, 100) is out, a tip (100, 170 in y-up) is in
  const eo = ringsOfClip(clipped(' clip-rule="evenodd"'));
  check(eo.length === 5 && !eo.some((r) => inRing(r, 100, 100)) && eo.some((r) => inRing(r, 100, 170)), `an even-odd clip of a star cuts a rect with the star's centre open (${eo.length} rings, centre ${eo.some((r) => inRing(r, 100, 100))})`);
  // the nonzero clip of the same star keeps the centre: one ring, the whole star
  const nz = ringsOfClip(clipped(""));
  check(nz.length === 1 && inRing(nz[0], 100, 100), `a nonzero clip of the same star keeps the centre (${nz.length} rings, centre ${nz.length === 1 && inRing(nz[0], 100, 100)})`);
  // a simple even-odd clip (a square with nothing crossing) cuts a 6 by 6 square, unchanged
  const sqClip = parseSvgReport(SVG(TEN, '<defs><clipPath id="c"><path d="M 2 2 L 8 2 L 8 8 L 2 8 Z" clip-rule="evenodd"/></clipPath></defs><rect width="10" height="10" fill="black" stroke="none" clip-path="url(#c)"/>')).drawing;
  check(fillRingAreas(sqClip).length === 1 && near(areaOf(sqClip), 36), `a simple even-odd clip is unchanged (area ${areaOf(sqClip).toFixed(3)}, want 36)`);
  // the sweep finds the crossings the all-pairs test finds, in the same order (the test is a plain double loop, the reference)
  const cross = (a: Pt, b: Pt, c: Pt, d: Pt): [number, number] | null => {
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) <= 1e-12 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null;
    const qx = c.x - a.x;
    const qy = c.y - a.y;
    const t = (qx * sy - qy * sx) / den;
    const u = (qx * ry - qy * rx) / den;
    return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9 ? [t, u] : null;
  };
  const allPairs = (ring: readonly Pt[]): string[] => {
    const n = ring.length;
    const out: string[] = [];
    for (let i = 0; i < n; i++)
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const hit = cross(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]);
        if (hit) out.push(`${i} ${j} ${hit[0].toFixed(9)} ${hit[1].toFixed(9)}`);
      }
    return out;
  };
  const sweepKeys = (ring: readonly Pt[]): string[] => ringCrossings(ring).map((c) => `${c.i} ${c.j} ${c.t.toFixed(9)} ${c.u.toFixed(9)}`);
  // {n/k} stars: every k-th point of a circle, so each segment crosses 2(k - 1) others and the ring has n(k - 1) crossings
  const starRing = (n: number, k: number): Pt[] => Array.from({ length: n }, (_, j) => (2 * Math.PI * ((j * k) % n)) / n).map((a) => ({ x: 1000 * Math.cos(a), y: 1000 * Math.sin(a) }));
  const small = starRing(2000, 7);
  const same = JSON.stringify(sweepKeys(small)) === JSON.stringify(allPairs(small));
  check(same && sweepKeys(small).length === 6 * 2000, `the sweep finds the same crossings as the all-pairs test on a 2000-point {2000/7} star (${sweepKeys(small).length} crossings, want 12000, same list ${same})`);
  // the 20,000-point star of the same shape: the sweep finds n(k - 1) = 120,000 crossings and splits it into loops, timed
  const big = starRing(20000, 7);
  let t0 = performance.now();
  const bigCount = ringCrossings(big).length;
  const tCross = performance.now() - t0;
  t0 = performance.now();
  const loops = splitAtCrossings(big);
  const tSplit = performance.now() - t0;
  check(bigCount === 6 * 20000 && loops !== null && loops.length > 0, `a 20,000-point {20000/7} star: the sweep finds ${bigCount} crossings, want 120000 (crossings ${tCross.toFixed(0)} ms, split ${tSplit.toFixed(0)} ms, ${loops?.length ?? 0} loops)`);
  // a simple ring of many points has no crossings, so it is not split
  const circle = starRing(3000, 1);
  check(splitAtCrossings(circle) === null && ringCrossings(circle).length === 0, "a simple 3000-point ring is not split");
}

// ---- the public walk (prints, does not fail) ------------------------------------------------------

const folder = process.env.SVG_SAMPLES;
if (folder) {
  const files: string[] = [];
  // the pictures of every resources folder are taken as given beside the files (resvg's external references name them)
  const pictures = new Map<string, Uint8Array>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name === "resources") for (const r of readdirSync(p)) pictures.set(r.toUpperCase(), new Uint8Array(readFileSync(join(p, r))));
        walk(p);
      } else if (/\.svg$/i.test(name)) files.push(p);
    }
  };
  walk(folder);
  for (const f of files.sort()) {
    try {
      const { drawing, notes } = parseSvgReport(readFileSync(f, "utf8"), pictures);
      const kinds: Record<string, number> = {};
      for (const e of drawing.entities) kinds[e.shape.kind] = (kinds[e.shape.kind] ?? 0) + 1;
      console.log(`row ${f.slice(folder.length + 1)} | entities ${JSON.stringify(kinds)} | skipped ${JSON.stringify(drawing.skipped)} | notes ${JSON.stringify(notes)}`);
    } catch (err) {
      console.log(`row ${f.slice(folder.length + 1)} | refused: ${err instanceof Error ? err.message : err}`);
    }
  }
}

console.log(failures === 0 ? "all svg checks pass" : `${failures} svg check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
