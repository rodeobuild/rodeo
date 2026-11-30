// AutoLISP on the page: one interpreter for each open drawing (as AutoCAD has one per drawing), made
// when first needed and loaded with the installed programs' files; its commands run on the drawing in
// front, each as one undo step, asking the person through the prompt bar (../pageUi.ts) and drawing
// through the shared view (../guestDoc.ts). The heavy part of the host: page.ts loads it on demand.

import { downloadBlob } from "../../../app/fileio.ts";
import { h } from "../../../app/dom.ts";
import { printLines } from "../../../app/looks/commandLine.ts";
import { showDialog } from "../../../app/menubar.ts";
import { store } from "../../../app/state.ts";
import { toast } from "../../../app/toast.ts";
import type { EditSession } from "../../../core/index.ts";
import { showAlert } from "../../plugins/ui.ts";
import { guestDocOf } from "../appSide.ts";
import { ending, keptBytes } from "../kinds.ts";
import { askEntities, askEntity, askPoint, askText, cancelPageAsk, clearPageLines, drawPageLines, endPageEvents, nextPageEvent, setPageStatus } from "../pageUi.ts";
import type { Package } from "../store.ts";
import type { Interp } from "./eval.ts";
import "./dcl/dcl.css";
import { domDialogView } from "./dcl/render.ts";
import { createLisp } from "./families.ts";
import type { LispFiles, LispUi } from "./host.ts";
import { LispError } from "./types.ts";

/** AutoCAD's first nine index colours, for the lines a program draws for a moment; the rest draw in the accent colour. */
const ACI_CSS: readonly string[] = ["#000000", "#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#808080", "#414141", "#808080"];

/** The page's user, as a program asks. */
const ui: LispUi = {
  point: (o) => askPoint(o),
  text: (o) => askText(o),
  entity: (o) => askEntity(o),
  entities: (o) => askEntities(o),
  alert: (text) => showAlert("AutoLISP", text),
  async file(o) {
    if (o.save) return o.initial || `untitled.${o.ext || "txt"}`;
    return new Promise((resolve) => {
      const input = h("input", { attrs: { type: "file", accept: o.ext ? `.${o.ext.split(";").join(",.")}` : "" }, hidden: true });
      input.addEventListener("cancel", () => {
        input.remove();
        resolve(null);
      });
      input.addEventListener("change", () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return resolve(null);
        void file.text().then((text) => {
          chosen.set(file.name, text);
          resolve(file.name);
        });
      });
      document.body.append(input);
      input.click();
    });
  },
  async color(o) {
    const field = h("input", { cls: "menu-dialog-input", attrs: { type: "number", min: "0", max: "256", value: String(o.initial) } });
    const picked = await showDialog<number>({
      title: "Colour",
      okLabel: "OK",
      body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "AutoCAD colour number (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 black)" }), field)],
      check: () => {
        const n = Number(field.value);
        return Number.isInteger(n) && n >= 0 && n <= 256 ? { value: n } : { error: "Type a whole number from 0 to 256.", focus: field };
      },
    });
    return picked ?? null;
  },
  // grread: the next move, click or key, read raw until the command ends
  event: (o) => nextPageEvent(o),
  // a program's own dialogs (DCL), drawn as Rodeo dialogs
  dialogView: () => domDialogView(),
  draw: (lines) => drawPageLines(lines.map((l) => ({ a: l.a, b: l.b, css: ACI_CSS[l.color] ?? "#2f7cf6" }))),
  clear: () => clearPageLines(),
  status: (text) => setPageStatus(text),
};

/** files a program chose to read (getfiled), by name, for the visit */
const chosen = new Map<string, string>();

interface Loaded {
  readonly it: Interp;
  /** what the program printed since the command began */
  out: string;
  /** files it wrote, to offer as downloads when the command ends */
  readonly written: Map<string, string>;
  running: string | null;
}

let packages: readonly Package[] = [];
/** bumped when the installed packages change: an interpreter made before then is made again */
let generation = 0;
const sessions = new WeakMap<EditSession, { gen: number; loaded: Promise<Loaded> }>();

const base = (path: string): string => (path.replace(/\\/g, "/").split("/").pop() ?? path).toLowerCase();

function filesOf(written: Map<string, string>): LispFiles {
  const all = (): Map<string, string> => {
    const m = new Map<string, string>();
    for (const p of packages) for (const [path, text] of Object.entries(p.files)) if (!text.startsWith("base64:")) m.set(path, text);
    for (const [name, text] of chosen) m.set(name, text);
    for (const [name, text] of written) m.set(name, text);
    return m;
  };
  const find = (name: string): string | null => {
    const files = all();
    const want = name.replace(/\\/g, "/");
    if (files.has(want)) return want;
    const key = base(want);
    for (const k of files.keys()) if (base(k) === key) return k;
    return null;
  };
  return {
    read: (name) => {
      const k = find(name);
      return k === null ? null : (all().get(k) ?? null);
    },
    write: (name, text) => void written.set(name, text),
    find,
    list: () => [...all().keys()],
  };
}

/** Shows what a program printed: in the look's command line when one shows, else its last line in the prompt bar for a moment. */
function show(text: string): void {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter((l) => l !== "");
  if (!lines.length || printLines(lines)) return;
  const last = lines[lines.length - 1] as string;
  setPageStatus(last);
  window.setTimeout(() => setPageStatus(""), 6000);
}

async function load(session: EditSession): Promise<Loaded> {
  const written = new Map<string, string>();
  const files = filesOf(written);
  const state: Loaded = { it: null as unknown as Interp, out: "", written, running: null };
  const it = createLisp({
    doc: guestDocOf(session),
    ui,
    files,
    print: (text) => (state.out += text),
    yield: () => new Promise((resolve) => window.setTimeout(resolve, 0)),
    loadFile: (name) => Promise.resolve(files.read(name) ?? files.read(`${name}.lsp`)),
  });
  (state as { it: Interp }).it = it;
  const failed: string[] = [];
  for (const p of packages) {
    const programs = Object.keys(p.files).filter((path) => ["lsp", "mnl"].includes(ending(path))).sort();
    for (const path of programs) {
      try {
        await it.evalText(new TextDecoder().decode(keptBytes(p.files[path] as string)), path);
      } catch (err) {
        if (!(err instanceof LispError)) throw err;
        failed.push(`${path}${err.line ? ` (line ${err.line})` : ""}: ${err.message}`);
      }
    }
  }
  state.out = "";
  if (failed.length) void showAlert("AutoLISP", `Some programs didn't load:\n\n${failed.join("\n")}`);
  return state;
}

function loadedFor(session: EditSession): Promise<Loaded> {
  let entry = sessions.get(session);
  if (!entry || entry.gen !== generation) {
    entry = { gen: generation, loaded: load(session) };
    sessions.set(session, entry);
  }
  return entry.loaded;
}

/** The installed programs changed: every drawing's interpreter is made again when next needed. */
export function setPackages(next: readonly Package[]): void {
  packages = next;
  generation++;
}

/** The commands the installed programs define for the drawing in front (its interpreter is made when it isn't yet). */
export async function commandNames(): Promise<string[]> {
  const session = store.session;
  if (!session) return [];
  return (await loadedFor(session)).it.commands().sort();
}

/** The scripts (.scr) among the installed files, by path. */
export function scriptPaths(): string[] {
  return packages.flatMap((p) => Object.keys(p.files).filter((path) => ending(path) === "scr")).sort();
}

async function during(session: EditSession, what: string, body: (state: Loaded) => Promise<void>): Promise<void> {
  const state = await loadedFor(session);
  if (state.running) {
    toast(`${state.running} is still running: press Esc to end it first.`, "info");
    return;
  }
  const doc = guestDocOf(session);
  state.running = what;
  state.out = "";
  state.it.stopped = false;
  const mark = doc.beginUndo();
  try {
    await body(state);
  } catch (err) {
    if (!(err instanceof LispError)) {
      // the drawing refused something the program asked for (a shape it can't hold): told as the program's error
      console.error(err);
      toast(`${what}: ${err instanceof Error ? err.message : String(err)}`);
    } else if (!/^(Function cancelled|quit \/ exit abort)$/i.test(err.message)) {
      // Esc and a program's own (exit) end it quietly, as in AutoCAD
      toast(`${what}: ${err.message}${err.line ? ` (line ${err.line})` : ""}`);
    }
  } finally {
    state.running = null;
    if (store.session === session) doc.endUndo(mark);
    endPageEvents();
    clearPageLines();
    show(state.out);
    state.out = "";
    for (const [name, text] of state.written) downloadBlob(base(name), new Blob([text], { type: "text/plain" }));
    state.written.clear();
  }
}

/** Runs a command the programs define (C:NAME) on the drawing in front, as one undo step. */
export async function runCommand(name: string): Promise<void> {
  const session = store.session;
  if (!session) {
    toast("Open a drawing first.", "info");
    return;
  }
  await during(session, name, async (state) => {
    await state.it.callCommand(name);
  });
}

/**
 * Runs a script file (.scr): each line is what would be typed at AutoCAD's command line. A line that
 * starts with "(" is AutoLISP; any other is a command's name and its answers, a space or the end of
 * the line being Enter.
 */
export async function runScript(path: string): Promise<void> {
  const session = store.session;
  if (!session) {
    toast("Open a drawing first.", "info");
    return;
  }
  const pkg = packages.find((p) => path in p.files);
  const text = pkg ? new TextDecoder().decode(keptBytes(pkg.files[path] as string)) : "";
  await during(session, base(path), async (state) => {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/^\s+/, "");
      if (line.startsWith(";")) continue;
      if (line.startsWith("(")) await state.it.evalText(line, path);
      else {
        // each word answers one prompt; the line's end is one more Enter
        const words = line === "" ? [""] : [...line.split(" "), ""];
        const quoted = words.map((w) => `"${w.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ");
        await state.it.evalText(`(command ${quoted})`, path);
      }
    }
    await state.it.evalText("(command)", path);
  });
}

/** Stops the program running on the drawing in front, if any. */
export function stopRunning(): void {
  const session = store.session;
  const entry = session && sessions.get(session);
  if (!entry) return;
  void entry.loaded.then((state) => {
    if (!state.running) return;
    state.it.stopped = true;
    cancelPageAsk();
    endPageEvents();
  });
}
