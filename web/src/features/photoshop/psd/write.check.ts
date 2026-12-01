// Checks for the PSD writer. Run with: npx tsx src/features/photoshop/psd/write.check.ts
// Builds documents in memory, writes them with writePsd, reads them back with readPsd and checks
// that every field and every pixel comes back. Set PSD_OUT=/some/folder to also write a few files there.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPsd } from "./read.ts";
import { writePsd } from "./write.ts";
import type { PsdDoc, PsdLayer } from "./types.ts";
import type { BlendMode } from "../../../app/raster/blend.ts";

/** A deterministic pseudo-random generator, so every run builds the same pictures. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A picture with flat areas, noise and a gradient, so both RLE runs and literals are used. */
function picture(w: number, h: number, seed: number): Uint8ClampedArray {
  const r = rng(seed);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const flat = (x >> 3) % 2 === 0;
      out[o] = flat ? 200 : Math.floor(r() * 256);
      out[o + 1] = flat ? 40 : (x * 7 + y) & 255;
      out[o + 2] = Math.floor(r() * 4) * 60;
      out[o + 3] = y < h / 2 ? 255 : Math.floor(r() * 256);
    }
  }
  return out;
}

function layer(name: string, left: number, top: number, w: number, h: number, extra: Partial<PsdLayer> = {}): PsdLayer {
  return {
    name,
    kind: "pixel",
    left,
    top,
    width: w,
    height: h,
    rgba: w * h > 0 ? picture(w, h, name.length * 31 + left * 7 + top) : new Uint8ClampedArray(0),
    opacity: 255,
    fill: 255,
    blend: "normal",
    hidden: false,
    clipped: false,
    locked: false,
    children: [],
    ...extra,
  };
}

function group(name: string, children: PsdLayer[], extra: Partial<PsdLayer> = {}): PsdLayer {
  return {
    name,
    kind: "group",
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    rgba: new Uint8ClampedArray(0),
    opacity: 255,
    fill: 255,
    blend: "normal",
    hidden: false,
    clipped: false,
    locked: false,
    children,
    ...extra,
  };
}

function doc(w: number, h: number, layers: PsdLayer[], extra: Partial<PsdDoc> = {}): PsdDoc {
  return { width: w, height: h, ppi: 300, mode: "rgb", depth: 8, layers, composite: null, big: false, ...extra };
}

/** Every layer's fields, compared one by one (names, bounds, settings, pixels, the tree). */
function sameLayers(a: readonly PsdLayer[], b: readonly PsdLayer[], path = ""): void {
  assert.equal(b.length, a.length, `layer count under "${path}"`);
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    const where = `${path}/${x.name}`;
    assert.equal(y.name, x.name, `name at ${where}`);
    assert.equal(y.kind, x.kind === "group" ? "group" : "pixel", `kind at ${where}`);
    assert.equal(y.opacity, x.opacity, `opacity at ${where}`);
    assert.equal(y.blend, x.blend, `blend at ${where}`);
    assert.equal(y.hidden, x.hidden, `hidden at ${where}`);
    assert.equal(y.clipped, x.clipped, `clipped at ${where}`);
    assert.equal(y.locked, x.locked, `locked at ${where}`);
    if (x.kind === "group") {
      assert.equal(y.closed ?? false, x.closed ?? false, `closed at ${where}`);
      assert.equal(y.passThrough ?? false, x.passThrough ?? false, `pass-through at ${where}`);
      sameLayers(x.children, y.children, where);
      continue;
    }
    assert.equal(y.fill, x.fill, `fill at ${where}`);
    assert.equal(y.left, x.left, `left at ${where}`);
    assert.equal(y.top, x.top, `top at ${where}`);
    assert.equal(y.width, x.width, `width at ${where}`);
    assert.equal(y.height, x.height, `height at ${where}`);
    assert.equal(y.rgba.length, x.rgba.length, `pixel count at ${where}`);
    assert.ok(Buffer.from(y.rgba).equals(Buffer.from(x.rgba)), `pixels at ${where}`);
  }
}

async function roundTrip(d: PsdDoc, big?: boolean): Promise<PsdDoc> {
  const bytes = writePsd(d, big === undefined ? {} : { big });
  return readPsd(bytes);
}

async function checkFlat(): Promise<void> {
  const W = 40;
  const H = 30;
  const layers: PsdLayer[] = [
    layer("Top", 5, 4, 20, 12, { blend: "multiply", opacity: 128, fill: 200 }),
    layer("Hidden", 0, 0, 10, 10, { hidden: true }),
    layer("Background", 0, 0, W, H, { opacity: 255 }),
  ];
  const back = await roundTrip(doc(W, H, layers, { ppi: 150 }));
  assert.equal(back.width, W);
  assert.equal(back.height, H);
  assert.equal(back.ppi, 150);
  assert.equal(back.big, false);
  assert.equal(back.mode, "rgb");
  assert.equal(back.depth, 8);
  // the reader lists top first, as the writer was given them
  sameLayers(layers, back.layers);
  const flat = writePsd(doc(W, H, layers, { ppi: 150 }));
  assert.equal(flat[0], 0x38, "signature 8BPS");
  assert.equal(flat[4], 0, "version 1 for a small PSD");
  assert.equal(flat[5], 1);
}

async function checkGroups(): Promise<void> {
  const W = 24;
  const H = 18;
  const inner = group("Inner", [layer("Dot", 2, 2, 4, 4, { blend: "screen" })], { closed: true, opacity: 90 });
  const pass = group("Pass", [layer("Glow", 6, 6, 8, 5, { blend: "overlay", clipped: true })], { passThrough: true, blend: "normal" });
  const outer = group("Outer", [inner, pass, layer("Plain", 0, 0, 10, 10, { blend: "difference" })], { closed: false, blend: "multiply", hidden: true });
  const layers: PsdLayer[] = [layer("Base", 0, 0, W, H), outer];
  const back = await roundTrip(doc(W, H, layers));
  sameLayers(layers, back.layers);
  const g = back.layers[1];
  assert.equal(g.kind, "group");
  assert.equal(g.closed, false);
  assert.equal(g.children[0].closed, true);
  assert.equal(g.children[1].passThrough, true);
  // an empty group keeps its place
  const empty = group("Empty", []);
  const back2 = await roundTrip(doc(W, H, [empty, layer("Only", 1, 1, 3, 3)]));
  assert.equal(back2.layers[0].name, "Empty");
  assert.equal(back2.layers[0].children.length, 0);
}

async function checkNamesAndEdges(): Promise<void> {
  const W = 30;
  const H = 20;
  const layers: PsdLayer[] = [
    layer("Café 日本 🙂", -5, -3, 20, 10, { opacity: 77, fill: 13 }),
    layer("Empty", 7, 4, 0, 0),
    layer("Locked", 2, 2, 6, 6, { locked: true, blend: "color-dodge", opacity: 1 }),
    layer("Background", 0, 0, W, H),
  ];
  const back = await roundTrip(doc(W, H, layers));
  sameLayers(layers, back.layers);
  assert.equal(back.layers[0].name, "Café 日本 🙂");
  assert.equal(back.layers[0].left, -5);
  assert.equal(back.layers[0].top, -3);
  assert.equal(back.layers[1].width, 0);
  assert.equal(back.layers[1].left, 7);
  assert.equal(back.layers[1].top, 4);
}

async function checkComposite(): Promise<void> {
  const W = 16;
  const H = 12;
  const bottom = layer("Bottom", 0, 0, W, H, { opacity: 255 });
  const hidden = layer("Hidden red", 0, 0, W, H, { hidden: true });
  const top = layer("Top", 4, 3, 8, 6, { opacity: 128, blend: "multiply" });
  const layers = [top, hidden, bottom];
  // with no merged picture given, the writer builds one that ignores the hidden layer
  const bytes = writePsd(doc(W, H, layers));
  const back = await readPsd(bytes);
  assert.ok(back.composite, "a merged picture is written");
  const expect = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    expect[i * 4 + 3] = 255;
  }
  // at least one pixel of the top layer changed the bottom's colour
  const idx = (3 * W + 4) * 4;
  assert.notDeepEqual([...back.composite.subarray(idx, idx + 3)], [bottom.rgba[((3 * W + 4) - 0) * 4], bottom.rgba[((3 * W + 4) * 4) + 1], bottom.rgba[((3 * W + 4) * 4) + 2]]);
  // outside the top layer, the merged picture is the bottom layer
  const outside = (0 * W + 0) * 4;
  assert.deepEqual([...back.composite.subarray(outside, outside + 4)], [...bottom.rgba.subarray(0, 4)]);
  // a given merged picture is written as it is
  const given = picture(W, H, 9);
  const back2 = await readPsd(writePsd(doc(W, H, [bottom], { composite: given })));
  assert.ok(back2.composite);
  assert.ok(Buffer.from(back2.composite).equals(Buffer.from(given)), "given merged picture");
}

async function checkBigAndRle(): Promise<void> {
  const W = 300;
  const H = 200;
  // a row of a single colour, a row of noise and a picture with transparent holes
  const rgba = picture(W, H, 42);
  for (let i = 0; i < W * 4; i++) rgba[i] = 9;
  const layers = [layer("A", 0, 0, W, H, { rgba }), layer("B", 10, 10, 50, 50, { opacity: 3 })];
  const back = await roundTrip(doc(W, H, layers), true);
  assert.equal(back.big, true, "PSB");
  sameLayers(layers, back.layers);
  const psb = writePsd(doc(W, H, layers), { big: true });
  assert.equal(psb[5], 2, "version 2 for PSB");
  // a PSD with a side over 30000 is written as PSB by itself
  const wide = await roundTrip(doc(30001, 1, [layer("Strip", 0, 0, 30001, 1)]));
  assert.equal(wide.width, 30001);
  assert.equal(wide.big, true);
  // a PSD of the same picture (no PSB) reads back the same, with the alpha in the merged picture
  const small = await roundTrip(doc(W, H, layers));
  assert.equal(small.big, false);
  sameLayers(layers, small.layers);
}

async function checkBlendKeys(): Promise<void> {
  const modes: BlendMode[] = ["normal", "multiply", "screen", "overlay", "soft-light", "hue", "luminosity", "linear-dodge", "color-burn", "pin-light"];
  const layers = modes.map((m, i) => layer(`L${i}`, i, 0, 4, 4, { blend: m }));
  const back = await roundTrip(doc(20, 8, layers));
  sameLayers(layers, back.layers);
}

async function writeSamples(): Promise<void> {
  const dir = process.env.PSD_OUT;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const inner = group("Folder", [layer("Dot", 2, 2, 4, 4, { blend: "screen" })], { closed: true });
  const d = doc(200, 120, [layer("Top", 20, 10, 80, 60, { blend: "multiply", opacity: 180 }), inner, layer("Background", 0, 0, 200, 120)], { ppi: 300 });
  writeFileSync(join(dir, "write-flat-groups.psd"), writePsd(d));
  writeFileSync(join(dir, "write-large.psb"), writePsd(d, { big: true }));
}

async function main(): Promise<void> {
  const started = Date.now();
  await checkFlat();
  await checkGroups();
  await checkNamesAndEdges();
  await checkComposite();
  await checkBigAndRle();
  await checkBlendKeys();
  await writeSamples();
  const ms = Date.now() - started;
  console.log(`write.check: all checks passed in ${ms} ms`);
  assert.ok(ms < 5000, "checks should be fast");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
