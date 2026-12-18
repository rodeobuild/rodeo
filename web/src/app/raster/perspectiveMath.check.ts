// node check: npx tsx src/app/raster/perspectiveMath.check.ts
import assert from "node:assert/strict";
import { cropMatrix, homographyFrom4, IDENTITY, isConvex, matApply, matInverse, matMul, pixelOfBox, quadSize, rectCorners, warpRaster, type Pt } from "./perspectiveMath.ts";
import { newRaster } from "@rodeo.build/raster/types";

const near = (a: number, b: number, tol: number, what: string): void => {
  assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not ${b}`);
};

// a homography maps its four source points exactly onto the four destination points
const src: Pt[] = rectCorners(60, 60);
const skew: Pt[] = [
  { x: 20, y: 10 },
  { x: 110, y: 25 },
  { x: 100, y: 105 },
  { x: 12, y: 90 },
];
const H = homographyFrom4(src, skew);
assert.ok(H, "a homography exists for a four-sided shape");
for (let i = 0; i < 4; i++) {
  const p = matApply(H, src[i].x, src[i].y);
  near(p.x, skew[i].x, 1e-7, "corner x");
  near(p.y, skew[i].y, 1e-7, "corner y");
}
// and its inverse takes the shape's corners back to the square's
const Hi = matInverse(H)!;
for (let i = 0; i < 4; i++) {
  const p = matApply(Hi, skew[i].x, skew[i].y);
  near(p.x, src[i].x, 1e-7, "inverse corner x");
  near(p.y, src[i].y, 1e-7, "inverse corner y");
}
// a point round-trips through H and its inverse
const q = matApply(Hi, matApply(H, 13.5, 41.25).x, matApply(H, 13.5, 41.25).y);
near(q.x, 13.5, 1e-7, "round trip x");
near(q.y, 41.25, 1e-7, "round trip y");

// three coincident points have no homography; an inverse of a flat matrix is none
assert.equal(homographyFrom4(src, [skew[0], skew[0], skew[1], skew[2]]), null);
assert.equal(matInverse([1, 2, 3, 2, 4, 6, 0, 0, 1]), null);

// the matrix of a picture pixel: a box of 120 units over 120 pixels, row 0 at the top
const box = { x0: 0, x1: 120, y0: 0, y1: 120 };
const P = pixelOfBox(box, 120, 120);
const top = matApply(P, 0, 120);
near(top.x, 0, 1e-12, "top-left x");
near(top.y, 0, 1e-12, "top-left y");
assert.deepEqual(matApply(matMul(P, IDENTITY), 30, 60), { x: 30, y: 60 });

// the crop matrix: the new canvas's corners land on the shape's corners, in the picture's pixels
const pixelQuad: Pt[] = skew;
const worldQuad: Pt[] = pixelQuad.map((p) => ({ x: p.x, y: 120 - p.y }));
const M = cropMatrix(worldQuad, 60, 60, box, 120, 120)!;
assert.ok(M, "the crop matrix exists");
for (let i = 0; i < 4; i++) {
  const c = rectCorners(60, 60)[i];
  const p = matApply(M, c.x, c.y);
  near(p.x, pixelQuad[i].x, 1e-6, "crop corner x");
  near(p.y, pixelQuad[i].y, 1e-6, "crop corner y");
}

// the size of a shape: the average of each pair of opposite sides
const size = quadSize(rectCorners(40, 30).map((p) => ({ x: p.x, y: p.y })));
assert.deepEqual(size, { w: 40, h: 30 });
const tilted = quadSize([
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 5 },
  { x: 0, y: 5 },
]);
assert.deepEqual(tilted, { w: 10, h: 5 });

// convexity: a square is convex, a bow-tie is not
assert.equal(isConvex(rectCorners(4, 4)), true);
assert.equal(isConvex([
  { x: 0, y: 0 },
  { x: 4, y: 4 },
  { x: 4, y: 0 },
  { x: 0, y: 4 },
]), false);

// resampling: the identity reproduces a picture
const flat = newRaster(10, 10);
for (let i = 0; i < flat.data.length; i += 4) {
  flat.data[i] = (i / 4) % 10;
  flat.data[i + 1] = Math.floor(i / 40);
  flat.data[i + 2] = 99;
  flat.data[i + 3] = 255;
}
const same = warpRaster(flat, 10, 10, IDENTITY);
assert.deepEqual(Array.from(same.data), Array.from(flat.data), "identity warp reproduces the picture");

// a skewed square painted into a 120 × 120 picture comes out as a square: its four corners keep
// their colours (each corner marked with a disc of its own colour), and its middle stays red
const pic = newRaster(120, 120);
const paint = (x: number, y: number, c: [number, number, number]): void => {
  const i = (y * 120 + x) * 4;
  pic.data[i] = c[0];
  pic.data[i + 1] = c[1];
  pic.data[i + 2] = c[2];
  pic.data[i + 3] = 255;
};
const inside = (x: number, y: number): boolean => {
  // a point inside the skewed quad: on the inner side of each of its four edges
  for (let i = 0; i < 4; i++) {
    const a = pixelQuad[i];
    const b = pixelQuad[(i + 1) % 4];
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return true;
};
const colours: [number, number, number][] = [
  [0, 0, 255],
  [0, 255, 0],
  [255, 255, 0],
  [255, 255, 255],
];
for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) if (inside(x + 0.5, y + 0.5)) paint(x, y, [255, 0, 0]);
pixelQuad.forEach((c, k) => {
  for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) if (Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) < 4) paint(x, y, colours[k]);
});
const out = warpRaster(pic, 60, 60, M);
const at = (x: number, y: number): number[] => {
  const i = (y * 60 + x) * 4;
  return [out.data[i], out.data[i + 1], out.data[i + 2], out.data[i + 3]];
};
const corners: [number, number][] = [
  [0, 0],
  [59, 0],
  [59, 59],
  [0, 59],
];
corners.forEach(([x, y], k) => {
  const got = at(x, y);
  for (let c = 0; c < 3; c++) near(got[c], colours[k][c], 3, `corner ${k} channel ${c}`);
  assert.equal(got[3], 255, `corner ${k} is opaque`);
});
const mid = at(30, 30);
assert.ok(mid[0] > 250 && mid[1] < 5 && mid[2] < 5 && mid[3] === 255, `the middle is red: ${mid}`);

// off the picture the result is clear: a canvas far past the picture's edge keeps alpha 0 there
const far = warpRaster(pic, 4, 4, [1, 0, 500, 0, 1, 500, 0, 0, 1]);
assert.equal(far.data[3], 0, "a pixel off the picture is clear");

console.log("perspectiveMath.check.ts: all checks pass");
