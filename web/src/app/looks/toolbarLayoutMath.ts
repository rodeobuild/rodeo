// Photoshop's Customize Toolbar as plain data, with no DOM: the toolbar's sections, each a row of slots,
// each slot a box of tool labels (its first label is the tool its face shows), the Extra Tools boxes,
// and the Show flags for the foot of the toolbar. toolbarLayout.ts draws the dialog and keeps the
// layout in this browser; the functions here turn a layout into the toolbox's groups and move tools
// and slots about in it. Tools are named by their labels, which are unique across the look.

import type { LookButton, ToolboxGroup } from "./types.ts";

/** The foot items the Show row turns on and off. */
export interface ShowFlags {
  /** the "…" Edit Toolbar button */
  readonly more: boolean;
  /** the foreground and background colour squares */
  readonly colours: boolean;
  /** Quick Mask */
  readonly quickMask: boolean;
  /** Screen Mode */
  readonly screenMode: boolean;
}

/** The foot's footButtons in the order the look lists them, each with the Show flag that hides it. */
export const FOOT_FLAGS: readonly (keyof ShowFlags)[] = ["quickMask", "screenMode"];

/** A box of tool labels: a toolbar slot, or a box in Extra Tools. */
export type Box = string[];

/** A layout: the toolbar's sections of slots, the Extra Tools boxes, and the Show flags. Plain data, kept as JSON. */
export interface Layout {
  readonly sections: Box[][];
  readonly extras: Box[];
  readonly show: ShowFlags;
}

/** What a drag takes: one tool row, or a whole box (a slot, or an Extra Tools box) by its top. */
export type Source = { readonly kind: "tool"; readonly label: string } | { readonly kind: "box"; readonly first: string };

/**
 * Where a drag lets go: a join into the box whose first label is `box`, a new box just before or after
 * it, or a new box at the end of the toolbar or of Extra Tools.
 */
export type Target =
  | { readonly kind: "join"; readonly box: string }
  | { readonly kind: "before"; readonly box: string }
  | { readonly kind: "after"; readonly box: string }
  | { readonly kind: "end"; readonly list: "toolbar" | "extras" };

export const ALL_SHOWN: ShowFlags = { more: true, colours: true, quickMask: true, screenMode: true };

/** Copies a layout so that no list in it is shared with another. */
export function cloneLayout(l: Layout): Layout {
  return { sections: l.sections.map((s) => s.map((b) => [...b])), extras: l.extras.map((b) => [...b]), show: { ...l.show } };
}

/** The layout the look ships: each group a section, each button a slot with its flyout, nothing in Extra Tools. */
export function defaultLayout(groups: readonly ToolboxGroup[]): Layout {
  return {
    sections: groups.map((g) => g.buttons.map((b) => [b.label, ...(b.more ?? []).map((m) => m.label)])),
    extras: [],
    show: { ...ALL_SHOWN },
  };
}

/** Every button of the groups by its label: the slots and their flyouts. */
export function buttonsByLabel(groups: readonly ToolboxGroup[]): Map<string, LookButton> {
  const out = new Map<string, LookButton>();
  for (const g of groups) {
    for (const b of g.buttons) {
      out.set(b.label, b);
      for (const m of b.more ?? []) out.set(m.label, m);
    }
  }
  return out;
}

/** The labels of the toolbar, top to bottom, in order: every tool once. */
export function toolbarLabels(l: Layout): string[] {
  return l.sections.flatMap((s) => s.flat());
}

function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asNames(v: unknown): string[] {
  return asList(v).filter((x): x is string => typeof x === "string");
}

/**
 * A layout as it was kept (parsed JSON), with its shape checked: anything not a label is dropped, and
 * null when the value is not a layout at all. Labels the look does not have are dropped later, by
 * resolveLayout.
 */
export function parseLayout(raw: unknown): Layout | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.sections) || !Array.isArray(o.extras)) return null;
  const sh = (o.show && typeof o.show === "object" ? o.show : {}) as Record<string, unknown>;
  const flag = (k: keyof ShowFlags): boolean => (typeof sh[k] === "boolean" ? (sh[k] as boolean) : true);
  return {
    sections: asList(o.sections).map((s) => asList(s).map(asNames)),
    extras: asList(o.extras).map(asNames),
    show: { more: flag("more"), colours: flag("colours"), quickMask: flag("quickMask"), screenMode: flag("screenMode") },
  };
}

/** Where a tool's box sits in the toolbar: its section and slot. */
function inToolbar(l: Layout, label: string): { a: number; b: number } | null {
  for (let a = 0; a < l.sections.length; a++) {
    const b = l.sections[a].findIndex((box) => box.includes(label));
    if (b !== -1) return { a, b };
  }
  return null;
}

/**
 * The layout to show: with nothing saved, the defaults. Otherwise the saved one with unknown labels
 * dropped, a label named twice kept once, empty boxes and sections dropped, and every tool the saved
 * layout does not name put back where the defaults have it: into the slot of a tool it shares a slot
 * with, else as a new slot after (or before) the nearest default slot that is still on the toolbar.
 */
export function resolveLayout(defaults: Layout, saved: Layout | null, known: ReadonlySet<string>): Layout {
  if (!saved) return cloneLayout(defaults);
  const seen = new Set<string>();
  const keep = (label: string): boolean => {
    if (!known.has(label) || seen.has(label)) return false;
    seen.add(label);
    return true;
  };
  const out: Layout = { sections: [], extras: [], show: { ...saved.show } };
  for (const section of saved.sections) {
    const slots = section.map((box) => box.filter(keep)).filter((box) => box.length > 0);
    if (slots.length > 0) out.sections.push(slots);
  }
  for (const box of saved.extras) {
    const kept = box.filter(keep);
    if (kept.length > 0) out.extras.push(kept);
  }

  // the default slots in order, each with its labels; a new tool goes back to where the default has it
  const flat: DefaultTool[] = [];
  defaults.sections.forEach((section, si) => section.forEach((slot) => slot.forEach((label) => flat.push({ label, slot, section: si }))));
  flat.forEach((entry, i) => {
    if (seen.has(entry.label) || !known.has(entry.label)) return;
    seen.add(entry.label);
    placeMissing(out, entry.label, flat, i);
  });
  return out;
}

/** A default tool with its default slot and default section (by index). */
interface DefaultTool {
  readonly label: string;
  readonly slot: readonly string[];
  readonly section: number;
}

/**
 * Puts a tool the saved layout did not name where the default layout has it: into the slot of a tool it
 * shares a slot with when that is on the toolbar; else a new slot after (or before) the nearest default
 * tool of its section that is; else a new section after the section of the nearest earlier default tool.
 */
function placeMissing(out: Layout, label: string, flat: readonly DefaultTool[], at: number): void {
  const me = flat[at];
  for (const sib of me.slot) {
    const where = sib === label ? null : inToolbar(out, sib);
    if (where) {
      out.sections[where.a][where.b].push(label);
      return;
    }
  }
  for (let k = at - 1; k >= 0 && flat[k].section === me.section; k--) {
    const where = inToolbar(out, flat[k].label);
    if (where) {
      out.sections[where.a].splice(where.b + 1, 0, [label]);
      return;
    }
  }
  for (let k = at + 1; k < flat.length && flat[k].section === me.section; k++) {
    const where = inToolbar(out, flat[k].label);
    if (where) {
      out.sections[where.a].splice(where.b, 0, [label]);
      return;
    }
  }
  for (let k = at - 1; k >= 0; k--) {
    const where = inToolbar(out, flat[k].label);
    if (where) {
      out.sections.splice(where.a + 1, 0, [[label]]);
      return;
    }
  }
  out.sections.unshift([[label]]);
}

/** A button for a slot: the first tool's own button, with the rest of its tools as its flyout. Never mutates the look's buttons. */
function slotButton(tools: readonly LookButton[]): LookButton {
  const [face, ...rest] = tools;
  const plainFace: LookButton = { ...face, more: undefined };
  if (rest.length === 0) return plainFace;
  return { ...plainFace, more: rest.map((b) => ({ ...b, more: undefined })) };
}

/** The toolbox's groups for a layout: a group per section, a slot button per slot. Unknown labels are skipped. */
export function groupsOf(l: Layout, buttons: ReadonlyMap<string, LookButton>): ToolboxGroup[] {
  return l.sections.map((section) => ({
    buttons: section
      .map((slot) => slot.map((label) => buttons.get(label)).filter((b): b is LookButton => b !== undefined))
      .filter((tools) => tools.length > 0)
      .map(slotButton),
  }));
}

/** The tools in Extra Tools, one after another, for the "…" flyout's rows. */
export function extrasOf(l: Layout, buttons: ReadonlyMap<string, LookButton>): LookButton[] {
  return l.extras.flat().map((label) => buttons.get(label)).filter((b): b is LookButton => b !== undefined).map((b) => ({ ...b, more: undefined }));
}

/** Every slot of the toolbar taken off it into Extra Tools, as its own box (Photoshop's Clear Tools). */
export function clearLayout(l: Layout): Layout {
  const copy = cloneLayout(l);
  const extras = [...copy.extras];
  for (const section of copy.sections) for (const slot of section) extras.push(slot);
  return { sections: [], extras, show: copy.show };
}

/** Whether the foot item at `index` of footButtons is shown. */
export function footShown(show: ShowFlags, index: number): boolean {
  const flag = FOOT_FLAGS[index];
  return flag === undefined ? true : show[flag];
}

/** Whether two layouts hold the same boxes in the same order and the same flags. */
export function sameLayout(a: Layout, b: Layout): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The labels a drag takes: one tool, or every tool of a box. null when the source is not in the layout. */
function payloadOf(l: Layout, src: Source): string[] | null {
  if (src.kind === "box") {
    const found = findBox(l, src.first);
    return found ? [...found.box] : null;
  }
  const isThere = inToolbar(l, src.label) !== null || l.extras.some((b) => b.includes(src.label));
  return isThere ? [src.label] : null;
}

/** A box by its first label: where it is, and the box itself. */
function findBox(l: Layout, first: string): { toolbar: { a: number; b: number } | null; extra: number; box: Box } | null {
  for (let a = 0; a < l.sections.length; a++) {
    const b = l.sections[a].findIndex((box) => box[0] === first);
    if (b !== -1) return { toolbar: { a, b }, extra: -1, box: l.sections[a][b] };
  }
  const c = l.extras.findIndex((box) => box[0] === first);
  if (c !== -1) return { toolbar: null, extra: c, box: l.extras[c] };
  return null;
}

/** Takes the payload out of the layout: a tool out of its box, a box out of the layout. Empty boxes and sections go. */
function removePayload(l: Layout, src: Source): void {
  if (src.kind === "box") {
    const found = findBox(l, src.first);
    if (!found) return;
    if (found.toolbar) {
      const { a, b } = found.toolbar;
      l.sections[a].splice(b, 1);
      if (l.sections[a].length === 0) l.sections.splice(a, 1);
    } else {
      l.extras.splice(found.extra, 1);
    }
    return;
  }
  const at = inToolbar(l, src.label);
  if (at) {
    const box = l.sections[at.a][at.b];
    box.splice(box.indexOf(src.label), 1);
    if (box.length === 0) l.sections[at.a].splice(at.b, 1);
    if (l.sections[at.a].length === 0) l.sections.splice(at.a, 1);
    return;
  }
  for (let c = 0; c < l.extras.length; c++) {
    const box = l.extras[c];
    if (box.includes(src.label)) {
      box.splice(box.indexOf(src.label), 1);
      if (box.length === 0) l.extras.splice(c, 1);
      return;
    }
  }
}

/**
 * Moves a tool or a whole box to a target, and returns the new layout (the same one when nothing
 * moves: a drop onto the box it came from). A tool joins a box as its last tool; a box keeps its tools
 * together; a new box is a slot on the toolbar or a box in Extra Tools, as the target's list is.
 */
export function moveLayout(l: Layout, src: Source, dst: Target): Layout {
  const payload = payloadOf(l, src);
  if (!payload) return l;
  if (dst.kind !== "end" && payload.includes(dst.box)) return l;
  if (dst.kind !== "end" && !findBox(l, dst.box)) return l;

  const out = cloneLayout(l);
  removePayload(out, src);

  if (dst.kind === "end") {
    if (dst.list === "extras") {
      out.extras.push([...payload]);
    } else if (out.sections.length > 0) {
      out.sections[out.sections.length - 1].push([...payload]);
    } else {
      out.sections.push([[...payload]]);
    }
    return out;
  }

  const to = findBox(out, dst.box);
  if (!to) return l;
  if (dst.kind === "join") {
    to.box.push(...payload);
    return out;
  }
  const at = dst.kind === "before" ? 0 : 1;
  if (to.toolbar) {
    out.sections[to.toolbar.a].splice(to.toolbar.b + at, 0, [...payload]);
  } else {
    out.extras.splice(to.extra + at, 0, [...payload]);
  }
  return out;
}
