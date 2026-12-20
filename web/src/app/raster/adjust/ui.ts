// The controls the Adjustments dialogs share: a slider with its number box, and the grouped control
// that Hue/Saturation, Color Balance, Selective Color and Channel Mixer draw (a choice of group, its
// sliders, and any checkboxes that change which groups there are). Used by specs.ts, levelsUi.ts and
// curvesUi.ts; the styles are in adjust.css.

import type { Param } from "../run.ts";
import { h } from "../../dom.ts";
import { clamp } from "@rodeo.build/raster/adjust/color";
import type { Groups } from "@rodeo.build/raster/adjust/colour";
import "./adjust.css";

/** A slider's number box and range: its label, range, step, value and unit. */
export interface SlideDef {
  readonly key: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly value: number;
  readonly step?: number;
  readonly unit?: string;
}

/** One group of a grouped control: its id, its name in the choice, and its sliders. */
export interface GroupDef {
  readonly id: string;
  readonly label: string;
  readonly sliders: readonly SlideDef[];
}

/** A grouped control: its choice's label, the checkboxes, the group first shown, and the groups for each set of checkboxes. */
export interface GroupedDef {
  readonly choice: string;
  readonly first: string;
  readonly checks: readonly { readonly key: string; readonly label: string; readonly value: boolean }[];
  readonly groups: (flags: Record<string, boolean>) => readonly GroupDef[];
}

/** A slider row: a range, a number box and an optional unit. `set` moves both to a value. */
export function sliderRow(o: {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly value: number;
  readonly unit?: string;
  readonly onInput: (v: number) => void;
}): { readonly el: HTMLElement; readonly set: (v: number) => void } {
  const step = o.step ?? 1;
  const decimals = step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0;
  const range = h("input", { cls: "rs-range", attrs: { type: "range", min: String(o.min), max: String(o.max), step: String(step), "aria-label": o.label } });
  const box = h("input", { cls: "menu-dialog-input rs-number", attrs: { type: "text", inputmode: "decimal", "aria-label": o.label } });
  const set = (v: number): void => {
    const n = clamp(Math.round(v / step) * step, o.min, o.max);
    range.value = String(n);
    box.value = n.toFixed(decimals);
  };
  set(o.value);
  range.addEventListener("input", () => {
    const n = Number(range.value);
    set(n);
    o.onInput(Number(box.value));
  });
  box.addEventListener("change", () => {
    const n = Number.parseFloat(box.value);
    if (Number.isFinite(n)) {
      set(n);
      o.onInput(Number(box.value));
    } else set(o.value);
  });
  const el = h(
    "label",
    { cls: "menu-dialog-field rs-slider" },
    h("span", { cls: "menu-dialog-label", text: o.label }),
    range,
    box,
    o.unit ? h("span", { cls: "menu-dialog-unit", text: o.unit }) : null,
  );
  return { el, set };
}

/** The data a grouped control starts from: every group's sliders at their values, for every set of checkboxes. */
export function groupedValue(def: GroupedDef): Groups {
  const flags: Record<string, boolean> = {};
  for (const c of def.checks) flags[c.key] = c.value;
  const data: Record<string, Record<string, number>> = {};
  const keys = def.checks.map((c) => c.key);
  const combos = 1 << keys.length;
  for (let m = 0; m < combos; m++) {
    const f: Record<string, boolean> = {};
    keys.forEach((k, i) => (f[k] = (m & (1 << i)) !== 0));
    for (const g of def.groups(f)) {
      if (data[g.id]) continue;
      data[g.id] = Object.fromEntries(g.sliders.map((s) => [s.key, s.value]));
    }
  }
  return { group: def.first, flags, data };
}

/** The custom parameter of a grouped control: its checkboxes, a choice of group, and that group's sliders. */
export function groupedParam(id: string, def: GroupedDef, label?: string): Param & { readonly kind: "custom" } {
  return {
    kind: "custom",
    id,
    label,
    value: groupedValue(def),
    mount: (el, value, set) => {
      const st = value as Groups;
      const body = h("div", { cls: "rs-grouped" });
      el.append(body);
      const render = (): void => {
        const groups = def.groups(st.flags);
        if (!groups.some((g) => g.id === st.group)) st.group = groups[0].id;
        const cur = groups.find((g) => g.id === st.group) ?? groups[0];
        const nodes: HTMLElement[] = [];
        for (const c of def.checks) {
          const box = h("input", { attrs: { type: "checkbox", "aria-label": c.label } });
          box.checked = st.flags[c.key] ?? false;
          box.addEventListener("change", () => {
            st.flags[c.key] = box.checked;
            set(st);
            render();
          });
          nodes.push(h("label", { cls: "menu-dialog-check" }, box, c.label));
        }
        const sel = h("select", { cls: "menu-dialog-input rs-choice", attrs: { "aria-label": def.choice } });
        for (const g of groups) sel.append(h("option", { text: g.label, attrs: { value: g.id } }));
        sel.value = cur.id;
        sel.addEventListener("change", () => {
          st.group = sel.value;
          render();
        });
        nodes.push(h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: def.choice }), sel));
        for (const s of cur.sliders) {
          const row = sliderRow({
            label: s.label,
            min: s.min,
            max: s.max,
            step: s.step,
            value: st.data[cur.id][s.key],
            unit: s.unit,
            onInput: (v) => {
              st.data[cur.id][s.key] = v;
              set(st);
            },
          });
          nodes.push(row.el);
        }
        body.replaceChildren(...nodes);
      };
      render();
      return () => body.replaceChildren();
    },
  };
}
