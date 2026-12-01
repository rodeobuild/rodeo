// Photoshop's Channels palette (palette "psChannels"): RGB, Red, Green and Blue rows with a thumbnail of
// the target picture each, then the saved selections (Select › Save Selection…). A click on a channel
// only highlights it; a click on a saved selection loads it as the pixel selection.

import { h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import { savedSelection, savedSelectionNames, onSavedSelections } from "../../../app/raster/select/saved.ts";
import { setPixelSelection } from "../../../app/raster/selection.ts";
import type { Raster } from "../../../app/raster/types.ts";
import { live, targetRaster, sensed } from "./shared.ts";
import "./palettes.css";

const CHANNELS = ["RGB", "Red", "Green", "Blue"] as const;
const THUMB_W = 40;
const THUMB_H = 30;

/** Which channel row is highlighted (only its own look changes: the picture is not altered). */
let active = 0;

/**
 * A small picture of one channel: the RGB picture (channel 0) or the channel's value as grey. Sampled
 * from the picture, so it costs the same however large the picture is.
 */
export function channelThumb(r: Raster, channel: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  canvas.className = "ps-ch-thumb";
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const out = ctx.createImageData(THUMB_W, THUMB_H);
  for (let y = 0; y < THUMB_H; y++) {
    const sy = Math.min(r.height - 1, Math.floor(((y + 0.5) * r.height) / THUMB_H));
    for (let x = 0; x < THUMB_W; x++) {
      const sx = Math.min(r.width - 1, Math.floor(((x + 0.5) * r.width) / THUMB_W));
      const si = (sy * r.width + sx) * 4;
      const o = (y * THUMB_W + x) * 4;
      if (channel === 0) {
        out.data[o] = r.data[si];
        out.data[o + 1] = r.data[si + 1];
        out.data[o + 2] = r.data[si + 2];
      } else {
        const v = r.data[si + channel - 1];
        out.data[o] = v;
        out.data[o + 1] = v;
        out.data[o + 2] = v;
      }
      out.data[o + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/** Shows the channels and the saved selections. */
export function channelsPalette(): HTMLElement {
  const rows = h("div", { cls: "ps-ch-rows" });
  const saved = h("div", { cls: "ps-ch-saved", attrs: { role: "listbox", "aria-label": "Saved Selections" } });
  let picture: Raster | null = null;
  let drawn = 0;

  const drawChannels = (): void => {
    rows.replaceChildren(
      ...CHANNELS.map((name, i) => {
        const thumb = picture ? channelThumb(picture, i) : h("span", { cls: "ps-ch-thumb is-empty" });
        const row = h("button", { cls: `ps-ch-row${i === active ? " is-active" : ""}`, attrs: { type: "button", title: name } }, thumb, h("span", { cls: "ps-ch-name", text: name }));
        row.addEventListener("click", () => {
          active = i;
          drawChannels();
        });
        return row;
      }),
    );
  };

  const drawSaved = (): void => {
    saved.replaceChildren(
      ...savedSelectionNames().map((name) => {
        const row = h("button", { cls: "ps-ch-row", text: name, attrs: { type: "button", title: name } });
        row.addEventListener("click", () => {
          const sel = savedSelection(name);
          if (sel) setPixelSelection(sel);
        });
        return row;
      }),
    );
  };

  const draw = (): void => {
    drawSaved();
    const token = ++drawn;
    void targetRaster().then((t) => {
      if (token !== drawn) return;
      picture = t?.raster ?? null;
      drawChannels();
    });
    drawChannels();
  };

  onSavedSelections(drawSaved);
  live(["session", "selection", "layer"], draw);
  return h("div", { cls: "ps-ch" }, rows, saved);
}

registerPalette({
  id: "psChannels",
  title: "Channels",
  side: "right",
  hidden: true,
  body: sensed(channelsPalette()),
});
