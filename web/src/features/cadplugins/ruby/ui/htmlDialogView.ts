// The windows SketchUp's HTML dialogs open (calls/htmldialog.ts), drawn over the editor: a floating panel
// with a title bar (dragged by it, closed by its button or Escape), the page in a sandboxed frame, and a
// dimmed backdrop when the dialog is modal. The frame has no same-origin access: the page cannot reach
// the editor's pages or storage. The page talks to this file through the bootstrap script (ui/htmlPage.ts):
// its calls and its completions come here, and what Ruby asks for goes back in. Browser only (DOM).

import { h } from "../../../../app/dom.ts";
import type { HtmlDialogHost, HtmlDialogSpec, HtmlPlace } from "../calls/htmldialog.ts";
import "./htmlDialog.css";
import { capturePointer } from "../../../../app/pointerCapture.ts";

/** Runs a kept proc with arguments and gives its answer as JSON text (the page's dispatch, see the page code). */
export type DialogDispatch = (handler: number, args: readonly unknown[]) => Promise<string>;

interface Entry {
  readonly id: number;
  readonly spec: HtmlDialogSpec;
  readonly panel: HTMLElement;
  readonly frame: HTMLIFrameElement | null;
  readonly backdrop: HTMLElement | null;
  /** resolvers of closed(id) */
  readonly closers: Array<() => void>;
  /** the page has said it is listening (a web address never does: it gets no scripts) */
  booted: boolean;
  /** scripts that came before the page was listening */
  readonly queued: string[];
  /** what runs once the page is listening */
  readonly whenBooted: Array<() => void>;
  /** getValue answers, by the number sent with the request */
  readonly replies: Map<number, (value: string) => void>;
  replySeq: number;
}

const openWindows = new Map<number, Entry>();
let listening = false;
let topZ = 1000;
/** how long a getValue waits for the page before it answers "" */
const REPLY_MS = 5000;

/** The host for the HTML windows of this page: pass what a call on a window of the page should run. */
export function htmlDialogHost(dispatch: DialogDispatch, root: HTMLElement = document.body): HtmlDialogHost {
  if (!listening) {
    listening = true;
    window.addEventListener("message", (event) => onMessage(event, dispatch));
  }
  return {
    open(id, spec) {
      if (openWindows.has(id)) {
        front(id);
        return;
      }
      const entry = build(id, spec, dispatch, root);
      openWindows.set(id, entry);
      const positioned = !spec.center && (spec.left !== null || spec.top !== null);
      place(entry, positioned ? { left: spec.left ?? 80, top: spec.top ?? 80 } : { center: true });
      front(id);
      entry.panel.focus({ preventScroll: true });
    },
    script(id, js) {
      const entry = openWindows.get(id);
      if (!entry) return;
      if (entry.booted) post(entry, { script: js });
      else entry.queued.push(js);
    },
    close(id) {
      const entry = openWindows.get(id);
      if (entry) closeNow(entry, dispatch, true);
    },
    visible(id) {
      return openWindows.has(id);
    },
    place(id, rect) {
      const entry = openWindows.get(id);
      if (entry) place(entry, rect);
    },
    front(id) {
      front(id);
    },
    getValue(id, elementId) {
      const entry = openWindows.get(id);
      if (!entry) return Promise.resolve("");
      const reply = ++entry.replySeq;
      return new Promise<string>((resolve) => {
        const timer = window.setTimeout(() => {
          entry.replies.delete(reply);
          resolve("");
        }, REPLY_MS);
        entry.replies.set(reply, (value) => {
          window.clearTimeout(timer);
          resolve(value);
        });
        whenBooted(entry, () => post(entry, { getValue: elementId, reply }));
      });
    },
    closed(id) {
      const entry = openWindows.get(id);
      if (!entry) return Promise.resolve();
      return new Promise<void>((resolve) => entry.closers.push(resolve));
    },
  };
}

function build(id: number, spec: HtmlDialogSpec, dispatch: DialogDispatch, root: HTMLElement): Entry {
  const body = h("div", { cls: "su-dialog-body" });
  let frame: HTMLIFrameElement | null = null;
  if (spec.url !== null && isWebAddress(spec.url)) {
    frame = h("iframe", { cls: "su-dialog-frame", attrs: { title: spec.title || "Dialog", sandbox: SANDBOX } });
    frame.src = spec.url;
    body.append(frame);
  } else if (spec.html !== null) {
    frame = h("iframe", { cls: "su-dialog-frame", attrs: { title: spec.title || "Dialog", sandbox: SANDBOX } });
    frame.srcdoc = spec.html;
    body.append(frame);
  } else {
    body.append(h("p", { cls: "su-dialog-notice", text: "This window can only show a web address (http or https)." }));
  }

  const closeButton = h("button", { cls: "su-dialog-close", attrs: { type: "button", "aria-label": "Close", title: "Close" }, text: "×" });
  const bar = h("div", { cls: "su-dialog-bar" }, h("span", { cls: "su-dialog-title", text: spec.title }), closeButton);
  const panel = h("div", { cls: "su-dialog-panel", attrs: { role: "dialog", "aria-label": spec.title || "Dialog", tabindex: "-1" } }, bar, body);
  panel.classList.toggle("su-dialog-resizable", spec.resizable);
  panel.style.width = `${spec.width}px`;
  panel.style.height = `${spec.height}px`;
  if (spec.minWidth > 0) panel.style.minWidth = `${spec.minWidth}px`;
  if (spec.minHeight > 0) panel.style.minHeight = `${spec.minHeight}px`;
  if (spec.maxWidth > 0) panel.style.maxWidth = `${spec.maxWidth}px`;
  if (spec.maxHeight > 0) panel.style.maxHeight = `${spec.maxHeight}px`;

  const backdrop = spec.modal ? h("div", { cls: "su-dialog-backdrop" }) : null;
  if (backdrop) root.append(backdrop);
  root.append(panel);

  const entry: Entry = {
    id,
    spec,
    panel,
    frame,
    backdrop,
    closers: [],
    booted: spec.url !== null,
    queued: [],
    whenBooted: [],
    replies: new Map(),
    replySeq: 0,
  };

  closeButton.addEventListener("click", () => void requestClose(entry, dispatch));
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      void requestClose(entry, dispatch);
    }
  });
  panel.addEventListener("pointerdown", () => front(id));
  bar.addEventListener("pointerdown", (event) => startDrag(entry, event, bar));
  return entry;
}

/** The sandbox of the page's frame: scripts, forms and dialogs, but no access to the editor's own origin. */
const SANDBOX = "allow-scripts allow-forms allow-modals allow-popups";

function isWebAddress(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** A close the user asked for: the can-close block may refuse it (its answer is false). */
async function requestClose(entry: Entry, dispatch: DialogDispatch): Promise<void> {
  if (openWindows.get(entry.id) !== entry) return;
  let answer = "null";
  try {
    answer = await dispatch(entry.spec.callback, ["__can_close", []]);
  } catch {
    answer = "null";
  }
  if (answer === "false") return;
  closeNow(entry, dispatch, false);
}

/**
 * Takes the window away. The on-closed block runs after Ruby has finished what it was doing: a close
 * from Ruby happens inside a call Ruby is making, and Ruby can't be re-entered while it is in one.
 */
function closeNow(entry: Entry, dispatch: DialogDispatch, fromRuby: boolean): void {
  if (openWindows.get(entry.id) !== entry) return;
  openWindows.delete(entry.id);
  entry.panel.remove();
  entry.backdrop?.remove();
  for (const resolve of entry.closers.splice(0)) resolve();
  const notify = () => void dispatch(entry.spec.callback, ["__closed", []]).catch(() => undefined);
  if (fromRuby) window.setTimeout(notify, 0);
  else notify();
}

function front(id: number): void {
  const entry = openWindows.get(id);
  if (!entry) return;
  entry.panel.style.zIndex = String(++topZ);
  if (entry.backdrop) entry.backdrop.style.zIndex = String(topZ - 1);
}

/** Places and sizes the panel, kept inside the editor's window. */
function place(entry: Entry, rect: HtmlPlace): void {
  const panel = entry.panel;
  if (rect.width !== undefined) panel.style.width = `${Math.max(1, rect.width)}px`;
  if (rect.height !== undefined) panel.style.height = `${Math.max(1, rect.height)}px`;
  const w = panel.offsetWidth || entry.spec.width;
  const hgt = panel.offsetHeight || entry.spec.height;
  let left = rect.left;
  let top = rect.top;
  if (rect.center) {
    left = (window.innerWidth - w) / 2;
    top = (window.innerHeight - hgt) / 2;
  }
  if (left !== undefined) panel.style.left = `${clamp(left, 0, window.innerWidth - w)}px`;
  if (top !== undefined) panel.style.top = `${clamp(top, 0, window.innerHeight - hgt)}px`;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, Math.max(low, high)));
}

function startDrag(entry: Entry, event: PointerEvent, bar: HTMLElement): void {
  if (event.button !== 0 || (event.target as HTMLElement).closest(".su-dialog-close")) return;
  const startX = event.clientX;
  const startY = event.clientY;
  const startLeft = entry.panel.offsetLeft;
  const startTop = entry.panel.offsetTop;
  capturePointer(bar, event.pointerId);
  const move = (e: PointerEvent) => place(entry, { left: startLeft + e.clientX - startX, top: startTop + e.clientY - startY });
  const up = () => {
    bar.removeEventListener("pointermove", move);
    bar.removeEventListener("pointerup", up);
    bar.removeEventListener("pointercancel", up);
  };
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerup", up);
  bar.addEventListener("pointercancel", up);
}

function post(entry: Entry, message: Record<string, unknown>): void {
  entry.frame?.contentWindow?.postMessage({ rodeoDialog: entry.id, ...message }, "*");
}

function whenBooted(entry: Entry, run: () => void): void {
  if (entry.booted) run();
  else entry.whenBooted.push(run);
}

/** Messages from the pages: each one is for the window whose frame sent it, and named by its number. */
function onMessage(event: MessageEvent, dispatch: DialogDispatch): void {
  const data = event.data as unknown;
  if (!isRecord(data) || typeof data.rodeoDialog !== "number") return;
  const entry = openWindows.get(data.rodeoDialog);
  const frameWindow = entry?.frame?.contentWindow ?? null;
  if (!entry || frameWindow === null || frameWindow !== event.source) return;

  if (data.booted === true) {
    entry.booted = true;
    for (const script of entry.queued.splice(0)) post(entry, { script });
    for (const run of entry.whenBooted.splice(0)) run();
    return;
  }
  if (typeof data.call === "number" && typeof data.name === "string") {
    const args = Array.isArray(data.args) ? data.args : [];
    const call = data.call;
    // The page's own callback runs after Ruby's block has returned, which dispatch resolves at.
    dispatch(entry.spec.callback, [data.name, args])
      .catch(() => undefined)
      .then(() => post(entry, { completed: call }));
    return;
  }
  if (typeof data.reply === "number") {
    const answer = entry.replies.get(data.reply);
    entry.replies.delete(data.reply);
    answer?.(typeof data.value === "string" ? data.value : "");
    return;
  }
  if (typeof data.error === "string") console.error(`[Rodeo dialog ${entry.spec.title}] ${data.error}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
