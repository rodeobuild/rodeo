// Photoshop's Adjustments palette (palette "psAdjustments"): a grid of icon buttons, one for each common
// Adjustments command (Brightness/Contrast… to Selective Color…). Each button runs its command from
// Modify › Bitmap › Adjustments, so its dialog, preview and undo are the menu's own. Buttons are off
// when the command is (no picture selected, for one).

import { h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import type { Row } from "../../../app/menu.ts";
import { live, adjustmentRows, sensed } from "./shared.ts";
import "./palettes.css";

/** The adjustments this palette shows, in Photoshop's order, by their menu labels. */
const SHOWN = [
  "Brightness/Contrast…",
  "Levels…",
  "Curves…",
  "Exposure…",
  "Vibrance…",
  "Hue/Saturation…",
  "Color Balance…",
  "Black & White…",
  "Photo Filter…",
  "Channel Mixer…",
  "Invert",
  "Posterize…",
  "Threshold…",
  "Gradient Map…",
  "Selective Color…",
] as const;

/** A line icon per adjustment: 16px, stroke currentColor, drawn for this palette. */
const ICONS: Record<(typeof SHOWN)[number], string> = {
  "Brightness/Contrast…": '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  "Levels…": '<path d="M2.5 13.5v-9M8 13.5V2.5M13.5 13.5v-6"/><path d="M1.5 13.5h13"/>',
  "Curves…": '<path d="M2.5 13.5h11v-11"/><path d="M2.5 13.5C6 13 6.5 8 13.5 2.5" stroke-width="1.6"/>',
  "Exposure…": '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor"/>',
  "Vibrance…": '<path d="M2 4.5l6 9 6-9"/><path d="M5 4.5h6"/>',
  "Hue/Saturation…": '<circle cx="6" cy="6.2" r="3.9"/><circle cx="10" cy="6.2" r="3.9"/><circle cx="8" cy="9.6" r="3.9"/>',
  "Color Balance…": '<path d="M2.5 4.5h11M2.5 11.5h11"/><circle cx="6" cy="4.5" r="1.6" fill="currentColor"/><circle cx="10.5" cy="11.5" r="1.6" fill="currentColor"/>',
  "Black & White…": '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/>',
  "Photo Filter…": '<path d="M4.5 2.5h7l1 5.5-4.5 5.5L3.5 8z"/><circle cx="8" cy="7.2" r="1.2" fill="currentColor"/>',
  "Channel Mixer…": '<path d="M2.5 4h4l3 8h4M2.5 12h4l3-8h4"/>',
  Invert: '<rect x="2.5" y="2.5" width="11" height="11" rx="1"/><path d="M8 2.5v11" /><path d="M8 2.5h5.5v11H8z" fill="currentColor"/>',
  "Posterize…": '<path d="M2 12.5h3v-2.5h3V7h3V3.5h3"/>',
  "Threshold…": '<path d="M2 12.5h4v-9h4v9h4"/>',
  "Gradient Map…": '<rect x="2.5" y="5" width="11" height="6" rx="1"/><path d="M5 5v6M8.5 5v6M11.5 5v6" opacity=".6"/>',
  "Selective Color…": '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5v11M2.5 8h11"/>',
};

/** The menu row of each shown adjustment, found in Modify › Bitmap › Adjustments. */
function rowsByLabel(): Map<string, Exclude<Row, "-">> {
  const out = new Map<string, Exclude<Row, "-">>();
  for (const r of adjustmentRows()) if (r !== "-") out.set(r.label, r);
  return out;
}

/** Shows the grid of adjustment buttons. */
export function adjustmentsPalette(): HTMLElement {
  const buttons = SHOWN.map((label) => {
    const btn = h("button", {
      cls: "ps-adj-btn",
      html: `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[label]}</svg>`,
      attrs: { type: "button", title: label.replace(/…$/, ""), "aria-label": label, "data-label": label },
    });
    btn.addEventListener("click", () => {
      const row = rowsByLabel().get(label);
      if (row?.run && (row.enabled?.() ?? true)) row.run();
    });
    return btn;
  });
  const grid = h("div", { cls: "ps-adj-grid" }, ...buttons);
  const draw = (): void => {
    const rows = rowsByLabel();
    for (const btn of buttons) {
      const row = rows.get(btn.dataset.label ?? "");
      btn.disabled = !row || row.enabled?.() === false;
    }
  };
  live(["session", "selection", "layer"], draw);
  return h("div", { cls: "ps-adj" }, grid);
}

registerPalette({
  id: "psAdjustments",
  title: "Adjustments",
  side: "right",
  hidden: true,
  body: sensed(adjustmentsPalette()),
});
