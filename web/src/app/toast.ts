// Transient messages at the bottom centre of the window.

import { h } from "./dom.ts";
import { nod, settle, still } from "./motion.ts";
import { ownLayout } from "./ownLayout.ts";

export type ToastKind = "error" | "info";

const MAX_VISIBLE = 4;
/** how long a passing message stays */
const HOLD = 4200;

/** every message gets a key of its own, so a stack that is built again slides the rest to their places */
let seq = 0;

const listeners = new Set<(message: string, kind: ToastKind) => void>();

/** Hears every message until the returned function is called (the Agents panel reads what an import said). */
export function onToast(fn: (message: string, kind: ToastKind) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** each passing message's timer, so a repeat can restart it */
const timers = new WeakMap<Element, number>();

/** the messages still passing (not a notice, not one on its way out), oldest first */
function passing(host: HTMLElement): HTMLElement[] {
  return [...host.children].filter(
    (c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains("notice") && c.dataset.leaving === undefined,
  );
}

/** Starts the clock on a passing message: it goes after HOLD. */
function clock(el: HTMLElement): void {
  window.clearTimeout(timers.get(el));
  timers.set(
    el,
    window.setTimeout(() => {
      // a layout that copies a program, or a page where nothing moves, fades it as CSS always has
      if (still()) {
        el.classList.add("out");
        window.setTimeout(() => el.remove(), 500);
      } else take(el);
    }, HOLD),
  );
}

export function toast(message: string, kind: ToastKind = "error"): void {
  for (const fn of listeners) fn(message, kind);
  const host = document.getElementById("toasts");
  if (!host) {
    console.warn(message);
    return;
  }
  // the same words again while they pass: nod the one there and give it its full time, no second copy
  const same = ownLayout() ? passing(host).find((el) => el.dataset.message === message && el.dataset.kind === kind && !el.classList.contains("out")) : undefined;
  if (same) {
    nod(same);
    clock(same);
    return;
  }
  const el = h("div", { cls: `toast ${kind}`, text: message });
  el.dataset.id = String(++seq);
  el.dataset.message = message;
  el.dataset.kind = kind;
  // the stack moves as one: the oldest goes out to make room, the rest slide to where they now are
  settle(host, () => {
    while (passing(host).length >= MAX_VISIBLE) {
      const oldest = passing(host)[0];
      window.clearTimeout(timers.get(oldest));
      oldest.remove();
    }
    host.append(el);
  });
  clock(el);
}

export interface NoticeAction {
  readonly label: string;
  /** the one thing most people want to do (one per notice) */
  readonly primary?: boolean;
  run(): void;
}

const CLOSE_ICON = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

/** takes a notice or working message out: it fades, and the ones above settle */
function take(el: HTMLElement): void {
  const host = el.parentElement;
  if (!host) return;
  settle(host, () => el.remove());
}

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
  el.dataset.id = String(++seq);
  el.dataset.message = message;
  const remove = (): void => take(el);
  // the same notice again takes the place of the one still up
  const same = [...host.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("notice") && c.dataset.message === message && c.dataset.leaving === undefined);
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
  if (same) {
    el.dataset.id = same.dataset.id;
    same.replaceWith(el);
    nod(el);
  } else settle(host, () => host.append(el));
  return remove;
}

let asked: () => void = () => {};

/** Says why a command can't run yet, with the one step that comes first on a button. It goes when pressed, or when the next one is asked. */
export function firstStep(message: string, label: string, run: () => void): void {
  const last = asked;
  asked = notice(message, [
    {
      label,
      primary: true,
      run: () => {
        asked();
        run();
      },
    },
  ]);
  last();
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
  el.dataset.id = String(++seq);
  settle(host, () => host.append(el));
  return {
    say: (next) => {
      if (text.textContent !== next) text.textContent = next;
    },
    done: () => take(el),
  };
}

// How each browser says a part of the editor that loads on demand (the 3D view, exporters, the
// site map) could not be fetched: openvwx was redeployed since the page opened, so the old file
// is gone, or the connection dropped.
const PART_NOT_LOADED = /dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (PART_NOT_LOADED.test(message)) {
    return "Part of Rodeo didn't download. Save your drawing, then reload the page.";
  }
  return message;
}
