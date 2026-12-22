// View › Work Like: a table of the drawing's classes the way the look's application lists its layers
// (Rhino's Layers panel, AutoCAD's Layer Properties Manager, SketchUp's Tags list). Rows are Rodeo's
// classes. Every change goes through the same class commands the Classes panel uses (setActiveClass,
// setClassVisibility, createClass, renameClass, deleteClass), so undo, the other panels and the drawing
// all see it, and the table re-reads the drawing whenever it changes.
// The Rhino style adds Rhino's toolbar, a sublayer tree ("Walls-Exterior" under "Walls"), a Material
// column, filters, a search field, a status line and a right-click menu. Those run only in that style.

import type { ClassInfo, LineType, Visibility, VwxDocument } from "@rodeo.build/vwx";
import { attempt, setActiveClass, setSelection } from "../../commands.ts";
import { editInline, h } from "../../dom.ts";
import { type Row, menuButton, openContextMenu } from "../../menu.ts";
import { confirmDialog } from "../../menubar.ts";
import { freeName } from "../../panels/common.ts";
import { rowsActedOn, samePicks } from "../../rowSelection.ts";
import { t } from "../../i18n.ts";
import { store } from "../../state.ts";
import { toast } from "../../toast.ts";
import type { LayerColumn, LookPanel } from "../types.ts";
import "./layerTable.css";

export type LayerTableSpec = Extract<LookPanel, { kind: "layerTable" }>;

type Style = LayerTableSpec["style"];

/** A column the table can show: the look's LayerColumn list, plus Rhino's Material column. */
type Col = LayerColumn | "material";

/** The name Rodeo's own class None goes by in the document. */
const NONE_NAME = "None";
const MM_PER_MIL = 0.0254;

/** A column's width in its grid. The name column takes what is left. */
const WIDTH: Record<Col, string> = {
  current: "50px",
  visible: "36px",
  lock: "40px",
  color: "44px",
  material: "84px",
  name: "minmax(60px, 1fr)",
  linetype: "84px",
  lineweight: "90px",
  count: "56px",
};

/** Rhino's Layers panel is narrow: its columns are packed tighter than the other styles'. */
const RHINO_WIDTH: Partial<Record<Col, string>> = {
  current: "20px",
  visible: "24px",
  lock: "24px",
  color: "28px",
  material: "70px",
  // the name column's width comes from --lt-name-w: 130px plus the deepest sublayer's indent
  name: "minmax(var(--lt-name-w), 1fr)",
  linetype: "70px",
  lineweight: "70px",
};
/** Rhino's name column's minimum width in px, before a sublayer's indent. */
const RHINO_NAME_MIN = 130;
/** The px a sublayer is indented by per level. */
const RHINO_INDENT = 14;

/** Illustrator's Layers panel packs its columns tighter: eye, lock, name, then the 8 px colour square. */
const ILLUSTRATOR_WIDTH: Partial<Record<Col, string>> = {
  visible: "26px",
  lock: "26px",
  name: "minmax(60px, 1fr)",
  color: "26px",
};

/** Rhino's column order: Name, Current, On, Lock, Color, Material, Linetype, Print Width. */
const RHINO_ORDER: readonly Col[] = ["name", "current", "visible", "lock", "color", "material", "linetype", "lineweight"];

/** Rhino's Filters menu, in its order. */
type RhinoFilter = "all" | "on" | "off" | "locked" | "unlocked" | "withObjects" | "empty" | "selected";
const RHINO_FILTERS: readonly (readonly [RhinoFilter, string])[] = [
  ["all", "All Layers"],
  ["on", "On Layers"],
  ["off", "Off Layers"],
  ["locked", "Locked Layers"],
  ["unlocked", "Unlocked Layers"],
  ["withObjects", "Layers with Objects"],
  ["empty", "Empty Layers"],
  ["selected", "Selected Layers"],
];

/** The titles each style shows over its columns. A column without a title is not shown in that style. */
const TITLES: Record<Style, Partial<Record<Col, string>>> = {
  rhino: { name: "Name", current: "Current", visible: "On", lock: "Lock", color: "Color", material: "Material", linetype: "Linetype", lineweight: "Print Width", count: "Objects" },
  autocad: { current: "Status", name: "Name", visible: "On", lock: "Lock", color: "Color", linetype: "Linetype", lineweight: "Lineweight" },
  sketchup: { visible: "", name: "Name", linetype: "Dashes", color: "Color" },
  illustrator: { visible: "", lock: "", name: "Name", color: "" },
};

/** SketchUp's Tags list shows only these columns, in this order. */
const SKETCHUP_COLUMNS: readonly Col[] = ["visible", "name", "linetype", "color"];

/** Each style's row height in px. */
const ROW_HEIGHT: Record<Style, number> = { rhino: 20, autocad: 22, sketchup: 26, illustrator: 28 };

/** Words each style's buttons and search field use for a layer (SketchUp says tag). */
const WORDS: Record<Style, { add: string; del: string; search: string; noun: string }> = {
  rhino: { add: "New Layer", del: "Delete", search: "Filter layers", noun: "layers" },
  autocad: { add: "New Layer", del: "Delete Layer", search: "Search for layer", noun: "layers" },
  sketchup: { add: "Add Tag", del: "Delete Tag", search: "Search for tag", noun: "tags" },
  illustrator: { add: "Create New Layer", del: "Delete Selection", search: "", noun: "layers" },
};

/** Wraps path markup in the 16px line-icon frame: stroke currentColor, no fill. */
function icon(body: string): string {
  return `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** Icons drawn for this table: each shows what its command does. */
const ICON = {
  newLayer: icon('<path d="M3.5 1.8h5.4l3.6 3.6v3.1"/><path d="M3.5 1.8v12.4h4.6"/><path d="M11.5 10.5v4.5M9.25 12.75h4.5"/>'),
  plus: icon('<path d="M8 2.5v11M2.5 8h11"/>'),
  trash: icon('<path d="M2.5 4.5h11M6.25 4.5V2.8h3.5v1.7M4 4.5l.7 9h6.6l.7-9"/>'),
  check: icon('<path d="M2.8 8.6l3.2 3.1 7.2-7.4"/>'),
  bulb: icon('<path d="M5.6 10.6C4.4 9.8 3.7 8.6 3.7 7.2a4.3 4.3 0 0 1 8.6 0c0 1.4-.7 2.6-1.9 3.4v1.2H5.6z"/><path d="M6.4 13.9h3.2"/>'),
  eye: icon('<path d="M1.5 8c1.6-2.7 3.7-4.2 6.5-4.2S12.9 5.3 14.5 8c-1.6 2.7-3.7 4.2-6.5 4.2S3.1 10.7 1.5 8z"/><circle cx="8" cy="8" r="2"/>'),
  eyeOff: icon('<path d="M1.5 8c1.6-2.7 3.7-4.2 6.5-4.2S12.9 5.3 14.5 8c-1.6 2.7-3.7 4.2-6.5 4.2S3.1 10.7 1.5 8z"/><circle cx="8" cy="8" r="2"/><path d="M2.5 13.5l11-11"/>'),
  lockClosed: icon('<rect x="3.2" y="7.2" width="9.6" height="6.6" rx="1.2"/><path d="M5.3 7.2V5.2a2.7 2.7 0 0 1 5.4 0v2"/>'),
  lockOpen: icon('<rect x="3.2" y="7.2" width="9.6" height="6.6" rx="1.2"/><path d="M5.3 7.2V5.2a2.7 2.7 0 0 1 5.2-1"/>'),
  emptyBox: icon('<rect x="3.5" y="3.5" width="9" height="9" rx="1"/>'),
  // Rhino's toolbar: a sublayer is a small layer sheet with a bent arrow, a change is an arrow into a
  // box, a copy is two overlapped sheets, up and down are arrows, filters a funnel, tools a wrench.
  newSublayer: icon('<path d="M2 2.5h4.5l2.8 2.8v2"/><path d="M2 2.5v11h4"/><path d="M9.5 9.5h4.5M12 7.2v4.6"/>'),
  changeLayer: icon('<path d="M2 8h6.5M6 5.5 8.5 8 6 10.5"/><rect x="9.5" y="5" width="5" height="6" rx="0.8"/>'),
  copyLayer: icon('<rect x="2.5" y="2.5" width="7" height="7" rx="0.8"/><path d="M6.5 6.5v7h7v-7z"/>'),
  moveUp: icon('<path d="M8 13V3M4 7l4-4 4 4"/>'),
  moveDown: icon('<path d="M8 3v10M4 9l4 4 4-4"/>'),
  filter: icon('<path d="M2.5 3h11L9.5 8.5V13l-3 1.5V8.5z"/>'),
  tools: icon('<path d="M10.5 2.5a3 3 0 0 0-2.8 4L3.2 11.9a1.4 1.4 0 0 0 2 2l5.4-4.5a3 3 0 0 0 4-2.8L12.5 8 10.8 6.3 12 5.1z"/>'),
  /** the disclosure triangle, pointing right; the open one is turned down by the CSS */
  twisty: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M3 1.8 7.8 5 3 8.2z" fill="currentColor"/></svg>',
};

/** The columns a style shows, in the order the spec gives them; the name always shows. */
function columnsFor(spec: LayerTableSpec): Col[] {
  if (spec.style === "rhino") return RHINO_ORDER.filter((c) => c === "material" || spec.columns.includes(c as LayerColumn));
  const wanted = spec.style === "sketchup" ? SKETCHUP_COLUMNS.filter((c) => c === "name" || spec.columns.includes(c as LayerColumn)) : spec.columns.filter((c) => c in TITLES[spec.style]);
  return wanted.includes("name") ? wanted : [...wanted, "name"];
}

/** A class's name as the table shows it: None under the look's own word for it. */
function displayName(c: ClassInfo, none: string): string {
  return c.name === NONE_NAME ? none : c.name;
}

/** The colour a class draws with, as a CSS colour (transparent when the drawing gives none). */
function classColor(c: ClassInfo): string {
  return c.attrs ? store.session?.doc.color(c.attrs.penFore) ?? "transparent" : "transparent";
}

/** The linetype a class draws with: its dash style's name, or Continuous for a solid line. */
function linetypeName(c: ClassInfo, lineTypes: readonly LineType[]): string {
  const style = c.attrs?.lineStyle ?? 2;
  if (style === 0) return "None";
  if (style < 0) return lineTypes.find((t) => t.style === style)?.name ?? "Continuous";
  return "Continuous";
}

/** The lineweight a class draws with, in mm (Default when the class has none set). */
function lineweightName(c: ClassInfo): string {
  const mils = c.attrs?.lineWeight ?? 0;
  return mils <= 0 ? "Default" : `${(mils * MM_PER_MIL).toFixed(2)} mm`;
}

/**
 * The class a "-" name is a sublayer of: the nearest name before a "-" that is a class too, so
 * "Walls-Exterior-Doors" sits under "Walls-Exterior" or, failing that, under "Walls". Null when none is.
 */
function parentName(name: string, names: ReadonlySet<string>): string | null {
  let p = name;
  for (let i = p.lastIndexOf("-"); i > 0; i = p.lastIndexOf("-")) {
    p = p.slice(0, i);
    if (names.has(p)) return p;
  }
  return null;
}

/** One row of Rhino's tree: the class, how far it is indented, whether it has sublayers, its name under its parent. */
interface TreeRow {
  readonly c: ClassInfo;
  readonly depth: number;
  readonly kids: boolean;
  readonly leaf: string;
  /** under a collapsed parent: left out of the list while the tree is shown */
  readonly hidden: boolean;
}

/**
 * Rhino's layer tree: each class under its parent, in the drawing's own order. `flat` shows every
 * row (a search or a filter is on), so a match under a collapsed parent still shows.
 */
function treeRows(list: readonly ClassInfo[], isOpen: (name: string) => boolean, flat: boolean): TreeRow[] {
  const names = new Set(list.map((c) => c.name));
  const parentOf = new Map<string, string | null>(list.map((c) => [c.name, parentName(c.name, names)]));
  const kids = new Map<string, ClassInfo[]>();
  const roots: ClassInfo[] = [];
  for (const c of list) {
    const p = parentOf.get(c.name) ?? null;
    if (p === null) roots.push(c);
    else {
      const k = kids.get(p);
      if (k) k.push(c);
      else kids.set(p, [c]);
    }
  }
  const out: TreeRow[] = [];
  const walk = (c: ClassInfo, depth: number, closedAbove: boolean): void => {
    const children = kids.get(c.name) ?? [];
    const p = parentOf.get(c.name) ?? null;
    const leaf = p === null ? c.name : c.name.slice(p.length + 1);
    out.push({ c, depth, kids: children.length > 0, leaf, hidden: !flat && closedAbove });
    const closed = children.length > 0 && !isOpen(c.name);
    for (const k of children) walk(k, depth + 1, closedAbove || closed);
  };
  for (const r of roots) walk(r, 0, false);
  return out;
}

/** Fills `into` with the table and keeps it up to date; returns the call that takes it down. */
export function mountLayerTable(into: HTMLElement, spec: LayerTableSpec): () => void {
  const rhino = spec.style === "rhino";
  const cols = columnsFor(spec);
  const widths = spec.style === "illustrator" ? ILLUSTRATOR_WIDTH : rhino ? RHINO_WIDTH : WIDTH;
  const template = cols.map((c) => widths[c] ?? WIDTH[c]).join(" ");
  const titles = TITLES[spec.style];
  const words = WORDS[spec.style];
  const rowHeight = ROW_HEIGHT[spec.style];
  const illustrator = spec.style === "illustrator";
  let filter = "";
  // the rows picked in the table: several with Shift and ⌘ or Ctrl, as each of these applications does
  const picked = new Set<number>();
  // the row the last pick landed on: the class Change Object Layer and the other rhino commands use
  let anchor: number | null = null;
  // Rhino: the sublayer parents folded shut, by name; the parents in the drawing, for Expand/Collapse
  const collapsed = new Set<string>();
  let parents = new Set<string>();
  let filterMode: RhinoFilter = "all";
  // the class indexes of the rows on screen, in order, for Shift-click ranges
  let shownIdx: number[] = [];
  // Rhino: the names of the textures classes use, by index, for the Material column
  let textureNames = new Map<number, string>();

  const root = h("div", { cls: "lk-layer-table", attrs: { "data-style": spec.style } });
  root.style.setProperty("--lt-row-h", `${rowHeight}px`);
  if (rhino) {
    // Rhino's table scrolls sideways: its width is the fixed columns plus the name column
    const fixed = cols.filter((c) => c !== "name").reduce((sum, c) => sum + parseFloat(RHINO_WIDTH[c] ?? "0"), 0);
    root.style.setProperty("--lt-fixed-w", `${fixed}px`);
    root.style.setProperty("--lt-name-w", `${RHINO_NAME_MIN}px`);
  }
  const caption = h("div", { cls: "lt-caption" });

  /** A tool button with no action yet; the caller adds one, or a menu. */
  const iconButton = (svg: string, title: string): HTMLButtonElement =>
    h("button", { cls: "lt-tool", html: svg, title, attrs: { type: "button", "aria-label": title } });
  const toolButton = (svg: string, title: string, onClick: () => void): HTMLButtonElement => {
    const b = iconButton(svg, title);
    b.addEventListener("click", onClick);
    return b;
  };
  const search = h("input", { cls: "lt-search", attrs: { type: "search", placeholder: words.search, "aria-label": words.search } });
  const addBtn = toolButton(spec.style === "sketchup" ? ICON.plus : ICON.newLayer, rhino ? t(words.add) : words.add, () => newClass());
  const delBtn = toolButton(ICON.trash, rhino ? t(words.del) : words.del, () => void deleteSelected());
  const setBtn = spec.style === "autocad" ? toolButton(ICON.check, "Set Current", () => makeSelectedCurrent()) : null;
  const sep = (): HTMLElement => h("span", { cls: "lt-sep" });

  // Rhino's toolbar, in its order (see the notes at each button)
  const subBtn = rhino ? toolButton(ICON.newSublayer, t("New Sublayer"), () => newSublayer()) : null;
  const changeBtn = rhino ? toolButton(ICON.changeLayer, t("Change Object Layer"), () => changeObjects()) : null;
  const copyBtn = rhino ? toolButton(ICON.copyLayer, t("Copy Objects to Layer"), () => copyObjects()) : null;
  // Rodeo keeps classes in the drawing's own order, so class order cannot change: greyed, with the reason
  const upBtn = rhino ? iconButton(ICON.moveUp, t("Move Up")) : null;
  const downBtn = rhino ? iconButton(ICON.moveDown, t("Move Down")) : null;
  if (upBtn && downBtn) {
    upBtn.disabled = true;
    downBtn.disabled = true;
    upBtn.title = t("Rodeo has no class order to change");
    downBtn.title = upBtn.title;
  }
  const filterBtn = rhino ? menuButton(iconButton(ICON.filter, t("Filters")), () => filterRows()) : null;
  const toolsBtn = rhino ? menuButton(iconButton(ICON.tools, t("Tools")), () => toolRows()) : null;

  const toolbar = rhino
    ? h("div", { cls: "lt-toolbar lt-rhino-tools" }, addBtn, subBtn, delBtn, sep(), changeBtn, copyBtn, sep(), upBtn, downBtn, sep(), filterBtn, toolsBtn)
    : h("div", { cls: "lt-toolbar" }, addBtn, delBtn, setBtn, search);
  const searchRow = rhino ? h("div", { cls: "lt-toolbar lt-search-row" }, search) : null;
  // Rhino's status line: "N layers, M layers selected." under the list
  const status = rhino ? h("div", { cls: "lt-status" }) : null;
  // Illustrator's panel has no search field or header row: its count and the two buttons sit in a foot.
  // The buttons move into the foot, so it is built only for this style.
  const count = h("span", { cls: "lt-count" });
  const footer = illustrator ? h("div", { cls: "lt-footer" }, count, addBtn, delBtn) : null;

  const head = h("div", { cls: "lt-head", attrs: { style: `grid-template-columns: ${template}` } });
  for (const c of cols) {
    // Rhino's Current column is too narrow for its word: its header is the check the rows use
    const cell = rhino && c === "current" ? h("div", { cls: `lt-cell lt-h-${c}`, html: ICON.check, attrs: { title: t("Current"), "aria-label": t("Current") } }) : h("div", { cls: `lt-cell lt-h-${c}`, text: titles[c] ?? "" });
    head.append(cell);
  }
  const list = h("div", { cls: "lt-body" });
  if (illustrator) {
    // The first click on a name redraws its row, and the browser then sends no dblclick, so the second
    // press on a name opens its editor here. One listener on the list survives the redraws.
    const renameFrom = (e: Event): void => {
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>(".lt-row");
      const host = row?.querySelector<HTMLElement>(".lt-name");
      const c = row ? classAt(Number(row.dataset.index)) : undefined;
      // no second editor over one the second press has already opened
      if (!c || !host || c.name === NONE_NAME || host.querySelector("input") || !target.closest(".lt-name")) return;
      renameClass(c, host);
    };
    list.addEventListener("mousedown", (e) => {
      if (e.detail !== 2) return;
      // keep the focus the editor takes: the press's own default would move it off the new field
      e.preventDefault();
      renameFrom(e);
    });
    list.addEventListener("dblclick", renameFrom);
  }

  // Rhino: the header and the rows scroll sideways together, inside a wrapper; the toolbar, search and status stay put
  const scroll = rhino ? h("div", { cls: "lt-scroll" }, h("div", { cls: "lt-inner" }, head, list)) : null;
  const parts: HTMLElement[] = [];
  if (spec.style === "autocad") parts.push(caption);
  if (illustrator && footer) {
    parts.push(list, footer);
  } else if (rhino && searchRow && status && scroll) {
    parts.push(toolbar, searchRow, scroll, status);
  } else {
    parts.push(toolbar, head, list);
  }
  root.replaceChildren(...parts);
  into.replaceChildren(root);

  /** The class with this index in the open drawing, if any. */
  const classAt = (index: number | null): ClassInfo | undefined =>
    index === null ? undefined : store.session?.doc.classes().find((c) => c.index === index);

  /** The picked classes, in the drawing's order. */
  const pickedClasses = (): ClassInfo[] => (store.session?.doc.classes() ?? []).filter((c) => picked.has(c.index));

  /** The class the last pick landed on, if it is still there. */
  const anchorClass = (): ClassInfo | undefined => (anchor === null || !picked.has(anchor) ? undefined : classAt(anchor));

  /** Picks only this row. */
  const pickOnly = (index: number): void => {
    picked.clear();
    picked.add(index);
    anchor = index;
  };

  /** A click's pick: Shift picks the rows from the last one to this, ⌘ or Ctrl toggles this one. */
  const pickWith = (index: number, e: MouseEvent): void => {
    if (e.shiftKey && anchor !== null) {
      const a = shownIdx.indexOf(anchor);
      const b = shownIdx.indexOf(index);
      if (a >= 0 && b >= 0) {
        picked.clear();
        for (const i of shownIdx.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(i);
        return;
      }
    }
    if (e.metaKey || e.ctrlKey) {
      if (picked.has(index)) {
        picked.delete(index);
        anchor = picked.size > 0 ? [...picked].pop() ?? null : null;
      } else {
        picked.add(index);
        anchor = index;
      }
      return;
    }
    pickOnly(index);
  };

  /** The names taken by classes, for a new name that is not. */
  const takenNames = (): Set<string> => new Set((store.session?.doc.classes() ?? []).map((c) => c.name));

  /** Starts renaming a class in its row, as a double-click on its name does. */
  const renameInRow = (index: number): void => {
    const host = list.querySelector<HTMLElement>(`[data-index="${index}"] .lt-name`);
    host?.scrollIntoView({ block: "nearest" });
    // Illustrator's rename listens on the list, so its double-click has to bubble up to it
    host?.dispatchEvent(new MouseEvent("dblclick", { bubbles: illustrator }));
  };

  /** Makes a new class (named by Rodeo's free-name rule) and opens its name to edit. */
  const newClass = (): void => {
    if (!store.session) return;
    // Rhino numbers new layers "Layer 01"; the other looks use Rodeo's own free name
    const name = rhino ? freeLayerName(takenNames()) : freeName("Class");
    const r = attempt("Create class", (s) => s.createClass(name));
    if (!r) return;
    pickOnly(r.value);
    filter = "";
    search.value = "";
    if (rhino) filterMode = "all";
    render();
    renameInRow(r.value);
  };

  /** Rhino's New Sublayer: a class "<Parent>-Layer 01" under the picked one, with its name to edit. */
  const newSublayer = (): void => {
    const p = anchorClass();
    if (!p || !store.session) return;
    const r = attempt("Create sublayer", (s) => s.createClass(freeLayerName(takenNames(), `${p.name}-`)));
    if (!r) return;
    collapsed.delete(p.name);
    pickOnly(r.value);
    filter = "";
    search.value = "";
    filterMode = "all";
    render();
    renameInRow(r.value);
  };

  /** Rhino's Change Object Layer: the selected objects move to the picked layer. */
  const changeObjects = (): void => {
    const c = anchorClass();
    const ids = [...store.selection];
    if (!c || ids.length === 0) return;
    attempt("Change object layer", (s) => s.setObjectClass(ids, c.index));
  };

  /** Rhino's Copy Objects to Layer: copies of the selected objects in place, on the picked layer. */
  const copyObjects = (): void => {
    const c = anchorClass();
    const ids = [...store.selection];
    if (!c || ids.length === 0) return;
    const r = attempt("Copy objects to layer", (s) =>
      s.batch(() => {
        const copies = s.duplicateObjects(ids, 0, 0);
        s.setObjectClass(copies, c.index);
        return copies;
      }),
    );
    if (r) setSelection(r.value);
  };

  /** The ids of the objects on the active layer that are on a picked layer, top level only. */
  const objectsOfPicked = (): string[] => {
    const layerId = store.activeLayerId;
    const doc = store.session?.doc;
    if (!doc || !layerId) return [];
    return doc
      .objects(layerId)
      .filter((o) => o.parentId === null && picked.has(o.classIndex))
      .map((o) => o.id);
  };

  /** Rhino's Select Objects: the objects on the picked layers become the selection. */
  const selectObjects = (): void => {
    const ids = objectsOfPicked();
    if (ids.length === 0) {
      toast(t("No objects on these layers"), "info");
      return;
    }
    setSelection(ids);
  };

  /** Rhino's One Layer On: the picked layer is on, every other layer is off. */
  const oneLayerOn = (): void => {
    const c = anchorClass();
    const doc = store.session?.doc;
    if (!c || !doc) return;
    attempt("One layer on", (s) =>
      s.batch(() => {
        for (const k of doc.classes()) {
          const v: Visibility = k.index === c.index ? (k.visibility === "hidden" ? "visible" : k.visibility) : "hidden";
          s.setClassVisibility(k.index, v);
        }
      }),
    );
  };

  /** Rhino's Duplicate Layer: a copy of the picked layer with its settings, named "<name> copy". */
  const duplicateLayer = (): void => {
    const c = pickedClasses().length === 1 ? anchorClass() : undefined;
    if (!c) return;
    const taken = takenNames();
    let name = `${c.name} copy`;
    for (let i = 2; taken.has(name); i++) name = `${c.name} copy ${i}`;
    const r = attempt("Duplicate class", (s) => s.duplicateClass(c.index, name));
    if (!r) return;
    pickOnly(r.value);
    filter = "";
    search.value = "";
    render();
    renameInRow(r.value);
  };

  /** Rhino's Expand Sublayers and Collapse Sublayers: every sublayer parent open, or shut. */
  const expandAll = (): void => {
    collapsed.clear();
    render();
  };
  const collapseAll = (): void => {
    collapsed.clear();
    for (const p of parents) collapsed.add(p);
    render();
  };

  /** Deletes the picked classes after a confirmation, as the Classes panel does; None cannot go. */
  const deleteSelected = async (): Promise<void> => {
    const cs = pickedClasses().filter((c) => c.name !== NONE_NAME);
    if (cs.length === 0) return;
    const message =
      cs.length === 1
        ? `Delete class "${displayName(cs[0]!, spec.none)}"? Its objects move to "${spec.none}".`
        : `Delete ${cs.length} ${words.noun}? Their objects move to "${spec.none}".`;
    if (!(await confirmDialog("Delete class", message, "Delete"))) return;
    const ran = attempt("Delete class", (s) => {
      if (cs.length === 1) s.deleteClass(cs[0]!.index);
      else
        s.batch(() => {
          for (const c of cs) s.deleteClass(c.index);
        });
    });
    if (ran) {
      picked.clear();
      anchor = null;
    }
    render();
  };

  /** Makes the picked class the current one, where new objects go. */
  const makeSelectedCurrent = (): void => {
    const c = anchorClass();
    if (c) setActiveClass(c.index);
  };

  /** Sets a class's visibility, or that of every row picked when it is one of several, as the Classes panel does. */
  const setVisibility = (c: ClassInfo, v: Visibility): void => {
    const doc = store.session?.doc;
    const todo = rowsActedOn({ picked }, c.index).filter((i) => doc?.classes().find((k) => k.index === i)?.visibility !== v);
    if (todo.length === 0) return;
    attempt("Change visibility", (s) =>
      s.batch(() => {
        for (const i of todo) s.setClassVisibility(i, v);
      }),
    );
  };

  /** Folds a sublayer parent open or shut. */
  const toggleOpen = (name: string): void => {
    if (collapsed.has(name)) collapsed.delete(name);
    else collapsed.add(name);
    render();
  };

  /** One row of the table: the cells the style shows, in its column order. */
  const rowFor = (c: ClassInfo, none: string, lineTypes: readonly LineType[], isCurrent: boolean, tree?: TreeRow): HTMLElement => {
    const isNone = c.name === NONE_NAME;
    const cell = (col: Col): HTMLElement => {
      switch (col) {
        case "current": {
          const cur = h("div", { cls: "lt-cell lt-c-current", title: isCurrent ? "Current" : "Make current", attrs: { "data-col": col } },
            isCurrent ? h("span", { cls: "lt-mark", html: ICON.check }) : null);
          cur.addEventListener("click", () => setActiveClass(c.index));
          return cur;
        }
        case "visible": {
          const on = c.visibility !== "hidden";
          // Illustrator's eye shows only while the class is on; a hidden class's cell stays empty.
          const svg = illustrator ? ICON.eye : spec.style === "sketchup" ? (on ? ICON.eye : ICON.eyeOff) : ICON.bulb;
          const label = on ? "On" : "Off";
          const btn = h("button", {
            cls: `lt-icon lt-vis${on ? "" : " off"}`,
            html: svg,
            title: `${label}. Click to turn ${on ? "off" : "on"}`,
            attrs: { type: "button", "aria-label": `${label}: ${displayName(c, none)}` },
          });
          btn.addEventListener("click", (e) => {
            // Rhino: the bulb and the padlock toggle without picking their row
            if (rhino) e.stopPropagation();
            setVisibility(c, on ? "hidden" : "visible");
          });
          return h("div", { cls: "lt-cell lt-c-visible", attrs: { "data-col": col } }, btn);
        }
        case "lock": {
          const locked = c.visibility === "grayed";
          const btn = h("button", {
            cls: `lt-icon lt-lock${locked ? " on" : ""}`,
            html: locked ? ICON.lockClosed : illustrator ? ICON.emptyBox : ICON.lockOpen,
            title: locked ? "Locked: shown, not picked. Click to unlock" : "Click to lock: shown, not picked",
            attrs: { type: "button", "aria-label": `${locked ? "Locked" : "Unlocked"}: ${displayName(c, none)}` },
          });
          btn.addEventListener("click", (e) => {
            if (rhino) e.stopPropagation();
            setVisibility(c, locked ? "visible" : "grayed");
          });
          return h("div", { cls: "lt-cell lt-c-lock", attrs: { "data-col": col } }, btn);
        }
        case "color": {
          const sw = h("span", { cls: "lt-swatch" });
          sw.style.background = classColor(c);
          return h("div", { cls: "lt-cell lt-c-color", attrs: { "data-col": col } }, sw);
        }
        case "material":
          // the texture a class's objects take by class (Rhino's Material): blank when it has none
          return h("div", { cls: "lt-cell lt-c-material", text: textureNames.get(c.texture) ?? "", attrs: { "data-col": col, translate: "no" } });
        case "name": {
          // Rhino shows a sublayer under its parent by its own part of the name
          // the None class reads as the look's name for it ("Default") at the top of the tree too
          const label = tree && tree.depth > 0 ? tree.leaf : displayName(c, none);
          const name = h("span", { cls: "lt-name", text: label, attrs: { translate: "no" } });
          // Illustrator's double-click is handled once on the list (see below): a click on the name redraws its row
          if (!isNone && !illustrator) name.addEventListener("dblclick", () => renameClass(c, name, label));
          if (rhino) {
            const indent = h("span", { cls: "lt-indent" });
            indent.style.width = `${(tree?.depth ?? 0) * RHINO_INDENT}px`;
            const open = !collapsed.has(c.name);
            const twisty = tree?.kids
              ? h("button", {
                  cls: `lt-twisty${open ? " open" : ""}`,
                  html: ICON.twisty,
                  title: open ? t("Collapse") : t("Expand"),
                  attrs: { type: "button", "aria-label": open ? t("Collapse") : t("Expand"), "aria-expanded": String(open) },
                })
              : h("span", { cls: "lt-twisty-gap" });
            if (twisty instanceof HTMLButtonElement) {
              twisty.addEventListener("click", (e) => {
                e.stopPropagation();
                toggleOpen(c.name);
              });
            }
            return h("div", { cls: "lt-cell lt-c-name", attrs: { "data-col": col } }, indent, twisty, name);
          }
          if (illustrator) {
            // the thin stripe in the class's colour sits before the name, as Illustrator's does
            const stripe = h("span", { cls: "lt-stripe" });
            stripe.style.background = classColor(c);
            const cellEl = h("div", { cls: "lt-cell lt-c-name", attrs: { "data-col": col } }, stripe, name);
            // a click on the name makes the class current; a click on the open name editor does not
            cellEl.addEventListener("click", () => {
              if (c.index !== store.activeClassIndex && !cellEl.querySelector("input")) setActiveClass(c.index);
            });
            return cellEl;
          }
          return h("div", { cls: "lt-cell lt-c-name", attrs: { "data-col": col } }, name);
        }
        case "linetype": {
          const lt = linetypeName(c, lineTypes);
          if (spec.style === "sketchup") {
            const dashes = lineTypes.find((t) => t.style === c.attrs?.lineStyle)?.dashes ?? [];
            const arr = dashes.length > 0 ? ` stroke-dasharray="${dashes.map((v) => Math.max(1, v * 24)).join(" ")}"` : "";
            return h("div", { cls: "lt-cell lt-c-linetype", title: lt, attrs: { "data-col": col } },
              h("span", { cls: "lt-dash", html: `<svg viewBox="0 0 56 8" width="56" height="8"><line x1="1" y1="4" x2="55" y2="4" stroke="currentColor" stroke-width="1.6"${arr}/></svg>` }));
          }
          return h("div", { cls: "lt-cell lt-c-linetype", text: lt, attrs: { "data-col": col } });
        }
        case "lineweight":
          return h("div", { cls: "lt-cell lt-c-lineweight", text: lineweightName(c), attrs: { "data-col": col } });
        case "count":
          return h("div", { cls: "lt-cell lt-c-count", text: String(c.objectCount), attrs: { "data-col": col } });
      }
    };

    const classes = ["lt-row"];
    if (picked.has(c.index)) classes.push("selected");
    if (isCurrent) classes.push("current");
    const row = h("div", { cls: classes.join(" "), attrs: { "data-index": String(c.index) } }, ...cols.map(cell));
    row.style.gridTemplateColumns = template;
    row.addEventListener("click", (e) => {
      // a click on a row whose name is being edited belongs to the edit, not a new selection
      if (illustrator && row.querySelector("input")) return;
      const before = { picked: new Set(picked), anchor };
      pickWith(c.index, e);
      // the second click of a double-click changes nothing: its row stays, for the double-click to land on
      if (!samePicks(before, { picked, anchor })) render();
    });
    if (rhino) {
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        // a right-click on a row outside the picks picks that row alone, as Rhino does
        if (!picked.has(c.index)) pickOnly(c.index);
        render();
        openContextMenu(rowMenu(), e.clientX, e.clientY);
      });
    }
    return row;
  };

  /**
   * Renames a class in place, as the Classes panel does; the name must not be empty. Rhino's sublayer
   * rows pass `leaf`, the part of the name they show; the parent's part stays as it is.
   */
  const renameClass = (c: ClassInfo, host: HTMLElement, leaf?: string): void => {
    const shown = leaf ?? c.name;
    const prefix = c.name.slice(0, c.name.length - shown.length);
    editInline(host, [shown], (vals) => {
      if (vals) {
        const name = vals[0] ?? "";
        if (!name) toast("A class needs a name.", "info");
        else attempt("Rename class", (s) => s.renameClass(c.index, prefix + name));
      }
      render();
    });
  };

  /** The filter-menu rows (Rhino): one of the filters is checked. */
  const filterRows = (): Row[] =>
    RHINO_FILTERS.map(([id, label]) => ({
      label: t(label),
      checked: () => filterMode === id,
      run: () => {
        filterMode = id;
        render();
      },
    }));

  /** The Tools menu (Rhino): Select Objects, One Layer On, Duplicate Layer, Rename. */
  const toolRows = (): Row[] => [
    { label: t("Select Objects"), enabled: () => objectsOfPicked().length > 0, why: () => t("No objects on these layers"), run: selectObjects },
    { label: t("One Layer On"), enabled: () => anchorClass() !== undefined, why: () => t("Pick a layer first"), run: oneLayerOn },
    { label: t("Duplicate Layer"), enabled: () => pickedClasses().length === 1 && anchorClass() !== undefined && anchorClass()?.name !== NONE_NAME, why: () => t("Pick one layer first"), run: duplicateLayer },
    { label: t("Rename"), enabled: () => pickedClasses().length === 1 && anchorClass() !== undefined && anchorClass()?.name !== NONE_NAME, why: () => t("Pick one layer first"), run: () => { if (anchor !== null) renameInRow(anchor); } },
  ];

  /** The right-click menu on a row (Rhino), in Rhino's order. */
  const rowMenu = (): Row[] => {
    const one = pickedClasses().length === 1 && anchorClass() !== undefined && anchorClass()?.name !== NONE_NAME;
    const picks = pickedClasses().some((c) => c.name !== NONE_NAME);
    return [
      { label: t("Select Objects"), enabled: () => objectsOfPicked().length > 0, why: () => t("No objects on these layers"), run: selectObjects },
      { label: t("Change Object Layer"), enabled: () => anchorClass() !== undefined && store.selection.size > 0, why: () => t("Select objects first"), run: changeObjects },
      { label: t("Copy Objects to Layer"), enabled: () => anchorClass() !== undefined && store.selection.size > 0, why: () => t("Select objects first"), run: copyObjects },
      "-",
      { label: t("New Layer"), enabled: () => store.session !== null, run: newClass },
      { label: t("New Sublayer"), enabled: () => anchorClass() !== undefined, why: () => t("Pick a layer first"), run: newSublayer },
      { label: t("Duplicate Layer"), enabled: () => one, why: () => t("Pick one layer first"), run: duplicateLayer },
      { label: t("One Layer On"), enabled: () => anchorClass() !== undefined, why: () => t("Pick a layer first"), run: oneLayerOn },
      "-",
      { label: t("Delete"), enabled: () => picks, why: () => t("Pick a layer first"), run: () => void deleteSelected() },
      { label: t("Rename"), enabled: () => one, why: () => t("Pick one layer first"), run: () => { if (anchor !== null) renameInRow(anchor); } },
      "-",
      { label: t("Expand Sublayers"), enabled: () => parents.size > 0, why: () => t("No sublayers"), run: expandAll },
      { label: t("Collapse Sublayers"), enabled: () => parents.size > 0, why: () => t("No sublayers"), run: collapseAll },
    ];
  };

  /** Redraws the table from the open drawing's classes and the current filter and selection. */
  function render(): void {
    const s = store.session;
    const doc: VwxDocument | undefined = s?.doc;
    const all = doc ? doc.classes() : [];
    // None first, the rest in the drawing's own order
    const ordered = [...all.filter((c) => c.name === NONE_NAME), ...all.filter((c) => c.name !== NONE_NAME)];
    for (const i of [...picked]) if (!ordered.some((c) => c.index === i)) picked.delete(i);
    if (anchor !== null && !picked.has(anchor)) anchor = null;
    const lineTypes = doc ? doc.lineTypes() : [];
    const active = ordered.find((c) => c.index === store.activeClassIndex);
    if (rhino && doc) textureNames = new Map(doc.resources().filter((r) => r.kind === "texture").map((r) => [r.index, r.name] as const));

    // rhino: the rows in tree order, the sublayer parents, and the classes of the selected objects
    const flat = rhino && (filter !== "" || filterMode !== "all");
    const rows: TreeRow[] = rhino
      ? treeRows(ordered, (name) => !collapsed.has(name), flat)
      : ordered.map((c) => ({ c, depth: 0, kids: false, leaf: displayName(c, spec.none), hidden: false }));
    if (rhino) {
      parents = new Set(rows.filter((r) => r.kids).map((r) => r.c.name));
      // the name column widens for the deepest sublayer, so its indent fits on top of the minimum
      const deepest = Math.max(0, ...rows.map((r) => r.depth));
      root.style.setProperty("--lt-name-w", `${RHINO_NAME_MIN + deepest * RHINO_INDENT}px`);
    }
    const selectedClasses = new Set<number>();
    if (rhino && doc) for (const id of store.selection) {
      const ci = doc.object(id)?.classIndex;
      if (ci !== undefined) selectedClasses.add(ci);
    }
    const modeOk = (c: ClassInfo): boolean => {
      switch (filterMode) {
        case "on": return c.visibility !== "hidden";
        case "off": return c.visibility === "hidden";
        case "locked": return c.visibility === "grayed";
        case "unlocked": return c.visibility !== "grayed";
        case "withObjects": return c.objectCount > 0;
        case "empty": return c.objectCount === 0;
        case "selected": return selectedClasses.has(c.index);
        default: return true;
      }
    };
    const matches = (c: ClassInfo): boolean =>
      (filter === "" || displayName(c, spec.none).toLowerCase().includes(filter)) && (!rhino || modeOk(c));
    const shown = rows.filter((r) => !r.hidden && matches(r.c));
    shownIdx = shown.map((r) => r.c.index);

    caption.textContent = `Current layer: ${active ? displayName(active, spec.none) : ""}`;
    list.replaceChildren(...shown.map((r) => rowFor(r.c, spec.none, lineTypes, r.c.index === store.activeClassIndex, rhino ? r : undefined)));
    if (shown.length === 0) {
      list.append(h("div", { cls: "lt-empty", text: all.length > 0 ? `No matching ${words.noun}` : `No ${words.noun}` }));
    }
    if (illustrator) count.textContent = `${all.length} ${all.length === 1 ? "Layer" : "Layers"}`;
    const deletable = pickedClasses().some((c) => c.name !== NONE_NAME);
    addBtn.disabled = !s;
    delBtn.disabled = !deletable;
    if (setBtn) setBtn.disabled = anchorClass() === undefined;
    if (rhino && subBtn && changeBtn && copyBtn && status) {
      const hasSel = store.selection.size > 0;
      const hasLayer = anchorClass() !== undefined;
      subBtn.disabled = !s || !hasLayer;
      changeBtn.disabled = !s || !hasLayer || !hasSel;
      copyBtn.disabled = !s || !hasLayer || !hasSel;
      // a greyed button says why in its tooltip
      const why = !hasLayer ? t("Pick a layer first") : !hasSel ? t("Select objects first") : null;
      changeBtn.title = why ?? t("Change Object Layer");
      copyBtn.title = why ?? t("Copy Objects to Layer");
      const n = all.length;
      const m = picked.size;
      // one English sentence, which the page's translation matches whole as a pattern
      status.textContent = `${n} ${n === 1 ? "layer" : "layers"}, ${m} ${m === 1 ? "layer" : "layers"} selected.`;
    }
  }

  search.addEventListener("input", () => {
    filter = search.value.trim().toLowerCase();
    render();
  });

  // Rhino's rows, filters and status follow the selection too; the other looks keep their topics
  const off = store.on(rhino ? ["session", "class", "file", "layer", "selection"] : ["session", "class", "file", "layer"], render);
  render();

  return () => {
    off();
    into.replaceChildren();
  };
}

/** The first "Layer 01", "Layer 02", ... (Rhino's numbering) that no class has, under `prefix`. */
function freeLayerName(taken: ReadonlySet<string>, prefix = ""): string {
  for (let i = 1; ; i++) {
    const name = `${prefix}Layer ${String(i).padStart(2, "0")}`;
    if (!taken.has(name)) return name;
  }
}
