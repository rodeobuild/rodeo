// The drives' operations: open a file from Google Drive or OneDrive, and save the
// open drawing as a new file in either. Any format Rodeo opens opens here, and any
// format it writes can be saved. A saved file becomes the drawing's save target, so
// File > Save writes back to the drive. One operation runs at a time, and a failure
// is shown as a message.

import { appContext, type AppContext, type DocumentSource } from "../../app/ext.ts";
import { h } from "../../app/dom.ts";
import { showLoading } from "../../app/loading.ts";
import { confirmDialog, showDialog } from "../../app/menubar.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { defaultSaveFormat, nameIn, rodeoOpens, saveFormatOf } from "../../app/saveFormats.ts";
import { documentBytes } from "../../app/writeOut.ts";
import type { GoogleConfig, MicrosoftConfig } from "./config.ts";
import { type SavePick, drawingName, notOpened } from "./names.ts";
import * as google from "./google.ts";
import * as onedrive from "./onedrive.ts";
import { chooseDrawing, chooseFolder } from "./browser.ts";

let busy = false;

/** Runs one drive operation; a second one asked for while it runs is turned away. */
async function run(job: () => Promise<void>): Promise<void> {
  if (busy) {
    toast("Finish the drive operation in progress first.", "info");
    return;
  }
  busy = true;
  try {
    await job();
  } catch (err) {
    toast(errorMessage(err));
  } finally {
    busy = false;
  }
}

function context(): AppContext {
  const c = appContext();
  if (!c) throw new Error("The editor is still starting. Try again.");
  return c;
}

function requireDrawing(): void {
  if (!store.session) throw new Error("Open a drawing first.");
}

/**
 * The name and format a new file starts as: the drawing's own name in its own format, else in the
 * nearest one Rodeo writes (a DWG's is DXF). A name typed without an extension takes this format.
 */
function startPick(): SavePick {
  const format = defaultSaveFormat(store.fileName);
  return { name: nameIn(store.fileName, format), format };
}

/** Asks for the name of a new file in a drive; resolves with the name and format picked, or null. */
function askName(title: string): Promise<SavePick | null> {
  const start = startPick();
  const input = h("input", {
    cls: "menu-dialog-input drives-name",
    value: start.name,
    attrs: { type: "text", "aria-label": "File name", spellcheck: "false" },
  });
  return showDialog<SavePick>({
    title,
    okLabel: "Save",
    body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "File name" }), input)],
    check: () => {
      const named = drawingName(input.value, start.format);
      return "error" in named ? { error: named.error, focus: input } : { value: named };
    },
  });
}

/**
 * Saves a copy of the open drawing (.vwx or template) with `write`, then reopens the drawing from that
 * copy so File > Save writes to it. The reopen happens only when the drawing did not change while the copy
 * was written; otherwise the copy is kept, and the changes made meanwhile stay unsaved.
 */
async function saveCopy(label: string, name: string, write: (bytes: Uint8Array) => Promise<DocumentSource>): Promise<void> {
  const session = store.session;
  if (!session) throw new Error("Open a drawing first.");
  let edited = false;
  const stop = session.onStep(() => {
    edited = true;
  });
  const done = showLoading(`Saving ${name}…`);
  let bytes: Uint8Array;
  let source: DocumentSource;
  try {
    bytes = await documentBytes(session, { vectorworks: true });
    source = await write(bytes);
  } finally {
    stop();
    done();
  }
  if (store.session !== session || edited) {
    toast(`Saved a copy to ${label} as ${name}. Changes made while saving aren't in it.`, "info");
    return;
  }
  session.markSaved();
  store.emit("session", "file");
  // the same drawing, now kept there: it stays in its tab
  await context().openDocument(bytes, name, { source, replace: true });
}

/**
 * Saves the open drawing in a format other than .vwx: the format writes it as its export does (the
 * export's options ask first), `create` uploads the bytes as the drive file, and the drawing keeps its
 * objects with that file as its save target. Reopening it would import the file again and lose detail.
 * Marked saved only when nothing was edited while it uploaded.
 */
async function saveFormatCopy(label: string, pick: SavePick, create: (bytes: Uint8Array, mime: string) => Promise<DocumentSource>): Promise<void> {
  const ctx = context();
  const session = store.session;
  if (!session) throw new Error("Open a drawing first.");
  let edited = false;
  const stop = session.onStep(() => {
    edited = true;
  });
  const made: { source?: DocumentSource } = {};
  let written = false;
  try {
    written = await ctx.writeDrawingAs(
      pick.format,
      async (_name, blob) => {
        const done = showLoading(`Saving ${pick.name}…`);
        try {
          made.source = await create(new Uint8Array(await blob.arrayBuffer()), pick.format.mime);
        } finally {
          done();
        }
      },
      true,
    );
  } finally {
    stop();
  }
  if (!written || !made.source) return;
  if (store.session !== session) {
    toast(`Saved a copy to ${label} as ${pick.name}.`, "info");
    return;
  }
  ctx.keepDrawingIn(pick.name, made.source, !edited);
}

/** Saves the open drawing as `pick` in a drive: a .vwx or template as a copy that reopens, any other format in place. */
function saveInDrive(label: string, pick: SavePick, create: (bytes: Uint8Array, mime: string) => Promise<DocumentSource>): Promise<void> {
  if (pick.format.id === "vwx") return saveCopy(label, pick.name, (bytes) => create(bytes, pick.format.mime));
  return saveFormatCopy(label, pick, create);
}

/** The type a drive file is kept as when it is saved back: the format its name ends in (a .vwx is octet-stream). */
function mimeOf(name: string): string {
  return saveFormatOf(name)?.mime ?? "application/octet-stream";
}

// ---- Google Drive -------------------------------------------------------------------

/** File > Open from Google Drive…: the Picker, then the file picked, opened in any format Rodeo reads. */
export function openFromGoogle(cfg: GoogleConfig): void {
  void run(async () => {
    const file = await google.pickDrawing(cfg);
    if (!file) return;
    if (!rodeoOpens(file.name)) throw new Error(notOpened(file.name));
    const done = showLoading(`Opening ${file.name}…`);
    let bytes: Uint8Array;
    try {
      bytes = await google.download(cfg, file.id);
    } finally {
      done();
    }
    // a drive file opens as a drawing of its own; openAnyFile keeps it as the save target when Rodeo writes its format
    await context().openAnyFile(new Blob([bytes as Uint8Array<ArrayBuffer>]), file.name, {
      source: {
        kind: "gdrive",
        label: "Google Drive",
        id: file.id,
        byName: true,
        save: (data) => google.saveBack(cfg, file.id, data, mimeOf(file.name)),
      },
    });
  });
}

/** File > Save to Google Drive…: a new file in My Drive, named (and in the format) the person picks. */
export function saveToGoogle(cfg: GoogleConfig): void {
  void run(async () => {
    requireDrawing();
    const pick = await askName("Save to Google Drive");
    if (!pick) return;
    await saveInDrive("Google Drive", pick, async (bytes, mime) => {
      const file = await google.createDrawing(cfg, pick.name, bytes, mime);
      return { kind: "gdrive", label: "Google Drive", id: file.id, byName: true, save: (data) => google.saveBack(cfg, file.id, data, mime) };
    });
  });
}

// ---- OneDrive -----------------------------------------------------------------------

/** File > Open from OneDrive…: sign in, then the browser, then the file picked, opened in any format Rodeo reads. */
export function openFromOneDrive(cfg: MicrosoftConfig): void {
  void run(async () => {
    await onedrive.signInOneDrive(cfg.clientId);
    const item = await chooseDrawing(cfg.clientId);
    if (!item) return;
    const done = showLoading(`Opening ${item.name}…`);
    let bytes: Uint8Array;
    try {
      bytes = await onedrive.download(cfg.clientId, item.id);
    } finally {
      done();
    }
    // the browser lists only files Rodeo opens; openAnyFile keeps the file as the save target when Rodeo writes its format
    await context().openAnyFile(new Blob([bytes as Uint8Array<ArrayBuffer>]), item.name, {
      source: {
        kind: "onedrive",
        label: "OneDrive",
        id: item.id,
        byName: true,
        save: (data) => onedrive.saveBack(cfg.clientId, item.id, data, mimeOf(item.name)),
      },
    });
  });
}

/** File > Save to OneDrive…: sign in, pick a folder and a name (and so a format), then save a copy there. */
export function saveToOneDrive(cfg: MicrosoftConfig): void {
  void run(async () => {
    requireDrawing();
    await onedrive.signInOneDrive(cfg.clientId);
    const start = startPick();
    const target = await chooseFolder(cfg.clientId, start.name, start.format);
    if (!target) return;
    const existing = await onedrive.findInFolder(cfg.clientId, target.folderId, target.name);
    if (existing && !(await confirmDialog("Replace file", `${target.name} is already in ${target.folderPath}. Replace it?`, "Replace"))) {
      return;
    }
    const pick: SavePick = { name: target.name, format: target.format };
    await saveInDrive("OneDrive", pick, async (bytes, mime) => {
      const item = await onedrive.createIn(cfg.clientId, target.folderId, pick.name, bytes, mime);
      return { kind: "onedrive", label: "OneDrive", id: item.id, byName: true, save: (data) => onedrive.saveBack(cfg.clientId, item.id, data, mime) };
    });
  });
}
