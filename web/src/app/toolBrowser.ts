// All Tools: every tool in one panel, dropped from the top bar's last slot. The tool groups
// (toolShelf.ts) are listed down its left and the chosen group's tools, part by part, fill the rest;
// typing in its field lists the tools whose names match, from every group. A tool with a 3D twin is
// one row with a 3D button. Choosing a tool picks it up and closes the panel, as do Escape and a
// press elsewhere.

import "./toolBrowser.css";
import { h } from "./dom.ts";
import { roving } from "./a11y.ts";
import { TOOL_ICON } from "./icons.ts";
import { store, type ToolId } from "./state.ts";
import { SHELF, groupOf, groupTools, twinOf, type ShelfGroup, type ShelfPart } from "./toolShelf.ts";
import { dismiss } from "./motion.ts";

export interface ToolBrowserDeps {
  /** a tool's name */
  label(id: ToolId): string;
  /** a tool's key as the menus show it, "" for none */
  keys(id: ToolId): string;
  setTool(id: ToolId): void;
  /** shows the Tool Sets palette, for those who want the tools kept on screen */
  showPalette(): void;
}

const SEARCH_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>`;

let open: { anchor: HTMLElement; close: () => void } | null = null;

/** Closes All Tools, if it is open. */
export function closeToolBrowser(): void {
  open?.close();
}

/** Whether All Tools is open from `anchor`. */
export function toolBrowserOpenAt(anchor: HTMLElement): boolean {
  return open?.anchor === anchor;
}

/** How well a tool's name answers the words typed: 0 not at all, more for a name or a word that starts with them. */
function score(name: string, words: readonly string[]): number {
  const low = name.toLowerCase();
  let total = 0;
  for (const w of words) {
    const at = low.indexOf(w);
    if (at < 0) return 0;
    total += at === 0 ? 3 : /[\s\-/(]/.test(low[at - 1]) ? 2 : 1;
  }
  return total;
}

/**
 * Opens All Tools under `anchor`, on the group that holds the tool in hand (or `group`), with the
 * field ready to type in.
 */
export function openToolBrowser(anchor: HTMLElement, deps: ToolBrowserDeps, group?: string): void {
  closeToolBrowser();
  let current: ShelfGroup = SHELF.find((g) => g.id === group) ?? groupOf(store.tool) ?? SHELF[0];

  const input = h("input", { cls: "tbr-input", placeholder: "Find a tool…", attrs: { type: "search", "aria-label": "Find a tool", autocomplete: "off", spellcheck: "false" } });
  const tabs = SHELF.map((g, i) => {
    const tab = h("button", { cls: "tbr-group", text: g.label, attrs: { type: "button", role: "tab", "data-group": g.id, ...(g.i18n ? { "data-i18n": g.i18n } : {}) } });
    // the groups the top bar has no slot for come after a gap
    if (i > 0 && !g.slot && SHELF[i - 1].slot) tab.classList.add("tbr-group-rest");
    tab.addEventListener("click", () => choose(g));
    return tab;
  });
  const groups = h("div", { cls: "tbr-groups", attrs: { role: "tablist", "aria-orientation": "vertical", "aria-label": "Tool groups" } }, ...tabs);
  const tools = h("div", { cls: "tbr-tools", attrs: { role: "tabpanel", "aria-label": "Tools" } });
  const palette = h("button", { cls: "btn ghost tbr-palette", text: "Show Tool Sets Palette", attrs: { type: "button" } });
  const panel = h(
    "div",
    { cls: "tool-browser", attrs: { role: "dialog", "aria-label": "All tools" } },
    h("div", { cls: "tbr-search" }, h("span", { cls: "tbr-search-icon", html: SEARCH_ICON }), input),
    h("div", { cls: "tbr-body" }, groups, tools),
    h("div", { cls: "tbr-foot" }, palette),
  );

  const pick = (id: ToolId): void => {
    close();
    deps.setTool(id);
  };

  /** A tool's row: its icon, name and key; with a 3D twin, a 3D button after it. */
  const row = (id: ToolId, twin: ToolId | undefined): HTMLElement => {
    const key = deps.keys(id);
    const main = h(
      "button",
      { cls: "tbr-tool", attrs: { type: "button", "data-tool": id } },
      h("span", { cls: "tbr-icon", html: TOOL_ICON[id] }),
      h("span", { cls: "tbr-name", text: deps.label(id) }),
      key ? h("kbd", { cls: "tbr-key", text: key }) : null,
    );
    main.classList.toggle("active", store.tool === id);
    main.addEventListener("click", () => pick(id));
    if (!twin) return h("div", { cls: "tbr-row" }, main);
    const three = h("button", { cls: "tbr-3d", text: "3D", attrs: { type: "button", "data-tool": twin, "aria-label": deps.label(twin) } });
    three.classList.toggle("active", store.tool === twin);
    three.addEventListener("click", () => pick(twin));
    return h("div", { cls: "tbr-row" }, main, three);
  };

  /** A part's rows under its heading; a tool shown as its twin's 3D button has no row of its own. */
  const partBlock = (title: string, part: ShelfPart, ids: readonly ToolId[], i18n?: string): HTMLElement => {
    const twins = new Set<ToolId>();
    const rows: HTMLElement[] = [];
    for (const id of ids) {
      if (twins.has(id)) continue;
      const twin = twinOf(id, part, deps.label);
      const shown = twin && ids.includes(twin) ? twin : undefined;
      if (shown) twins.add(shown);
      rows.push(row(id, shown));
    }
    return h("div", { cls: "tbr-part" }, h("div", { cls: "tbr-heading", text: title, attrs: i18n ? { "data-i18n": i18n } : undefined }), ...rows);
  };

  const showGroup = (g: ShelfGroup): void => {
    for (const tab of tabs) {
      const on = tab.dataset.group === g.id;
      tab.setAttribute("aria-selected", String(on));
    }
    tools.classList.remove("tbr-results");
    tools.replaceChildren(...g.parts.map((p) => partBlock(p.title, p, p.tools, p.i18n)));
    tools.scrollTop = 0;
  };

  /** The tools whose names hold every word typed, the best first, under their group's name. */
  const showResults = (query: string): void => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    for (const tab of tabs) tab.setAttribute("aria-selected", "false");
    tools.classList.add("tbr-results");
    const blocks: HTMLElement[] = [];
    for (const g of SHELF) {
      for (const p of g.parts) {
        const hits = p.tools.map((id) => ({ id, s: score(deps.label(id), words) })).filter((t) => t.s > 0);
        if (hits.length === 0) continue;
        hits.sort((a, b) => b.s - a.s);
        blocks.push(partBlock(g.parts.length > 1 ? `${g.label} › ${p.title}` : g.label, p, hits.map((t) => t.id)));
      }
    }
    tools.replaceChildren(...(blocks.length ? blocks : [h("div", { cls: "tbr-none", text: "No tools found" })]));
    tools.scrollTop = 0;
  };

  const choose = (g: ShelfGroup): void => {
    current = g;
    if (input.value) input.value = "";
    showGroup(g);
  };

  input.addEventListener("input", () => {
    const q = input.value.trim();
    if (q) showResults(q);
    else showGroup(current);
  });
  input.addEventListener("keydown", (e) => {
    const first = tools.querySelector<HTMLElement>(".tbr-tool");
    if (e.key === "Enter" && input.value.trim() && first) {
      e.preventDefault();
      first.click();
    } else if (e.key === "ArrowDown" && first) {
      e.preventDefault();
      first.focus();
    }
  });
  palette.addEventListener("click", () => {
    close();
    deps.showPalette();
  });

  // one stop each in the Tab order: the groups (Up and Down choose them) and the tools (the arrows move along them)
  roving(groups, () => tabs, {
    axis: "y",
    wrap: true,
    current: () => groups.querySelector<HTMLElement>("[aria-selected=true]"),
    moved: (el) => {
      const g = SHELF.find((s) => s.id === el.dataset.group);
      if (g) choose(g);
    },
  });
  roving(tools, () => [...tools.querySelectorAll<HTMLElement>(".tbr-tool, .tbr-3d")], { axis: "both" });

  const onDown = (e: PointerEvent): void => {
    const t = e.target instanceof Node ? e.target : null;
    if (t && (panel.contains(t) || anchor.contains(t))) return;
    close();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  // a key pressed in the panel is the panel's: no tool's shortcut runs under it, and a letter typed
  // over a group or a tool goes to the field, which finds by it
  panel.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.target !== input && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) input.focus();
  });
  function close(): void {
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    const hadFocus = panel.contains(document.activeElement);
    dismiss(panel);
    anchor.setAttribute("aria-expanded", "false");
    open = null;
    if (hadFocus && anchor.isConnected) anchor.focus();
  }

  document.body.append(panel);
  showGroup(current);
  // under its button, pulled back inside the window, and no taller than the room below
  const box = anchor.getBoundingClientRect();
  const gap = 8;
  const top = box.bottom + 6;
  panel.style.top = `${top}px`;
  panel.style.maxHeight = `${Math.max(240, window.innerHeight - top - gap)}px`;
  const w = panel.offsetWidth;
  panel.style.left = `${Math.max(gap, Math.min(box.left + box.width / 2 - w / 2, window.innerWidth - w - gap))}px`;

  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  anchor.setAttribute("aria-expanded", "true");
  open = { anchor, close };
  input.focus();
}

/** Every tool of every group, for a check that none is left out. */
export function shelfToolIds(): readonly ToolId[] {
  return SHELF.flatMap(groupTools);
}
