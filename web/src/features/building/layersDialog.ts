// The layer editor: a build-up (layers.ts) as rows of name, material and thickness, with a section
// through it drawn beside them, in place of typing "Finish | Oak | 20; …". A wall's layers also take
// how far each stops below the top and starts above the bottom. OK gives the build-up's text back.

import { h } from "../../app/dom.ts";
import { showDialog } from "../../app/menubar.ts";
import { store } from "../../app/state.ts";
import { formatLengthValue, lengthSuffix, parseLength } from "@rodeo.build/vwx/units";
import "./building.css";
import { formatLayers, layersThickness, parseLayers, type Layer } from "./layers.ts";
import { MATERIALS, materialOf } from "./materials.ts";

const SVG = "http://www.w3.org/2000/svg";

interface RowState {
  name: HTMLInputElement;
  material: HTMLSelectElement;
  thickness: HTMLInputElement;
  top: HTMLInputElement;
  bottom: HTMLInputElement;
  el: HTMLElement;
}

/**
 * Edits a build-up. `offsets` adds each layer's top and bottom offsets (walls); `sideways` draws
 * the section with the layers side by side (a wall, outside on the left) instead of stacked from
 * the top (a slab or roof). Resolves to the new text, or null when cancelled.
 */
export async function editLayers(title: string, text: string, opts: { offsets?: boolean; sideways?: boolean } = {}): Promise<string | null> {
  const units = store.session?.doc.info.units;
  const suffix = lengthSuffix(units);
  const rows: RowState[] = [];
  const list = h("div", { cls: "bd-layers" });
  const picture = document.createElementNS(SVG, "svg");
  picture.setAttribute("class", "bd-section");
  picture.setAttribute("viewBox", "0 0 120 120");
  const total = h("div", { cls: "bd-total" });

  const lengthOf = (input: HTMLInputElement): number => parseLength(input.value, units) ?? NaN;
  const read = (): Layer[] =>
    rows.map((r) => ({
      name: r.name.value.trim() || r.material.value,
      material: r.material.value,
      thickness: lengthOf(r.thickness),
      topOffset: opts.offsets ? lengthOf(r.top) || 0 : 0,
      bottomOffset: opts.offsets ? lengthOf(r.bottom) || 0 : 0,
    }));

  const draw = (): void => {
    const layers = read().filter((l) => l.thickness > 0);
    const sum = layersThickness(layers);
    total.textContent = sum > 0 ? `${formatLengthValue(sum, units)} ${suffix}`.trim() : "";
    picture.replaceChildren();
    if (!(sum > 0)) return;
    let at = 0;
    for (const l of layers) {
      const size = (l.thickness / sum) * 100;
      const rect = document.createElementNS(SVG, "rect");
      // a wall's layers stand side by side, each shortened by its offsets; a slab's stack from the top
      if (opts.sideways) {
        const high = 100;
        const top = Math.max(-8, Math.min(40, l.topOffset / 30));
        const bottom = Math.max(-8, Math.min(40, l.bottomOffset / 30));
        rect.setAttribute("x", String(10 + at));
        rect.setAttribute("y", String(10 + top));
        rect.setAttribute("width", String(size));
        rect.setAttribute("height", String(Math.max(4, high - top - bottom)));
      } else {
        rect.setAttribute("x", "10");
        rect.setAttribute("y", String(10 + at));
        rect.setAttribute("width", "100");
        rect.setAttribute("height", String(size));
      }
      const m = materialOf(l.material);
      rect.setAttribute("fill", m.color);
      rect.setAttribute("fill-opacity", String(Math.max(0.35, m.opacity ?? 1)));
      rect.setAttribute("stroke", "#1b1b1b");
      rect.setAttribute("stroke-width", "0.6");
      picture.append(rect);
      at += size;
    }
  };

  const addRow = (l: Layer, after?: RowState): void => {
    const name = h("input", { cls: "menu-dialog-input", value: l.name, attrs: { type: "text", "aria-label": "Name" } });
    const material = h("select", { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": "Material" } }, ...MATERIALS.map((m) => h("option", { value: m.label, text: m.label })));
    if (!MATERIALS.some((m) => m.label === l.material)) material.append(h("option", { value: l.material, text: l.material }));
    material.value = l.material;
    const len = (label: string, mm: number): HTMLInputElement => h("input", { cls: "menu-dialog-input bd-num", value: formatLengthValue(mm, units), attrs: { type: "text", inputmode: "decimal", "aria-label": label } });
    const thickness = len("Thickness", l.thickness);
    const top = len("Top Offset", l.topOffset);
    const bottom = len("Bottom Offset", l.bottomOffset);
    const button = (label: string, glyph: string, run: () => void): HTMLButtonElement => {
      const b = h("button", { cls: "btn bd-icon", text: glyph, title: label, attrs: { type: "button", "aria-label": label } });
      b.addEventListener("click", (e) => {
        e.preventDefault();
        run();
        draw();
      });
      return b;
    };
    const state: RowState = { name, material, thickness, top, bottom, el: h("div", { cls: `bd-layer${opts.offsets ? " offsets" : ""}` }) };
    const swatch = h("span", { cls: "bd-swatch" });
    const tint = (): void => {
      swatch.style.background = materialOf(material.value).color;
    };
    tint();
    material.addEventListener("change", tint);
    state.el.append(
      swatch,
      name,
      material,
      thickness,
      ...(opts.offsets ? [top, bottom] : []),
      button("Move Up", "↑", () => {
        const i = rows.indexOf(state);
        if (i <= 0) return;
        rows.splice(i, 1);
        rows.splice(i - 1, 0, state);
        list.insertBefore(state.el, rows[i].el);
      }),
      button("Move Down", "↓", () => {
        const i = rows.indexOf(state);
        if (i < 0 || i >= rows.length - 1) return;
        rows.splice(i, 1);
        rows.splice(i + 1, 0, state);
        rows[i].el.before(state.el);
        list.insertBefore(rows[i].el, state.el);
      }),
      button("Remove Layer", "×", () => {
        if (rows.length <= 1) return;
        rows.splice(rows.indexOf(state), 1);
        state.el.remove();
      }),
    );
    for (const input of [name, material, thickness, top, bottom]) input.addEventListener("input", draw);
    const i = after ? rows.indexOf(after) + 1 : rows.length;
    rows.splice(i, 0, state);
    if (after) after.el.after(state.el);
    else list.append(state.el);
  };

  const start = parseLayers(text);
  for (const l of start.length ? start : [{ name: "Layer", material: "Concrete", thickness: 100, topOffset: 0, bottomOffset: 0 }]) addRow(l);
  const head = h(
    "div",
    { cls: `bd-layer bd-layer-head${opts.offsets ? " offsets" : ""}` },
    h("span", {}),
    h("span", { text: "Name" }),
    h("span", { text: "Material" }),
    h("span", { text: suffix ? `Thickness (${suffix})` : "Thickness" }),
    ...(opts.offsets ? [h("span", { text: "Top Offset" }), h("span", { text: "Bottom Offset" })] : []),
  );
  const add = h("button", { cls: "btn", text: "Add Layer", attrs: { type: "button" } });
  add.addEventListener("click", (e) => {
    e.preventDefault();
    const last = rows[rows.length - 1];
    addRow({ name: "Layer", material: last?.material.value ?? "Concrete", thickness: 50, topOffset: 0, bottomOffset: 0 }, last);
    draw();
    rows[rows.length - 1].name.select();
  });
  draw();

  return showDialog<string>({
    title,
    okLabel: "OK",
    cls: "bd-layers-dialog",
    body: [h("div", { cls: "bd-layers-wrap" }, h("div", { cls: "bd-layers-main" }, head, list, h("div", { cls: "bd-layers-foot" }, add, total)), h("div", { cls: "bd-section-wrap" }, picture as unknown as HTMLElement, h("div", { cls: "bd-section-note", text: opts.sideways ? "Outside ← → Inside" : "Top ↓" })))],
    check: () => {
      const layers = read();
      const bad = rows.find((_, i) => !(layers[i].thickness > 0));
      if (bad) return { error: "Each layer needs a thickness above 0.", focus: bad.thickness };
      const wrong = rows.find((r) => /[|;]/.test(r.name.value));
      if (wrong) return { error: "A layer's name can't hold | or ;", focus: wrong.name };
      return { value: formatLayers(layers) };
    },
  });
}
