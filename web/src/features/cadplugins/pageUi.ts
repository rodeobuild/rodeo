// How a plug-in written for another CAD program asks the person at the editor: a bar over the top
// of the drawing shows the question as the plug-in wrote it, with its options to click and a field for
// what is typed, while clicks in the drawing give points and objects. One question at a time; Esc
// cancels it, Enter (and Space, where a space can't be part of the answer) ends it. Every host's own
// user interface (lisp/host.ts's LispUi, Ruby's tools) is written on these few functions.

import "./guest.css";
import { setSelection } from "../../app/commands.ts";
import { h } from "../../app/dom.ts";
import { appContext, registerOverlay, type AppContext } from "../../app/ext.ts";
import { pickObject } from "../../app/hittest.ts";
import { store } from "../../app/state.ts";
import type { ObjectInfo, Pt } from "@rodeo.build/vwx";
import type { V3 } from "./guestDoc.ts";

export type PageAnswer<T> = { readonly kind: "value"; readonly value: T } | { readonly kind: "keyword"; readonly word: string } | { readonly kind: "text"; readonly text: string } | { readonly kind: "enter" } | { readonly kind: "cancel" };

export interface PageAsk {
  readonly prompt: string;
  /** options in full; a word's capitals are what may be typed for it */
  readonly keywords?: readonly string[];
  /** typed text that is no option is given back as it is */
  readonly arbitrary?: boolean;
}

/** A line drawn over the drawing for a moment: millimetres and a CSS colour. */
export interface PageLine {
  readonly a: V3;
  readonly b: V3;
  readonly css: string;
}

interface Active {
  readonly ask: PageAsk;
  /** what a click in the drawing means */
  readonly picks: "point" | "entity" | "entities" | "none";
  readonly spaces: boolean;
  readonly from?: Pt;
  readonly band?: "line" | "box";
  readonly accept?: (id: string) => boolean;
  readonly single?: boolean;
  at: Pt | null;
  /** entities: what is picked so far, and a window being dragged */
  readonly picked: Set<string>;
  drag: { from: Pt; fromPx: Pt; to: Pt } | null;
  finish(a: PageAnswer<unknown>): void;
}

let active: Active | null = null;
let lines: PageLine[] = [];
let statusText = "";

let bar: HTMLElement | null = null;
let textEl: HTMLElement;
let keysEl: HTMLElement;
let input: HTMLInputElement;
let hintEl: HTMLElement;

function build(): void {
  if (bar) return;
  textEl = h("span", { cls: "guest-prompt-text", attrs: { translate: "no" } });
  keysEl = h("span", { cls: "guest-prompt-keys" });
  input = h("input", { cls: "guest-prompt-input", attrs: { type: "text", spellcheck: "false", autocomplete: "off", "aria-label": "Answer" } });
  hintEl = h("span", { cls: "guest-prompt-hint", text: "Esc cancels" });
  bar = h("div", { cls: "guest-prompt", attrs: { role: "group", "aria-live": "polite" }, hidden: true }, textEl, keysEl, input, hintEl);
  document.body.append(bar);
  input.addEventListener("input", () => input.classList.remove("bad"));
}

/** A keyword with the letters that may be typed for it underlined. */
function keyButton(word: string, choose: () => void): HTMLElement {
  const b = h("button", { cls: "guest-prompt-key", attrs: { type: "button", translate: "no" } });
  const short = /[A-Z0-9]/.test(word) && word !== word.toUpperCase();
  for (const ch of word) b.append(short && /[A-Z0-9]/.test(ch) ? h("u", { text: ch }) : document.createTextNode(ch));
  b.addEventListener("click", choose);
  return b;
}

function render(): void {
  build();
  const el = bar as HTMLElement;
  if (!active) {
    el.hidden = statusText === "";
    textEl.textContent = statusText;
    textEl.classList.add("guest-prompt-status");
    keysEl.replaceChildren();
    input.hidden = true;
    hintEl.hidden = true;
    return;
  }
  const a = active;
  el.hidden = false;
  textEl.classList.remove("guest-prompt-status");
  textEl.textContent = a.ask.prompt.replace(/^\s+/, "") || (a.picks === "entities" ? "Select objects, then press Enter" : a.picks === "entity" ? "Select an object" : a.picks === "point" ? "Click a point" : "");
  keysEl.replaceChildren(...(a.ask.keywords ?? []).map((word) => keyButton(word, () => a.finish({ kind: "keyword", word }))));
  input.hidden = false;
  input.value = "";
  input.classList.remove("bad");
  hintEl.hidden = false;
}

/** The option typed text stands for: its full word, or its capitals, whatever the case typed. */
export function matchKeyword(keywords: readonly string[], typed: string): string | null {
  const key = typed.trim().toLowerCase();
  if (!key) return null;
  for (const word of keywords) if (word.toLowerCase() === key) return word;
  for (const word of keywords) {
    const short = word.replace(/[^A-Z0-9]/g, "").toLowerCase();
    if (short !== "" && short === key) return word;
  }
  // a longer start of the word than its capitals, as AutoCAD takes "Wind" for "Window"
  const starts = keywords.filter((word) => word.toLowerCase().startsWith(key) && key.length >= word.replace(/[^A-Z0-9]/g, "").length);
  return starts.length === 1 ? (starts[0] as string) : null;
}

function submitTyped(): void {
  const a = active;
  if (!a) return;
  const typed = input.value;
  if (typed.trim() === "") {
    a.finish(a.picks === "entities" ? { kind: "value", value: [...a.picked] } : { kind: "enter" });
    return;
  }
  const word = matchKeyword(a.ask.keywords ?? [], typed);
  if (word) a.finish({ kind: "keyword", word });
  else if (a.picks === "none") a.finish({ kind: "value", value: typed });
  else if (a.ask.arbitrary) a.finish({ kind: "text", text: typed });
  else input.classList.add("bad");
}

function onKey(e: KeyboardEvent): void {
  const a = active;
  if (!a) return;
  // a dialog over the drawing has the keys
  if (document.querySelector(".menu-dialog-backdrop:not([data-leaving]), dialog[open]")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    a.finish({ kind: "cancel" });
    return;
  }
  if (e.key === "Enter" || (e.key === " " && !a.spaces)) {
    e.preventDefault();
    e.stopPropagation();
    submitTyped();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // typing over the drawing goes to the field, so a letter never sets off one of Rodeo's own shortcuts
  if (document.activeElement !== input && (e.key.length === 1 || e.key === "Backspace")) {
    input.focus();
    e.stopPropagation();
  } else if (document.activeElement === input) e.stopPropagation();
}

function worldOf(app: AppContext, e: PointerEvent): { px: Pt; world: Pt } {
  const r = app.canvas.getBoundingClientRect();
  const px = { x: e.clientX - r.left, y: e.clientY - r.top };
  return { px, world: app.view.toWorld(px.x, px.y) };
}

function unitUnder(app: AppContext, px: Pt, accept?: (id: string) => boolean): ObjectInfo | null {
  const layers = app.scene.pickableLayers(store.activeLayerId);
  const top = (o: ObjectInfo): string => app.scene.unitOf(o, store.editGroupId) ?? o.id;
  const hit = pickObject(app.scene, app.view, px, layers, accept ? (o) => accept(top(o)) : undefined);
  if (!hit) return null;
  return store.session?.doc.object(top(hit)) ?? hit;
}

function inWindow(app: AppContext, a: Pt, b: Pt, crossing: boolean, accept?: (id: string) => boolean): string[] {
  const doc = store.session?.doc;
  const layer = store.activeLayerId;
  if (!doc || !layer) return [];
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const out: string[] = [];
  for (const o of doc.objects(layer)) {
    if (o.parentId !== store.editGroupId || !app.scene.isObjectVisible(o)) continue;
    const box = o.shape?.bbox ?? o.bounds;
    if (!box) continue;
    const inside = box.x0 >= x0 && box.x1 <= x1 && box.y0 >= y0 && box.y1 <= y1;
    const touches = box.x1 >= x0 && box.x0 <= x1 && box.y1 >= y0 && box.y0 <= y1;
    if ((crossing ? touches : inside) && (!accept || accept(o.id))) out.push(o.id);
  }
  return out;
}

function start<T>(spec: Omit<Active, "at" | "picked" | "drag" | "finish">): Promise<PageAnswer<T>> {
  const app = appContext();
  if (!app) return Promise.resolve({ kind: "cancel" });
  // a question asked while another waits cancels the first: a plug-in asks one thing at a time
  active?.finish({ kind: "cancel" });
  return new Promise((resolve) => {
    const a: Active = {
      ...spec,
      at: null,
      picked: new Set(),
      drag: null,
      finish(answer) {
        if (active !== a) return;
        active = null;
        app.controller.setPointerGate(null);
        window.removeEventListener("keydown", onKey, true);
        if (a.picks === "entities") setSelection([]);
        render();
        app.requestDraw();
        resolve(answer as PageAnswer<T>);
      },
    };
    active = a;
    window.addEventListener("keydown", onKey, true);
    if (a.picks !== "none") {
      app.controller.setPointerGate((e, phase) => {
        if (phase === "cancel") return false;
        const { px, world } = worldOf(app, e);
        if (phase === "move") {
          a.at = a.picks === "point" ? app.snap.snap(world, app.view, undefined, a.from ?? null).pos : world;
          if (a.drag) a.drag.to = world;
          app.requestDraw();
          // the middle button still pans
          return (e.buttons & 4) === 0;
        }
        if (e.button !== 0) return false;
        if (phase === "down") {
          if (a.picks === "entities") a.drag = { from: world, fromPx: px, to: world };
          return true;
        }
        // the release
        if (a.picks === "point") {
          const p = app.snap.snap(world, app.view, undefined, a.from ?? null).pos;
          a.finish({ kind: "value", value: [p.x, p.y, 0] });
        } else if (a.picks === "entity") {
          const hit = unitUnder(app, px, a.accept);
          a.finish(hit ? { kind: "value", value: { id: hit.id, at: [world.x, world.y, 0] } } : { kind: "enter" });
        } else {
          const drag = a.drag;
          a.drag = null;
          const dragged = drag && Math.hypot(px.x - drag.fromPx.x, px.y - drag.fromPx.y) > 4;
          if (drag && dragged) {
            // left to right takes what is inside the window, right to left what it touches
            for (const id of inWindow(app, drag.from, world, world.x < drag.from.x, a.accept)) a.picked.add(id);
          } else {
            const hit = unitUnder(app, px, a.accept);
            if (hit) {
              if (e.shiftKey) a.picked.delete(hit.id);
              else a.picked.add(hit.id);
            }
          }
          setSelection(a.picked);
          if (a.single && a.picked.size > 0) a.finish({ kind: "value", value: [...a.picked] });
          else app.requestDraw();
        }
        return true;
      });
    }
    render();
  });
}

registerOverlay((p) => {
  const { ctx } = p;
  if (lines.length) {
    ctx.save();
    ctx.lineWidth = 1;
    for (const l of lines) {
      const a = p.toScreen({ x: l.a[0], y: l.a[1] });
      const b = p.toScreen({ x: l.b[0], y: l.b[1] });
      ctx.strokeStyle = l.css;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }
  const a = active;
  if (!a) return;
  ctx.save();
  ctx.strokeStyle = "#2f7cf6";
  ctx.lineWidth = 1;
  if (a.drag) {
    const from = p.toScreen(a.drag.from);
    const to = p.toScreen(a.drag.to);
    if (a.drag.to.x < a.drag.from.x) ctx.setLineDash([4, 3]);
    ctx.strokeRect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  } else if (a.at && a.picks === "point") {
    const at = p.toScreen(a.at);
    ctx.beginPath();
    ctx.moveTo(at.x - 8, at.y);
    ctx.lineTo(at.x + 8, at.y);
    ctx.moveTo(at.x, at.y - 8);
    ctx.lineTo(at.x, at.y + 8);
    if (a.from) {
      const from = p.toScreen(a.from);
      if (a.band === "box") ctx.rect(Math.min(from.x, at.x), Math.min(from.y, at.y), Math.abs(at.x - from.x), Math.abs(at.y - from.y));
      else {
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(at.x, at.y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
});

/** A point clicked in the drawing (snapped as the tools snap), millimetres; `from` draws a rubber band to the pointer. */
export function askPoint(ask: PageAsk & { readonly from?: V3; readonly band?: "line" | "box" }): Promise<PageAnswer<V3>> {
  return start<V3>({ ask, picks: "point", spaces: false, from: ask.from ? { x: ask.from[0], y: ask.from[1] } : undefined, band: ask.band });
}

/** Text typed in the bar. `spaces` lets a space be part of it; otherwise Space ends it as Enter does. */
export function askText(ask: PageAsk & { readonly spaces: boolean }): Promise<PageAnswer<string>> {
  return start<string>({ ask, picks: "none", spaces: ask.spaces });
}

/** One object clicked, and where; a click on nothing answers as Enter does. */
export function askEntity(ask: PageAsk & { readonly accept?: (id: string) => boolean }): Promise<PageAnswer<{ readonly id: string; readonly at: V3 }>> {
  return start<{ id: string; at: V3 }>({ ask, picks: "entity", spaces: false, accept: ask.accept });
}

/** Objects picked by clicks (Shift takes one out) and dragged windows until Enter; shown selected meanwhile. */
export function askEntities(ask: { readonly prompt?: string; readonly single?: boolean; readonly accept?: (id: string) => boolean }): Promise<PageAnswer<readonly string[]>> {
  return start<readonly string[]>({ ask: { prompt: ask.prompt ?? "" }, picks: "entities", spaces: false, accept: ask.accept, single: ask.single });
}

/** Lines drawn over the drawing until cleared (a plug-in's temporary graphics). */
export function drawPageLines(more: readonly PageLine[]): void {
  lines.push(...more);
  appContext()?.requestDraw();
}

export function clearPageLines(): void {
  if (!lines.length) return;
  lines = [];
  appContext()?.requestDraw();
}

/** A line of text a plug-in keeps in the bar while it asks nothing; "" takes it away. */
export function setPageStatus(text: string): void {
  statusText = text;
  if (!active) render();
}

/** Cancels the question waiting, if any (the plug-in is being stopped). */
export function cancelPageAsk(): void {
  active?.finish({ kind: "cancel" });
}

export function pageAsking(): boolean {
  return active !== null;
}

// ---- raw events (AutoLISP's grread) ------------------------------------------------------------------

/** One thing the person did while a plug-in reads raw input: where the pointer moved or clicked, or a key. */
export type PageEvent = { readonly kind: "move"; readonly at: V3 } | { readonly kind: "pick"; readonly at: V3 } | { readonly kind: "key"; readonly code: number } | { readonly kind: "rightclick" } | { readonly kind: "cancel" };

let events: { queue: PageEvent[]; waiting: ((e: PageEvent) => void) | null; stop: () => void } | null = null;

function pushEvent(e: PageEvent): void {
  const s = events;
  if (!s) return;
  if (s.waiting) {
    const give = s.waiting;
    s.waiting = null;
    give(e);
    return;
  }
  // only the latest move waits: a loop that reads slowly never needs the ones it missed
  if (e.kind === "move" && s.queue[s.queue.length - 1]?.kind === "move") s.queue.pop();
  s.queue.push(e);
}

/**
 * The next pointer move (when `track`), click or key, for a plug-in that reads raw input in a loop.
 * The first call starts taking the drawing's pointer and keys, until endPageEvents: the caller ends it
 * when its command ends.
 */
export function nextPageEvent(o: { readonly track: boolean }): Promise<PageEvent> {
  const app = appContext();
  if (!app) return Promise.resolve({ kind: "cancel" });
  if (!events) {
    const key = (e: KeyboardEvent): void => {
      if (document.querySelector(".menu-dialog-backdrop:not([data-leaving]), dialog[open]") || e.metaKey || e.ctrlKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") pushEvent({ kind: "cancel" });
      else if (e.key === "Enter") pushEvent({ kind: "key", code: 13 });
      else if (e.key === "Backspace") pushEvent({ kind: "key", code: 8 });
      else if (e.key === "Tab") pushEvent({ kind: "key", code: 9 });
      else if (e.key.length === 1) pushEvent({ kind: "key", code: e.key.charCodeAt(0) });
    };
    window.addEventListener("keydown", key, true);
    app.controller.setPointerGate((e, phase) => {
      if (phase === "cancel") return false;
      const { world } = worldOf(app, e);
      if (phase === "move") {
        if (e.buttons & 4) return false;
        pushEvent({ kind: "move", at: [world.x, world.y, 0] });
        return true;
      }
      if (e.button === 1) return false;
      if (phase === "up") {
        if (e.button === 2) pushEvent({ kind: "rightclick" });
        else {
          const p = app.snap.snap(world, app.view).pos;
          pushEvent({ kind: "pick", at: [p.x, p.y, 0] });
        }
      }
      return true;
    });
    events = {
      queue: [],
      waiting: null,
      stop: () => {
        window.removeEventListener("keydown", key, true);
        app.controller.setPointerGate(null);
      },
    };
  }
  const s = events;
  for (;;) {
    const next = s.queue.shift();
    if (!next) break;
    if (next.kind !== "move" || o.track) return Promise.resolve(next);
  }
  return new Promise((resolve) => {
    s.waiting = (e) => {
      if (e.kind === "move" && !o.track) {
        // not asked for moves: keep waiting for a click or a key
        s.waiting = null;
        void nextPageEvent(o).then(resolve);
      } else resolve(e);
    };
  });
}

/** Gives the drawing its pointer and keys back after raw events were read; the reader waiting, if any, is cancelled. */
export function endPageEvents(): void {
  const s = events;
  if (!s) return;
  events = null;
  s.stop();
  s.waiting?.({ kind: "cancel" });
}
