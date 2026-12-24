// Shared bits for the navigation and inspector panels.

import type { Visibility } from "@rodeo.build/vwx";
import { h } from "../dom.ts";
import { visibilityIcon } from "../icons.ts";
import { arrive, QUICK } from "../motion.ts";
import type { Row } from "../menu.ts";
import { DISPLAY_MODES } from "../displayModes.ts";
import { store, type DisplayMode } from "../state.ts";

/** the last eye each row showed, by its key: a row built again with another eye answers with a change of icon */
const eyes = new Map<string, Visibility>();

/** visible -> grayed -> hidden -> visible */
export const NEXT_VISIBILITY: Record<Visibility, Visibility> = {
  visible: "grayed",
  grayed: "hidden",
  hidden: "visible",
};

export function visibilityLabel(v: Visibility): string {
  return v === "visible" ? "Visible" : v === "grayed" ? "Grayed" : "Hidden";
}

/** Context-menu rows that set a layer's or class's visibility, the current one checked. */
export function visibilityRows(current: Visibility, set: (v: Visibility) => void): Row[] {
  return (["visible", "grayed", "hidden"] as const).map((v) => ({
    label: visibilityLabel(v),
    checked: () => v === current,
    run: () => {
      if (v !== current) set(v);
    },
  }));
}

/**
 * Eye button that cycles visibility. The click does not reach the row. `key` names the row it is
 * in: when the list is built again with another eye for that row, the new icon fades in.
 */
export function visibilityButton(v: Visibility, onCycle: () => void, key?: string): HTMLButtonElement {
  const btn = h("button", {
    cls: `icon-btn vis vis-${v}`,
    html: visibilityIcon(v),
    title: `${visibilityLabel(v)}. Click to change`,
    attrs: { "aria-label": visibilityLabel(v) },
  });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onCycle();
  });
  if (key !== undefined) {
    const before = eyes.get(key);
    eyes.set(key, v);
    if (before !== undefined && before !== v) {
      // the row is put in the page after this returns: the icon fades in once it is there
      queueMicrotask(() => {
        const icon = btn.querySelector<HTMLElement>("svg");
        if (icon && btn.isConnected) arrive(icon, 0, 0, QUICK);
      });
    }
  }
  return btn;
}

/**
 * Whether the open drawing is another one than the last time this was asked: the rows of two drawings
 * are not the same rows (their ids may even match), so a list built for a new drawing does not slide.
 */
export function newDrawingSince(): () => boolean {
  let last: unknown = undefined;
  return () => {
    const s = store.session;
    const changed = s !== last;
    last = s;
    return changed;
  };
}

/** First "<base>-<n>" not used by a layer or class (no prompt(): Electron has none). */
export function freeName(base: string): string {
  const s = store.session;
  const taken = new Set([...(s?.doc.layers().map((l) => l.name) ?? []), ...(s?.doc.classes().map((c) => c.name) ?? [])]);
  for (let i = 1; ; i++) {
    const name = `${base}-${i}`;
    if (!taken.has(name)) return name;
  }
}

/** Rodeo's own layout's list controls: a plus and a bin (the shared icon set has neither). */
export const PLUS_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>`;
export const BIN_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>`;

/**
 * Rodeo's own layout: the other layers' or classes' option as a select with plain words (Hide, Gray,
 * Show and edit ...). The menus keep Vectorworks' names. It follows the store, as the menus' checks do.
 */
export function plainModeSelect(key: "layerMode" | "classMode", label: string): HTMLSelectElement {
  const select = h("select", { cls: "select", attrs: { "aria-label": label } }, ...DISPLAY_MODES.map((m) => h("option", { text: m.plain, attrs: { value: m.value } })));
  select.value = store[key];
  select.addEventListener("change", () => {
    store[key] = select.value as DisplayMode;
    store.emit("display");
  });
  store.on("display", () => {
    select.value = store[key];
  });
  return select;
}

export { onLayoutChange } from "../ownLayout.ts";
