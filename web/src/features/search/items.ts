// What Search Everything can pick: menu commands, tools, Quick Preferences, palettes,
// layers, classes, saved views, tutorials (rodeo.build/learn), symbol definitions and objects. Each is an Item with a group, its
// text, an icon, what picking it does and, for a symbol or a class, the target
// Find Usages looks for (⌘Enter). Objects are scored as they are scanned, with a cap
// on the hits.

import type { ObjectInfo, VwxDocument } from "@rodeo.build/vwx";
import type { AppContext } from "../../app/ext.ts";
import { setActiveClass, setActiveLayer } from "../../app/commands.ts";
import { TOOL_ICON, UI_ICON } from "../../app/icons.ts";
import { QUICK_PREFS } from "../../app/quickPrefs.ts";
import { shortcutText, type Row } from "../../app/menu.ts";
import { shownMenus } from "../../app/menubar.ts";
import { readingMenus } from "../../app/picturesWarm.ts";
import { savedViews } from "../../app/panels/views.ts";
import { store } from "../../app/state.ts";
import { allTools, tradeName } from "../../app/toolbar.ts";
import { toolKeyLabel } from "../../app/toolKeys.ts";
import { fuzzyMatch, fuzzyMatchEach, type FuzzyMatch } from "@rodeo.build/search/fuzzy";
import { isDerivedId, kindName, labelOf, namesOf, textOf, type Names } from "@rodeo.build/search/describe";
import { COMMAND_ICON, GROUP_ICON, LEARN_ICON, PALETTE_ICON, QUERY_ICON, SYMBOL_ICON } from "./glyphs.ts";
import { revealObject } from "./select.ts";
import type { UsageTarget } from "./usages.ts";

export type GroupName = "Recent" | "Commands" | "Tools" | "Quick Preferences" | "Palettes" | "Layers" | "Classes" | "Saved Views" | "Tutorials" | "Symbols" | "Objects";

/** The order the groups are listed in. */
export const GROUP_ORDER: readonly GroupName[] = ["Recent", "Commands", "Tools", "Quick Preferences", "Palettes", "Layers", "Classes", "Saved Views", "Tutorials", "Symbols", "Objects"];

/** Groups an empty query does not list: they are long, and a query is what finds in them. */
export const BROWSE_GROUPS: ReadonlySet<GroupName> = new Set<GroupName>(["Tutorials", "Symbols", "Objects"]);

export interface Item {
  /** a stable key, which the recent picks keep */
  readonly id: string;
  readonly group: GroupName;
  readonly label: string;
  readonly detail: string;
  /** the shortcut as the menus show it, e.g. "⇧⌘K" */
  readonly keys?: string;
  /** trusted static markup */
  readonly icon: string;
  readonly run: () => void;
  /** what Find Usages looks up for ⌘Enter, when it applies */
  readonly usage?: UsageTarget;
  /** a Quick Preference: whether it is on; picking it turns it over and leaves the palette open */
  readonly checked?: () => boolean;
  /** a command that can't run now: the step that makes it work. It is listed greyed, and picking it says this */
  readonly off?: string;
}

/** An item and how well it matched the query. */
export interface Scored {
  readonly item: Item;
  readonly score: number;
  /** ranges of the label the query matched, for highlighting */
  readonly ranges: readonly (readonly [number, number])[];
}

/** Submenus that list files, drawings or commands already listed, rather than commands of their own. */
const LIST_MENUS: ReadonlySet<string> = new Set(["File › Open Recent", "Edit › Recent Commands", "Window › Drawings"]);

/** Every menu command with a run, as "Menu › Item" with its shortcut; the ones that can't run now carry the reason (`off`). Submenus are read as they stand, those built as they open too. */
export function commandItems(): Item[] {
  const out: Item[] = [];
  const walk = (prefix: string, rows: readonly Row[], inheritedOff: string | null): void => {
    for (const row of rows) {
      if (row === "-") continue;
      const path = `${prefix} › ${row.label}`;
      const off = inheritedOff ?? (row.enabled && !row.enabled() ? ((): string => { try { return row.why?.() || OFF_FALLBACK; } catch { return OFF_FALLBACK; } })() : null);
      if (row.items) {
        if (LIST_MENUS.has(path)) continue;
        let sub: readonly Row[];
        try {
          // read for the list, not opened: the Bitmap submenu's raster warm-up waits for real picture work
          const items = row.items;
          sub = typeof items === "function" ? readingMenus(items) : items;
        } catch {
          continue;
        }
        walk(path, sub, off);
        continue;
      }
      if (!row.run) continue;
      out.push({
        id: `cmd:${path}`,
        group: "Commands",
        label: path,
        detail: off ?? "",
        ...(row.keys ? { keys: shortcutText(row.keys) } : {}),
        icon: COMMAND_ICON,
        run: row.run,
        ...(off ? { off } : {}),
      });
    }
  };
  // the menus as shown, so a command's path says where its row is found now
  for (const menu of shownMenus()) walk(menu.title, menu.rows, null);
  return out;
}

const OFF_FALLBACK = "Not available now";

export function toolItems(ctx: AppContext): Item[] {
  const seen = new Set<string>();
  const out: Item[] = [];
  for (const t of allTools()) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const key = toolKeyLabel(t.id);
    // a tool under a plainer name is found by the trade's too
    const trade = tradeName(t.id);
    out.push({
      id: `tool:${t.id}`,
      group: "Tools",
      label: t.label,
      detail: ["Tool", trade, key].filter(Boolean).join(" · "),
      icon: TOOL_ICON[t.id],
      run: () => ctx.setTool(t.id),
    });
  }
  return out;
}

/** Every Quick Preference, listed in the View bar's pop-up or not, each a switch. */
export function prefItems(): Item[] {
  return QUICK_PREFS.map((p) => ({
    id: `pref:${p.id}`,
    group: "Quick Preferences",
    label: p.label,
    detail: "Quick preference",
    icon: UI_ICON.quickPrefs,
    run: () => p.set(!p.on()),
    checked: () => p.on(),
  }));
}

export function paletteItems(ctx: AppContext): Item[] {
  return ctx.palettes.entries().map((p) => ({
    id: `palette:${p.id}`,
    group: "Palettes",
    label: p.name,
    detail: "Palette · show",
    icon: PALETTE_ICON,
    run: () => ctx.palettes.reveal(p.id),
  }));
}

export function layerItems(doc: VwxDocument): Item[] {
  return doc.layers().map((l) => ({
    id: `layer:${l.id}`,
    group: "Layers",
    label: l.title ? `${l.name} · ${l.title}` : l.name,
    detail: `${l.kind === "sheet" ? "Sheet layer" : `Design layer · 1:${l.scale}`} · ${l.objectCount} objects`,
    icon: UI_ICON.layers,
    run: () => setActiveLayer(l.id),
  }));
}

export function classItems(doc: VwxDocument): Item[] {
  return doc.classes().map((c) => {
    const name = c.name || "None";
    return {
      id: `class:${c.index}`,
      group: "Classes",
      label: name,
      detail: `Class · ${c.objectCount} objects`,
      icon: UI_ICON.classes,
      run: () => setActiveClass(c.index),
      usage: { kind: "class", index: c.index, name },
    };
  });
}

export function viewItems(): Item[] {
  const views = savedViews();
  if (!views) return [];
  return views.names().map((name, i) => ({
    id: `view:${name}`,
    group: "Saved Views",
    label: name,
    detail: "Saved view",
    icon: UI_ICON.savedViews,
    run: () => savedViews()?.open(i),
  }));
}

export function symbolItems(ctx: AppContext, doc: VwxDocument): Item[] {
  return doc.symbolDefs().map((s) => ({
    id: `symbol:${s.index}`,
    group: "Symbols",
    label: s.name,
    detail: s.folder ? `Symbol · ${s.folder}` : "Symbol",
    icon: SYMBOL_ICON,
    run: () => {
      // as the Resources palette chooses a symbol for the Symbol tool
      store.activeSymbol = s.index;
      store.emit("symbol");
      ctx.setTool("symbol");
    },
    usage: { kind: "symbol", index: s.index, name: s.name },
  }));
}

/** The tutorials on rodeo.build/learn, once the server has listed them; null until then. */
let tutorials: Item[] | null = null;
let tutorialsAsked: Promise<void> | null = null;

/**
 * Asks the site for its tutorials, once; settles when they are listed (or cannot be: the desktop app and a
 * page that is offline go without). The palette asks as it opens and gathers its items again when this settles.
 */
export function loadTutorials(): Promise<void> {
  tutorialsAsked ??= fetch("/api/learn/index", { headers: { Accept: "application/json" } })
    .then((res) => (res.ok ? (res.json() as Promise<{ tutorials?: { slug: string; title: string; summary: string; url: string }[] }>) : null))
    .then((data) => {
      tutorials = (data?.tutorials ?? []).map((t) => ({
        id: `learn:${t.slug}`,
        group: "Tutorials",
        label: t.title,
        detail: `Tutorial · ${t.summary}`,
        icon: LEARN_ICON,
        run: () => void window.open(t.url, "_blank", "noopener"),
      }));
    })
    .catch(() => {
      tutorials = [];
    });
  return tutorialsAsked;
}

/** Whether the tutorials have been listed (or found to be out of reach). */
export function tutorialsListed(): boolean {
  return tutorials !== null;
}

/** The items of every group but Objects, which are searched as the query is typed. */
export function staticItems(ctx: AppContext): Item[] {
  const doc = store.session?.doc ?? null;
  return [
    ...commandItems(),
    ...toolItems(ctx),
    ...prefItems(),
    ...paletteItems(ctx),
    ...(doc ? layerItems(doc) : []),
    ...(doc ? classItems(doc) : []),
    ...viewItems(),
    ...(tutorials ?? []),
    ...(doc ? symbolItems(ctx, doc) : []),
  ];
}

/** An object as an item: picking it reveals it (select, activate its layer, zoom). */
export function objectItem(ctx: AppContext, names: Names, o: ObjectInfo): Item {
  const layer = names.layers.get(o.layerId) ?? "";
  return {
    id: `object:${o.id}`,
    group: "Objects",
    label: labelOf(o, names),
    detail: `${kindName(o)} · ${o.className || "None"} · ${layer}`,
    icon: objectIcon(o),
    run: () => revealObject(ctx, o.id),
  };
}

function objectIcon(o: ObjectInfo): string {
  switch (o.kind) {
    case "line":
      return TOOL_ICON.line;
    case "rect":
      return TOOL_ICON.rect;
    case "polygon":
      return TOOL_ICON.polygon;
    case "polyline":
      return TOOL_ICON.polyline;
    case "arc":
      return TOOL_ICON.circle;
    case "text":
      return TOOL_ICON.text;
    case "group":
      return GROUP_ICON;
    case "symbol":
      return SYMBOL_ICON;
    default:
      return QUERY_ICON;
  }
}

/**
 * Fuzzy match of an item: its label, or its detail at half weight. A detail is capped below
 * the lowest label tier (the scattered band starts at 2000), so a label match always ranks above one found only in the detail.
 */
export function scoreItem(query: string, item: Item): Scored | null {
  const label = fuzzyMatch(query, item.label);
  const detail = item.detail ? fuzzyMatch(query, item.detail) : null;
  return scoreOf(item, label, detail);
}

/** scoreItem for a whole list of items at once: their labels and details are matched in one call (fuzzyMatchEach). */
export function scoreItems(query: string, items: readonly Item[]): (Scored | null)[] {
  const texts: string[] = [];
  const at = (s: string): number => texts.push(s) - 1;
  const slots = items.map((item) => ({ label: at(item.label), detail: item.detail ? at(item.detail) : -1 }));
  const matches = fuzzyMatchEach(query, texts);
  return items.map((item, i) => {
    const slot = slots[i]!;
    return scoreOf(item, matches[slot.label] ?? null, slot.detail < 0 ? null : (matches[slot.detail] ?? null));
  });
}

function scoreOf(item: Item, label: FuzzyMatch | null, detail: FuzzyMatch | null): Scored | null {
  if (!label && !detail) return null;
  const detailScore = detail ? Math.min(detail.score * 0.5, 1999) : -Infinity;
  if (label && label.score >= detailScore) return { item, score: label.score, ranges: label.ranges };
  return { item, score: detailScore, ranges: [] };
}

/** How many objects objectSearch matches in one call before it checks whether it has enough. */
const OBJECT_CHUNK = 2000;

/**
 * The objects a query matches, best first, at most `limit`: by name (or what they are called),
 * text content, kind, class and layer. Parts of symbol instances are not searched (their instance is).
 */
export function objectSearch(ctx: AppContext, doc: VwxDocument, query: string, limit: number): Scored[] {
  const names = namesOf(doc);
  const out: Scored[] = [];
  // the objects are matched a chunk at a time, each chunk's texts in one call (fuzzyMatchEach), and scored in the same
  // order; the scan still stops once limit * 4 have matched, so a big drawing pays only for the chunks it reaches
  const texts: string[] = [];
  const at = (s: string): number => texts.push(s) - 1;
  const rows: { o: ObjectInfo; label: number; text: number; cls: number; lay: number; kind: number }[] = [];
  const flush = (): boolean => {
    const matches = fuzzyMatchEach(query, texts);
    for (const r of rows) {
      const best = matches[r.label] ?? null;
      let score = best ? best.score : -Infinity;
      let ranges: readonly (readonly [number, number])[] = best ? best.ranges : [];
      // the object's text, class, layer and kind count for less: each scaled, and a scaled one takes the place only when higher
      for (const [i, weight] of [[r.text, 0.8], [r.cls, 0.6], [r.lay, 0.5], [r.kind, 0.5]] as const) {
        const m = i < 0 ? null : (matches[i] ?? null);
        if (m && m.score * weight > score) {
          score = m.score * weight;
          ranges = [];
        }
      }
      if (score === -Infinity) continue;
      out.push({ item: objectItem(ctx, names, r.o), score, ranges });
      if (out.length >= limit * 4) return true;
    }
    texts.length = 0;
    rows.length = 0;
    return false;
  };
  let stopped = false;
  scan: for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) {
      if (isDerivedId(o.id)) continue;
      const label = labelOf(o, names);
      const text = textOf(o);
      rows.push({
        o,
        label: at(label),
        text: text && text !== label ? at(text) : -1,
        cls: at(o.className || "None"),
        lay: at(names.layers.get(o.layerId) ?? ""),
        kind: at(kindName(o)),
      });
      if (rows.length >= OBJECT_CHUNK && (stopped = flush())) break scan;
    }
  }
  if (!stopped && rows.length > 0) flush();
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
