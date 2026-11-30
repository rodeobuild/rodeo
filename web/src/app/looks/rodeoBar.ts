// Rodeo's own corner in every look of View › Work Like. A look puts up another application's menus,
// ribbon and bars and takes Rodeo's top bar and rails down; what only Rodeo has would go with them.
// So the end of the look's first row (its menu bar or title bar, ext.ts registerBarEnd) holds the
// same few things in every look, in the same order: this layout switcher, Ask (features/search),
// the agents (features/agents), the mic (features/voice) and the account (features/account). They
// take the look's own colours, as its own sign-in would.
//
// The switcher shows the look on now; a click drops the eight layouts as pictures (thumbs.ts), one
// more click puts one on. ⌥⌘G (Ctrl+Alt+G elsewhere) goes back to the layout before (looks.ts).
// Rodeo's own layout has the switcher in its top bar, as an icon. Phones keep Rodeo's layout. A look
// with a title bar and no menu bar (AutoCAD, Revit) ends it with "?", Rodeo's Help menu, as their
// own title bars end with Help.

import "./rodeoBar.css";
import { h } from "../dom.ts";
import { registerBarEnd, registerTopBar } from "../ext.ts";
import { openContextMenu, shortcutText } from "../menu.ts";
import { allMenus } from "../menubar.ts";
import { currentLook, LOOKS, onLookChange, previousLook, setLook } from "./looks.ts";
import { lookThumb } from "./thumbs.ts";
import type { LookId } from "./types.ts";

/** A window with a title bar, a column and panes: the layouts. */
const LAYOUT_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.5"/><path d="M1.75 5.25h12.5M5.25 5.25v8.5M10.75 5.25v8.5"/></svg>';

const CHEVRON = '<svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M2.2 3.6 5 6.4l2.8-2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const CHECK = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.6 6.4 5 8.8l4.4-5.4"/></svg>';

/** The flip key as this platform writes it. */
const FLIP_KEYS = shortcutText("⌥⌘G");

const nameOf = (id: LookId): string => LOOKS.find((l) => l.id === id)?.name ?? "Rodeo";

/** The drop-down of layouts that is open, and what closes it. */
let open: { el: HTMLElement; from: HTMLElement; close: () => void } | null = null;

/** Drops the layouts under `from`: a picture and a name for each, the one on now marked. */
function openLayouts(from: HTMLElement): void {
  if (open) {
    const was = open.from;
    open.close();
    if (was === from) return;
  }
  const on = currentLook();
  const grid = h("div", { cls: "rb-looks-grid", attrs: { role: "group", "aria-label": "Work Like" } });
  for (const look of LOOKS) {
    const tile = h(
      "button",
      { cls: "rb-look", attrs: { type: "button", "aria-pressed": String(look.id === on), "data-look-id": look.id } },
      h("span", { cls: "rb-look-art", html: lookThumb(look.id) }, h("span", { cls: "rb-look-check", html: CHECK })),
      h("span", { cls: "rb-look-name", text: look.name, attrs: { "data-i18n": `Work Like › ${look.name}` } }),
    );
    tile.classList.toggle("on", look.id === on);
    tile.addEventListener("click", () => {
      close();
      void setLook(look.id);
    });
    grid.append(tile);
  }
  const back = previousLook();
  const foot = back
    ? h(
        "button",
        { cls: "rb-looks-back", attrs: { type: "button" } },
        h("span", { cls: "rb-looks-back-name", text: nameOf(back), attrs: { "data-i18n": `Work Like › ${nameOf(back)}` } }),
        h("kbd", { text: FLIP_KEYS }),
      )
    : null;
  foot?.addEventListener("click", () => {
    close();
    void setLook(back!);
  });
  if (foot) foot.title = "Back to the layout before";
  const el = h("div", { cls: "rb-looks", attrs: { role: "dialog", "aria-label": "Work Like" } }, grid, foot);
  document.body.append(el);

  // under the button, kept inside the window
  const r = from.getBoundingClientRect();
  const w = el.offsetWidth;
  el.style.top = `${Math.round(r.bottom + 4)}px`;
  el.style.left = `${Math.round(Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)))}px`;

  const onDown = (e: PointerEvent): void => {
    if (!(e.target instanceof Node) || (!el.contains(e.target) && !from.contains(e.target))) close();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
    from.focus();
  };
  const close = (): void => {
    if (open?.el !== el) return;
    open = null;
    el.remove();
    from.setAttribute("aria-expanded", "false");
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", close);
  };
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", close);
  from.setAttribute("aria-expanded", "true");
  open = { el, from, close };
  grid.querySelector<HTMLElement>(".rb-look.on")?.focus();
}

/** The switcher at the end of a look's menu or title bar: the look's name, which drops the layouts. */
function barSwitcher(): HTMLElement {
  const name = h("span", { cls: "rb-label" });
  const button = h(
    "button",
    { cls: "rb-btn rb-switch", attrs: { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false" } },
    h("span", { cls: "rb-glyph", html: LAYOUT_ICON }),
    name,
    h("span", { cls: "rb-chev", html: CHEVRON }),
  );
  const paint = (id: LookId): void => {
    name.textContent = nameOf(id);
    name.dataset.i18n = `Work Like › ${nameOf(id)}`;
  };
  paint(currentLook());
  onLookChange((id) => {
    paint(id);
    // the look's chrome is taken down as another goes up: the drop-down goes with it
    open?.close();
  });
  button.title = "Work Like";
  button.addEventListener("click", () => openLayouts(button));
  return button;
}

/** The switcher in Rodeo's own top bar: an icon. */
function topBarSwitcher(): HTMLElement {
  const button = h("button", {
    cls: "tb-icon rb-top-switch",
    html: LAYOUT_ICON,
    attrs: { type: "button", "aria-label": "Work Like", "aria-haspopup": "dialog", "aria-expanded": "false" },
  });
  button.title = "Work Like";
  button.addEventListener("click", () => {
    button.blur();
    openLayouts(button);
  });
  return button;
}

/** "?" at the very end of a look's title bar: Rodeo's own Help menu, whole (the tutorials, what's new, reporting a bug). A menu bar has Help, so it hides there (rodeoBar.css). */
function helpButton(): HTMLElement {
  const button = h("button", { cls: "rb-btn rb-icon rb-help", text: "?", attrs: { type: "button", "aria-label": "Help", "aria-haspopup": "menu" } });
  button.title = "Help";
  button.addEventListener("click", () => {
    const rows = allMenus().find((m) => m.title === "Help")?.rows ?? [];
    const r = button.getBoundingClientRect();
    openContextMenu(rows, r.right - 220, r.bottom + 2, button);
  });
  return button;
}

// imported by app.ts after looks.ts has run (looks.ts can't import this: the two would load in a loop)
registerBarEnd(barSwitcher, 10);
registerBarEnd(helpButton, 99);
registerTopBar(topBarSwitcher, "right");
