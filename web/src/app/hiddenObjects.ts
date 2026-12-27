// The objects View > Hide Selected Objects, Show Selected Objects Only and Object Visibility hide,
// for each open drawing: not drawn, selected or snapped to, in plan or in 3D, nor shown in viewports,
// exported or printed, until Unhide Objects. Kept while the drawing is open; not saved with it (how
// Vectorworks marks a hidden object isn't known).

import type { VwxDocument } from "@rodeo.build/vwx/types";
import { store } from "./state.ts";
import { withoutHiddenIds } from "./withoutHiddenIds.ts";

const bySession = new WeakMap<object, Set<string>>();
const listeners: (() => void)[] = [];
let version = 0;

const NONE: ReadonlySet<string> = new Set();

/** The ids hidden in the open drawing (an object inside one is hidden with it). */
export function hiddenObjects(): ReadonlySet<string> {
  const s = store.session;
  return (s && bySession.get(s)) ?? NONE;
}

/** Bumped on every change, for what keeps a drawn picture. */
export function hiddenVersion(): number {
  return version;
}

/** Hides or shows objects in the open drawing: `hide` added, `show` taken out (all, with `show` null). */
export function changeHidden(hide: Iterable<string>, show: Iterable<string> | null): void {
  const s = store.session;
  if (!s) return;
  const set = bySession.get(s) ?? new Set<string>();
  if (show === null) set.clear();
  else for (const id of show) set.delete(id);
  for (const id of hide) set.add(id);
  bySession.set(s, set);
  version++;
  for (const f of listeners) f();
  store.emit("display");
}

/**
 * `doc` without the objects hidden in `session`, for an export of a drawing that may not be the open one (an agent
 * exporting another open drawing). `doc` itself when nothing is hidden there.
 */
export function withoutHiddenIn(session: object, doc: VwxDocument): VwxDocument {
  const hidden = bySession.get(session);
  return hidden && hidden.size > 0 ? withoutHiddenIds(doc, hidden) : doc;
}

/** Calls `f` whenever objects are hidden or shown. */
export function onHiddenChange(f: () => void): void {
  listeners.push(f);
}

/**
 * `doc` as exports and printing see it: without the hidden objects and what they hold, in its
 * objects and its 3D model. The drawing itself when nothing is hidden.
 */
export function withoutHidden(doc: VwxDocument): VwxDocument {
  const hidden = hiddenObjects();
  return hidden.size === 0 ? doc : withoutHiddenIds(doc, hidden);
}

