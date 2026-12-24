// Small form controls for the image and layer dialogs (Image Size…, Canvas Size…, Trim…, Layer
// Properties…): a labelled number box, a check box, a drop-down and a 3×3 anchor grid, built with
// the menu dialog's own classes so they look like run.ts's dialogs.

import { ownLayout } from "../ownLayout.ts";
import { h } from "../dom.ts";
// the bitmap dialogs' width and fields, shared with the adjustments and filters (run.ts)
import "./run.css";

/** A labelled row holding `control`. */
export function fieldRow(label: string, control: HTMLElement): HTMLElement {
  return h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), control);
}

/** A number box, shown with `decimals` places. */
export function numberBox(value: number, label: string, decimals = 0): HTMLInputElement {
  const box = h("input", { cls: "menu-dialog-input", attrs: { type: "text", inputmode: "decimal", "aria-label": label } });
  box.value = value.toFixed(decimals);
  return box;
}

/** Reads a number box: its value, or null when it is not a number. */
export function readNumber(box: HTMLInputElement): number | null {
  const n = Number.parseFloat(box.value);
  return Number.isFinite(n) ? n : null;
}

/** A check box, checked or not. */
export function checkBox(label: string, value: boolean): HTMLInputElement {
  const box = h("input", { attrs: { type: "checkbox", "aria-label": label } });
  box.checked = value;
  return box;
}

/** A check box with its label, on a row of its own. */
export function checkRow(label: string, box: HTMLInputElement): HTMLElement {
  return h("label", { cls: "menu-dialog-check" }, box, label);
}

/** A drop-down of `options`, set to `value`. */
export function selectBox(label: string, options: readonly { readonly id: string; readonly label: string }[], value: string): HTMLSelectElement {
  const sel = h("select", { cls: "menu-dialog-input", attrs: { "aria-label": label } });
  for (const o of options) sel.append(h("option", { text: o.label, attrs: { value: o.id } }));
  sel.value = value;
  return sel;
}

/**
 * Photoshop's 3×3 anchor: nine buttons, the chosen one pressed. `get` reads the choice (column 0–2
 * from the left, row 0–2 from the top).
 */
export function anchorGrid(start: { col: number; row: number }): { readonly el: HTMLElement; get(): { col: number; row: number } } {
  let at = { ...start };
  const names = ["Top Left", "Top", "Top Right", "Left", "Centre", "Right", "Bottom Left", "Bottom", "Bottom Right"];
  const buttons: HTMLButtonElement[] = [];
  const paint = (): void => {
    buttons.forEach((b, i) => {
      const on = i === at.row * 3 + at.col;
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "■" : "·";
    });
  };
  const el = h("div", { cls: "menu-dialog-anchor", attrs: { role: "group", "aria-label": "Anchor" } });
  el.style.display = "grid";
  el.style.gridTemplateColumns = "repeat(3, 2.2rem)";
  el.style.gap = "4px";
  names.forEach((name, i) => {
    const b = h("button", { cls: ownLayout() ? "btn menu-dialog-button" : "menu-dialog-button", attrs: { type: "button", "aria-label": name, title: name } });
    b.addEventListener("click", () => {
      at = { col: i % 3, row: Math.floor(i / 3) };
      paint();
    });
    buttons.push(b);
    el.append(b);
  });
  paint();
  return { el, get: () => ({ ...at }) };
}
