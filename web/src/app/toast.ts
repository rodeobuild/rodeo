// Transient messages at the bottom centre of the window.

import { h } from "./dom.ts";

export type ToastKind = "error" | "info";

const MAX_VISIBLE = 4;

const listeners = new Set<(message: string, kind: ToastKind) => void>();

/** Hears every message until the returned function is called (the Agents panel reads what an import said). */
export function onToast(fn: (message: string, kind: ToastKind) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function toast(message: string, kind: ToastKind = "error"): void {
  for (const fn of listeners) fn(message, kind);
  const host = document.getElementById("toasts");
  if (!host) {
    console.warn(message);
    return;
  }
  // a notice that stays (below) is not one of the passing messages pushed out to make room
  const passing = (): Element[] => [...host.children].filter((c) => !c.classList.contains("notice"));
  while (passing().length >= MAX_VISIBLE) passing()[0]?.remove();
  const el = h("div", { cls: `toast ${kind}`, text: message });
  host.append(el);
  window.setTimeout(() => el.classList.add("out"), 4200);
  window.setTimeout(() => el.remove(), 4700);
}

export interface NoticeAction {
  readonly label: string;
  /** the one thing most people want to do (one per notice) */
  readonly primary?: boolean;
  run(): void;
}

const CLOSE_ICON = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

/**
 * A message with buttons that stays until one is pressed or its × closes it (`closed` hears the
 * ×). Returns what takes it away.
 */
export function notice(message: string, actions: readonly NoticeAction[], closed?: () => void): () => void {
  const host = document.getElementById("toasts");
  if (!host) {
    console.warn(message);
    return () => {};
  }
  const el = h("div", { cls: "toast info notice", attrs: { role: "status" } }, h("span", { cls: "notice-text", text: message }));
  const remove = (): void => el.remove();
  for (const a of actions) {
    const b = h("button", { cls: a.primary ? "btn primary notice-btn" : "btn notice-btn", text: a.label, attrs: { type: "button" } });
    b.addEventListener("click", () => a.run());
    el.append(b);
  }
  const close = h("button", { cls: "icon-btn notice-close", attrs: { type: "button", title: "Close", "aria-label": "Close" } });
  close.innerHTML = CLOSE_ICON;
  close.addEventListener("click", () => {
    remove();
    closed?.();
  });
  el.append(close);
  host.append(el);
  return remove;
}

/** A message that stays while something runs. */
export interface Working {
  /** Changes what it says. */
  say(message: string): void;
  /** Takes it away. */
  done(): void;
}

/** A message with no buttons that stays, and whose text can change, until `done` (a download's progress). */
export function working(message: string): Working {
  const host = document.getElementById("toasts");
  if (!host) return { say: () => {}, done: () => {} };
  const text = h("span", { cls: "notice-text", text: message });
  const el = h("div", { cls: "toast info notice", attrs: { role: "status" } }, text);
  host.append(el);
  return {
    say: (next) => {
      if (text.textContent !== next) text.textContent = next;
    },
    done: () => el.remove(),
  };
}

// How each browser says a part of the editor that loads on demand (the 3D view, exporters, the
// site map) could not be fetched: openvwx was redeployed since the page opened, so the old file
// is gone, or the connection dropped.
const PART_NOT_LOADED = /dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (PART_NOT_LOADED.test(message)) {
    return "Part of Rodeo couldn't be downloaded. It may have been updated since this page opened, or the connection dropped: save your drawing, then reload the page.";
  }
  return message;
}
