// Photoshop's Swatches palette (palette "psSwatches"): a row of recently used colours, then a grid of
// greys and hues in rows of lightness. A click sets the foreground colour, Alt-click the background.

import { h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import { setBackground, setForeground } from "../../../app/raster/colors.ts";
import { hexOf, rgbOf, type Rgb } from "../../../app/raster/types.ts";
import "./palettes.css";
import { sensed } from "./shared.ts";

const RECENT_KEY = "openvwx.raster.recentColors";
const RECENT_MAX = 12;
const GREYS = 12;
const HUES = 12;
/** The lightness of each row of hues, top to bottom. */
const LIGHTNESS = [0.92, 0.8, 0.66, 0.5, 0.4, 0.3, 0.2, 0.12, 0.05];

/** The grid's colours in order: greys first, then one row per lightness of the hues. */
export function swatchColors(): Rgb[] {
  const out: Rgb[] = [];
  for (let i = 0; i < GREYS; i++) {
    const v = Math.round((255 * i) / (GREYS - 1));
    out.push({ r: v, g: v, b: v });
  }
  for (const l of LIGHTNESS) {
    for (let i = 0; i < HUES; i++) out.push(hslToRgb((i * 360) / HUES, 1, l));
  }
  return out;
}

/** The colour of a hue (degrees), saturation and lightness (0–1), as CSS HSL has them. */
function hslToRgb(hue: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

/** The recently used colours, newest first, as Rodeo keeps them in this browser. */
function loadRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

let recent = loadRecent();

/** Puts a colour at the front of the recent row. */
function remember(hex: string): void {
  recent = [hex, ...recent.filter((v) => v !== hex)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // kept for this session only
  }
}

/** Shows the swatches; redraws the recent row when a colour is used. */
export function swatchesPalette(): HTMLElement {
  const recentRow = h("div", { cls: "ps-sw-recent" });
  const grid = h("div", { cls: "ps-sw-grid" });
  const use = (c: Rgb, alt: boolean): void => {
    if (alt) setBackground(c);
    else setForeground(c);
    remember(hexOf(c));
    drawRecent();
  };
  const cells = swatchColors().map((c) => {
    const hex = hexOf(c);
    const cell = h("button", { cls: "ps-sw", attrs: { type: "button", title: hex, "aria-label": hex, "data-hex": hex } });
    cell.style.background = hex;
    cell.addEventListener("click", (e) => use(c, e.altKey));
    return cell;
  });
  grid.append(...cells);
  const drawRecent = (): void => {
    recentRow.replaceChildren(
      ...recent.map((hex) => {
        const cell = h("button", { cls: "ps-sw", attrs: { type: "button", title: hex, "aria-label": hex } });
        cell.style.background = hex;
        cell.addEventListener("click", (e) => use(rgbOf(hex), e.altKey));
        return cell;
      }),
    );
  };
  const root = h("div", { cls: "ps-sw-pal" }, recentRow, grid);
  drawRecent();
  return root;
}

registerPalette({
  id: "psSwatches",
  title: "Swatches",
  side: "right",
  hidden: true,
  body: sensed(swatchesPalette()),
});
