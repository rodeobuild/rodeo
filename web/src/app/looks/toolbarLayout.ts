// Photoshop's Customize Toolbar (ToolboxSpec.customize), opened by the "…" of the toolbox (Edit Toolbar…).
// The dialog has the toolbar's slots on the left and Extra Tools on the right, each slot a box of its
// tools: drag a tool row or a box's top to move it. The Show row turns the foot items on and off; Done
// keeps the layout in this browser, per look, and Cancel or Escape drops it. The layout itself, and the
// moves in it, are in toolbarLayoutMath.ts (no DOM).

import "./toolbarLayout.css";
import { h } from "../dom.ts";
import { toast } from "../toast.ts";
import { showDialog } from "../menubar.ts";
import { registerMenu } from "../ext.ts";
import { buttonTip, commandIcon } from "./commands.ts";
import { currentSpec } from "./looks.ts";
import {
  ALL_SHOWN, FOOT_FLAGS, buttonsByLabel, clearLayout, cloneLayout, defaultLayout, extrasOf, groupsOf, moveLayout, parseLayout, resolveLayout, sameLayout,
  type Box, type Layout, type ShowFlags, type Source, type Target,
} from "./toolbarLayoutMath.ts";
import type { LookButton, ToolboxGroup, ToolboxSpec } from "./types.ts";

/** What the toolbox shows: its groups, the tools taken off it (Extra Tools), and the foot's Show flags. */
export interface ToolboxLayout {
  readonly groups: readonly ToolboxGroup[];
  readonly extras: readonly LookButton[];
  readonly show: ShowFlags;
}

/** The key the layout is kept under, per look. */
function storeKey(): string {
  return `openvwx.look.toolbarLayout.${document.documentElement.dataset.look ?? "rodeo"}`;
}

/** The layout kept in this browser, or null when none is kept (or it cannot be read). */
function readSaved(): Layout | null {
  try {
    const raw = localStorage.getItem(storeKey());
    return raw === null ? null : parseLayout(JSON.parse(raw));
  } catch {
    // storage blocked or not JSON: as if nothing were saved
    return null;
  }
}

/** Keeps the layout, or forgets it when it is the look's own. */
function writeSaved(l: Layout | null): void {
  try {
    if (l === null) localStorage.removeItem(storeKey());
    else localStorage.setItem(storeKey(), JSON.stringify(l));
  } catch {
    // storage blocked: the layout lasts for this visit
  }
}

/** The toolbox's groups, Extra Tools and Show flags as the look has them now: the defaults until one is saved. */
export function layoutOf(spec: ToolboxSpec): ToolboxLayout {
  const saved = readSaved();
  if (!saved) return { groups: spec.groups, extras: [], show: { ...ALL_SHOWN } };
  const buttons = buttonsByLabel(spec.groups);
  const state = resolveLayout(defaultLayout(spec.groups), saved, new Set(buttons.keys()));
  return { groups: groupsOf(state, buttons), extras: extrasOf(state, buttons), show: state.show };
}

const INSTRUCTIONS = "Drag tools between the Toolbar and Extra Tools. Extra Tools show under the … at the foot of the toolbar.";

// the Show row's glyphs: the foreground and background squares, drawn here
const COLOURS_GLYPH = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9" fill="none" stroke="currentColor"/><rect x="5.5" y="5.5" width="9" height="9" fill="currentColor"/></svg>`;

const listeners = new Set<() => void>();

/** Calls `fn` whenever Done saves a layout (the toolbox draws itself again); returns the call that stops it. */
export function onToolbarLayout(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Opens the Customize Toolbar dialog over the drawing; the toolbox follows when Done saves a new layout. */
export function openCustomizeToolbar(spec: ToolboxSpec): void {
  void runCustomize(spec);
}

// Photoshop's Edit › Toolbar…: a row in Edit while the look's toolbox can be customized
registerMenu("Edit", () => {
  const spec = currentSpec().toolbox;
  return spec?.customize ? ["-", { label: "Toolbar…", run: () => openCustomizeToolbar(spec) }] : [];
});

async function runCustomize(spec: ToolboxSpec): Promise<void> {
  const defaults = defaultLayout(spec.groups);
  const buttons = buttonsByLabel(spec.groups);
  const known = new Set(buttons.keys());
  let draft: Layout = resolveLayout(defaults, readSaved(), known);
  // where each drop zone sits in the dialog, rebuilt with the lists
  const targets = new Map<Element, Target>();
  // the drag in hand, if one is: its call takes it down (the dialog closing takes it down too)
  const drag: { cancel: (() => void) | null } = { cancel: null };
  const host = h("div", { cls: "lk-cz" });

  const edit = (next: Layout): void => {
    draft = next;
    render();
  };

  /** Starts a drag from a tool row or a box's top: it moves once the pointer has gone 4 px, and lets go on a drop zone. */
  const beginDrag = (e: PointerEvent, src: Source, name: string): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let ghost: HTMLElement | null = null;
    let over: HTMLElement | null = null;
    let aim: Target | null = null;

    const setOver = (el: HTMLElement | null, t: Target | null): void => {
      if (over !== el) {
        over?.classList.remove("lk-cz-over");
        el?.classList.add("lk-cz-over");
        over = el;
      }
      aim = t;
    };
    const move = (ev: PointerEvent): void => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
        ghost = h("div", { cls: "lk-cz-ghost", text: name });
        document.body.append(ghost);
        document.body.classList.add("lk-cz-dragging");
      }
      ghost.style.left = `${ev.clientX + 10}px`;
      ghost.style.top = `${ev.clientY + 8}px`;
      // the zone under the pointer: the nearest ancestor that is a drop zone
      let hit: { el: HTMLElement; t: Target } | null = null;
      for (let n = document.elementFromPoint(ev.clientX, ev.clientY); n && !hit; n = n.parentElement) {
        const t = targets.get(n);
        if (t && n instanceof HTMLElement) hit = { el: n, t };
      }
      setOver(hit?.el ?? null, hit?.t ?? null);
    };
    const end = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      over?.classList.remove("lk-cz-over");
      ghost?.remove();
      ghost = null;
      document.body.classList.remove("lk-cz-dragging");
      drag.cancel = null;
    };
    const up = (): void => {
      const dropOn = aim;
      const wasDragging = ghost !== null;
      end();
      if (wasDragging && dropOn) edit(moveLayout(draft, src, dropOn));
    };
    drag.cancel = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
  };

  /** A drop zone: a thin gap between boxes, or the empty space of a list. */
  const zone = (t: Target, cls: string, text?: string): HTMLElement => {
    const el = h("div", { cls, text: text ?? "" });
    targets.set(el, t);
    return el;
  };

  /** A tool's row: its icon, its name, its key letter at the right. The first is the face the slot shows. */
  const row = (label: string, face: boolean, from: Source): HTMLElement | null => {
    const b = buttons.get(label);
    if (!b) return null;
    const el = h(
      "div",
      { cls: `lk-cz-row${face ? " lk-cz-face" : ""}`, attrs: { title: buttonTip(b) } },
      h("span", { cls: "lk-cz-sel", attrs: { "aria-hidden": "true" } }),
      h("span", { cls: "lk-cz-icon", html: commandIcon(b) }),
      h("span", { cls: "lk-cz-name", text: b.label }),
      h("span", { cls: "lk-cz-key", text: b.keys ?? "" }),
    );
    el.addEventListener("pointerdown", (e) => beginDrag(e, from, b.label));
    return el;
  };

  /** A box: a slot of the toolbar or a box of Extra Tools. Dropping anywhere on it joins it. */
  const boxEl = (box: Box, extra: boolean): HTMLElement => {
    const first = box[0];
    const grip = h("div", { cls: "lk-cz-grip", attrs: { title: "Drag to move the whole box" } });
    grip.addEventListener("pointerdown", (e) => beginDrag(e, { kind: "box", first }, buttons.get(first)?.label ?? first));
    const el = h("div", { cls: `lk-cz-box${extra ? " lk-cz-xbox" : ""}` }, grip, ...box.map((label, i) => row(label, !extra && i === 0, { kind: "tool", label })).filter((r): r is HTMLElement => r !== null));
    targets.set(el, { kind: "join", box: first });
    return el;
  };

  /** The toolbar's sections: the slots top to bottom, a thin rule between the sections, a gap before each slot. */
  const toolbarList = (): HTMLElement => {
    const body = h("div", { cls: "lk-cz-body" });
    if (draft.sections.length === 0) body.append(zone({ kind: "end", list: "toolbar" }, "lk-cz-fill", "Drop tools here"));
    draft.sections.forEach((section, si) => {
      section.forEach((box, bi) => {
        const before = si === 0 && bi === 0;
        const prev = draft.sections[si][bi - 1] ?? draft.sections[si - 1]?.at(-1);
        body.append(zone(before || !prev ? { kind: "before", box: box[0] } : { kind: "after", box: prev[0] }, "lk-cz-gap"));
        if (si > 0 && bi === 0) body.append(h("div", { cls: "lk-cz-rule", attrs: { role: "separator" } }));
        body.append(boxEl(box, false));
      });
    });
    if (draft.sections.length > 0) body.append(zone({ kind: "end", list: "toolbar" }, "lk-cz-fill"));
    return h("div", { cls: "lk-cz-list lk-cz-toolbar" }, h("div", { cls: "lk-cz-head", text: "Toolbar" }), body);
  };

  /** Extra Tools: a box per slot taken off the toolbar, a gap before each, and the space below takes a box too. */
  const extrasList = (): HTMLElement => {
    const body = h("div", { cls: "lk-cz-body" });
    draft.extras.forEach((box, i) => {
      body.append(zone(i === 0 ? { kind: "before", box: box[0] } : { kind: "after", box: draft.extras[i - 1][0] }, "lk-cz-gap"));
      body.append(boxEl(box, true));
    });
    if (draft.extras.length > 0) body.append(zone({ kind: "after", box: draft.extras[draft.extras.length - 1][0] }, "lk-cz-gap"));
    body.append(zone({ kind: "end", list: "extras" }, "lk-cz-fill", draft.extras.length === 0 ? "Drop tools here to take them off the toolbar" : ""));
    return h("div", { cls: "lk-cz-list lk-cz-extras" }, h("div", { cls: "lk-cz-head", text: "Extra Tools" }), body);
  };

  /** The Show row: the four foot items, each a toggle that is pressed while it shows. */
  const showRow = (): HTMLElement => {
    const footIcon = (key: keyof ShowFlags): string => {
      const i = FOOT_FLAGS.indexOf(key);
      return i === -1 ? "" : (spec.footButtons?.[i]?.icon ?? "");
    };
    const items: { key: keyof ShowFlags; label: string; glyph: string; text?: string }[] = [
      { key: "more", label: "Edit Toolbar", glyph: "", text: "…" },
      { key: "colours", label: "Foreground and Background Colors", glyph: COLOURS_GLYPH },
      { key: "quickMask", label: "Quick Mask", glyph: footIcon("quickMask") },
      { key: "screenMode", label: "Screen Mode", glyph: footIcon("screenMode") },
    ];
    const toggles = items.map((it) => {
      const on = draft.show[it.key];
      const btn = h("button", {
        cls: `lk-cz-show${on ? " on" : ""}`,
        attrs: { type: "button", "aria-pressed": String(on), "aria-label": it.label, title: it.label },
        ...(it.text ? { text: it.text } : { html: it.glyph }),
      });
      btn.addEventListener("click", () => edit({ ...cloneLayout(draft), show: { ...draft.show, [it.key]: !on } }));
      return btn;
    });
    return h("div", { cls: "lk-cz-showrow" }, h("span", { cls: "lk-cz-label", text: "Show:" }), ...toggles);
  };

  /** Restore Defaults, Clear Tools, Save Preset and Load Preset: the layout, as a file or back to the look's own. */
  const actionRow = (): HTMLElement => {
    const restore = h("button", { cls: "btn", text: "Restore Defaults", attrs: { type: "button" } });
    restore.addEventListener("click", () => edit(cloneLayout(defaults)));
    const clear = h("button", { cls: "btn", text: "Clear Tools", attrs: { type: "button" } });
    clear.addEventListener("click", () => edit(clearLayout(draft)));
    const save = h("button", { cls: "btn", text: "Save Preset…", attrs: { type: "button" } });
    save.addEventListener("click", () => savePreset(draft));
    const load = h("button", { cls: "btn", text: "Load Preset…", attrs: { type: "button" } });
    load.addEventListener("click", () => loadPreset((raw) => {
      const parsed = parseLayout(raw);
      if (!parsed) {
        toast("That file is not a toolbar preset.");
        return;
      }
      edit(resolveLayout(defaults, parsed, known));
    }));
    return h("div", { cls: "lk-cz-actions" }, restore, clear, save, load);
  };

  const render = (): void => {
    targets.clear();
    host.replaceChildren(
      h("p", { cls: "lk-cz-hint", text: INSTRUCTIONS }),
      h("div", { cls: "lk-cz-lists" }, toolbarList(), extrasList()),
      showRow(),
      actionRow(),
    );
  };
  render();

  const result = await showDialog<Layout>({
    title: "Customize Toolbar",
    cls: "lk-cz-dialog",
    body: [host],
    okLabel: "Done",
    check: () => ({ value: draft }),
  });
  drag.cancel?.();
  if (!result) return;
  // the look's own layout is not kept: Done with it back as it was forgets the saved one
  writeSaved(sameLayout(result, defaults) ? null : cloneLayout(result));
  for (const fn of listeners) fn();
}

/** Downloads the layout as a .json file: the preset Load Preset… reads back. */
function savePreset(l: Layout): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(l, null, 2)], { type: "application/json" }));
  const link = h("a", { attrs: { href: url, download: "toolbar-layout.json" } });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a .json preset the person picks, and hands its parsed value to `got`; a file that is not JSON is reported. */
function loadPreset(got: (raw: unknown) => void): void {
  const input = h("input", { attrs: { type: "file", accept: ".json,application/json" } });
  input.style.display = "none";
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    file
      .text()
      .then((text) => got(JSON.parse(text) as unknown))
      .catch(() => toast("That file is not a toolbar preset."));
  });
  input.click();
}
