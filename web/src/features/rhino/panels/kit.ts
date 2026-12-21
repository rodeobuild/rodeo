// The pieces Rhino's panels are built of, shared by every panel in this folder (Named Views, Layouts,
// Display, Help…): a row of small icon buttons over the panel, a search field, a list of rows with
// columns that can be picked one or several at a time, a grid of labelled settings, the status line
// at the panel's foot ("8 layouts, 1 layout selected."), and a redraw that runs once per frame when
// the drawing changes. Each panel registers itself as a palette (registerPalette, hidden) and the
// Rhino look shows it as a tab of its panel container (looks/rhino.ts, looks/panelStrip.ts).
// The icons are drawn for Rodeo from what each button does; Rhino's own icons are never copied.

import { h } from "../../../app/dom.ts";
import { t } from "../../../app/i18n.ts";
import { openContextMenu, type Row } from "../../../app/menu.ts";
import { samePicks } from "../../../app/rowSelection.ts";
import { store, type Topic } from "../../../app/state.ts";
import "./panels.css";

/** A 16-unit line icon (trusted markup), drawn in the current colour, with optional accent fills. */
const icon = (body: string): string =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The panels' button icons, by what the button does. */
export const RH_ICON = {
  /** a page with a star of "+": New Layout, New Layer */
  add: icon('<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/><path d="M11.5 9.5v5M9 12h5" stroke="#1d7a2e" stroke-width="1.5"/>'),
  copy: icon('<path d="M6 5.5h6.5v8H6z"/><path d="M3.5 10.5v-8H10"/>'),
  delete: icon('<path d="M4 4l8 8M12 4l-8 8" stroke="#c0392b" stroke-width="1.6"/>'),
  up: icon('<path d="M3.5 10.5 8 5l4.5 5.5z" fill="#8a8a8a" stroke="#6a6a6a"/>'),
  down: icon('<path d="M3.5 5.5 8 11l4.5-5.5z" fill="#8a8a8a" stroke="#6a6a6a"/>'),
  left: icon('<path d="M10.5 3.5 5 8l5.5 4.5z" fill="#8a8a8a" stroke="#6a6a6a"/>'),
  properties: icon('<path d="M3.5 2.5h9v11h-9z"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3"/>'),
  print: icon('<path d="M4.5 6V2.5h7V6"/><path d="M3 6h10v5h-1.5M4.5 11H3V6"/><path d="M4.5 9h7v4.5h-7z"/>'),
  open: icon('<path d="M2.5 4.5h4l1 1.2h6v7.8h-11z" fill="#f2c14e" stroke="#b8860b"/>'),
  help: icon('<circle cx="8" cy="8" r="6" stroke="#3b6fd8"/><path d="M6.3 6.3A1.8 1.8 0 1 1 8 8.2V9.5" stroke="#3b6fd8"/><path d="M8 11.4v.2" stroke="#3b6fd8" stroke-width="1.6"/>'),
  save: icon('<path d="M3 2.5h8.5l1.5 1.5v9.5H3z"/><path d="M5 2.5v3.5h5V2.5M5 13.5V9.5h6v4"/>'),
  restore: icon('<path d="M3 8a5 5 0 1 0 1.5-3.6"/><path d="M3 3v3h3"/>'),
  rename: icon('<path d="M3 12.5h3l7-7-3-3-7 7z"/><path d="M8.5 4l3 3"/>'),
  camera: icon('<path d="M2.5 5.5h8v6h-8z"/><path d="M10.5 7.5l3-2v6l-3-2"/>'),
  filter: icon('<path d="M2.5 3h11L9.2 8.2v4.3l-2.4 1.5V8.2z" fill="#3b6fd8" stroke="#2c56a8"/>'),
  search: icon('<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>'),
  page: icon('<path d="M4 2.5h8v11H4z"/><path d="M5.5 4.5h5v4h-5z" stroke-width="1"/>'),
  detail: icon('<path d="M2.5 3.5h11v9h-11z"/><path d="M4.5 10.5l2.5-3 2 2 1.5-1.5 1.5 2.5" stroke-width="1"/>'),
  layouts: icon('<path d="M3.5 2.5h9v11h-9z"/><path d="M3.5 6h9M7.5 6v7.5"/>'),
  more: icon('<circle cx="4" cy="8" r=".8" fill="currentColor"/><circle cx="8" cy="8" r=".8" fill="currentColor"/><circle cx="12" cy="8" r=".8" fill="currentColor"/>'),
} as const;

/** A button over a panel: its icon, its name (the tooltip) and what it does; `enabled` is read on each redraw. */
export interface ToolButton {
  readonly icon: string;
  readonly label: string;
  readonly run: () => void;
  readonly enabled?: () => boolean;
}

/** A panel's body: a column filling the palette, `cls` naming it for its own styles. */
export function panelRoot(cls: string): HTMLElement {
  return h("div", { cls: `rh-panel ${cls}` });
}

/**
 * The row of icon buttons over a panel; `refresh` greys the ones that can't run now. It is not called
 * here: the buttons' `enabled` often read parts of the panel made after the toolbar, so the panel's
 * first draw calls it.
 */
export function toolbar(buttons: readonly (ToolButton | "-")[]): { readonly el: HTMLElement; refresh(): void } {
  const made: [HTMLButtonElement, ToolButton][] = [];
  const el = h("div", { cls: "rh-tools", attrs: { role: "toolbar" } });
  for (const b of buttons) {
    if (b === "-") {
      el.append(h("span", { cls: "rh-tools-sep" }));
      continue;
    }
    const btn = h("button", { cls: "rh-tool", html: b.icon, title: t(b.label), attrs: { type: "button", "aria-label": t(b.label) } });
    btn.addEventListener("click", () => {
      if (!btn.disabled) b.run();
    });
    made.push([btn, b]);
    el.append(btn);
  }
  const refresh = (): void => {
    for (const [btn, b] of made) {
      const on = b.enabled ? b.enabled() : true;
      if (btn.disabled === on) btn.disabled = !on;
    }
  };
  return { el, refresh };
}

/** The search field under a panel's buttons; `onInput` gets the text, trimmed and lower-cased. */
export function searchField(onInput: (text: string) => void): HTMLInputElement {
  const input = h("input", { cls: "rh-search", attrs: { type: "search", placeholder: t("Search"), "aria-label": t("Search") } });
  input.addEventListener("input", () => onInput(input.value.trim().toLowerCase()));
  return input;
}

/** One column of a panel's list: its heading, its width (CSS, "1fr" fills) and what each row shows in it. */
export interface Column<T> {
  readonly title: string;
  readonly width: string;
  readonly cell: (row: T) => string | HTMLElement;
  readonly align?: "start" | "center" | "end";
}

/** A list of rows under column headings, a row picked by a click (Shift and Ctrl/⌘ add more). */
export interface RowList<T> {
  readonly el: HTMLElement;
  /** shows these rows, keeping the picked ones that are still there */
  set(rows: readonly T[]): void;
  /** the rows picked, in the list's order */
  picked(): T[];
  /** picks exactly these rows (by key) */
  pick(keys: readonly string[]): void;
}

export interface RowListOptions<T> {
  /** a row's key: the same row keeps its key across redraws */
  readonly key: (row: T) => string;
  /** a double-click on a row (Rhino: make the layout current, restore the named view) */
  readonly open?: (row: T) => void;
  /** the rows' right-click menu, for the rows picked (the one right-clicked is picked first) */
  readonly menu?: (rows: T[]) => Row[];
  /** the menu of a right-click on the empty part of the list */
  readonly blankMenu?: () => Row[];
  /** the picked rows changed */
  readonly onPick?: (rows: T[]) => void;
  /** a row shown bold (Rhino's current layer, the current layout) */
  readonly current?: (row: T) => boolean;
  /** what the list says with no rows */
  readonly empty?: () => string;
}

export function rowList<T>(columns: readonly Column<T>[], o: RowListOptions<T>): RowList<T> {
  const grid = columns.map((c) => c.width).join(" ");
  const head = h(
    "div",
    { cls: "rh-list-head", attrs: { role: "row" } },
    ...columns.map((c) => h("div", { cls: `rh-cell rh-${c.align ?? "start"}`, text: t(c.title), attrs: { role: "columnheader" } })),
  );
  head.style.gridTemplateColumns = grid;
  const body = h("div", { cls: "rh-list-body", attrs: { role: "rowgroup" } });
  const el = h("div", { cls: "rh-list", attrs: { role: "grid" } }, head, body);
  let rows: readonly T[] = [];
  const picked = new Set<string>();
  let anchor: string | null = null;

  const pickedRows = (): T[] => rows.filter((r) => picked.has(o.key(r)));
  const changed = (): void => {
    draw();
    o.onPick?.(pickedRows());
  };

  const draw = (): void => {
    if (rows.length === 0) {
      body.replaceChildren(h("div", { cls: "rh-empty", text: o.empty?.() ?? "" }));
      return;
    }
    body.replaceChildren(
      ...rows.map((r) => {
        const k = o.key(r);
        const line = h("div", {
          cls: `rh-row${picked.has(k) ? " is-picked" : ""}${o.current?.(r) ? " is-current" : ""}`,
          attrs: { role: "row", "aria-selected": String(picked.has(k)), "data-key": k },
        });
        line.style.gridTemplateColumns = grid;
        for (const c of columns) {
          const v = c.cell(r);
          line.append(typeof v === "string" ? h("div", { cls: `rh-cell rh-${c.align ?? "start"}`, text: v, title: v }) : h("div", { cls: `rh-cell rh-${c.align ?? "start"}` }, v));
        }
        line.addEventListener("click", (e) => {
          if (e.target instanceof Element && e.target.closest("button, input, select")) return;
          const before = { picked: new Set(picked), anchor };
          if (e.shiftKey && anchor) {
            const keys = rows.map(o.key);
            const [a, b] = [keys.indexOf(anchor), keys.indexOf(k)].sort((x, y) => x - y);
            picked.clear();
            for (const key of keys.slice(a, b + 1)) picked.add(key);
          } else if (e.metaKey || e.ctrlKey) {
            if (picked.has(k)) picked.delete(k);
            else picked.add(k);
            anchor = k;
          } else {
            picked.clear();
            picked.add(k);
            anchor = k;
          }
          // the second click of a double-click changes nothing: its row stays, for the double-click to land on
          if (!samePicks(before, { picked, anchor })) changed();
        });
        line.addEventListener("dblclick", () => o.open?.(r));
        line.addEventListener("contextmenu", (e) => {
          if (!o.menu) return;
          e.preventDefault();
          if (!picked.has(k)) {
            picked.clear();
            picked.add(k);
            anchor = k;
            changed();
          }
          openContextMenu(o.menu(pickedRows()), e.clientX, e.clientY);
        });
        return line;
      }),
    );
  };
  body.addEventListener("contextmenu", (e) => {
    if (!o.blankMenu || (e.target instanceof Element && e.target.closest(".rh-row"))) return;
    e.preventDefault();
    openContextMenu(o.blankMenu(), e.clientX, e.clientY);
  });

  return {
    el,
    set(next) {
      rows = next;
      const keys = new Set(next.map(o.key));
      let lost = false;
      for (const k of [...picked]) {
        if (!keys.has(k)) {
          picked.delete(k);
          lost = true;
        }
      }
      draw();
      if (lost) o.onPick?.(pickedRows());
    },
    picked: pickedRows,
    pick(keys) {
      picked.clear();
      for (const k of keys) picked.add(k);
      anchor = keys[0] ?? null;
      changed();
    },
  };
}

/** A grid of labelled settings (Rhino's properties area): a section heading, then label and control rows. */
export function propsGrid(): { readonly el: HTMLElement; heading(text: string): void; row(label: string, control: HTMLElement | string): HTMLElement; clear(): void } {
  const el = h("div", { cls: "rh-props" });
  return {
    el,
    heading(text) {
      el.append(h("div", { cls: "rh-props-head", text: t(text) }));
    },
    row(label, control) {
      const value = typeof control === "string" ? h("div", { cls: "rh-props-text", text: control, title: control }) : control;
      const r = h("div", { cls: "rh-props-row" }, h("div", { cls: "rh-props-label", text: t(label) }), value);
      el.append(r);
      return r;
    },
    clear() {
      el.replaceChildren();
    },
  };
}

/** The status line at a panel's foot. */
export function statusLine(): { readonly el: HTMLElement; set(text: string): void } {
  const el = h("div", { cls: "rh-status", attrs: { role: "status" } });
  return {
    el,
    set(text) {
      if (el.textContent !== text) el.textContent = text;
    },
  };
}

/** "8 layouts, 1 layout selected.": a count of things and of those picked, in Rhino's words (`one`/`many` the noun's two forms). */
export function countText(total: number, picked: number, one: string, many: string): string {
  // one English sentence, which the page's translation matches whole as a "{0} layouts, {1} layout selected." pattern
  return `${total} ${total === 1 ? one : many}, ${picked} ${picked === 1 ? one : many} selected.`;
}

/**
 * Calls `draw` now and again, once per frame, whenever one of `topics` changes. Palettes live as
 * long as the page, so the subscription is kept.
 */
export function live(topics: readonly Topic[], draw: () => void): () => void {
  let queued = false;
  const run = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  };
  const off = store.on(topics, run);
  draw();
  return () => {
    off();
  };
}
