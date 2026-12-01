// Photoshop's Info panel (palette "psInfo", F8). Two columns: the colour under the pointer as R G B
// (left) and as C M Y K (right); then X and Y of the pointer in the canvas picture's pixels, and W and
// H of the pixel selection; then one line per colour sampler (Color Sampler Tool) with its reading.
// It follows the pointer over the drawing with any tool and updates as the pixels change.

import { h } from "../../../app/dom.ts";
import { appContext, registerPalette } from "../../../app/ext.ts";
import { onPixelSelection, pixelSelection } from "../../../app/raster/selection.ts";
import { canvasObject, gridOf, onSampleOptions, readingAt, sampleOptions, samplersOn } from "../../../app/raster/measure/samplerData.ts";
import { rgbToCmyk } from "../../../app/raster/measure/samplerMath.ts";
import { maskBounds } from "../../../app/raster/types.ts";
import type { Pt } from "../../../core/index.ts";
import { toPixel } from "../../../app/raster/pixels.ts";
import { live, sensed } from "./shared.ts";
import "./info.css";

/** A readout's text element, kept so an update only changes its words. */
function value(): HTMLElement {
  return h("span", { cls: "ps-info-v", text: "–" });
}

/** One label and value, as "R:" then its number. */
function row(label: string, cls = ""): { el: HTMLElement; v: HTMLElement } {
  const v = value();
  const el = h("div", { cls: `ps-info-row ${cls}`.trim() }, h("span", { cls: "ps-info-k", text: label }), v);
  return { el, v };
}

/** The Info panel's body, kept live. */
export function infoPanel(): HTMLElement {
  const r = row("R:");
  const g = row("G:");
  const b = row("B:");
  const c = row("C:");
  const m = row("M:");
  const y = row("Y:");
  const k = row("K:");
  const x = row("X:");
  const yy = row("Y:");
  const w = row("W:");
  const hh = row("H:");
  const samplers = h("div", { cls: "ps-info-samplers" });
  let sampleRows: { label: HTMLElement; v: HTMLElement[] }[] = [];

  /** The pointer over the drawing in drawing points, or null when it is off the drawing. */
  let pointer: Pt | null = null;
  let token = 0;
  let queued = false;
  let listening: HTMLCanvasElement | null = null;

  /** Writes the readings for the pointer and the samplers, as the latest request. */
  const update = (): void => {
    const mine = ++token;
    void (async () => {
      const rgb = pointer ? await readingAt(pointer, "all", "point") : null;
      if (mine !== token) return;
      r.v.textContent = rgb ? String(rgb.r) : "–";
      g.v.textContent = rgb ? String(rgb.g) : "–";
      b.v.textContent = rgb ? String(rgb.b) : "–";
      const cmyk = rgb ? rgbToCmyk(rgb) : null;
      c.v.textContent = cmyk ? `${cmyk.c}%` : "–";
      m.v.textContent = cmyk ? `${cmyk.m}%` : "–";
      y.v.textContent = cmyk ? `${cmyk.y}%` : "–";
      k.v.textContent = cmyk ? `${cmyk.k}%` : "–";

      const canvas = canvasObject();
      const grid = canvas ? await gridOf(canvas) : null;
      if (mine !== token) return;
      if (pointer && grid) {
        const at = toPixel(grid.box, grid.w, grid.h, pointer);
        x.v.textContent = String(Math.floor(at.x));
        yy.v.textContent = String(Math.floor(at.y));
      } else {
        x.v.textContent = "–";
        yy.v.textContent = "–";
      }

      const sel = pixelSelection();
      const bounds = sel ? maskBounds(sel.mask) : null;
      w.v.textContent = bounds ? String(bounds.w) : "";
      hh.v.textContent = bounds ? String(bounds.h) : "";

      const list = samplersOn(canvas);
      if (sampleRows.length !== list.length) {
        samplers.replaceChildren();
        sampleRows = list.map((_, i) => {
          const label = h("span", { cls: "ps-info-k", text: `#${i + 1} R:` });
          const vals = [value(), value(), value()];
          const el = h("div", { cls: "ps-info-row ps-info-sampler" }, label, vals[0], h("span", { cls: "ps-info-k", text: "G:" }), vals[1], h("span", { cls: "ps-info-k", text: "B:" }), vals[2]);
          samplers.append(el);
          return { label, v: vals };
        });
      }
      const readings = await Promise.all(list.map((p) => readingAt(p, sampleOptions.layers, sampleOptions.size)));
      if (mine !== token) return;
      readings.forEach((rgbOf, i) => {
        const row = sampleRows[i];
        if (!row) return;
        row.v[0].textContent = rgbOf ? String(rgbOf.r) : "–";
        row.v[1].textContent = rgbOf ? String(rgbOf.g) : "–";
        row.v[2].textContent = rgbOf ? String(rgbOf.b) : "–";
      });
    })();
  };

  /** Runs `update` once per frame however many pointer moves came in. */
  const queue = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      update();
    });
  };

  /** Follows the pointer over the drawing canvas, once the editor is up. */
  const listen = (): void => {
    if (listening) return;
    const ctx = appContext();
    if (!ctx) return;
    listening = ctx.canvas;
    ctx.canvas.addEventListener("pointermove", (e) => {
      const rect = ctx.canvas.getBoundingClientRect();
      pointer = ctx.view.toWorld(e.clientX - rect.left, e.clientY - rect.top);
      queue();
    });
    ctx.canvas.addEventListener("pointerleave", () => {
      pointer = null;
      queue();
    });
  };

  live(["session", "selection", "layer"], () => {
    listen();
    queue();
  });
  onSampleOptions(queue);
  onPixelSelection(queue);

  return h(
    "div",
    { cls: "ps-info" },
    h("div", { cls: "ps-info-cols" }, h("div", { cls: "ps-info-col" }, r.el, g.el, b.el), h("div", { cls: "ps-info-col" }, c.el, m.el, y.el, k.el)),
    h("div", { cls: "ps-info-block" }, x.el, yy.el),
    h("div", { cls: "ps-info-block" }, w.el, hh.el),
    samplers,
  );
}

registerPalette({
  id: "psInfo",
  title: "Info",
  side: "right",
  hidden: true,
  body: sensed(infoPanel()),
});
