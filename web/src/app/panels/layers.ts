// Navigation > Design Layers and Sheet Layers: each kind listed in layers()
// order with visibility cycling, inline rename, drag to reorder, a context menu
// (for a design layer, its story too), and create / delete (and, for design
// layers, scale and elevation) controls. Cmd/Ctrl-click and Shift-click pick several
// layers; the eye on any of them and their menu set visibility for all, and Edit Layers…
// (design) or Page Setup… (sheets) for all of them at once.

import type { LayerInfo, Visibility } from "@rodeo.build/vwx";
import { attempt, setActiveLayer } from "../commands.ts";
import { editInline, h } from "../dom.ts";
import { extensionLayerMarks, extensionLayerRows } from "../ext.ts";
import { openContextMenu, type Row } from "../menu.ts";
import { ownLayout } from "../ownLayout.ts";
import { UI_ICON } from "../icons.ts";
import { DISPLAY_MODES } from "../displayModes.ts";
import { confirmDialog, showDialog } from "../menubar.ts";
import { clickPicks, contextPicks, rowsActedOn, samePicks, type Picks } from "../rowSelection.ts";
import { store, type DisplayMode } from "../state.ts";
import { toast } from "../toast.ts";
import { pageSetup } from "../pageSetup.ts";
import { formatLengthValue, lengthSuffix, parseLength } from "@rodeo.build/vwx/units";
import { BIN_ICON, NEXT_VISIBILITY, PLUS_ICON, freeName, newDrawingSince, onLayoutChange, plainModeSelect, visibilityButton, visibilityLabel } from "./common.ts";
import { storyRows } from "./stories.ts";
import { reorderDrag } from "../reorderDrag.ts";
import { settle } from "../motion.ts";
import "./layerPanel.css";

/**
 * "Layer options" / "Class options" row: a select bound to store.layerMode or
 * store.classMode. Changing it stores the mode and emits "display"; the select
 * also follows the store, so a restored saved view updates it.
 */
export function displayOptionsRow(key: "layerMode" | "classMode", noun: "layer" | "class"): HTMLElement {
  const select = h(
    "select",
    { cls: "select", attrs: { "aria-label": `${noun} options`, title: `How other ${noun}s are shown` } },
    ...DISPLAY_MODES.map((m) => h("option", { text: m.label, attrs: { value: m.value } })),
  );
  select.value = store[key];
  select.addEventListener("change", () => {
    store[key] = select.value as DisplayMode;
    store.emit("display");
  });
  store.on("display", () => {
    select.value = store[key];
  });
  const text = noun === "layer" ? "Layer options" : "Class options";
  return h("div", { cls: "toolbar sub display-options" }, h("span", { cls: "muted", text }), select);
}

/** What a list of one kind's rows needs of its panel: its picks, and redrawing. */
interface LayerPanel {
  readonly list: HTMLElement;
  readonly render: () => void;
  /** the layers of this kind in the order shown, for a Shift range */
  order: string[];
  picks: Picks<string>;
  /** the picked layers of this kind, in the order shown */
  pickedLayers(): LayerInfo[];
}

/**
 * Fills `root` with the list and controls for the layers of one kind. Rodeo's own layout opens on the
 * list: New and Delete on one row above it, and below it the active layer's scale and elevation and the
 * other layers' option, pinned. A Work Like layout keeps the controls it had (its own look copies another
 * app). The layout can change under an open palette, so the controls are built again then.
 */
export function mountLayers(root: HTMLElement, kind: LayerInfo["kind"]): void {
  const design = kind === "design";
  const list = h("div", { cls: "list" });
  const scale = h("input", {
    cls: "num",
    attrs: { type: "number", min: "0.001", step: "any", "aria-label": "Scale of the active design layer" },
  });
  const elevation = h("input", {
    cls: "num",
    attrs: { type: "text", "aria-label": "Elevation of the active design layer", spellcheck: "false" },
  });
  const elevationUnit = h("span", { cls: "muted" });
  /** the scale and elevation fields of the active layer (in a Work Like layout, on a row of their own) */
  const fields = (own: boolean): HTMLElement =>
    h(
      "div",
      { cls: own ? "toolbar sub layer-fields" : "toolbar sub" },
      h("span", { cls: "muted", text: "Scale", attrs: { "data-i18n": "Drawing › Scale" } }),
      h("span", { cls: "scale-field" }, h("span", { text: "1:" }), scale),
      h("span", { cls: "muted", text: "Elevation" }),
      h("span", { cls: "scale-field" }, elevation, elevationUnit),
    );
  let btnNew: HTMLButtonElement;
  let btnDelete: HTMLButtonElement;
  let modeSelect: HTMLSelectElement | null = null;
  /** whether the controls are Rodeo's own (null: not built yet) */
  let own: boolean | null = null;
  /** the rows are built again, not settled, after the layout changed */
  let rebuild = false;

  const arrange = (): void => {
    const now = ownLayout();
    if (now === own) return;
    own = now;
    rebuild = true;
    root.classList.toggle("nav-list", now);
    if (now) {
      btnNew = h("button", { cls: "btn", title: design ? "New design layer (1:50)" : "New sheet layer" }, h("span", { html: PLUS_ICON }), design ? h("span", { text: "New Layer", attrs: { "data-i18n": "Drawing › New Layer" } }) : "New Sheet");
      btnDelete = h("button", {
        cls: "icon-btn del",
        html: BIN_ICON,
        title: design ? "Delete the active design layer" : "Delete the active sheet layer",
        attrs: { "aria-label": design ? "Delete the active design layer" : "Delete the active sheet layer" },
      });
      const top = h("div", { cls: "toolbar layer-top" }, btnNew, btnDelete);
      if (design) {
        modeSelect = plainModeSelect("layerMode", "Other layers");
        const foot = h("div", { cls: "layer-foot" }, fields(true), h("div", { cls: "toolbar sub layer-other" }, h("span", { cls: "muted", text: "Other layers" }), modeSelect));
        root.replaceChildren(top, list, foot);
      } else {
        modeSelect = null;
        root.replaceChildren(top, list);
      }
    } else {
      btnNew = h("button", {
        cls: "btn",
        text: design ? "+ Design layer" : "+ Sheet layer",
        title: design ? "New design layer (1:50)" : "New sheet layer",
      });
      btnDelete = h("button", {
        cls: "btn danger",
        text: "Delete",
        title: design ? "Delete the active design layer" : "Delete the active sheet layer",
      });
      modeSelect = null;
      root.replaceChildren(
        ...(design ? [displayOptionsRow("layerMode", "layer")] : []),
        h("div", { cls: "toolbar" }, btnNew, btnDelete),
        ...(design ? [fields(false)] : []),
        list,
      );
    }
    btnNew.addEventListener("click", () => newLayer(kind, list, render));
    btnDelete.addEventListener("click", () => {
      const layer = activeLayer();
      if (layer?.kind === kind) void deleteLayer(layer);
    });
  };

  scale.addEventListener("change", () => {
    const layer = activeLayer();
    if (!layer || layer.kind !== "design") return;
    const v = Number(scale.value);
    if (!(v > 0)) {
      toast("Scale must be a positive number.", "info");
      scale.value = String(layer.scale);
      return;
    }
    attempt("Set scale", (s) => s.setLayerScale(layer.id, v));
  });
  elevation.addEventListener("change", () => {
    const layer = activeLayer();
    if (layer?.elevation === undefined) return;
    const units = store.session?.doc.info.units;
    // left as shown, it keeps its exact value (the field rounds it)
    if (elevation.value === formatLengthValue(layer.elevation, units)) return;
    const z = parseLength(elevation.value, units);
    if (z === null) {
      toast("Elevation takes a length.", "info");
      elevation.value = formatLengthValue(layer.elevation, units);
      return;
    }
    attempt("Set elevation", (s) => s.setLayerElevation(layer.id, z));
  });

  const panel: LayerPanel = {
    list,
    render: () => render(),
    order: [],
    picks: { picked: new Set(), anchor: null },
    pickedLayers: () => {
      const s = store.session;
      return (s ? s.doc.layers() : []).filter((l) => l.kind === kind && panel.picks.picked.has(l.id));
    },
  };

  const newDrawing = newDrawingSince();
  const render = (): void => {
    const fresh = newDrawing();
    const s = store.session;
    const all = s ? s.doc.layers() : [];
    const layers = all.filter((l) => l.kind === kind);
    const active = layers.find((l) => l.id === store.activeLayerId);
    // a layer gone (undone, deleted) is no longer picked
    const ids = new Set(layers.map((l) => l.id));
    panel.picks = {
      picked: new Set([...panel.picks.picked].filter((id) => ids.has(id))),
      anchor: panel.picks.anchor !== null && ids.has(panel.picks.anchor) ? panel.picks.anchor : null,
    };
    panel.order = layers.map((l) => l.id);
    // the rows of another drawing are not these rows: they are built, not moved
    const build = (): void => {
      list.replaceChildren(...layers.map((l) => layerRow(l, l.id === active?.id, panel)));
      if (layers.length === 0) list.append(h("div", { cls: "empty", text: design ? "No design layers" : "No sheet layers" }));
    };
    if (fresh || rebuild) build();
    else settle(list, build);
    rebuild = false;
    btnNew.disabled = !s;
    btnDelete.disabled = !active || all.length <= 1;
    scale.disabled = !active;
    scale.value = active && active.kind === "design" ? String(active.scale) : "";
    const units = s?.doc.info.units;
    elevation.disabled = active?.elevation === undefined;
    elevation.value = active?.elevation === undefined ? "" : formatLengthValue(active.elevation, units);
    elevationUnit.textContent = lengthSuffix(units);
  };

  store.on(["session", "layer"], render);
  onLayoutChange(() => {
    arrange();
    render();
  });
  arrange();
  render();
}

function activeLayer(): LayerInfo | undefined {
  const s = store.session;
  if (!s || !store.activeLayerId) return undefined;
  return s.doc.layers().find((l) => l.id === store.activeLayerId);
}

function layerRow(layer: LayerInfo, active: boolean, panel: LayerPanel): HTMLElement {
  const { list } = panel;
  // picking redraws the rows, so the name is edited in the row the list shows then
  const rename = (): void => {
    const host = nameCell(list, layer.id);
    if (host) editLayer(host, layer, panel.render);
  };
  const names = h("div", { cls: "names", title: "Double-click to rename" }, h("div", { cls: "name", text: layer.name, attrs: { translate: "no" } }));
  if (layer.kind === "sheet") {
    names.append(h("div", { cls: "sub", text: layer.title || "Untitled sheet" }));
  }
  const vis = visibilityButton(layer.visibility, () => setVisibility(rowsActedOn(panel.picks, layer.id), NEXT_VISIBILITY[layer.visibility]), layer.id);
  // what features say of the layer (who has it checked out, in a shared drawing)
  const marks = extensionLayerMarks(layer.id).map((m) => h("span", { cls: `layer-mark${m.cls ? ` ${m.cls}` : ""}`, html: m.html, title: m.title }));
  const grip = h("span", { cls: "grip", text: "⋮⋮", title: "Drag to reorder" });
  const classes = ["row", "layer-row"];
  if (active) classes.push("active");
  if (panel.picks.picked.has(layer.id)) classes.push("selected");
  // Rodeo's own layout: the scale as quiet text, the object count in the tooltip, and a "…" for the menu
  // (a right click does the same); a Work Like layout keeps its badge and count columns
  let more: HTMLButtonElement | null = null;
  let tail: HTMLElement[];
  if (ownLayout()) {
    more = h("button", { cls: "icon-btn row-more", html: UI_ICON.more, attrs: { type: "button", "aria-label": "More options", title: "More options" } });
    tail = [...(layer.kind === "design" ? [h("span", { cls: "row-scale", text: `1:${layer.scale}` })] : []), more];
  } else {
    const badge = h("span", {
      cls: layer.kind === "design" ? "badge" : "badge sheet",
      text: layer.kind === "design" ? `1:${layer.scale}` : "Sheet",
    });
    const count = h("span", { cls: "count", text: String(layer.objectCount), title: "Objects on this layer" });
    tail = [badge, count];
  }
  const row = h(
    "div",
    { cls: classes.join(" "), attrs: { "data-id": layer.id }, title: ownLayout() ? `Objects on this layer: ${layer.objectCount}` : undefined },
    grip,
    vis,
    names,
    ...marks,
    ...tail,
  );

  row.addEventListener("click", (e) => {
    const toggle = e.metaKey || e.ctrlKey;
    const range = e.shiftKey;
    // a plain click makes the layer active; Cmd/Ctrl and Shift only pick it (the active layer stays)
    if (!toggle && !range) setActiveLayer(layer.id);
    const picks = clickPicks(panel.order, panel.picks, layer.id, { toggle, range });
    // the second click of a double-click changes nothing: its row stays, for the double-click to land on
    if (samePicks(picks, panel.picks)) return;
    panel.picks = picks;
    panel.render();
  });
  names.addEventListener("dblclick", rename);
  const openMenu = (x: number, y: number, byKey = false): void => {
    panel.picks = contextPicks(panel.picks, layer.id);
    panel.render();
    // the rows are new: the keyboard goes back to this one's button
    if (byKey) document.querySelector<HTMLElement>(`.nav-list [data-id="${CSS.escape(layer.id)}"] .row-more`)?.focus();
    openContextMenu(layerMenu(layer, rename, panel), x, y, undefined, undefined, byKey);
  };
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY);
  });
  if (more) {
    const moreBtn = more;
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = moreBtn.getBoundingClientRect();
      openMenu(r.left, r.bottom, e.detail === 0);
    });
  }

  // pointer drag, not HTML5 drag and drop, which does not work in the Windows desktop app
  reorderDrag(row, {
    list,
    rowSelector: ".layer-row",
    handle: grip,
    onDrop: (target, before) => {
      const to = target.dataset.id;
      if (to) reorder(layer.id, to, !before);
    },
  });
  return row;
}

/** The cell of a layer's name in the row the list shows for it now. */
function nameCell(list: HTMLElement, id: string): HTMLElement | null {
  return list.querySelector<HTMLElement>(`[data-id="${id}"] .names`);
}

/** Sets the visibility of the layers `ids`, in one undo step; ones already so are left alone. */
function setVisibility(ids: readonly string[], v: Visibility): void {
  const layers = store.session?.doc.layers() ?? [];
  const todo = ids.filter((id) => layers.find((l) => l.id === id)?.visibility !== v);
  if (todo.length === 0) return;
  attempt("Change visibility", (s) =>
    s.batch(() => {
      for (const id of todo) s.setLayerVisibility(id, v);
    }),
  );
}

/** Visibility rows for several layers: the common state checked, none when they differ. */
function visibilityItems(current: Visibility | null, set: (v: Visibility) => void): Row[] {
  return (["visible", "grayed", "hidden"] as const).map((v) => ({
    label: visibilityLabel(v),
    checked: () => current === v,
    run: () => {
      if (v !== current) set(v);
    },
  }));
}

/** A right-click on a layer's row: its own menu, or for several picked layers the menu they share. */
function layerMenu(layer: LayerInfo, rename: () => void, panel: LayerPanel): Row[] {
  const s = store.session;
  const picked = panel.pickedLayers();
  const many = picked.length > 1 && picked.some((l) => l.id === layer.id);
  const targets = many ? picked : [layer];
  const current = targets.every((l) => l.visibility === targets[0].visibility) ? targets[0].visibility : null;
  const head: Row[] = many ? [] : [{ label: "Make Active", checked: () => store.activeLayerId === layer.id, run: () => setActiveLayer(layer.id) }, "-"];
  // the design layers' picks share a scale; a sheet's page is set the same way
  const shared: Row[] =
    layer.kind === "sheet"
      ? [{ label: "Page Setup…", run: () => void pageSetup(targets.map((l) => l.id)) }, "-"]
      : many
        ? [{ label: "Edit Layers…", run: () => void editScales(targets) }, "-"]
        : [];
  const single: Row[] = many
    ? []
    : [
        ...(layer.kind === "design" ? ([{ label: "Story", items: () => storyRows(layer) }, "-"] as Row[]) : []),
        { label: "Rename", run: rename },
        { label: layer.kind === "design" ? "New Design Layer" : "New Sheet Layer", run: () => newLayer(layer.kind, panel.list, panel.render) },
        { label: "Duplicate", run: () => duplicateLayer(layer, panel.list, panel.render) },
        { label: "Delete", enabled: () => (s?.doc.layers().length ?? 0) > 1, run: () => void deleteLayer(layer) },
        ...withSeparator(extensionLayerRows(layer.id)),
      ];
  return [...head, ...visibilityItems(current, (v) => setVisibility(targets.map((l) => l.id), v)), "-", ...shared, ...single];
}

function withSeparator(rows: Row[]): Row[] {
  return rows.length ? ["-", ...rows] : [];
}

function editLayer(host: HTMLElement, layer: LayerInfo, render: () => void): void {
  const values = layer.kind === "sheet" ? [layer.name, layer.title] : [layer.name];
  editInline(host, values, (vals) => {
    if (vals) {
      const name = vals[0] ?? "";
      if (!name) {
        toast("A layer needs a name.", "info");
      } else if (layer.kind === "sheet") {
        attempt("Rename layer", (s) => s.renameLayer(layer.id, name, vals[1] ?? ""));
      } else {
        attempt("Rename layer", (s) => s.renameLayer(layer.id, name));
      }
    }
    render();
  });
}

/**
 * The scale of several design layers at once: a field they differ in shows "Varies", and a blank
 * one keeps each. Resolves to the scale to set on all (null: keep each), or null when cancelled.
 */
export function layerScaleDialog(scales: readonly number[]): Promise<{ scale: number | null } | null> {
  const shared = scales.every((v) => v === scales[0]) ? scales[0] : null;
  const input = h("input", {
    cls: "menu-dialog-input",
    value: shared === null ? "" : String(shared),
    attrs: { type: "number", min: "0.001", step: "any", "aria-label": "Scale", placeholder: shared === null ? "Varies" : "" },
  });
  return showDialog<{ scale: number | null }>({
    title: "Scale",
    okLabel: "OK",
    body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Scale (1:n)" }), input)],
    check: () => {
      const t = input.value.trim();
      if (t === "") return { value: { scale: null } };
      const v = Number(t);
      if (!(v > 0)) return { error: "Scale must be a positive number.", focus: input };
      return { value: { scale: v } };
    },
  });
}

/** Edit Layers…: the scale of the picked design layers, in one undo step. */
async function editScales(layers: readonly LayerInfo[]): Promise<void> {
  const r = await layerScaleDialog(layers.map((l) => l.scale));
  if (!r || r.scale === null) return;
  const scale = r.scale;
  attempt("Set scale", (s) =>
    s.batch(() => {
      for (const l of layers) if (l.scale !== scale) s.setLayerScale(l.id, scale);
    }),
  );
}

function reorder(from: string, to: string, after: boolean): void {
  const s = store.session;
  if (!s) return;
  const ids = s.doc
    .layers()
    .map((l) => l.id)
    .filter((id) => id !== from);
  const idx = ids.indexOf(to);
  if (idx < 0) return;
  ids.splice(after ? idx + 1 : idx, 0, from);
  attempt("Reorder layers", (x) => x.reorderLayers(ids));
}

/** Create a layer with a free default name, make it active and start renaming it. */
function newLayer(kind: "design" | "sheet", list: HTMLElement, render: () => void): void {
  const s = store.session;
  if (!s) return;
  const name = freeName(kind === "design" ? "Design Layer" : "Sheet");
  const r = attempt("Create layer", (x) => x.createLayer(name, kind, kind === "design" ? 50 : 1));
  if (!r) return;
  setActiveLayer(r.value);
  renameNew(r.value, list, render);
}

/** Starts editing a layer's name in its row once the list shows it. */
function renameNew(id: string, list: HTMLElement, render: () => void): void {
  requestAnimationFrame(() => {
    const layer = store.session?.doc.layers().find((l) => l.id === id);
    const host = nameCell(list, id);
    if (!layer || !host) return;
    host.scrollIntoView({ block: "nearest" });
    editLayer(host, layer, render);
  });
}

/** A copy of the layer with everything on it, just after it; made active, with its name to edit as a new layer's is. */
function duplicateLayer(layer: LayerInfo, list: HTMLElement, render: () => void): void {
  const r = attempt("Duplicate layer", (x) => x.duplicateLayer(layer.id, freeName(layer.name)));
  if (!r) return;
  setActiveLayer(r.value);
  renameNew(r.value, list, render);
}

async function deleteLayer(layer: LayerInfo): Promise<void> {
  const s = store.session;
  if (!s) return;
  if (s.doc.layers().length <= 1) {
    toast("A drawing needs at least one layer.", "info");
    return;
  }
  if (!(await confirmDialog("Delete layer", `Delete layer "${layer.name}" and everything on it?`, "Delete"))) return;
  attempt("Delete layer", (x) => x.deleteLayer(layer.id));
}
