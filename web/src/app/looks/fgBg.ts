// Photoshop's foreground and background squares at the foot of the toolbox (ToolboxSpec.fgBg): the
// foreground square over the background's, offset, a swap arrow at the top right (X swaps them) and
// the default squares at the bottom left (D puts back black over white). A click on a square opens
// the colour picker for it, and the picked colour is the foreground or background at once. The
// colours themselves are kept by raster/colors.ts, which tells this widget when they change.

import "./fgBg.css";
import { h } from "../dom.ts";
import { defaultColors, background, foreground, onColors, setBackground, setForeground, swapColors } from "../raster/colors.ts";
import { hexOf, rgbOf } from "@rodeo.build/raster/types";

const SWAP_ICON = `<svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true"><path d="M2.5 7.5h6.5M7 5 9 7.5 7 10M9.5 4.5H3M5 2 3 4.5 5 7" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const DEFAULT_ICON = `<svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><rect x="3" y="3" width="6" height="6" fill="#000000"/><rect x="0.5" y="0.5" width="6" height="6" fill="#ffffff" stroke="#000000" stroke-width="0.8"/></svg>`;

/** The foreground and background squares: a view of the colours the bitmap tools paint with. */
export function mountFgBg(): { readonly el: HTMLElement; readonly unmount: () => void } {
  const fg = h("button", { cls: "lk-fgbg-square lk-fgbg-fg", title: "Set foreground color", attrs: { type: "button", "aria-label": "Set foreground color" } });
  const bg = h("button", { cls: "lk-fgbg-square lk-fgbg-bg", title: "Set background color", attrs: { type: "button", "aria-label": "Set background color" } });
  const swap = h("button", { cls: "lk-fgbg-swap", title: "Switch Foreground and Background Colors (X)", html: SWAP_ICON, attrs: { type: "button", "aria-label": "Switch Foreground and Background Colors" } });
  const reset = h("button", { cls: "lk-fgbg-default", title: "Default Foreground and Background Colors (D)", html: DEFAULT_ICON, attrs: { type: "button", "aria-label": "Default Foreground and Background Colors" } });
  // the colour input is hidden: a click on a square opens it, and its picks go to the square's colour
  const picker = h("input", { cls: "lk-fgbg-picker", attrs: { type: "color", tabindex: "-1", "aria-hidden": "true" } });
  const el = h("div", { cls: "lk-fgbg" }, fg, bg, swap, reset, picker);

  let target: "fg" | "bg" = "fg";
  const open = (which: "fg" | "bg"): void => {
    target = which;
    picker.value = hexOf(which === "fg" ? foreground() : background());
    picker.click();
  };
  picker.addEventListener("input", () => {
    const c = rgbOf(picker.value);
    if (target === "fg") setForeground(c);
    else setBackground(c);
  });
  fg.addEventListener("click", () => open("fg"));
  bg.addEventListener("click", () => open("bg"));
  swap.addEventListener("click", swapColors);
  reset.addEventListener("click", defaultColors);

  // each square shows its colour as it stands
  const paint = (): void => {
    fg.style.background = hexOf(foreground());
    bg.style.background = hexOf(background());
  };
  paint();
  const off = onColors(paint);

  return {
    el,
    unmount: () => {
      off();
      el.remove();
    },
  };
}
