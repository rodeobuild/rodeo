// Checks for contentMoveMath.ts: run with `npx tsx src/app/raster/contentMoveMath.check.ts` from web/.
import { blendPatch, boxBlur, featherAlpha, featherRadius, maskRect, movePicture, shiftMask, shiftRaster } from "./contentMoveMath.ts";
import { inpaint } from "@rodeo.build/raster/inpaint";
import { newMask, newRaster, type Mask, type Raster } from "@rodeo.build/raster/types";

let fails = 0;
function ok(name: string, cond: boolean, detail = ""): void {
  if (cond) console.log(`ok   ${name}`);
  else {
    fails++;
    console.log(`FAIL ${name} ${detail}`);
  }
}
function near(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

// feather width: Structure 1 blends most, 7 keeps the shape
ok("structure 4 gives radius 6", featherRadius(4) === 6, `got ${featherRadius(4)}`);
ok("structure 1 widens the feather", featherRadius(1) > featherRadius(4));
ok("structure 7 narrows it", featherRadius(7) < featherRadius(4) && featherRadius(7) >= 1);
ok("structure clamps to 1..7", featherRadius(0) === featherRadius(1) && featherRadius(99) === featherRadius(7));

// a 6x5 mask with one pixel at (1,1)
function maskOf(w: number, h: number, pts: [number, number][]): Mask {
  const m = newMask(w, h);
  for (const [x, y] of pts) m.data[y * w + x] = 255;
  return m;
}
const one = maskOf(6, 5, [[1, 1]]);
const moved = shiftMask(one, 2, 3);
ok("shift moves a pixel by (2,3)", moved.data[4 * 6 + 3] === 255 && moved.data.reduce((a, v) => a + (v ? 1 : 0), 0) === 1);
const lost = shiftMask(one, -5, 0);
ok("shift off the picture loses the pixel", lost.data.every((v) => v === 0));
const rect = maskRect(moved);
ok("maskRect of one pixel", rect !== null && rect.x0 === 3 && rect.y0 === 4 && rect.x1 === 4 && rect.y1 === 5, JSON.stringify(rect));
ok("maskRect of nothing is null", maskRect(newMask(3, 3)) === null);

// shiftRaster: a red pixel moves, the space it leaves is clear
const r = newRaster(4, 4);
r.data[0] = 200;
r.data[3] = 255;
const sr = shiftRaster(r, 1, 2);
const at = (2 * 4 + 1) * 4;
ok("shiftRaster moves the red to (1,2)", sr.data[at] === 200 && sr.data[at + 3] === 255);
ok("shiftRaster clears the old place", sr.data[0] === 0 && sr.data[3] === 0);

// box blur keeps a flat picture flat
const flat = new Float32Array(20 * 20).fill(0.25);
const bf = boxBlur(flat, 20, 20, 3);
ok("box blur of a flat picture stays flat", bf.every((v) => near(v, 0.25, 1e-6)));

// feather: a solid 20x20 square in 40x40
const big = newMask(40, 40);
for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) big.data[y * 40 + x] = 255;
const a = featherAlpha(big, 4);
ok("alpha solid deep inside", near(a[20 * 40 + 20], 1, 1e-3), `${a[20 * 40 + 20]}`);
ok("alpha solid at the edge", a[20 * 40 + 10] > 0.95, `${a[20 * 40 + 10]}`);
ok("alpha gone far outside", a[2 * 40 + 2] < 1e-3, `${a[2 * 40 + 2]}`);
ok("alpha fades outward", a[20 * 40 + 6] < a[20 * 40 + 7] && a[20 * 40 + 7] < a[20 * 40 + 8] && a[20 * 40 + 8] < a[20 * 40 + 9] && a[20 * 40 + 9] < 1);

// blendPatch: a dst of grey 100, a patch of red 200 over the square
function solid(w: number, h: number, v: [number, number, number], x0: number, y0: number, x1: number, y1: number): Raster {
  const out = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      out.data[i + 3] = 255;
      const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
      const c = inside ? v : [100, 100, 100];
      out.data[i] = c[0];
      out.data[i + 1] = c[1];
      out.data[i + 2] = c[2];
    }
  }
  return out;
}
const W = 40;
const dst = solid(W, W, [100, 100, 100], 0, 0, 0, 0);
const patch = solid(W, W, [200, 40, 40], 6, 6, 34, 34);
const alpha = featherAlpha(big, 2);
const keep = blendPatch(dst, patch, alpha, 2, 0);
const at2 = (20 * W + 20) * 4;
ok("color 0 keeps the patch colour inside", keep.data[at2] === 200 && keep.data[at2 + 1] === 40, `${keep.data[at2]},${keep.data[at2 + 1]}`);
const far = (2 * W + 2) * 4;
ok("outside the alpha the dst is unchanged", keep.data[far] === 100 && keep.data[far + 1] === 100);
const adapt = blendPatch(dst, patch, alpha, 2, 10);
ok("color 10 pulls the patch toward the surroundings", adapt.data[at2] < keep.data[at2], `${adapt.data[at2]}`);
ok("color 10 lands on the surrounding grey", near(adapt.data[at2], 100, 2), `${adapt.data[at2]}`);
const edge = (20 * W + 9) * 4;
ok("the edge is a blend between patch and dst", keep.data[edge] > 100 && keep.data[edge] < 200, `${keep.data[edge]}`);

// movePicture: a red square on grey, moved 10 px right
const SW = 40;
const scene = solid(SW, SW, [100, 100, 100], 0, 0, 0, 0);
for (let y = 12; y < 22; y++) for (let x = 8; x < 16; x++) {
  const i = (y * SW + x) * 4;
  scene.data[i] = 220;
  scene.data[i + 1] = 20;
  scene.data[i + 2] = 20;
}
const sq = maskOf(SW, SW, []);
for (let y = 12; y < 22; y++) for (let x = 8; x < 16; x++) sq.data[y * SW + x] = 255;
const oldAt = (12 * SW + 11) * 4;
const newAt = (17 * SW + 21) * 4;
const moveOut = movePicture(scene, sq, 10, 0, { fill: true, structure: 4, color: 0 });
ok("move fills the hole it leaves", near(moveOut.data[oldAt], 100, 25) && near(moveOut.data[oldAt + 1], 100, 25), `${moveOut.data[oldAt]},${moveOut.data[oldAt + 1]}`);
ok("move puts the red at its new place", moveOut.data[newAt] > 180 && moveOut.data[newAt + 1] < 80, `${moveOut.data[newAt]},${moveOut.data[newAt + 1]}`);
const extendOut = movePicture(scene, sq, 10, 0, { fill: false, structure: 4, color: 0 });
ok("extend keeps the original", extendOut.data[oldAt] > 180, `${extendOut.data[oldAt]}`);
ok("extend also puts the red at the new place", extendOut.data[newAt] > 180, `${extendOut.data[newAt]}`);
ok("movePicture does not change its source", scene.data[oldAt] === 220);

// inpaint: a hole 560 px wide (inpaint once went black past about 300 px) over black stripes on white
{
  const FW = 900;
  const FH = 500;
  const pic = newRaster(FW, FH);
  for (let i = 0; i < pic.data.length; i += 4) {
    pic.data[i] = pic.data[i + 1] = pic.data[i + 2] = 255;
    pic.data[i + 3] = 255;
  }
  for (let y = 100; y < 400; y += 25) for (let y2 = y - 4; y2 < y + 4; y2++) for (let x = 120; x < 640; x++) {
    const i = (y2 * FW + x) * 4;
    pic.data[i] = pic.data[i + 1] = pic.data[i + 2] = 0;
  }
  const hole = newMask(FW, FH);
  for (let y = 80; y < 420; y++) for (let x = 100; x < 660; x++) hole.data[y * FW + x] = 255;
  inpaint(pic, hole);
  let dark = 0;
  let n = 0;
  for (let y = 80; y < 420; y += 2) for (let x = 100; x < 660; x += 2) {
    n++;
    if (pic.data[(y * FW + x) * 4] < 128) dark++;
  }
  ok("inpaint leaves no black in a wide hole", dark === 0, `${dark} of ${n} dark`);
}

console.log(fails === 0 ? "all checks passed" : `${fails} FAILED`);
if (fails) process.exit(1);
