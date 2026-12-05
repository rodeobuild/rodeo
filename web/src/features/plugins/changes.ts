// openvwx.on("change", handler): tells the plug-ins that listen when the drawing in front changes,
// once the edits pause (CHANGE_QUIET_MS after the last, and at least every CHANGE_MOST_MS while they
// keep coming), with the objects the edits named. A change that isn't object by object (classes,
// layers, symbol definitions, what the 3D view shows, another drawing in front) says `everything`.

import { onDocument } from "../../app/ext.ts";
import { onHiddenChange } from "../../app/hiddenObjects.ts";
import { onColouringChange } from "../../app/space/colour.ts";
import { store } from "../../app/state.ts";
import type { ChangeEvent, EditSession } from "../../core/index.ts";
import type { PluginWorker } from "./worker.ts";

/** How long the edits must pause before listeners hear of them. */
export const CHANGE_QUIET_MS = 250;
/** The longest listeners wait while edits keep coming. */
export const CHANGE_MOST_MS = 1000;
/** The most ids one change lists; past them it says `everything`. */
export const CHANGE_MAX_IDS = 10_000;

/** What a plug-in's change handler is given (API.md). */
export interface PluginChange {
  /** the objects the edits named: top-level ones, ones inside groups, and deleted ones */
  readonly ids: string[];
  /** the change wasn't object by object: read again what you need */
  readonly everything: boolean;
  /** the drawing in front changed: one was opened or brought to the front, or the last was closed */
  readonly drawing: boolean;
}

const workers = new Set<PluginWorker>();
const ids = new Set<string>();
let everything = false;
let drawing = false;
let pending = false;
let quiet: ReturnType<typeof setTimeout> | undefined;
let most: ReturnType<typeof setTimeout> | undefined;
let watched: EditSession | null = null;
let unwatch: (() => void) | null = null;
let hooked = false;

function flush(): void {
  clearTimeout(quiet);
  clearTimeout(most);
  quiet = most = undefined;
  if (!pending) return;
  const change: PluginChange = { ids: everything ? [] : [...ids], everything, drawing };
  pending = everything = drawing = false;
  ids.clear();
  for (const w of [...workers]) {
    if (!w.alive) workers.delete(w);
    else w.event("change", change);
  }
}

function queue(): void {
  if (workers.size === 0) return;
  pending = true;
  clearTimeout(quiet);
  quiet = setTimeout(flush, CHANGE_QUIET_MS);
  most ??= setTimeout(flush, CHANGE_MOST_MS);
}

function edited(e: ChangeEvent): void {
  if (workers.size === 0) return;
  if (e.kind !== "objects" || e.ids.length === 0) everything = true;
  else if (!everything) {
    for (const id of e.ids) ids.add(id);
    if (ids.size > CHANGE_MAX_IDS) everything = true;
  }
  queue();
}

function shown(): void {
  if (workers.size === 0) return;
  everything = true;
  queue();
}

/** Follows the session in front's edits. */
function watch(session: EditSession | null): void {
  if (session === watched) return;
  unwatch?.();
  watched = session;
  unwatch = session ? session.onChange(edited) : null;
}

function hook(): void {
  if (hooked) return;
  hooked = true;
  watch(store.session);
  onDocument((session) => {
    watch(session);
    if (workers.size === 0) return;
    drawing = true;
    shown();
  });
  // what the 3D view shows without an edit: hidden objects, rooms coloured by a field, the layers shown
  onHiddenChange(shown);
  onColouringChange(shown);
  store.on(["layer", "display"], shown);
}

/** Tells `worker` of each change from now on, until it stops or the returned function is called. */
export function listenForChanges(worker: PluginWorker): () => void {
  hook();
  watch(store.session);
  workers.add(worker);
  return () => {
    workers.delete(worker);
  };
}
