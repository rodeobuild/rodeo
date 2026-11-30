// Search feature: Search Everything (⇧⌘K), Find Usages and the Query Bar. Registers
// its Edit menu rows, Tools > Quick Search… (F, as Vectorworks keys it), the top bar's
// magnifier, the Ask button at the end of a look's menu or title bar (View › Work Like) and the
// highlights the Query Bar draws, with app/ext.ts. The modules beside this file do the work; they read the editor
// through appContext() once it has started.

import { h } from "../../app/dom.ts";
import { appContext, canAsk, registerBarEnd, registerMenu, registerOverlay, registerTopBar } from "../../app/ext.ts";
import { shortcutText } from "../../app/menu.ts";
import { allMenus } from "../../app/menubar.ts";
import { onMenuKeys } from "../../app/menuKeys.ts";
import { store } from "../../app/state.ts";
import { need } from "../../app/menuReasons.ts";
import { ASK_ICON, SEARCH_ICON } from "./glyphs.ts";
import { openSearch } from "./palette.ts";
import { drawQueryHighlights, openQuery } from "./queryBar.ts";
import { findUsagesOfSelection } from "./usagesDialog.ts";
import "./search.css";

const SEARCH_ROW = "Search Everything…";

// Vectorworks' Quick Search (Tools menu, F over the window: shortcuts.ts) is this palette
registerMenu("Tools", () => [{ label: "Quick Search…", keys: "F", run: () => openSearch() }], { after: "Find and Modify…" });

registerMenu("Edit", () => [
  { label: SEARCH_ROW, keys: "⇧⌘K", run: () => openSearch() },
  { label: "Select by Query…", enabled: () => store.session !== null, run: () => openQuery() },
  {
    label: "Find Usages…",
    why: need.selection,
    enabled: () => store.session !== null && store.selection.size > 0,
    run: () => {
      const ctx = appContext();
      if (ctx) void findUsagesOfSelection(ctx);
    },
  },
]);

/** The shortcut the Edit menu shows for a row, as Menu Shortcuts… set it; "" for none. */
function editKeys(label: string): string {
  for (const menu of allMenus()) {
    if (menu.title !== "Edit") continue;
    for (const row of menu.rows) {
      if (row !== "-" && row.label === label && row.keys) return shortcutText(row.keys);
    }
  }
  return "";
}

registerTopBar(() => {
  const button = h("button", {
    cls: "tb-icon",
    html: SEARCH_ICON,
    attrs: { type: "button", "aria-label": "Search Everything" },
  });
  const title = (): void => {
    const keys = editKeys(SEARCH_ROW);
    button.title = keys ? `Search Everything (${keys})` : "Search Everything";
  };
  title();
  onMenuKeys(title);
  button.addEventListener("click", () => {
    button.blur();
    openSearch();
  });
  return button;
}, "left");

// a look of View › Work Like has no top bar: Ask, at the end of its menu or title bar, opens the same
// box, which hands a sentence to the agent (just Search where no agent runs: the desktop app)
registerBarEnd(() => {
  const ask = canAsk();
  const button = h(
    "button",
    { cls: "rb-btn rb-ask", attrs: { type: "button" } },
    h("span", { cls: "rb-glyph", html: ask ? ASK_ICON : SEARCH_ICON }),
    h("span", { cls: "rb-label", text: ask ? "Ask" : "Search" }),
  );
  const title = (): void => {
    const keys = editKeys(SEARCH_ROW);
    if (ask) button.title = keys ? `Ask the agent, or search everything (${keys})` : "Ask the agent, or search everything";
    else button.title = keys ? `Search Everything (${keys})` : "Search Everything";
  };
  title();
  onMenuKeys(title);
  button.addEventListener("click", () => {
    button.blur();
    openSearch("", true);
  });
  return button;
}, 20);

registerOverlay(drawQueryHighlights);
