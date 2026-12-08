// Photoshop's toolbar slots (ToolboxSpec.slots): each toolbox button with a flyout stands for a group
// of tools (its own and its `more`) and shows the one last picked from the group, the first until
// then. Picking a tool any way at all (the flyout, its key, a menu, another look's button) makes it
// the one its slot shows, so the slot follows the tool in use as Photoshop's does. Kept per look in
// this browser. The toolbox (bars.ts) draws the slots; the look's keys ask which tool a slot shows.

import { commandChecked } from "./commands.ts";
import type { LookButton } from "./types.ts";

/** A slot's tools: the button itself, then its flyout. */
export function slotTools(slot: LookButton): readonly LookButton[] {
  return [slot, ...(slot.more ?? [])];
}

function storeKey(): string {
  return `openvwx.look.slots.${document.documentElement.dataset.look ?? "rodeo"}`;
}

/** Each slot's shown tool by the slot's label, as this browser keeps them. */
function kept(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey()) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

let memo: { key: string; map: Record<string, string> } | null = null;

function map(): Record<string, string> {
  const key = storeKey();
  if (!memo || memo.key !== key) memo = { key, map: kept() };
  return memo.map;
}

const listeners = new Set<() => void>();

/** Calls `fn` whenever a slot's shown tool changes; returns the call that stops it. */
export function onSlots(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The tool slot `slot` shows: the last picked from its group, else its first. */
export function shownTool(slot: LookButton): LookButton {
  const label = map()[slot.label];
  return slotTools(slot).find((b) => b.label === label) ?? slot;
}

/** Makes `tool` the one slot `slot` shows. */
export function showTool(slot: LookButton, tool: LookButton): void {
  const m = map();
  if ((m[slot.label] ?? slot.label) === tool.label) return;
  m[slot.label] = tool.label;
  try {
    localStorage.setItem(storeKey(), JSON.stringify(m));
  } catch {
    // storage blocked: it lasts for this visit
  }
  for (const fn of listeners) fn();
}

/**
 * Follows the tool in use: the slot that holds a lit tool shows it, and a slot of commands shows the
 * one checked (the screen mode F went to). Call after a tool may have changed (the toolbox calls it
 * as its buttons refresh).
 */
export function followTool(slots: readonly LookButton[]): void {
  for (const slot of slots) {
    const tools = slotTools(slot);
    if (tools.length < 2) continue;
    const lit = tools.filter((b) => commandChecked(b.do));
    // a tool in several of the group's modes lights only its own (LookDeps.toolModes); when more
    // than one is lit (a tool with no mode and one in a mode), the shown one keeps its place
    if (lit.length === 0 || lit.includes(shownTool(slot))) continue;
    showTool(slot, lit[0]);
  }
}

/** The tools of `slot` that `letter` picks, as its tooltips name them ("M"): Shift with it goes round them. */
export function letterTools(slot: LookButton, letter: string): readonly LookButton[] {
  return slotTools(slot).filter((b) => b.keys?.toUpperCase() === letter.toUpperCase());
}
