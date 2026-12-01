// Rhino's New Layout dialog (Layout > New Layout, and the Layouts panel's New Layout button): a new
// sheet layer with a name and a page (paper size, orientation, width and height in mm, cm or inches),
// and up to four details on it. One detail fills the page inside a margin with the drawing from above
// (Top, a plan viewport). Two to four split the page into cells, taking Top, Front, Right and then
// Perspective in that order. Rodeo can cut Front and Right from the 3D model (orthoViews.ts, as Create
// Multiple Viewports does) when the drawing has 3D; Perspective has no code path here, so it is made as
// Top and the toast says so. The whole layout is one undo step.

import type { BBox, EditSession, PageSize, Pt, VwxDocument } from "../../../core/index.ts";
import { defaultSheetPage } from "../../../core/index.ts";
import { attempt, setActiveLayer, setSelection, zoomToSelection } from "../../../app/commands.ts";
import { firstFree, drawnBox, viewportClasses, viewportNamesTaken } from "../../../app/createViewport.ts";
import { appContext } from "../../../app/ext.ts";
import { h } from "../../../app/dom.ts";
import { t } from "../../../app/i18n.ts";
import { showDialog } from "../../../app/menubar.ts";
import { type OrthoView, orthoFrame, seenBox, viewName, type Method } from "../../../app/orthoViews.ts";
import { sectionView, type SectionDrawing } from "../../../app/sectionCut.ts";
import { addSectionViewport, sectionMeshes } from "../../../app/sectionViewport.ts";
import { store } from "../../../app/state.ts";
import { toast } from "../../../app/toast.ts";
import { millimetresPerUnit } from "../../../app/units.ts";
import "./layouts.css";

/** A paper size: its name and its sides in mm, the long side first. */
export interface PaperSize {
  readonly name: string;
  readonly long: number;
  readonly short: number;
}

/** Rhino's paper sizes (the names its New Layout dialog lists), long side first, mm. */
export const PAPER_SIZES: readonly PaperSize[] = [
  { name: "A0", long: 1189, short: 841 },
  { name: "A1", long: 841, short: 594 },
  { name: "A2", long: 594, short: 420 },
  { name: "A3", long: 420, short: 297 },
  { name: "A4", long: 297, short: 210 },
  { name: "A5", long: 210, short: 148 },
  { name: "Letter", long: 279.4, short: 215.9 },
  { name: "Legal", long: 355.6, short: 215.9 },
  { name: "Tabloid", long: 431.8, short: 279.4 },
  { name: "ANSI C", long: 559, short: 432 },
  { name: "ANSI D", long: 864, short: 559 },
  { name: "ANSI E", long: 1118, short: 864 },
  { name: "Arch A", long: 305, short: 229 },
  { name: "Arch B", long: 457, short: 305 },
  { name: "Arch C", long: 610, short: 457 },
  { name: "Arch D", long: 914, short: 610 },
  { name: "Arch E", long: 1219, short: 914 },
];

/** Two sizes within this many mm on each side are the same paper, in either orientation. */
const SAME_MM = 1;
/** the page margin around the details, mm */
const MARGIN_MM = 10;
/** the gap between details on a page, mm */
const GAP_MM = 10;
/** the margin a section viewport keeps round its drawing, mm (sectionViewport.ts' MARGIN_MM) */
const SECTION_MARGIN_MM = 10;
/** the smallest a detail's cell may be, mm: room for a drawing inside a section viewport's margins */
const MIN_CELL_MM = 3 * SECTION_MARGIN_MM;
/** drawing scales a detail is rounded up to, so a plan fits its cell at a whole scale */
const NICE_SCALES = [1, 2, 2.5, 5, 10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 5000, 10000, 25000, 50000, 100000];

/** The paper size a page is (either orientation), by its name ("A3"), or null. */
export function sizeName(page: PageSize): string | null {
  const long = Math.max(page.width, page.height);
  const short = Math.min(page.width, page.height);
  return PAPER_SIZES.find((p) => Math.abs(p.long - long) < SAME_MM && Math.abs(p.short - short) < SAME_MM)?.name ?? null;
}

type Units = "mm" | "cm" | "in";
/** mm in one of each unit */
const PER_UNIT: Record<Units, number> = { mm: 1, cm: 10, in: 25.4 };

/** A number in a unit, trimmed of the zeros a fixed format leaves. */
const shown = (mm: number, unit: Units): string => String(Number((mm / PER_UNIT[unit]).toFixed(unit === "mm" ? 1 : 3)));

/** A typed length in a unit as mm, or null when it isn't a positive number. */
function typed(text: string, unit: Units): number | null {
  const v = Number(text.trim());
  return Number.isFinite(v) && v > 0 ? v * PER_UNIT[unit] : null;
}

/** One detail's place on the sheet (mm, centred on the sheet's origin). */
interface Cell {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** The cells of a page with `n` details: one fills the page inside a margin; more split it into columns of two. */
export function cellsOf(page: PageSize, n: number): Cell[] {
  const cols = n === 1 ? 1 : 2;
  const rows = Math.ceil(n / 2);
  const w = (page.width - 2 * MARGIN_MM - (cols - 1) * GAP_MM) / cols;
  const hgt = (page.height - 2 * MARGIN_MM - (rows - 1) * GAP_MM) / rows;
  const cells: Cell[] = [];
  for (let i = 0; i < n; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x0 = -page.width / 2 + MARGIN_MM + col * (w + GAP_MM);
    const y1 = page.height / 2 - MARGIN_MM - row * (hgt + GAP_MM);
    cells.push({ x0, y0: y1 - hgt, x1: x0 + w, y1 });
  }
  return cells;
}

/** The scale that fits a drawing of `w` × `h` model units into a cell of `cw` × `ch` sheet mm, rounded up to a whole scale. */
function fitScale(w: number, h: number, cw: number, ch: number): number {
  const need = Math.max(w / cw, h / ch);
  return NICE_SCALES.find((s) => s >= need) ?? Math.ceil(need);
}

type Drawn = SectionDrawing & { box: BBox };

/** A detail as it will be made: a plan of the visible design layers, or a view cut from the 3D model with its drawing made already. */
type Detail =
  | { readonly kind: "plan"; readonly cell: Cell; readonly name: string; readonly scale: number; readonly at: Pt }
  | { readonly kind: "view"; readonly cell: Cell; readonly name: string; readonly drawing: Drawn; readonly scale: number; readonly at: Pt };

/** Rhino's detail order; Perspective has no code path here, so it is made as a plan. */
const ORDER: readonly ("top" | OrthoView)[] = ["top", "front", "right", "top"];

/** A detail's name, unused in the drawing (Top, Top-1 …). */
function nameFor(base: string, taken: Set<string>): string {
  const name = taken.has(base) ? firstFree(base, taken) : base;
  taken.add(name);
  return name;
}

/**
 * The details a new layout holds, planned before any change is made. Front and Right are cut from
 * the 3D model when the drawing has any (as Create Multiple Viewports does); otherwise, and for
 * Perspective, each is a plan of the visible design layers.
 */
/** `substituted`: the names of the details made as a plan instead of the view they name. */
function planDetails(doc: VwxDocument, page: PageSize, count: number): { details: Detail[]; substituted: string[] } {
  const views = ORDER.slice(0, count);
  const cells = cellsOf(page, count);
  const meshes = sectionMeshes();
  // imperial drawings take third angle projection, as Create Multiple Viewports does
  const mmPerUnit = millimetresPerUnit(doc.info.units);
  const method: Method = mmPerUnit === 25.4 || mmPerUnit === 304.8 ? "third" : "first";
  const designs = doc.layers().filter((l) => l.kind !== "sheet");
  const shownLayers = designs.filter((l) => l.visibility !== "hidden");
  const drawn = drawnBox(shownLayers.map((l) => l.id));
  const planScale = drawn ? 1 : designs[0]?.scale || 1;
  const planAt: Pt = drawn ? { x: (drawn.x0 + drawn.x1) / 2, y: (drawn.y0 + drawn.y1) / 2 } : { x: 0, y: 0 };
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes)
    for (let i = 0; i + 2 < m.triangles.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], m.triangles[i + k]);
        hi[k] = Math.max(hi[k], m.triangles[i + k]);
      }
  const taken = viewportNamesTaken(doc);
  const details: Detail[] = [];
  const substituted: string[] = [];
  views.forEach((view, i) => {
    const cell = cells[i];
    const cw = cell.x1 - cell.x0;
    const ch = cell.y1 - cell.y0;
    if (view !== "top" && meshes.length) {
      const d = sectionView(meshes, orthoFrame(view, method, lo, hi));
      if (d.box) {
        const box = seenBox(view, method, lo, hi);
        // a section viewport keeps a margin round its drawing (sectionViewport.ts), so the drawing fits inside it
        const scale = fitScale(box.x1 - box.x0, box.y1 - box.y0, Math.max(1, cw - 2 * SECTION_MARGIN_MM), Math.max(1, ch - 2 * SECTION_MARGIN_MM));
        const at = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
        details.push({ kind: "view", cell, name: nameFor(viewName(view, method), taken), drawing: { ...d, box }, scale, at });
        return;
      }
    }
    // no 3D to cut the view from, or Perspective (no code path yet): a plan
    if (i === 3) substituted.push("Perspective");
    else if (view !== "top") substituted.push(viewName(view, method));
    const scale = drawn ? fitScale(drawn.x1 - drawn.x0, drawn.y1 - drawn.y0, cw, ch) : planScale;
    details.push({ kind: "plan", cell, name: nameFor("Top", taken), scale, at: planAt });
  });
  return { details, substituted };
}

/** Makes the details on a sheet layer; returns their viewport ids. Runs inside the layout's undo step. */
function addDetails(s: EditSession, sheetId: string, details: readonly Detail[]): string[] {
  const doc = s.doc;
  const designs = doc.layers().filter((l) => l.kind !== "sheet" && l.visibility !== "hidden");
  const layers = designs.map((l) => ({ id: l.id, visibility: l.visibility }));
  const ids: string[] = [];
  for (const d of details) {
    const mid = { x: (d.cell.x0 + d.cell.x1) / 2, y: (d.cell.y0 + d.cell.y1) / 2 };
    if (d.kind === "view") {
      ids.push(addSectionViewport(s, sheetId, { drawing: d.drawing, scale: d.scale, mid, at: d.at, name: d.name, label: null, outside: true }));
      continue;
    }
    const id = s.createViewport(sheetId, {
      scale: d.scale,
      box: { x0: d.cell.x0, y0: d.cell.y0, x1: d.cell.x1, y1: d.cell.y1 },
      at: d.at,
      layers,
      classes: viewportClasses(doc),
      classIndex: store.activeClassIndex,
    });
    s.setObjectName(id, d.name);
    ids.push(id);
  }
  return ids;
}

/** File > New Layout: the dialog, then the sheet layer with its page and details. */
export async function newLayoutDialog(): Promise<void> {
  const session = store.session;
  if (!session) return;
  const doc = session.doc;
  const units = doc.info.units;
  const names = new Set(doc.layers().map((l) => l.name));
  let n = 1;
  while (names.has(`Layout ${n}`)) n++;
  const start = defaultSheetPage(units);
  // inches and feet drawings start in inches, as their fields read
  let unit: Units = millimetresPerUnit(units) === 25.4 || millimetresPerUnit(units) === 304.8 ? "in" : "mm";

  const input = (label: string, value: string): HTMLInputElement =>
    h("input", { cls: "menu-dialog-input", attrs: { type: "text", "aria-label": label, spellcheck: "false", inputmode: "decimal" }, value });
  const field = (label: string, control: HTMLElement): HTMLElement => h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: t(label) }), control);

  const nameBox = input(t("Name"), `Layout ${n}`);
  const sizeOpts = [...PAPER_SIZES.map((p) => ({ value: p.name, label: p.name })), { value: "custom", label: t("Custom") }];
  const size = h("select", { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": t("Size") } }, ...sizeOpts.map((o) => h("option", { value: o.value, text: o.label })));
  const portrait = h("input", { attrs: { type: "radio", name: "rh-layout-orientation", value: "portrait" } });
  const landscape = h("input", { attrs: { type: "radio", name: "rh-layout-orientation", value: "landscape" } });
  const orient = h("div", { cls: "rh-layout-orient" }, h("label", {}, portrait, ` ${t("Portrait")}`), h("label", {}, landscape, ` ${t("Landscape")}`));
  const widthBox = input(t("Width"), "");
  const heightBox = input(t("Height"), "");
  const unitSel = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": t("Units") } },
    ...(["mm", "cm", "in"] as const).map((u) => h("option", { value: u, text: u === "in" ? "inches" : u === "cm" ? "centimeters" : "millimeters" })),
  );
  const countSel = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": t("Initial Detail Count") } },
    ...[1, 2, 3, 4].map((c) => h("option", { value: String(c), text: String(c) })),
  );

  // the page in mm, as the fields last showed it
  let page: PageSize = { width: start.width, height: start.height };
  const show = (): void => {
    widthBox.value = shown(page.width, unit);
    heightBox.value = shown(page.height, unit);
    size.value = sizeName(page) ?? "custom";
    const isLandscape = page.width >= page.height;
    landscape.checked = isLandscape;
    portrait.checked = !isLandscape;
  };
  const turn = (landscapeNow: boolean): void => {
    const long = Math.max(page.width, page.height);
    const short = Math.min(page.width, page.height);
    page = landscapeNow ? { width: long, height: short } : { width: short, height: long };
  };
  size.addEventListener("change", () => {
    const p = PAPER_SIZES.find((x) => x.name === size.value);
    if (p) {
      turn(landscape.checked);
      page = landscape.checked ? { width: p.long, height: p.short } : { width: p.short, height: p.long };
      show();
    }
  });
  const onOrient = (): void => {
    turn(landscape.checked);
    show();
  };
  portrait.addEventListener("change", onOrient);
  landscape.addEventListener("change", onOrient);
  const onSize = (): void => {
    const w = typed(widthBox.value, unit);
    const hg = typed(heightBox.value, unit);
    if (w && hg) page = { width: w, height: hg };
    show();
  };
  widthBox.addEventListener("change", onSize);
  heightBox.addEventListener("change", onSize);
  unitSel.addEventListener("change", () => {
    unit = unitSel.value as Units;
    show();
  });
  unitSel.value = unit;
  show();

  const value = await showDialog<{ name: string; page: PageSize; count: number }>({
    title: t("New Layout"),
    okLabel: t("OK"),
    body: [
      h("div", { cls: "rh-layout-dialog" }, field("Name", nameBox), field("Size", size), field("Orientation", orient), field("Width", widthBox), field("Height", heightBox), field("Units", unitSel), field("Initial Detail Count", countSel)),
    ],
    check: () => {
      const name = nameBox.value.trim();
      if (!name) return { error: t("Give the layout a name."), focus: nameBox };
      if (names.has(name)) return { error: t("A layout has that name already."), focus: nameBox };
      const w = typed(widthBox.value, unit);
      const hg = typed(heightBox.value, unit);
      if (!w || !hg) return { error: t("Width and height must be positive numbers."), focus: widthBox };
      const cells = cellsOf({ width: w, height: hg }, Number(countSel.value));
      if (cells.some((c) => c.x1 - c.x0 < MIN_CELL_MM || c.y1 - c.y0 < MIN_CELL_MM)) return { error: t("The page is too small for that many details."), focus: widthBox };
      return { value: { name, page: { width: w, height: hg }, count: Number(countSel.value) } };
    },
  });
  if (!value || store.session !== session) return;

  const { details, substituted } = planDetails(doc, value.page, value.count);
  const made = attempt("New Layout", (s) =>
    s.batch(() => {
      const sheetId = s.createLayer(value.name, "sheet");
      s.setSheetPage(sheetId, value.page);
      const ids = addDetails(s, sheetId, details);
      return { sheetId, ids };
    }),
  );
  if (!made) return;
  setActiveLayer(made.value.sheetId);
  setSelection(made.value.ids);
  const ctx = appContext();
  if (ctx && made.value.ids.length) zoomToSelection(ctx.scene, ctx.view);
  if (substituted.length) toast(`Made as Top: ${substituted.join(", ")}.`, "info");
}
