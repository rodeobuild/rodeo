// Menu panels, shared by the menu bar and the context menus: rows with a check
// mark, a label, a shortcut and submenus, built into panels appended to the
// body so nothing round them can clip them. openContextMenu opens rows at the
// pointer, as a right-click on the drawing, a palette's rows or its title does.
// On a phone a submenu drills down instead of opening beside its row: its rows
// replace the panel's, under a back row, and a panel from a button fills the window.

import { h } from "./dom.ts";
import { stepIndex, uid } from "./a11y.ts";
import { aimsAt, type At } from "./menuAim.ts";
import { dismiss } from "./motion.ts";
import { ownLayout } from "./ownLayout.ts";

/** A menu row, or "-" for a separator. */
export type Row = Item | "-";

export interface Item {
  readonly label: string;
  /** shortcut in Mac notation, e.g. "⇧⌘Z" */
  readonly keys?: string;
  readonly enabled?: () => boolean;
  readonly checked?: () => boolean;
  readonly run?: () => void;
  /** an icon (trusted markup) in place of the check mark; a checked row is highlighted instead */
  readonly icon?: string;
  /** rows of a submenu, opened on hover instead of running; a function is read each time it opens */
  readonly items?: readonly Row[] | (() => readonly Row[]);
  /** for a submenu: run as it opens (hovered, tapped or opened by key), to ready what its rows will need */
  readonly onOpen?: () => void;
  /** the key its label is translated by where the label alone could mean something else (i18n.ts): "Menu › Window" */
  readonly i18n?: string;
  /**
   * why the row is off, read while it is: the one step that makes it work ("Select two or more objects first"),
   * shown under the row and as its tooltip; null gives none (menuReasons.ts has the shared reasons)
   */
  readonly why?: () => string | null;
  /** a tooltip for the row while it is on (an off row's tooltip is its reason) */
  readonly tip?: string;
  /**
   * a heading over the rows that follow it, up to the next heading or separator: a name for that
   * part of the menu, never a command (it has no `run`, takes no focus and no key)
   */
  readonly heading?: true;
  /** how many columns its submenu's rows are laid out in, part by part; one when left out */
  readonly columns?: number;
  /** for something only Rodeo's own layout has: a Work Like layout's menus leave it out */
  readonly own?: true;
}

/** How a panel is laid out. */
export interface PanelOptions {
  /** how many columns the rows are laid out in, part by part (a heading starts a part); one when left out */
  readonly columns?: number;
  /** what a menu dropped from a button opens under, when that is more than the button (the slot its caret is part of) */
  readonly anchor?: HTMLElement;
}

/** Whether a row is a heading: a name over the rows after it, not a command. */
export function isHeading(row: Row): row is Item & { heading: true } {
  return row !== "-" && row.heading === true;
}

const ARROW = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6 4.5 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);

/** Shortcut text for this platform: Mac glyphs as they are, Ctrl/Alt/Shift words elsewhere. */
export function shortcutText(keys: string): string {
  if (IS_MAC) return keys;
  const key = keys.replace(/[⌘⌥⇧]/g, "");
  return [
    keys.includes("⌘") ? "Ctrl" : "",
    keys.includes("⌥") ? "Alt" : "",
    keys.includes("⇧") ? "Shift" : "",
    key === "⌫" ? "Del" : key,
  ]
    .filter((part) => part !== "")
    .join("+");
}

/** The same query as the phone rules in menubar.css: a narrow window, or a touch screen turned sideways. */
const phoneQuery = typeof matchMedia === "function" ? matchMedia("(max-width: 560px), (pointer: coarse) and (max-height: 500px)") : null;

/** Whether this window is a phone now, read as a menu opens or a submenu is tapped. */
function isPhone(): boolean {
  return phoneQuery?.matches ?? false;
}

/** The reason an off row without its own `why` gives (menubar.ts sets it: open a drawing first, while none is open). */
let fallbackWhy: () => string | null = () => null;

/** Sets the reason off rows without their own `why` give. */
export function setFallbackWhy(why: () => string | null): void {
  fallbackWhy = why;
}

/** Why a row is off now: the one step that would make it work, or null when there is nothing to say. */
export function whyOff(row: Item): string | null {
  return (row.why ?? fallbackWhy)();
}

/** Whether a row's button is off: greyed, and a click only shows why. */
function isOff(btn: HTMLElement): boolean {
  return btn.getAttribute("aria-disabled") === "true";
}

/** Shows an off row's reason line at once, as a click or tap on it does. */
function showWhy(btn: HTMLElement): void {
  btn.classList.add("menu-why-shown");
}

/** A menu panel and the submenu panels it can open. */
export interface Panel {
  readonly el: HTMLElement;
  /** re-reads the enabled and checked state of every row, submenus included */
  refresh(): void;
  /** shows the panel under `at`, or beside it for a submenu; `wide` spans the window on a phone */
  open(at: HTMLElement | DOMRect, beside: boolean, wide?: boolean): void;
  /** moves the keyboard focus to the panel's first row */
  focusFirst(): void;
  close(): void;
  /** takes the panel and its submenus out of the page */
  remove(): void;
}

/** Where a panel was last shown from: a box in the window, and whether it is a submenu beside it. */
interface Placed {
  readonly box: DOMRect;
  readonly beside: boolean;
  readonly wide: boolean;
}

/** The rows on show in a panel, and the function that re-reads each row's state. */
interface Screen {
  readonly nodes: Node[];
  readonly updates: (() => void)[];
}

/** Wires the button of a row with a submenu: `items` are its rows, or a function that reads them when it opens. */
type Submenu = (label: string, items: readonly Row[] | (() => readonly Row[]), btn: HTMLButtonElement, columns?: number) => void;

/**
 * Puts a panel shown from `box` under it, or beside it for a submenu. Without room below, a menu
 * from a button or the pointer goes above when it fits there, and a menu that fits the window moves
 * up to fit; a taller one takes the side with more room and its rows scroll. A `wide` phone menu
 * stays under its button. Pulled back inside the window either way.
 */
function place(el: HTMLElement, box: DOMRect, beside: boolean, wide: boolean): void {
  const gap = 4;
  const full = wide && isPhone();
  el.classList.toggle("menu-wide", full);
  // measured from the window's left edge, and with no cap, so the panel is as wide and tall as it is
  el.style.left = "0px";
  el.style.top = "0px";
  el.style.maxHeight = "";
  const w = el.offsetWidth;
  // the whole height, which offsetHeight does not give once the panel is capped
  // (these are rounded: columns held to a fraction less than their height spill their last part past the panel's side)
  const height = el.scrollHeight + el.offsetHeight - el.clientHeight + (el.hasAttribute("data-cols") ? 1 : 0);
  const below = beside ? box.top - 4 : box.bottom + 2;
  const roomBelow = window.innerHeight - gap - below;
  const roomAbove = box.top - 2 - gap;
  let top = below;
  let fromAbove = false;
  if (height > roomBelow) {
    if (!beside && height <= roomAbove) {
      top = box.top - 2 - height;
    } else if (!full && height <= window.innerHeight - 2 * gap) {
      top = window.innerHeight - height - gap;
    } else if (beside) {
      top = gap;
    } else if (roomAbove > roomBelow) {
      top = gap;
      fromAbove = true;
    }
  }
  el.style.maxHeight = fromAbove ? `${box.top - 2 - top}px` : `calc(100dvh - ${top}px - ${gap}px - env(safe-area-inset-bottom, 0px))`;
  el.style.top = `${top}px`;
  if (full) {
    el.style.left = "";
  } else {
    let left = beside ? box.right - 2 : box.left;
    // a menu with no room to open rightwards from its button hangs from the button's right edge instead
    // (a submenu opens on its row's other side), and only then is held inside the window
    // with room on neither side, it stays right, over as little of the menu it opens from as it can
    const most = window.innerWidth - w - gap;
    if (left > most) left = !beside ? Math.min(box.right - w, most) : box.left - w + 2 >= gap ? box.left - w + 2 : most;
    el.style.left = `${Math.max(gap, left)}px`;
  }
}

/** Labels whose enabled() has thrown, so each is logged once. */
const enabledThrew = new Set<string>();

/**
 * Whether a row's command applies now. A row whose enabled() throws (a broken drawing, say) counts as off, and
 * logs once, so one row cannot break the menu or a shortcut.
 */
export function rowEnabled(row: Item): boolean {
  if (row.enabled === undefined) return true;
  try {
    return row.enabled();
  } catch (err) {
    if (!enabledThrew.has(row.label)) {
      enabledThrew.add(row.label);
      console.warn(`openvwx: enabled() of the menu row "${row.label}" threw; it counts as off`, err);
    }
    return false;
  }
}

/** A row's button: its check mark or icon, label, shortcut and submenu arrow; the line under it that says why it is off; and the function that re-reads its state. */
function rowButton(row: Item): { btn: HTMLButtonElement; reason: HTMLElement; update: () => void } {
  const check = h("span", row.icon !== undefined ? { cls: "menu-icon", html: row.icon } : { cls: "menu-check" });
  // a row with a check state is a checkbox item, which says whether it is ticked
  const checkable = row.checked !== undefined;
  const btn = h(
    "button",
    { cls: "menu-item", attrs: { type: "button", role: checkable ? "menuitemcheckbox" : "menuitem" } },
    check,
    h("span", { cls: "menu-label", text: row.label, attrs: row.i18n ? { "data-i18n": row.i18n } : undefined }),
    row.keys !== undefined ? h("kbd", { cls: "menu-keys", text: shortcutText(row.keys) }) : null,
    row.items ? h("span", { cls: "menu-arrow", html: ARROW }) : null,
  );
  if (row.tip) btn.title = row.tip;
  // the line says why a row is off; the row reads it through aria-describedby, while it is shown
  const reason = h("div", { cls: "menu-why", attrs: { id: uid("menu-why") }, hidden: true });
  /** the reason on show, in English, so a translated one is not written over again */
  let said: string | null = null;
  const update = (): void => {
    const off = !rowEnabled(row);
    if (off) btn.setAttribute("aria-disabled", "true");
    else btn.removeAttribute("aria-disabled");
    btn.classList.remove("menu-why-shown");
    const why = off ? whyOff(row) : null;
    if (why !== said) {
      said = why;
      reason.textContent = why ?? "";
      reason.hidden = why === null;
      if (why === null) {
        if (row.tip) btn.title = row.tip;
        else btn.removeAttribute("title");
        btn.removeAttribute("aria-describedby");
      } else {
        btn.title = why;
        btn.setAttribute("aria-describedby", reason.id);
      }
    }
    const on = row.checked?.() ?? false;
    if (checkable) btn.setAttribute("aria-checked", String(on));
    if (row.icon !== undefined) btn.classList.toggle("checked", on);
    else check.textContent = on ? "✓" : "";
  };
  return { btn, reason, update };
}

/** how long the pointer may rest on a row it is crossing to an open submenu before the row takes over (ms) */
const CROSS_MS = 180;
/** how many of the pointer's last places say which way it is going */
const TRAIL = 4;

/** The row a submenu opens from, and what the submenu tells it when it closes. */
interface Parent {
  readonly btn: HTMLElement;
  readonly closed: () => void;
}

/**
 * Builds a panel of `rows` into the page, hidden; `done` runs before a chosen row does. `parent` is
 * the row a submenu opens from: the keyboard's Left arrow or Escape closes the submenu and returns
 * focus to that row. Keys: Up and Down move between rows (disabled ones too, so their reason can be
 * read), Home and End jump, a letter moves to the next row starting with it, Right opens a submenu.
 */
export function buildPanel(rows: readonly Row[], done: () => void, parent?: Parent, options: PanelOptions = {}): Panel {
  const el = h("div", { cls: "menu-panel", attrs: { role: "menu", ...(parent ? { "data-sub": "" } : {}) }, hidden: true });
  /** the columns asked for; more are taken as it opens where the window is too short for them (fitColumns) */
  const columns = Math.max(1, Math.round(options.columns ?? 1));
  if (columns > 1) el.dataset.cols = String(columns);
  /** the submenus built with the panel, as they now stand (the desktop cascade) */
  const children: Panel[] = [];
  /** the submenus built when they open, as they now stand */
  const made: (() => Panel | null)[] = [];
  let sub: Panel | null = null;
  /** the row whose submenu is open */
  let subBtn: HTMLElement | null = null;
  /** where the pointer has just been over the panel, the oldest first */
  let trail: At[] = [];
  /** what the row the pointer is crossing on its way to the open submenu would do, held back until it is clear it is staying */
  let held: (() => void) | null = null;
  let heldTimer = 0;
  const letGo = (): void => {
    window.clearTimeout(heldTimer);
    held = null;
  };
  const doHeld = (): void => {
    const act = held;
    letGo();
    act?.();
  };
  const aims = (e: PointerEvent): boolean =>
    !!sub && trail.length > 0 && e.pointerType === "mouse" && ownLayout() && aimsAt(trail[0], { x: e.clientX, y: e.clientY }, el.getBoundingClientRect(), sub.el.getBoundingClientRect());
  /** A row entered: what it does, now or, cutting across to the open submenu, only if the pointer stops there. */
  const entered = (row: HTMLElement, act: () => void) => (e: PointerEvent): void => {
    letGo();
    if (row === subBtn || !aims(e)) {
      act();
      return;
    }
    held = act;
    heldTimer = window.setTimeout(doHeld, CROSS_MS);
  };
  el.addEventListener("pointermove", (e) => {
    if (held) {
      window.clearTimeout(heldTimer);
      if (aims(e)) heldTimer = window.setTimeout(doHeld, CROSS_MS);
      else doHeld();
    }
    trail = [...trail, { x: e.clientX, y: e.clientY }].slice(-TRAIL);
  });
  el.addEventListener("pointerleave", () => {
    letGo();
    trail = [];
  });
  const closeSub = (): void => {
    letGo();
    sub?.close();
    sub = null;
    subBtn?.setAttribute("aria-expanded", "false");
    subBtn = null;
  };
  /** where the panel was last shown from, so its rows are placed again when they change */
  let at: Placed | null = null;
  /** a phone: the screens drilled down from, the top level first */
  const above: Screen[] = [];

  /** The link a submenu built from `btn` gets to its row: the row is told when the submenu closes. */
  const linkFrom = (btn: HTMLElement): Parent => ({
    btn,
    closed: () => {
      if (subBtn === btn) {
        sub = null;
        subBtn = null;
      }
      btn.setAttribute("aria-expanded", "false");
    },
  });

  /** The rows of one screen, as buttons; a row with a submenu is wired by `submenu`. `title`, when given, heads it with a back row. */
  const screenOf = (list: readonly Row[], title: string | null, submenu: Submenu): Screen => {
    const nodes: Node[] = [];
    const updates: (() => void)[] = [];
    if (title !== null) {
      const back = h(
        "button",
        { cls: "menu-back", attrs: { type: "button", role: "menuitem" } },
        h("span", { cls: "menu-arrow", html: ARROW }),
        h("span", { cls: "menu-label", text: title }),
      );
      back.addEventListener("click", () => pop());
      nodes.push(back, h("div", { cls: "menu-sep", attrs: { role: "separator" } }));
    }
    /** the part a heading opened, which the rows after it go into: kept whole in one column (menubar.css) */
    let part: HTMLElement | null = null;
    const put = (...els: Node[]): void => {
      if (part) part.append(...els);
      else nodes.push(...els);
    };
    for (const row of list) {
      if (row === "-") {
        // a separator ends the part; in columns the next heading's own space parts them
        part = null;
        nodes.push(h("div", { cls: "menu-sep", attrs: { role: "separator" } }));
        continue;
      }
      if (isHeading(row)) {
        const id = uid("menu-heading");
        part = h(
          "div",
          { cls: "menu-part", attrs: { role: "group", "aria-labelledby": id } },
          h("div", { cls: "menu-heading", text: row.label, attrs: { id, ...(row.i18n ? { "data-i18n": row.i18n } : {}) } }),
        );
        nodes.push(part);
        continue;
      }
      const { btn, reason, update } = rowButton(row);
      updates.push(update);
      if (row.items) {
        btn.setAttribute("aria-haspopup", "menu");
        const { onOpen } = row;
        if (onOpen) for (const type of ["pointerenter", "click"]) btn.addEventListener(type, () => isOff(btn) || onOpen());
        submenu(row.label, row.items, btn, row.columns);
      } else {
        btn.addEventListener("pointerenter", entered(btn, closeSub));
        btn.addEventListener("click", (e) => {
          if (isOff(btn)) {
            showWhy(btn);
            return;
          }
          // a mouse press blurs the row as it always did; a key press keeps focus, so closing the menu returns it
          if (e.detail !== 0) btn.blur();
          // lit in the picture the menu leaves as it goes (motion.ts)
          btn.dataset.picked = "";
          done();
          row.run?.();
        });
      }
      put(btn, reason);
    }
    return { nodes, updates };
  };

  /** A submenu on the desktop opens beside its row on hover; a phone's tap drills down into it instead. Right, Enter or Space opens it too. */
  const cascade: Submenu = (label, items, btn, cols) => {
    btn.setAttribute("aria-expanded", "false");
    // a fixed submenu is built once; one read when it opens is built afresh each time
    let child: Panel | null = typeof items === "function" ? null : buildPanel(tidy(items), done, linkFrom(btn), { columns: cols });
    if (child) children.push(child);
    else made.push(() => child);
    /** opens the submenu beside its row; with the keyboard its first row takes focus */
    const openSub = (byKey: boolean): void => {
      if (child && sub === child) {
        if (byKey) child.focusFirst();
        return;
      }
      closeSub();
      if (isOff(btn)) return;
      if (typeof items === "function") {
        child?.remove();
        child = buildPanel(tidy(items()), done, linkFrom(btn), { columns: cols });
        child.refresh();
      }
      sub = child;
      subBtn = btn;
      btn.setAttribute("aria-expanded", "true");
      child?.open(btn, true);
      if (byKey) child?.focusFirst();
    };
    // a tap on a phone also enters the row first, so it must not open the submenu beside it
    btn.addEventListener("pointerenter", entered(btn, () => {
      if (!isPhone()) openSub(false);
    }));
    btn.addEventListener("click", (e) => {
      if (isOff(btn)) {
        showWhy(btn);
        return;
      }
      if (isPhone()) drill(label, items);
      // a key press (Enter, Space, or Right through a synthetic click) has no pointer to have opened it
      else if (e.detail === 0) openSub(true);
    });
  };

  /** A submenu inside a drilled screen: a tap always drills down into it. */
  const drillInto: Submenu = (label, items, btn) => {
    btn.addEventListener("click", () => {
      if (isOff(btn)) {
        showWhy(btn);
        return;
      }
      drill(label, items);
    });
  };

  /** Puts `screen` in place of the rows on show, their state read afresh and the panel placed again. */
  const show = (screen: Screen): void => {
    shown = screen;
    el.replaceChildren(...screen.nodes);
    for (const update of screen.updates) update();
    el.scrollTop = 0;
    if (at) place(el, at.box, at.beside, at.wide);
  };

  /** A phone: a submenu's rows replace the rows on show, under a back row that names it. */
  const drill = (label: string, items: readonly Row[] | (() => readonly Row[])): void => {
    above.push(shown);
    show(screenOf(tidy(typeof items === "function" ? items() : items), label, drillInto));
  };

  /** A phone: back up one level. */
  const pop = (): void => {
    const prev = above.pop();
    if (prev) show(prev);
  };

  /** Back to the panel's own rows, as it opens. */
  const home = (): void => {
    const first = above[0];
    if (!first) return;
    above.length = 0;
    shown = first;
    el.replaceChildren(...first.nodes);
    for (const update of first.updates) update();
  };

  /** The rows on show, as buttons: a separator is not one. */
  const rowsShown = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")];

  // the keys of the rows; the window's own handler (openContextMenu) leaves these to the panel, and a key
  // handled here stops where it is, so no window shortcut runs under the menu
  el.addEventListener("keydown", (e) => {
    const rows = rowsShown();
    if (rows.length === 0) return;
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const handled = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    const closeHere = (): void => {
      handled();
      api.close();
      parent?.btn.focus();
    };
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End": {
        handled();
        const to = i < 0 ? (e.key === "ArrowUp" || e.key === "End" ? rows.length - 1 : 0) : stepIndex(e.key, i, rows.length, "y", true);
        if (to !== null) rows[to].focus();
        return;
      }
      case "ArrowRight":
        handled();
        if (i >= 0 && rows[i].hasAttribute("aria-haspopup")) rows[i].click();
        return;
      case "ArrowLeft":
        // in a submenu, back to its row; at the top, nothing
        if (parent) closeHere();
        else handled();
        return;
      case "Escape":
        // only a submenu's Escape reaches here (openContextMenu closes the menu for the rest)
        if (parent) closeHere();
        return;
      default:
        // a letter moves to the next row whose name starts with it, and is kept from the window's shortcuts
        if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
          handled();
          const want = e.key.toLowerCase();
          const start = i < 0 ? 0 : i + 1;
          for (let k = 0; k < rows.length; k++) {
            const row = rows[(start + k) % rows.length];
            const name = row.querySelector(".menu-label")?.textContent?.trim().toLowerCase() ?? "";
            if (name.startsWith(want)) {
              row.focus();
              break;
            }
          }
        }
    }
  });

  const root = screenOf(rows, null, cascade);
  let shown = root;
  el.append(...root.nodes);
  document.body.append(el);

  const api: Panel = {
    el,
    refresh(): void {
      for (const update of shown.updates) update();
      for (const child of children) child.refresh();
    },
    open(anchor: HTMLElement | DOMRect, beside: boolean, wide = false): void {
      home();
      // a submenu is on the page before the menu it opens from, which would cover it where the two overlap
      // (a row of a menu in columns opens over the next column): the one just opened goes on top
      if (beside && el.nextElementSibling !== null) el.parentElement?.append(el);
      el.hidden = false;
      const placed: Placed = { box: anchor instanceof DOMRect ? anchor : anchor.getBoundingClientRect(), beside, wide };
      at = placed;
      // a submenu has the room beside its row, so the menu it opens from stays in reach
      if (columns > 1) fitColumns(el, columns, beside ? Math.max(window.innerWidth - placed.box.right, placed.box.left) - 4 : window.innerWidth - 16);
      place(el, placed.box, beside, wide);
      // a window too small for the columns: one column, whose rows scroll
      if (columns > 1 && el.scrollWidth > el.clientWidth + 1) {
        el.style.columns = "auto";
        el.style.setProperty("--menu-cols", "1");
        place(el, placed.box, beside, wide);
      }
    },
    focusFirst(): void {
      rowsShown()[0]?.focus();
    },
    close(): void {
      closeSub();
      el.hidden = true;
      parent?.closed();
    },
    remove(): void {
      letGo();
      for (const child of children) child.remove();
      for (const child of made) child()?.remove();
      if (el.hidden) el.remove();
      else dismiss(el);
    },
  };
  return api;
}

/** Rows without separators at either end or two in a row, as rows left out by a condition can leave them. */
function tidy(rows: readonly Row[]): Row[] {
  const out: Row[] = [];
  for (const row of rows) {
    // a heading with no rows under it (the next row is a heading or a separator) names nothing
    const last = out[out.length - 1];
    if (last !== undefined && isHeading(last) && (row === "-" || isHeading(row))) out.pop();
    if (row === "-" && (out.length === 0 || out[out.length - 1] === "-")) continue;
    out.push(row);
  }
  const end = out[out.length - 1];
  if (end !== undefined && isHeading(end)) out.pop();
  if (out[out.length - 1] === "-") out.pop();
  return out;
}

/** The least and the most a column of a panel in columns is wide; between them it is as wide as its longest row. */
const COLUMN_MIN = 184;
const COLUMN_MAX = 300;

/**
 * Sizes a panel in columns: each column as wide as the panel's longest row, and as many columns as
 * it was asked for, or more where the window is too short for them, as long as they fit in `width`; a
 * phone has one (menubar.css).
 */
function fitColumns(el: HTMLElement, asked: number, width: number): void {
  // the longest row, measured with the rows in one column as wide as they like
  el.style.maxHeight = "";
  el.style.columns = "auto";
  el.style.width = "max-content";
  const pad = el.offsetWidth - el.clientWidth + 2 * parseFloat(getComputedStyle(el).paddingLeft || "0");
  // offsetWidth is rounded: a row a fraction of a pixel wider than it would lose its last letters to an ellipsis
  const column = Math.min(COLUMN_MAX, Math.max(COLUMN_MIN, Math.ceil(el.offsetWidth - pad) + (ownLayout() ? 1 : 0)));
  el.style.columns = "";
  el.style.width = "";
  el.style.setProperty("--menu-col", `${column}px`);
  const room = window.innerHeight - 16;
  const most = Math.max(1, Math.floor(width / (column + 8)));
  let n = Math.min(asked, most);
  for (;;) {
    el.style.setProperty("--menu-cols", String(n));
    if (n >= most || el.scrollHeight <= room) break;
    n++;
  }
}

let openContext: (() => void) | null = null;
/** the button the open context menu drops from, if it does */
let openOwner: HTMLElement | null = null;

/** Closes the open context menu, if there is one. */
export function closeContextMenu(): void {
  openContext?.();
}

/** The keys a menu takes for itself: its rows' arrows, Home and End, Enter and Space, Escape, and a letter for typeahead. */
function isMenuKey(e: KeyboardEvent): boolean {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Enter", " ", "Escape"].includes(e.key)) return true;
  return e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/**
 * Opens `rows` as a menu at (x, y) in the window, in place of the browser's own. A click outside
 * it, Escape or leaving the window closes it. A menu dropped from a button names it as `owner`:
 * a press on the button is left to the button (see menuButton), which closes the menu again.
 * `onClose` runs when it closes, however it does. Its keys (arrows, Home and End, typeahead, Right
 * and Left for a submenu) are the panel's (menu.ts buildPanel); Escape closes it, and when focus was
 * in it the element that opened it (or had focus before) gets focus back. `keyboard` opened it from
 * the keyboard, so its first row takes focus.
 */
export function openContextMenu(
  rows: readonly Row[],
  x: number,
  y: number,
  owner?: HTMLElement,
  onClose?: () => void,
  keyboard = false,
  options: PanelOptions = {},
): void {
  closeContextMenu();
  const shown = tidy(rows);
  if (shown.length === 0) return;
  const panel = buildPanel(shown, () => close(), undefined, options);
  panel.el.classList.add("context-menu");
  /** the element that had focus before the menu opened, given focus back when a menu that had it closes */
  const opener = owner ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
  const onDown = (e: PointerEvent): void => {
    if (e.target instanceof Element && e.target.closest(".menu-panel")) return;
    if (owner && e.target instanceof Node && owner.contains(e.target)) return;
    close();
  };
  // a key the panel takes stays with it (a submenu's Escape goes back to its row); Escape closes the menu
  // and is not passed on, so it does not also clear the selection; a modifier pressed on its own leaves it
  // open, for a Shift-click on a row. With focus off the menu (a pointer opened it), an arrow or Home or End
  // takes focus into its rows.
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
    const target = e.target instanceof Element ? e.target : null;
    const inMenu = target?.closest(".menu-panel") != null;
    const inSub = target?.closest("[data-sub]") != null;
    if (inMenu && isMenuKey(e) && (e.key !== "Escape" || inSub)) return;
    if (!inMenu && ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      panel.focusFirst();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
    }
    close();
  };
  const close = (): void => {
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    // focus in the menu or one of its submenus (each a panel of its own, on the page)
    const hadFocus = document.activeElement instanceof Element && document.activeElement.closest(".menu-panel") !== null;
    panel.remove();
    if (hadFocus && opener?.isConnected) opener.focus();
    if (owner?.hasAttribute("aria-haspopup")) owner.setAttribute("aria-expanded", "false");
    openContext = null;
    openOwner = null;
    onClose?.();
  };
  openContext = close;
  openOwner = owner ?? null;
  if (owner?.hasAttribute("aria-haspopup")) owner.setAttribute("aria-expanded", "true");
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  panel.refresh();
  // a menu dropped from a button opens below it, or above it near the bottom of the window, and on a phone spans the window
  panel.open(options.anchor ?? owner ?? new DOMRect(x, y - 2, 0, 0), false, owner !== undefined);
  if (keyboard) panel.focusFirst();
}

/**
 * A button that drops a menu of `rows()` (read each time it opens) from its lower edge; a second
 * press closes it. Opened from the keyboard, the menu takes focus at its first row.
 */
export function menuButton(btn: HTMLButtonElement, rows: () => readonly Row[], options: () => PanelOptions = () => ({})): HTMLButtonElement {
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  btn.addEventListener("click", (e) => {
    // a press blurs the button, as it always did; a key press (a detail of 0) keeps focus for the menu
    const keyboard = e.detail === 0;
    if (!keyboard) btn.blur();
    if (openOwner === btn) {
      closeContextMenu();
      return;
    }
    const r = btn.getBoundingClientRect();
    openContextMenu(rows(), r.left, r.bottom + 2, btn, undefined, keyboard, options());
  });
  return btn;
}
