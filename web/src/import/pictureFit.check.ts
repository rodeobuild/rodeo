// Checks the picture geometry under Node (no canvas): where a turned or clipped IMAGE picture goes, and the
// affine map and clip polygon its canvas is drawn with. Run from web/:
//   npx tsx src/import/pictureFit.check.ts
// Each picture is built here from its pixel size and its two pixel vectors, the way the DXF reader builds its
// corners (corner 0 the bottom-left, then along the rows, the far corner, then up the columns). The checks assert
// that the map sends each picture pixel corner to the corner the reader gives it (1e-9), that the placed box is the
// axis box of the corners, cut to the clip's box, and that a clip which misses the picture places nothing.

import type { Pt } from "@rodeo.build/vwx/types";
import { pictureCanvas, pictureFit, pictureShow, CANVAS_MAX_PIXELS, CANVAS_MAX_SIDE, needsCanvas, pictureOpacity, type PictureCanvas } from "@rodeo.build/vwx/pictureFit";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const TOL = 1e-9;
const near = (a: number, b: number, tol = TOL): boolean => Math.abs(a - b) <= tol;

/** The four corners of a picture W by H pixels at `at`, its rows along `uPix` and its columns along `vPix` (per pixel). */
function corners(at: Pt, W: number, H: number, uPix: Pt, vPix: Pt): [Pt, Pt, Pt, Pt] {
  const c1 = { x: at.x + uPix.x * W, y: at.y + uPix.y * W };
  const c3 = { x: at.x + vPix.x * H, y: at.y + vPix.y * H };
  return [at, c1, { x: c1.x + c3.x - at.x, y: c1.y + c3.y - at.y }, c3];
}

/** A picture's canvas map sends each of its pixel corners to the reader's corner, and its placed box is the box given. */
function mapOk(c: readonly Pt[], W: number, H: number, g: PictureCanvas): number {
  const { a, b, cc, d, e, f } = { a: g.affine[0], b: g.affine[1], cc: g.affine[2], d: g.affine[3], e: g.affine[4], f: g.affine[5] };
  // picture pixel corners, top-left first, and the corners they must reach: top-left is corner 3, top-right 2, bottom-right 1, bottom-left 0
  const pixels: [number, number, Pt][] = [[0, 0, c[3]], [W, 0, c[2]], [W, H, c[1]], [0, H, c[0]]];
  let worst = 0;
  for (const [px, py, want] of pixels) {
    const cx = a * px + cc * py + e;
    const cy = b * px + d * py + f;
    const world = { x: g.show.x0 + cx / g.perUnit.x, y: g.show.y1 - cy / g.perUnit.y };
    worst = Math.max(worst, Math.abs(world.x - want.x), Math.abs(world.y - want.y));
  }
  return worst;
}

function bounds(points: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: Math.min(...points.map((p) => p.x)), y0: Math.min(...points.map((p) => p.y)), x1: Math.max(...points.map((p) => p.x)), y1: Math.max(...points.map((p) => p.y)) };
}

function boxOk(show: { x0: number; y0: number; x1: number; y1: number }, want: { x0: number; y0: number; x1: number; y1: number }): boolean {
  return near(show.x0, want.x0) && near(show.y0, want.y0) && near(show.x1, want.x1) && near(show.y1, want.y1);
}

const cos = (deg: number): number => Math.cos((deg * Math.PI) / 180);
const sin = (deg: number): number => Math.sin((deg * Math.PI) / 180);
const CANVAS_TOL = 1e-9;

// A quarter turn: 4 by 2 pixels, rows straight up, columns along -x
{
  const c = corners({ x: 0, y: 0 }, 4, 2, { x: 0, y: 0.5 }, { x: -0.25, y: 0 });
  check(pictureFit(c, null) === "turned", "a quarter turn is turned (its rows are not along x)");
  const show = pictureShow(c, null);
  check(show !== "clipped away" && boxOk(show, bounds(c)), "a quarter turn is placed as the axis box of its corners (-0.5, 0) to (0, 2)");
  const g = pictureCanvas(c, null, 4, 2);
  const worst = g && g !== "clipped away" ? mapOk(c, 4, 2, g) : Infinity;
  check(worst < CANVAS_TOL, `a quarter turn's map sends each picture corner to its corner (worst ${worst.toExponential(2)})`);
}

// A 30 degree turn, a right-handed picture 6 by 4 pixels
{
  const u = { x: cos(30) * 0.7, y: sin(30) * 0.7 };
  const v = { x: -sin(30) * 0.6, y: cos(30) * 0.6 };
  const c = corners({ x: 2, y: -1 }, 6, 4, u, v);
  const show = pictureShow(c, null);
  check(show !== "clipped away" && boxOk(show, bounds(c)), "a 30 degree turn is placed as the axis box of its corners");
  const g = pictureCanvas(c, null, 6, 4);
  const worst = g && g !== "clipped away" ? mapOk(c, 6, 4, g) : Infinity;
  check(worst < CANVAS_TOL, `a 30 degree turn's map sends each picture corner to its corner (worst ${worst.toExponential(2)})`);
  check(g !== null && g !== "clipped away" && !g.capped && near(g.scale, 1), "a picture with unit pixel size keeps its density (scale 1, not capped)");
}

// A mirrored turned picture: the same 30 degree turn with its columns the other way round (a negative determinant)
{
  const u = { x: cos(30) * 0.7, y: sin(30) * 0.7 };
  const v = { x: sin(30) * 0.6, y: -cos(30) * 0.6 };
  const c = corners({ x: 0, y: 0 }, 6, 4, u, v);
  check(pictureFit(c, null) === "turned", "a mirrored turned picture is turned too");
  const g = pictureCanvas(c, null, 6, 4);
  const worst = g && g !== "clipped away" ? mapOk(c, 6, 4, g) : Infinity;
  check(worst < CANVAS_TOL && g !== null && g !== "clipped away" && g.affine[0] * g.affine[3] - g.affine[1] * g.affine[2] < 0, `a mirrored turned picture's map flips it and sends each corner to its corner (worst ${worst.toExponential(2)})`);
}

// A triangle clip on a square picture of 4 by 4 pixels at 0.5 a pixel: the box (0, 0) to (2, 2), cut to the triangle
{
  const sq = corners({ x: 0, y: 0 }, 4, 4, { x: 0.5, y: 0 }, { x: 0, y: 0.5 });
  const tri: Pt[] = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }];
  check(needsCanvas(sq, tri) && typeof pictureFit(sq, tri) === "object", "a triangle clip on a square picture takes the canvas (its clip is not a rectangle)");
  const show = pictureShow(sq, tri);
  check(show !== "clipped away" && boxOk(show, { x0: 0, y0: 0, x1: 2, y1: 2 }), "the triangle's placed box is the clip's box within the picture's, (0, 0) to (2, 2)");
  const g = pictureCanvas(sq, tri, 4, 4);
  if (g && g !== "clipped away") {
    const worst = mapOk(sq, 4, 4, g);
    check(worst < CANVAS_TOL, `the triangle's canvas map sends each picture corner to its corner (worst ${worst.toExponential(2)})`);
    check(g.width === 4 && g.height === 4 && !g.capped, `the canvas is 4 by 4 pixels, one per picture pixel at 2 pixels a unit (${g.width} by ${g.height})`);
    const clip = g.clip ?? [];
    const want = [{ x: 0, y: 4 }, { x: 4, y: 4 }, { x: 0, y: 0 }];
    check(clip.length === 3 && clip.every((p, i) => near(p.x, want[i].x, CANVAS_TOL) && near(p.y, want[i].y, CANVAS_TOL)), `the clip polygon is in canvas pixels, from the top-left (${JSON.stringify(clip)})`);
  } else check(false, "the triangle on a square picture gives a canvas");
}

// A clip that misses the picture places nothing, square or turned
{
  const sq = corners({ x: 0, y: 0 }, 4, 4, { x: 0.5, y: 0 }, { x: 0, y: 0.5 });
  const far: Pt[] = [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 6 }];
  check(pictureShow(sq, far) === "clipped away" && pictureCanvas(sq, far, 4, 4) === "clipped away", "a triangle clip that misses a square picture places nothing (clipped away)");
  const turn = corners({ x: 0, y: 0 }, 4, 2, { x: 0, y: 0.5 }, { x: -0.25, y: 0 });
  check(pictureShow(turn, far) === "clipped away", "a triangle clip that misses a turned picture places nothing (clipped away)");
}

// A triangle that overlaps a turned picture's corner: the placed box is the clip's box within the picture's
{
  const turn = corners({ x: 0, y: 0 }, 4, 2, { x: 0, y: 0.5 }, { x: -0.25, y: 0 });
  // the turned box is (-0.5, 0) to (0, 2); the triangle's box is (-1, 1) to (0, 3), so they share (-0.5, 1) to (0, 2)
  const tri: Pt[] = [{ x: -1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 3 }];
  const show = pictureShow(turn, tri);
  check(show !== "clipped away" && boxOk(show, { x0: -0.5, y0: 1, x1: 0, y1: 2 }), "a turned picture cut by a triangle places the shared box (-0.5, 1) to (0, 2)");
}

// A clip equal to the picture's own outline covers it all: no clip area is lost to the edge tests
{
  const turn = corners({ x: 0, y: 0 }, 4, 2, { x: 0, y: 0.5 }, { x: -0.25, y: 0 });
  const show = pictureShow(turn, turn);
  check(show !== "clipped away" && boxOk(show, bounds(turn)), "a turned picture clipped to its own outline is placed whole");
}

// The size caps: a large picture is scaled down to 4096 on a side and to 16 million pixels in all, and its map stays exact
{
  const unit = corners({ x: 0, y: 0 }, 10000, 10000, { x: 1e-4, y: 0 }, { x: 0, y: 1e-4 });
  const g = pictureCanvas(unit, null, 10000, 10000);
  if (g && g !== "clipped away") {
    // 16 million pixels binds before the side cap here: 4000 by 4000
    check(g.capped && g.width * g.height <= CANVAS_MAX_PIXELS && g.width === 4000 && g.height === 4000 && near(g.scale, 0.4, 1e-9), `a 10000 pixel square is drawn at ${g.width} by ${g.height}, scale ${g.scale.toFixed(4)}`);
    check(mapOk(unit, 10000, 10000, g) < CANVAS_TOL, "the capped canvas still sends each picture corner to its corner");
  } else check(false, "a 10000 pixel square gives a canvas");
  // a long thin picture, 10000 by 10 pixels, hits the side cap first: 4096 across
  const thin = corners({ x: 0, y: 0 }, 10000, 10, { x: 1e-4, y: 0 }, { x: 0, y: 1e-4 });
  const gs = pictureCanvas(thin, null, 10000, 10);
  if (gs && gs !== "clipped away") check(gs.capped && gs.width === CANVAS_MAX_SIDE && gs.height <= CANVAS_MAX_SIDE && mapOk(thin, 10000, 10, gs) < CANVAS_TOL, `a 10000 by 10 pixel strip is drawn at ${gs.width} by ${gs.height}, side cap ${CANVAS_MAX_SIDE}`);
  else check(false, "a thin strip gives a canvas");
  const turned = corners({ x: 0, y: 0 }, 4000, 4000, { x: cos(30) * 3e-4, y: sin(30) * 3e-4 }, { x: -sin(30) * 3e-4, y: cos(30) * 3e-4 });
  const gt = pictureCanvas(turned, null, 4000, 4000);
  if (gt && gt !== "clipped away") check(gt.width * gt.height <= CANVAS_MAX_PIXELS && Math.max(gt.width, gt.height) <= CANVAS_MAX_SIDE && gt.capped, `a 4000 pixel picture turned 30 degrees is drawn at ${gt.width} by ${gt.height}, within the caps`);
  else check(false, "a turned 4000 pixel picture gives a canvas");
}

// Nothing to draw from: a picture with no pixels, or corners that give no area
{
  const sq = corners({ x: 0, y: 0 }, 4, 4, { x: 0.5, y: 0 }, { x: 0, y: 0.5 });
  check(pictureCanvas(sq, null, 0, 4) === null, "a picture with no pixels gives no canvas");
  const flat = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }] as const;
  check(pictureCanvas(flat, null, 4, 4) === null, "corners that give no area give no canvas");
}

// ---- an inverted clip is a hole: never cut, the whole picture's box, and clipped away only when its boundary covers it

{
  const corners: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 6 }, { x: 0, y: 6 }];
  const hole: Pt[] = [{ x: 3, y: 2 }, { x: 7, y: 2 }, { x: 7, y: 4 }, { x: 3, y: 4 }];
  const fit = pictureFit(corners, hole, true);
  check(typeof fit === "object" && fit.wholeForClip && fit.show.x0 === 0 && fit.show.x1 === 10 && fit.show.y1 === 6, "an inverted rectangle clip is a hole: the whole picture's box, never cut");
  check(needsCanvas(corners, hole, true) && !needsCanvas(corners, hole, false), "an inverted clip takes the canvas path (a plain rectangle clip does not)");
  check(pictureShow(corners, hole, true) !== "clipped away" && pictureShow(corners, hole, false) !== "clipped away", "an inverted clip inside the picture leaves it showing");
  const covering: Pt[] = [{ x: -1, y: -1 }, { x: 11, y: -1 }, { x: 11, y: 7 }, { x: -1, y: 7 }];
  check(pictureShow(corners, covering, true) === "clipped away", "an inverted clip whose boundary covers the picture leaves none of it");
  check(pictureShow(corners, covering, false) !== "clipped away", "a plain clip round the picture keeps it whole");
  check(Math.abs(pictureOpacity(40) - 0.6) < 1e-12 && pictureOpacity(0) === 1 && pictureOpacity(100) === 0, `a picture's opacity is 100 less its fade (${pictureOpacity(40)}, ${pictureOpacity(0)}, ${pictureOpacity(100)})`);
  const canvas = pictureCanvas(corners, hole, 10, 6, undefined, undefined, true);
  check(canvas !== null && canvas !== "clipped away" && canvas.inverted === true, "a canvas for an inverted clip is marked inverted");
}

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
if (failures) process.exit(1);
