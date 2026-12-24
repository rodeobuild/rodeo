// What the tool column (toolColumn.ts) is set to: shown or not, the kind of work it is laid out for,
// whether it names its tools, and the tool each of its buttons holds. Kept in this browser. Apart
// from the column itself, so the top bar and the docks can follow it without loading it.

import { disciplineOf, type Discipline } from "./disciplines.ts";
import { onLayoutChange } from "./ownLayout.ts";

const KEY = "openvwx.toolColumn.v1";

interface Kept {
  on: boolean;
  /** the kind of work; null until one is chosen, which a new drawing asks about */
  work: string | null;
  /** its tools named beside their icons; null follows the window's width */
  names: boolean | null;
  /** the tool each family's button holds, by the family's first tool */
  held: Record<string, string>;
}

/** a window this wide has room for the names (px) */
const NAMES_FROM = 1180;
/** a phone keeps its own bar of tools along the bottom */
const PHONE = typeof matchMedia === "function" ? matchMedia("(max-width: 560px)") : null;

function read(): Kept {
  const kept: Kept = { on: true, work: null, names: null, held: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    if (!raw || typeof raw !== "object") return kept;
    if (raw.on === false) kept.on = false;
    if (typeof raw.work === "string") kept.work = raw.work;
    if (typeof raw.names === "boolean") kept.names = raw.names;
    for (const [k, v] of Object.entries(raw.held ?? {})) if (typeof v === "string") kept.held[k] = v;
  } catch {
    // unreadable or blocked storage: as it starts
  }
  return kept;
}

const state = read();
const listeners = new Set<() => void>();
/** set while the Tools or Tool Sets palette is open: the same tools twice would only take room */
let yielding = false;

function changed(keep = true): void {
  if (keep) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // storage blocked: for this visit only
    }
  }
  for (const fn of listeners) fn();
}

/** Calls `fn` whenever the column is shown, hidden, laid out for other work or its names change. */
export function onToolColumn(fn: () => void): void {
  listeners.add(fn);
}

/** Whether the column has its place in the window: wanted, in Rodeo's own layout, and not on a phone. */
export function toolColumnOn(): boolean {
  return state.on && !yielding && document.documentElement.dataset.look === undefined && !document.body.classList.contains("embed") && !PHONE?.matches;
}

/** Whether it is wanted (Window › Tool Column's tick). */
export function toolColumnWanted(): boolean {
  return state.on;
}

/** Whether the window has room for it at all: a phone hasn't. */
export function toolColumnFits(): boolean {
  return !PHONE?.matches;
}

export function setToolColumnWanted(on: boolean): void {
  if (state.on === on) return;
  state.on = on;
  changed();
}

/** The tool palettes are open, or not: the column gives way to them. */
export function yieldToolColumn(on: boolean): void {
  if (yielding === on) return;
  yielding = on;
  changed(false);
}

/** the kind of work the drawing in front is of (disciplines.ts), until one is chosen here */
let drawings: string | null = null;

/** The kind of work the column is laid out for: the one chosen, else the drawing's own. */
export function workNow(): Discipline {
  return disciplineOf(state.work ?? drawings);
}

/** What the drawing in front says of its work; it decides only while none has been chosen. */
export function setDrawingWork(id: string | null): void {
  if (drawings === id) return;
  drawings = id;
  if (state.work === null) changed(false);
}

/** Whether a kind of work has been chosen in this browser. */
export function workChosen(): boolean {
  return state.work !== null;
}

export function setWork(id: string): void {
  if (state.work === id) return;
  state.work = id;
  changed();
}

/** Whether the column names its tools. */
export function columnNames(): boolean {
  return state.names ?? window.innerWidth >= NAMES_FROM;
}

export function setColumnNames(on: boolean): void {
  state.names = on;
  changed();
}

/** The tool a family's button holds: the one last used of it, or its first. */
export function heldTool(tools: readonly string[]): string {
  const kept = state.held[tools[0]];
  return kept !== undefined && tools.includes(kept) ? kept : tools[0];
}

export function holdTool(tools: readonly string[], id: string): void {
  if (state.held[tools[0]] === id) return;
  state.held[tools[0]] = id;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage blocked: for this visit only
  }
}

// a window made narrower or wider, and another layout: the column comes, goes or drops its names
if (PHONE) PHONE.addEventListener("change", () => changed(false));
if (typeof window !== "undefined") {
  let wide = window.innerWidth >= NAMES_FROM;
  window.addEventListener("resize", () => {
    const now = window.innerWidth >= NAMES_FROM;
    if (now === wide) return;
    wide = now;
    if (state.names === null) changed(false);
  });
  onLayoutChange(() => changed(false));
}
