// The host calls behind the UI module (api/60_ui.rb, api/62_toolbar_command.rb): what a plug-in shows
// and asks, the menu items, context menu items and toolbars it adds, its timers and its web links.
// Registering a menu, a toolbar or a command only records it into arrays on `side`; a call that shows
// something or keeps time needs its optional member on `side`, and fails with a plain error when the
// page gives none. The page gives the real windows; a check gives stand-ins.

import { registerRubyAsk, registerRubyCall } from "../bridge.ts";

/** A menu item (or context menu item) a plug-in added: where, its label, and the procs Ruby kept for it. */
export interface RubyMenuItem {
  /** SketchUp's menu name the plug-in asked for ("Plugins" is "Extensions"; "context" for the context menu) */
  readonly menu: string;
  /** the submenus it is under, outermost first */
  readonly path: readonly string[];
  /** its label; null for a separator */
  readonly label: string | null;
  /** the kept proc to dispatch when chosen; 0 for a separator or an item with no block */
  readonly handler: number;
  /** the id Sketchup::Menu#add_item returned (set on items, not on separators) */
  readonly id?: number;
  /** the kept proc that says the item's state (flags: MF_ENABLED 0, MF_GRAYED 1, MF_DISABLED 2, MF_CHECKED 8); dispatch it for the flags */
  readonly validate?: number;
}

/** One button of a toolbar: a command's text, its tooltip and status text, its kept procs, and its icon. */
export interface RubyToolbarItem {
  readonly label: string;
  readonly tooltip: string;
  readonly status: string;
  readonly handler: number;
  /** the validation proc (flags, as for menu items), when the command has one */
  readonly validate?: number;
  /** the command's small icon as a data: URL (svg, png, jpg, gif or bmp; 256 KB at most); absent for a PDF or a missing file */
  readonly icon?: string;
}

/** A toolbar a plug-in made. `lastState` is SketchUp's get_last_state: 1 visible, 0 hidden, -1 never shown. */
export interface RubyToolbar {
  readonly name: string;
  visible: boolean;
  /** the buttons in order; null for a separator */
  items: (RubyToolbarItem | null)[];
  lastState?: number;
}

/** A cursor a plug-in made with UI.create_cursor: its image as a data: URL (png or svg, 64 KB at most; null when it
 *  can't be shown) and its hot spot in pixels. */
export interface RubyCursor {
  readonly url: string | null;
  readonly x: number;
  readonly y: number;
}

/** Which kind of file panel Ruby asked for. */
export type FilePanelKind = "open" | "save" | "directory";

/** A file panel's answer: the path; for an opened file, its bytes as base64 (Ruby writes them to that path). */
export interface FilePanelAnswer {
  readonly path: string;
  readonly bytes?: string;
}

declare module "../bridge.ts" {
  interface RubySide {
    /** UI.messagebox: resolves with SketchUp's answer code (IDOK 1, IDCANCEL 2, IDYES 6, IDNO 7…) */
    messagebox?(text: string, type: number, title: string): Promise<number>;
    /** the menu items plug-ins added, in order; the page builds its menus from them */
    menuItems?: RubyMenuItem[];
    /** the items of the context menu as the last right-click's builder left them (see contextMenuBuilder) */
    contextItems?: RubyMenuItem[];
    /** the kept proc number of the context menu builder: dispatch it (no arguments) on each right click, then read contextItems */
    contextMenuBuilder?: number;
    /** UI::Notification#show: show `text` with the buttons named (accept / dismiss; either may be missing). When a button is
     *  pressed or the note is dismissed, dispatch the kept proc `answer` with ["accept"] or ["dismiss"]. */
    notify?(text: string, buttons: { accept?: string; dismiss?: string }, answer: number): void;
    /** UI.inputbox: ask for one text per prompt. `defaults` are the texts shown; `lists` is "a|b|c" per prompt, "" for a plain field.
     *  Resolves with the typed texts in prompt order, or null when cancelled. */
    inputbox?(prompts: string[], defaults: string[], lists: string[], title: string): Promise<string[] | null>;
    /** UI.openpanel, UI.savepanel, UI.select_directory: show the file dialog. Resolves with the chosen path (for "open", with
     *  the file's bytes as base64), or null when cancelled. */
    filePanel?(kind: FilePanelKind, title: string, directory: string, filter: string): Promise<FilePanelAnswer | null>;
    /** every path a save panel returned, in order: the files the plug-in may write there, for the page to offer as downloads */
    savePaths?: string[];
    /** the toolbars plug-ins made, in order */
    toolbars?: RubyToolbar[];
    /** called after any toolbar changed (added to, shown, hidden, restored): redraw the toolbars */
    toolbarsChanged?(): void;
    /** UI.start_timer / UI.stop_timer: `start` runs `handler` (dispatch it with no arguments) after `ms`, again every `ms` when
     *  `repeat`, and returns the timer's id; `stop` ends it. A 0 ms timer runs as soon as the page can. */
    timers?: { start(handler: number, ms: number, repeat: boolean): number; stop(id: number): void };
    /** the cursors plug-ins made, by id (UI.create_cursor); UI.set_cursor picks one for the active tool (the tool pump gives its id) */
    cursors?: Record<number, RubyCursor>;
    /** UI.openURL: open an http or https address in a new browser tab; true when it was opened */
    openUrl?(url: string): boolean;
  }
}

const isStr = (v: unknown): string => String(v ?? "");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(isStr) : []);

/** The next id for a menu item, unique over the menus and the context menu. */
function nextItemId(side: { menuItems?: RubyMenuItem[]; contextItems?: RubyMenuItem[] }): number {
  let max = 0;
  for (const item of [...(side.menuItems ?? []), ...(side.contextItems ?? [])]) max = Math.max(max, item.id ?? 0);
  return max + 1;
}

/** Where an item with this id is kept, and the item. */
function findItem(side: { menuItems?: RubyMenuItem[]; contextItems?: RubyMenuItem[] }, id: number): { list: RubyMenuItem[]; index: number } {
  for (const list of [side.menuItems ?? [], side.contextItems ?? []]) {
    const index = list.findIndex((item) => item.id === id);
    if (index >= 0) return { list, index };
  }
  throw new Error(`there is no menu item ${id}`);
}

/** A list item with a validation proc: the menu item, with `validate` set. */
function withValidate(item: RubyMenuItem, validate: number): RubyMenuItem {
  return validate ? { ...item, validate } : item;
}

function addItem(side: RubySideLists, menu: string, path: string[], label: string, handler: number, validate: number): number {
  const id = nextItemId(side);
  const item: RubyMenuItem = withValidate({ menu, path, label, handler, id }, validate);
  if (menu === "context") (side.contextItems ??= []).push(item);
  else (side.menuItems ??= []).push(item);
  return id;
}

type RubySideLists = { menuItems?: RubyMenuItem[]; contextItems?: RubyMenuItem[] };

// ---- message boxes, input boxes and file panels ------------------------------------------------------

registerRubyAsk("messagebox", async (a, side) => {
  if (!side.messagebox) throw new Error("there is nobody to show a message to");
  return side.messagebox(String(a[0]), Number(a[1]), String(a[2] ?? ""));
});

registerRubyAsk("inputbox", async (a, side) => {
  if (!side.inputbox) throw new Error("there is nobody to ask for input");
  return side.inputbox(strings(a[0]), strings(a[1]), strings(a[2]), isStr(a[3]));
});

const PANEL_KINDS: readonly string[] = ["open", "save", "directory"];

registerRubyAsk("file_panel", async (a, side) => {
  if (!side.filePanel) throw new Error("there is nobody to choose a file");
  const kind = isStr(a[0]);
  if (!PANEL_KINDS.includes(kind)) throw new Error(`unknown file panel ${kind}`);
  const answer = await side.filePanel(kind as FilePanelKind, isStr(a[1]), isStr(a[2]), isStr(a[3]));
  if (answer === null || answer === undefined) return null;
  if (kind === "save") {
    if (!answer.path.startsWith("/home/saved/")) throw new Error("a save panel must give a path under /home/saved/");
    (side.savePaths ??= []).push(answer.path);
  }
  return answer;
});

// ---- notifications and timers ---------------------------------------------------------------------

registerRubyCall("notify", (a, side) => {
  if (!side.notify) return null; // nothing is shown, and Ruby still says it showed the notification
  const buttons = (a[1] && typeof a[1] === "object" ? a[1] : {}) as { accept?: string; dismiss?: string };
  side.notify(isStr(a[0]), buttons, Number(a[2]));
  return null;
});

registerRubyCall("timer_start", (a, side) => {
  if (!side.timers) throw new Error("there is no clock to start a timer on");
  return side.timers.start(Number(a[0]), Math.max(0, Number(a[1]) || 0), a[2] === true);
});

registerRubyCall("timer_stop", (a, side) => {
  if (!side.timers) throw new Error("there is no clock to stop a timer on");
  side.timers.stop(Number(a[0]));
  return null;
});

// ---- web links ------------------------------------------------------------------------------------

registerRubyCall("cursor_define", (a, side) => {
  (side.cursors ??= {})[Number(a[0])] = {
    url: typeof a[1] === "string" ? a[1] : null,
    x: Number(a[2]),
    y: Number(a[3]),
  };
  return null;
});

registerRubyCall("open_url", (a, side) => {
  const url = isStr(a[0]);
  if (!/^https?:\/\//i.test(url)) return false;
  if (!side.openUrl) throw new Error("there is nobody to open a web page");
  return side.openUrl(url);
});

// ---- menus and context menus ----------------------------------------------------------------------

registerRubyCall("menu_item", (a, side) => addItem(side, isStr(a[0]), strings(a[1]), isStr(a[2]), Number(a[3]), Number(a[4] ?? 0)));

registerRubyCall("menu_separator", (a, side) => {
  (side.menuItems ??= []).push({ menu: isStr(a[0]), path: strings(a[1]), label: null, handler: 0 });
  return null;
});

registerRubyCall("menu_validate", (a, side) => {
  const id = Number(a[0]);
  const { list, index } = findItem(side, id);
  list[index] = withValidate(list[index]!, Number(a[1]));
  return null;
});

registerRubyCall("context_menu_builder", (a, side) => {
  side.contextMenuBuilder = Number(a[0]);
  return null;
});

registerRubyCall("context_clear", (_a, side) => {
  side.contextItems = [];
  return null;
});

registerRubyCall("context_item", (a, side) => addItem(side, "context", strings(a[0]), isStr(a[1]), Number(a[2]), Number(a[3] ?? 0)));

registerRubyCall("context_separator", (a, side) => {
  (side.contextItems ??= []).push({ menu: "context", path: strings(a[0]), label: null, handler: 0 });
  return null;
});

// ---- toolbars -------------------------------------------------------------------------------------

function toolbarNamed(side: { toolbars?: RubyToolbar[] }, name: string): RubyToolbar {
  const toolbar = (side.toolbars ?? []).find((t) => t.name === name);
  if (!toolbar) throw new Error(`there is no toolbar named ${name}`);
  return toolbar;
}

function changed(side: { toolbarsChanged?(): void }): void {
  side.toolbarsChanged?.();
}

registerRubyCall("toolbar_define", (a, side) => {
  const name = isStr(a[0]);
  const toolbars = (side.toolbars ??= []);
  if (!toolbars.some((t) => t.name === name)) {
    toolbars.push({ name, visible: false, items: [], lastState: -1 });
    changed(side);
  }
  return null;
});

registerRubyCall("toolbar_item", (a, side) => {
  const toolbar = toolbarNamed(side, isStr(a[0]));
  const raw = (a[1] ?? {}) as Record<string, unknown>;
  const item: RubyToolbarItem = {
    label: isStr(raw["label"]),
    tooltip: isStr(raw["tooltip"]),
    status: isStr(raw["status"]),
    handler: Number(raw["handler"] ?? 0),
    ...(Number(raw["validate"] ?? 0) ? { validate: Number(raw["validate"]) } : {}),
    ...(typeof raw["icon"] === "string" ? { icon: raw["icon"] } : {}),
  };
  toolbar.items.push(item);
  changed(side);
  return null;
});

registerRubyCall("toolbar_separator", (a, side) => {
  toolbarNamed(side, isStr(a[0])).items.push(null);
  changed(side);
  return null;
});

/** Shows (true) or hides (false) a toolbar; false when there is no toolbar of that name. */
registerRubyCall("toolbar_show", (a, side) => {
  const toolbar = (side.toolbars ?? []).find((t) => t.name === isStr(a[0]));
  if (!toolbar) return false;
  const visible = a[1] === true;
  toolbar.visible = visible;
  toolbar.lastState = visible ? 1 : 0;
  changed(side);
  return true;
});

/** Shows the toolbar again if it was visible when it was last shown or hidden. */
registerRubyCall("toolbar_restore", (a, side) => {
  const toolbar = toolbarNamed(side, isStr(a[0]));
  toolbar.visible = toolbar.lastState === 1;
  changed(side);
  return null;
});

registerRubyCall("toolbar_visible", (a, side) => (side.toolbars ?? []).some((t) => t.name === isStr(a[0]) && t.visible));

registerRubyCall("toolbar_last_state", (a, side) => (side.toolbars ?? []).find((t) => t.name === isStr(a[0]))?.lastState ?? -1);

registerRubyCall("toolbar_names", (_a, side) => (side.toolbars ?? []).map((t) => t.name));
