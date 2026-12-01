// Rhino's Properties panel, which is Rodeo's Object Info palette under the Rhino look's name. This
// module adds Rhino's Properties pages to Object Info through the extension seams in app/ext.ts:
// with nothing selected, a model viewport's Viewport and Camera sections (the active layer is a
// design layer) or a layout's Layout section (the active layer is a sheet layer); for a selected
// viewport on a sheet, its Detail section (Rhino's detail: title, scale, projection). Every section
// is null unless the Rhino look is on, so the other looks' Object Info is unchanged.
import { defaultSheetPage, type LayerInfo, type ObjectInfo, type VwxDocument } from "../../../core/index.ts";
import { attempt } from "../../../app/commands.ts";
import { h } from "../../../app/dom.ts";
import { appContext, registerEmptyInfoSection, registerInfoSection } from "../../../app/ext.ts";
import { t } from "../../../app/i18n.ts";
import { runCommand } from "../../../app/looks/commands.ts";
import { foldingSection } from "../../../app/panels/sections.ts";
import { layerInfo, store } from "../../../app/state.ts";
import { formatLength, parseLength } from "../../../app/units.ts";
import type { CameraState } from "../../../app/view3d.ts";
import { RENDER_MODES } from "../../../app/viewbar.ts";
import { activePaneIndex, activePaneRect, multiPane, paneKind, paneNameOf } from "../../../app/viewPanes.ts";
import "./properties.css";

/**
 * Half the height of the 3:2 frame (36 × 24 mm) a lens length is set on, mm. The camera's view angle
 * is vertical, so the half-angle's tangent is half the 24 mm height over the lens: lens = 12 / tan(fov / 2).
 * (18 would be half the 36 mm width, right only for a horizontal angle.)
 */
const HALF_FRAME_HEIGHT_MM = 12;

/** The lens length (mm) of a vertical view angle (degrees). */
function lensOf(fovDeg: number): number {
  return HALF_FRAME_HEIGHT_MM / Math.tan((fovDeg * Math.PI) / 360);
}

/** The vertical view angle (degrees) of a lens length (mm): the inverse of lensOf. */
function fovOf(lens: number): number {
  return (2 * Math.atan(HALF_FRAME_HEIGHT_MM / lens) * 180) / Math.PI;
}

/** Rhino's properties show only when the Rhino look is on. */
function rhinoLook(): boolean {
  return document.documentElement.dataset.look === "rhino";
}

/** The document's units, for lengths. */
function units(): string | undefined {
  return store.session?.doc.info.units;
}

/** Whether pane `idx` shows the 3D view: the active pane among several, else the view on screen. */
function showing3d(idx: number): boolean {
  return multiPane() && idx >= 0 ? paneKind(idx) === "3d" : store.view3d;
}

/** A row of Object Info's kind: a label and its control. */
function field(label: string, control: Node): HTMLElement {
  return h("label", { cls: "field" }, h("span", { cls: "field-label", text: label }), control);
}

/** A read-only value in a row. */
function value(text: string): HTMLElement {
  return h("span", { cls: "value", text });
}

/** A text input that commits on change and goes back to `value` when `commit` refuses it. */
function textBox(current: string, commit: (v: string) => boolean): HTMLInputElement {
  const input = h("input", { cls: "info-text", value: current, attrs: { type: "text" } });
  input.addEventListener("change", () => {
    if (input.value !== current && !commit(input.value)) input.value = current;
  });
  return input;
}

/** A number input that goes back to `current` when `commit` refuses the new number. */
function numberBox(current: number, commit: (v: number) => boolean, decimals = 2): HTMLInputElement {
  const shown = String(Math.round(current * 10 ** decimals) / 10 ** decimals);
  const input = h("input", { cls: "num", value: shown, attrs: { type: "number", step: "any" } });
  input.addEventListener("change", () => {
    const v = input.value.trim() === "" ? NaN : Number(input.value);
    if (!Number.isFinite(v) || !commit(v)) input.value = shown;
  });
  return input;
}

/** A length input in the drawing's units (typed lengths are read as parseLength reads them); back to `mm` when refused. */
function lengthBox(mm: number, commit: (mm: number) => boolean): HTMLInputElement {
  const shown = formatLength(mm, units());
  const input = h("input", { cls: "num", value: shown, attrs: { type: "text", inputmode: "decimal" } });
  input.addEventListener("change", () => {
    const v = parseLength(input.value, units());
    if (v === null || !commit(v)) input.value = shown;
  });
  return input;
}

/** The 3D view on screen, when a model viewport is the current view: null in a sheet layer or with no 3D view. */
function modelView(): { threeD: boolean; idx: number } | null {
  if (!rhinoLook()) return null;
  if (layerInfo(store.activeLayerId)?.kind !== "design") return null;
  const idx = activePaneIndex();
  return { threeD: showing3d(idx), idx };
}

// ---- nothing selected, a model viewport current ----------------------------

/** Viewport: the active pane's title and size, its projection and display mode. */
function viewportSection(): HTMLElement | null {
  const view = modelView();
  if (!view) return null;
  const ctx = appContext();
  const v3 = view.threeD ? (ctx?.view3d() ?? null) : null;
  const el: HTMLElement | null = v3 ? v3.domElement : (ctx?.canvas ?? null);
  const rect = activePaneRect() ?? el?.getBoundingClientRect() ?? null;
  const title = view.idx >= 0 ? paneNameOf(view.idx) : "";

  // a plan is always parallel, so its projection is greyed; the 3D view's is Rodeo's Orthogonal or a lens
  const projection = h(
    "select",
    { cls: "select" },
    h("option", { text: t("Parallel"), attrs: { value: "parallel" } }),
    h("option", { text: t("Perspective"), attrs: { value: "perspective" } }),
  );
  projection.setAttribute("aria-label", t("Projection"));
  const syncProjection = (): void => {
    projection.value = store.viz3d.projection === "orthogonal" ? "parallel" : "perspective";
  };
  syncProjection();
  projection.disabled = !view.threeD;
  if (!view.threeD) projection.title = t("A plan is always parallel");
  projection.addEventListener("change", () => {
    runCommand({ menu: projection.value === "parallel" ? "View › Projection › Orthogonal" : "View › Projection › Normal Perspective" });
    syncProjection();
    // Object Info does not redraw on a projection change: the lens field follows it here
    const lensBox = document.querySelector<HTMLInputElement>('.info input[aria-label="Lens Length"]');
    if (lensBox) lensBox.disabled = store.viz3d.projection !== "perspective";
  });

  const mode = view.threeD && ctx ? ctx.renderMode() : null;
  const modeRow = mode === null ? undefined : RENDER_MODES.find(([m]) => m === mode);
  const modeText = mode === null ? t("2D Plan") : t(modeRow ? modeRow[1] : "");

  return foldingSection(
    "objectInfo",
    t("Viewport"),
    field(t("Title"), value(title)),
    field(t("Width"), value(rect ? `${Math.round(rect.width)} px` : "")),
    field(t("Height"), value(rect ? `${Math.round(rect.height)} px` : "")),
    field(t("Projection"), projection),
    field(t("Display mode"), value(modeText)),
  );
}

/**
 * Camera: the 3D view's lens and where its camera stands and looks, in the drawing's units. Lens
 * length is set through the view's field of view; it is editable only in perspective (a parallel
 * view has no lens). Left out of a plan pane.
 */
function cameraSection(): HTMLElement | null {
  const view = modelView();
  if (!view || !view.threeD) return null;
  const v3 = appContext()?.view3d() ?? null;
  if (!v3) return null;
  const c = v3.cameraState();
  const perspective = store.viz3d.projection === "perspective";

  const setCamera = (patch: Partial<CameraState>): boolean => {
    const now = v3.cameraState();
    v3.setCameraState({ ...now, ...patch });
    return true;
  };
  const setAxis = (key: "position" | "target", axis: number, mm: number): boolean => {
    const now = v3.cameraState();
    const point: [number, number, number] = [now[key][0], now[key][1], now[key][2]];
    point[axis] = mm;
    return setCamera({ [key]: point });
  };

  const lens = numberBox(
    lensOf(c.fov),
    (v) => {
      if (!(v > 0)) return false;
      return setCamera({ fov: fovOf(v) });
    },
    1,
  );
  lens.disabled = !perspective;
  lens.setAttribute("aria-label", t("Lens Length"));
  if (!perspective) lens.title = t("A parallel view has no lens length");

  const axes = ["X", "Y", "Z"];
  const location = axes.map((a, i) => field(t(`${a} Location`), lengthBox(c.position[i], (mm) => setAxis("position", i, mm))));
  const target = axes.map((a, i) => field(t(`${a} Target`), lengthBox(c.target[i], (mm) => setAxis("target", i, mm))));

  return foldingSection(
    "objectInfo",
    t("Camera"),
    field(t("Lens Length"), h("span", { cls: "rh-prop-scale" }, lens, h("span", { cls: "rh-prop-unit", text: "mm" }))),
    ...location,
    ...target,
  );
}

// ---- nothing selected, a layout showing ------------------------------------

/** Layout: the sheet layer's name, its size and Page Setup. */
function layoutSection(): HTMLElement | null {
  if (!rhinoLook()) return null;
  const layer: LayerInfo | undefined = layerInfo(store.activeLayerId);
  if (layer?.kind !== "sheet") return null;
  const page = layer.page ?? defaultSheetPage(units());
  const editable = layer.canHoldPage === true;

  const title = textBox(layer.name, (v) => {
    const name = v.trim();
    if (name === "") return false;
    return attempt("Rename Layout", (s) => s.renameLayer(layer.id, name, layer.title)) !== null;
  });
  title.disabled = !editable;

  const width = lengthBox(page.width, (w) => {
    if (!(w > 0) || !editable) return false;
    return attempt("Layout Size", (s) => s.setSheetPage(layer.id, { width: w, height: page.height })) !== null;
  });
  const height = lengthBox(page.height, (hgt) => {
    if (!(hgt > 0) || !editable) return false;
    return attempt("Layout Size", (s) => s.setSheetPage(layer.id, { width: page.width, height: hgt })) !== null;
  });
  width.disabled = !editable;
  height.disabled = !editable;

  const edit = h("button", { cls: "btn small", text: t("Edit…"), title: t("Page Setup") });
  edit.disabled = !editable;
  edit.addEventListener("click", () => runCommand({ menu: "File › Page Setup…" }));

  return foldingSection(
    "objectInfo",
    t("Layout"),
    field(t("Title"), title),
    field(t("Layout Width"), width),
    field(t("Layout Height"), height),
    h("div", { cls: "row-end" }, edit),
  );
}

// ---- a selected detail ------------------------------------------------------

/**
 * Detail: a viewport on a sheet, as Rhino's Properties show it. Its title, its scale as Rhino words it
 * ("1 mm on layout = N mm in model", N editable and set through setViewportScale), and its projection
 * (Plan for a live plan, else Parallel). Rodeo's own Viewport fields follow it.
 */
function detailSection(doc: VwxDocument, o: ObjectInfo): HTMLElement | null {
  if (!rhinoLook()) return null;
  const vp = doc.viewport(o.id);
  if (!vp) return null;
  if (doc.layers().find((l) => l.id === o.layerId)?.kind !== "sheet") return null;

  const title = textBox(vp.name, (v) => attempt("Name", (s) => s.setObjectName(o.id, v.trim())) !== null);
  title.setAttribute("aria-label", t("Title"));
  const scale = numberBox(
    vp.scale,
    (n) => {
      if (!(n > 0)) return false;
      return attempt("Viewport Scale", (s) => s.setViewportScale(o.id, n)) !== null;
    },
    3,
  );
  scale.setAttribute("aria-label", t("Scale"));

  return foldingSection(
    "objectInfo",
    t("Detail"),
    field(t("Title"), title),
    field(
      t("Scale"),
      h(
        "span",
        { cls: "rh-prop-scale" },
        h("span", { cls: "rh-prop-unit", text: t("1 mm on layout =") }),
        scale,
        h("span", { cls: "rh-prop-unit", text: t("mm in model") }),
      ),
    ),
    field(t("Projection"), value(vp.plan ? t("Plan") : t("Parallel"))),
  );
}

registerEmptyInfoSection(() => viewportSection());
registerEmptyInfoSection(() => cameraSection());
registerEmptyInfoSection(() => layoutSection());
// first, so a detail's Rhino properties sit above Rodeo's own viewport fields
registerInfoSection((doc, o) => detailSection(doc, o), "first");
