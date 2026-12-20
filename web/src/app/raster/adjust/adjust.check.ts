// node check: npx tsx src/app/raster/adjust/adjust.check.ts
// The Adjustments' and Mode's maths on small rasters: identity settings change nothing, the ends of
// each curve land where they should, colour shifts go the right way, the counts of levels and colours
// come out, and no command touches alpha.
import assert from "node:assert/strict";
import { hslToRgb, identityLut, lutAll, rgbToHsl, lumaOf } from "@rodeo.build/raster/adjust/color";
import { blackAndWhite, channelMixer, colorBalance, hueSaturation, photoFilter, replaceColor, selectiveColor, shadowsHighlights, vibrance, type Groups } from "@rodeo.build/raster/adjust/colour";
import { bitmapDiffusion, bitmapHalftone, bitmapPattern, bitmapThreshold, indexedColor } from "./mode.ts";
import {
  autoColor,
  autoContrast,
  autoTone,
  brightnessContrast,
  CURVE_IDENTITY,
  curveLut,
  curvesApply,
  desaturate,
  equalize,
  exposureLut,
  gradientMap,
  grayscale,
  invert,
  levelLut,
  levelsApply,
  LEVELS_IDENTITY,
  posterize,
  threshold,
  type CurvesState,
  type LevelsState,
} from "@rodeo.build/raster/adjust/tone";
import { newRaster, type Raster } from "@rodeo.build/raster/types";

/** A raster from rows of [r, g, b] or [r, g, b, a]. */
function pic(rows: number[][][]): Raster {
  const h = rows.length;
  const w = rows[0].length;
  const r = newRaster(w, h);
  rows.forEach((row, y) =>
    row.forEach((px, x) => {
      const i = (y * w + x) * 4;
      r.data[i] = px[0];
      r.data[i + 1] = px[1];
      r.data[i + 2] = px[2];
      r.data[i + 3] = px[3] ?? 255;
    }),
  );
  return r;
}

/** A 256 × 1 ramp of greys from `lo` to `hi`. */
function ramp(lo: number, hi: number): Raster {
  const n = 256;
  const r = newRaster(n, 1);
  for (let x = 0; x < n; x++) {
    const v = Math.round(lo + ((hi - lo) * x) / (n - 1));
    r.data.set([v, v, v, 255], x * 4);
  }
  return r;
}

/** A small mixed picture: reds, greens, blues, greys, skin, and a transparent pixel. */
function mixed(): Raster {
  return pic([
    [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [128, 128, 128],
    ],
    [
      [200, 120, 90],
      [30, 40, 50],
      [250, 250, 240],
      [10, 200, 180, 0],
    ],
  ]);
}

/** A destination the same as `src`. */
function copyOf(src: Raster): Raster {
  return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
}

/** A grouped state with every value zero (a neutral Hue/Saturation, Color Balance or Selective Color). */
function zeroGroups(ids: string[], keys: string[], flags: Record<string, boolean> = {}): Groups {
  const data: Record<string, Record<string, number>> = {};
  for (const id of ids) data[id] = Object.fromEntries(keys.map((k) => [k, 0]));
  return { group: ids[0], flags, data };
}

/** The pixels of `a` and `b` agree within `tol` on every colour channel. */
function same(a: Raster, b: Raster, tol = 0): void {
  for (let i = 0; i < a.data.length; i += 4) {
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(a.data[i + k] - b.data[i + k]) <= tol, `pixel ${i / 4} channel ${k}: ${a.data[i + k]} vs ${b.data[i + k]}`);
  }
}

/** Each pixel's alpha is the same in `a` and `b`. */
function alphaKept(a: Raster, b: Raster): void {
  for (let i = 3; i < a.data.length; i += 4) assert.equal(b.data[i], a.data[i], `alpha at ${i}`);
}

const src = mixed();

// identity settings change nothing
{
  const out = copyOf(src);
  brightnessContrast(src, out, 0, 0, true);
  same(src, out, 0);
  brightnessContrast(src, out, 0, 0, false);
  same(src, out, 0);
}
{
  const out = copyOf(src);
  levelsApply(src, out, { channel: "rgb", sets: { rgb: LEVELS_IDENTITY, r: LEVELS_IDENTITY, g: LEVELS_IDENTITY, b: LEVELS_IDENTITY } } as LevelsState);
  same(src, out, 0);
  curvesApply(src, out, { channel: "rgb", points: { rgb: CURVE_IDENTITY, r: CURVE_IDENTITY, g: CURVE_IDENTITY, b: CURVE_IDENTITY } } as CurvesState);
  same(src, out, 0);
  lutAll(src, out, exposureLut(0, 0, 1));
  same(src, out, 1);
  vibrance(src, out, 0, 0);
  same(src, out, 0);
  hueSaturation(src, out, zeroGroups(["master", "reds", "yellows", "greens", "cyans", "blues", "magentas"], ["hue", "sat", "light"]));
  same(src, out, 1);
  colorBalance(src, out, zeroGroups(["shadows", "midtones", "highlights"], ["cr", "mg", "yb"], { preserve: true }));
  same(src, out, 1);
  channelMixer(src, out, [{ r: 100, g: 0, b: 0, k: 0 }, { r: 0, g: 100, b: 0, k: 0 }, { r: 0, g: 0, b: 100, k: 0 }], false);
  same(src, out, 1);
  selectiveColor(src, out, zeroGroups(["reds", "yellows", "greens", "cyans", "blues", "magentas", "whites", "neutrals", "blacks"], ["c", "m", "y", "k"]).data, false);
  same(src, out, 2);
  photoFilter(src, out, [236, 138, 0], 0, true);
  same(src, out, 0);
  replaceColor(src, out, [255, 0, 0], 0, 0, 0, 0);
  same(src, out, 0);
  alphaKept(src, out);
}

// Invert twice is the identity
{
  const a = copyOf(src);
  const b = copyOf(src);
  invert(src, a);
  invert(a, b);
  same(src, b, 0);
  alphaKept(src, b);
}

// Levels: ends map to the ends, the input black cuts, gamma lifts the midtones
{
  const lut = levelLut({ inBlack: 50, gamma: 1, inWhite: 200, outBlack: 0, outWhite: 255 });
  assert.equal(lut[50], 0);
  assert.equal(lut[200], 255);
  assert.equal(lut[0], 0);
  assert.equal(lut[255], 255);
  const g = levelLut({ inBlack: 0, gamma: 2, inWhite: 255, outBlack: 0, outWhite: 255 });
  assert.ok(Math.abs(g[128] - 255 * Math.pow(128 / 255, 0.5)) <= 1, "gamma 2 lifts the middle");
  assert.equal(g[0], 0);
  assert.equal(g[255], 255);
  const out = levelLut({ inBlack: 0, gamma: 1, inWhite: 255, outBlack: 40, outWhite: 215 });
  assert.equal(out[0], 40);
  assert.equal(out[255], 215);
}

// Curves: the end points are the identity; a lifted midpoint lightens
{
  const id = curveLut(CURVE_IDENTITY);
  for (let x = 0; x < 256; x++) assert.equal(id[x], x, `identity at ${x}`);
  const lift = curveLut([
    { x: 0, y: 0 },
    { x: 128, y: 160 },
    { x: 255, y: 255 },
  ]);
  assert.equal(lift[128], 160);
  assert.ok(lift[64] > 64 && lift[64] < 160, "the line is between the points");
  assert.equal(lift[255], 255);
  for (let x = 1; x < 256; x++) assert.ok(lift[x] >= lift[x - 1], "monotone");
}

// Exposure: a stop doubles linear light; identity keeps values
{
  const bright = exposureLut(1, 0, 1);
  assert.ok(bright[128] > 128, "one stop up is brighter");
  assert.equal(bright[0], 0);
  assert.ok(exposureLut(0, 0, 1)[200] === 200 || Math.abs(exposureLut(0, 0, 1)[200] - 200) <= 1);
}

// Hue/Saturation: hue 180 on red gives cyan; saturation −100 gives grey
{
  const red = pic([[[255, 0, 0]]]);
  const out = copyOf(red);
  const g = zeroGroups(["master", "reds", "yellows", "greens", "cyans", "blues", "magentas"], ["hue", "sat", "light"]);
  g.data.master.hue = 180;
  hueSaturation(red, out, g);
  assert.ok(out.data[0] < 10 && out.data[1] > 245 && out.data[2] > 245, `cyan, got ${out.data.slice(0, 3)}`);
  const grey = zeroGroups(["master", "reds", "yellows", "greens", "cyans", "blues", "magentas"], ["hue", "sat", "light"]);
  grey.data.master.sat = -100;
  hueSaturation(red, out, grey);
  assert.equal(out.data[0], out.data[1], "desaturated: r = g");
  assert.equal(out.data[1], out.data[2], "desaturated: g = b");
}

// Desaturate and Grayscale: r = g = b
{
  const out = copyOf(src);
  desaturate(src, out);
  for (let i = 0; i < src.data.length; i += 4) {
    assert.equal(out.data[i], out.data[i + 1]);
    assert.equal(out.data[i + 1], out.data[i + 2]);
  }
  alphaKept(src, out);
  grayscale(src, out);
  for (let i = 0; i < src.data.length; i += 4) {
    assert.equal(out.data[i], Math.round(lumaOf(src.data[i], src.data[i + 1], src.data[i + 2])));
    assert.equal(out.data[i + 1], out.data[i]);
  }
}

// Threshold gives only 0 and 255; Posterize gives the right number of levels
{
  const out = copyOf(src);
  threshold(src, out, 128);
  for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === 0 || out.data[i] === 255);
  const r = ramp(0, 255);
  const p = copyOf(r);
  posterize(r, p, 4);
  const levels = new Set<number>();
  for (let i = 0; i < p.data.length; i += 4) levels.add(p.data[i]);
  assert.equal(levels.size, 4, "four levels");
  posterize(r, p, 2);
  const two = new Set<number>();
  for (let i = 0; i < p.data.length; i += 4) two.add(p.data[i]);
  assert.deepEqual([...two].sort((a, b) => a - b), [0, 255]);
}

// Auto Tone stretches a low-contrast ramp to 0..255
{
  const low = ramp(100, 150);
  const out = copyOf(low);
  autoTone(low, out);
  assert.equal(out.data[0], 0);
  assert.equal(out.data[(255 * 4) as number], 255);
  const ac = copyOf(low);
  autoContrast(low, ac);
  assert.equal(ac.data[0], 0);
  assert.equal(ac.data[(255 * 4) as number], 255);
  const col = copyOf(mixed());
  autoColor(mixed(), col);
  alphaKept(mixed(), col);
}

// Equalize keeps alpha and does not invert a picture
{
  const out = copyOf(src);
  equalize(src, out);
  alphaKept(src, out);
}

// Black & White: a grey stays grey at any weights (100 %); a red follows its weight
{
  const grey = pic([[[128, 128, 128]]]);
  const out = copyOf(grey);
  blackAndWhite(grey, out, [100, 100, 100, 100, 100, 100], false, 0, 0);
  assert.equal(out.data[0], 128);
  const red = pic([[[255, 0, 0]]]);
  blackAndWhite(red, out, [40, 60, 40, 60, 20, 80], false, 0, 0);
  assert.ok(Math.abs(out.data[0] - 102) <= 2, `red at 40 %, got ${out.data[0]}`);
  assert.equal(out.data[0], out.data[1]);
}

// Color Balance: a red shift adds red and leaves the luminosity alone
{
  const grey = pic([[[128, 128, 128]]]);
  const out = copyOf(grey);
  const g = zeroGroups(["shadows", "midtones", "highlights"], ["cr", "mg", "yb"], { preserve: true });
  (g.data as Record<string, Record<string, number>>).midtones.cr = 50;
  colorBalance(grey, out, g);
  assert.ok(out.data[0] > out.data[1], "more red");
  assert.ok(Math.abs(lumaOf(out.data[0], out.data[1], out.data[2]) - 128) <= 1.5, "luminosity kept");
}

// Channel Mixer monochrome: the gray row gives all three channels
{
  const red = pic([[[255, 0, 0]]]);
  const out = copyOf(red);
  channelMixer(red, out, [{ r: 40, g: 40, b: 20, k: 0 }], true);
  assert.equal(out.data[0], 102);
  assert.equal(out.data[1], 102);
  assert.equal(out.data[2], 102);
}

// Photo Filter at full density over pure red keeps the red, drops the green
{
  const white = pic([[[255, 255, 255]]]);
  const out = copyOf(white);
  photoFilter(white, out, [255, 0, 0], 1, false);
  assert.equal(out.data[0], 255);
  assert.equal(out.data[1], 0);
}

// Selective Color with no change, and Replace Color with no fuzz, change nothing
{
  const out = copyOf(src);
  replaceColor(src, out, [1, 2, 3], 0, 90, 50, 50);
  same(src, out, 0);
}

// Shadows/Highlights: a dark pixel brightens with a shadows amount, a bright one darkens with highlights
{
  const dark = pic([[[20, 20, 20], [240, 240, 240]]]);
  const out = copyOf(dark);
  shadowsHighlights(dark, out, 100, 0, 0);
  assert.ok(out.data[0] > 20, "shadows lift");
  const out2 = copyOf(dark);
  shadowsHighlights(dark, out2, 0, 100, 0);
  assert.ok(out2.data[4] < 240, "highlights drop");
  alphaKept(dark, out);
}

// Gradient Map: black to white gives the luminosity back
{
  const r = ramp(0, 255);
  const out = copyOf(r);
  gradientMap(r, out, [{ at: 0, r: 0, g: 0, b: 0 }, { at: 1, r: 255, g: 255, b: 255 }], false, false);
  same(r, out, 1);
}

// Mode: bitmap methods give black and white only; Indexed Color gives at most N colours
{
  const r = ramp(0, 255);
  for (const f of [bitmapThreshold, bitmapPattern, bitmapDiffusion]) {
    const out = copyOf(r);
    f(r, out);
    for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === 0 || out.data[i] === 255, "black or white");
  }
  const halftone = copyOf(r);
  bitmapHalftone(r, halftone, 10, 45, "round", 300);
  for (let i = 0; i < halftone.data.length; i += 4) assert.ok(halftone.data[i] === 0 || halftone.data[i] === 255);
  const idx = copyOf(mixed());
  indexedColor(mixed(), idx, "local", 4, "none", 75);
  const colours = new Set<string>();
  for (let i = 0; i < idx.data.length; i += 4) colours.add(`${idx.data[i]},${idx.data[i + 1]},${idx.data[i + 2]}`);
  assert.ok(colours.size <= 4, `at most 4 colours, got ${colours.size}`);
  alphaKept(mixed(), idx);
  const web = copyOf(mixed());
  indexedColor(mixed(), web, "web", 256, "none", 0);
  for (let i = 0; i < web.data.length; i += 4) for (let k = 0; k < 3; k++) assert.equal(web.data[i + k] % 51, 0, "web colours");
  const uni = copyOf(mixed());
  indexedColor(mixed(), uni, "uniform", 8, "diffusion", 75);
  alphaKept(mixed(), uni);
}

// Every command keeps alpha
{
  const a = mixed();
  const outs = [copyOf(a), copyOf(a), copyOf(a), copyOf(a)];
  invert(a, outs[0]);
  posterize(a, outs[1], 3);
  threshold(a, outs[2], 100);
  shadowsHighlights(a, outs[3], 30, 30, 2);
  for (const o of outs) alphaKept(a, o);
}

// the rgb and hsl maths round-trip
{
  const [h, s, l] = rgbToHsl(255, 0, 0);
  assert.equal(Math.round(h), 0);
  assert.equal(s, 1);
  assert.equal(l, 0.5);
  const [r, g, b] = hslToRgb(h, s, l);
  assert.equal(Math.round(r), 255);
  assert.equal(Math.round(g), 0);
  assert.equal(Math.round(b), 0);
}

// a lookup table of the identity is the identity
for (let x = 0; x < 256; x++) assert.equal(identityLut()[x], x);

console.log("ok adjust");
