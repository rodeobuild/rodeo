// Window-level keyboard shortcuts. Plain keys are ignored while typing in a
// field. Tool and drawing keys go to the controller first so an in-progress
// gesture can consume Enter, Backspace and Escape. ⌘ (Ctrl) combinations run the
// menu command whose key they are, as the menus show it and Menu Shortcuts…
// sets it (menubar.ts, menuKeys.ts), also while a field has focus: a field keeps
// its own editing keys (see fieldCombination).

import { setViz, store } from "./state.ts";
import { toolForKey } from "./toolKeys.ts";
import type { View } from "./view.ts";
import type { ToolController } from "./tools.ts";
import { deleteObjects, moveObjects, redo, setSelection, ZOOM_STEP, zoomStep } from "./commands.ts";
import { gridStep } from "./snap.ts";
import { toggleSmartOptions } from "./smartOptions.ts";
import { dataBar } from "./databar.ts";
import { ownLayout } from "./ownLayout.ts";
import { toast } from "./toast.ts";
import { runMenuCommand } from "./menubar.ts";
import { padCommand, padView } from "./padView.ts";
import { flipLookKey, lookEscape, lookKeepsTool, lookKey, lookModifiedKey, lookSpace, lookTypeKey } from "./looks/looks.ts";
import { keyDigit, keyLetter, keyName, loadLayoutMap, observeKey, typesWithAltGr } from "./keyName.ts";

export interface ShortcutActions {
  fit(): void;
  toggle3d(): void;
}

export interface ShortcutDeps {
  readonly controller: ToolController;
  readonly view: View;
  readonly actions: ShortcutActions;
  /** runs the menu command a ⌘ combination is the key of; false when it is none's */
  readonly menuShortcut: (e: KeyboardEvent) => boolean;
  /** whether a menu command has the key combination of `e` (it may be off now) */
  readonly menuHasShortcut: (e: KeyboardEvent) => boolean;
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

/** Input types that take typed text (the others are buttons, boxes and sliders). */
const TEXT_TYPES = new Set(["text", "search", "number", "email", "url", "tel", "password", "date", "time", "datetime-local", "month", "week"]);

/** A field the user types text into: a text box, a text area or rich text. */
function isTextField(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === "TEXTAREA") return true;
  return target.tagName === "INPUT" && TEXT_TYPES.has((target as HTMLInputElement).type);
}

/** The text a text field holds. */
function textOf(el: HTMLElement): string {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? "");
}

/** The text each text field held when it got focus or was last committed. */
const committedText = new WeakMap<HTMLElement, string>();

/** Whether a text field holds an edit that is not yet committed. */
function hasUncommittedEdit(el: HTMLElement): boolean {
  const was = committedText.get(el);
  return was !== undefined && was !== textOf(el);
}

/** ⌘/Ctrl keys a text field keeps for itself: select all, copy, paste and cut. */
const FIELD_KEYS = new Set(["a", "c", "v", "x"]);
/** Undo and redo: a text field keeps them while it holds an uncommitted edit. */
const UNDO_KEYS = new Set(["z", "y"]);

const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

/**
 * The pressed key, lower-cased, as the layout types it (keyName.ts): a letter on the keycap, not the position
 * (AZERTY's W types "z"). With Option held macOS replaces e.key (Option+V gives "√"), so the layout's letter is used then.
 */
function keyOf(e: KeyboardEvent): string {
  return keyName(e) ?? e.key.toLowerCase();
}

/**
 * A digit typed by the number row, by its physical key (AZERTY types "&" there, unshifted). Shift takes it to
 * the symbol QWERTY has there (Shift+7 types "/" on QWERTZ), so a shifted key counts only if it types a digit.
 */
function typedDigit(e: KeyboardEvent): string | null {
  if (e.shiftKey && !/^[0-9]$/.test(e.key)) return null;
  return keyDigit(e);
}

/*
 * Arrow-key nudges are summed and applied once per animation frame. Every edit
 * is a full document commit (~35 ms on the sample), so a held key must not queue
 * one edit per auto-repeat event. Any other key flushes the pending nudge first.
 */
const nudgeState = { dx: 0, dy: 0, ids: [] as string[], frame: 0 };

function nudge(e: KeyboardEvent, view: View): void {
  if (store.selection.size === 0) return;
  const step = gridStep(view.scale) * (e.shiftKey ? 10 : 1);
  const sx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
  const sy = e.key === "ArrowDown" ? -step : e.key === "ArrowUp" ? step : 0;
  // along the screen, in a rotated plan too
  const o = view.fromPlan({ x: 0, y: 0 });
  const to = view.fromPlan({ x: sx, y: sy });
  nudgeState.dx += to.x - o.x;
  nudgeState.dy += to.y - o.y;
  nudgeState.ids = [...store.selection];
  if (nudgeState.frame === 0) nudgeState.frame = requestAnimationFrame(flushNudge);
}

function flushNudge(): void {
  if (nudgeState.frame !== 0) cancelAnimationFrame(nudgeState.frame);
  const { dx, dy, ids } = nudgeState;
  nudgeState.dx = 0;
  nudgeState.dy = 0;
  nudgeState.frame = 0;
  moveObjects(ids, dx, dy);
}

/**
 * Cmd (Mac) or Ctrl combinations: the menu command whose key it is, else the
 * usual aliases (⌘Y redoes, ⌘+ and ⌘_ zoom). Returns true when the key was used.
 */
function handleModified(e: KeyboardEvent, deps: ShortcutDeps): boolean {
  if (deps.menuShortcut(e)) return true;
  // the zoom aliases go by the character typed (⌘+ and ⌘_, with Shift), as keyOf takes Shift away from symbols
  if (e.key === "+") {
    zoomStep(deps.view, ZOOM_STEP);
    return true;
  }
  if (e.key === "_") {
    zoomStep(deps.view, 1 / ZOOM_STEP);
    return true;
  }
  if (keyOf(e) === "y") {
    redo();
    return true;
  }
  return false;
}

/** Buttons and similar controls, which Space activates. */
function isControl(t: EventTarget | null): boolean {
  return t instanceof Element && t.closest("button, select, summary, [role=button], [role=option]") !== null;
}

/**
 * A ⌘ or Ctrl combination pressed while a field has focus. A text field keeps select all, copy, paste and cut,
 * and undo or redo while it holds an edit not yet committed (its own editing undoes that edit). Any other
 * combination that is a menu shortcut first commits the field, so its change applies and the command sees it,
 * then runs as it does with the drawing focused. Other combinations are left to the field as they are.
 */
function fieldCombination(e: KeyboardEvent, deps: ShortcutDeps): void {
  const target = e.target as HTMLElement;
  // a field that took the key itself (Menu Shortcuts… records one), a dialog, rich text being typed and a text
  // area (a chat box, a note) keep every combination, as before
  if (e.defaultPrevented || typesWithAltGr(e) || target.isContentEditable || target.tagName === "TEXTAREA") return;
  if (target.closest("[role=dialog], [aria-modal=true]")) return;
  // the letter on the keycap; a Cyrillic or Greek layout's Ctrl+Z is still Z (keyName.ts)
  const key = keyOf(e);
  const text = isTextField(target);
  // the data bar's field keeps the focus between corners: ⌘Z there takes the last one back, unless a size is being typed
  if (key === "z" && !e.shiftKey && !e.altKey && target.matches(".databar-input:not(.is-locked)") && deps.controller.takeBack()) {
    e.preventDefault();
    return;
  }
  if (text && FIELD_KEYS.has(key)) return;
  if (text && UNDO_KEYS.has(key) && hasUncommittedEdit(target)) return;
  const menu = deps.menuHasShortcut(e);
  if (!menu && !UNDO_KEYS.has(key)) return;
  if (text && menu && !UNDO_KEYS.has(key)) target.blur(); // the change event commits the edit
  if (handleModified(e, deps)) e.preventDefault();
}

export function installShortcuts(deps: ShortcutDeps): void {
  // what the layout types, learned from every press (keyName.ts): Option's symbols are read through it
  window.addEventListener("keydown", observeKey, true);
  void loadLayoutMap();
  // a field's edit is the change from the text it held when it got focus or was last committed
  window.addEventListener("focusin", (e) => {
    if (isTextField(e.target)) committedText.set(e.target, textOf(e.target));
  });
  window.addEventListener("change", (e) => {
    if (isTextField(e.target)) committedText.set(e.target, textOf(e.target));
  });

  window.addEventListener("keydown", (e) => {
    if (isTextEntry(e.target)) {
      // ⌥⌘G flips the layout from a field too (the command line, the agents' box): no field types it
      if (!e.defaultPrevented && !(e.target as HTMLElement).closest("[aria-modal=true]") && flipLookKey(e)) {
        e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey) fieldCombination(e, deps);
      return;
    }
    if (!ARROW_KEYS.has(e.key)) flushNudge();

    if (e.code === "Space") {
      if (isControl(e.target)) return; // let Space press a focused button
      e.preventDefault();
      // View › Work Like: Space is Enter in a look with a command line (Rhino, AutoCAD)
      if (!e.repeat && lookSpace()) return;
      if (!e.repeat) deps.controller.setSpace(true);
      return;
    }

    if (e.key === "Escape") {
      // View › Work Like: Escape ends a typed command waiting for a selection or an option
      if (lookEscape()) {
        e.preventDefault();
        return;
      }
      if (deps.controller.handleKey(e)) {
        e.preventDefault();
        return;
      }
      // one Esc puts the tool down, what it drew still selected; the next lets go of that
      if (ownLayout() && deps.controller.activeId !== "select") {
        deps.controller.setTool("select");
        e.preventDefault();
        return;
      }
      if (store.selection.size > 0) {
        setSelection([]);
        return;
      }
      // nothing in progress and nothing selected: Esc ends the tool, back to Select (what it drew stays),
      // unless the look keeps it as Photoshop does
      if (deps.controller.activeId !== "select" && !lookKeepsTool()) {
        deps.controller.setTool("select");
        e.preventDefault();
      }
      return;
    }

    // View › Work Like: ⌥⌘G back to the previous layout from any of them, then the look's own Ctrl and Alt keys before Rodeo's
    if (flipLookKey(e)) {
      e.preventDefault();
      return;
    }
    if ((e.metaKey || e.ctrlKey || e.altKey) && lookModifiedKey(e)) {
      e.preventDefault();
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      // Ctrl and the number pad's corners or 5: the view from below, before Ctrl+5 as the menus have it
      const below = e.ctrlKey && !e.metaKey ? padView(e) : null;
      if (below !== null) {
        e.preventDefault();
        if (!e.repeat) runMenuCommand(below);
        return;
      }
      const undoes = keyLetter(e) === "z" && !e.shiftKey && !e.altKey;
      if ((undoes && deps.controller.takeBack()) || handleModified(e, deps)) e.preventDefault();
      return;
    }
    if (e.altKey) return;

    // View › Work Like: in Rhino and AutoCAD what is typed over the drawing goes to the command line
    if (lookTypeKey(e)) {
      e.preventDefault();
      return;
    }

    // a number typed while a shape is being drawn starts the data bar's first field, its length (Data Bar Options)
    if (dataBar.instantKey(e, deps.controller.started())) {
      e.preventDefault();
      return;
    }

    // the number pad, before the tools (they take the number row's digits for their modes): the look's own use of it, else the standard views
    const view = padView(e);
    if (view !== null) {
      e.preventDefault();
      if (!lookKey(e) && !e.repeat) runMenuCommand(view);
      return;
    }
    const pad = padCommand(e);
    if (pad !== null || (e.code === "NumpadMultiply" && store.view3d)) {
      e.preventDefault();
      if (lookKey(e)) return;
      if (pad !== null) runMenuCommand(pad);
      // the lens stays as it was for when it changes back
      else if (!e.repeat) setViz(store.viz3d.projection === "perspective" ? { projection: "orthogonal", oblique: null } : { projection: "perspective" });
      return;
    }

    if (deps.controller.handleKey(e)) {
      e.preventDefault();
      return;
    }

    // View › Work Like: the look's own keys, two-key shortcuts and command line, before Rodeo's
    if (lookKey(e)) {
      e.preventDefault();
      return;
    }

    switch (typedDigit(e) ?? e.key) {
      case "Delete":
      case "Backspace":
        e.preventDefault();
        if (store.selection.size > 0) deleteObjects([...store.selection]);
        else if (ownLayout() && store.session && !e.repeat) toast("Select one or more objects first", "info");
        return;
      case "ArrowLeft":
      case "ArrowRight":
      case "ArrowUp":
      case "ArrowDown":
        e.preventDefault();
        nudge(e, deps.view);
        return;
      case "0":
        deps.actions.fit();
        return;
      case "3":
        deps.actions.toggle3d();
        return;
    }
    // by its place, so a layout typing another character there still opens it
    if (e.code === "Backquote" && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) toggleSmartOptions();
      return;
    }

    // Z over the drawing: the Snap Loupe, as Vectorworks keys it (the Zoom tool is ⇧Z)
    if (e.key === "z" && !e.repeat && deps.controller.snapLoupe()) {
      e.preventDefault();
      return;
    }
    // G over the drawing: the SmartCursor datum, as Vectorworks keys it (Regular Polygon is ⇧G)
    if (e.key === "g" && !e.repeat && deps.controller.toggleDatum()) {
      e.preventDefault();
      return;
    }

    if (!e.repeat) {
      const tool = /^[a-z]$/i.test(e.key) ? toolForKey(e.key, e.shiftKey) : null;
      if (tool) deps.controller.setTool(tool);
      // F: Quick Search, as Vectorworks keys it (Fillet is ⇧F), unless a tool has been given F
      else if (e.key === "f" && runMenuCommand("Tools › Quick Search…")) e.preventDefault();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") deps.controller.setSpace(false);
  });
}
