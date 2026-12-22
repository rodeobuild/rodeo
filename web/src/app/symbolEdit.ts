// Modify > Edit Symbol: a symbol definition's contents open in the drawing area in place of the
// layers, at the definition's insertion point (0,0), and every tool edits them as it would a
// layer's. Each change reaches every instance at once and undoes as usual. A bar over the drawing
// names the symbol; Exit Symbol goes back to the layer and view it was opened from. The app does
// the switching (registerSymbolEditor), so tools, panels and menus only ask for it here.

import { h } from "./dom.ts";
import { editModeButton } from "./exitGroup.ts";
import { UI_ICON } from "./icons.ts";
import { symbolNameOf } from "./panels/resources.ts";
import { store } from "./state.ts";
import "./symbolEdit.css";

/** a viewport's record type */
const VIEWPORT = 122;

interface SymbolEditor {
  enter(index: number): void;
  annotate(viewportId: string): void;
  crop(viewportId: string): void;
  design(viewportId: string): void;
  returnToViewport(): void;
  exit(): void;
}

let editor: SymbolEditor | null = null;

/** The app opens and leaves definitions; called once at start-up. */
export function registerSymbolEditor(e: SymbolEditor): void {
  editor = e;
}

/** Opens definition `index` (a name index) for editing. */
export function editSymbol(index: number): void {
  editor?.enter(index);
}

/** Edit Annotations: opens the annotations of sheet viewport `viewportId` for editing. */
export function editAnnotations(viewportId: string): void {
  editor?.annotate(viewportId);
}

/** Edit Crop: opens the crop of sheet viewport `viewportId` for editing. */
export function editCrop(viewportId: string): void {
  editor?.crop(viewportId);
}

/** Edit Design Layer: opens the design layer sheet viewport `viewportId` shows, with the viewport's visibilities. */
export function editDesignLayer(viewportId: string): void {
  editor?.design(viewportId);
}

/** Return to Viewport: leaves the viewport's design layer, back to the sheet and the view it was opened from. */
export function returnToViewport(): void {
  editor?.returnToViewport();
}

/** The sheet viewport `id` shows a design layer that Edit Design Layer can open, when nothing else is being edited; else null. */
export function designableViewport(id: string | null): string | null {
  const doc = store.session?.doc;
  if (!doc || id === null || store.symbolEdit || store.viewportDesign) return null;
  const info = doc.viewport(id);
  return info && info.layers.some((l) => l.visibility !== "hidden") ? id : null;
}

/** The sheet viewport `id` is, when its annotations can be opened (no symbol or annotations are open); else null. */
export function annotatableViewport(id: string | null): string | null {
  const doc = store.session?.doc;
  if (!doc || id === null || store.symbolEdit || store.viewportDesign) return null;
  return doc.object(id)?.type === VIEWPORT && doc.viewport(id) ? id : null;
}

/** The one selected sheet viewport, when its crop can be opened; else null. */
export function selectedViewport(): string | null {
  return store.selection.size === 1 ? annotatableViewport([...store.selection][0]) : null;
}

/** Leaves the symbol or viewport annotations being edited, if there are some. */
export function exitSymbol(): void {
  if (!store.symbolEdit) return;
  if (editor) editor.exit();
  else store.symbolEdit = null;
}

/** The definition of the one selected symbol instance, which Edit Symbol opens; null otherwise. */
export function selectedSymbol(): number | null {
  const doc = store.session?.doc;
  if (!doc || store.selection.size !== 1) return null;
  const [id] = store.selection;
  const o = doc.object(id);
  return o?.kind === "symbol" && o.symbol !== undefined ? o.symbol : null;
}

/** The bar over the drawing while a sheet viewport's design layer is edited: its name and Return to Viewport. */
export function mountDesignBar(wrap: HTMLElement): void {
  const name = h("span", { cls: "symbol-bar-name" });
  const back = editModeButton(UI_ICON.exitGroup, () => "Return to Viewport", returnToViewport, "btn small primary exit-group-btn");
  const label = h("span", { cls: "symbol-bar-label", text: "Editing viewport's design layer" });
  const bar = h("div", { cls: "symbol-bar", hidden: true, attrs: { role: "status" } }, label, name, back.el);
  editBars(wrap).append(bar);
  const sync = (): void => {
    const doc = store.session?.doc;
    bar.hidden = !store.viewportDesign || !doc;
    if (!store.viewportDesign || !doc) return;
    back.sync();
    name.textContent = doc.layers().find((l) => l.id === store.activeLayerId)?.name ?? "";
  };
  store.on(["session", "layer"], sync);
  sync();
}

/** The stack over the drawing that holds the Unhide Objects button and the Exit Symbol and Exit Group bars, made the first time it is asked for. */
export function editBars(wrap: HTMLElement): HTMLElement {
  const found = wrap.querySelector<HTMLElement>(":scope > .edit-bars");
  if (found) return found;
  const stack = h("div", { cls: "edit-bars" });
  wrap.append(stack);
  return stack;
}

/** The bar over the drawing while a symbol is being edited: its name and Exit Symbol. */
export function mountSymbolBar(wrap: HTMLElement): void {
  const name = h("span", { cls: "symbol-bar-name" });
  // small or large, as Window > Edit Group and Object Visibility Options says (exitGroup.ts)
  const exit = editModeButton(UI_ICON.exitGroup, () => (store.symbolEdit?.part === "crop" ? "Exit Crop" : store.symbolEdit?.viewport ? "Exit Viewport Annotation" : "Exit Symbol"), exitSymbol, "btn small primary exit-group-btn");
  const label = h("span", { cls: "symbol-bar-label", text: "Editing symbol" });
  const bar = h("div", { cls: "symbol-bar", hidden: true, attrs: { role: "status" } }, label, name, exit.el);
  editBars(wrap).append(bar);
  const sync = (): void => {
    const e = store.symbolEdit;
    const doc = store.session?.doc;
    bar.hidden = !e || !doc;
    if (!e || !doc) return;
    label.textContent = e.part === "crop" ? "Cropping viewport" : e.viewport ? "Annotating viewport" : "Editing symbol";
    exit.sync();
    name.textContent = e.viewport ? e.layer.name : symbolNameOf(doc, e.index);
  };
  store.on(["session", "layer"], sync);
  sync();
}
