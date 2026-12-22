// The agent's presence over the drawing, so the user watching the drawing rather than the chat
// sees what it is doing there: a pill at the top of the drawing that says what the agent is at
// (with Stop), asks for what it needs pointed at (with Done and Skip), and says in a line what it
// did when it finishes; and outlines round the objects it makes or changes, and round the object
// an answer's chip points at. The outlines are drawn over the plan and the 3D view alike, placed
// from each object's bounds every frame while any shows, so they stay on their objects as the
// view moves. Nothing here takes a press but the pill's own buttons.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { h } from "../../app/dom.ts";
import { appContext, type AppContext, type DrawingRef } from "../../app/ext.ts";
import { glide3d } from "../../app/glide.ts";
import { store } from "../../app/state.ts";
import { planBoundsOf } from "./context.ts";
import { agentMark, setMark } from "./mark.ts";

const ICONS = {
  check: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.8 6.3 5 8.4l4.2-4.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  alert: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 3v3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="6" cy="8.9" r=".9" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="3.25" y="3.25" width="5.5" height="5.5" rx="1" fill="currentColor"/></svg>',
};

/** What the pill over the drawing says. */
export type Pill =
  /** the agent at work: what it is doing now */
  | { readonly kind: "working"; readonly text: string; /** in the model's own words, which aren't translated */ readonly own: boolean; readonly stop: () => void }
  /** the agent asks the user to point: `count` objects are selected so far (null for a place to click) */
  | { readonly kind: "asking"; readonly text: string; readonly count: number | null; readonly done: () => void; readonly skip: () => void }
  /** how its run ended, shown for a few seconds */
  | { readonly kind: "done" | "failed"; readonly text: string };

/** how long the pill says how a run ended */
const DONE_MS = 5200;
/** how long an outline round something the agent made or changed shows */
const FLASH_MS = 1900;
/** past this many objects, one outline goes round them all */
const EACH_UP_TO = 8;

let layer: HTMLElement | null = null;
let pillEl: HTMLElement | null = null;
let pillTimer = 0;
let pillKey = "";

/** The layer over the drawing the pill and the outlines are in, made when first needed; null where there is no drawing to be over. */
function overlay(): HTMLElement | null {
  if (layer?.isConnected) return layer;
  // the drawing's own box, so what is shown lies exactly over the plan and the 3D view
  const wrap = document.getElementById("canvas-wrap");
  if (!wrap) return null;
  layer = h("div", { cls: "ag-over" }, (marksEl = h("div", { cls: "ag-over-marks" })));
  wrap.append(layer);
  return layer;
}

/** Shows `pill` over the drawing, or takes the pill away; a press on its text calls `open` (the chat comes to the front). */
export function setPill(pill: Pill | null, open?: () => void): void {
  window.clearTimeout(pillTimer);
  const over = overlay();
  if (!over) return;
  over.classList.toggle("working", pill?.kind === "working");
  if (!pill) {
    pillKey = "";
    const el = pillEl;
    pillEl = null;
    if (el) {
      el.classList.add("leaving");
      window.setTimeout(() => el.remove(), 180);
    }
    return;
  }
  const key = JSON.stringify([pill.kind, pill.text, pill.kind === "asking" ? pill.count : 0]);
  if (key === pillKey && pillEl) return;
  // the same pill says the next thing: only what changed is drawn again
  const sameKind = pillEl?.dataset.kind === pill.kind;
  pillKey = key;
  const lead =
    pill.kind === "working" || pill.kind === "asking"
      ? agentMark(14, pill.kind === "working" ? "work" : "ask")
      : h("span", { cls: "ag-pill-lead", html: pill.kind === "done" ? ICONS.check : ICONS.alert });
  const text = h("button", { cls: "ag-pill-text", text: pill.text, attrs: { type: "button", translate: pill.kind === "working" && !pill.own ? "yes" : "no" } });
  if (open) text.addEventListener("click", open);
  const parts: HTMLElement[] = [lead, text];
  if (pill.kind === "working") {
    const stop = h("button", { cls: "ag-pill-btn icon", html: ICONS.stop, attrs: { type: "button", title: "Stop", "aria-label": "Stop" } });
    stop.addEventListener("click", pill.stop);
    parts.push(stop);
  } else if (pill.kind === "asking") {
    if (pill.count !== null) parts.push(h("span", { cls: "ag-pill-count", text: `${pill.count} selected` }));
    const done = h("button", { cls: "ag-pill-btn strong", text: "Done", attrs: { type: "button" } });
    done.disabled = pill.count === 0;
    // a place is answered by the click itself
    done.hidden = pill.count === null;
    done.addEventListener("click", pill.done);
    const skip = h("button", { cls: "ag-pill-btn", text: "Skip", attrs: { type: "button" } });
    skip.addEventListener("click", pill.skip);
    parts.push(done, skip);
  }
  if (pillEl && sameKind) {
    pillEl.replaceChildren(...parts);
    // the mark goes on turning: only the words come in afresh
    text.classList.add("swap");
  } else {
    pillEl?.remove();
    pillEl = h("div", { cls: "ag-pill", attrs: { role: "status", "data-kind": pill.kind } }, ...parts);
    over.append(pillEl);
  }
  if (pill.kind === "done" || pill.kind === "failed") pillTimer = window.setTimeout(() => setPill(null), DONE_MS);
}

/** The pill's mark shows the agent is still at work (a step that takes a while): nothing else changes. */
export function pillWorking(): void {
  const mark = pillEl?.querySelector<HTMLElement>(".ag-mark");
  if (mark) setMark(mark, "work");
}

// ---- outlines round objects ---------------------------------------------------------------

interface Mark {
  readonly el: HTMLElement;
  readonly drawing: DrawingRef;
  /** the objects it goes round (one, or all of a large set) */
  readonly ids: readonly string[];
  /** when it goes, on performance.now's clock; Infinity while something holds it (a chip pointed at) */
  until: number;
  /** its box in plan, and in the 3D model once that has drawn the objects */
  plan: BBox | null;
  model: { readonly min: readonly number[]; readonly max: readonly number[] } | null;
  /** when the model was last asked for the box (an object just made isn't drawn in 3D yet) */
  asked: number;
}

let marksEl: HTMLElement | null = null;
const marks = new Set<Mark>();
let frame = 0;
let held: Mark[] = [];

function addMarks(d: DrawingRef, ids: readonly string[], cls: string, until: number): Mark[] {
  if (!overlay() || !marksEl || !ids.length) return [];
  const doc = d.session.doc;
  const groups: (readonly string[])[] = ids.length <= EACH_UP_TO ? ids.map((id) => [id]) : [ids];
  const made: Mark[] = [];
  for (const group of groups) {
    const el = h("div", { cls: `ag-outline ${cls}` });
    el.hidden = true;
    marksEl.append(el);
    const mark: Mark = { el, drawing: d, ids: group, until, plan: planBoundsOf(doc, group), model: null, asked: -Infinity };
    marks.add(mark);
    made.push(mark);
  }
  if (!frame) frame = requestAnimationFrame(place);
  return made;
}

/** Outlines objects `ids` of drawing `d` for a moment: the agent made or changed them. */
export function flashObjects(d: DrawingRef, ids: readonly string[]): void {
  addMarks(d, ids, "flash", performance.now() + FLASH_MS);
}

/** Outlines objects `ids` of drawing `d` until called again (with none to take the outline away): a chip in the chat is pointed at. */
export function pointAtObjects(d: DrawingRef | null, ids: readonly string[]): void {
  for (const m of held) m.until = 0;
  held = d && ids.length ? addMarks(d, ids, "point", Infinity) : [];
  if (marks.size && !frame) frame = requestAnimationFrame(place);
}

/** Puts every outline where its objects are on screen now, and takes away those whose time is up. */
function place(now: number): void {
  frame = 0;
  const app = appContext();
  const host = marksEl;
  if (!app || !host) return;
  const origin = host.getBoundingClientRect();
  const view3d = store.view3d ? app.view3d() : null;
  for (const m of [...marks]) {
    if (now >= m.until || !m.drawing.isOpen()) {
      marks.delete(m);
      m.el.remove();
      continue;
    }
    let rect: { x0: number; y0: number; x1: number; y1: number } | null = null;
    if (m.drawing.isShown()) {
      if (view3d) {
        // an object just made is drawn in 3D a moment after the edit: ask again until it is
        if (!m.model && now - m.asked > 160) {
          m.asked = now;
          m.model = view3d.boundsOf(new Set([...m.ids, ...app.scene.expand(m.ids).map((e) => e.obj.id)]));
        }
        if (m.model) rect = screenBox3d(view3d, m.model, origin);
      } else if (m.plan) {
        rect = screenBox(app, m.plan);
      }
    }
    if (!rect || rect.x1 < 0 || rect.y1 < 0 || rect.x0 > origin.width || rect.y0 > origin.height) {
      m.el.hidden = true;
      continue;
    }
    // a little room round the object, and never smaller than can be seen
    const pad = 5;
    const w = Math.max(rect.x1 - rect.x0, 6) + pad * 2;
    const hgt = Math.max(rect.y1 - rect.y0, 6) + pad * 2;
    m.el.hidden = false;
    m.el.style.transform = `translate(${Math.round(rect.x0 - pad)}px, ${Math.round(rect.y0 - pad)}px)`;
    m.el.style.width = `${Math.round(w)}px`;
    m.el.style.height = `${Math.round(hgt)}px`;
  }
  if (marks.size) frame = requestAnimationFrame(place);
}

/** A plan box on screen, in the drawing's CSS px (the plan may be turned, so all four corners count). */
function screenBox(app: AppContext, b: BBox): { x0: number; y0: number; x1: number; y1: number } {
  const pts: Pt[] = [app.view.toScreen({ x: b.x0, y: b.y0 }), app.view.toScreen({ x: b.x1, y: b.y0 }), app.view.toScreen({ x: b.x1, y: b.y1 }), app.view.toScreen({ x: b.x0, y: b.y1 })];
  return { x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) };
}

/** A box of the 3D model on screen, from its eight corners; null when any is behind the eye. */
function screenBox3d(
  view: NonNullable<ReturnType<AppContext["view3d"]>>,
  box: { readonly min: readonly number[]; readonly max: readonly number[] },
  origin: DOMRect,
): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = view.screenOf([i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]]);
    if (!p) return null;
    x0 = Math.min(x0, p.x - origin.left);
    y0 = Math.min(y0, p.y - origin.top);
    x1 = Math.max(x1, p.x - origin.left);
    y1 = Math.max(y1, p.y - origin.top);
  }
  return { x0, y0, x1, y1 };
}

// ---- going to an object -------------------------------------------------------------------

/**
 * Shows the user objects `ids` of drawing `d`: its tab comes to the front, the objects are selected
 * (each by the outermost group it is in, on the layer they share) and the view travels to them, in
 * 3D when that is what the editor shows, else in the plan.
 */
export async function revealObjects(d: DrawingRef, ids: readonly string[]): Promise<void> {
  const app = appContext();
  if (!app || !d.isOpen() || !ids.length) return;
  if (!d.isShown()) d.show();
  if (!d.isShown()) return;
  const doc = d.session.doc;
  const tops = new Set<string>();
  for (const id of ids) {
    let o = doc.object(id);
    for (let depth = 0; o?.parentId && depth < 32; depth++) o = doc.object(o.parentId);
    if (o) tops.add(o.id);
  }
  const layers = new Set([...tops].map((id) => doc.object(id)?.layerId));
  const only = layers.size === 1 ? [...layers][0] : undefined;
  if (only && only !== d.activeLayerId()) d.setActiveLayer(only);
  d.setSelection([...tops].filter((id) => doc.object(id)?.layerId === d.activeLayerId()));
  const view = store.view3d ? app.view3d() : null;
  if (view) {
    const parts = new Set([...ids, ...app.scene.expand(ids).map((e) => e.obj.id)]);
    if (view.boundsOf(parts)) await glide3d(view, () => view.fitObjects(parts));
  } else {
    const box = planBoundsOf(doc, ids);
    if (box) {
      // with room round it, so what it stands among shows too
      const m = Math.max(box.x1 - box.x0, box.y1 - box.y0, 1) * 0.6;
      await d.zoomTo({ x0: box.x0 - m, y0: box.y0 - m, x1: box.x1 + m, y1: box.y1 + m });
    }
  }
  flashObjects(d, ids);
}

// ---- a place the user clicks -----------------------------------------------------------------

/**
 * Waits for the user's next click on the drawing and resolves with the place: in plan, the world
 * point under it; in the 3D view, the point of the model under it (or of the ground, over empty
 * space). The click goes no further (no tool acts on it). Rejects when `signal` aborts.
 */
export function clickedPlace(signal: AbortSignal): Promise<{ at: Pt; z?: number }> {
  return new Promise((resolve, reject) => {
    const app = appContext();
    const stage = document.getElementById("canvas-wrap");
    if (!app || !stage) {
      reject(new Error("no drawing is shown"));
      return;
    }
    stage.classList.add("ag-picking");
    const end = (): void => {
      stage.classList.remove("ag-picking");
      stage.removeEventListener("pointerdown", down, true);
      stage.removeEventListener("click", swallow, true);
      signal.removeEventListener("abort", stopped);
    };
    const swallow = (e: Event): void => {
      e.stopPropagation();
      e.preventDefault();
    };
    const stopped = (): void => {
      end();
      reject(new DOMException("Stopped", "AbortError"));
    };
    const down = (e: PointerEvent): void => {
      if (e.button !== 0) return;
      swallow(e);
      const view = store.view3d ? app.view3d() : null;
      let answer: { at: Pt; z?: number } | null = null;
      if (view) {
        const hit = view.pointAt(e);
        const p = hit ? ([hit.x, hit.y, hit.z] as const) : view.pointAtHeight(e, 0);
        if (p) answer = { at: { x: p[0], y: p[1] }, z: p[2] };
      } else {
        const r = app.canvas.getBoundingClientRect();
        answer = { at: app.view.toWorld(e.clientX - r.left, e.clientY - r.top) };
      }
      if (!answer) return;
      // the click that follows the press goes nowhere either
      window.setTimeout(end, 0);
      resolve(answer);
    };
    stage.addEventListener("pointerdown", down, true);
    stage.addEventListener("click", swallow, true);
    signal.addEventListener("abort", stopped, { once: true });
  });
}
