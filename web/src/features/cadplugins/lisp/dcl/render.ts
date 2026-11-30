// The page's view of a dialog: plain DOM, drawn from the model (dcl/model.ts). Nothing under Node imports
// this file; the page wires domDialogView() into the interpreter as ui.dialogView, and dcl.css must be
// loaded with it.
//
// Layout: rows are flex rows, columns flex columns; a boxed cluster is a fieldset with its label as the
// legend; a radio cluster is a group whose buttons share one name. Sizes in dialog units are character
// cells: a width is that many `ch`, a height that many `em` times 1.5 (assumed; the public text gives no
// conversion). Colours: an AutoCAD colour index maps to a fixed palette, and the dialog's own colours
// (-2 background, -15 dialog background, -16 foreground, -18 line) to the editor's tokens.

import { DCL_CELL_H, DCL_CELL_W, type DialogEvent, type DialogModel, type DialogView, type ImageOp, type TileChange, type TileState } from "./model.ts";
import { valueFlag, valueText, type DclValue } from "./parser.ts";

/** The element a tile is drawn as, and the control inside it that takes input (when it takes any). */
interface Built {
  readonly el: HTMLElement;
  readonly ctl?: HTMLElement;
}

interface Frame {
  readonly overlay: HTMLElement;
  readonly parts: Map<TileState, Built>;
}

const CLUSTERS = new Set(["row", "column", "boxed_row", "boxed_column", "radio_row", "radio_column", "boxed_radio_row", "boxed_radio_column", "paragraph", "concatenation", "dialog"]);
const RADIO_CLUSTERS = new Set(["radio_row", "radio_column", "boxed_radio_row", "boxed_radio_column"]);
const BOXED = new Set(["boxed_row", "boxed_column", "boxed_radio_row", "boxed_radio_column"]);

/** AutoCAD colour index to a CSS colour: the fixed index colours, the dialog colours as the editor's tokens. */
export function aciColor(index: number): string {
  if (index === -2) return "var(--surface-2)";
  if (index === -15) return "var(--surface)";
  if (index === -16 || index === 7) return "var(--text)";
  if (index === -18) return "var(--text-2)";
  if (index === 0) return "var(--text)";
  if (index >= 1 && index <= 6) return ["#ff3b30", "#ffd60a", "#34c759", "#5ac8fa", "#4c6fff", "#d6449f"][index - 1];
  if (index === 8) return "#808080";
  if (index === 9) return "#c0c0c0";
  if (index >= 250 && index <= 255) return `hsl(0 0% ${(index - 249) * 18}%)`;
  return `hsl(${(index * 37) % 360} 70% 60%)`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls !== undefined) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function attrText(t: TileState, name: string): string | undefined {
  const v: DclValue | undefined = t.attrs.get(name);
  return v === undefined ? undefined : valueText(v);
}

function attrNumber(t: TileState, name: string): number | undefined {
  const v = t.attrs.get(name);
  return v?.kind === "number" ? v.value : undefined;
}

function setDisabled(e: HTMLElement, off: boolean): void {
  if ("disabled" in e) (e as HTMLInputElement).disabled = off;
}

function justify(word: string | undefined): string {
  if (word === "right") return "flex-end";
  if (word === "centered") return "center";
  return "flex-start";
}

/** A tile's size in its flex parent: width and height in character cells, where the tile sets them. */
function sizeTile(e: HTMLElement, t: TileState): void {
  const w = attrNumber(t, "width");
  const h = attrNumber(t, "height");
  if (w !== undefined) {
    e.style.width = `${w}ch`;
    if (valueFlag(t.attrs.get("fixed_width"))) e.style.flexShrink = "0";
  }
  if (h !== undefined) e.style.minHeight = `${h * 1.5}em`;
}

/** A CSS colour as a canvas can take it: a var(--token) is read from the page. */
function canvasColor(c: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(c);
  if (m === null) return c;
  return getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || "#888888";
}

/** The side labels of the fields directly in one container are as wide as the widest, so the controls line up. */
function alignSideLabels(container: HTMLElement): void {
  const labels = [...container.children].flatMap((c) => {
    const span = c.classList.contains("dcl-side") ? c.querySelector(":scope > .dcl-side-label") : null;
    return span instanceof HTMLElement ? [span] : [];
  });
  if (labels.length === 0) return;
  const widest = Math.max(...labels.map((l) => (l.textContent ?? "").length));
  for (const l of labels) l.style.minWidth = `${widest + 1}ch`;
}

function drawOps(canvas: HTMLCanvasElement, ops: readonly ImageOp[] | undefined): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) return;
  ctx.fillStyle = canvasColor(aciColor(-2));
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 1;
  for (const op of ops ?? []) {
    if (op.kind === "fill") {
      ctx.fillStyle = canvasColor(aciColor(op.color));
      ctx.fillRect(op.x, op.y, op.w, op.h);
    } else {
      ctx.strokeStyle = canvasColor(aciColor(op.color));
      ctx.beginPath();
      ctx.moveTo(op.x1 + 0.5, op.y1 + 0.5);
      ctx.lineTo(op.x2 + 0.5, op.y2 + 0.5);
      ctx.stroke();
    }
  }
}

function imageCanvas(t: TileState): HTMLCanvasElement {
  const c = el("canvas", "dcl-image");
  const w = Math.round((attrNumber(t, "width") ?? 0) * DCL_CELL_W);
  const h = Math.round((attrNumber(t, "height") ?? 0) * DCL_CELL_H);
  c.width = w;
  c.height = h;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  drawOps(c, t.image);
  return c;
}

/** A label with the mnemonic letter underlined, when the tile names one. */
function labelWith(t: TileState, text: string): HTMLElement {
  const span = el("span", "dcl-label");
  const m = attrText(t, "mnemonic");
  const at = m === undefined || m === "" ? -1 : text.toLowerCase().indexOf(m[0].toLowerCase());
  if (at < 0) {
    span.textContent = text;
    return span;
  }
  span.append(text.slice(0, at), el("u", undefined, text.slice(at, at + 1)), text.slice(at + 1));
  return span;
}

/** Builds the DOM for one dialog. */
function buildFrame(model: DialogModel, send: (tile: TileState, value: string, reason: number, x?: number, y?: number) => void): Frame {
  const parts = new Map<TileState, Built>();
  const radioNames = new Map<TileState, string>();
  let radioSeq = 0;
  const nameFor = (t: TileState): string => {
    let cluster = t.parent;
    while (cluster !== undefined && !RADIO_CLUSTERS.has(cluster.type)) cluster = cluster.parent;
    if (cluster === undefined) return "dcl-radio-solo";
    let name = radioNames.get(cluster);
    if (name === undefined) {
      name = `dcl-radio-${++radioSeq}`;
      radioNames.set(cluster, name);
    }
    return name;
  };

  const build = (t: TileState): HTMLElement => {
    const built = buildTile(t);
    parts.set(t, built);
    return built.el;
  };

  const buildTile = (t: TileState): Built => {
    const key = t.key;
    const enabled = t.enabled;
    const label = attrText(t, "label") ?? "";
    if (CLUSTERS.has(t.type)) {
      const isBoxed = BOXED.has(t.type);
      const isColumn = t.type === "column" || t.type === "boxed_column" || t.type === "radio_column" || t.type === "boxed_radio_column" || t.type === "dialog" || t.type === "paragraph";
      const box = el("div", isColumn ? "dcl-column" : "dcl-row");
      box.style.justifyContent = justify(attrText(t, "children_alignment"));
      box.style.alignItems = t.type === "dialog" ? "stretch" : "flex-start";
      if (RADIO_CLUSTERS.has(t.type)) box.setAttribute("role", "radiogroup");
      for (const c of t.children) box.append(build(c));
      alignSideLabels(box);
      if (!isBoxed) {
        // a plain cluster is the flex box itself, so its parent lines it up (a row of buttons ends at the right)
        if (t.type === "dialog") box.classList.add("dcl-dialog-body");
        sizeTile(box, t);
        return { el: box };
      }
      // a boxed cluster: the legend sits on the fieldset's border, the flex box inside it
      const outer = el("fieldset", "dcl-box");
      if (label !== "") outer.append(el("legend", undefined, label));
      outer.append(box);
      sizeTile(outer, t);
      return { el: outer };
    }
    switch (t.type) {
      case "text":
      case "text_part": {
        const span = el("span", t.type === "text_part" ? "dcl-text dcl-part" : "dcl-text", t.value);
        if (valueFlag(t.attrs.get("is_bold"))) span.classList.add("dcl-bold");
        if (key === "error") span.classList.add("dcl-error");
        const c = attrNumber(t, "color");
        if (c !== undefined) span.style.color = aciColor(c);
        const align = attrText(t, "alignment");
        if (align === "right") span.style.textAlign = "right";
        else if (align === "centered") span.style.textAlign = "center";
        sizeTile(span, t);
        return { el: span, ctl: span };
      }
      case "spacer": {
        const s = el("div", "dcl-spacer");
        sizeTile(s, t);
        return { el: s };
      }
      case "edit_box": {
        const wrap = el("label", "dcl-field dcl-side");
        if (label !== "") wrap.append(el("span", "dcl-label dcl-side-label", label));
        const input = el("input", "dcl-edit");
        input.type = attrText(t, "password_char") !== undefined ? "password" : "text";
        input.value = t.value;
        const editWidth = attrNumber(t, "edit_width");
        if (editWidth !== undefined) input.style.width = `${editWidth}ch`;
        const limit = attrNumber(t, "edit_limit");
        if (limit !== undefined) input.maxLength = limit;
        setDisabled(input, !enabled);
        if (!valueFlag(t.attrs.get("is_tab_stop")) && t.attrs.has("is_tab_stop")) input.tabIndex = -1;
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            send(t, input.value, 1);
          }
        });
        input.addEventListener("blur", () => {
          if (!input.disabled) send(t, input.value, 2);
        });
        wrap.append(input);
        return { el: wrap, ctl: input };
      }
      case "button":
      case "image_button": {
        if (t.type === "image_button") {
          const c = imageCanvas(t);
          c.classList.add("dcl-ibutton");
          c.tabIndex = 0;
          c.addEventListener("click", (e) => send(t, "", 4, e.offsetX, e.offsetY));
          return { el: c, ctl: c };
        }
        const b = el("button", "dcl-button btn");
        b.type = "button";
        b.append(labelWith(t, label));
        if (valueFlag(t.attrs.get("is_default"))) b.classList.add("primary");
        if (attrNumber(t, "width") !== undefined) sizeTile(b, t);
        setDisabled(b, !enabled);
        b.addEventListener("click", () => send(t, "1", 1));
        return { el: b, ctl: b };
      }
      case "radio_button": {
        const lab = el("label", "dcl-check");
        const input = el("input");
        input.type = "radio";
        input.name = nameFor(t);
        input.checked = t.value === "1";
        input.value = key;
        setDisabled(input, !enabled);
        lab.append(input, labelWith(t, label));
        input.addEventListener("change", () => {
          if (input.checked) send(t, "1", 1);
        });
        return { el: lab, ctl: input };
      }
      case "toggle": {
        const lab = el("label", "dcl-check");
        const input = el("input");
        input.type = "checkbox";
        input.checked = t.value === "1";
        setDisabled(input, !enabled);
        lab.append(input, labelWith(t, label));
        input.addEventListener("change", () => send(t, input.checked ? "1" : "0", 1));
        return { el: lab, ctl: input };
      }
      case "popup_list": {
        const wrap = el("label", "dcl-field dcl-side");
        if (label !== "") wrap.append(el("span", "dcl-label dcl-side-label", label));
        const sel = el("select", "dcl-select");
        frameSelect(sel, t);
        setDisabled(sel, !enabled);
        sel.addEventListener("change", () => send(t, String(sel.selectedIndex), 1));
        wrap.append(sel);
        return { el: wrap, ctl: sel };
      }
      case "list_box": {
        const wrap = el("label", "dcl-field");
        if (label !== "") wrap.append(el("span", "dcl-label", label));
        const sel = el("select", "dcl-list");
        sel.multiple = valueFlag(t.attrs.get("multiple_select"));
        const rows = attrNumber(t, "height");
        sel.size = rows !== undefined && rows >= 2 ? Math.round(rows) : 5;
        frameSelect(sel, t);
        setDisabled(sel, !enabled);
        sel.addEventListener("change", () => {
          const picked: string[] = [];
          for (let i = 0; i < sel.options.length; i++) if (sel.options[i].selected) picked.push(String(i));
          send(t, picked.join(" "), 1);
        });
        sel.addEventListener("dblclick", () => {
          send(t, String(sel.selectedIndex), 3);
        });
        wrap.append(sel);
        return { el: wrap, ctl: sel };
      }
      case "slider": {
        const wrap = el("label", "dcl-field");
        if (label !== "") wrap.append(el("span", "dcl-label", label));
        const input = el("input", "dcl-slider");
        input.type = "range";
        input.min = String(attrNumber(t, "min_value") ?? 0);
        input.max = String(attrNumber(t, "max_value") ?? 100);
        input.step = String(attrNumber(t, "small_increment") ?? 1);
        input.value = t.value;
        setDisabled(input, !enabled);
        input.addEventListener("change", () => send(t, input.value, 1));
        wrap.append(input);
        return { el: wrap, ctl: input };
      }
      case "image": {
        const c = imageCanvas(t);
        return { el: c, ctl: c };
      }
      default: {
        const d = el("div", "dcl-unknown");
        if (label !== "") d.append(label);
        sizeTile(d, t);
        return { el: d };
      }
    }
  };

  const top = build(model.root);
  const overlay = el("div", "dcl-overlay");
  const panel = el("div", "dcl-panel");
  panel.setAttribute("role", "dialog");
  const title = attrText(model.root, "label") ?? model.name;
  panel.setAttribute("aria-label", title);
  panel.append(el("div", "dcl-title", title), top);
  overlay.append(panel);
  if (model.x >= 0 && model.y >= 0) {
    panel.style.position = "absolute";
    panel.style.left = `${model.x}px`;
    panel.style.top = `${model.y}px`;
  }
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      void model.cancel();
      return;
    }
    if (e.key === "Enter" && !e.defaultPrevented && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      void model.enter();
      return;
    }
    if (e.altKey && e.key.length === 1) {
      const want = e.key.toLowerCase();
      const hit = model.all.find((t) => (attrText(t, "mnemonic") ?? "").toLowerCase() === want);
      const built = hit === undefined ? undefined : parts.get(hit);
      if (hit !== undefined && built?.ctl !== undefined) {
        e.preventDefault();
        if (hit.type === "button" || hit.type === "toggle" || hit.type === "radio_button") built.ctl.click();
        else built.ctl.focus();
      }
    }
  });
  const initial = model.all.find((t) => valueFlag(t.attrs.get("initial_focus")));
  if (initial !== undefined) queueMicrotask(() => parts.get(initial)?.ctl?.focus());
  return { overlay, parts };
}

/** The view a page gives the interpreter: each dialog is an overlay with its panel, stacked in the order they opened. */
export function domDialogView(): DialogView {
  const frames = new Map<DialogModel, Frame>();

  const send = (model: DialogModel) => (tile: TileState, value: string, reason: number, x?: number, y?: number): void => {
    if (tile.key === "") return;
    const ev: DialogEvent = { key: tile.key, value, reason, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) };
    void model.event(ev);
  };

  return {
    open(model) {
      const frame = buildFrame(model, send(model));
      frames.set(model, frame);
      document.body.append(frame.overlay);
    },
    update(model, tile, what: TileChange) {
      const frame = frames.get(model);
      const built = frame?.parts.get(tile);
      if (frame === undefined || built === undefined) return;
      const c = built.ctl;
      switch (what) {
        case "value":
          if (c instanceof HTMLInputElement && c.type !== "radio" && c.type !== "checkbox") c.value = tile.value;
          else if (c instanceof HTMLInputElement) c.checked = tile.value === "1";
          else if (c instanceof HTMLSelectElement) frameSelect(c, tile);
          else if (c !== undefined && (tile.type === "text" || tile.type === "text_part")) c.textContent = tile.value;
          break;
        case "enabled":
          if (c !== undefined) setDisabled(c, !tile.enabled);
          break;
        case "focus":
          c?.focus();
          break;
        case "select":
          if (c instanceof HTMLInputElement) c.select();
          break;
        case "highlight":
          built.el.classList.toggle("dcl-highlight", tile.highlight);
          break;
        case "list":
          if (c instanceof HTMLSelectElement) frameSelect(c, tile);
          break;
        case "image":
          if (c instanceof HTMLCanvasElement) drawOps(c, tile.image);
          break;
      }
    },
    close(model) {
      frames.get(model)?.overlay.remove();
      frames.delete(model);
    },
  };
}

/** Refills a select from the tile's list and its value (the index, or the indexes of a multiple list). */
function frameSelect(sel: HTMLSelectElement, t: TileState): void {
  sel.replaceChildren();
  for (const item of t.list ?? []) sel.append(new Option(item, item));
  if (sel.multiple) {
    const picked = new Set(t.value.split(" ").filter((s) => s !== ""));
    for (let i = 0; i < sel.options.length; i++) sel.options[i].selected = picked.has(String(i));
  } else {
    const i = Number(t.value);
    sel.selectedIndex = Number.isFinite(i) && i >= 0 && i < sel.options.length ? i : -1;
  }
}
