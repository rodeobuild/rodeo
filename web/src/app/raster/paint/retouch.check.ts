// node check: npx tsx src/app/raster/paint/retouch.check.ts
// The retouching modes on small pictures, with a fake stroke context (no DOM, no app state).
import assert from "node:assert/strict";
import { RETOUCH_MODES } from "./retouch.ts";
import type { OptValue, PaintMode, StrokeCtx } from "./mode.ts";
import { cloneRaster, newMask, newRaster, type Mask, type Raster, type Rgb } from "@rodeo.build/raster/types";

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** The mode with `id`. */
function mode(id: string): PaintMode {
  const m = RETOUCH_MODES.find((x) => x.id === id);
  if (!m) throw new Error(`no mode ${id}`);
  return m;
}

/** A fake stroke context for `m` over picture `r`: its settings' defaults with `set` changed, and an optional selection and history. */
function ctxFor(r: Raster, m: PaintMode, set: Record<string, OptValue> = {}, mask: Mask | null = null, history: Raster | null = null, fg: Rgb = WHITE, bg: Rgb = BLACK): StrokeCtx {
  const opts: Record<string, OptValue> = {};
  for (const s of m.settings) if (s.kind !== "action") opts[s.id] = s.value;
  Object.assign(opts, set);
  return { raster: cloneRaster(r), before: cloneRaster(r), history, mask, fg, bg, opts, alt: false, shift: false, dirty: null, state: {}, memory: {} };
}

/** Runs one press of `m` (begin, its dabs or click or drag, end) and returns what begin said. */
function press(ctx: StrokeCtx, m: PaintMode, pts: readonly (readonly [number, number])[]): string | void {
  const [x0, y0] = pts[0];
  const refused = m.begin?.(ctx, x0, y0);
  if (typeof refused === "string") return refused;
  if (m.kind === "stroke") {
    for (const [x, y] of pts) m.dab?.(ctx, x, y, 0.5);
  } else if (m.kind === "click") {
    m.click?.(ctx, x0, y0);
  } else {
    const [x1, y1] = pts[pts.length - 1];
    m.drag?.(ctx, x0, y0, x1, y1, false);
    m.drag?.(ctx, x0, y0, x1, y1, true);
  }
  m.end?.(ctx);
}

/** A picture w × h filled with `v` in every channel (opaque). */
function flat(w: number, h: number, v: number): Raster {
  const r = newRaster(w, h);
  for (let p = 0; p < w * h; p++) r.data.set([v, v, v, 255], p * 4);
  return r;
}

/** The byte values of pixel (x, y): [r, g, b, a]. */
function at(r: Raster, x: number, y: number): number[] {
  const i = (y * r.width + x) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]];
}

/** The variance of the red channel over the box x0..x1, y0..y1 (inclusive). */
function variance(r: Raster, x0: number, y0: number, x1: number, y1: number): number {
  let s = 0;
  let s2 = 0;
  let n = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const v = at(r, x, y)[0];
      s += v;
      s2 += v * v;
      n++;
    }
  }
  return s2 / n - (s / n) * (s / n);
}

/** The mean red channel over the box x0..x1, y0..y1. */
function meanRed(r: Raster, x0: number, y0: number, x1: number, y1: number): number {
  let s = 0;
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    s += at(r, x, y)[0];
    n++;
  }
  return s / n;
}

/** The colour of pixel (x, y) with `c` over its channels as an [r,g,b] array. */
function setPixel(r: Raster, x: number, y: number, c: readonly number[]): void {
  r.data.set([c[0], c[1], c[2], 255], (y * r.width + x) * 4);
}

// clone: after an Alt-press it copies from the source; without one it refuses
{
  const m = mode("clone");
  const r = flat(60, 40, 200);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 10; x++) setPixel(r, x, y, [255, 0, 0]);
  const refused = press(ctxFor(r, m), m, [[30, 20]]);
  assert.equal(refused, "Alt-click to set where to clone from first.", "no source: refused with a line");
  const base = ctxFor(r, m, { aligned: true, size: 6, hardness: 100 });
  assert.equal(m.begin?.({ ...base, alt: true }, 5, 5), "", "Alt-press sets the source and paints nothing");
  // the same picture and memory, now with the source set
  const ctx = { ...base };
  press(ctx, m, [[30, 20]]);
  assert.deepEqual(at(ctx.raster, 30, 20).slice(0, 3), [255, 0, 0], "clone copies the red at the source");
  assert.deepEqual(at(ctx.raster, 50, 20).slice(0, 3), [200, 200, 200], "pixels not under the stroke are untouched");
}

// spot healing: a dark dot on a flat background and on a gentle gradient goes
for (const kind of ["flat", "gradient"] as const) {
  const m = mode("spotheal");
  const w = 60;
  const h = 60;
  const r = newRaster(w, h);
  const base = (x: number): number => (kind === "flat" ? 180 : 120 + x);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setPixel(r, x, y, [base(x), base(x), base(x)]);
  for (let y = 28; y <= 32; y++) for (let x = 28; x <= 32; x++) setPixel(r, x, y, [20, 20, 20]);
  const ctx = ctxFor(r, m, { size: 14, hardness: 100 });
  press(ctx, m, [[30, 30]]);
  let worst = 0;
  for (let y = 26; y <= 34; y++) for (let x = 26; x <= 34; x++) worst = Math.max(worst, Math.abs(at(ctx.raster, x, y)[0] - base(x)));
  assert.ok(worst <= 6, `${kind}: the spot is healed (worst error ${worst})`);
}

// blur lowers variance; sharpen raises it
{
  const w = 40;
  const h = 40;
  const checker = newRaster(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setPixel(checker, x, y, (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? [240, 240, 240] : [20, 20, 20]);
  const b = mode("blur");
  const cb = ctxFor(checker, b, { size: 30, hardness: 0, strength: 100 });
  press(cb, b, [[20, 20]]);
  assert.ok(variance(cb.raster, 12, 12, 28, 28) < variance(checker, 12, 12, 28, 28) * 0.7, "blur lowers the variance");

  const edge = newRaster(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setPixel(edge, x, y, x < 19 ? [100, 100, 100] : x === 19 ? [120, 120, 120] : [140, 140, 140]);
  const s = mode("sharpen");
  const cs = ctxFor(edge, s, { size: 20, hardness: 100, strength: 100, protect: false });
  press(cs, s, [[19, 20]]);
  assert.ok(variance(cs.raster, 14, 14, 24, 24) > variance(edge, 14, 14, 24, 24), "sharpen raises the variance");
}

// dodge lightens the midtones, burn darkens them
{
  const r = flat(40, 40, 128);
  const d = mode("dodge");
  const cd = ctxFor(r, d, { size: 30, hardness: 100, exposure: 100 });
  press(cd, d, [[20, 20]]);
  assert.ok(at(cd.raster, 20, 20)[0] > 128, "dodge lightens");
  const bu = mode("burn");
  const cb = ctxFor(r, bu, { size: 30, hardness: 100, exposure: 100 });
  press(cb, bu, [[20, 20]]);
  assert.ok(at(cb.raster, 20, 20)[0] < 128, "burn darkens");
}

// sponge desaturates a colour, and saturates it the other way
{
  const r = newRaster(40, 40);
  for (let p = 0; p < 40 * 40; p++) r.data.set([200, 100, 50, 255], p * 4);
  const sp = mode("sponge");
  const cd = ctxFor(r, sp, { size: 30, hardness: 100, flow: 100, vibrance: false, spongeMode: "desaturate" });
  press(cd, sp, [[20, 20]]);
  const after = at(cd.raster, 20, 20);
  assert.ok(after[0] - after[2] < 200 - 50, "desaturate pulls the colour toward grey");
  const cs = ctxFor(r, sp, { size: 30, hardness: 100, flow: 100, vibrance: false, spongeMode: "saturate" });
  press(cs, sp, [[20, 20]]);
  const more = at(cs.raster, 20, 20);
  assert.ok(more[0] - more[2] > 200 - 50, "saturate pushes the colour away from grey");
}

// red eye: a red disc goes dark and grey-red free; the picture away from it does not change
{
  const r = flat(200, 200, 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if ((x - 100) ** 2 + (y - 100) ** 2 <= 64) setPixel(r, x, y, [255, 30, 30]);
  const m = mode("redeye");
  const ctx = ctxFor(r, m, { pupil: 50, darken: 50 });
  press(ctx, m, [[100, 100]]);
  assert.ok(at(ctx.raster, 100, 100)[0] < 120, `the pupil's red is lowered (${at(ctx.raster, 100, 100)[0]})`);
  assert.deepEqual(at(ctx.raster, 10, 10).slice(0, 3), [200, 200, 200], "the rest of the picture is untouched");
}

// history brush: paints the earlier picture back
{
  const m = mode("history");
  const earlier = flat(40, 40, 60);
  const now = flat(40, 40, 220);
  const ctx = ctxFor(now, m, { size: 10, hardness: 100 }, null, earlier);
  press(ctx, m, [[20, 20]]);
  assert.equal(at(ctx.raster, 20, 20)[0], 60, "the history brush restores the earlier pixels");
  const none = ctxFor(now, m, {}, null, null);
  assert.equal(press(none, m, [[20, 20]]), "There is no earlier state of this picture to paint from.", "no history: refused");
}

// patch: the selection is replaced from the offset, so a striped source shows its stripes shifted
{
  const m = mode("patch");
  const w = 60;
  const h = 30;
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setPixel(r, x, y, [x % 4 < 2 ? 200 : 100, 120, 120]);
  const mask = newMask(w, h);
  for (let y = 0; y < h; y++) for (let x = 10; x <= 29; x++) mask.data[y * w + x] = 255;
  assert.equal(press(ctxFor(r, m), m, [[5, 5], [9, 5]]), "Make a selection to patch first.", "no selection: refused");
  const ctx = ctxFor(r, m, {}, mask);
  press(ctx, m, [[0, 15], [2, 15]]);
  // dragged 2 px right: the pixels at x now hold the stripe of x + 2
  for (const x of [12, 15, 20]) {
    const want = (x + 2) % 4 < 2 ? 1 : -1;
    const got = at(ctx.raster, x, 15)[0] - meanRed(ctx.raster, 10, 10, 29, 20);
    assert.ok(want * got > 0, `patch moved the stripes at x=${x}`);
  }
  assert.equal(at(ctx.raster, 40, 15)[0], 200, "outside the selection nothing changes");
}

// every mode respects the pixel selection: a left-hand selection, a stroke over both halves
{
  const w = 80;
  const h = 60;
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = 60 + ((x * 37 + y * 91) % 120);
      setPixel(r, x, y, [v, (v * 3) % 255, (v * 7) % 255]);
    }
  }
  for (let y = 10; y <= 20; y++) for (let x = 10; x <= 20; x++) setPixel(r, x, y, [255, 20, 20]);
  const left = newMask(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < 40; x++) left.data[y * w + x] = 255;
  const history = newRaster(w, h);
  for (let p = 0; p < w * h; p++) history.data.set([250 - r.data[p * 4], 90, 30, 255], p * 4);
  for (const m of RETOUCH_MODES) {
    const set: Record<string, OptValue> = {};
    const ctx = ctxFor(r, m, set, left, history, { r: 240, g: 240, b: 20 }, { r: 10, g: 10, b: 200 });
    let pts: [number, number][] = [[8, 12], [20, 18], [30, 30], [36, 40]];
    if (m.id === "clone" || m.id === "heal") m.begin?.({ ...ctx, alt: true }, 4, 4);
    if (m.kind === "click") pts = [[15, 15]];
    if (m.kind === "drag") pts = [[12, 12], [18, 12]];
    if (m.id === "patch") pts = [[12, 12], [16, 12]];
    const before = cloneRaster(ctx.raster);
    const refused = press(ctx, m, pts);
    if (typeof refused === "string") continue;
    let outside = 0;
    let inside = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const changed = ctx.raster.data[i] !== before.data[i] || ctx.raster.data[i + 1] !== before.data[i + 1] || ctx.raster.data[i + 2] !== before.data[i + 2];
        if (!changed) continue;
        if (x >= 40) outside++;
        else inside++;
      }
    }
    assert.equal(outside, 0, `${m.id}: nothing outside the selection changes`);
    assert.ok(inside > 0, `${m.id}: paints inside the selection`);
  }
}

// the modes list, in Photoshop's order
assert.deepEqual(RETOUCH_MODES.map((m) => m.id), ["spotheal", "remove", "heal", "patch", "redeye", "clone", "pattern", "history", "arthistory", "blur", "sharpen", "smudge", "dodge", "burn", "sponge"]);

console.log("retouch.check: ok");
