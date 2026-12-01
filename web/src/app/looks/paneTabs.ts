// View › Work Like's viewport tabs, as Rhino 8 lists them under the views: Perspective, Top, Front and
// Right, then one tab per layout (a sheet layer, by its name), then "Layouts…". A model tab puts its
// view back in the active pane, or turns the active pane to it; a layout tab takes the whole drawing
// area for one plan pane showing that layout's page, fitted. Going back to a model tab restores the
// panes the model had (Rhino's four viewports if none were kept). The row sits in the foot slot, above
// the status bar.

import { attempt, setActiveLayer } from "../commands.ts";
import { editInline, h } from "../dom.ts";
import { t } from "../i18n.ts";
import { openContextMenu, type Row } from "../menu.ts";
import { confirmDialog } from "../menubar.ts";
import { publishPicking } from "../publish.ts";
import { store } from "../state.ts";
import {
  activePaneIndex,
  makePaneActive,
  onActivePane,
  paneArrangement,
  paneCount,
  paneNameOf,
  livePlanPane,
  setPaneArrangement,
  type PaneArrangement,
} from "../viewPanes.ts";
import type { ViewPreset } from "../view3d.ts";
import { commandChecked, runCommand } from "./commands.ts";
import type { Command } from "./types.ts";
import { layoutName } from "./layoutName.ts";
import "./paneTabs.css";

type Unmount = () => void;

/** Rhino's viewports in the order its tabs list them, each with the Rodeo standard view it turns the active pane to. */
const TABS: readonly (readonly [string, Command])[] = [
  ["Perspective", { menu: "View › Standard Views › Right Isometric" }],
  ["Top", { menu: "View › Standard Views › Top" }],
  ["Front", { menu: "View › Standard Views › Front" }],
  ["Right", { menu: "View › Standard Views › Right" }],
];

/** Rhino's four viewports (its 4View), the arrangement a model tab falls back to when none was kept. Same as the Rhino look's start. */
const FOUR_VIEWS: PaneArrangement = {
  layout: "four",
  x: 0.5,
  y: 0.5,
  kinds: ["plan", "3d", "3d", "3d"],
  views: ["iso", "front", "right"] as ViewPreset[],
};

/** The model arrangement a layout took the drawing area from; null while no layout has taken it. */
let kept: PaneArrangement | null = null;
/** The design layer that was active last, so the model tabs go back to it after a layout; null until one has been. */
let lastDesign: string | null = null;
/** True while the tabs themselves change the panes and the active layer, so following the active layer leaves them be. */
let moving = false;

/** The pane showing the view `name` under the look's names, or -1 when none does. */
function paneShowing(name: string): number {
  for (let i = 0; i < paneCount(); i++) if (paneNameOf(i) === name) return i;
  return -1;
}

/** The drawing's sheet layers (layouts), in their order. */
function sheets() {
  return store.session?.doc.layers().filter((l) => l.kind === "sheet") ?? [];
}

/** The drawing's design layers, in their order. */
function designs() {
  return store.session?.doc.layers().filter((l) => l.kind === "design") ?? [];
}

/** True while the active layer is a layout: its page fills the drawing area. */
function showingLayout(): boolean {
  return sheets().some((l) => l.id === store.activeLayerId);
}

/** A name not used by any layer: "Layout copy", then "Layout copy 2", … (as the Layouts panel names copies). */
function copyName(base: string, taken: Set<string>): string {
  let name = `${base} copy`;
  for (let n = 2; taken.has(name); n++) name = `${base} copy ${n}`;
  return name;
}

/** Takes the drawing area for layout `id`: one plan pane, the layer made active, the page fitted. Keeps the model arrangement the first time. */
function goLayout(id: string): void {
  if (!store.session) return;
  moving = true;
  try {
    if (!kept) kept = paneArrangement();
    const cur = store.activeLayerId;
    if (designs().some((l) => l.id === cur)) lastDesign = cur;
    setPaneArrangement({ layout: "single", x: 0.5, y: 0.5, kinds: ["plan"] });
    setActiveLayer(id);
    const plan = livePlanPane();
    if (plan >= 0) makePaneActive(plan);
    // View › Fit to Page Area: the sheet's page fills the window (commands.ts fitToPage)
    runCommand({ menu: "View › Fit to Page Area" });
  } finally {
    moving = false;
  }
}

/**
 * Gives the drawing area back to the model panes: the panes kept when a layout took it, and the design
 * layer that was active before, unless `stay` (a design layer was just made current some other way).
 */
function leaveLayout(stay = false): void {
  moving = true;
  try {
    const list = designs();
    const target = list.find((l) => l.id === lastDesign) ?? list[0];
    if (target && !stay) setActiveLayer(target.id);
    setPaneArrangement(kept ?? FOUR_VIEWS);
    kept = null;
  } finally {
    moving = false;
  }
}

/** A model tab: back to the model panes if a layout had them, then the pane showing that view is made active. */
function goModel(name: string, command: Command): void {
  if (showingLayout()) leaveLayout();
  const i = paneShowing(name);
  if (i >= 0) makePaneActive(i);
  else runCommand(command);
}

/** New Layout…: the dialog makes it and makes it current (layoutDialog.ts), loaded only when asked for. */
function newLayout(): void {
  void import("../../features/rhino/panels/layoutDialog.ts").then((m) => m.newLayoutDialog());
}

/** Properties: the Layouts palette (rhLayouts) shown, not hidden again when it is up already. */
function showLayoutsPanel(): void {
  if (!commandChecked({ palette: "rhLayouts" })) runCommand({ palette: "rhLayouts" });
}

/** Mounts the viewport tabs into `into`. Returns what takes them down again. */
export function mountPaneTabs(into: HTMLElement): Unmount {
  const row = h("div", { cls: "lk-pane-tabs", attrs: { role: "tablist", "aria-label": t("Viewports") } });
  const scroller = h("div", { cls: "lk-pane-tabs-scroll" });
  const layouts = h("button", {
    cls: "lk-pane-tab lk-pane-layouts",
    text: t("Layouts…"),
    attrs: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false" },
  });
  row.append(scroller, layouts);
  into.append(row);

  const modelTabs = new Map<string, HTMLButtonElement>();
  const sheetTabs = new Map<string, HTMLButtonElement>();
  let signature = "";
  let lastSession: unknown = null;

  /** Makes a tab that sits in the scroller, with its text in its own span so a rename can edit that. */
  const tabButton = (label: string): HTMLButtonElement => {
    const name = h("span", { cls: "lk-pane-tab-name", text: label });
    return h("button", { cls: "lk-pane-tab", attrs: { type: "button", role: "tab", "aria-selected": "false" } }, name);
  };

  /** Rebuilds the scroller's tabs: the model tabs, a tab per layout in the drawing's order. */
  const build = (): void => {
    const s = store.session;
    modelTabs.clear();
    sheetTabs.clear();
    const made: HTMLElement[] = [];
    for (const [name, command] of TABS) {
      const tab = tabButton(t(name));
      tab.addEventListener("click", () => goModel(name, command));
      modelTabs.set(name, tab);
      made.push(tab);
    }
    if (s) {
      for (const sheet of sheets()) {
        const tab = tabButton(layoutName(sheet));
        tab.title = layoutName(sheet);
        tab.addEventListener("click", (e) => {
          // a click on the name while it is being edited is the editor's, not the tab's
          if ((e.target as HTMLElement).tagName === "INPUT") return;
          goLayout(sheet.id);
        });
        tab.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          openContextMenu(layoutMenu(sheet.id), e.clientX, e.clientY, tab);
        });
        sheetTabs.set(sheet.id, tab);
        made.push(tab);
      }
    }
    scroller.replaceChildren(...made);
  };

  /** Makes the layout tab's name editable in its tab; Enter or leaving the tab keeps it, Escape drops it. */
  const rename = (id: string): void => {
    const tab = sheetTabs.get(id);
    const name = tab?.querySelector<HTMLElement>(".lk-pane-tab-name");
    const layer = store.session?.doc.layers().find((l) => l.id === id);
    if (!tab || !name || !layer) return;
    editInline(name, [layoutName(layer)], (values) => {
      const next = values?.[0]?.trim();
      if (next && next !== layoutName(layer)) attempt("Rename Layout", (x) => x.renameLayer(id, next));
      // the row is drawn again with the name it now has
      signature = "";
      refresh();
    });
  };

  /** Duplicate: a copy of the layout with its page and objects, made current. */
  const duplicate = (id: string): void => {
    const s = store.session;
    if (!s) return;
    const taken = new Set(s.doc.layers().map((l) => l.name));
    const from = s.doc.layers().find((l) => l.id === id);
    const base = from ? layoutName(from) : "Layout";
    const name = copyName(base, taken);
    const r = attempt("Duplicate Layout", (x) => x.duplicateLayer(id, name));
    if (r) goLayout(r.value);
  };

  /** Delete: the layout and everything on it, after Rodeo's layer delete confirmation. */
  const remove = async (id: string): Promise<void> => {
    const s = store.session;
    const layer = s?.doc.layers().find((l) => l.id === id);
    const name = layer ? layoutName(layer) : undefined;
    if (!s || name === undefined) return;
    if (!(await confirmDialog(t("Delete Layout"), `Delete layout "${name}" and everything on it?`, t("Delete")))) return;
    const wasShowing = store.activeLayerId === id;
    const r = attempt("Delete Layout", (x) => x.deleteLayer(id));
    // the layout on screen is gone: the model panes come back
    if (r && wasShowing) leaveLayout();
  };

  /** Print: this layout through File › Publish… (as the Layouts panel does). */
  const print = (id: string): void => {
    publishPicking([id]);
    runCommand({ menu: "File › Publish…" });
  };

  /** The right-click menu of a layout tab. */
  const layoutMenu = (id: string): Row[] => [
    { label: t("Set Current"), run: () => goLayout(id) },
    { label: t("Rename"), run: () => rename(id) },
    { label: t("Duplicate Layout"), run: () => duplicate(id) },
    { label: t("Delete"), run: () => void remove(id) },
    "-",
    { label: t("Properties"), run: showLayoutsPanel },
    { label: t("Print"), run: () => print(id) },
  ];

  /** The Layouts… menu: one row per layout, then New Layout… and the Layouts panel. */
  const layoutsMenu = (): Row[] => [
    ...sheets().map((l): Row => ({ label: layoutName(l), checked: () => store.activeLayerId === l.id, run: () => goLayout(l.id) })),
    "-",
    { label: t("New Layout…"), run: newLayout },
    { label: t("Layouts Panel"), run: showLayoutsPanel },
  ];

  layouts.addEventListener("click", () => {
    // with no layout yet, the button makes one, as Rhino's Layouts does
    if (sheets().length === 0) {
      newLayout();
      return;
    }
    const r = layouts.getBoundingClientRect();
    openContextMenu(layoutsMenu(), r.left, r.bottom + 2, layouts);
  });

  // a scroll of the wheel moves the row sideways, as the row only scrolls that way
  scroller.addEventListener(
    "wheel",
    (e) => {
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      scroller.scrollLeft += e.deltaY;
    },
    { passive: false },
  );

  /** Keeps the active tab in view on the row, scrolled sideways only. */
  const keepInView = (tab: HTMLElement): void => {
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left < scroller.scrollLeft) scroller.scrollLeft = left;
    else if (right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth;
  };

  /** Rebuilds the row when the drawing's layouts change (or the drawing); otherwise only the active tab moves. */
  const refresh = (): void => {
    const s = store.session;
    const sig = s ? ["s", ...sheets().map((l) => `${l.id}\u0001${l.name}\u0001${l.title}`)].join("\u0002") : "-";
    if (s !== lastSession || sig !== signature) {
      lastSession = s;
      signature = sig;
      build();
    }
    layouts.disabled = !s;

    // while a layout shows, no model tab is white; the layout's own tab is
    const pane = activePaneIndex();
    const activeModel = showingLayout() || pane < 0 ? "" : paneNameOf(pane);
    for (const [name, tab] of modelTabs) setOn(tab, name === activeModel);
    for (const [id, tab] of sheetTabs) setOn(tab, store.activeLayerId === id);
    const shown = scroller.querySelector<HTMLElement>(".lk-pane-tab.on");
    if (shown) keepInView(shown);
  };

  /** White for the active tab, the rest grey (aria-selected says the same for screen readers). */
  const setOn = (tab: HTMLButtonElement, on: boolean): void => {
    if (tab.classList.contains("on") !== on) tab.classList.toggle("on", on);
    tab.setAttribute("aria-selected", String(on));
  };

  // a layout made current some other way (the Layouts panel, New Layout, the Layers palette, deleting the one
  // on screen) takes the drawing area as its tab does, and a design layer made current gives it back
  let wasLayout = showingLayout();
  let session = store.session;
  const follow = (): void => {
    const now = showingLayout();
    const same = store.session === session;
    session = store.session;
    if (designs().some((l) => l.id === store.activeLayerId)) lastDesign = store.activeLayerId;
    const changed = now !== wasLayout;
    wasLayout = now;
    // another drawing shown keeps the panes as they are
    if (moving || !changed || !same || !store.activeLayerId) return;
    if (now) goLayout(store.activeLayerId);
    else leaveLayout(true);
  };

  const offLayer = store.on(["session", "layer", "file"], () => {
    follow();
    refresh();
  });
  const offView = store.on(["view", "view3d"], refresh);
  const offPane = onActivePane(refresh);
  refresh();

  return () => {
    offPane();
    offView();
    offLayer();
    row.remove();
  };
}
