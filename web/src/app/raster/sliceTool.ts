// Slice Tool and Slice Select Tool (Photoshop's, in the Crop group, key C). The Slice Tool drags out
// a user slice, snapped to whole canvas pixels (Normal), at a fixed aspect ratio or at a fixed size,
// and can cut the canvas into slices along the guides. The Slice Select Tool selects a user slice,
// moves it, resizes it, nudges it, deletes it, divides it and edits its options; a click on an auto
// slice promotes it to a user slice. Every change is one undo step. The slices are drawn by
// sliceOverlay.ts over whichever tool is chosen; the record is in sliceStore.ts, the geometry in
// sliceMath.ts, the export in sliceExport.ts.

import type { EditSession } from "@rodeo.build/vwx";
import { attempt } from "../commands.ts";
import { h } from "../dom.ts";
import { appContext } from "../ext.ts";
import { showDialog } from "../menubar.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { BaseTool, type PointerInfo, type Painter, type ToolModes, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import "./sliceOverlay.ts";
import { autoSlices, aspectRect, clampRect, containsPoint, defaultSliceName, divideRect, gridFromCuts, handleAt, moveRect, numberLabel, type PxPoint, type PxRect, resizeRect, type SliceHandle, type SliceStyle, sizeOf, sizeRect, snapRect, uniqueNames } from "@rodeo.build/raster/sliceMath";
import {
  fileBaseName,
  newSliceId,
  pixelOf,
  refreshSliceCanvas,
  sliceCanvas,
  sliceView,
  userSlices,
  writeSlices,
  type SliceCanvas,
  type UserSlice,
} from "./sliceStore.ts";

/** A drag the tool is making: a new slice, or a selected slice moved or resized. */
type Gesture =
  | { readonly kind: "draw"; readonly start: PxPoint }
  | { readonly kind: "move"; readonly id: string; readonly from: PxRect; readonly start: PxPoint }
  | { readonly kind: "resize"; readonly id: string; readonly from: PxRect; readonly handle: SliceHandle };

const STYLE_OPTIONS: readonly { readonly id: SliceStyle; readonly label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "aspect", label: "Fixed Aspect Ratio" },
  { id: "size", label: "Fixed Size" },
];

/** Photoshop's Slice Tool and Slice Select Tool: one tool, two modes. */
export class SliceTool extends BaseTool {
  readonly id = "pxslice";
  readonly cursor = "crosshair";

  private mode: "slice" | "select" = "slice";
  private style: SliceStyle = "normal";
  /** the Width and Height the Fixed Aspect Ratio and Fixed Size styles use, in pixels */
  private fixedW = 100;
  private fixedH = 100;
  private gesture: Gesture | null = null;

  modes(): ToolModes {
    return {
      label: "Tool",
      options: [
        { id: "slice", label: "Slice Tool" },
        { id: "select", label: "Slice Select Tool" },
      ],
      active: this.mode,
    };
  }

  setMode(id: string): void {
    if (id !== "slice" && id !== "select") return;
    this.mode = id;
    sliceView.mode = id;
    this.gesture = null;
    sliceView.draft = null;
    sliceView.preview = null;
    this.env.requestDraw();
  }

  hint(): string {
    if (this.mode === "select") return "Click a slice to select it, drag to move it, Delete to remove it. Double-click to edit its options.";
    return "Drag to make a slice.";
  }

  toolOptions(): readonly ToolSetting[] {
    if (this.mode === "select") {
      return [
        { kind: "toggle", id: "hideAuto", label: "Hide Auto Slices", value: sliceView.hideAuto },
        { kind: "action", id: "promote", label: "Promote" },
        { kind: "action", id: "divide", label: "Divide…" },
        { kind: "action", id: "options", label: "Slice Options…" },
        { kind: "action", id: "delete", label: "Delete" },
      ];
    }
    return [
      { kind: "choice", id: "style", label: "Style", value: this.style, options: STYLE_OPTIONS },
      { kind: "number", id: "width", label: "Width", value: this.fixedW, min: 1, max: 100000, unit: "px" },
      { kind: "number", id: "height", label: "Height", value: this.fixedH, min: 1, max: 100000, unit: "px" },
      { kind: "action", id: "fromGuides", label: "Slices From Guides" },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "style" && typeof value === "string" && STYLE_OPTIONS.some((o) => o.id === value)) {
      this.style = value as SliceStyle;
    } else if (id === "width" && typeof value === "number") {
      this.fixedW = Math.max(1, Math.round(value));
    } else if (id === "height" && typeof value === "number") {
      this.fixedH = Math.max(1, Math.round(value));
    } else if (id === "fromGuides") {
      sliceFromGuides();
    } else if (id === "hideAuto") {
      sliceView.hideAuto = value === true;
    } else if (id === "promote") {
      promoteAll();
    } else if (id === "divide") {
      void divideDialog();
    } else if (id === "options") {
      void optionsDialog();
    } else if (id === "delete") {
      deleteSelected();
    }
    this.env.requestDraw();
  }

  down(p: PointerInfo): void {
    const c = sliceCanvas();
    if (!c) {
      void refreshSliceCanvas();
      return;
    }
    const px = pixelOf(c, p.raw);
    if (this.mode === "slice") {
      if (this.style === "size") {
        const r = sizeRect(px, this.fixedW, this.fixedH, c.w, c.h);
        addSlice(r);
        return;
      }
      this.gesture = { kind: "draw", start: px };
      return;
    }
    this.selectDown(c, px, p.detail === 2, this.tolerance(c));
    this.env.requestDraw();
  }

  /** The Slice Select Tool's press: a handle, a slice to move, an auto slice to promote, or nothing. */
  private selectDown(c: SliceCanvas, px: PxPoint, double: boolean, tol: number): void {
    const users = userSlices();
    const selected = users.find((u) => u.id === sliceView.selectedId);
    if (selected) {
      const handle = handleAt(selected.rect, px, tol);
      if (handle) {
        this.gesture = { kind: "resize", id: selected.id, from: selected.rect, handle };
        return;
      }
    }
    // the top-most user slice under the pointer
    const hit = [...users].reverse().find((u) => containsPoint(u.rect, px));
    if (hit) {
      sliceView.selectedId = hit.id;
      if (double) {
        this.gesture = null;
        void optionsDialog();
        return;
      }
      this.gesture = { kind: "move", id: hit.id, from: hit.rect, start: px };
      return;
    }
    // an auto slice under the pointer becomes a user slice (Promote)
    const autos = autoSlices(c.w, c.h, users.map((u) => u.rect));
    const auto = autos.find((r) => containsPoint(r, px));
    if (auto) {
      const id = addSlice(auto);
      sliceView.selectedId = id;
      return;
    }
    sliceView.selectedId = null;
  }

  move(p: PointerInfo): void {
    const g = this.gesture;
    const c = sliceCanvas();
    if (!g || !c) return;
    const px = pixelOf(c, p.raw);
    if (g.kind === "draw") {
      sliceView.draft = this.drawRect(g.start, px, c);
    } else if (g.kind === "move") {
      const dx = Math.round(px.x - g.start.x);
      const dy = Math.round(px.y - g.start.y);
      sliceView.preview = { id: g.id, rect: moveRect(g.from, dx, dy, c.w, c.h) };
    } else {
      sliceView.preview = { id: g.id, rect: resizeRect(g.from, g.handle, px, c.w, c.h) };
    }
    this.env.requestDraw();
  }

  up(_p: PointerInfo): void {
    const g = this.gesture;
    const c = sliceCanvas();
    this.gesture = null;
    if (!g || !c) return;
    if (g.kind === "draw") {
      const rect = sliceView.draft;
      sliceView.draft = null;
      if (rect) sliceView.selectedId = addSlice(rect);
    } else {
      const pv = sliceView.preview;
      sliceView.preview = null;
      if (pv && (pv.rect.x0 !== g.from.x0 || pv.rect.y0 !== g.from.y0 || pv.rect.x1 !== g.from.x1 || pv.rect.y1 !== g.from.y1)) {
        const id = pv.id;
        changeSlices("Move Slice", (list) => list.map((u) => (u.id === id ? { ...u, rect: pv.rect } : u)));
      }
    }
    this.env.requestDraw();
  }

  cancel(): void {
    this.gesture = null;
    sliceView.draft = null;
    sliceView.preview = null;
    this.env.requestDraw();
  }

  key(e: KeyboardEvent): boolean {
    if (this.mode !== "select" || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "Escape" && sliceView.selectedId) {
      sliceView.selectedId = null;
      this.env.requestDraw();
      return true;
    }
    const sel = sliceView.selectedId;
    if (!sel || !userSlices().some((u) => u.id === sel)) return false;
    if (e.key === "Delete" || e.key === "Backspace") {
      deleteSelected();
      return true;
    }
    const step = e.shiftKey ? 10 : 1;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = delta[e.key];
    if (!d) return false;
    const c = sliceCanvas();
    if (!c) return false;
    changeSlices("Move Slice", (list) => list.map((u) => (u.id === sel ? { ...u, rect: moveRect(u.rect, d[0], d[1], c.w, c.h) } : u)));
    return true;
  }

  overlay(_p: Painter): void {
    // the slices themselves are drawn by sliceOverlay.ts over every tool; nothing more here
  }

  /** The rectangle a Slice Tool drag makes, by its Style. */
  private drawRect(start: PxPoint, end: PxPoint, c: SliceCanvas): PxRect | null {
    if (this.style === "aspect") return aspectRect(start, end, this.fixedW, this.fixedH, c.w, c.h);
    return snapRect(start, end, c.w, c.h);
  }

  /** Six screen pixels in canvas pixels, for grabbing a handle. */
  private tolerance(c: SliceCanvas): number {
    const perPixel = this.env.view.scale * ((c.box.x1 - c.box.x0) / c.w);
    return 6 / Math.max(perPixel, 1e-9);
  }
}

/** The file's name for a new slice: "<file name>_NN", the number after the user slices, made unique. */
function nameFor(list: readonly UserSlice[]): string {
  return uniqueNames([...list.map((u) => u.name), defaultSliceName(fileBaseName(), list.length + 1)]).at(-1) ?? "Slice";
}

/** Adds a user slice over `rect` (pixels) as one undo step "Slice"; its id, or "" when it could not be made. */
function addSlice(rect: PxRect): string {
  const list = userSlices();
  const id = newSliceId();
  const slice: UserSlice = { id, name: nameFor(list), url: "", target: "", alt: "", rect };
  const r = attempt("Slice", (s) => writeSlices(s, [...list, slice]));
  return r ? id : "";
}

/** Promotes the auto slices to user slices, all of them, as one undo step "Slice". */
function promoteAll(): void {
  const c = sliceCanvas();
  if (!c) return;
  const list = userSlices();
  const autos = autoSlices(c.w, c.h, list.map((u) => u.rect));
  if (autos.length === 0) {
    toast("There are no auto slices to promote.", "info");
    return;
  }
  const base = fileBaseName();
  const added = autos.map((rect, i): UserSlice => ({ id: newSliceId(), name: defaultSliceName(base, list.length + i + 1), url: "", target: "", alt: "", rect }));
  const all = [...list, ...added];
  const names = uniqueNames(all.map((u) => u.name));
  attempt("Slice", (s) => writeSlices(s, all.map((u, i) => ({ ...u, name: names[i] }))));
}

/** Changes the user slices as one undo step named `label`: `next` gives the new list. */
function changeSlices(label: string, next: (list: readonly UserSlice[]) => UserSlice[]): void {
  const list = userSlices();
  attempt(label, (s: EditSession) => writeSlices(s, next(list)));
  sliceView.preview = null;
  appContextDraw();
}

/** Deletes the selected user slice as one undo step "Delete Slice". */
function deleteSelected(): void {
  const sel = sliceView.selectedId;
  if (!sel) {
    toast("Select a slice first.", "info");
    return;
  }
  const list = userSlices();
  if (!list.some((u) => u.id === sel)) return;
  attempt("Delete Slice", (s) => writeSlices(s, list.filter((u) => u.id !== sel)));
  sliceView.selectedId = null;
  appContextDraw();
}

/** The selected user slice, or null. */
function selectedSlice(): UserSlice | null {
  return userSlices().find((u) => u.id === sliceView.selectedId) ?? null;
}

/** Asks for the selected slice's options and sets them as one undo step "Slice Options". */
async function optionsDialog(): Promise<void> {
  const c = sliceCanvas();
  const sel = selectedSlice();
  if (!c || !sel) {
    toast("Select a slice first.", "info");
    return;
  }
  const field = (label: string, value: string | number, type = "text") => {
    const input = h("input", { cls: "menu-dialog-input", value: String(value), attrs: { type, "aria-label": label, spellcheck: "false" } });
    return { input, el: h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), input) };
  };
  const name = field("Name", sel.name);
  const url = field("URL", sel.url);
  const target = field("Target", sel.target);
  const alt = field("Alt Tag", sel.alt);
  const { rect } = sel;
  const { w, h: hh } = sizeOf(rect);
  const x = field("X", rect.x0, "number");
  const y = field("Y", rect.y0, "number");
  const wf = field("W", w, "number");
  const hf = field("H", hh, "number");
  const result = await showDialog<{ name: string; url: string; target: string; alt: string; rect: PxRect }>({
    title: "Slice Options",
    okLabel: "OK",
    body: [name.el, url.el, target.el, alt.el, x.el, y.el, wf.el, hf.el],
    check: () => {
      const nx = Math.round(Number(x.input.value));
      const ny = Math.round(Number(y.input.value));
      const nw = Math.round(Number(wf.input.value));
      const nh = Math.round(Number(hf.input.value));
      if (![nx, ny, nw, nh].every((v) => Number.isFinite(v))) return { error: "X, Y, W and H are numbers.", focus: x.input };
      if (nw < 1 || nh < 1) return { error: "A slice is at least one pixel wide and high.", focus: wf.input };
      const r = clampRect({ x0: nx, y0: ny, x1: nx + nw, y1: ny + nh }, c.w, c.h);
      return { value: { name: name.input.value.trim(), url: url.input.value.trim(), target: target.input.value.trim(), alt: alt.input.value.trim(), rect: r } };
    },
  });
  if (!result) return;
  const id = sel.id;
  changeSlices("Slice Options", (list) => list.map((u) => (u.id === id ? { ...u, ...result } : u)));
}

/** Asks how many parts and which way, then divides the selected slice as one undo step "Divide Slice". */
async function divideDialog(): Promise<void> {
  const sel = selectedSlice();
  if (!sel) {
    toast("Select a slice first.", "info");
    return;
  }
  const count = h("input", { cls: "menu-dialog-input", value: "2", attrs: { type: "number", min: "2", step: "1", "aria-label": "Divide into" } });
  const way = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select wide", attrs: { "aria-label": "Divide" } },
    h("option", { text: "Horizontally", attrs: { value: "horizontal" } }),
    h("option", { text: "Vertically", attrs: { value: "vertical" } }),
  );
  const result = await showDialog<{ n: number; horizontal: boolean }>({
    title: "Divide Slice",
    okLabel: "Divide",
    body: [
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Divide" }), way),
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Into" }), count, h("span", { cls: "menu-dialog-unit", text: "slices" })),
    ],
    check: () => {
      const n = Math.round(Number(count.value));
      if (!Number.isFinite(n) || n < 2) return { error: "Divide into at least two slices.", focus: count };
      return { value: { n, horizontal: way.value === "horizontal" } };
    },
  });
  if (!result) return;
  const pieces = divideRect(sel.rect, result.n, result.horizontal);
  if (!pieces) {
    toast("The slice is too small to divide that many ways.", "info");
    return;
  }
  const id = sel.id;
  const list = userSlices();
  const others = list.filter((u) => u.id !== id);
  const base = sel.name || fileBaseName();
  const made = pieces.map((rect, i): UserSlice => ({ id: newSliceId(), name: `${base}_${numberLabel(i + 1)}`, url: sel.url, target: sel.target, alt: sel.alt, rect }));
  const all = [...others, ...made];
  const names = uniqueNames(all.map((u) => u.name));
  attempt("Divide Slice", (s) => writeSlices(s, all.map((u, i) => ({ ...u, name: names[i] }))));
  sliceView.selectedId = made[0]?.id ?? null;
  appContextDraw();
}

/**
 * Slices From Guides: replaces the user slices with a grid cut along the Guides class's straight
 * horizontal and vertical lines on the active layer, as one undo step "Slice". Says so when there
 * are no guides.
 */
function sliceFromGuides(): void {
  const c = sliceCanvas();
  const doc = store.session?.doc;
  const layer = store.activeLayerId;
  if (!c || !doc || !layer) return;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const o of doc.objects(layer)) {
    if (o.className.toLowerCase() !== "guides" || !o.shape?.bbox) continue;
    const b = o.shape.bbox;
    if (b.y1 - b.y0 < 1e-6) ys.push(pixelOf(c, { x: 0, y: b.y0 }).y);
    else if (b.x1 - b.x0 < 1e-6) xs.push(pixelOf(c, { x: b.x0, y: 0 }).x);
  }
  if (xs.length + ys.length === 0) {
    toast("There are no guides to slice along: make a straight guide (Modify › Guides › Make Guide) first.", "info");
    return;
  }
  const grid = gridFromCuts(xs, ys, c.w, c.h);
  const base = fileBaseName();
  const made = grid.map((rect, i): UserSlice => ({ id: newSliceId(), name: defaultSliceName(base, i + 1), url: "", target: "", alt: "", rect }));
  const names = uniqueNames(made.map((u) => u.name));
  attempt("Slice", (s) => writeSlices(s, made.map((u, i) => ({ ...u, name: names[i] }))));
  sliceView.selectedId = null;
  appContextDraw();
}

/** Asks the app to draw again (the slices changed). */
function appContextDraw(): void {
  appContext()?.requestDraw();
}
