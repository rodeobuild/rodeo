// Screen tips: after the pointer rests on a control, a tip with its name and key and, where there is
// more to say, what it does (a tool: the group it is in and how to use it, as the Mode bar's help
// puts it; a mode: the group it is in). Once a tip has shown, the next comes at once as the pointer
// moves along the row, the tip sliding there; a press, a key, the wheel or the pointer leaving puts it
// away. In Rodeo's own layout every title shows this way (`titleTips`), and the control a keyboard
// lands on shows its tip too; a Work Like layout keeps the browser's own for plain titles. Touch
// shows none.

import "./screenTips.css";
import { h } from "./dom.ts";
import { arrive, EASE_OUT, still } from "./motion.ts";

export interface ScreenTip {
  readonly title: string;
  /** its key, as the menus show keys */
  readonly keys?: string;
  /** a line in smaller type under the title: where it belongs */
  readonly note?: string;
  /** what it does; " · " parts after the first are keys to use, shown as keys */
  readonly detail?: string;
}

/** how long the pointer rests before a tip shows (ms), and in a Work Like layout */
const DELAY = 450;
const DELAY_LOOK = 550;
/** how long after a tip goes the next shows at once (ms) */
const WARM = 400;
/** the tip's gap from what it is about, and from the window's edges (px) */
const GAP = 8;
/** a control wider than this has its tip by the pointer, not under its middle (px) */
const WIDE = 260;

const tips = new WeakMap<Element, () => ScreenTip>();
let installed = false;
let titles = false;

/** Gives `el` a screen tip in place of its title (which would show the browser's own tip too). */
export function screenTip(el: HTMLElement, tip: () => ScreenTip): void {
  el.removeAttribute("title");
  tips.set(el, tip);
  if (!installed) install();
}

/** Shows every title in the page as a screen tip, in Rodeo's own layout. */
export function titleTips(): void {
  titles = true;
  if (!installed) install();
}

/** Whether plain titles show as tips now: asked for, and in Rodeo's own layout. */
function ownTips(): boolean {
  return titles && document.documentElement.dataset.look === undefined;
}

/** a key at the end of a title: "Save (⌘S)", "3D view (3)", "Undo (Ctrl+Z)", "Stop (Esc)" */
const KEY = /^(.+?)\s*\((\p{Lu}|\d|F\d{1,2}|Esc|Space|Tab|Enter|[⌘⌥⇧⌃][^)]*|(?:Ctrl|Shift|Alt|Cmd)\+[^)]*)\)$/su;
/** a name and what it does: "Split: the plan and the 3D view in panes" */
const NAMED = /^([^:.\n]{2,28}): (\S.{8,})$/s;

/** A title as a tip: its key out of its brackets, and the name of what it explains above the rest. */
function tipOfTitle(title: string): ScreenTip {
  const key = KEY.exec(title.trim());
  const rest = key ? key[1] : title.trim();
  const named = NAMED.exec(rest);
  return { title: named ? named[1] : rest, keys: key?.[2], detail: named ? named[2][0].toUpperCase() + named[2].slice(1) : undefined };
}

/** Whether a control's title only repeats what it already says in full. */
function repeats(el: HTMLElement, title: string): boolean {
  const said = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (said === "" || said !== title.replace(/\s+/g, " ").trim()) return false;
  return ![el, ...el.querySelectorAll<HTMLElement>("*")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible");
}

function install(): void {
  installed = true;
  const box = h("div", { cls: "screen-tip", attrs: { role: "tooltip" }, hidden: true });
  document.body.append(box);
  let over: HTMLElement | null = null;
  let timer = 0;
  let warmUntil = 0;
  let pointer = { x: 0, y: 0 };
  /** the title taken off the control under the pointer, so the browser doesn't show it too, and put back after */
  let lent: { el: HTMLElement; title: string; named: boolean } | null = null;

  const giveBack = (): void => {
    // code that wrote a new title meanwhile keeps its own
    if (lent && lent.el.title === "") lent.el.title = lent.title;
    if (lent?.named && lent.el.getAttribute("aria-label") === lent.title) lent.el.removeAttribute("aria-label");
    lent = null;
  };
  const hide = (): void => {
    window.clearTimeout(timer);
    if (!box.hidden) warmUntil = performance.now() + WARM;
    box.hidden = true;
  };
  /** what a control's tip says; null when it has nothing to add */
  const tipOf = (el: HTMLElement): ScreenTip | null => {
    const own = tips.get(el)?.();
    if (own) return own;
    const title = lent?.el === el ? lent.title : "";
    return title.trim() && !repeats(el, title) ? tipOfTitle(title) : null;
  };
  const show = (el: HTMLElement, last: { x: number; y: number } | null, byKey: boolean): void => {
    const tip = el.isConnected ? tipOf(el) : null;
    if (!tip) return;
    const [step, ...keys] = (tip.detail ?? "").split(" · ");
    const parts = [
      h("div", { cls: "screen-tip-head" }, h("span", { cls: "screen-tip-title", text: tip.title }), tip.keys ? h("kbd", { cls: "screen-tip-key", text: tip.keys }) : null),
      tip.note ? h("div", { cls: "screen-tip-note", text: tip.note }) : null,
      step ? h("div", { cls: "screen-tip-detail", text: step }) : null,
      keys.length ? h("div", { cls: "screen-tip-keys" }, ...keys.map((k) => h("span", { cls: "screen-tip-chip", text: k }))) : null,
    ];
    box.replaceChildren(...parts.filter((p) => p !== null));
    box.hidden = false;
    const r = el.getBoundingClientRect();
    const w = box.offsetWidth;
    const ht = box.offsetHeight;
    const own = ownTips();
    const gap = own ? 6 : GAP;
    let left: number;
    let top: number;
    let from: [number, number];
    if (own && el.closest(".dock-rail")) {
      // beside a palette rail's icon, on the drawing's side
      const toLeft = r.left > window.innerWidth / 2;
      left = toLeft ? r.left - w - gap : r.right + gap;
      top = Math.min(Math.max(GAP, r.top + r.height / 2 - ht / 2), window.innerHeight - ht - GAP);
      from = [toLeft ? 3 : -3, 0];
    } else {
      // under what it is about; above it when there's no room below
      const middle = own && (byKey || r.width <= WIDE);
      left = Math.min(Math.max(GAP, middle ? r.left + r.width / 2 - w / 2 : pointer.x - 12), window.innerWidth - w - GAP);
      const below = r.bottom + gap;
      const under = below + ht <= window.innerHeight - GAP;
      top = under ? below : Math.max(GAP, r.top - ht - gap);
      from = [0, under ? -3 : 3];
    }
    left = Math.round(left);
    top = Math.round(top);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    if (!own) return;
    // along a row the tip slides from the last control to this one; from cold it comes out of its control
    if (last && !still() && Math.hypot(last.x - left, last.y - top) < 240) {
      box.animate([{ transform: `translate(${last.x - left}px, ${last.y - top}px)` }, { transform: "none" }], { duration: 160, easing: EASE_OUT });
    } else arrive(box, from[0], from[1], 120);
  };

  /** the control at or round `target` that has something to say */
  const about = (target: EventTarget | null): HTMLElement | null => {
    const own = ownTips();
    let el: Element | null = target instanceof Element ? target : null;
    while (el && !tips.has(el) && !(own && el instanceof HTMLElement && (el.title !== "" || lent?.el === el))) el = el.parentElement;
    return el as HTMLElement | null;
  };
  /** Turns from the control the tip was about to `next` (null: none). */
  const turnTo = (next: HTMLElement | null, byKey: boolean): void => {
    const last = box.hidden ? null : { x: box.offsetLeft, y: box.offsetTop };
    hide();
    giveBack();
    over = next;
    if (!next) return;
    if (!tips.has(next)) {
      // emptied, not taken off: without one the browser would show the title of what the control is in. A control
      // with no other name keeps it as its label meanwhile
      const named = !next.hasAttribute("aria-label") && !next.hasAttribute("aria-labelledby") && (next.textContent ?? "").trim() === "";
      lent = { el: next, title: next.title, named };
      next.title = "";
      if (named) next.setAttribute("aria-label", lent.title);
      // an off menu row says why under itself
      if (next.closest(".menu-panel") && next.hasAttribute("aria-describedby")) return;
    }
    if (performance.now() < warmUntil) show(next, last, byKey);
    else timer = window.setTimeout(() => show(next, null, byKey), document.documentElement.dataset.look === undefined ? DELAY : DELAY_LOOK);
  };

  document.addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType === "touch") return;
      const next = about(e.target);
      if (next === over) return;
      pointer = { x: e.clientX, y: e.clientY };
      turnTo(next, false);
    },
    true,
  );
  document.addEventListener(
    "pointermove",
    (e) => {
      if (box.hidden) pointer = { x: e.clientX, y: e.clientY };
    },
    true,
  );
  const away = (): void => {
    hide();
    warmUntil = 0;
  };
  for (const type of ["pointerdown", "keydown", "wheel"] as const) document.addEventListener(type, away, { capture: true, passive: true });
  // the control the keyboard lands on: a button with no words needs its name as much there
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    if (!ownTips() || !(el instanceof HTMLElement) || !el.matches(":is(button, a, [role=tab]):focus-visible")) return;
    if (tips.has(el) || el.title !== "") turnTo(el, true);
  });
  document.addEventListener("focusout", (e) => {
    if (ownTips() && over !== null && e.target === over && !over.matches(":hover")) turnTo(null, false);
  });
  document.documentElement.addEventListener("pointerleave", () => {
    giveBack();
    over = null;
    away();
  });
  window.addEventListener("blur", away);
}
