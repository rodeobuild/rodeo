// node check: npx tsx src/app/raster/paint/basic.check.ts
// The painting modes on small pictures, with a fake stroke context (no DOM, no app state).
import assert from "node:assert/strict";
import { BASIC_MODES } from "./basic.ts";
import { walkLine, constrain45, spacingPx } from "./stroke.ts";
import type { OptValue, PaintMode, StrokeCtx } from "./mode.ts";
import { cloneRaster, newMask, newRaster, type Raster, type Rgb } from "@rodeo.build/raster/types";

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const RED: Rgb = { r: 255, g: 0, b: 0 };
const BLUE: Rgb = { r: 0, g: 0, b: 255 };

function mode(id: string): PaintMode {
  const m = BASIC_MODES.find((x) => x.id === id);
  if (!m) throw new Error(`no mode ${id}`);
  return m;
}

/** A fake stroke context for `m` over picture `r`, with its settings' defaults and `set` changed. */
function ctxFor(r: Raster, m: PaintMode, set: Record<string, OptValue> = {}, fg: Rgb = WHITE, bg: Rgb = BLACK, mask: Raster | null = null): StrokeCtx {
  const opts: Record<string, OptValue> = {};
  for (const s of m.settings) if (s.kind !== "action") opts[s.id] = s.value;
  Object.assign(opts, set);
  const sel = mask ? newMask(r.width, r.height) : null;
  if (sel && mask) for (let p = 0; p < r.width * r.height; p++) sel.data[p] = mask.data[p * 4] ? 255 : 0;
  return { raster: r, before: cloneRaster(r), history: null, mask: sel, fg, bg, opts, alt: false, shift: false, dirty: null, state: {}, memory: {} };
}

/** A picture `w` × `h` filled with colour `c` (opaque). */
function filled(w: number, h: number, c: Rgb): Raster {
  const r = newRaster(w, h);
  for (let p = 0; p < w * h; p++) r.data.set([c.r, c.g, c.b, 255], p * 4);
  return r;
}

function at(r: Raster, x: number, y: number): number[] {
  const i = (y * r.width + x) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]];
}

// walkLine: dabs at a spacing, the leftover carried to the next segment
{
  const pts: number[] = [];
  const left = walkLine(0, 0, 10, 0, 0, 4, (x) => pts.push(x));
  assert.deepEqual(pts, [0, 4, 8], "dabs every 4 px from the start");
  assert.equal(left, 2, "2 px left to the next dab after the end");
  const more: number[] = [];
  walkLine(10, 0, 20, 0, left, 4, (x) => more.push(x));
  assert.deepEqual(more, [12, 16, 20], "the carried distance keeps the spacing across moves");
  assert.equal(spacingPx(30, 25), 7.5, "spacing is a share of the tip");
  assert.equal(spacingPx(1, 25), 1, "at least a pixel");
  const c = constrain45(0, 0, 10, 2);
  assert.ok(Math.abs(c.y) < 1e-9 && Math.abs(c.x - Math.hypot(10, 2)) < 1e-9, "a near-horizontal Shift-drag runs level");
}

// brush: twice over one spot at 50% opacity never goes past 50% coverage
{
  const m = mode("brush");
  const r = filled(20, 20, BLACK);
  const ctx = ctxFor(r, m, { size: 8, hardness: 100, opacity: 50, flow: 100 });
  m.dab!(ctx, 10, 10, 1);
  m.dab!(ctx, 10, 10, 1);
  const v = at(r, 10, 10)[0];
  assert.ok(v >= 126 && v <= 129, `brush at 50% over itself gives about half white, got ${v}`);
  // a soft brush at 100% flow over one spot stays inside its opacity too
  const soft = filled(20, 20, BLACK);
  const sctx = ctxFor(soft, m, { size: 8, hardness: 0, opacity: 100, flow: 10 });
  for (let k = 0; k < 30; k++) m.dab!(sctx, 10, 10, 1);
  assert.ok(at(soft, 10, 10)[0] <= 255 && at(soft, 10, 10)[0] > 200, "many low-flow dabs build up to the opacity");
  // far from the stroke nothing changes
  assert.deepEqual(at(r, 0, 0), [0, 0, 0, 255], "pixels outside the tip are untouched");
  // the tip's mask limits painting
  const mr = filled(20, 20, BLACK);
  const maskPic = newRaster(20, 20);
  maskPic.data.fill(0);
  for (let p = 0; p < 20 * 20; p++) maskPic.data[p * 4] = p % 20 < 10 ? 255 : 0;
  const mctx = ctxFor(mr, m, { size: 30, hardness: 100, opacity: 100 }, WHITE, BLACK, maskPic);
  m.dab!(mctx, 10, 10, 1);
  assert.equal(at(mr, 2, 10)[0], 255, "selected pixels paint");
  assert.equal(at(mr, 15, 10)[0], 0, "unselected pixels do not");
}

// pencil: a hard edge, nothing between black and white
{
  const m = mode("pencil");
  const r = filled(20, 20, BLACK);
  const ctx = ctxFor(r, m, { size: 6 });
  m.dab!(ctx, 10.3, 10.6, 1);
  let soft = 0;
  for (let p = 0; p < 400; p++) {
    const v = r.data[p * 4];
    if (v !== 0 && v !== 255) soft++;
  }
  assert.equal(soft, 0, "pencil leaves no in-between pixels");
  assert.equal(at(r, 10, 10)[0], 255, "the centre is painted");
  // Auto Erase: a stroke that starts on the foreground paints the background
  const a = filled(20, 20, WHITE);
  const actx = ctxFor(a, m, { size: 1, autoErase: true }, WHITE, RED);
  m.begin!(actx, 5, 5);
  m.dab!(actx, 5.5, 5.5, 1);
  assert.deepEqual(at(a, 5, 5).slice(0, 3), [255, 0, 0], "auto erase paints the background colour");
}

// eraser: lowers alpha; opacity caps it
{
  const m = mode("eraser");
  const r = filled(20, 20, RED);
  const ctx = ctxFor(r, m, { size: 10, hardness: 100, opacity: 100, flow: 100 });
  m.dab!(ctx, 10, 10, 1);
  assert.equal(at(r, 10, 10)[3], 0, "the eraser clears alpha at its centre");
  assert.equal(at(r, 0, 0)[3], 255, "the eraser leaves the rest");
  const half = filled(20, 20, RED);
  const hctx = ctxFor(half, m, { size: 10, hardness: 100, opacity: 50, flow: 100 });
  m.dab!(hctx, 10, 10, 1);
  m.dab!(hctx, 10, 10, 1);
  const alpha = at(half, 10, 10)[3];
  assert.ok(alpha >= 126 && alpha <= 129, `eraser at 50% over itself leaves about half alpha, got ${alpha}`);
  // Erase to History restores the history picture instead
  const hist = filled(20, 20, BLUE);
  const hr = filled(20, 20, RED);
  const hsrc = { ...ctxFor(hr, m, { size: 10, hardness: 100, opacity: 100, flow: 100, toHistory: true }), history: hist };
  m.dab!(hsrc, 10, 10, 1);
  assert.deepEqual(at(hr, 10, 10).slice(0, 3), [0, 0, 255], "erase to history brings back the history colour");
  // and refuses without a history
  const refused = m.begin!(ctxFor(hr, m, { toHistory: true }), 0, 0);
  assert.equal(typeof refused, "string", "erase to history with no history is refused");
}

// background eraser: clears what is like the colour under the centre, only what joins it
{
  const m = mode("bgeraser");
  const r = filled(20, 20, RED);
  // a red-island on the right is not joined to the left-hand red where the tip goes
  for (let y = 0; y < 20; y++) for (let x = 12; x < 20; x++) r.data.set([0, 255, 0, 255], (y * 20 + x) * 4);
  const ctx = ctxFor(r, m, { size: 12, hardness: 100, tolerance: 10, limits: "contiguous" });
  m.dab!(ctx, 4, 10, 1);
  assert.equal(at(r, 4, 10)[3], 0, "the background under the centre is cleared");
  assert.equal(at(r, 16, 10)[3], 255, "the green is not like the sample");
}

// bucket: fills only the contiguous region of the clicked colour
{
  const m = mode("bucket");
  const r = filled(12, 6, RED);
  // a blue wall splits the picture; a red patch sits beyond it
  for (let y = 0; y < 6; y++) r.data.set([0, 0, 255, 255], (y * 12 + 6) * 4);
  const ctx = ctxFor(r, m, { tolerance: 0, antiAlias: false, contiguous: true }, { r: 0, g: 255, b: 0 });
  m.click!(ctx, 1, 1);
  assert.deepEqual(at(r, 1, 1).slice(0, 3), [0, 255, 0], "the clicked region takes the foreground");
  assert.deepEqual(at(r, 10, 1).slice(0, 3), [255, 0, 0], "the region past the wall stays red");
  const d = filled(12, 6, RED);
  for (let y = 0; y < 6; y++) d.data.set([0, 0, 255, 255], (y * 12 + 6) * 4);
  const dctx = ctxFor(d, m, { tolerance: 0, antiAlias: false, contiguous: false }, { r: 0, g: 255, b: 0 });
  m.click!(dctx, 1, 1);
  assert.deepEqual(at(d, 10, 1).slice(0, 3), [0, 255, 0], "discontiguous fills every like-coloured pixel, past the wall too");
  assert.deepEqual(at(d, 6, 1).slice(0, 3), [0, 0, 255], "the wall itself stays");
}

// gradient: the ends take the end colours
{
  const m = mode("gradient");
  const r = filled(10, 1, WHITE);
  const ctx = ctxFor(r, m, { gradType: "linear", colors: "fgbg", dither: false }, BLACK, WHITE);
  // black at the start, white at the end
  ctx.raster.data.set(ctx.before.data);
  m.drag!(ctx, 0, 0, 10, 0, true);
  assert.ok(at(r, 0, 0)[0] <= 15, `the start is near the foreground, got ${at(r, 0, 0)[0]}`);
  assert.ok(at(r, 9, 0)[0] >= 240, `the end is near the background, got ${at(r, 9, 0)[0]}`);
  assert.ok(ctx.dirty, "a gradient marks the picture dirty");
  const rev = filled(10, 1, WHITE);
  const rctx = ctxFor(rev, m, { gradType: "linear", colors: "fgbg", dither: false, reverse: true }, BLACK, WHITE);
  m.drag!(rctx, 0, 0, 10, 0, true);
  assert.ok(at(rev, 0, 0)[0] >= 240, "reverse swaps the ends");
  const clear = filled(10, 1, BLACK);
  const cctx = ctxFor(clear, m, { gradType: "linear", colors: "fgclear", dither: false, reverse: false }, RED, BLACK);
  m.drag!(cctx, 0, 0, 10, 0, true);
  assert.ok(at(clear, 0, 0)[0] >= 230, "foreground to transparent starts with the foreground colour");
  assert.ok(at(clear, 9, 0)[0] < 30, "foreground to transparent fades out at the far end");
}

// magic eraser: one click clears the region like the clicked pixel
{
  const m = mode("magiceraser");
  const r = filled(12, 8, RED);
  for (let y = 4; y < 8; y++) for (let x = 6; x < 12; x++) r.data.set([0, 0, 255, 255], (y * 12 + x) * 4);
  const ctx = ctxFor(r, m, { tolerance: 0, antiAlias: false, contiguous: true });
  m.click!(ctx, 2, 2);
  assert.equal(at(r, 2, 2)[3], 0, "the clicked region is cleared");
  assert.equal(at(r, 11, 5)[3], 255, "the other colour stays");
  assert.ok(ctx.dirty, "the erased area is marked");
  // only inside the mask
  const masked = filled(12, 8, RED);
  const maskPic = newRaster(12, 8);
  for (let p = 0; p < 96; p++) maskPic.data[p * 4] = p % 12 < 6 ? 255 : 0;
  const mctx = ctxFor(masked, m, { tolerance: 0, antiAlias: false, contiguous: true }, WHITE, BLACK, maskPic);
  m.click!(mctx, 2, 2);
  assert.equal(at(masked, 2, 2)[3], 0, "selected pixels clear");
  assert.equal(at(masked, 9, 2)[3], 255, "unselected pixels do not");
}

// colour replacement: keeps the luminosity of the pixel, takes the foreground's colour
{
  const m = mode("colorreplace");
  const r = filled(8, 8, RED);
  const ctx = ctxFor(r, m, { size: 8, hardness: 100, mode: "color", tolerance: 30 }, BLUE, BLACK);
  m.begin!(ctx, 4, 4);
  m.dab!(ctx, 4, 4, 1);
  const [pr, pg, pb] = at(r, 4, 4);
  assert.ok(pb > pr && pb > pg, `red becomes blue-ish, got ${pr},${pg},${pb}`);
}

// mixer: picks up the canvas and paints it on
{
  const m = mode("mixer");
  const r = filled(20, 20, RED);
  const ctx = ctxFor(r, m, { size: 10, hardness: 100, wet: 100, load: 100, mix: 0 }, BLUE, BLACK);
  m.begin!(ctx, 10, 10);
  m.dab!(ctx, 10, 10, 1);
  const [pr, , pb] = at(r, 10, 10);
  assert.ok(pb > 0, "the mixer paints its carried colour");
  assert.ok(pr < 255, "the canvas under the tip changes");
}

// every mode is listed once and keyed
{
  const ids = BASIC_MODES.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length, "mode ids are unique");
  assert.deepEqual(
    ids.slice(0, 9),
    ["brush", "pencil", "colorreplace", "mixer", "eraser", "bgeraser", "magiceraser", "bucket", "gradient"],
    "the nine basic modes are in Photoshop's order",
  );
}

console.log("ok basic");
