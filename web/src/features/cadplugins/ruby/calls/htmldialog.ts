// The host calls behind SketchUp's HTML windows (api/61_htmldialog.rb): UI::HtmlDialog and the older
// UI::WebDialog. Ruby keeps the callbacks and the close blocks; the window itself is drawn by the
// page's view (ui/htmlDialogView.ts), which is reached through `side.htmlDialogs`. The page's HTML is
// made ready to show here (ui/htmlPage.ts). No DOM in this file.

import { registerRubyAsk, registerRubyCall, type RubySide } from "../bridge.ts";
import { prepareHtml, type PageKind } from "../ui/htmlPage.ts";

/** What a window is opened with: the page is prepared (html) or a web address (url). */
export interface HtmlDialogSpec {
  readonly title: string;
  readonly kind: PageKind;
  /** the kept proc that runs the page's callbacks: dispatch(callback, [name, args]) */
  readonly callback: number;
  /** the prepared page for a sandboxed frame; null when the window shows a web address */
  readonly html: string | null;
  /** a web address (http or https only) for set_url; null otherwise */
  readonly url: string | null;
  readonly width: number;
  readonly height: number;
  /** null when Ruby gave no position: the view places the window */
  readonly left: number | null;
  readonly top: number | null;
  readonly center: boolean;
  readonly resizable: boolean;
  readonly modal: boolean;
  /** -1 when there is no maximum */
  readonly minWidth: number;
  readonly minHeight: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
}

/** What Ruby may change about a window that is open. Only the given members change. */
export interface HtmlPlace {
  readonly left?: number;
  readonly top?: number;
  readonly width?: number;
  readonly height?: number;
  readonly center?: boolean;
}

/**
 * The view. `open` makes the window; a window the page or the user closes is reported back through the
 * view's dispatch function (see htmlDialogView.ts). Ids are the dialogs' numbers.
 */
export interface HtmlDialogHost {
  open(id: number, spec: HtmlDialogSpec): void;
  /** runs JavaScript in the page; ignored for a window that is not open */
  script(id: number, js: string): void;
  /** closes it now, without asking its can-close block */
  close(id: number): void;
  visible(id: number): boolean;
  place(id: number, rect: HtmlPlace): void;
  front(id: number): void;
  /** the value of an element of the page: "" when there is none */
  getValue(id: number, elementId: string): Promise<string>;
  /** resolves when the window is closed (at once when it is not open) */
  closed(id: number): Promise<void>;
}

declare module "../bridge.ts" {
  interface RubySide {
    /** the windows, given by the page */
    htmlDialogs?: HtmlDialogHost;
    /**
     * Calls a kept proc with arguments, as Rodeo::Host gives them to Ruby (the page wires in the same function
     * it gives the view). Not used by the calls here: a window reports through its view.
     */
    dispatch?(handler: number, args: readonly unknown[]): Promise<string>;
  }
}

const NO_WINDOW = "there is no window to show the dialog in";

function hostOf(side: RubySide): HtmlDialogHost {
  if (!side.htmlDialogs) throw new Error(NO_WINDOW);
  return side.htmlDialogs;
}

/** The host when there is one: a call that finds no window to act on does nothing. */
function optionalHost(side: RubySide): HtmlDialogHost | null {
  return side.htmlDialogs ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

registerRubyCall("html_open", (a, side) => {
  const id = Number(a[0]);
  const s = isRecord(a[1]) ? a[1] : {};
  const kind: PageKind = s.kind === "web" ? "web" : "html";
  const url = typeof s.url === "string" ? s.url : null;
  const files: Record<string, string> = {};
  if (isRecord(s.files)) for (const [path, base64] of Object.entries(s.files)) if (typeof base64 === "string") files[path] = base64;
  const html = url === null ? prepareHtml(typeof s.html === "string" ? s.html : "", files, { kind, id }) : null;
  hostOf(side).open(id, {
    title: typeof s.title === "string" ? s.title : "",
    kind,
    callback: num(s.callback, id),
    html,
    url,
    width: num(s.width, 250),
    height: num(s.height, 250),
    left: numOrNull(s.left),
    top: numOrNull(s.top),
    center: s.center === true,
    resizable: s.resizable !== false,
    modal: s.modal === true,
    minWidth: num(s.min_width, 0),
    minHeight: num(s.min_height, 0),
    maxWidth: num(s.max_width, -1),
    maxHeight: num(s.max_height, -1),
  });
  return null;
});

registerRubyCall("html_script", (a, side) => {
  optionalHost(side)?.script(Number(a[0]), String(a[1] ?? ""));
  return null;
});

registerRubyCall("html_close", (a, side) => {
  optionalHost(side)?.close(Number(a[0]));
  return null;
});

registerRubyCall("html_visible", (a, side) => optionalHost(side)?.visible(Number(a[0])) ?? false);

registerRubyCall("html_place", (a, side) => {
  const r = isRecord(a[1]) ? a[1] : {};
  const rect: { left?: number; top?: number; width?: number; height?: number; center?: boolean } = {};
  if (typeof r.left === "number") rect.left = r.left;
  if (typeof r.top === "number") rect.top = r.top;
  if (typeof r.width === "number") rect.width = r.width;
  if (typeof r.height === "number") rect.height = r.height;
  if (r.center === true) rect.center = true;
  optionalHost(side)?.place(Number(a[0]), rect);
  return null;
});

registerRubyCall("html_front", (a, side) => {
  optionalHost(side)?.front(Number(a[0]));
  return null;
});

registerRubyAsk("html_get_value", async (a, side) => hostOf(side).getValue(Number(a[0]), String(a[1] ?? "")));

registerRubyAsk("html_wait_closed", async (a, side) => {
  await hostOf(side).closed(Number(a[0]));
  return null;
});
