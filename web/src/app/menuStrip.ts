// The menu bar's row of titles: File, Edit, View, Modify … Window, Help across the top of the
// window, as Vectorworks shows its menus, in place of reaching them through the Menu button.
// Window > Top Bar > Menu Bar shows it (the Dense and Classic workspaces do). A press on a title
// drops its menu; while one is down, moving over another title drops that one instead, as a
// native menu bar does. The titles follow the menus as they stand: the ones features add, and
// the order Window > Menus… sets. At the row's end goes what features put there (ext.ts
// registerBarEnd: the account control), shown while the top bar that usually holds it is not.
// When the titles would push that end off the window (many menus, or long translated names), the
// titles that do not fit move into a » button after the last one that does, and its menu lists
// them, each as a submenu. The end always stays whole and in the window.

import { h } from "./dom.ts";
import { barEndElements } from "./ext.ts";
import { closeContextMenu, openContextMenu, type Row } from "./menu.ts";
import "./menuStrip.css";

type MenuDef = { readonly title: string; readonly rows: readonly Row[]; readonly columns?: number };

export function mountMenuStrip(strip: HTMLElement, menus: () => readonly MenuDef[]): void {
  let drawn = "";
  /** the title whose menu is down */
  let open: HTMLButtonElement | null = null;
  /** the titles moved into the » button, as the last fit left them */
  let overflow: string[] = [];
  // what features add at the row's end (the account control), kept as the titles are drawn again
  const end = h("div", { cls: "menu-strip-end" }, ...barEndElements());
  // the » button: the titles that do not fit; it takes a title's look (menuStrip.css, the looks)
  const more = h("button", { cls: "menu-strip-title menu-strip-more", text: "»", attrs: { type: "button", "aria-haspopup": "menu", "aria-label": "More menus", title: "More menus" } });
  more.hidden = true;

  const render = (): void => {
    const defs = menus();
    const key = defs.map((d) => d.title).join("\n");
    if (key === drawn) return;
    drawn = key;
    strip.replaceChildren(
      ...defs.map((d) => h("button", { cls: "menu-strip-title", text: d.title, attrs: { type: "button", "aria-haspopup": "menu", "data-title": d.title, "data-i18n": `Menu › ${d.title}` } })),
      more,
      end,
    );
    fit();
  };

  /** The rows a title's menu opens with, read as it opens. */
  const rowsOf = (btn: HTMLButtonElement): { rows: readonly Row[]; columns?: number } | null => {
    if (btn === more) {
      // the » menu: each hidden menu as a submenu, its rows as they stand
      const rows: Row[] = menus()
        .filter((d) => overflow.includes(d.title))
        .map((d) => ({ label: d.title, items: d.rows, i18n: `Menu › ${d.title}` }));
      return rows.length ? { rows } : null;
    }
    const def = menus().find((d) => d.title === btn.dataset.title);
    return def ? { rows: def.rows, columns: def.columns } : null;
  };

  const drop = (btn: HTMLButtonElement): void => {
    const menu = rowsOf(btn);
    if (!menu) return;
    open?.classList.remove("open");
    open = btn;
    btn.classList.add("open");
    const r = btn.getBoundingClientRect();
    openContextMenu(
      menu.rows,
      r.left,
      r.bottom,
      btn,
      () => {
        btn.classList.remove("open");
        if (open === btn) open = null;
      },
      false,
      { columns: menu.columns },
    );
  };

  /**
   * Shows the titles that fit beside the row's end, and moves the rest into the » button. Every
   * title is shown first so its real width is measured; that and the change back happen in one
   * go, before the page is painted, so nothing flickers. A strip that is not shown is left alone.
   */
  const fit = (): void => {
    if (!strip.clientWidth) return;
    const titles = [...strip.querySelectorAll<HTMLButtonElement>(".menu-strip-title:not(.menu-strip-more)")];
    for (const t of titles) t.hidden = false;
    more.hidden = false;
    const style = getComputedStyle(strip);
    const inner = strip.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const gap = parseFloat(style.columnGap) || 0;
    const widths = titles.map((t) => t.getBoundingClientRect().width);
    const endW = end.getBoundingClientRect().width;
    const moreW = more.getBoundingClientRect().width;
    const all = widths.reduce((sum, w) => sum + w, 0) + gap * widths.length + endW;
    // how many titles stay: the most whose row, with the » button and the end, is no wider than the strip
    let keep = titles.length;
    if (all > inner) {
      let used = 0;
      keep = 0;
      while (keep < titles.length && used + widths[keep] + gap * (keep + 2) + moreW + endW <= inner) {
        used += widths[keep];
        keep++;
      }
    }
    titles.forEach((t, i) => (t.hidden = i >= keep));
    overflow = titles.slice(keep).map((t) => t.dataset.title ?? "");
    more.hidden = overflow.length === 0;
    if (open && open.hidden) closeContextMenu();
  };

  const titleOf = (e: Event): HTMLButtonElement | null => (e.target instanceof Element ? e.target.closest<HTMLButtonElement>(".menu-strip-title") : null);

  strip.addEventListener("pointerdown", (e) => {
    const btn = titleOf(e);
    if (!btn || e.button !== 0) return;
    // no focus ring from the pointer; the menu opens on the press, as a native one does
    e.preventDefault();
    if (open === btn) closeContextMenu();
    else drop(btn);
  });
  strip.addEventListener("pointerover", (e) => {
    const btn = titleOf(e);
    if (btn && open && open !== btn) drop(btn);
  });
  // the keyboard: Enter or Space on a title
  strip.addEventListener("click", (e) => {
    const btn = titleOf(e);
    if (!btn || e.detail !== 0) return;
    if (open === btn) closeContextMenu();
    else drop(btn);
  });
  // menus a feature adds once it knows it can (the cloud's, say) show as the pointer comes
  strip.addEventListener("pointerenter", render);
  // a look (View › Work Like) changes the menus' titles
  window.addEventListener("rodeo:menus", render);
  window.addEventListener("focus", render);
  // the strip's width, and the end's (the agents dot, the account control coming or going), decide the fit
  new ResizeObserver(fit).observe(strip);
  new ResizeObserver(fit).observe(end);
  // a language's words are a different width: the titles are translated as they are put in the page
  // (i18n.ts changes their text in place), and the fonts settle after the first paint. Only `hidden`
  // changes in a fit, which this doesn't watch, so a fit never asks for another
  new MutationObserver(fit).observe(strip, { subtree: true, childList: true, characterData: true });
  void document.fonts?.ready.then(fit);
  render();
}
