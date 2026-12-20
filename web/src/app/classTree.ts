// Class names with hyphens as a tree: "Architecture-Walls-Exterior" is a class under the folder
// "Architecture" › "Walls", as Vectorworks shows it with hierarchical class display. Up to four
// levels; a fifth hyphen and beyond stays in the last level's name. Pure logic (no DOM), so
// classTree.check.ts can run it in Node. The Navigation panel's and the Organization dialog's class
// lists and the class menus draw its rows.

import type { Visibility } from "@rodeo.build/vwx";

/** the most levels a class name is split into */
export const MAX_LEVELS = 4;
const SEPARATOR = "-";
/** joins the levels of a path into a key (a control character, never in a name) */
const KEY_SEP = "\u0001";
const HIERARCHY_KEY = "rodeo.classHierarchy";

/** The levels of a class name: one, unless it has hyphens between non-empty parts. */
export function splitClassName(name: string): string[] {
  if (!name.includes(SEPARATOR)) return [name];
  const parts = name.split(SEPARATOR).map((p) => p.trim());
  // an empty part ("A--B", "A-") is no level: the name stays whole
  if (parts.some((p) => p === "")) return [name];
  if (parts.length <= MAX_LEVELS) return parts;
  return [...parts.slice(0, MAX_LEVELS - 1), parts.slice(MAX_LEVELS - 1).join(SEPARATOR)];
}

export interface ClassTreeInput {
  readonly index: number;
  readonly name: string;
}

/** One row of a class list: a class at its level, or a folder for a level that is no class of its own. */
export interface ClassTreeRow {
  /** unique within the list; the key a collapsed folder or parent class is kept under */
  readonly key: string;
  /** this level's name (the whole name in a flat list) */
  readonly label: string;
  readonly depth: number;
  /** the class at this level, or null for a folder */
  readonly index: number | null;
  /** the classes at this level and under it: what the row's visibility control sets */
  readonly below: readonly number[];
  /** it has levels under it */
  readonly hasChildren: boolean;
  readonly expanded: boolean;
}

interface Node {
  readonly key: string;
  readonly label: string;
  readonly depth: number;
  index: number | null;
  readonly children: Node[];
  readonly members: number[];
}

/** The classes as a tree, each level in the order its first class appears. */
function buildTree(classes: readonly ClassTreeInput[]): Node[] {
  const roots: Node[] = [];
  const byKey = new Map<string, Node>();
  for (const c of classes) {
    const parts = splitClassName(c.name);
    const last = parts.length - 1;
    let container = roots;
    let key = "";
    for (let depth = 0; depth <= last; depth++) {
      key = depth === 0 ? parts[0] : `${key}${KEY_SEP}${parts[depth]}`;
      let node = byKey.get(key);
      if (!node) {
        node = { key, label: parts[depth], depth, index: null, children: [], members: [] };
        byKey.set(key, node);
        container.push(node);
      }
      if (depth < last || node.index === null) {
        node.members.push(c.index);
        if (depth === last) node.index = c.index;
      } else {
        // two classes whose names differ only in spacing ("A-B", "A - B") share a path: each keeps its row
        container.push({ key: `${key}${KEY_SEP}${c.index}`, label: node.label, depth, index: c.index, children: [], members: [c.index] });
      }
      container = node.children;
    }
  }
  return roots;
}

/**
 * The rows of a class list in display order. With `tree` off each class is a row of its whole name;
 * with it on, classes sit under their folders, and what is under a key in `collapsed` is left out.
 */
export function classRows(classes: readonly ClassTreeInput[], opts: { tree: boolean; collapsed: ReadonlySet<string> }): ClassTreeRow[] {
  if (!opts.tree) {
    return classes.map((c) => ({ key: String(c.index), label: c.name, depth: 0, index: c.index, below: [c.index], hasChildren: false, expanded: false }));
  }
  const out: ClassTreeRow[] = [];
  const walk = (nodes: readonly Node[]): void => {
    for (const n of nodes) {
      const expanded = !opts.collapsed.has(n.key);
      out.push({ key: n.key, label: n.label, depth: n.depth, index: n.index, below: [...n.members], hasChildren: n.children.length > 0, expanded });
      if (expanded) walk(n.children);
    }
  };
  walk(buildTree(classes));
  return out;
}

/**
 * The state a folder or parent row shows for its classes: their common visibility, or null when
 * they differ ("mixed"). No classes: visible.
 */
export function rollupVisibility(values: readonly Visibility[]): Visibility | null {
  if (values.length === 0) return "visible";
  return values.every((v) => v === values[0]) ? values[0] : null;
}

/** One entry of a native class menu: a class, or a folder shown (disabled) above its classes. */
export interface ClassMenuItem {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  /** a class the drawing names (not None): shown in its own language */
  readonly own?: boolean;
}

/** The class menu's entries in tree order, each level indented; a folder is a disabled entry. */
export function classMenuItems(classes: readonly ClassTreeInput[], tree: boolean): ClassMenuItem[] {
  const names = new Map(classes.map((c) => [c.index, c.name]));
  return classRows(classes, { tree, collapsed: new Set() }).map((r) => {
    const indent = "   ".repeat(r.depth);
    if (r.index === null) return { value: `folder:${r.key}`, label: `${indent}${r.label}`, disabled: true, own: false };
    return { value: String(r.index), label: `${indent}${r.label}`, disabled: false, own: names.get(r.index) !== "None" };
  });
}

/** A class name not in `taken`: `base` with " 1", " 2"… after it (not a hyphen, which would nest it). */
export function freeClassName(base: string, taken: ReadonlySet<string>): string {
  for (let i = 1; ; i++) {
    const name = `${base} ${i}`;
    if (!taken.has(name)) return name;
  }
}

/** The hierarchy setting as the session has it, when storage refused it. */
let override: boolean | null = null;
const listeners = new Set<() => void>();

/** Whether class lists show the hierarchy. On by default; kept in this browser. */
export function hierarchyOn(): boolean {
  if (override !== null) return override;
  try {
    return globalThis.localStorage?.getItem(HIERARCHY_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Turns the hierarchy on or off in every class list. */
export function setClassHierarchy(on: boolean): void {
  override = on;
  try {
    globalThis.localStorage?.setItem(HIERARCHY_KEY, on ? "on" : "off");
  } catch {
    // no storage here: the choice lasts this session
  }
  for (const fn of listeners) fn();
}

/** Calls `fn` when the hierarchy setting changes; returns the way to stop listening. */
export function onClassHierarchy(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
