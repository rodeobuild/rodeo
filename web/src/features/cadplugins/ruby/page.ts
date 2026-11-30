// SketchUp extensions on the page: Ruby (ruby.wasm, fetched when the first extension is installed)
// started with the SketchUp API and the installed extensions' files in its Plugins folder, working on
// the drawing in front. The extensions' menu items show under Plug-ins › SketchUp, in the menus they
// asked for; choosing one runs its Ruby as one undo step. Registered with the installer (../hosts.ts).

import { downloadBlob } from "../../../app/fileio.ts";
import { onDocument, registerContextRows } from "../../../app/ext.ts";
import type { Row } from "../../../app/menu.ts";
import { store } from "../../../app/state.ts";
import { errorMessage, toast } from "../../../app/toast.ts";
import { guestDocOf } from "../appSide.ts";
import { chooseButton, type Choice } from "../choiceDialog.ts";
import { guestChanged, registerGuestHost, type GuestCommand } from "../hosts.ts";
import { keptBytes } from "../kinds.ts";
import { setPageStatus } from "../pageUi.ts";
import type { Package } from "../store.ts";
import type { RubySide } from "./bridge.ts";
import type { RubyMenuItem } from "./calls/ui.ts";
import type { Ruby } from "./vm.ts";

/** SketchUp's message box answers. */
const IDOK = 1;
const IDCANCEL = 2;
const IDABORT = 3;
const IDRETRY = 4;
const IDIGNORE = 5;
const IDYES = 6;
const IDNO = 7;

/** The buttons of each of SketchUp's message box types (MB_OK 0 … MB_RETRYCANCEL 5; MB_MULTILINE 16 is OK alone). */
const BOX_BUTTONS: Readonly<Record<number, readonly Choice<number>[]>> = {
  0: [{ label: "OK", value: IDOK, primary: true, cancel: true }],
  1: [{ label: "Cancel", value: IDCANCEL, cancel: true }, { label: "OK", value: IDOK, primary: true }],
  2: [{ label: "Abort", value: IDABORT, cancel: true }, { label: "Retry", value: IDRETRY }, { label: "Ignore", value: IDIGNORE, primary: true }],
  3: [{ label: "Cancel", value: IDCANCEL, cancel: true }, { label: "No", value: IDNO }, { label: "Yes", value: IDYES, primary: true }],
  4: [{ label: "No", value: IDNO, cancel: true }, { label: "Yes", value: IDYES, primary: true }],
  5: [{ label: "Cancel", value: IDCANCEL, cancel: true }, { label: "Retry", value: IDRETRY, primary: true }],
};

let ruby: Ruby | null = null;
let starting: Promise<void> | null = null;
/** what the calls work on; made again with each start, so an extension's menus go with it */
let side: RubySide | null = null;

function newSide(): RubySide {
  return {
    doc: () => (store.session ? guestDocOf(store.session) : null),
    report: (e) => {
      console.error(`SketchUp extension: ${e.cls}: ${e.message}\n${e.trace.join("\n")}`);
      const where = e.trace.find((t) => t.startsWith("/plugins/"))?.replace(/^\/plugins\//, "").replace(/:in .*$/, "");
      toast(`SketchUp extension: ${e.message}${where ? ` (${where})` : ""}`);
    },
    messagebox: (text, type, title) => chooseButton(title || "SketchUp", text, BOX_BUTTONS[type & 15] ?? (BOX_BUTTONS[0] as readonly Choice<number>[])),
    menuItems: [],
  };
}

async function start(packages: readonly Package[]): Promise<void> {
  const [{ bootRuby, RUBY_WASM_URL }, { rubyHost }, { apiFiles }, { htmlDialogHost }, { pageUiSide }, { pageToolSide, setToolStatus }] = await Promise.all([import("./vm.ts"), import("./bridge.ts"), import("./sources.ts"), import("./ui/htmlDialogView.ts"), import("./ui/pageSide.ts"), import("./ui/toolPage.ts"), import("./calls/index.ts"), import("./ui/htmlDialog.css")]);
  const files: Record<string, string | Uint8Array> = await apiFiles();
  for (const p of packages) {
    const paths = Object.keys(p.files);
    // a lone script goes in the Plugins folder itself; an archive's files keep their places under it
    for (const path of paths) files[`/plugins/${path}`] = keptBytes(p.files[path] as string);
  }
  const module = await WebAssembly.compileStreaming(fetch(RUBY_WASM_URL));
  const next = newSide();
  // the windows of HTML an extension opens (UI::HtmlDialog, UI::WebDialog), and how their buttons reach Ruby
  next.dispatch = call;
  next.htmlDialogs = htmlDialogHost(call);
  // the input box, file panels, toolbars, timers and links of the UI module
  Object.assign(next, pageUiSide(next, call));
  // an extension's own tools: the drawing's mouse and keys go to the one at work
  // SketchUp's status bar text: beside the tool at work, or in the prompt bar for a moment
  next.status = (_kind, text) => {
    if (setToolStatus(text)) return;
    setPageStatus(text);
    if (text) window.setTimeout(() => setPageStatus(""), 6000);
  };
  Object.assign(next, pageToolSide(call, () => void ruby?.run("Sketchup.active_model.select_tool(nil)").catch(() => undefined)));
  const vm = await bootRuby({ module, files, host: rubyHost(next), print: (kind, text) => (kind === "err" ? console.warn(text) : console.log(text)) });
  side = next;
  ruby = vm;
  await vm.run("Rodeo.load_plugins");
}

/**
 * Calls a kept proc with arguments, as one undo step of the drawing in front; its answer as JSON
 * text ("null" when it raised: the extension's own error was reported as it was raised). Calls are
 * not queued one behind another: a window's button must be able to run while the Ruby that opened the
 * window still waits for it to close.
 */
async function call(handler: number, args: readonly unknown[] = []): Promise<string> {
  const vm = ruby;
  if (!vm) return "null";
  const session = store.session;
  const doc = session ? guestDocOf(session) : null;
  const mark = doc?.beginUndo();
  try {
    return await vm.dispatch(handler, args);
  } catch (err) {
    if (!/Error|Exception/.test(errorMessage(err))) toast(`SketchUp extension: ${errorMessage(err)}`);
    return "null";
  } finally {
    if (doc && mark !== undefined && store.session === session) doc.endUndo(mark);
    offerSaved(vm);
  }
}

/** Offers what an extension wrote to a save panel's path as a download, once it holds something. */
function offerSaved(vm: Ruby): void {
  const paths = side?.savePaths;
  if (!paths?.length) return;
  for (const path of paths.splice(0)) {
    const bytes = vm.readFile(path);
    if (bytes && bytes.length) downloadBlob(path.split("/").pop() ?? "file", new Blob([bytes as BlobPart]));
    else paths.push(path);
  }
}

const dispatch = (handler: number): void => void call(handler);

/** The menu rows for the items extensions added: by SketchUp's menu, then their own submenus. */
function rowsOf(items: readonly RubyMenuItem[]): Row[] {
  interface Node {
    rows: Row[];
    subs: Map<string, Node>;
  }
  const root: Node = { rows: [], subs: new Map() };
  const at = (path: readonly string[]): Node => {
    let node = root;
    for (const name of path) {
      let next = node.subs.get(name);
      if (!next) {
        next = { rows: [], subs: new Map() };
        node.subs.set(name, next);
        const made = next;
        node.rows.push({ label: name, items: () => made.rows });
      }
      node = next;
    }
    return node;
  };
  for (const item of items) {
    // SketchUp's Plugins menu is called Extensions since 2015: both are the top of ours
    const top = /^(plugins|extensions)$/i.test(item.menu) ? [] : [item.menu];
    const node = at([...top, ...item.path]);
    if (item.label === null) node.rows.push("-");
    else node.rows.push({ label: item.label, run: () => dispatch(item.handler) });
  }
  return root.rows;
}

// The selection changed in the editor: extensions' selection observers hear of it, and the items their
// context-menu handlers add are built again, ready for the next right-click (a menu's rows are read at once).
let selectionTimer = 0;
store.on("selection", () => {
  const s = side;
  if (!ruby || !s || (!s.observerPump && !s.contextMenuBuilder)) return;
  window.clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(() => {
    if (side !== s || !ruby) return;
    if (s.observerPump) void ruby.dispatch(s.observerPump, ["selection", {}]).catch(() => undefined);
    if (s.contextMenuBuilder) void ruby.dispatch(s.contextMenuBuilder).catch(() => undefined);
  }, 120);
});

// the drawing in front changed: extensions' app observers hear of it
onDocument((session) => {
  const s = side;
  if (ruby && s?.observerPump && session) void ruby.dispatch(s.observerPump, ["model", { kind: "open" }]).catch(() => undefined);
});

// what extensions add to the right-click menu, under their program's name
registerContextRows((): Row[] => {
  const rows = rowsOf(side?.contextItems ?? []);
  return rows.length ? [{ label: "SketchUp Extensions", items: () => rows }] : [];
});

registerGuestHost({
  id: "sketchup",
  async load(packages: readonly Package[]) {
    ruby = null;
    side = null;
    if (!packages.length) {
      guestChanged();
      return;
    }
    toast("Starting Ruby for the SketchUp extensions (the first time fetches it, about 9 MB)…", "info");
    starting = start(packages);
    try {
      await starting;
    } finally {
      starting = null;
      guestChanged();
    }
  },
  menu(): Row[] {
    if (starting) return [{ label: "Ruby is starting…", enabled: () => false }];
    const rows = rowsOf(side?.menuItems ?? []);
    return rows.length ? rows : [{ label: "The extensions added no menu items", enabled: () => false }];
  },
  commands(): readonly GuestCommand[] {
    return (side?.menuItems ?? []).filter((i) => i.label !== null).map((i) => ({ name: (i.label as string).replace(/\s+/g, ""), label: i.label as string, run: () => dispatch(i.handler) }));
  },
});
