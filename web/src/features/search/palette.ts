// Search Everything: a centred command palette over the editor, and Vectorworks' Quick
// Search. One box searches menu commands, tools, Quick Preferences, palettes, layers,
// classes, saved views, symbol definitions and objects (by name, kind, class, layer and
// text). A Quick Preference is a check box, turned on or off in place, the palette
// staying open. With the box empty it lists the recent picks first. ↑/↓ move, Enter runs, ⌘Enter (Ctrl elsewhere) runs Find Usages
// for a symbol or a class, Esc closes. Typing = as the first character switches to
// the Query Bar. Where a Rodeo server runs the agents, "Ask the agent" passes what was typed to
// the agent of the drawing in front: listed first when it reads as a sentence, last otherwise.

import { h } from "../../app/dom.ts";
import { toast } from "../../app/toast.ts";
import { appContext, askAgent, canAsk, type AppContext } from "../../app/ext.ts";
import { IS_MAC } from "../../app/menu.ts";
import { store } from "../../app/state.ts";
import { isScattered } from "@rodeo.build/search/fuzzy";
import { namesOf } from "@rodeo.build/search/describe";
import { openQuery } from "./queryBar.ts";
import { loadRecent, rememberRecent } from "./recent.ts";
import { withSynonyms } from "./words.ts";
import { BROWSE_GROUPS, GROUP_ORDER, loadTutorials, objectItem, objectSearch, scoreItems, staticItems, tutorialsListed, type GroupName, type Item, type Scored } from "./items.ts";
import { ASK_ICON, SEARCH_ICON } from "./glyphs.ts";
import { startSearchWasm } from "../../app/searchWasm.ts";
import { showUsages } from "./usagesDialog.ts";

/** How many objects a query lists at most. */
const OBJECT_LIMIT = 200;
/** How many rows the list shows at most. */
const ROW_LIMIT = 600;
/** Rows a PageUp or PageDown moves over. */
const PAGE = 8;
/** The section of the best hits across every group, listed first when the box has a query. Not a group: it is never persisted. */
const BEST_MATCH = "Best Match";
/** How many hits the Best Match section holds. */
const BEST_COUNT = 5;
/** How many rows a group shows at most with a query. */
const GROUP_CAP = 8;
/** How many rows a group shows when every match is in that one group. */
const SOLO_CAP = 50;
/** A small lift for a tool, so at an equal score a tool with a command's name comes first. */
const TOOL_BOOST = 5;

interface Section {
  readonly title: string;
  readonly hits: readonly Scored[];
}

interface Session {
  readonly ctx: AppContext;
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  readonly list: HTMLElement;
  /** every item but objects, built when the palette opens (and again when the tutorials are listed) */
  statics: readonly Item[];
  /** the rows on screen, in order, and their elements */
  rows: Scored[];
  els: HTMLElement[];
  active: number;
}

let session: Session | null = null;

/** The id of the "Ask the agent" row, which the recent picks leave out. */
const ASK_ID = "ask";

/** Whether a query reads as a sentence for the agent (three words or more, or a question) rather than a name to look up. */
export function readsAsQuestion(query: string): boolean {
  return query.split(/\s+/).filter(Boolean).length >= 3 || query.endsWith("?");
}

/** Opens Search Everything (with `initial` in the box), or brings the open one to the front. From the bar's Ask (`ask`), the box says it takes a question too. */
export function openSearch(initial = "", ask = false): void {
  if (session) {
    session.input.focus();
    return;
  }
  startSearchWasm();
  const ctx = appContext();
  if (!ctx) return;
  const input = h("input", {
    cls: "sx-input",
    attrs: {
      type: "text",
      spellcheck: "false",
      autocomplete: "off",
      role: "combobox",
      "aria-expanded": "true",
      "aria-label": "Search everything",
      placeholder: ask && canAsk() ? "Ask the agent, or search" : "Search commands, tools, layers and objects",
    },
  });
  const list = h("div", { cls: "sx-list", attrs: { role: "listbox", "aria-label": "Results" } });
  const cmd = IS_MAC ? "⌘" : "Ctrl+";
  const foot = h(
    "div",
    { cls: "sx-foot" },
    hint("↑↓", "move"),
    hint("↵", "run"),
    hint(`${cmd}↵`, "find usages"),
    hint("=", "query"),
    hint("esc", "close"),
  );
  const root = h(
    "div",
    { cls: "sx-backdrop" },
    h(
      "div",
      { cls: "sx-palette", attrs: { role: "dialog", "aria-label": "Search Everything" } },
      h("div", { cls: "sx-input-row" }, h("span", { cls: "sx-search-icon", html: SEARCH_ICON }), input),
      list,
      foot,
    ),
  );
  document.body.append(root);
  const opened: Session = { ctx, root, input, list, statics: staticItems(ctx), rows: [], els: [], active: 0 };
  session = opened;
  // the tutorials come from the site: the first palette to open lists them once they arrive
  if (!tutorialsListed()) {
    void loadTutorials().then(() => {
      if (session !== opened) return;
      opened.statics = staticItems(ctx);
      render();
    });
  }

  root.addEventListener("pointerdown", (e) => {
    if (e.target === root) close();
  });
  input.addEventListener("keydown", onKey);
  input.addEventListener("input", onInput);
  input.value = initial;
  render();
  input.focus();
}

function hint(keys: string, label: string): HTMLElement {
  return h("span", { cls: "sx-hint" }, h("kbd", { text: keys }), h("span", { text: label }));
}

function close(): void {
  if (!session) return;
  session.root.remove();
  session = null;
}

function onInput(): void {
  const s = session;
  if (!s) return;
  // a query starts with =: the Query Bar takes what follows it
  if (s.input.value.startsWith("=")) {
    const rest = s.input.value.slice(1);
    close();
    openQuery(rest);
    return;
  }
  s.active = 0;
  render();
}

function onKey(e: KeyboardEvent): void {
  const s = session;
  if (!s) return;
  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      move(1);
      return;
    case "ArrowUp":
      e.preventDefault();
      move(-1);
      return;
    case "PageDown":
      e.preventDefault();
      move(PAGE);
      return;
    case "PageUp":
      e.preventDefault();
      move(-PAGE);
      return;
    case "Enter": {
      e.preventDefault();
      const row = s.rows[s.active];
      if (!row) return;
      if ((e.metaKey || e.ctrlKey) && row.item.usage) usage(row.item);
      else run(row.item);
      return;
    }
    case "Escape":
      e.preventDefault();
      close();
      return;
  }
}

function move(by: number): void {
  const s = session;
  if (!s || s.rows.length === 0) return;
  const n = s.rows.length;
  setActive((((s.active + by) % n) + n) % n, true);
}

function setActive(index: number, scroll: boolean): void {
  const s = session;
  if (!s) return;
  if (index === s.active && !scroll) return;
  s.els[s.active]?.classList.remove("active");
  s.els[s.active]?.setAttribute("aria-selected", "false");
  s.active = index;
  const el = s.els[index];
  if (el) {
    el.classList.add("active");
    el.setAttribute("aria-selected", "true");
    if (scroll) el.scrollIntoView({ block: "nearest" });
  }
  s.input.setAttribute("aria-activedescendant", el?.id ?? "");
}

/** Runs an item: the palette closes first, since the item may open a dialog or the Query Bar; a Quick Preference is set in place. */
function run(item: Item): void {
  const s = session;
  if (!s) return;
  // a command that can't run now says what makes it work, and the palette stays
  if (item.off) {
    toast(item.off, "info");
    return;
  }
  if (item.id !== ASK_ID) rememberRecent(item.id);
  if (item.checked) {
    item.run();
    const el = s.els[s.rows.findIndex((r) => r.item === item)];
    const box = el?.querySelector<HTMLInputElement>(".sx-check");
    if (box) box.checked = item.checked();
    el?.setAttribute("aria-checked", String(item.checked()));
    s.input.focus();
    return;
  }
  close();
  item.run();
}

/** Find Usages for a symbol or class item: the palette closes, then the results open. */
function usage(item: Item): void {
  const s = session;
  if (!s || !item.usage) return;
  const ctx = s.ctx;
  const target = item.usage;
  close();
  void showUsages(ctx, target);
}

/**
 * The sections the box shows. Empty: the recent picks, then the browsable groups. With a query: "Best Match" (the top
 * hits across every group, each shown once), then the groups by their best remaining hit, each capped at GROUP_CAP rows
 * (SOLO_CAP when every match is in one group).
 */
function sectionsFor(s: Session, query: string): Section[] {
  const doc = store.session?.doc ?? null;
  if (query === "") {
    const byId = new Map(s.statics.map((item) => [item.id, item] as const));
    const names = doc ? namesOf(doc) : null;
    const recent: Scored[] = [];
    for (const id of loadRecent()) {
      let item: Item | undefined;
      if (id.startsWith("object:")) {
        const o = doc?.object(id.slice("object:".length)) ?? null;
        if (o && names) item = objectItem(s.ctx, names, o);
      } else {
        item = byId.get(id);
      }
      if (item && !item.off) recent.push({ item, score: 0, ranges: [] });
    }
    const out: Section[] = [{ title: "Recent", hits: recent }];
    for (const title of GROUP_ORDER) {
      if (title === "Recent" || BROWSE_GROUPS.has(title)) continue;
      const hits = s.statics.filter((item) => item.group === title && !item.off).map((item): Scored => ({ item, score: 0, ranges: [] }));
      out.push({ title, hits });
    }
    return out;
  }
  // every hit, in GROUP_ORDER, so that ties between equal scores keep the groups' order
  // the names' own matches, and the synonyms a query calls for (words.ts): a name always scores above a synonym
  let all: Scored[] = withSynonyms(query, s.statics, scoreItems(query, s.statics));
  // scattered letters ("Receptacle" for "rect") are a last resort: left out once anything matches as a word or a run
  if (all.some((hit) => hit.score > 0 && !isScattered(hit.score) && hit.ranges.length > 0)) all = all.filter((hit) => !isScattered(hit.score));
  if (doc) all.push(...objectSearch(s.ctx, doc, query, OBJECT_LIMIT));
  const groupIndex = (g: GroupName): number => GROUP_ORDER.indexOf(g);
  const rank = (hit: Scored): number => hit.score + (hit.item.group === "Tools" ? TOOL_BOOST : 0);
  const byRank = (a: Scored, b: Scored): number => rank(b) - rank(a) || groupIndex(a.item.group) - groupIndex(b.item.group);
  all.sort(byRank);

  const best = all.slice(0, BEST_COUNT);
  const bestSet = new Set(best);
  // all matches in one group: that group is listed up to SOLO_CAP rows
  const solo = new Set(all.map((hit) => hit.item.group)).size === 1;

  const byGroup = new Map<GroupName, Scored[]>();
  for (const hit of all) {
    if (bestSet.has(hit)) continue;
    const list = byGroup.get(hit.item.group);
    if (list) list.push(hit);
    else byGroup.set(hit.item.group, [hit]);
  }
  // groups in the order of their best remaining hit (ties keep GROUP_ORDER, the sort being stable)
  const groups = GROUP_ORDER.filter((title) => title !== "Recent" && byGroup.has(title)).map((title) => ({
    title,
    hits: byGroup.get(title) ?? [],
  }));
  groups.sort((a, b) => rank(b.hits[0]) - rank(a.hits[0]));
  const sections: Section[] = [
    { title: BEST_MATCH, hits: best },
    ...groups.map((g) => ({ title: g.title, hits: g.hits.slice(0, solo ? SOLO_CAP : GROUP_CAP) })),
  ];
  // a sentence goes to the agent first; a name is looked up first, with the agent last
  if (canAsk()) {
    const ask: Section = { title: "Ask", hits: [{ item: askItem(query), score: 0, ranges: [] }] };
    if (readsAsQuestion(query) || all.length === 0) sections.unshift(ask);
    else sections.push(ask);
  }
  return sections;
}

/** The row that hands the query to the agent of the drawing in front. */
function askItem(query: string): Item {
  return { id: ASK_ID, group: "Commands", label: "Ask the agent", detail: query, icon: ASK_ICON, run: () => void askAgent(query) };
}

/** The label with the matched characters marked. */
function highlight(text: string, ranges: readonly (readonly [number, number])[]): (string | Node)[] {
  if (ranges.length === 0) return [text];
  const out: (string | Node)[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) out.push(text.slice(at, start));
    out.push(h("mark", { text: text.slice(start, end) }));
    at = end;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function render(): void {
  const s = session;
  if (!s) return;
  const query = s.input.value.trim();
  const nodes: Node[] = [];
  const rows: Scored[] = [];
  const els: HTMLElement[] = [];
  for (const section of sectionsFor(s, query)) {
    if (section.hits.length === 0) continue;
    if (rows.length >= ROW_LIMIT) break;
    nodes.push(h("div", { cls: "sx-group", text: section.title, attrs: { role: "presentation" } }));
    for (const hit of section.hits) {
      if (rows.length >= ROW_LIMIT) break;
      const index = rows.length;
      rows.push(hit);
      const el = itemElement(hit, index);
      els.push(el);
      nodes.push(el);
    }
  }
  if (rows.length === 0) {
    nodes.push(
      h("div", {
        cls: "sx-empty",
        text: query === "" ? "Nothing to show yet. Type to search." : `Nothing matches "${query}".`,
      }),
    );
  }
  s.rows = rows;
  s.els = els;
  s.list.replaceChildren(...nodes);
  s.active = Math.min(s.active, Math.max(0, rows.length - 1));
  const current = els[s.active];
  if (current) {
    current.classList.add("active");
    current.setAttribute("aria-selected", "true");
  }
  s.input.setAttribute("aria-activedescendant", current?.id ?? "");
}

function itemElement(hit: Scored, index: number): HTMLElement {
  const { item } = hit;
  const el = h(
    "div",
    {
      cls: item.off ? "sx-item sx-off" : "sx-item",
      attrs: {
        role: "option",
        id: `sx-row-${index}`,
        "aria-selected": "false",
        "data-index": String(index),
        ...(item.checked ? { "aria-checked": String(item.checked()) } : {}),
      },
    },
    h("span", { cls: "sx-icon", html: item.icon }),
    h(
      "span",
      { cls: "sx-text" },
      h("span", { cls: "sx-label" }, ...highlight(item.label, hit.ranges)),
      item.detail ? h("span", { cls: "sx-detail", text: item.detail, attrs: item.id === ASK_ID ? { translate: "no" } : {} }) : null,
    ),
    item.keys ? h("kbd", { cls: "sx-keys", text: item.keys }) : null,
    item.checked ? h("input", { cls: "sx-check", checked: item.checked(), attrs: { type: "checkbox", tabindex: "-1", "aria-hidden": "true" } }) : null,
    item.usage ? h("span", { cls: "sx-usage-hint", text: `${IS_MAC ? "⌘" : "Ctrl+"}↵ usages` }) : null,
  );
  el.addEventListener("pointermove", () => {
    if (session && session.active !== index) setActive(index, false);
  });
  el.addEventListener("click", () => run(hit.item));
  return el;
}
