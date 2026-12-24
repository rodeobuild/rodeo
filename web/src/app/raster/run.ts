// Running a pixel command on the target image (pixels.ts targetImage): with a dialog of settings and
// a live preview (Photoshop's Levels…, Gaussian Blur…), or at once (Invert, Desaturate, Find Edges).
// The command's own maths only turns `src` into `dst`; the pixel selection is applied here, so a
// command never reads the mask: inside it the result, outside it the picture as it was, and part
// selected pixels in between. Each run is one undo step named after the command. Load this lazily
// from a menu row (it imports the dialogs).

import { showDialog } from "../menubar.ts";
import { h } from "../dom.ts";
import { errorMessage, toast } from "../toast.ts";
import { store } from "../state.ts";
import { endLive } from "./live.ts";
import { commitRaster, imageBox, preview, readRaster, targetImage } from "./pixels.ts";
import { describeParams, settleValues, type ParamInfo } from "./scripted.ts";
import { maskFor } from "@rodeo.build/raster/selection";
import { cloneRaster, type Mask, type Raster } from "@rodeo.build/raster/types";
import "./run.css";

/** A setting in a command's dialog. */
export type Param =
  | {
      readonly kind: "slider";
      readonly id: string;
      readonly label: string;
      readonly min: number;
      readonly max: number;
      /** the value's step (1 by default; 0.1 shows one decimal) */
      readonly step?: number;
      readonly value: number;
      /** "px", "%", "°" or nothing */
      readonly unit?: string;
      /** its label's own key where it means something else in these dialogs (Posterize's "Levels", i18n.ts) */
      readonly i18n?: string;
    }
  | { readonly kind: "check"; readonly id: string; readonly label: string; readonly value: boolean }
  | { readonly kind: "choice"; readonly id: string; readonly label: string; readonly value: string; readonly options: readonly { readonly id: string; readonly label: string }[] }
  | { readonly kind: "color"; readonly id: string; readonly label: string; readonly value: string }
  /**
   * a control of the command's own (Levels' histogram and sliders, Curves' graph): `mount` draws it
   * into `el` from `value` and calls `set` with each new value; it is given the picture's pixels to
   * draw a histogram from, and returns what tears it down
   */
  | {
      readonly kind: "custom";
      readonly id: string;
      readonly label?: string;
      readonly value: unknown;
      readonly mount: (el: HTMLElement, value: unknown, set: (v: unknown) => void, src: Raster) => () => void;
    };

/** Each setting's value by its id. */
export type Values = Record<string, unknown>;

/**
 * A command's maths: `dst` starts as a copy of `src`; change it (or write it whole) from `src` and
 * `v`. `mask` is the pixel selection on this picture (null: all), which only a command that
 * `ownsSelection` reads; the others ignore it and run.ts keeps unselected pixels as they were.
 */
export type PixelFn = (src: Raster, dst: Raster, v: Values, mask: Mask | null) => void;

export interface CommandSpec {
  /** its name as its menu row writes it, without the "…": the dialog's title and the undo step's name */
  readonly title: string;
  readonly params: readonly Param[];
  readonly apply: PixelFn;
  /** keeps the last values used in this browser under this key, and starts from them */
  readonly remember?: string;
  /**
   * the command works with the selection itself (Stroke… draws along its edge, outside it too;
   * Content-Aware fills it from round it): run.ts doesn't keep the unselected pixels
   */
  readonly ownsSelection?: true;
  /** a filter: Filter › Last Filter (Ctrl+Alt+F) runs it again with the values given at OK */
  readonly filter?: true;
}

/** The last filter run, for Filter › Last Filter (Ctrl+Alt+F) to run again with the same values. */
let last: { readonly title: string; readonly fn: (src: Raster, dst: Raster, mask: Mask | null) => void; readonly ownsSelection?: boolean } | null = null;

/** True when there is a filter to run again. */
export function hasLastCommand(): boolean {
  return last !== null;
}

/** The name of the command Last Filter runs ("Gaussian Blur"), or null. */
export function lastCommandTitle(): string | null {
  return last?.title ?? null;
}

/** Keeps a filter that runs with no dialog (Find Edges) for Last Filter. */
export function rememberFilter(title: string, fn: (src: Raster, dst: Raster, mask: Mask | null) => void): void {
  last = { title, fn };
}

/** Runs the last filter again with the same values on the target image. */
export async function runLastCommand(): Promise<void> {
  if (last) await runNow(last.title, last.fn, last.ownsSelection);
}

/** What a scripted run (runScripted) gives back: the command's title (null when nothing took the request) and what happened. */
export interface ScriptedResult {
  readonly title: string | null;
  readonly ran: boolean;
  /** the settings the command ran with */
  readonly values?: Values;
  /** a describe run's settings */
  readonly params?: readonly ParamInfo[];
  /** the title of a dialog the command opened for itself (its own, not one that took the request), which was closed as Cancel */
  readonly ownDialog?: string;
}

/** A scripted request, taken by the next dialog or command that runs. */
interface Scripted {
  readonly describe: boolean;
  readonly values: Values;
  readonly done: (r: ScriptedResult) => void;
  readonly fail: (e: Error) => void;
}

let pending: Scripted | null = null;
let pendingTimer = 0;

/** Takes the pending request, if there is one: the dialog or command running now is the one it was for. */
function takeScripted(): Scripted | null {
  const r = pending;
  pending = null;
  clearTimeout(pendingTimer);
  return r;
}

/**
 * Runs a menu command (`run`, a row's run) with its settings given in advance, and no dialog: the
 * command's dialog takes the request and applies `values` as its OK would, as one undo step. With
 * `describe` nothing runs and the settings come back. A command that makes its undo step without a
 * dialog (Layer via Copy, Flip Canvas) resolves as soon as the step lands, with its name and
 * `ran: true`. A command that opens a dialog of its own (Image Size…) has that dialog closed as
 * Cancel one second after it opens, and resolves with `ownDialog` set to its title. Anything else
 * resolves after 15 s with a null title.
 */
export function runScripted(run: () => void, values: Values, describe: boolean): Promise<ScriptedResult> {
  return new Promise((resolve, reject) => {
    takeScripted()?.done({ title: null, ran: false });
    const req: Scripted = { describe, values, done: resolve, fail: reject };
    pending = req;
    pendingTimer = window.setTimeout(() => {
      if (pending !== req) return;
      pending = null;
      resolve({ title: null, ran: false });
    }, 15_000);
    const steps = store.session?.recordedSteps ?? 0;
    const dialogsBefore = new Set(document.querySelectorAll(".menu-dialog-backdrop:not([data-leaving])"));
    try {
      run();
    } catch (err) {
      if (pending === req) takeScripted();
      reject(err);
      return;
    }
    // still pending: watch for the row's undo step, or a dialog of its own that nothing took
    if (pending !== req) return;
    let dialogSince = 0;
    const watch = window.setInterval(() => {
      if (pending !== req) {
        window.clearInterval(watch);
        return;
      }
      const sess = store.session;
      if (sess && sess.recordedSteps !== steps) {
        const name = sess.stepNames().undo.at(-1) ?? null;
        if (name) {
          window.clearInterval(watch);
          takeScripted();
          req.done({ title: name, ran: true });
          return;
        }
      }
      const own = [...document.querySelectorAll<HTMLElement>(".menu-dialog-backdrop:not([data-leaving])")].filter((b) => !dialogsBefore.has(b));
      if (!own.length) return;
      if (!dialogSince) dialogSince = Date.now();
      if (Date.now() - dialogSince < 1000) return;
      window.clearInterval(watch);
      const backdrop = own[0];
      const ownDialog = backdrop.querySelector(".menu-dialog-title")?.textContent?.trim() ?? "";
      takeScripted();
      cancelDialog(backdrop);
      req.done({ title: null, ran: false, ownDialog });
    }, 100);
  });
}

/** Closes a dialog as its Cancel button would, or with Escape when it has none. */
function cancelDialog(backdrop: HTMLElement): void {
  const cancel = backdrop.querySelector<HTMLButtonElement>(".menu-dialog-actions button:not(.primary)");
  if (cancel) cancel.click();
  else backdrop.querySelector<HTMLElement>("form")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

/** Keeps a command's values for its next dialog, when it remembers them (its `remember` key). */
function rememberValues(spec: CommandSpec, values: Values): void {
  if (!spec.remember) return;
  try {
    localStorage.setItem(`openvwx.raster.${spec.remember}`, JSON.stringify(Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v !== "object"))));
  } catch {
    // kept for this run only
  }
}

/** Keeps a filter's values for Filter › Last Filter (Ctrl+Alt+F), when the command is one. */
function keepLast(spec: CommandSpec, values: Values): void {
  if (!spec.filter) return;
  const kept = { ...values };
  last = { title: spec.title, fn: (src, out, mask) => spec.apply(src, out, kept, mask), ownsSelection: spec.ownsSelection };
}

/** A command's dialog, taken by a scripted request: its settings as OK would apply them, with no dialog. */
async function scriptedDialog(spec: CommandSpec, req: Scripted): Promise<boolean> {
  if (req.describe) {
    req.done({ title: spec.title, ran: false, params: describeParams(spec.params) });
    return false;
  }
  const obj = targetImage();
  if (!obj) {
    req.fail(new Error("select an image first"));
    return false;
  }
  try {
    const values = settleValues(spec.params, req.values, spec.remember ? stored(spec.remember) : {});
    const src = await readRaster(obj);
    const mask = maskFor(imageBox(obj), src.width, src.height);
    const dst = cloneRaster(src);
    spec.apply(src, dst, values, mask);
    if (!spec.ownsSelection) keepUnselected(src, dst, mask);
    rememberValues(spec, values);
    keepLast(spec, values);
    const ran = await commitRaster(obj.id, dst, spec.title);
    req.done({ title: spec.title, ran, values });
    return ran;
  } catch (err) {
    req.fail(err instanceof Error ? err : new Error(String(err)));
    return false;
  }
}

/** A command with no dialog, taken by a scripted request: it runs as now, and takes no settings. */
async function scriptedNow(title: string, fn: (src: Raster, dst: Raster, mask: Mask | null) => void, ownsSelection: boolean | undefined, req: Scripted): Promise<boolean> {
  if (req.describe) {
    req.done({ title, ran: false, params: [] });
    return false;
  }
  const obj = targetImage();
  if (!obj) {
    req.fail(new Error("select an image first"));
    return false;
  }
  if (Object.keys(req.values).length) {
    req.fail(new Error(`${title} has no settings`));
    return false;
  }
  try {
    const src = await readRaster(obj);
    const mask = maskFor(imageBox(obj), src.width, src.height);
    const dst = cloneRaster(src);
    fn(src, dst, mask);
    if (!ownsSelection) keepUnselected(src, dst, mask);
    const ran = await commitRaster(obj.id, dst, title);
    req.done({ title, ran, values: {} });
    return ran;
  } catch (err) {
    req.fail(err instanceof Error ? err : new Error(String(err)));
    return false;
  }
}

/** `dst` laid over `src` by the selection: selected pixels take `dst`, unselected keep `src`, part-selected mix. In place on `dst`. */
export function keepUnselected(src: Raster, dst: Raster, mask: Mask | null): void {
  if (!mask) return;
  const s = src.data;
  const d = dst.data;
  for (let p = 0, n = mask.data.length; p < n; p++) {
    const m = mask.data[p];
    if (m === 255) continue;
    const i = p * 4;
    if (m === 0) {
      d[i] = s[i];
      d[i + 1] = s[i + 1];
      d[i + 2] = s[i + 2];
      d[i + 3] = s[i + 3];
      continue;
    }
    const t = m / 255;
    for (let k = 0; k < 4; k++) d[i + k] = s[i + k] + (d[i + k] - s[i + k]) * t;
  }
}

/** The target image and its pixels, or null having said what to select. */
async function target(title: string): Promise<{ readonly id: string; readonly src: Raster; readonly mask: Mask | null } | null> {
  const obj = targetImage();
  if (!obj) {
    toast(`${title}: select an image first.`, "info");
    return null;
  }
  try {
    const src = await readRaster(obj);
    return { id: obj.id, src, mask: maskFor(imageBox(obj), src.width, src.height) };
  } catch (err) {
    toast(`${title}: ${errorMessage(err)}`);
    return null;
  }
}

/**
 * Runs `fn` on the target image now, inside the selection, as one undo step named `title`; with
 * `ownsSelection` it is given the selection and works with it itself.
 */
export async function runNow(title: string, fn: (src: Raster, dst: Raster, mask: Mask | null) => void, ownsSelection?: boolean): Promise<boolean> {
  const req = takeScripted();
  if (req) return scriptedNow(title, fn, ownsSelection, req);
  const t = await target(title);
  if (!t) return false;
  const dst = cloneRaster(t.src);
  fn(t.src, dst, t.mask);
  if (!ownsSelection) keepUnselected(t.src, dst, t.mask);
  return commitRaster(t.id, dst, title);
}

const stored = (key: string): Values => {
  try {
    const v = JSON.parse(localStorage.getItem(`openvwx.raster.${key}`) ?? "null") as unknown;
    return v && typeof v === "object" ? (v as Values) : {};
  } catch {
    return {};
  }
};

/**
 * Opens the command's dialog on the target image: its settings, a Preview box (on), and OK / Cancel.
 * Each change draws the result on the image (live.ts) a moment later; OK saves it as one undo step,
 * Cancel puts the picture back. True when it was applied.
 */
export async function runDialog(spec: CommandSpec): Promise<boolean> {
  const req = takeScripted();
  if (req) return scriptedDialog(spec, req);
  const t = await target(spec.title);
  if (!t) return false;
  const { id, src, mask } = t;
  const kept = spec.remember ? stored(spec.remember) : {};
  const values: Values = {};
  for (const p of spec.params) values[p.id] = p.id in kept && typeof kept[p.id] === typeof p.value ? kept[p.id] : p.value;
  let dst = cloneRaster(src);
  let fresh = false;
  let timer = 0;
  const previewBox = h("input", { attrs: { type: "checkbox", "aria-label": "Preview" } });
  previewBox.checked = true;
  const compute = (): void => {
    dst = cloneRaster(src);
    spec.apply(src, dst, values, mask);
    if (!spec.ownsSelection) keepUnselected(src, dst, mask);
    fresh = true;
  };
  const show = (): void => {
    if (previewBox.checked) {
      compute();
      preview(id, dst);
    } else {
      endLive(id, true);
    }
  };
  const later = (): void => {
    fresh = false;
    clearTimeout(timer);
    timer = window.setTimeout(show, 120);
  };
  previewBox.addEventListener("change", later);
  const offs: (() => void)[] = [];
  const rows = spec.params.map((p) => paramRow(p, values, later, src, offs));
  show();
  const ok = await showDialog<true>({
    title: spec.title,
    okLabel: "OK",
    cls: "rs-dialog",
    sense: "Bitmap",
    body: [...rows, h("label", { cls: "menu-dialog-check rs-preview" }, previewBox, "Preview")],
    check: () => ({ value: true }),
  });
  clearTimeout(timer);
  for (const off of offs) off();
  if (!ok) {
    endLive(id, true);
    return false;
  }
  if (!fresh) compute();
  rememberValues(spec, values);
  keepLast(spec, values);
  return commitRaster(id, dst, spec.title);
}

/** One setting's row in the dialog; each change sets `values` and calls `changed`. */
function paramRow(p: Param, values: Values, changed: () => void, src: Raster, offs: (() => void)[]): HTMLElement {
  if (p.kind === "slider") {
    const step = p.step ?? 1;
    const decimals = step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0;
    const range = h("input", { cls: "rs-range", attrs: { type: "range", min: String(p.min), max: String(p.max), step: String(step), "aria-label": p.label } });
    const box = h("input", { cls: "menu-dialog-input rs-number", attrs: { type: "text", inputmode: "decimal", "aria-label": p.label } });
    const set = (n: number, from: "range" | "box" | null): void => {
      const v = Math.min(p.max, Math.max(p.min, Math.round(n / step) * step));
      values[p.id] = v;
      if (from !== "range") range.value = String(v);
      if (from !== "box") box.value = v.toFixed(decimals);
    };
    set(values[p.id] as number, null);
    range.addEventListener("input", () => {
      set(Number(range.value), "range");
      changed();
    });
    box.addEventListener("change", () => {
      const n = Number.parseFloat(box.value);
      if (Number.isFinite(n)) set(n, "box");
      else box.value = (values[p.id] as number).toFixed(decimals);
      changed();
    });
    return h(
      "label",
      { cls: "menu-dialog-field rs-slider" },
      h("span", { cls: "menu-dialog-label", text: p.label, attrs: p.i18n ? { "data-i18n": p.i18n } : undefined }),
      range,
      box,
      p.unit ? h("span", { cls: "menu-dialog-unit", text: p.unit }) : null,
    );
  }
  if (p.kind === "check") {
    const box = h("input", { attrs: { type: "checkbox", "aria-label": p.label } });
    box.checked = values[p.id] as boolean;
    box.addEventListener("change", () => {
      values[p.id] = box.checked;
      changed();
    });
    return h("label", { cls: "menu-dialog-check" }, box, p.label);
  }
  if (p.kind === "choice") {
    const sel = h("select", { cls: "menu-dialog-input", attrs: { "aria-label": p.label } });
    for (const o of p.options) sel.append(h("option", { text: o.label, attrs: { value: o.id } }));
    sel.value = values[p.id] as string;
    sel.addEventListener("change", () => {
      values[p.id] = sel.value;
      changed();
    });
    return h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: p.label }), sel);
  }
  if (p.kind === "color") {
    const sw = h("input", { attrs: { type: "color", "aria-label": p.label } });
    sw.value = values[p.id] as string;
    sw.addEventListener("input", () => {
      values[p.id] = sw.value;
      changed();
    });
    return h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: p.label }), sw);
  }
  const el = h("div", { cls: "rs-custom" });
  offs.push(
    p.mount(el, values[p.id], (v) => {
      values[p.id] = v;
      changed();
    }, src),
  );
  return p.label ? h("div", { cls: "menu-dialog-field rs-custom-row" }, h("span", { cls: "menu-dialog-label", text: p.label }), el) : el;
}
