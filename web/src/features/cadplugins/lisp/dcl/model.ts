// The live state of one open dialog: every tile by key with its value, enabled state, list, image and
// action. No DOM and no interpreter here: the LISP functions (builtins/dcl.ts) change this state and
// read it, the view (render.ts in the page, a fake in the checks) draws it and reports the user's
// actions back as events, and an ActionRunner evaluates the action strings. Button rules (accept,
// cancel, Enter, Esc) are here, so they are the same in the page and in a check.

import type { Val } from "../types.ts";
import { valueFlag, valueText, type DclValue, type Tile } from "./parser.ts";

declare module "../host.ts" {
  interface LispUi {
    /** The page's view of a dialog, or a stand-in for a check. Without it start_dialog cannot show anything. */
    dialogView?: () => DialogView;
  }
}

/** One character cell, in pixels, for dimx_tile and dimy_tile and for drawing images (assumed sizes: the public text gives none). */
export const DCL_CELL_W = 8;
export const DCL_CELL_H = 16;

/** What changed in a tile, so the view can draw it again: its value, enabled state, focus, selection of its text, highlight, list, or image. */
export type TileChange = "value" | "enabled" | "focus" | "select" | "highlight" | "list" | "image";

/** What the view reports when the user does something. `reason` as AutoCAD counts it: 1 a click or Enter, 2 focus left, 3 a list double-click, 4 an image click. */
export interface DialogEvent {
  readonly key: string;
  readonly value: string;
  readonly reason: number;
  readonly x?: number;
  readonly y?: number;
}

/** A drawing on an image tile, in pixels from its top left, with an AutoCAD colour index. */
export type ImageOp =
  | { readonly kind: "line"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly color: number }
  | { readonly kind: "fill"; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly color: number };

/** One tile as the dialog holds it now. */
export interface TileState {
  readonly type: string;
  /** "" when the tile has no key */
  readonly key: string;
  readonly attrs: ReadonlyMap<string, DclValue>;
  readonly parent: TileState | undefined;
  readonly children: TileState[];
  /** the value: text, "1"/"0" for radio buttons and toggles, the key of the chosen button for a radio cluster, a selected index for lists */
  value: string;
  enabled: boolean;
  highlight: boolean;
  /** the items of a list_box or popup_list */
  list: string[] | undefined;
  /** the action string from action_tile (undefined when none was set; "" clears it) */
  action: string | undefined;
  /** client_data_tile's data */
  clientData: Val;
  /** the image's drawing, once start_image has run */
  image: ImageOp[] | undefined;
  readonly line: number;
}

/** The variables an action sees while it runs. */
export interface ActionVars {
  readonly value: string;
  readonly key: string;
  readonly reason: number;
  readonly data: Val;
  readonly x?: number;
  readonly y?: number;
}

/** Evaluates an action string with the variables set. The builtins give one that uses the interpreter. */
export interface ActionRunner {
  run(action: string, vars: ActionVars): Promise<void>;
}

/**
 * The view of a dialog: the page draws it, a check records it. The model calls `open` once, `update`
 * when a tile changed from LISP, and `close` when the dialog finishes. The view reports the user's
 * actions with `model.event`, `model.cancel` (Esc or closing the window) and `model.enter` (Enter in
 * a control that does not take it).
 */
export interface DialogView {
  open(model: DialogModel): void;
  update(model: DialogModel, tile: TileState, what: TileChange): void;
  close(model: DialogModel): void;
}

export interface DialogOptions {
  /** new_dialog's default action: run for a tile that has no action of its own */
  readonly defaultAction?: string;
  /** new_dialog's screen point, in pixels (-1 when none was given) */
  readonly x?: number;
  readonly y?: number;
}

const RADIO_CLUSTERS: ReadonlySet<string> = new Set(["radio_row", "radio_column", "boxed_radio_row", "boxed_radio_column"]);
const LIST_TYPES: ReadonlySet<string> = new Set(["list_box", "popup_list"]);

function textOf(v: DclValue | undefined): string | undefined {
  return v === undefined ? undefined : valueText(v);
}

function numberOf(attrs: ReadonlyMap<string, DclValue>, name: string): number {
  const v = attrs.get(name);
  return v?.kind === "number" ? v.value : 0;
}

function initialValue(type: string, attrs: ReadonlyMap<string, DclValue>): string {
  const v = textOf(attrs.get("value"));
  if (type === "radio_button" || type === "toggle") return v === "1" ? "1" : "0";
  if (v !== undefined) return v;
  if (type === "text" || type === "text_part") return textOf(attrs.get("label")) ?? "";
  if (type === "popup_list") return "0";
  if (type === "slider") return String(numberOf(attrs, "min_value"));
  return "";
}

function listItems(text: string | undefined): string[] {
  if (text === undefined || text === "") return [];
  return text.split("\n");
}

function build(t: Tile, parent: TileState | undefined, out: TileState[]): TileState {
  const keyText = textOf(t.attrs.get("key")) ?? "";
  const enabledAttr = t.attrs.get("is_enabled");
  const s: TileState = {
    type: t.type,
    key: keyText,
    attrs: t.attrs,
    parent,
    children: [],
    value: initialValue(t.type, t.attrs),
    enabled: enabledAttr === undefined ? true : valueFlag(enabledAttr),
    highlight: false,
    list: LIST_TYPES.has(t.type) ? listItems(textOf(t.attrs.get("list"))) : undefined,
    action: undefined,
    clientData: null,
    image: undefined,
    line: t.line,
  };
  out.push(s);
  for (const c of t.children) s.children.push(build(c, s, out));
  return s;
}

function clusterOf(t: TileState): TileState | undefined {
  for (let p = t.parent; p !== undefined; p = p.parent) if (RADIO_CLUSTERS.has(p.type)) return p;
  return undefined;
}

function descendants(t: TileState, type: string, out: TileState[] = []): TileState[] {
  for (const c of t.children) {
    if (c.type === type) out.push(c);
    descendants(c, type, out);
  }
  return out;
}

/** One open dialog (from new_dialog until it finishes). */
export class DialogModel {
  readonly name: string;
  /** every tile in the dialog, the dialog first and then each tile before its children */
  readonly all: TileState[] = [];
  readonly root: TileState;
  /** screen position in pixels, as new_dialog gave it (-1 -1 when it gave none) */
  readonly x: number;
  readonly y: number;
  finished = false;
  status = 0;

  private readonly byKey = new Map<string, TileState>();
  private readonly defaultAction: string | undefined;
  private readonly runner: ActionRunner;
  private view: DialogView | undefined;
  private resolve: ((status: number) => void) | undefined;
  private pending: { tile: TileState; op: number; index: number; items: string[] } | undefined;
  private openImage: TileState | undefined;

  constructor(name: string, tile: Tile, runner: ActionRunner, opts: DialogOptions = {}) {
    this.name = name;
    this.runner = runner;
    this.defaultAction = opts.defaultAction;
    this.x = opts.x ?? -1;
    this.y = opts.y ?? -1;
    this.root = build(tile, undefined, this.all);
    for (const t of this.all) if (t.key !== "" && !this.byKey.has(t.key)) this.byKey.set(t.key, t);
    // Radio buttons written as chosen: the last one written "1" in each cluster wins.
    for (const t of this.all) if (t.type === "radio_button" && t.value === "1") this.setRadio(t, true, new Set());
  }

  /** The tile with this key, or undefined. */
  tile(key: string): TileState | undefined {
    return this.byKey.get(key);
  }

  /** Shows the dialog through `view`; the promise resolves with the status when it finishes. */
  start(view: DialogView): Promise<number> {
    if (this.finished) return Promise.resolve(this.status);
    this.view = view;
    const done = new Promise<number>((resolve) => {
      this.resolve = resolve;
    });
    view.open(this);
    return done;
  }

  /** Ends the dialog with `status`: the view closes and start resolves. Only the first call counts. */
  finish(status: number): void {
    if (this.finished) return;
    this.finished = true;
    this.status = status;
    this.view?.close(this);
    this.resolve?.(status);
  }

  // ---- the view reports the user ----

  /** The user changed or pressed a control. The control's action runs; a button with key accept (or is_default) with no action ends the dialog with 1, cancel (or is_cancel) with 0. */
  async event(ev: DialogEvent): Promise<void> {
    if (this.finished) return;
    const t = this.byKey.get(ev.key);
    if (t === undefined) return;
    this.store(t, ev.value, false);
    await this.fire(t, ev.reason, ev.x, ev.y);
    if (t.type === "edit_box" && ev.reason === 1 && valueFlag(t.attrs.get("allow_accept"))) await this.pressDefault();
  }

  /** Esc, or the window closed: the cancel button's action if it has one, else the dialog ends with 0. */
  async cancel(): Promise<void> {
    if (this.finished) return;
    const c = this.all.find((t) => t.type === "button" && (t.key === "cancel" || valueFlag(t.attrs.get("is_cancel"))));
    if (c !== undefined && this.ownAction(c) !== undefined) {
      await this.fire(c, 1);
      return;
    }
    this.finish(0);
  }

  /** Enter in a control that does not take it: presses the default button. */
  async enter(): Promise<void> {
    await this.pressDefault();
  }

  // ---- LISP functions read and change the state ----

  /** set_tile: the value, as the view should show it. Returns false when there is no such tile. */
  set(key: string, value: string): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) return false;
    this.store(t, value, true);
    return true;
  }

  /** get_tile: the value, or undefined when there is no such tile. */
  get(key: string): string | undefined {
    return this.byKey.get(key)?.value;
  }

  /** action_tile: the action for a tile ("" clears it). */
  setAction(key: string, action: string): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) return false;
    t.action = action;
    return true;
  }

  /** get_attr: an attribute as the file wrote it, or undefined. */
  attr(key: string, name: string): string | undefined {
    const t = this.byKey.get(key);
    return t === undefined ? undefined : textOf(t.attrs.get(name));
  }

  /** mode_tile 0 and 1: enables or disables a tile. */
  setEnabled(key: string, enabled: boolean): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) return false;
    t.enabled = enabled;
    this.notify(t, "enabled");
    return true;
  }

  /** mode_tile 2, 3 and 4: focus, select the text, or flip a tile's highlight. */
  show(key: string, what: "focus" | "select" | "highlight"): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) return false;
    if (what === "highlight") {
      t.highlight = !t.highlight;
      this.notify(t, "highlight");
    } else {
      this.notify(t, what);
    }
    return true;
  }

  /** dimx_tile and dimy_tile: the tile's size in pixels, from its width and height in character cells. */
  size(key: string): [number, number] | undefined {
    const t = this.byKey.get(key);
    if (t === undefined) return undefined;
    return [Math.round(numberOf(t.attrs, "width") * DCL_CELL_W), Math.round(numberOf(t.attrs, "height") * DCL_CELL_H)];
  }

  /** client_data_tile: keeps data for a tile; action code sees it as $data. */
  setData(key: string, data: Val): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) return false;
    t.clientData = data;
    return true;
  }

  /** start_list: operation 3 (new, the default) empties the list; 2 appends to it; 1 changes the item at `index`. The items come in with addList and are kept by endList. */
  beginList(key: string, op: number, index: number | undefined): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) {
      this.pending = undefined;
      return false;
    }
    this.pending = { tile: t, op, index: index ?? 0, items: op === 3 ? [] : [...(t.list ?? [])] };
    return true;
  }

  addList(item: string): boolean {
    const p = this.pending;
    if (p === undefined) return false;
    if (p.op === 1 && p.index < p.items.length) {
      p.items[p.index] = item;
      p.index++;
    } else {
      p.items.push(item);
    }
    return true;
  }

  endList(): boolean {
    const p = this.pending;
    if (p === undefined) return false;
    this.pending = undefined;
    p.tile.list = p.items;
    this.notify(p.tile, "list");
    return true;
  }

  /** start_image: clears the image tile and makes it the one drawing goes to. */
  beginImage(key: string): boolean {
    const t = this.byKey.get(key);
    if (t === undefined) return false;
    t.image = [];
    this.openImage = t;
    return true;
  }

  /** vector_image and fill_image: a drawing on the open image. False when no image is open. */
  drawImage(op: ImageOp): boolean {
    const t = this.openImage;
    if (t === undefined) return false;
    (t.image ??= []).push(op);
    return true;
  }

  /** Is an image open for drawing (between start_image and end_image). */
  imageOpen(): boolean {
    return this.openImage !== undefined;
  }

  /** end_image: the image is shown. */
  endImage(): boolean {
    const t = this.openImage;
    if (t === undefined) return false;
    this.openImage = undefined;
    this.notify(t, "image");
    return true;
  }

  // ---- inside ----

  private notify(t: TileState, what: TileChange): void {
    this.view?.update(this, t, what);
  }

  private ownAction(t: TileState): string | undefined {
    const a = t.action !== undefined ? t.action : textOf(t.attrs.get("action"));
    return a === undefined || a === "" ? undefined : a;
  }

  /** Sets a value; a radio button also clears its cluster's other buttons and names the chosen key. */
  private store(t: TileState, value: string, notifyOrigin: boolean): void {
    const changed = new Set<TileState>();
    if (t.type === "radio_button") this.setRadio(t, value === "1", changed);
    else {
      t.value = value;
      changed.add(t);
    }
    for (const c of changed) if (notifyOrigin || c !== t) this.notify(c, "value");
  }

  private setRadio(t: TileState, selected: boolean, changed: Set<TileState>): void {
    const cluster = clusterOf(t);
    if (selected) {
      if (cluster !== undefined) {
        for (const r of descendants(cluster, "radio_button")) {
          if (r !== t && r.value === "1") {
            r.value = "0";
            changed.add(r);
          }
        }
        cluster.value = t.key;
        changed.add(cluster);
      }
      t.value = "1";
    } else {
      t.value = "0";
      if (cluster !== undefined && cluster.value === t.key) {
        cluster.value = "";
        changed.add(cluster);
      }
    }
    changed.add(t);
  }

  /** The action runs; with none, a button decides: accept (or is_default) ends with 1, cancel (or is_cancel) with 0; any other tile falls back to new_dialog's default action. */
  private async fire(t: TileState, reason: number, x?: number, y?: number): Promise<void> {
    if (this.finished) return;
    const vars: ActionVars = { value: t.value, key: t.key, reason, data: t.clientData, x, y };
    const own = this.ownAction(t);
    if (own !== undefined) {
      await this.runner.run(own, vars);
      return;
    }
    if (t.type === "button") {
      if (t.key === "accept" || valueFlag(t.attrs.get("is_default"))) {
        this.finish(1);
        return;
      }
      if (t.key === "cancel" || valueFlag(t.attrs.get("is_cancel"))) {
        this.finish(0);
        return;
      }
    }
    if (this.defaultAction !== undefined && this.defaultAction !== "") await this.runner.run(this.defaultAction, vars);
  }

  private async pressDefault(): Promise<void> {
    const d = this.all.find((t) => t.type === "button" && valueFlag(t.attrs.get("is_default"))) ?? this.byKey.get("accept");
    if (d !== undefined) await this.fire(d, 1);
  }
}
