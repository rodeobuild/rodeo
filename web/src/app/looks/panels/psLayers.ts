// Photoshop's Layers panel (LookPanel "psLayers"): the objects on the active layer, top first, as
// Photoshop lists its layers. A pixel layer is an image object with a thumbnail, a group is a folder
// opened and shut with its triangle, and any other object shows as its kind. The eye hides an object
// (hiddenObjects.ts), a click selects it (Shift and Ctrl extend), a drag moves it up or down the
// stack in one undo step, and the blend mode, Opacity and Fill set the selected pictures' layer
// properties (raster/layerProps.ts). The footer adds an adjustment, a group, a pixel layer, or deletes
// the selection. It redraws when the drawing, the active layer, the selection or the hidden set change.

import type { ObjectInfo, VwxDocument } from "../../../core/index.ts";
import { attempt, deleteObjects, groupSelection, setSelection } from "../../commands.ts";
import { editInline, h } from "../../dom.ts";
import { changeHidden, hiddenObjects, onHiddenChange } from "../../hiddenObjects.ts";
import { isLockedObject, lockedObjects, onLockedChange, setObjectsLocked } from "../../lockedObjects.ts";
import { menuButton, type Row } from "../../menu.ts";
import { bitmapMenuRows } from "../../raster/menu.ts";
import { BLEND_MODES, type BlendMode } from "../../raster/blend.ts";
import { layerPropsOf, PLAIN, setLayerProps, type LayerProps } from "../../raster/layerProps.ts";
import { isImage, layerImages, newPixelLayer, readRaster } from "../../raster/pixels.ts";

/** Whether an object is a pixel layer (an image object with a picture). A plain boolean, so callers keep the object's type. */
function isPicture(o: ObjectInfo): boolean {
  return isImage(o);
}
import { store } from "../../state.ts";
import { toast } from "../../toast.ts";
import "./psLayers.css";

/** The largest side of a layer's thumbnail, in pixels (shown at 40 by 30). */
const THUMB = 80;

/** Which objects the Kind drop-down lists. */
type Kind = "all" | "pixel" | "group" | "other";

/** One row of the list: an object and how deep it sits in its groups. */
interface Entry {
  readonly obj: ObjectInfo;
  readonly depth: number;
}

/** A thumbnail kept for one image object, with the shape it was made from. */
interface Thumb {
  readonly shape: object;
  readonly canvas: HTMLCanvasElement;
}

const thumbs = new Map<string, Thumb>();
const loading = new Set<string>();

/** Icons drawn for this panel (16px line art, stroke currentColor). */
function icon(body: string): string {
  return `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

const ICON = {
  eye: icon('<path d="M1.5 8c1.6-2.7 3.7-4.2 6.5-4.2S12.9 5.3 14.5 8c-1.6 2.7-3.7 4.2-6.5 4.2S3.1 10.7 1.5 8z"/><circle cx="8" cy="8" r="2"/>'),
  eyeOff: icon('<path d="M1.5 8c1.6-2.7 3.7-4.2 6.5-4.2S12.9 5.3 14.5 8c-1.6 2.7-3.7 4.2-6.5 4.2S3.1 10.7 1.5 8z" opacity=".45"/><circle cx="8" cy="8" r="2" opacity=".45"/><path d="M2.5 13.5l11-11"/>'),
  caretDown: icon('<path d="M4 6l4 4 4-4"/>'),
  caretRight: icon('<path d="M6 4l4 4-4 4"/>'),
  folder: icon('<path d="M1.8 4.2h4.1l1.4 1.5h6.9v6.6H1.8z"/>'),
  other: icon('<circle cx="8" cy="8" r="4.6" stroke-dasharray="2 1.6"/>'),
  adjust: icon('<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor"/>'),
  newGroup: icon('<path d="M1.8 4.2h4.1l1.4 1.5h6.9v6.6H1.8z"/><path d="M8 7.2v3.4M6.3 8.9h3.4"/>'),
  newLayer: icon('<path d="M3.5 1.8h5.4l3.6 3.6v3.1"/><path d="M3.5 1.8v12.4h4.6"/><path d="M11.5 10.5v4.5M9.25 12.75h4.5"/>'),
  padlock: icon('<rect x="3.2" y="7.2" width="9.6" height="6.6" rx="1.2"/><path d="M5.3 7.2V5.2a2.7 2.7 0 0 1 5.4 0v2"/>'),
  padlockOpen: icon('<rect x="3.2" y="7.2" width="9.6" height="6.6" rx="1.2"/><path d="M5.3 7.2V5.2a2.7 2.7 0 0 1 5.2-1"/>'),
  trash: icon('<path d="M2.5 4.5h11M6.25 4.5V2.8h3.5v1.7M4 4.5l.7 9h6.6l.7-9"/>'),
};

/** Mounts the Layers panel in `holder`; returns the call that takes it down. */
export function mountPsLayers(holder: HTMLElement): () => void {
  holder.replaceChildren();
  const panel = new LayersPanel();
  holder.append(panel.root);
  let alive = true;
  let queued = false;
  // one redraw per burst of changes (a drag redraws at its end, see LayersPanel.dragging)
  const schedule = (): void => {
    if (queued || !alive) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (alive) panel.redraw();
    });
  };
  const stop = store.on(["session", "layer", "selection", "display", "class", "file"], schedule);
  // onHiddenChange has no way to stop, so the call above checks `alive` and does nothing after unmount
  onHiddenChange(schedule);
  onLockedChange(schedule);
  activePanelRedraw = schedule;
  schedule();
  return () => {
    alive = false;
    stop();
    if (activePanelRedraw === schedule) activePanelRedraw = null;
    holder.replaceChildren();
  };
}

/** The panel's state and its drawing. */
class LayersPanel {
  readonly root: HTMLElement;
  private kind: Kind = "all";
  private readonly expanded = new Set<string>();
  private anchor: string | null = null;
  private dragging = false;
  private visible: Entry[] = [];
  private revision = {};
  private readonly kindSel: HTMLSelectElement;
  private readonly blendSel: HTMLSelectElement;
  private readonly opacity: HTMLInputElement;
  private readonly fill: HTMLInputElement;
  private readonly list: HTMLElement;
  private readonly foot: HTMLElement;
  private readonly controls: HTMLElement;
  private readonly lockBtn: HTMLButtonElement;

  constructor() {
    this.kindSel = h("select", { cls: "ps-lay-select", attrs: { "aria-label": "Kind" } },
      h("option", { text: "All", attrs: { value: "all" } }),
      h("option", { text: "Pixel", attrs: { value: "pixel" } }),
      h("option", { text: "Group", attrs: { value: "group" } }),
      h("option", { text: "Other", attrs: { value: "other" } }),
    );
    this.kindSel.addEventListener("change", () => {
      this.kind = this.kindSel.value as Kind;
      this.redraw();
    });
    this.blendSel = h("select", { cls: "ps-lay-select ps-lay-blend", attrs: { "aria-label": "Blend Mode" } });
    let group = 0;
    for (const b of BLEND_MODES) {
      if (b.group !== group) {
        group = b.group;
        this.blendSel.append(h("option", { text: "──────────", attrs: { disabled: "", value: "" } }));
      }
      this.blendSel.append(h("option", { text: b.label, attrs: { value: b.id } }));
    }
    this.blendSel.addEventListener("change", () => this.setProps({ blend: this.blendSel.value as BlendMode }, "Blend Mode"));
    this.opacity = h("input", { cls: "ps-lay-num", attrs: { type: "text", inputmode: "decimal", "aria-label": "Opacity" } });
    this.fill = h("input", { cls: "ps-lay-num", attrs: { type: "text", inputmode: "decimal", "aria-label": "Fill" } });
    this.bindNumber(this.opacity, "Opacity", "opacity");
    this.bindNumber(this.fill, "Fill", "fill");

    this.lockBtn = h("button", { cls: "ps-lay-btn ps-lay-lockbtn", attrs: { type: "button", title: "Lock", "aria-label": "Lock" } });
    this.lockBtn.addEventListener("click", () => this.toggleLock());
    this.list = h("div", { cls: "ps-lay-list", attrs: { role: "listbox", "aria-label": "Layers" } });
    this.list.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    this.foot = this.buildFoot();
    // Photoshop's three rows: the Kind filter; the blend mode and Opacity; Lock and Fill
    this.controls = h("div", { cls: "ps-lay-top" },
      h("div", { cls: "ps-lay-row" }, this.kindSel),
      h("div", { cls: "ps-lay-row" }, this.blendSel, this.labelled("Opacity", this.opacity)),
      h("div", { cls: "ps-lay-row ps-lay-row-lock" },
        h("span", { cls: "ps-lay-lockrow" }, h("span", { cls: "ps-lay-name", text: "Lock:" }), this.lockBtn),
        this.labelled("Fill", this.fill),
      ),
    );
    this.root = h("div", { cls: "ps-lay", attrs: { "data-i18n-sense": "Bitmap" } }, this.controls, this.list, this.foot);
  }

  /** A field with its name in front of it. */
  private labelled(text: string, field: HTMLElement): HTMLElement {
    return h("label", { cls: "ps-lay-field" }, h("span", { cls: "ps-lay-name", text }), field, h("span", { cls: "ps-lay-pct", text: "%" }));
  }

  /** The footer's four buttons: an adjustment (a menu), a group, a pixel layer, delete. */
  private buildFoot(): HTMLElement {
    const adjust = h("button", { cls: "ps-lay-btn", html: ICON.adjust, attrs: { title: "New Adjustment Layer", "aria-label": "New Adjustment Layer", type: "button" } });
    menuButton(adjust, () => adjustRows());
    const group = h("button", { cls: "ps-lay-btn", html: ICON.newGroup, attrs: { title: "New Group", "aria-label": "New Group", type: "button" } });
    group.addEventListener("click", () => groupSelection());
    const layer = h("button", { cls: "ps-lay-btn", html: ICON.newLayer, attrs: { title: "New Layer", "aria-label": "New Layer", type: "button" } });
    layer.addEventListener("click", () => void newPixelLayer());
    const del = h("button", { cls: "ps-lay-btn", html: ICON.trash, attrs: { title: "Delete Layer", "aria-label": "Delete Layer", type: "button" } });
    del.addEventListener("click", () => {
      const ids = [...store.selection];
      if (ids.length) deleteObjects(ids);
    });
    this.footButtons = { group, del };
    return h("div", { cls: "ps-lay-foot" }, adjust, group, layer, del);
  }

  private footButtons: { group: HTMLButtonElement; del: HTMLButtonElement } | null = null;

  /** Redraws the controls and the list from the drawing's state. */
  redraw(): void {
    if (this.dragging) return;
    this.revision = {};
    const doc = store.session?.doc ?? null;
    this.visible = doc ? entriesOf(doc, this.kind, this.expanded) : [];
    // the bottom picture of the layer is the Background when it has no name (display only)
    const bottomId = layerImages()[0]?.id ?? null;
    this.list.replaceChildren(...this.visible.map((e) => this.row(e, doc, bottomId)));
    const imgs = selectedImages();
    const first = imgs[0];
    const props: LayerProps = doc && first ? layerPropsOf(doc, first, this.revision) : PLAIN;
    this.blendSel.value = props.blend;
    this.blendSel.disabled = imgs.length === 0;
    this.opacity.disabled = imgs.length === 0;
    this.fill.disabled = imgs.length === 0;
    if (document.activeElement !== this.opacity) this.opacity.value = String(Math.round(props.opacity));
    if (document.activeElement !== this.fill) this.fill.value = String(Math.round(props.fill));
    // the lock-all button locks the selection, or unlocks it when all of it is locked already
    const selected = [...store.selection];
    const allLocked = selected.length > 0 && selected.every((id) => lockedObjects().has(id));
    this.lockBtn.innerHTML = allLocked ? ICON.padlock : ICON.padlockOpen;
    this.lockBtn.disabled = selected.length === 0;
    this.lockBtn.classList.toggle("is-on", allLocked);
    if (this.footButtons) {
      this.footButtons.group.disabled = store.selection.size < 2;
      this.footButtons.del.disabled = store.selection.size === 0;
    }
  }

  /** One row: eye, thumbnail or folder, name. Groups get a triangle first. */
  private row(e: Entry, doc: VwxDocument | null, bottomId: string | null): HTMLElement {
    const obj = e.obj;
    const isGroup = obj.kind === "group";
    const hidden = hiddenObjects().has(obj.id);
    const selected = store.selection.has(obj.id);
    const eye = h("button", { cls: "ps-lay-eye", html: hidden ? ICON.eyeOff : ICON.eye, attrs: { type: "button", title: hidden ? "Show" : "Hide", "aria-label": hidden ? "Show" : "Hide", "data-eye": obj.id } });
    eye.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (hidden) changeHidden([], [obj.id]);
      else changeHidden([obj.id], []);
    });
    const twist = isGroup
      ? h("button", { cls: "ps-lay-twist", html: this.expanded.has(obj.id) ? ICON.caretDown : ICON.caretRight, attrs: { type: "button", title: "Open", "aria-label": "Open" } })
      : h("span", { cls: "ps-lay-twist-gap" });
    twist.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (this.expanded.has(obj.id)) this.expanded.delete(obj.id);
      else this.expanded.add(obj.id);
      this.redraw();
    });
    const name = h("span", { cls: "ps-lay-label", text: displayName(obj, obj.id === bottomId) });
    const locked = isLockedObject(doc, obj);
    name.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      this.rename(obj, name);
    });
    return h(
      "div",
      { cls: `ps-lay-item${selected ? " is-sel" : ""}${hidden ? " is-hidden" : ""}`, attrs: { role: "option", "aria-selected": String(selected), "data-id": obj.id, "data-depth": String(e.depth) } },
      h("span", { cls: "ps-lay-indent", attrs: { style: `width:${e.depth * 14}px` } }),
      twist,
      eye,
      thumbOf(obj, doc),
      name,
      locked ? h("span", { cls: "ps-lay-padlock", html: ICON.padlock, attrs: { title: "Locked" } }) : null,
    );
  }

  /** Locks the selected objects, or unlocks them when they are all locked (Edit › Lock Selection's state). */
  private toggleLock(): void {
    const ids = [...store.selection];
    if (!ids.length) return;
    const allLocked = ids.every((id) => lockedObjects().has(id));
    setObjectsLocked(ids, !allLocked);
    this.redraw();
  }

  /** Renames an object in place; a name another object in the drawing has is refused, and the old name stays. */
  private rename(obj: ObjectInfo, host: HTMLElement): void {
    editInline(host, [obj.name ?? ""], (values) => {
      this.redraw();
      if (!values) return;
      const next = values[0]?.trim() ?? "";
      if (next === (obj.name ?? "")) return;
      if (!next) return;
      if (nameInUse(next, obj.id)) {
        toast(`"${next}" is already used in this drawing`, "info");
        return;
      }
      attempt("Rename Layer", (s) => s.setObjectName(obj.id, next));
    });
  }

  /** Selection by click, Shift (a range) and Ctrl or Cmd (toggle); then drags that reorder. */
  private onPointerDown(e: PointerEvent): void {
    const target = e.target as HTMLElement;
    if (target.closest(".ps-lay-eye, .ps-lay-twist, .ps-lay-label input")) return;
    const item = target.closest<HTMLElement>(".ps-lay-item");
    if (!item || e.button !== 0) return;
    const id = item.dataset.id ?? "";
    if (!id) return;
    const additive = e.ctrlKey || e.metaKey;
    if (e.shiftKey && this.anchor) {
      const a = this.visible.findIndex((v) => v.obj.id === this.anchor);
      const b = this.visible.findIndex((v) => v.obj.id === id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSelection(this.visible.slice(lo, hi + 1).map((v) => v.obj.id));
      }
    } else if (additive) {
      const next = new Set(store.selection);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelection(next);
      this.anchor = id;
    } else {
      if (!store.selection.has(id)) setSelection([id]);
      this.anchor = id;
    }
    this.startDrag(e, id, item);
  }

  /** A drag from one row to another among its siblings: the moved one goes where the pointer lets go. */
  private startDrag(down: PointerEvent, id: string, item: HTMLElement): void {
    const doc = store.session?.doc;
    const me = doc?.object(id);
    if (!doc || !me) return;
    const startY = down.clientY;
    let moved = false;
    const mark = h("div", { cls: "ps-lay-drop" });
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.abs(ev.clientY - startY) < 4) return;
      moved = true;
      this.dragging = true;
      item.classList.add("is-drag");
      const over = this.siblingAt(ev.clientY, me.parentId, id);
      if (over) {
        const r = over.getBoundingClientRect();
        mark.style.top = `${ev.clientY < r.top + r.height / 2 ? r.top : r.bottom}px`;
        mark.style.left = `${r.left}px`;
        mark.style.width = `${r.width}px`;
        if (!mark.isConnected) document.body.append(mark);
      } else if (mark.isConnected) mark.remove();
    };
    const up = (ev: PointerEvent): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      mark.remove();
      item.classList.remove("is-drag");
      this.dragging = false;
      if (!moved) return;
      const over = this.siblingAt(ev.clientY, me.parentId, id);
      if (over) this.reorder(id, over.dataset.id ?? "", ev.clientY < over.getBoundingClientRect().top + over.getBoundingClientRect().height / 2);
      this.redraw();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  /** The row of a sibling (same group) under the pointer, not the dragged one. */
  private siblingAt(y: number, parentId: string | null, self: string): HTMLElement | null {
    const doc = store.session?.doc;
    for (const el of this.list.querySelectorAll<HTMLElement>(".ps-lay-item")) {
      const sid = el.dataset.id ?? "";
      if (sid === self) continue;
      const o = doc?.object(sid);
      if (!o || o.parentId !== parentId) continue;
      const r = el.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) return el;
    }
    return null;
  }

  /** Moves object `id` to just above (before = true) or below `beside`, one step at a time, as one undo step. */
  private reorder(id: string, beside: string, above: boolean): void {
    const doc = store.session?.doc;
    const me = doc?.object(id);
    const other = doc?.object(beside);
    if (!doc || !me || !other) return;
    const siblings = doc.objects(me.layerId).filter((o) => o.parentId === me.parentId).reverse(); // top first
    const from = siblings.findIndex((o) => o.id === id);
    let to = siblings.findIndex((o) => o.id === beside);
    if (from < 0 || to < 0) return;
    // "above" means before in the top-first list; landing where the dragged row leaves a gap
    if (!above) to += 1;
    if (from < to) to -= 1;
    if (to === from) return;
    const steps = Math.abs(to - from);
    const dir = to < from ? "forward" : "backward"; // forward moves toward the top of the stack
    attempt("Move Layer", (s) =>
      s.batch(() => {
        for (let i = 0; i < steps; i++) s.arrangeObjects([id], dir);
      }),
    );
  }

  /** Opacity or Fill typed in a field, or scrubbed by its label. */
  private bindNumber(field: HTMLInputElement, label: string, key: "opacity" | "fill"): void {
    field.addEventListener("change", () => {
      const v = Number.parseFloat(field.value);
      if (!Number.isFinite(v)) return this.redraw();
      this.setProps({ [key]: clamp(v) } as Partial<LayerProps>, label);
    });
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") field.blur();
    });
    const lab = field.parentElement?.querySelector<HTMLElement>(".ps-lay-name");
    if (!lab) return;
    lab.classList.add("ps-lay-scrub");
    lab.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = e.clientX;
      const base = Number.parseFloat(field.value) || 0;
      const depth = store.session?.undoDepth ?? 0;
      let last = base;
      const move = (ev: PointerEvent): void => {
        const v = clamp(Math.round(base + (ev.clientX - start) / 2));
        if (v === last) return;
        last = v;
        field.value = String(v);
        this.setProps({ [key]: v } as Partial<LayerProps>, label, false);
      };
      const up = (): void => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        // a scrub is one undo step: the steps it made are joined
        attempt(label, (s) => s.joinSince(depth));
        this.redraw();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** Sets blend, opacity or fill on the selected pictures, as one undo step unless `own` is false (a scrub joins them). */
  private setProps(change: Partial<LayerProps>, label: string, own = true): void {
    const ids = selectedImages().map((o) => o.id);
    if (!ids.length) return;
    attempt(label, (s) => {
      setLayerProps(s, ids, change);
    });
    if (own) this.redraw();
  }

  /** Empties the list so nothing keeps the drawing's objects after the panel is taken down. */
  dispose(): void {
    this.list.replaceChildren();
  }
}

/** Clamps a percentage to 0–100. */
function clamp(v: number): number {
  return Math.min(100, Math.max(0, Math.round(v)));
}

/** The name an object shows: its own, or when it has none, Background for the bottom picture, else Layer, Group or its type. */
function displayName(obj: ObjectInfo, bottom: boolean): string {
  if (obj.name) return obj.name;
  if (obj.kind === "group") return "Group";
  if (isPicture(obj)) return bottom ? "Background" : "Layer";
  return obj.typeName || "Object";
}

/** True when another object in the drawing already has `name`. */
function nameInUse(name: string, self: string): boolean {
  const doc = store.session?.doc;
  if (!doc) return false;
  for (const l of doc.layers()) {
    for (const o of doc.objects(l.id)) if (o.id !== self && (o.name ?? "") === name) return true;
  }
  return false;
}

/** The selected objects that are pictures (pixel layers). */
function selectedImages(): ObjectInfo[] {
  const doc = store.session?.doc;
  if (!doc) return [];
  return [...store.selection].map((id) => doc.object(id)).filter((o): o is ObjectInfo => isImage(o));
}

/** The rows to show: the active layer's objects, top first, groups opened as their triangle says; or, with a Kind, the matching objects flat. */
function entriesOf(doc: VwxDocument, kind: Kind, expanded: ReadonlySet<string>): Entry[] {
  const layer = store.activeLayerId;
  if (!layer) return [];
  const all = doc.objects(layer);
  const matches = (o: ObjectInfo): boolean =>
    kind === "all" || (kind === "pixel" && isPicture(o)) || (kind === "group" && o.kind === "group") || (kind === "other" && !isPicture(o) && o.kind !== "group");
  if (kind !== "all") return all.filter(matches).reverse().map((obj) => ({ obj, depth: 0 }));
  const out: Entry[] = [];
  const walk = (parent: string | null, depth: number): void => {
    const level = all.filter((o) => o.parentId === parent).reverse();
    for (const obj of level) {
      out.push({ obj, depth });
      if (obj.kind === "group" && expanded.has(obj.id)) walk(obj.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** The thumbnail for an object: a folder for a group, a small picture for an image, a dashed ring for the rest. */
function thumbOf(obj: ObjectInfo, doc: VwxDocument | null): HTMLElement {
  if (obj.kind === "group") return h("span", { cls: "ps-lay-thumb is-folder", html: ICON.folder });
  if (!isPicture(obj) || !doc) return h("span", { cls: "ps-lay-thumb is-other", html: ICON.other });
  const hit = thumbs.get(obj.id);
  if (hit && hit.shape === obj.shape) {
    const copy = document.createElement("canvas");
    copy.width = hit.canvas.width;
    copy.height = hit.canvas.height;
    copy.className = "ps-lay-thumb";
    copy.getContext("2d")?.drawImage(hit.canvas, 0, 0);
    return copy;
  }
  if (!loading.has(obj.id)) {
    loading.add(obj.id);
    void loadThumb(obj).finally(() => loading.delete(obj.id));
  }
  return h("span", { cls: "ps-lay-thumb is-empty" });
}

/** Decodes an image object and keeps a small copy of it, then asks the panel to redraw. */
async function loadThumb(obj: ObjectInfo): Promise<void> {
  const shape = obj.shape;
  if (!shape) return;
  try {
    const r = await readRaster(obj);
    const scale = Math.min(1, THUMB / Math.max(r.width, r.height));
    const w = Math.max(1, Math.round(r.width * scale));
    const hgt = Math.max(1, Math.round(r.height * scale));
    const src = document.createElement("canvas");
    src.width = r.width;
    src.height = r.height;
    src.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = hgt;
    canvas.className = "ps-lay-thumb";
    canvas.getContext("2d")?.drawImage(src, 0, 0, r.width, r.height, 0, 0, w, hgt);
    thumbs.set(obj.id, { shape, canvas });
    activePanelRedraw?.();
  } catch {
    // no picture to show: the row keeps its empty thumbnail
  }
}

/** The redraw of the mounted panel, when one is up (thumbnails arrive after the drawing). */
let activePanelRedraw: (() => void) | null = null;

/** The Adjustments rows (Modify › Bitmap › Adjustments), the menu of the footer's adjustment button. */
function adjustRows(): Row[] {
  const all = bitmapMenuRows();
  const adj = all.find((r): r is Extract<Row, { label: string }> => r !== "-" && r.label === "Adjustments");
  const items = adj?.items;
  if (!items) return [];
  return [...(typeof items === "function" ? items() : items)];
}
