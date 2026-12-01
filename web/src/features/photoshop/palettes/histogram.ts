// Photoshop's Histogram palette (palette "psHistogram"): how many pixels of the target picture have each
// level, for the whole picture, the Red, Green or Blue channel, or the Luminosity. The count is drawn as
// bars against the largest count; transparent pixels are left out. Updates when the picture changes.

import { h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import type { Raster } from "../../../app/raster/types.ts";
import { live, targetRaster, sensed } from "./shared.ts";
import "./palettes.css";

const W = 256;
const H = 110;

/** The channels the Channel drop-down lists. */
const CHANNELS = [
  { id: "rgb", label: "RGB" },
  { id: "red", label: "Red" },
  { id: "green", label: "Green" },
  { id: "blue", label: "Blue" },
  { id: "luminosity", label: "Luminosity" },
] as const;

type ChannelId = (typeof CHANNELS)[number]["id"];

/** How many pixels of each level (0–255) a picture has in one channel. Fully transparent pixels are not counted. */
export function histogramOf(r: Raster, channel: ChannelId): number[] {
  const bins = new Array<number>(256).fill(0);
  const d = r.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    if (channel === "rgb") {
      bins[d[i]]++;
      bins[d[i + 1]]++;
      bins[d[i + 2]]++;
    } else if (channel === "red") bins[d[i]]++;
    else if (channel === "green") bins[d[i + 1]]++;
    else if (channel === "blue") bins[d[i + 2]]++;
    else bins[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
  }
  return bins;
}

/** Shows the histogram of the target picture. */
export function histogramPalette(): HTMLElement {
  const select = h("select", { cls: "ps-hg-select", attrs: { "aria-label": "Channel" } });
  for (const c of CHANNELS) select.append(h("option", { text: c.label, attrs: { value: c.id } }));
  const canvas = h("canvas", { cls: "ps-hg-canvas", attrs: { width: String(W), height: String(H), "aria-label": "Histogram" } });
  let picture: Raster | null = null;
  let token = 0;

  const paint = (): void => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    if (!picture) return;
    const bins = histogramOf(picture, select.value as ChannelId);
    const top = Math.max(1, ...bins);
    ctx.fillStyle = getComputedStyle(canvas).color || "#888";
    for (let i = 0; i < 256; i++) {
      const bar = (bins[i] / top) * H;
      if (bar > 0) ctx.fillRect(i, H - bar, 1, bar);
    }
  };

  select.addEventListener("change", paint);
  const draw = (): void => {
    const mine = ++token;
    void targetRaster().then((t) => {
      if (mine !== token) return;
      picture = t?.raster ?? null;
      paint();
    });
    paint();
  };
  live(["session", "selection", "layer"], draw);
  return h("div", { cls: "ps-hg" }, h("div", { cls: "ps-hg-top" }, select), canvas);
}

registerPalette({
  id: "psHistogram",
  title: "Histogram",
  side: "right",
  hidden: true,
  body: sensed(histogramPalette()),
});
