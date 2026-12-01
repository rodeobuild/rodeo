// View › Work Like › Rhino's panel container on the right. Rhino docks its panels (Properties, Layers,
// Display, Help, Layouts, Rendering, Named Views…) in one container whose tabs run down its edge as a
// column of icons ("Vertical", as Rhino for Mac starts) or across its top ("Horizontal", as Rhino for
// Windows does). Rodeo's right dock already holds the look's palettes as tabs of one palette; this
// dresses that palette as Rhino's container: the tabs as the strip, the panel in front named over it
// in a title row, a gear at the strip's start with the container's menu (Horizontal, Vertical, Show
// Panels…, Close) and a "+" at its end that lists the panels to show or hide. The palettes stay
// Rodeo's: a panel shown here is a tab of the container, closed it leaves the strip.

import { h } from "../dom.ts";
import { t } from "../i18n.ts";
import { menuButton, openContextMenu, type Row } from "../menu.ts";
import type { Palettes } from "../dock.ts";
import { runCommand } from "./commands.ts";
import "./panelStrip.css";

type Unmount = () => void;

const ORIENTATION_KEY = "openvwx.look.rhino.panels";
type Orientation = "vertical" | "horizontal";

const GEAR = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Zm5.6 3.3-1.2.3a4.6 4.6 0 0 1-.5 1.2l.6 1.1-1.1 1.1-1.1-.6a4.6 4.6 0 0 1-1.2.5l-.3 1.2H7.2l-.3-1.2a4.6 4.6 0 0 1-1.2-.5l-1.1.6-1.1-1.1.6-1.1a4.6 4.6 0 0 1-.5-1.2l-1.2-.3V7.1l1.2-.3c.1-.4.3-.8.5-1.2l-.6-1.1 1.1-1.1 1.1.6c.4-.2.8-.4 1.2-.5l.3-1.2h1.6l.3 1.2c.4.1.8.3 1.2.5l1.1-.6 1.1 1.1-.6 1.1c.2.4.4.8.5 1.2l1.2.3Z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>`;
const PLUS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;

/** The orientation kept in this browser: Rhino for Mac's vertical strip on a Mac, Windows' tabs across elsewhere. */
function orientation(): Orientation {
  try {
    const kept = localStorage.getItem(ORIENTATION_KEY);
    if (kept === "vertical" || kept === "horizontal") return kept;
  } catch {
    // storage blocked: the platform's start
  }
  return /Mac/.test(navigator.userAgent) ? "vertical" : "horizontal";
}

function keep(o: Orientation): void {
  try {
    localStorage.setItem(ORIENTATION_KEY, o);
  } catch {
    // storage blocked: it lasts this page
  }
}

/**
 * Dresses the right dock's palettes as Rhino's container while the look is on: `panels` are the
 * palette ids Show Panels lists, in its order, the first the one the others are tabs of.
 */
export function mountPanelStrip(palettes: Palettes, panels: readonly string[], icons: Readonly<Record<string, string>> = {}): Unmount {
  const root = document.documentElement;
  const host = panels[0];
  const apply = (o: Orientation): void => {
    root.dataset.lkPanels = o;
  };
  apply(orientation());

  /** Shows or hides one panel: shown, it comes back as a tab of the container, in front. */
  const togglePanel = (id: string): void => {
    if (palettes.isShown(id)) palettes.toggle(id);
    else if (id === host) palettes.show(id);
    else palettes.showAsTab(id, host);
  };
  const titleOf = (id: string): string => palettes.list().find((p) => p.id === id)?.title ?? id;
  const panelRows = (): Row[] =>
    panels.filter((id) => palettes.list().some((p) => p.id === id)).map((id): Row => ({ label: titleOf(id), checked: () => palettes.isShown(id), run: () => togglePanel(id) }));
  const containerRows = (): Row[] => [
    {
      label: "Horizontal",
      checked: () => orientation() === "horizontal",
      run: () => {
        keep("horizontal");
        apply("horizontal");
        window.dispatchEvent(new Event("resize"));
      },
    },
    {
      label: "Vertical",
      checked: () => orientation() === "vertical",
      run: () => {
        keep("vertical");
        apply("vertical");
        window.dispatchEvent(new Event("resize"));
      },
    },
    "-",
    { label: "Show Panels", items: panelRows },
    "-",
    { label: "Help", run: () => runCommand({ menu: "Help › User Guide" }) },
    "-",
    { label: `Close "Right Container"`, run: () => palettes.toggleFold("right") },
  ];

  /** The right dock's container palettes: those holding one of the panels. */
  const containers = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".dock[data-side=right] .pal")];

  const dress = (): void => {
    for (const pal of containers()) {
      const head = pal.querySelector<HTMLElement>(":scope > .pal-head");
      if (!head) continue;
      pal.classList.add("lk-ps");
      // the gear at the strip's start, the "+" at its end
      if (!head.querySelector(":scope > .lk-ps-gear")) {
        const gear = h("button", { cls: "lk-ps-btn lk-ps-gear", html: GEAR, title: t("Options"), attrs: { type: "button", "aria-label": t("Options") } });
        menuButton(gear, containerRows);
        head.prepend(gear);
      }
      if (!head.querySelector(":scope > .lk-ps-add")) {
        const add = h("button", { cls: "lk-ps-btn lk-ps-add", html: PLUS, title: t("Show Panels"), attrs: { type: "button", "aria-label": t("Show Panels") } });
        menuButton(add, panelRows);
        head.querySelector(":scope > .pal-title")?.after(add);
      }
      // the panel in front, named over it
      let title = pal.querySelector<HTMLElement>(":scope > .lk-ps-title");
      if (!title) {
        title = h("div", { cls: "lk-ps-title" });
        title.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          openContextMenu(containerRows(), e.clientX, e.clientY);
        });
        head.after(title);
      }
      // the application's own icons for panels whose Rodeo icon means something else
      for (const tab of pal.querySelectorAll<HTMLElement>(".pal-htab[data-tab]")) {
        const own = icons[tab.dataset.tab ?? ""];
        const slot = tab.querySelector<HTMLElement>(".tab-icon");
        if (!own || !slot || slot.dataset.lkOwn === "1") continue;
        slot.dataset.lkRodeo = slot.innerHTML;
        slot.dataset.lkOwn = "1";
        slot.innerHTML = own;
      }
      const front = pal.querySelector<HTMLElement>(".pal-title .pal-htab.active .tab-label") ?? pal.querySelector<HTMLElement>(":scope > .pal-head > .pal-title");
      const name = front?.textContent?.trim() ?? "";
      if (title.textContent !== name) title.textContent = name;
    }
  };
  // the dock redraws a palette's head on every change: dress it again after each
  const dock = document.querySelector(".dock[data-side=right]");
  const watch = new MutationObserver(() => dress());
  if (dock) watch.observe(dock, { childList: true, subtree: true, characterData: true });
  dress();

  return () => {
    watch.disconnect();
    delete root.dataset.lkPanels;
    for (const slot of document.querySelectorAll<HTMLElement>(".dock[data-side=right] .tab-icon[data-lk-own]")) {
      slot.innerHTML = slot.dataset.lkRodeo ?? "";
      delete slot.dataset.lkOwn;
      delete slot.dataset.lkRodeo;
    }
    for (const pal of containers()) {
      pal.classList.remove("lk-ps");
      pal.querySelectorAll(":scope > .pal-head > .lk-ps-btn, :scope > .lk-ps-title").forEach((el) => el.remove());
    }
  };
}
