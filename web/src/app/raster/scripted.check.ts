// Node check of raster/scripted.ts: the pure parts of the picture tool's pixel work. Run from web/
// with `npx tsx src/app/raster/scripted.check.ts`; prints ok or FAIL per check and exits 1 on a failure.

import { PAINT_MODES } from "./paint/modes.ts";
import type { PaintMode } from "./paint/mode.ts";
import { ellipseMask, rectMask } from "@rodeo.build/raster/select/ops";
import {
  blendId,
  canvasToLayer,
  clearRaster,
  cropRaster,
  describeParams,
  fillRaster,
  gridLines,
  gridStep,
  layerPerCanvasPx,
  layerToCanvas,
  modeOpts,
  pickByName,
  settleValues,
  smoothPath,
  strokeRaster,
  strokeTool,
} from "./scripted.ts";
import type { Param } from "./run.ts";
import { newMask, newRaster, type Mask, type Raster } from "@rodeo.build/raster/types";

let failures = 0;

function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function mode(id: string): PaintMode {
  const m = PAINT_MODES.find((x) => x.id === id);
  if (!m) throw new Error(`no mode ${id}`);
  return m;
}

/** Pixel (x, y)'s RGBA in `r`. */
function px(r: Raster, x: number, y: number): number[] {
  const i = (y * r.width + x) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]];
}

const RED = { r: 200, g: 0, b: 0 };
const WHITE = { r: 255, g: 255, b: 255 };
const BLUE = { r: 0, g: 0, b: 255 };

check("smoothPath passes through its points", () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 10 },
    { x: 30, y: 0 },
  ];
  for (const closed of [false, true]) {
    const out = smoothPath(pts, closed);
    for (const p of pts) assert(out.some((q) => Math.abs(q.x - p.x) < 1e-9 && Math.abs(q.y - p.y) < 1e-9), `closed ${closed}: misses (${p.x}, ${p.y})`);
  }
  assert(smoothPath(pts, false).length > pts.length, "a curve has more points than it was given");
});

check("brush stroke colours the pixels along a line and leaves the corners clear", () => {
  const r = newRaster(200, 100);
  const m = mode("brush");
  const res = strokeRaster(r, [[{ x: 20, y: 50 }, { x: 180, y: 50 }]], { mode: m, opts: modeOpts(m, { size: 12, hardness: 100 }), fg: RED, bg: WHITE, mask: null });
  assert(res.refused === null && res.dirty !== null, "the stroke changed nothing");
  for (const x of [30, 100, 170]) {
    const p = px(r, x, 50);
    assert(p[3] === 255 && p[0] === 200 && p[1] === 0, `pixel (${x}, 50) is ${p}, not the red`);
  }
  for (const [x, y] of [[0, 0], [199, 99], [0, 99], [199, 0]]) assert(px(r, x, y)[3] === 0, `corner (${x}, ${y}) was painted`);
});

check("with a mask only the masked pixels change", () => {
  const r = newRaster(200, 100);
  const mask: Mask = newMask(200, 100);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) mask.data[y * 200 + x] = 255;
  const m = mode("brush");
  strokeRaster(r, [[{ x: 20, y: 50 }, { x: 180, y: 50 }]], { mode: m, opts: modeOpts(m, { size: 12, hardness: 100 }), fg: RED, bg: WHITE, mask });
  assert(px(r, 50, 50)[3] === 255, "the masked side was not painted");
  for (const x of [110, 150, 170]) assert(px(r, x, 50)[3] === 0, `unmasked pixel (${x}, 50) was painted`);
});

check("eraser clears the pixels along the line", () => {
  const r = fillRaster(newRaster(200, 100), null, BLUE, 1, "normal", false);
  const m = mode("eraser");
  strokeRaster(r, [[{ x: 20, y: 50 }, { x: 180, y: 50 }]], { mode: m, opts: modeOpts(m, { size: 20, hardness: 100 }), fg: RED, bg: WHITE, mask: null });
  assert(px(r, 100, 50)[3] === 0, `(100, 50) still has alpha ${px(r, 100, 50)[3]}`);
  assert(px(r, 5, 5)[3] === 255, "a pixel off the line was erased");
});

check("a click tool and a single-point path are one dab", () => {
  const r = newRaster(60, 60);
  const m = mode("brush");
  strokeRaster(r, [[{ x: 30, y: 30 }]], { mode: m, opts: modeOpts(m, { size: 8, hardness: 100 }), fg: RED, bg: WHITE, mask: null });
  assert(px(r, 30, 30)[3] === 255, "the dab did not paint its centre");
  assert(px(r, 5, 5)[3] === 0, "the dab painted far away");
});

check("fill with a rect selection fills exactly that rect", () => {
  const src = newRaster(200, 100);
  const rect = rectMask(200, 100, 50, 20, 120, 60);
  const out = fillRaster(src, rect, { r: 0x20, g: 0x50, b: 0xc0 }, 1, "normal", false);
  assert(px(out, 50, 20)[3] === 255 && px(out, 50, 20)[0] === 0x20 && px(out, 50, 20)[2] === 0xc0, "the rect's corner is not filled");
  assert(px(out, 119, 59)[3] === 255, "the rect's far corner is not filled");
  assert(px(out, 49, 20)[3] === 0, "a pixel left of the rect was filled");
  assert(px(out, 120, 20)[3] === 0, "a pixel right of the rect was filled");
  assert(px(out, 80, 60)[3] === 0, "a pixel under the rect was filled");
  assert(px(src, 50, 20)[3] === 0, "the source was changed");
});

check("fill at 60% opacity lays the colour part way", () => {
  const out = fillRaster(newRaster(4, 4), null, { r: 0, g: 0, b: 0 }, 0.6, "normal", false);
  assert(Math.abs(px(out, 1, 1)[3] - 153) <= 1, `alpha ${px(out, 1, 1)[3]}, not about 153`);
});

check("clear makes the masked pixels transparent and keeps the rest", () => {
  const src = fillRaster(newRaster(10, 10), null, WHITE, 1, "normal", false);
  const out = clearRaster(src, rectMask(10, 10, 0, 0, 5, 10));
  assert(px(out, 2, 2)[3] === 0, "a masked pixel kept its alpha");
  assert(px(out, 7, 2)[3] === 255, "an unmasked pixel lost its alpha");
});

check("canvas to layer maps an offset layer at the same scale", () => {
  const canvas = { box: { x0: -100, x1: 100, y0: -50, y1: 50 }, w: 400, h: 200 };
  const layer = { box: { x0: 0, x1: 50, y0: 0, y1: 25 }, w: 100, h: 50 };
  const p = canvasToLayer(canvas, layer, 200, 100);
  assert(Math.abs(p.x - 0) < 1e-9 && Math.abs(p.y - 50) < 1e-9, `got (${p.x}, ${p.y}), not (0, 50)`);
  const back = layerToCanvas(layer, canvas, 0, 50);
  assert(Math.abs(back.x - 200) < 1e-9 && Math.abs(back.y - 100) < 1e-9, `back to (${back.x}, ${back.y})`);
});

check("canvas to layer maps a scaled layer", () => {
  const canvas = { box: { x0: -100, x1: 100, y0: -50, y1: 50 }, w: 400, h: 200 };
  const layer = { box: { x0: -50, x1: 50, y0: -25, y1: 25 }, w: 50, h: 25 };
  const p = canvasToLayer(canvas, layer, 200, 100);
  assert(Math.abs(p.x - 25) < 1e-9 && Math.abs(p.y - 12.5) < 1e-9, `got (${p.x}, ${p.y}), not (25, 12.5)`);
  assert(Math.abs(layerPerCanvasPx(canvas, layer) - 0.25) < 1e-9, "a canvas pixel is a quarter of a scaled layer pixel");
});

check("settleValues clamps numbers, checks choices and refuses unknown ids", () => {
  const params: Param[] = [
    { kind: "slider", id: "hue", label: "Hue", min: -180, max: 180, value: 0 },
    { kind: "slider", id: "radius", label: "Radius", min: 0, max: 250, step: 0.5, value: 2 },
    { kind: "choice", id: "method", label: "Method", value: "a", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
    { kind: "check", id: "on", label: "On", value: false },
  ];
  const v = settleValues(params, { hue: 400, radius: 6.3, method: "b" });
  assert(v.hue === 180, `hue ${v.hue} not clamped`);
  assert(v.radius === 6.5, `radius ${v.radius} not rounded to 0.5`);
  assert(v.method === "b" && v.on === false, "choice or check wrong");
  let threw = "";
  try {
    settleValues(params, { nope: 1 });
  } catch (err) {
    threw = err instanceof Error ? err.message : String(err);
  }
  assert(threw.includes("hue") && threw.includes("radius"), `unknown id message lists the ids: "${threw}"`);
  let bad = "";
  try {
    settleValues(params, { method: "c" });
  } catch (err) {
    bad = err instanceof Error ? err.message : String(err);
  }
  assert(bad.includes("a, b"), `bad choice message: "${bad}"`);
});

check("a grouped setting takes only the parts given, the rest keep their values", () => {
  const params: Param[] = [{ kind: "custom", id: "hs", value: { group: "master", data: { master: { hue: 0, sat: 0 }, reds: { hue: 0 } } }, mount: () => () => {} }];
  const v = settleValues(params, { hs: { data: { master: { hue: 40 } } } });
  const hs = v.hs as { group: string; data: { master: { hue: number; sat: number }; reds: { hue: number } } };
  assert(hs.group === "master" && hs.data.master.hue === 40 && hs.data.master.sat === 0 && hs.data.reds.hue === 0, JSON.stringify(hs));
});

check("settleValues takes the remembered values when none are given", () => {
  const params: Param[] = [{ kind: "slider", id: "radius", label: "Radius", min: 0, max: 250, value: 2 }];
  assert(settleValues(params, {}, { radius: 9 }).radius === 9, "the remembered value was not used");
  assert(settleValues(params, { radius: 4 }, { radius: 9 }).radius === 4, "the given value did not win");
});

check("describeParams lists a choice's options and a slider's range", () => {
  const d = describeParams([
    { kind: "slider", id: "radius", label: "Radius", min: 0, max: 250, value: 2, unit: "px" },
    { kind: "choice", id: "method", label: "Method", value: "a", options: [{ id: "a", label: "A" }] },
  ]);
  assert(d[0].min === 0 && d[0].max === 250 && d[0].step === 1 && d[0].unit === "px", "slider range");
  assert(d[1].options?.[0].id === "a", "choice options");
});

check("pickByName finds by id or name and refuses ambiguity", () => {
  const items = [
    { id: "a1", name: "Figure" },
    { id: "b2", name: "Ink" },
    { id: "c3", name: "ink" },
  ];
  assert(pickByName(items, "a1", "layer").name === "Figure", "by id");
  assert(pickByName(items, "figure", "layer").id === "a1", "by name, without case");
  let msg = "";
  try {
    pickByName(items, "INK", "layer");
  } catch (err) {
    msg = err instanceof Error ? err.message : String(err);
  }
  assert(msg.includes("b2") && msg.includes("c3"), `ambiguous message: "${msg}"`);
});

check("blendId takes an id or a label", () => {
  assert(blendId("Multiply") === "multiply", "label");
  assert(blendId("color-burn") === "color-burn", "id");
  let threw = false;
  try {
    blendId("nope");
  } catch {
    threw = true;
  }
  assert(threw, "an unknown blend did not throw");
});

check("grid lines are 6 to 12 across the longer side, at a round step", () => {
  assert(gridStep(2400, 3600) === 500, `step for 2400 × 3600 is ${gridStep(2400, 3600)}`);
  assert(gridStep(1200, 800) === 100, `step for 1200 × 800 is ${gridStep(1200, 800)}`);
  const lines = gridLines(2400, 3600);
  assert(lines.length === 11, `${lines.length} lines, not 11`);
  assert(lines.every((l) => l.at % 500 === 0), "lines not at the step");
});

check("stroke tools exclude the ones that need an Alt-click source", () => {
  assert(strokeTool("brush").id === "brush", "brush");
  let threw = false;
  try {
    strokeTool("clone");
  } catch {
    threw = true;
  }
  assert(threw, "clone was allowed");
});

check("modeOpts takes each setting's first value and the overrides", () => {
  const m = mode("brush");
  const o = modeOpts(m, { size: 40 });
  assert(o.size === 40 && o.hardness === 0 && o.mode === "normal", JSON.stringify(o));
});

check("an ellipse mask covers its middle and not its corner", () => {
  const e = ellipseMask(40, 40, 0, 0, 40, 40, true);
  assert(e.data[20 * 40 + 20] === 255 && e.data[0] === 0, "ellipse coverage");
});

check("cropRaster keeps the rectangle's pixels and clamps to the raster", () => {
  const r = newRaster(4, 3);
  for (let i = 0; i < 4 * 3; i++) r.data.set([i, 0, 0, 255], i * 4);
  const c = cropRaster(r, { x: 1, y: 1, w: 2, h: 2 });
  assert(c.width === 2 && c.height === 2 && c.data.length === 16, "size");
  assert(c.data[0] === 5 && c.data[4] === 6 && c.data[8] === 9 && c.data[12] === 10, `pixels ${Array.from(c.data).filter((_, i) => i % 4 === 0)}`);
  const edge = cropRaster(r, { x: 3, y: 2, w: 5, h: 5 });
  assert(edge.width === 1 && edge.height === 1 && edge.data[0] === 11, "clamped to the raster");
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
