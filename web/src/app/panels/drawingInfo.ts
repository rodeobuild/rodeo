// Object Info with nothing selected, in Rodeo's own layout: the drawing's own settings, the ones a person
// hunts through menus for. The Shape tab holds New objects (the active layer and class, which new objects
// take), the active design layer's scale and elevation (or Page Setup for a sheet layer), and the drawing's
// units, grid and snap. A Work Like layout keeps the panel it always had (panels/objectInfo.ts).

import "./drawingInfo.css";
import { LENGTH_UNITS, type LayerInfo, type VwxDocument } from "@rodeo.build/vwx";
import { formatLengthValue, lengthSuffix, parseLength } from "@rodeo.build/vwx/units";
import { attempt, setActiveClass, setActiveLayer } from "../commands.ts";
import { classMenuItems, hierarchyOn } from "../classTree.ts";
import { h } from "../dom.ts";
import { emptyInfoSections } from "../ext.ts";
import { pageSetup, canSetUpPage } from "../pageSetup.ts";
import { layerInfo, setGrid, store } from "../state.ts";
import { toast } from "../toast.ts";
import { setDrawingUnits } from "../unitsDialog.ts";
import { checkBox, field, section, selectInput } from "./infoFields.ts";

/** The Shape tab with nothing selected, and what sets its controls. */
export interface DrawingPanel {
  readonly el: HTMLElement;
  /** what the panel's controls are: a change of it rebuilds the panel, any other change only sets the values */
  readonly key: string;
  /** sets each control to the drawing's value, except one that has focus (a field being typed in, an open menu) */
  sync(): void;
}

/** What the drawing panel's controls are: the layers, the classes, the symbol or viewport being edited, the kind of the active layer. */
export function drawingKey(doc: VwxDocument): string {
  const open = store.symbolEdit;
  const layers = doc.layers().map((l) => `${l.id}\u0001${l.name}\u0001${l.kind}`).join("\u0002");
  const classes = JSON.stringify(doc.classes());
  const active = layerInfo(store.activeLayerId);
  const edit = open ? `${open.layer.id}\u0001${open.part}\u0001${open.viewport ? 1 : 0}` : "";
  return [layers, classes, hierarchyOn(), edit, active?.kind ?? ""].join("\u0003");
}

/** The layer's name as the panel shows it while a symbol or viewport is being edited (as Object Info did). */
function layerText(layer: LayerInfo | undefined, open: NonNullable<typeof store.symbolEdit> | null): string {
  if (!layer) return "None";
  if (open && layer.id === open.layer.id) {
    const what = open.viewport ? (open.part === "crop" ? "Crop of" : "Annotations of") : "Symbol";
    return `${what} ${layer.name}`;
  }
  return layer.kind === "design" ? `${layer.name} (1:${layer.scale})` : `Sheet ${layer.name}`;
}

/** Keeps a value out of a control that has focus: the user is typing in it or choosing from it. */
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (el !== document.activeElement && el.value !== value) el.value = value;
}

export function drawingPanel(doc: VwxDocument): DrawingPanel {
  const open = store.symbolEdit;
  const active = layerInfo(store.activeLayerId);

  // New objects: the active layer (the View bar's list, design layers then sheet layers) and class
  const layerOptions = (kind: LayerInfo["kind"], label: string) => {
    const layers = doc.layers().filter((l) => l.kind === kind);
    if (layers.length === 0) return [];
    return [h("optgroup", { attrs: { label } }, ...layers.map((l) => h("option", { text: l.name, attrs: { translate: "no", value: l.id } })))];
  };
  const layerSel = h("select", { cls: "select", attrs: { "aria-label": "Layer" } }, ...layerOptions("design", "Design layers"), ...layerOptions("sheet", "Sheet layers"));
  // as the View bar's layer list: a choice made, the list lets go of it
  layerSel.addEventListener("change", () => {
    setActiveLayer(layerSel.value);
    layerSel.blur();
  });
  const newObjects = [
    open ? field("Layer", h("span", { cls: "value", text: layerText(active, open) })) : field("Layer", layerSel),
    field(
      "Class",
      selectInput(classMenuItems(doc.classes(), hierarchyOn()), String(store.activeClassIndex), (v) => setActiveClass(Number(v))),
    ),
  ];

  // Layer: the active design layer's scale and elevation, set as the Layers panel sets them; a sheet layer has Page Setup
  let layerSection: HTMLElement | null = null;
  let scale: HTMLInputElement | null = null;
  let elevation: HTMLInputElement | null = null;
  let elevationUnit: HTMLElement | null = null;
  let pageButton: HTMLButtonElement | null = null;
  if (!open && active?.kind === "design") {
    const scaleInput = h("input", { cls: "num", attrs: { type: "number", min: "0.001", step: "any", "aria-label": "Scale" } });
    const elevationInput = h("input", { cls: "num", attrs: { type: "text", "aria-label": "Elevation", spellcheck: "false" } });
    const unit = h("span", { cls: "muted" });
    scale = scaleInput;
    elevation = elevationInput;
    elevationUnit = unit;
    scaleInput.addEventListener("change", () => {
      const layer = layerInfo(store.activeLayerId);
      if (!layer || layer.kind !== "design" ) return;
      const v = Number(scaleInput.value);
      if (!(v > 0)) {
        toast("Scale must be a positive number.", "info");
        scaleInput.value = String(layer.scale);
        return;
      }
      if (v !== layer.scale) attempt("Set scale", (s) => s.setLayerScale(layer.id, v));
    });
    // Enter commits and leaves the field, so the panel can follow the drawing again (an undo, a change elsewhere);
    // Escape leaves it as the drawing has it
    scaleInput.addEventListener("keydown", (e) => {
      const layer = layerInfo(store.activeLayerId);
      if (e.key === "Enter") scaleInput.blur();
      else if (e.key === "Escape" && layer) {
        scaleInput.value = String(layer.scale);
        scaleInput.blur();
      }
    });
    elevationInput.addEventListener("change", () => {
      const layer = layerInfo(store.activeLayerId);
      if (!layer || layer.elevation === undefined) return;
      const units = store.session?.doc.info.units;
      // left as shown, it keeps its exact value (the field rounds it)
      if (elevationInput.value === formatLengthValue(layer.elevation, units)) return;
      const z = parseLength(elevationInput.value, units);
      if (z === null) {
        toast("Elevation takes a length.", "info");
        elevationInput.value = formatLengthValue(layer.elevation, units);
        return;
      }
      attempt("Set elevation", (s) => s.setLayerElevation(layer.id, z));
    });
    elevationInput.addEventListener("keydown", (e) => {
      const layer = layerInfo(store.activeLayerId);
      if (e.key === "Enter") elevationInput.blur();
      else if (e.key === "Escape" && layer && layer.elevation !== undefined) {
        elevationInput.value = formatLengthValue(layer.elevation, store.session?.doc.info.units);
        elevationInput.blur();
      }
    });
    layerSection = section(
      "Layer",
      field("Scale", h("span", { cls: "scale-field" }, h("span", { text: "1:" }), scaleInput), "Drawing › Scale"),
      field("Elevation", h("span", { cls: "scale-field" }, elevationInput, unit)),
    );
  } else if (!open && active?.kind === "sheet") {
    pageButton = h("button", { cls: "btn small", text: "Page Setup…", attrs: { type: "button" } });
    pageButton.addEventListener("click", () => void pageSetup());
    layerSection = section("Sheet", h("div", { cls: "row-end" }, pageButton));
  }

  // Drawing: units, grid and snap (the status bar's and Document Settings' own switches)
  const unitSel = selectInput(
    LENGTH_UNITS.map((name) => ({ value: name, label: name })),
    doc.info.units,
    (v) => {
      setDrawingUnits(v);
      unitSel.blur();
    },
  );
  const showGrid = checkBox(store.showGrid, (v) => (setGrid({ show: v }), true));
  const snapGrid = checkBox(store.snapGrid, (v) => (setGrid({ snap: v }), true));
  const drawing = section("Units and Grid", field("Units", unitSel), field("Show Grid", showGrid), field("Snap to Grid", snapGrid));

  const sync = (): void => {
    const layer = layerInfo(store.activeLayerId);
    setValue(layerSel, store.activeLayerId ?? "");
    setValue(unitSel, doc.info.units);
    showGrid.checked = store.showGrid;
    snapGrid.checked = store.snapGrid;
    if (scale && elevation && layer?.kind === "design") {
      const units = store.session?.doc.info.units;
      setValue(scale, String(layer.scale));
      scale.disabled = false;
      elevation.disabled = layer.elevation === undefined;
      setValue(elevation, layer.elevation === undefined ? "" : formatLengthValue(layer.elevation, units));
      if (elevationUnit) elevationUnit.textContent = lengthSuffix(units);
    }
    if (pageButton) pageButton.disabled = !canSetUpPage();
  };

  const el = h(
    "div",
    { cls: "info" },
    h("div", { cls: "info-head" }, h("strong", { text: "Drawing" })),
    section("New objects", ...newObjects),
    ...(layerSection ? [layerSection] : []),
    drawing,
    // what features add with nothing selected (the Rhino look's Viewport and Layout properties)
    ...emptyInfoSections(doc),
  );
  sync();
  return { el, key: drawingKey(doc), sync };
}

/** The line the Data and Render tabs show with nothing selected. */
export function quietLine(text: string): HTMLElement {
  return h("div", { cls: "note drawing-quiet", text });
}
