// Quick start, centred over an empty drawing, so a newcomer has somewhere to start: the kinds of work
// Rodeo does, which lay out the tool column (app/toolColumn.ts), and the first tools of the one chosen. It shows only on the 2D drawing with no objects in it, in Rodeo's own layout and a window
// wider than 760 px, and steps aside while a loading card shows (a model opening into a new drawing). Once a drawing has an object, a tool is picked from the row or the bar, or the
// canvas is pressed, it goes away for that drawing; a new empty drawing brings it back. Registers
// with app/ext.ts when imported. Every label and key is the app's own (its tools, Search Everything).

import type { EditSession } from "@rodeo.build/vwx";
import { byId, h } from "../../app/dom.ts";
import { appContext, onDocument, onReady } from "../../app/ext.ts";
import { isLoading, onLoading } from "../../app/loading.ts";
import { TOOL_ICON } from "../../app/icons.ts";
import { shortcutText } from "../../app/menu.ts";
import { onToolKeys, toolKeyLabel } from "../../app/toolKeys.ts";
import { allTools } from "../../app/toolbar.ts";
import { DISCIPLINES, type Discipline } from "../../app/disciplines.ts";
import { EASE_OUT, still } from "../../app/motion.ts";
import { store, type ToolId } from "../../app/state.ts";
import { onToolColumn, setWork, workNow } from "../../app/toolColumnState.ts";
import { WORK_ICON } from "../../app/workIcons.ts";
import { SEARCH_ICON } from "../search/glyphs.ts";
import { openSearch } from "../search/palette.ts";
import "./quickstart.css";

/** The Edit menu's row for Search Everything, and its shortcut as the menus write it. */
const SEARCH_ROW = "Search Everything…";
const SEARCH_KEYS = "⇧⌘K";

/** The drawings the row was dismissed in: once dismissed, a drawing never shows it again. */
const dismissed = new WeakSet<EditSession>();
/** The drawings already listening for their changes. */
const listening = new WeakSet<EditSession>();
/** The tool as last seen, to tell a pick from the selection tool apart from the tool's staying put. */
let lastTool: ToolId = store.tool;
/** The wide-window test: the row needs more than 760 px. */
const wide = window.matchMedia("(min-width: 761px)");

let root: HTMLElement | null = null;
let chipRow: HTMLElement;
/** each kind of work's tile, by its id */
const tiles = new Map<string, HTMLElement>();
/** the kind of work whose tools the chips are */
let shown: Discipline | null = null;

/**
 * Whether a drawing has any object on any of its layers: Model.hasObjects, which stops at the first object and doesn't
 * build the whole object index (layers() does, a 110 ms wait after an import of a big home model).
 */
function hasObjects(session: EditSession): boolean {
  return session.doc.hasObjects?.() ?? session.doc.layers().some((l) => l.objectCount > 0);
}

/** Shows the row when it should be: a drawing open and empty, not dismissed, 2D, Rodeo's layout, wide enough, nothing loading. */
function refresh(): void {
  if (!root) return;
  const session = store.session;
  if (session && hasObjects(session)) dismissed.add(session);
  const show =
    session !== null &&
    !dismissed.has(session) &&
    !store.view3d &&
    document.documentElement.dataset.look === undefined &&
    wide.matches &&
    !isLoading();
  root.hidden = !show;
}

/** Dismisses the row for the drawing in front, for good. */
function dismiss(): void {
  if (store.session) dismissed.add(store.session);
  refresh();
}

function keyCap(key: string): HTMLElement {
  return h("span", { cls: "qs-key", text: key });
}

function toolChip(id: ToolId): HTMLElement | null {
  const def = allTools().find((t) => t.id === id);
  if (!def) return null;
  const key = toolKeyLabel(id);
  const chip = h(
    "button",
    { cls: "qs-chip", attrs: { type: "button", "aria-label": def.label } },
    h("span", { cls: "qs-icon", html: TOOL_ICON[id] }),
    h("span", { cls: "qs-name", text: def.label }),
    ...(key ? [keyCap(key)] : []),
  );
  chip.addEventListener("click", () => {
    dismiss();
    appContext()?.setTool(id);
  });
  return chip;
}

/** One kind of work: a press lays out the tool column for it and offers its first tools. */
function workTile(work: Discipline): HTMLElement {
  const tile = h(
    "button",
    { cls: "qs-tile", attrs: { type: "button" } },
    h("span", { cls: "qs-tile-icon", html: WORK_ICON[work.icon] }),
    h("span", { cls: "qs-tile-name", text: work.label, attrs: { "data-i18n": work.i18n } }),
  );
  tile.addEventListener("click", () => setWork(work.id));
  tiles.set(work.id, tile);
  return tile;
}

/** Builds the chips for the kind of work chosen, from the tools and keys as they stand (again when either changes). */
function build(): void {
  if (!root) return;
  const work = workNow();
  for (const [id, tile] of tiles) tile.setAttribute("aria-pressed", String(id === work.id));
  const changed = shown !== null && shown !== work;
  shown = work;
  const chips = work.start.map(toolChip).filter((c): c is HTMLElement => c !== null);
  const search = h(
    "button",
    { cls: "qs-chip qs-search", attrs: { type: "button", "aria-label": SEARCH_ROW } },
    h("span", { cls: "qs-icon", html: SEARCH_ICON }),
    h("span", { cls: "qs-name", text: SEARCH_ROW }),
    keyCap(shortcutText(SEARCH_KEYS)),
  );
  search.addEventListener("click", () => openSearch());
  chipRow.replaceChildren(...chips, search);
  // another kind of work: its tools arrive one after another
  if (!changed || still() || root.hidden) return;
  chips.forEach((chip, i) => {
    chip.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, delay: i * 18, easing: EASE_OUT, fill: "backwards" });
  });
}

onDocument((session) => {
  if (session && !listening.has(session)) {
    listening.add(session);
    // every change to the drawing, its own edits and a collaborator's: an object ends the row for good
    session.onChange(() => refresh());
  }
  lastTool = store.tool;
  refresh();
});

store.on("tool", () => {
  // picking any tool but the selection tool from the empty drawing ends the row
  if (lastTool === "select" && store.tool !== "select") dismiss();
  lastTool = store.tool;
  refresh();
});

store.on(["session", "file", "view3d"], () => refresh());

wide.addEventListener("change", () => refresh());
onLoading(() => refresh());
new MutationObserver(() => refresh()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-look"] });

onToolKeys(() => build());
onToolColumn(() => {
  if (shown !== workNow()) build();
});

onReady((ctx) => {
  chipRow = h("div", { cls: "qs-row", attrs: { role: "group", "aria-label": "Tools" } });
  root = h("div", { cls: "qs", hidden: true }, h("div", { cls: "qs-work", attrs: { role: "group", "aria-label": "Kind of work" } }, ...DISCIPLINES.map(workTile)), chipRow);
  byId("stage").append(root);
  build();
  refresh();
  // a press on the drawing's canvas starts work there: the row goes
  ctx.canvas.addEventListener("pointerdown", () => dismiss(), { passive: true });
});
