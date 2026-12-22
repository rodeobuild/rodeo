// Photoshop's History palette (palette "psHistory"): the undo steps of the open drawing, oldest at the
// top, with the top row standing for the file as it was opened. Each step is named by the command
// that made it (the session records the name each command gives its step: "Levels", "Brush Tool",
// "Paste"; a step no command named shows as "Edit"). The last step done is highlighted; the steps
// after it are the ones that can be redone and show dimmed. A click goes to that step by undoing or
// redoing as many times as it takes. Names are read from the session each time it changes, so the
// list is the session's own state.

import { h } from "../../../app/dom.ts";
import { redo, undo } from "../../../app/commands.ts";
import { registerPalette } from "../../../app/ext.ts";
import { store } from "../../../app/state.ts";
import { live, sensed } from "./shared.ts";
import "./palettes.css";

/** The name a step with none shows. */
const UNNAMED = "Edit";

/** Shows the History list. */
export function historyPalette(): HTMLElement {
  const list = h("div", { cls: "ps-hist-list", attrs: { role: "listbox", "aria-label": "History" } });
  const top = h("button", { cls: "ps-hist-row ps-hist-open", attrs: { type: "button" } });
  top.addEventListener("click", () => goTo(0));

  const draw = (): void => {
    watchSession(draw);
    const s = store.session;
    const names = s ? s.stepNames() : { undo: [], redo: [] };
    const done = names.undo.length;
    top.textContent = store.fileName || "Untitled";
    top.title = "Revert";
    top.classList.toggle("is-current", done === 0);
    const rows: HTMLElement[] = [];
    names.undo.forEach((name, i) => {
      rows.push(stepRow(name ?? UNNAMED, i === done - 1, false, () => goTo(i + 1)));
    });
    names.redo.forEach((name, i) => {
      rows.push(stepRow(name ?? UNNAMED, false, true, () => goTo(done + i + 1)));
    });
    list.replaceChildren(...rows);
  };

  const root = h("div", { cls: "ps-hist" }, h("div", { cls: "ps-hist-top" }, top), list);
  live(["session", "file", "layer", "selection"], draw);
  // every undo or redo is a session change, whether or not a store event follows it
  watchSession(draw);
  return root;
}

/** The session whose changes redraw the list, and the call that stops watching it. */
let watched: unknown = null;
let unwatch: (() => void) | null = null;

/** Calls `draw` on every change of the open drawing, following it when another one opens and letting go of one that closed. */
function watchSession(draw: () => void): void {
  const s = store.session;
  if (s === watched) return;
  unwatch?.();
  watched = s;
  unwatch = s ? s.onChange(() => draw()) : null;
}

/** One row for a step; `current` marks the last step done, `redoable` a step that is undone. */
function stepRow(name: string, current: boolean, redoable: boolean, go: () => void): HTMLElement {
  const row = h("button", {
    cls: `ps-hist-row${current ? " is-current" : ""}${redoable ? " is-undone" : ""}`,
    text: name,
    attrs: { type: "button", title: name },
  });
  row.addEventListener("click", go);
  return row;
}

/**
 * Goes to step `target` (0 is the file as opened, the undo count otherwise): undo or redo as many
 * times as the difference between here and there.
 */
function goTo(target: number): void {
  const s = store.session;
  if (!s) return;
  const here = s.stepNames().undo.length;
  if (target < here) for (let i = here; i > target; i--) undo();
  else for (let i = here; i < target; i++) redo();
}

registerPalette({
  id: "psHistory",
  title: "History",
  side: "right",
  hidden: true,
  body: sensed(historyPalette()),
});
