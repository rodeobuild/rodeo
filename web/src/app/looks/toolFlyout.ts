// Photoshop's toolbar slots and their flyouts (ToolboxSpec.slots, customize). A slot is one square
// button that shows the tool last picked from its group, with a small triangle in its corner; a press
// held 300 ms or a right-click drops the flyout, a panel beside the button with a row for each tool of
// the group. Picking a row runs that tool and makes it the one the slot shows (toolSlots.ts). The "…"
// of the toolbox drops the same kind of panel (openFlyout). Only one flyout is open at a time.

import "./toolFlyout.css";
import { h } from "../dom.ts";
import { buttonTip, commandChecked, commandEnabled, commandIcon, commandWhy, keepTitle, onButtonsRefresh, runCommand } from "./commands.ts";
import { followTool, onSlots, shownTool, showTool, slotTools } from "./toolSlots.ts";
import { toast } from "../toast.ts";
import type { LookButton } from "./types.ts";

/** How long a press is held before the flyout drops, as Photoshop's is. */
const HOLD_MS = 300;

/** What a flyout is built from: the button it drops from, the side it goes to, and its rows. */
export interface FlyoutOptions {
  readonly anchor: HTMLElement;
  /** the side of the anchor the panel goes to: "right" for a toolbox on the left of the drawing */
  readonly beside: "left" | "right";
  readonly title: string;
  readonly rows: readonly HTMLElement[];
  /** called when the flyout closes, however it closes */
  readonly onClose?: () => void;
}

/** An open flyout: its panel, and the call that takes it down. */
export interface Flyout {
  readonly anchor: HTMLElement;
  readonly panel: HTMLElement;
  readonly close: () => void;
}

let current: { flyout: Flyout; done: () => void } | null = null;

/** Takes down the open flyout, if there is one. */
export function closeFlyout(): void {
  current?.done();
}

/** Whether the flyout dropped from `anchor` is the one open now. */
export function flyoutOpenAt(anchor: HTMLElement): boolean {
  return current?.flyout.anchor === anchor;
}

/** Drops a flyout beside its anchor, its top level with the anchor's, and kept on the screen. Any open flyout closes first. */
export function openFlyout(o: FlyoutOptions): Flyout {
  closeFlyout();
  const panel = h(
    "div",
    { cls: "lk-tool-flyout", attrs: { role: "dialog", "aria-label": o.title } },
    h("div", { cls: "lk-tool-flyout-list" }, ...o.rows),
  );
  document.body.append(panel);
  const a = o.anchor.getBoundingClientRect();
  const pr = panel.getBoundingClientRect();
  const left = o.beside === "right" ? a.right + 2 : a.left - pr.width - 2;
  const top = Math.min(a.top, window.innerHeight - pr.height - 4);
  panel.style.left = `${Math.round(Math.max(4, Math.min(left, window.innerWidth - pr.width - 4)))}px`;
  panel.style.top = `${Math.round(Math.max(4, top))}px`;

  const onDown = (e: PointerEvent): void => {
    const at = e.target as Node;
    if (!panel.contains(at) && !o.anchor.contains(at)) done();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") done();
  };
  const onResize = (): void => done();
  const done = (): void => {
    if (current?.flyout !== flyout) return;
    current = null;
    panel.remove();
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
    o.onClose?.();
  };
  const flyout: Flyout = { anchor: o.anchor, panel, close: done };
  current = { flyout, done };
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", onResize);
  return flyout;
}

/** A flyout's row: a square at its left (filled when `selected`), the icon, the name and the key on the right. */
export function toolRow(o: { readonly label: string; readonly icon?: string; readonly keys?: string; readonly selected?: boolean; readonly title?: string; readonly onPick: () => void }): HTMLElement {
  const row = h(
    "button",
    { cls: "lk-tool-row", attrs: { type: "button", "aria-label": o.label, title: o.title ?? o.label } },
    h("span", { cls: `lk-tool-sel${o.selected ? " on" : ""}` }),
    h("span", { cls: "lk-tool-icon", html: o.icon ?? "" }),
    h("span", { cls: "lk-tool-name", text: o.label }),
    h("span", { cls: "lk-tool-key", text: o.keys ?? "" }),
  );
  if (o.selected) row.setAttribute("aria-current", "true");
  row.addEventListener("click", () => o.onPick());
  return row;
}

/** A command's row in a flyout: runs it when it can, says why when it can't, and shows the tool in use as selected. */
function commandRow(slot: LookButton, b: LookButton, shown: LookButton): HTMLElement {
  return toolRow({
    label: b.label,
    icon: commandIcon(b),
    keys: b.keys,
    selected: b === shown,
    title: buttonTip(b),
    onPick: () => {
      if (!commandEnabled(b.do)) {
        const why = commandWhy(b.do);
        if (why) toast(why);
        return;
      }
      closeFlyout();
      runCommand(b.do);
      showTool(slot, b);
    },
  });
}

/** A slot's face: what the toolbox draws for a button with `more` when `slots` is on. */
export interface SlotFace {
  readonly el: HTMLElement;
  /** Draws the face again: the tool shown now, lit while its command is checked. */
  readonly paint: () => void;
  /** Stops it following the tools and slots. */
  readonly dispose: () => void;
}

/** A slot button: one square showing the tool shown, a click runs it, a held press or right-click drops its flyout. */
export function slotFace(slot: LookButton, iconOnly: boolean): SlotFace {
  const btn = h("button", {
    cls: `lk-btn lk-slot${iconOnly ? " lk-icon-only" : ""}`,
    attrs: { type: "button" },
  });
  const icon = h("span", { cls: "lk-btn-icon" });
  const mark = h("span", { cls: "lk-slot-mark", attrs: { "aria-hidden": "true" } });
  btn.append(icon, mark);

  let shownLabel = "";
  let holdTimer: number | null = null;
  // a press that opened the flyout must not also run the tool when it is let go on the button
  let suppressClick = false;

  // the tooltip follows the tool shown, and is re-titled with the language as every look button is
  keepTitle(btn, () => shownTool(slot));

  const paint = (): void => {
    const shown = shownTool(slot);
    if (shown.label !== shownLabel) {
      shownLabel = shown.label;
      icon.innerHTML = commandIcon(shown);
      btn.title = buttonTip(shown);
      btn.setAttribute("aria-label", shown.label);
    }
    btn.classList.toggle("on", commandChecked(shown.do));
    const enabled = commandEnabled(shown.do);
    btn.classList.toggle("off", !enabled);
    btn.setAttribute("aria-disabled", String(!enabled));
  };

  const open = (held: boolean): void => {
    if (flyoutOpenAt(btn)) return;
    const shown = shownTool(slot);
    const rows = slotTools(slot).map((b) => commandRow(slot, b, shown));
    const flyout = openFlyout({ anchor: btn, beside: "right", title: slot.label, rows, onClose: () => btn.setAttribute("aria-expanded", "false") });
    btn.setAttribute("aria-expanded", "true");
    if (!held) return;
    // let go over a row picks it, as Photoshop's flyout does
    const onUp = (e: PointerEvent): void => {
      document.removeEventListener("pointerup", onUp, true);
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      const hit = (e.target as Element | null)?.closest?.(".lk-tool-row");
      if (hit && flyout.panel.contains(hit)) (hit as HTMLElement).click();
    };
    document.addEventListener("pointerup", onUp, true);
  };

  const cancelHold = (): void => {
    if (holdTimer !== null) window.clearTimeout(holdTimer);
    holdTimer = null;
  };

  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    cancelHold();
    holdTimer = window.setTimeout(() => {
      holdTimer = null;
      open(true);
    }, HOLD_MS);
  });
  btn.addEventListener("pointerup", cancelHold);
  btn.addEventListener("pointerleave", cancelHold);

  btn.addEventListener("click", () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    closeFlyout();
    const shown = shownTool(slot);
    if (!commandEnabled(shown.do)) {
      const why = commandWhy(shown.do);
      if (why) toast(why);
      return;
    }
    runCommand(shown.do);
    paint();
  });

  btn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    cancelHold();
    open(false);
  });

  // the small triangle is the flyout's own button: its click drops the flyout (or takes it up)
  mark.addEventListener("click", (e) => {
    e.stopPropagation();
    cancelHold();
    if (flyoutOpenAt(btn)) closeFlyout();
    else open(false);
  });

  const offSlots = onSlots(paint);
  const offRefresh = onButtonsRefresh(paint);
  paint();
  return {
    el: btn,
    paint,
    dispose: () => {
      cancelHold();
      offSlots();
      offRefresh();
      if (flyoutOpenAt(btn)) closeFlyout();
    },
  };
}

/**
 * Keeps every slot showing the tool in use: called as the buttons refresh (any tool change, from a
 * key, a menu or another button). Returns the call that stops it.
 */
export function followSlots(slots: () => readonly LookButton[]): () => void {
  return onButtonsRefresh(() => followTool(slots()));
}

/** Rows of a customize flyout: the first "Edit Toolbar…", then a rule, then one row per tool taken off the toolbar. */
export function customizeRows(edit: () => void, extras: readonly LookButton[], pick: (b: LookButton) => void): HTMLElement[] {
  const rows: HTMLElement[] = [toolRow({ label: "Edit Toolbar…", onPick: edit })];
  if (extras.length) rows.push(h("div", { cls: "lk-tool-rule", attrs: { role: "separator" } }));
  for (const b of extras) {
    rows.push(toolRow({ label: b.label, icon: commandIcon(b), keys: b.keys, title: buttonTip(b), onPick: () => pick(b) }));
  }
  return rows;
}
