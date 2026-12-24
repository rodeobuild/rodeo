// Document tabs: several drawings open in one window, as Vectorworks keeps them. A strip of
// tabs over the drawing: a click brings one to the front, its × (or a middle-click) closes it, and
// + starts or opens another. In Rodeo's own layout (and AutoCAD's) the strip begins with the Start
// tab, whose page (welcome.ts) is in front while no drawing is, so there the strip shows before a
// drawing is open; elsewhere it shows while one is. Features mark a tab (an agent at work in that
// drawing, ext.ts registerTabMark). Window > Drawings lists them too. The App (app.ts) keeps the
// drawings and what each was left at; this draws them.

import { appContext, type TabMark } from "./ext.ts";
import type { ObjectInfo } from "@rodeo.build/vwx";
import { openContextMenu, type Row } from "./menu.ts";
import { roving } from "./a11y.ts";
import { h } from "./dom.ts";
import { store } from "./state.ts";
import { currentSpec } from "./looks/looks.ts";
import { density as pixelsPerUnit, imageBox, layerImages, ppiOf, readRaster, targetImage } from "./raster/pixels.ts";
import "./docTabs.css";
import { EASE_OUT, SHORT, still } from "./motion.ts";
import { quickMaskPicture } from "./raster/quickMask.ts";

/** Whether the strip begins with the Start tab: in Rodeo's own layout, and in a look that has one (AutoCAD: its data-lk-start-tab is "on"). */
function startShown(): boolean {
  const root = document.documentElement;
  return !root.dataset.look || root.dataset.lkStartTab === "on";
}

/** An open drawing as its tab shows it. */
export interface DocTab {
  /** the file name, without .vwx */
  readonly name: string;
  /** the file name and where it came from, for the tooltip */
  readonly title: string;
  readonly dirty: boolean;
  /** the drawing the window shows */
  readonly front: boolean;
  /** its memory was let go: picking it opens it from its file again (asleep.ts) */
  readonly asleep: boolean;
  /** features' marks, before the name */
  readonly marks: readonly TabMark[];
}

export interface DocTabActions {
  tabs(): readonly DocTab[];
  select(index: number): void;
  close(index: number): void;
  /** whether the start page is in front (no drawing is) */
  startFront(): boolean;
  /** the Start tab picked: its page comes to the front, the drawings stay open behind it */
  showStart(): void;
  newDrawing(): void;
  newFromTemplate(): void;
  open(): void;
  /** File > Open Recent's rows */
  recentRows(): Row[];
}

const CLOSE_ICON = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
const START_ICON = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.8 5.6 6 2l4.2 3.6"/><path d="M3 5v4.6h6V5"/></svg>`;
const ASLEEP_ICON = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" aria-hidden="true"><path d="M10 7.2A4.3 4.3 0 1 1 4.8 2a3.5 3.5 0 0 0 5.2 5.2Z"/></svg>`;
const NEW_ICON = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v8M2 6h8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;

const SHOWN_KEY = "openvwx.docTabs";

/** Window > Show Document Tabs: the strip shows (while it has a tab to show), unless turned off (kept per browser). */
let wanted = ((): boolean => {
  try {
    return localStorage.getItem(SHOWN_KEY) !== "off";
  } catch {
    return true;
  }
})();
let redraw: () => void = () => undefined;

// ---- Photoshop's document titles and sizes (the look's docTitle, and its docSize status item) ----

/** A Photoshop document's canvas and sizes: the bottom picture is the Background, at its pixel size. */
export interface PsDocInfo {
  /** the canvas in pixels */
  readonly width: number;
  readonly height: number;
  /** pixels per drawing unit across the canvas */
  readonly perUnit: number;
  /** the resolution in pixels per inch of paper */
  readonly ppi: number;
  /** the flattened size in bytes (3 per pixel), and the size with every layer (4 per pixel) */
  readonly flat: number;
  readonly layered: number;
}

let psInfo: PsDocInfo | null = null;
let psKey = "";
let psRun = 0;
let psCount = 0;
const psIds = new WeakMap<object, number>();
const psListeners = new Set<() => void>();

/** Whether the look on is Photoshop, whose titles and document sizes this reads. */
function photoshopOn(): boolean {
  return currentSpec().docTitle === "photoshop";
}

/** A picture's shape as a number, so that a changed picture is a new key. */
function shapeId(shape: object): number {
  let id = psIds.get(shape);
  if (id === undefined) {
    id = ++psCount;
    psIds.set(shape, id);
  }
  return id;
}

/** The canvas and the sizes of the image layers, read once (the pictures decode as they are read). */
async function measurePs(images: readonly ObjectInfo[]): Promise<PsDocInfo | null> {
  const bottom = images[0];
  const first = await readRaster(bottom).catch(() => null);
  if (!first) return null;
  let layered = 0;
  for (const o of images) {
    const r = o === bottom ? first : await readRaster(o).catch(() => null);
    if (r) layered += r.width * r.height * 4;
  }
  return {
    width: first.width,
    height: first.height,
    perUnit: pixelsPerUnit(imageBox(bottom), first.width),
    ppi: ppiOf(imageBox(bottom), first.width),
    flat: first.width * first.height * 3,
    layered,
  };
}

function notifyPs(): void {
  for (const fn of psListeners) fn();
  redraw();
}

/** Reads the sizes again when the image layers changed; the newest reading is the one kept. */
function refreshPs(): void {
  const images = photoshopOn() && store.session ? layerImages() : [];
  const key = images.map((o) => `${o.id}:${o.shape ? shapeId(o.shape) : 0}`).join("|");
  if (key === psKey) return;
  psKey = key;
  const run = ++psRun;
  if (images.length === 0) {
    psInfo = null;
    notifyPs();
    return;
  }
  void measurePs(images).then((info) => {
    if (run !== psRun) return;
    psInfo = info;
    notifyPs();
  });
}

/** Photoshop's document sizes, or null (not the Photoshop look, or no picture on the layer). */
export function photoshopDocInfo(): PsDocInfo | null {
  return photoshopOn() ? psInfo : null;
}

/** Calls `fn` when the document's sizes are read again; returns the call that stops it. */
export function onPhotoshopDocInfo(fn: () => void): () => void {
  psListeners.add(fn);
  return () => void psListeners.delete(fn);
}

/** Photoshop's zoom in per cent: the 2D view's scale over the canvas's pixels per drawing unit; null while the 3D view shows or there is no canvas. */
export function photoshopZoom(): number | null {
  const info = photoshopDocInfo();
  const view = appContext()?.view;
  if (!info || !view || store.view3d) return null;
  return (view.scale / info.perUnit) * 100;
}

/** Photoshop's zoom as text: whole per cents, and one decimal under 100 when it isn't whole ("25%", "33.3%"). */
export function photoshopZoomText(pct: number): string {
  const r = pct >= 100 ? Math.round(pct) : Math.round(pct * 10) / 10;
  return `${r}%`;
}

/**
 * The view's own zoom per cent for a Photoshop per cent typed or picked: the view takes its scale
 * over 100 %, which is the Photoshop per cent times the canvas's pixels per drawing unit. The
 * identity for every other look.
 */
export function viewZoomFor(pct: number): number {
  const info = photoshopDocInfo();
  return info ? pct * info.perUnit : pct;
}

/** The front drawing's tab name the Photoshop way, "name @ 25% (Layer 1, RGB/8) *"; null keeps the plain name. */
function photoshopName(t: DocTab): string | null {
  if (!t.front) return null;
  const zoom = photoshopZoom();
  if (zoom === null) return null;
  // an unnamed picture is the Background at the bottom, else a Layer, as the Layers panel names it
  const target = targetImage();
  const layer = target?.name || (target && layerImages()[0]?.id !== target.id ? "Layer" : "Background");
  // Quick Mask on: the title names the mask's channel instead, as Photoshop's does
  const where = quickMaskPicture() ? "Quick Mask/8" : `${layer}, RGB/8`;
  return `${t.name} @ ${photoshopZoomText(zoom)} (${where})${t.dirty ? " *" : ""}`;
}

// the sizes and the zoom follow the drawing: an edit, a new layer, a selection or a view change
store.on(["session", "layer", "selection", "view"], () => {
  if (!photoshopOn()) return;
  refreshPs();
  redraw();
});

export function docTabsShown(): boolean {
  return wanted;
}

export function setDocTabsShown(on: boolean): void {
  wanted = on;
  try {
    if (on) localStorage.removeItem(SHOWN_KEY);
    else localStorage.setItem(SHOWN_KEY, "off");
  } catch {
    // storage blocked: the choice lasts while the page is open
  }
  redraw();
}

/** how long a tab takes to grow in or shrink away */
const TAB_MS = SHORT;

/**
 * Animates a strip rebuilt from `before` (each tab's key, its width and a copy of it as it was): a
 * tab new to the strip grows in from no width, and a tab gone from it stays as its copy, shrinking
 * away where it stood. The tabs between slide with the width that comes and goes, as the strip's
 * own layout moves them.
 */
function animateStrip(strip: HTMLElement, before: ReadonlyMap<string, { width: number; copy: HTMLElement }>): void {
  if (still()) return;
  const now = new Set<string>();
  for (const el of strip.querySelectorAll<HTMLElement>(":scope > [data-key]")) {
    const key = el.dataset.key!;
    now.add(key);
    if (before.has(key)) continue;
    const width = el.offsetWidth;
    el.style.overflow = "hidden";
    const done = (): void => {
      el.style.removeProperty("overflow");
    };
    el.animate([{ maxWidth: "0px", opacity: 0 }, { maxWidth: `${width}px`, opacity: 1 }], { duration: TAB_MS, easing: EASE_OUT }).finished.then(done, done);
  }
  const order = [...before.keys()];
  for (const key of order) {
    if (now.has(key)) continue;
    const i = order.indexOf(key);
    const next = order.slice(i + 1).find((k) => now.has(k));
    const gone = before.get(key)!;
    const copy = gone.copy;
    copy.dataset.leaving = "";
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    copy.removeAttribute("role");
    const at = next !== undefined ? strip.querySelector(`:scope > [data-key="${CSS.escape(next)}"]`) : strip.querySelector(":scope > .doc-tab-new");
    strip.insertBefore(copy, at ?? null);
    copy.style.overflow = "hidden";
    const remove = (): void => copy.remove();
    copy.animate([{ maxWidth: `${gone.width}px`, opacity: 1 }, { maxWidth: "0px", opacity: 0 }], { duration: TAB_MS, easing: EASE_OUT, fill: "forwards" }).finished.then(remove, remove);
    window.setTimeout(remove, 400);
  }
}

/** Mounts the strip at the top of the stage; returns a function that draws it again (after a tab closes behind the front one, or a mark changes). */
export function mountDocTabs(stage: HTMLElement, actions: DocTabActions): () => void {
  const strip = h("div", { cls: "doc-tabs", attrs: { role: "tablist", "aria-label": "Open drawings" } });
  stage.prepend(strip);
  let drawn = "";
  // the tabs, the Start tab among them: one stop in the Tab order, Left and Right select the tab before
  // or after, and Home and End the first or last
  const allTabs = (): HTMLElement[] => [...strip.querySelectorAll<HTMLElement>(":scope > .doc-tab")];
  const drawingTabs = (): HTMLElement[] => allTabs().filter((el) => !el.classList.contains("doc-tab-start"));
  roving(strip, allTabs, {
    axis: "x",
    wrap: true,
    current: () => strip.querySelector<HTMLElement>(":scope > .doc-tab.front") ?? allTabs()[0] ?? null,
    moved: (el) => {
      if (el.classList.contains("doc-tab-start")) actions.showStart();
      else actions.select(drawingTabs().indexOf(el));
      // a select redraws the strip, so the tab in front takes the focus again
      strip.querySelector<HTMLElement>(".doc-tab.front")?.focus();
    },
  });

  const newMenu = (anchor: HTMLElement, keyboard = false): void => {
    const r = anchor.getBoundingClientRect();
    openContextMenu(
      [
        { label: "New Drawing", run: () => actions.newDrawing() },
        { label: "New from Template…", run: () => actions.newFromTemplate() },
        "-",
        { label: "Open…", run: () => actions.open() },
        { label: "Open Recent", items: () => actions.recentRows() },
      ],
      r.left,
      r.bottom + 4,
      anchor,
      undefined,
      keyboard,
    );
  };

  const render = (): void => {
    const tabs = actions.tabs();
    // redrawn only when what it shows changes: every edit says "session"
    const start = startShown();
    const startFront = actions.startFront();
    const names = tabs.map((t) => photoshopName(t));
    const key = JSON.stringify([wanted, tabs, start, startFront, names]);
    if (key === drawn) return;
    drawn = key;
    // with a Start tab the strip has a tab before any drawing is open
    const shown = wanted && (start || tabs.length >= 1);
    stage.classList.toggle("has-tabs", shown);
    strip.hidden = !shown;
    // the tabs as they were: a tab that opens grows in, one that closes shrinks away (animateStrip)
    const before = new Map<string, { width: number; copy: HTMLElement }>();
    for (const el of allTabs()) {
      if (!el.dataset.key || el.dataset.leaving !== undefined) continue;
      // a copy as it stands, for a tab that goes: the element itself is taken out below
      before.set(el.dataset.key, { width: el.offsetWidth, copy: el.cloneNode(true) as HTMLElement });
    }
    strip.replaceChildren();
    if (!shown) return;
    // the Start tab leads the strip: in front while no drawing is, and never closed
    if (start) {
      const home = h(
        "div",
        { cls: `doc-tab doc-tab-start${startFront ? " front" : ""}`, attrs: { role: "tab", "aria-selected": String(startFront), tabindex: startFront ? "0" : "-1" } },
        h("span", { cls: "doc-tab-icon", html: START_ICON }),
        // its own key: "Start" alone is a start point elsewhere (Japanese 始点)
        h("span", { cls: "doc-tab-name", text: "Start", attrs: { "data-i18n": "Tab › Start" } }),
      );
      home.dataset.key = "start";
      home.addEventListener("pointerdown", (e) => {
        if (e.button === 0) actions.showStart();
      });
      strip.append(home);
    }
    // two drawings can share a name: the second's key says so
    const named = new Map<string, number>();
    const keyFor = (title: string): string => {
      const n = (named.get(title) ?? 0) + 1;
      named.set(title, n);
      return `t:${title}#${n}`;
    };
    tabs.forEach((t, i) => {
      const close = h("button", { cls: "doc-tab-close", attrs: { type: "button", title: "Close", "aria-label": `Close ${t.name}` } });
      close.innerHTML = CLOSE_ICON;
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        actions.close(i);
      });
      const marks = [...(t.asleep ? [{ html: ASLEEP_ICON, title: "Asleep to save memory" }] : []), ...t.marks].map((m: TabMark) => h("span", { cls: `doc-tab-mark${m.cls ? ` ${m.cls}` : ""}`, html: m.html, attrs: { title: m.title } }));
      const title = [t.title, ...(t.asleep ? ["Asleep to save memory"] : []), ...t.marks.map((m) => m.title)].join("\n");
      const tab = h(
        "div",
        { cls: `doc-tab${t.front ? " front" : ""}${t.dirty ? " dirty" : ""}${t.asleep ? " asleep" : ""}`, attrs: { role: "tab", "aria-selected": String(t.front), tabindex: t.front ? "0" : "-1", title, "data-key": keyFor(t.title) } },
        ...marks,
        h("span", { cls: "doc-tab-name", text: names[i] ?? t.name, attrs: { translate: "no" } }),
        h("span", { cls: "doc-tab-dot", attrs: { title: "Unsaved changes" } }),
        close,
      );
      tab.addEventListener("pointerdown", (e) => {
        if (e.button === 0 && !(e.target as Element).closest(".doc-tab-close")) actions.select(i);
      });
      // a middle-click closes, as in a browser
      tab.addEventListener("auxclick", (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        actions.close(i);
      });
      strip.append(tab);
    });
    const add = h("button", { cls: "doc-tab-new", attrs: { type: "button", title: "New or open a drawing", "aria-label": "New or open a drawing", "aria-haspopup": "menu" } });
    add.innerHTML = NEW_ICON;
    add.addEventListener("click", (e) => newMenu(add, e.detail === 0));
    strip.append(add);
    // as many as before: a drawing renamed or marked, not one opened or closed
    if (before.size > 0 && strip.querySelectorAll(":scope > [data-key]").length !== before.size) animateStrip(strip, before);
    strip.querySelector(".doc-tab.front")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  store.on(["session", "file"], render);
  // a look turns the Start tab on or off, and changes the titles, while the strip is up
  new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lk-start-tab", "data-look"] });
  redraw = render;
  render();
  return render;
}

/** Window > Drawings: each open drawing, the front one checked, and the next and previous. */
export function drawingRows(actions: DocTabActions): Row[] {
  const tabs = actions.tabs();
  const front = tabs.findIndex((t) => t.front);
  const step = (by: number): void => actions.select((front + by + tabs.length) % tabs.length);
  return [
    ...tabs.map((t, i): Row => ({ label: t.dirty ? `${t.name} •` : t.name, checked: () => t.front, run: () => actions.select(i) })),
    "-",
    { label: "Next Drawing", why: () => "Open another drawing first", enabled: () => tabs.length > 1, run: () => step(1) },
    { label: "Previous Drawing", why: () => "Open another drawing first", enabled: () => tabs.length > 1, run: () => step(-1) },
  ];
}
