// A look's toolbars and toolbox: the rows of icon buttons under the ribbon (Rhino's tabbed toolbars,
// SketchUp's Getting Started bar, Archicad's Standard toolbar) and the column of tools down one side
// of the drawing (SketchUp's Large Tool Set, Rhino's sidebar, Archicad's Toolbox). Every button is a
// look button from commands.ts, so it runs and lights exactly as it does on the ribbon.
import "./bars.css";
import { h } from "../dom.ts";
import { toast } from "../toast.ts";
import { buttonTip, commandIcon, commandWhy, lookButton, refreshButtons, runCommand, track } from "./commands.ts";
import { mountFillStroke } from "./fillStroke.ts";
import { mountFgBg } from "./fgBg.ts";
import { customizeRows, closeFlyout, flyoutOpenAt, followSlots, openFlyout, slotFace, type SlotFace } from "./toolFlyout.ts";
import { layoutOf, onToolbarLayout, openCustomizeToolbar } from "./toolbarLayout.ts";
import { footShown } from "./toolbarLayoutMath.ts";
import type { LookButton, ToolbarSpec, ToolboxGroup, ToolboxSpec } from "./types.ts";

/** A button as a toolbar or toolbox draws it: the ribbon's large or small size never applies here. */
function plain(b: LookButton): LookButton {
  return b.size === undefined ? b : { ...b, size: undefined };
}

/** The key the front toolbar tab is remembered under, one per look, so it reopens on the same tab. */
function tabKey(): string {
  return `openvwx.look.toolbarTab.${document.documentElement.dataset.look ?? "rodeo"}`;
}

/** The tab the look was left on, or the first when none is saved or the saved one is gone. */
function savedTab(count: number): number {
  try {
    const n = Number(localStorage.getItem(tabKey()));
    return Number.isInteger(n) && n >= 0 && n < count ? n : 0;
  } catch {
    // storage blocked: the first tab, every time
    return 0;
  }
}

function saveTab(i: number): void {
  try {
    localStorage.setItem(tabKey(), String(i));
  } catch {
    // storage blocked: the tab lasts for this visit
  }
}

/** Builds the toolbar rows into `into`; returns the call that takes them down. */
export function mountToolbars(into: HTMLElement, spec: ToolbarSpec): () => void {
  const tabs = spec.tabs;
  const root = h("div", { cls: "lk-toolbars" });
  const row = h("div", { cls: "lk-toolbar", attrs: { role: "toolbar" } });
  const titles: HTMLButtonElement[] = [];
  let front = spec.showTabs ? savedTab(tabs.length) : 0;

  // Shows one tab's buttons and marks its title as the front one.
  const show = (i: number): void => {
    const tab = tabs[i];
    if (!tab) return;
    front = i;
    row.setAttribute("aria-label", tab.title);
    row.replaceChildren(
      ...tab.buttons.map((b) =>
        b === "-"
          ? h("span", { cls: "lk-toolbar-sep", attrs: { role: "separator", "aria-orientation": "vertical" } })
          : lookButton(plain(b), { iconOnly: !b.showLabel }),
      ),
    );
    titles.forEach((t, j) => {
      const on = j === i;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
  };

  if (spec.showTabs) {
    const strip = h("div", { cls: "lk-toolbar-tabs", attrs: { role: "tablist" } });
    tabs.forEach((tab, i) => {
      // keyed by its sense: a toolbar tab can be named apart from the button or menu of one English name
      // (German Rhino's Curve Tools tab "Kurven")
      const t = h("button", {
        cls: "lk-toolbar-tab",
        text: tab.title,
        attrs: { type: "button", role: "tab", "data-i18n": `Toolbar tab › ${tab.title}` },
      });
      t.addEventListener("click", () => {
        show(i);
        saveTab(i);
      });
      titles.push(t);
      strip.append(t);
    });
    // Arrow keys move along the titles, as a tab row does.
    strip.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = (front + step + tabs.length) % tabs.length;
      e.preventDefault();
      titles[next]?.focus();
      show(next);
      saveTab(next);
    });
    root.append(strip);
  }
  root.append(row);
  into.append(root);
  show(front);
  return () => root.remove();
}

/** The key a foldable toolbox group's state is kept under, per look and group. */
function foldKey(title: string): string {
  return `openvwx.look.toolboxFold.${document.documentElement.dataset.look ?? "rodeo"}.${title}`;
}

/** Whether a foldable group is folded: as it was left, else as the look starts it. */
function folded(g: ToolboxGroup): boolean {
  try {
    const kept = localStorage.getItem(foldKey(g.title ?? ""));
    if (kept === "1" || kept === "0") return kept === "1";
  } catch {
    // storage blocked: as the look starts it
  }
  return g.fold === "closed";
}

function keepFold(g: ToolboxGroup, on: boolean): void {
  try {
    localStorage.setItem(foldKey(g.title ?? ""), on ? "1" : "0");
  } catch {
    // storage blocked: it lasts for this visit
  }
}

const TRIANGLE = `<svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M2.5 2 7.5 5 2.5 8Z" fill="currentColor"/></svg>`;

/** A group's title: plain text, or a band with a disclosure triangle that folds the group (Archicad's Design ▾). */
function groupTitle(g: ToolboxGroup, group: HTMLElement): HTMLElement | null {
  if (!g.title) return null;
  if (!g.fold) return h("div", { cls: "lk-toolbox-group-title", text: g.title });
  const band = h(
    "button",
    { cls: "lk-toolbox-group-title lk-toolbox-fold", attrs: { type: "button" } },
    h("span", { cls: "lk-toolbox-fold-mark", html: TRIANGLE }),
    h("span", { cls: "lk-toolbox-fold-name", text: g.title }),
  );
  const show = (shut: boolean): void => {
    group.classList.toggle("lk-folded", shut);
    band.setAttribute("aria-expanded", String(!shut));
  };
  show(folded(g));
  band.addEventListener("click", () => {
    const shut = !group.classList.contains("lk-folded");
    show(shut);
    keepFold(g, shut);
  });
  return band;
}

/** A drawer row's name, icon and key: a button that runs its command (and says why when it is greyed), then the drawer closes. */
function drawerRow(b: LookButton, done: () => void): HTMLElement {
  const row = h(
    "button",
    { cls: "lk-drawer-row", attrs: { type: "button", "aria-label": b.label, title: buttonTip(b) } },
    h("span", { cls: "lk-drawer-icon", html: commandIcon(b) }),
    h("span", { cls: "lk-drawer-name", text: b.label }),
    h("span", { cls: "lk-drawer-key", text: b.keys ?? "" }),
  );
  row.addEventListener("click", () => {
    if (row.classList.contains("off")) {
      const why = commandWhy(b.do);
      if (why) toast(why);
      return;
    }
    runCommand(b.do);
    refreshButtons();
    done();
  });
  track(row, b.do);
  return row;
}

/**
 * The toolbox's "…" button (Edit Toolbar) and its drawer of more tools: a panel beside the toolbox,
 * level with the button and kept on the screen. A row runs its tool and closes the drawer; so do
 * Escape, a click elsewhere, a resize and `close` (the look going down).
 */
function drawerButton(d: NonNullable<ToolboxSpec["drawer"]>, side: ToolboxSpec["side"], box: HTMLElement): { readonly el: HTMLElement; readonly close: () => void } {
  const btn = h("button", {
    cls: "lk-toolbox-drawer",
    text: "…",
    title: "Edit Toolbar",
    attrs: { type: "button", "aria-label": "Edit Toolbar", "aria-haspopup": "dialog", "aria-expanded": "false" },
  });
  let panel: HTMLElement | null = null;

  const close = (): void => {
    if (!panel) return;
    panel.remove();
    panel = null;
    btn.classList.remove("active");
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", close);
  };
  const onDown = (e: PointerEvent): void => {
    const at = e.target as Node;
    if (panel && !panel.contains(at) && !btn.contains(at)) close();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && panel) close();
  };

  const open = (): void => {
    close();
    panel = h(
      "div",
      { cls: "lk-drawer", attrs: { role: "dialog", "aria-label": d.title } },
      h("div", { cls: "lk-drawer-title", text: d.title }),
      h("div", { cls: "lk-drawer-list" }, ...d.buttons.map((b) => drawerRow(b, close))),
    );
    document.body.append(panel);
    // beside the toolbox, its top level with the button, and kept on the screen
    const shown = panel;
    const pr = shown.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const top = Math.min(btn.getBoundingClientRect().top, window.innerHeight - pr.height - 4);
    const left = side === "left" ? boxRect.right + 4 : boxRect.left - pr.width - 4;
    shown.style.left = `${Math.round(Math.max(4, Math.min(left, window.innerWidth - pr.width - 4)))}px`;
    shown.style.top = `${Math.round(Math.max(4, top))}px`;
    btn.classList.add("active");
    btn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
  };

  btn.addEventListener("click", () => (panel ? close() : open()));
  return { el: btn, close };
}

/** The key the toolbox's column count is kept under, per look (Photoshop's « » at its top). */
function columnsKey(): string {
  return `openvwx.look.toolboxColumns.${document.documentElement.dataset.look ?? "rodeo"}`;
}

/** The column count the toolbox was left on (1 or 2), else the one the look starts in. */
function savedColumns(start: ToolboxSpec["columns"]): number {
  try {
    const n = Number(localStorage.getItem(columnsKey()));
    if (n === 1 || n === 2) return n;
  } catch {
    // storage blocked: the look's own count
  }
  return start;
}

function keepColumns(n: number): void {
  try {
    localStorage.setItem(columnsKey(), String(n));
  } catch {
    // storage blocked: it lasts for this visit
  }
}

// Photoshop's double chevron: » asks for two columns, « for one
const CHEVRONS_RIGHT = `<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 2.5 5.5 6l-3 3.5M6.5 2.5 9.5 6l-3 3.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHEVRONS_LEFT = `<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M9.5 2.5 6.5 6l3 3.5M5.5 2.5 2.5 6l3 3.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Builds the toolbox column into `into` (#lk-left or #lk-right); returns the call that takes it down. */
export function mountToolbox(into: HTMLElement, spec: ToolboxSpec): () => void {
  const box = h("div", { cls: "lk-toolbox" });
  // the « » turns the column count between one and two (Photoshop's toolbar); other looks keep theirs
  let columns: number = spec.columnToggle ? savedColumns(spec.columns) : spec.columns;
  let faces: SlotFace[] = [];
  let stopFollow: (() => void) | null = null;
  let fillStroke: ReturnType<typeof mountFillStroke> | null = null;
  let drawer: ReturnType<typeof drawerButton> | null = null;
  let fgBg: ReturnType<typeof mountFgBg> | null = null;

  // Takes down what the last drawing set up, then draws the column again from the spec.
  const draw = (): void => {
    for (const f of faces) f.dispose();
    faces = [];
    stopFollow?.();
    stopFollow = null;
    fillStroke?.unmount();
    fillStroke = null;
    drawer?.close();
    drawer = null;
    fgBg?.unmount();
    fgBg = null;
    closeFlyout();

    const classes = ["lk-toolbox", `lk-cols-${columns}`, `lk-toolbox-${spec.side}`];
    if (spec.labels) classes.push("lk-labels");
    if (spec.columnToggle) classes.push("lk-toggle");
    box.className = classes.join(" ");

    const slotButtons: LookButton[] = [];
    // a button: a slot's face when the look has slots and the button has a flyout, else a plain look button
    const buttonOf = (b: LookButton): HTMLElement => {
      if (spec.slots && b.more) {
        const face = slotFace(b, true);
        faces.push(face);
        slotButtons.push(b);
        return face.el;
      }
      return lookButton(plain(b), { iconOnly: !spec.labels });
    };

    const kids: Node[] = [];
    if (spec.columnToggle) kids.push(columnStrip());
    if (spec.title) kids.push(h("div", { cls: "lk-toolbox-title", text: spec.title }));

    // a customized toolbox shows its own layout, with the foot items its Show row keeps
    const laid = spec.customize ? layoutOf(spec) : null;
    const groups = laid ? laid.groups : spec.groups;
    if (spec.columnToggle && columns === 2) {
      // two columns: every tool runs on, two a row, with no rules between the groups
      const all = groups.flatMap((g) => g.buttons.map(buttonOf));
      kids.push(h("div", { cls: "lk-toolbox-group" }, h("div", { cls: "lk-toolbox-grid lk-flow" }, ...all)));
    } else {
      for (const g of groups) {
        const group = h("div", { cls: `lk-toolbox-group${g.fold ? " lk-foldable" : ""}` });
        const title = groupTitle(g, group);
        if (title) group.append(title);
        // With labels each button shows its name beside the icon; otherwise the name lives in its tooltip only.
        const grid = h("div", { cls: "lk-toolbox-grid" }, ...g.buttons.map(buttonOf));
        group.append(grid);
        kids.push(group);
      }
    }

    // Illustrator's Fill and Stroke, then the "…" at the column's foot: Photoshop's Edit Toolbar flyout, or
    // the All Tools drawer of the other looks
    fillStroke = spec.fillStroke ? mountFillStroke() : null;
    if (fillStroke) kids.push(fillStroke.el);
    if (spec.customize) {
      const more = h("button", {
        cls: "lk-toolbox-drawer",
        text: "…",
        title: "Edit Toolbar",
        attrs: { type: "button", "aria-label": "Edit Toolbar", "aria-haspopup": "dialog", "aria-expanded": "false" },
      });
      more.addEventListener("click", () => {
        const wasOpen = flyoutOpenAt(more);
        closeFlyout();
        if (wasOpen) return;
        const { extras } = layoutOf(spec);
        openFlyout({
          anchor: more,
          beside: spec.side === "left" ? "right" : "left",
          title: "Edit Toolbar",
          rows: customizeRows(
            () => {
              closeFlyout();
              openCustomizeToolbar(spec);
            },
            extras,
            (b) => {
              closeFlyout();
              runCommand(b.do);
              refreshButtons();
            },
          ),
          onClose: () => more.setAttribute("aria-expanded", "false"),
        });
        more.setAttribute("aria-expanded", "true");
      });
      if (laid?.show.more !== false) kids.push(h("div", { cls: "lk-toolbox-rule", attrs: { role: "separator" } }), more);
    } else if (spec.drawer) {
      drawer = drawerButton(spec.drawer, spec.side, box);
      kids.push(drawer.el);
    }
    // Photoshop's foreground and background squares, under the "…" (fgBg.ts), then the foot's own buttons, a row each
    fgBg = spec.fgBg && laid?.show.colours !== false ? mountFgBg() : null;
    if (fgBg) kids.push(fgBg.el);
    const foot = (spec.footButtons ?? []).filter((_, i) => laid === null || footShown(laid.show, i));
    if (foot.length) {
      kids.push(h("div", { cls: "lk-toolbox-foot" }, ...foot.map((b) => h("div", { cls: "lk-toolbox-foot-row" }, buttonOf(b)))));
    }

    box.replaceChildren(...kids);
    // every slot shows the tool in use, from the look's own tool changes
    if (slotButtons.length) stopFollow = followSlots(() => slotButtons);
  };

  // The « » at the top: one column to two, two to one (kept per look)
  const columnStrip = (): HTMLElement => {
    const label = columns === 1 ? "Expand Toolbar" : "Collapse Toolbar";
    const toggle = h("button", {
      cls: "lk-toolbox-cols",
      html: columns === 1 ? CHEVRONS_RIGHT : CHEVRONS_LEFT,
      title: label,
      attrs: { type: "button", "aria-label": label },
    });
    toggle.addEventListener("click", () => {
      columns = columns === 1 ? 2 : 1;
      keepColumns(columns);
      draw();
    });
    return h("div", { cls: "lk-toolbox-strip" }, toggle);
  };

  draw();
  into.append(box);
  // Customize Toolbar's Done, from the "…" or Edit › Toolbar…, draws the new layout
  const stopLayout = spec.customize ? onToolbarLayout(draw) : null;
  return () => {
    stopLayout?.();
    for (const f of faces) f.dispose();
    faces = [];
    stopFollow?.();
    closeFlyout();
    drawer?.close();
    fillStroke?.unmount();
    fgBg?.unmount();
    box.remove();
  };
}
