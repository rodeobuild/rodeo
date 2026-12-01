// The picture tool's view: the canvas as shown (its visible layers over white), or one layer alone
// over a checkerboard, on the canvas's own pixel grid either way, so the grid's numbers are always
// canvas pixels. `rect` zooms to part of the canvas. A pixel selection shows as the rest dimmed, so
// an agent can see what a cut-out took before it copies or clears it.

import { layerOf, visibleImages } from "../../../app/raster/layerOps.ts";
import { flattenLayers, type Grid } from "../../../app/raster/imageMath.ts";
import { resampleRaster } from "../../../app/raster/resample.ts";
import { gridStep } from "../../../app/raster/scripted.ts";
import { sampleOnGrid } from "../../../app/raster/select/ops.ts";
import { pixelSelection } from "../../../app/raster/selection.ts";
import { newRaster, type Raster } from "../../../app/raster/types.ts";
import type { Picture } from "../look.ts";
import type { ToolOutput } from "../tools.ts";
import { canvasOf, gridOf, layerArg, layerName, open, optNum, rect4, type Args } from "./common.ts";

/** One layer alone on the canvas grid, clear around it (flattenLayers' placing, without the white). */
function layerOnCanvas(canvas: Grid, layer: { box: Grid["box"]; raster: Raster }): Raster {
  const dst = newRaster(canvas.w, canvas.h);
  const dx = canvas.w / (canvas.box.x1 - canvas.box.x0);
  const dy = canvas.h / (canvas.box.y1 - canvas.box.y0);
  const w = Math.max(1, Math.round((layer.box.x1 - layer.box.x0) * dx));
  const h = Math.max(1, Math.round((layer.box.y1 - layer.box.y0) * dy));
  const src = resampleRaster(layer.raster, w, h, "automatic");
  const ox = Math.round((layer.box.x0 - canvas.box.x0) * dx);
  const oy = Math.round((canvas.box.y1 - layer.box.y1) * dy);
  for (let y = Math.max(0, oy); y < Math.min(canvas.h, oy + h); y++) {
    const s = ((y - oy) * w + Math.max(0, ox) - ox) * 4;
    const d = (y * canvas.w + Math.max(0, ox)) * 4;
    const n = (Math.min(canvas.w, ox + w) - Math.max(0, ox)) * 4;
    if (n > 0) dst.data.set(src.data.subarray(s, s + n), d);
  }
  return dst;
}

/** The grid lines across canvas px x0..x1, y0..y1 every `step` px, at whole multiples of it. */
function linesIn(x0: number, y0: number, x1: number, y1: number, step: number): { axis: "x" | "y"; at: number }[] {
  const out: { axis: "x" | "y"; at: number }[] = [];
  for (let v = Math.ceil((x0 + 1) / step) * step; v < x1; v += step) out.push({ axis: "x", at: v });
  for (let v = Math.ceil((y0 + 1) / step) * step; v < y1; v += step) out.push({ axis: "y", at: v });
  return out;
}

function checkerboard(g: CanvasRenderingContext2D, W: number, H: number): void {
  const s = 12;
  for (let y = 0; y < H; y += s) {
    for (let x = 0; x < W; x += s) {
      g.fillStyle = ((x / s + y / s) & 1) === 0 ? "#ffffff" : "#d9d9d9";
      g.fillRect(x, y, s, s);
    }
  }
}

/** The view action: a JPEG of the canvas (or of one layer alone), with canvas-px grid lines. */
export async function viewOf(a: Args): Promise<ToolOutput> {
  open();
  const max = Math.min(4096, Math.max(64, Math.round(optNum(a.max) ?? 1024)));
  const grid = a.grid !== false;
  const c = await canvasOf();
  const cg = gridOf(c);
  let raster: Raster;
  let what: string;
  const alone = a.layer !== undefined && a.layer !== null && a.layer !== "";
  if (alone) {
    const obj = layerArg(a.layer);
    raster = layerOnCanvas(cg, await layerOf(obj));
    what = `layer ${layerName(obj)} alone (checkerboard = clear)`;
  } else {
    raster = flattenLayers(cg, await Promise.all(visibleImages().map(layerOf)));
    what = "canvas";
  }
  // the part shown, in canvas px
  let [x0, y0, x1, y1] = a.rect === undefined ? [0, 0, c.width, c.height] : rect4(a.rect);
  x0 = Math.max(0, Math.floor(x0));
  y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(c.width, Math.ceil(x1));
  y1 = Math.min(c.height, Math.ceil(y1));
  if (x1 - x0 < 1 || y1 - y0 < 1) throw new Error(`rect is outside the canvas (0, 0 to ${c.width}, ${c.height})`);
  const w = x1 - x0;
  const h = y1 - y0;
  const k = Math.min(max / Math.max(w, h), a.rect === undefined ? 1 : 8);
  const W = Math.max(1, Math.round(w * k));
  const H = Math.max(1, Math.round(h * k));

  const src = document.createElement("canvas");
  src.width = c.width;
  src.height = c.height;
  src.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(raster.data), c.width, c.height), 0, 0);
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const g = out.getContext("2d")!;
  if (alone) checkerboard(g, W, H);
  else {
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, W, H);
  }
  g.imageSmoothingEnabled = k < 1;
  g.imageSmoothingQuality = "high";
  g.drawImage(src, x0, y0, w, h, 0, 0, W, H);

  // the selection: what lies outside it dimmed
  const sel = a.selection === false ? null : pixelSelection();
  if (sel) {
    const m = sampleOnGrid(sel, cg.box, c.width, c.height);
    const shade = new ImageData(c.width, c.height);
    for (let p = 0; p < m.data.length; p++) {
      shade.data[p * 4] = 20;
      shade.data[p * 4 + 1] = 30;
      shade.data[p * 4 + 2] = 70;
      shade.data[p * 4 + 3] = Math.round((255 - m.data[p]) * 0.62);
    }
    const sc = document.createElement("canvas");
    sc.width = c.width;
    sc.height = c.height;
    sc.getContext("2d")!.putImageData(shade, 0, 0);
    g.drawImage(sc, x0, y0, w, h, 0, 0, W, H);
  }

  const step = Math.max(10, gridStep(w, h) / (a.rect === undefined ? 1 : w <= 300 && h <= 300 ? 4 : 2));
  if (grid) {
    g.font = "11px sans-serif";
    g.textBaseline = "top";
    g.lineWidth = 1;
    for (const line of linesIn(x0, y0, x1, y1, step)) {
      const at = line.axis === "x" ? Math.round((line.at - x0) * k) + 0.5 : Math.round((line.at - y0) * k) + 0.5;
      g.strokeStyle = "rgba(0, 150, 220, 0.6)";
      g.beginPath();
      if (line.axis === "x") {
        g.moveTo(at, 0);
        g.lineTo(at, H);
      } else {
        g.moveTo(0, at);
        g.lineTo(W, at);
      }
      g.stroke();
      const label = String(line.at);
      const tx = line.axis === "x" ? at + 2 : 2;
      const ty = line.axis === "x" ? 2 : at + 2;
      g.fillStyle = "rgba(255, 255, 255, 0.85)";
      g.fillRect(tx - 1, ty - 1, g.measureText(label).width + 2, 13);
      g.fillStyle = "rgba(0, 90, 150, 0.95)";
      g.fillText(label, tx, ty);
    }
  }
  const part = a.rect === undefined ? `${c.width} × ${c.height} px` : `from ${x0}, ${y0} to ${x1}, ${y1} (of ${c.width} × ${c.height} px)`;
  const caption =
    `${what} ${part} shown at ${W} × ${H} px${grid ? `, grid lines every ${step} canvas px` : ""}${sel ? "; outside the pixel selection is dimmed" : ""}. ` +
    "Coordinates are canvas pixels, x right, y down.";
  const picture: Picture = { url: out.toDataURL("image/jpeg", 0.9), width: W, height: H, caption };
  return { text: caption, images: [picture] };
}
