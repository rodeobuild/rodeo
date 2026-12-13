// Photoshop's Color palette (palette "psColor"): the foreground and background squares, a hue bar and
// a saturation and brightness square that set the foreground colour (Alt-drag sets the background),
// and RGB and hex boxes for typed values. The colours themselves are kept in raster/colors.ts.

import { h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import { background, foreground, setBackground, setForeground } from "../../../app/raster/colors.ts";
import { hexOf, rgbOf, type Rgb } from "../../../app/raster/types.ts";
import { live, sensed } from "./shared.ts";
import "./palettes.css";
import { capturePointer } from "../../../app/pointerCapture.ts";

/** A colour as hue (0–360), saturation and brightness (0–1). */
interface Hsv {
  h: number;
  s: number;
  v: number;
}

/** The colour a set of hue, saturation and brightness is. */
function rgbOfHsv({ h: hue, s, v }: Hsv): Rgb {
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

/** The hue, saturation and brightness of a colour. */
function hsvOf(c: Rgb): Hsv {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let hue = 0;
  if (d > 0) {
    if (max === r) hue = 60 * (((g - b) / d) % 6);
    else if (max === g) hue = 60 * ((b - r) / d + 2);
    else hue = 60 * ((r - g) / d + 4);
  }
  if (hue < 0) hue += 360;
  return { h: hue, s: max === 0 ? 0 : d / max, v: max };
}

/** Rodeo's colours, read when the palette draws and kept while the user drags. */
let hsv: Hsv = hsvOf(foreground());
/** The foreground's colour the picker last followed (a change from outside moves the picker to it). */
let lastFg = hexOf(foreground());

const SV_W = 256;
const SV_H = 150;
const HUE_W = 256;
const HUE_H = 14;

/** Shows the colours and the picker. */
export function colorPalette(): HTMLElement {
  const fgSq = h("div", { cls: "ps-col-sq ps-col-fg", attrs: { title: "Foreground Color" } });
  const bgSq = h("div", { cls: "ps-col-sq ps-col-bg", attrs: { title: "Background Color" } });
  const sv = h("canvas", { cls: "ps-col-sv", attrs: { width: String(SV_W), height: String(SV_H), title: "Saturation and Brightness" } });
  const hueBar = h("canvas", { cls: "ps-col-hue", attrs: { width: String(HUE_W), height: String(HUE_H), title: "Hue" } });
  const svMark = h("div", { cls: "ps-col-mark" });
  const hueMark = h("div", { cls: "ps-col-hue-mark" });
  const R = numberBox("R");
  const G = numberBox("G");
  const B = numberBox("B");
  const hex = h("input", { cls: "ps-col-hex", attrs: { type: "text", "aria-label": "Hex", maxlength: "7" } });

  const drawHue = (): void => {
    const ctx = hueBar.getContext("2d");
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, HUE_W, 0);
    for (let i = 0; i <= 6; i++) grad.addColorStop(i / 6, `hsl(${i * 60} 100% 50%)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, HUE_W, HUE_H);
  };
  const drawSv = (): void => {
    const ctx = sv.getContext("2d");
    if (!ctx) return;
    const base = rgbOfHsv({ h: hsv.h, s: 1, v: 1 });
    const white = ctx.createLinearGradient(0, 0, SV_W, 0);
    white.addColorStop(0, "#fff");
    white.addColorStop(1, `rgb(${base.r},${base.g},${base.b})`);
    ctx.fillStyle = white;
    ctx.fillRect(0, 0, SV_W, SV_H);
    const black = ctx.createLinearGradient(0, 0, 0, SV_H);
    black.addColorStop(0, "rgba(0,0,0,0)");
    black.addColorStop(1, "#000");
    ctx.fillStyle = black;
    ctx.fillRect(0, 0, SV_W, SV_H);
  };

  const draw = (): void => {
    const fg = foreground();
    const bg = background();
    // an outside change of the foreground (a swatch, the eyedropper) moves the picker to it
    if (hexOf(fg) !== lastFg) {
      lastFg = hexOf(fg);
      hsv = hsvOf(fg);
    }
    fgSq.style.background = hexOf(fg);
    bgSq.style.background = hexOf(bg);
    // the marker's centre runs from 4 px in from each edge, so it stays inside the square
    svMark.style.left = `calc(${hsv.s} * (100% - 8px) + 4px)`;
    svMark.style.top = `calc(${1 - hsv.v} * (100% - 8px) + 4px)`;
    // the marker stays inside the bar: its centre runs from half its width to the bar's far end less half its width
    hueMark.style.left = `calc(${hsv.h / 360} * (100% - 4px) + 2px)`;
    drawSv();
    R.input.value = String(fg.r);
    G.input.value = String(fg.g);
    B.input.value = String(fg.b);
    if (document.activeElement !== hex) hex.value = hexOf(fg);
  };

  /** Sets the picked colour: the foreground, or the background when Alt was held. */
  const pick = (c: Rgb, alt: boolean): void => {
    if (alt) setBackground(c);
    else {
      lastFg = hexOf(c);
      setForeground(c);
    }
  };

  /** Pointer drags over a square or bar: `onAt` gets the pointer's place in it (0–1 each way) and whether Alt was held. */
  const dragOver = (el: HTMLCanvasElement, onAt: (x: number, y: number, alt: boolean) => void): void => {
    el.addEventListener("pointerdown", (down) => {
      capturePointer(el, down.pointerId);
      const alt = down.altKey;
      const at = (ev: PointerEvent): void => {
        const r = el.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
        const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
        onAt(x, y, alt);
      };
      at(down);
      const move = (ev: PointerEvent): void => at(ev);
      const up = (): void => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    });
  };

  dragOver(sv, (x, y, alt) => {
    hsv = { h: hsv.h, s: x, v: 1 - y };
    pick(rgbOfHsv(hsv), alt);
  });
  dragOver(hueBar, (x, _y, alt) => {
    hsv = { h: x * 360, s: hsv.s, v: hsv.v };
    pick(rgbOfHsv(hsv), alt);
  });

  const setFromBox = (): void => {
    const c = { r: Number(R.input.value), g: Number(G.input.value), b: Number(B.input.value) };
    const ok = [c.r, c.g, c.b].every((v) => Number.isFinite(v) && v >= 0 && v <= 255);
    if (!ok) return draw();
    hsv = hsvOf(c);
    pick(c, false);
  };
  for (const box of [R, G, B]) box.input.addEventListener("change", setFromBox);
  hex.addEventListener("change", () => {
    const m = /^#?[0-9a-f]{6}$/i.test(hex.value.trim()) ? rgbOf(hex.value) : null;
    if (!m) return draw();
    hsv = hsvOf(m);
    pick(m, false);
  });
  hex.addEventListener("keydown", (e) => {
    if (e.key === "Enter") hex.blur();
  });

  const stage = h("div", { cls: "ps-col-stage" }, sv, svMark);
  const hueStage = h("div", { cls: "ps-col-hue-stage" }, hueBar, hueMark);
  const root = h(
    "div",
    { cls: "ps-col" },
    h("div", { cls: "ps-col-top" }, h("div", { cls: "ps-col-pair" }, bgSq, fgSq)),
    stage,
    hueStage,
    h("div", { cls: "ps-col-boxes" }, h("label", { cls: "ps-col-box" }, R.label, R.input), h("label", { cls: "ps-col-box" }, G.label, G.input), h("label", { cls: "ps-col-box" }, B.label, B.input)),
    h("label", { cls: "ps-col-hexrow" }, h("span", { text: "#" }), hex),
  );
  drawHue();
  live(["session", "selection", "layer", "display"], draw);
  return root;
}

/** A small numeric box with its letter in front. */
function numberBox(letter: string): { label: HTMLElement; input: HTMLInputElement } {
  const input = h("input", { cls: "ps-col-num", attrs: { type: "text", inputmode: "numeric", "aria-label": letter } });
  return { label: h("span", { cls: "ps-col-letter", text: letter }), input };
}

registerPalette({
  id: "psColor",
  title: "Color",
  side: "right",
  hidden: true,
  body: sensed(colorPalette()),
});
