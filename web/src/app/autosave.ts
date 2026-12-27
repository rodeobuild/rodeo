// Autosave keeps a separate copy of every dirty drawing, including background tabs. In a browser
// the copy is kept in the browser's storage; in the desktop app it is kept in the shell's recovery
// folder, streamed from the drawing, so any size is copied there (recovery.ts keeps the copies).
// After edits pause, one drawing per timer tick is copied at the preference's interval (the desktop
// app copies a drawing of 256 MB or more at most every 15 minutes). Saving, undoing to the saved
// state, or explicitly discarding a drawing removes its copy. At startup, copies left by a crash are
// offered back in one dialog, each copy once: one left there is not offered again at startup, and
// File > Recover Drawings… lists every copy kept. Copies expire after seven days. In a browser,
// drawings over AUTOSAVE_MAX_BYTES or with held parts are excluded because serialization needs
// another drawing's worth of memory. Edit > Preferences (prefs.ts) controls the interval.
import type { EditSession } from "@rodeo.build/vwx";
import { shell } from "../platform/shell.ts";
import { h } from "./dom.ts";
import { showDialog } from "./menubar.ts";
import { autosaveLimit, prefs } from "./prefs.ts";
import { type AnyBackup, type CopyInfo, deleteCopy, expireBackups, readCopy, Recovery, withFreeCopies } from "./recovery.ts";
import { toast } from "./toast.ts";

export interface AutosaveDeps {
  /** Opens a drawing read from its bytes or from a file (a kept copy's file in the desktop app). */
  openDocument(data: Uint8Array | Blob, name: string): Promise<EditSession | null>;
}

/** File > Recover Drawings…, once installAutosave has run. */
let recoverFromMenu: (() => Promise<void>) | null = null;

/**
 * Starts the copies, and offers those left by a crash once `after` has settled (drawings a reload
 * carried across have opened again by then, keeping their copies: carry.ts).
 */
export function installAutosave(deps: AutosaveDeps, after: Promise<unknown> = Promise.resolve()): Recovery {
  const recovery = new Recovery(() => ({
    enabled: prefs().autosave,
    minutes: prefs().autosaveMinutes,
    maxBytes: autosaveLimit(),
  }), undefined, () => toast("Rodeo can't keep a copy of this drawing. Save it to be safe.", "error"));
  window.setInterval(() => void recovery.tick(), 15_000);
  if (!new URLSearchParams(location.search).has("embed")) {
    void after.catch(() => {}).then(() => offerRecovery(deps, recovery, false)).catch(() => {});
  }
  recoverFromMenu = () => offerRecovery(deps, recovery, true);
  return recovery;
}

/** File > Recover Drawings…: every copy kept, also those left at startup. */
export function recoverDrawings(): void {
  void recoverFromMenu?.().catch((err: unknown) => toast(`Could not read the kept copies: ${err instanceof Error ? err.message : String(err)}`));
}

/** A copy's drawing as openDocument takes it: its kept file in the desktop app, its bytes in a browser. */
function backupData(b: AnyBackup): Uint8Array | Blob {
  return "file" in b ? b.file : b.bytes;
}

/** Where the copies offered and left at startup are noted (key → the time of the copy then), so each is offered once. */
const LEFT = "openvwx.recovery.left";

function leftCopies(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(LEFT) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function noteLeft(left: Record<string, number>): void {
  try {
    if (Object.keys(left).length === 0) localStorage.removeItem(LEFT);
    else localStorage.setItem(LEFT, JSON.stringify(left));
  } catch {
    // storage blocked: the copies are offered again next time
  }
}

/** Whether `c` was offered at startup before and left as it is. */
const wasLeft = (left: Record<string, number>, c: CopyInfo): boolean => left[String(c.key)] === c.savedAt;

/**
 * Offers the kept copies no open window is keeping, newest first, in one dialog. At startup only
 * those not offered before; from the menu, all of them.
 */
async function offerRecovery(deps: AutosaveDeps, recovery: Recovery, fromMenu: boolean): Promise<void> {
  // Includes the legacy "latest" entry; never clears another live window's backups.
  await expireBackups();
  await withFreeCopies(async (all) => {
    const left = leftCopies();
    // notes of copies that have gone are dropped
    const stillLeft: Record<string, number> = Object.fromEntries(all.filter((c) => wasLeft(left, c)).map((c) => [String(c.key), c.savedAt]));
    noteLeft(stillLeft);
    const copies = all.filter((c) => fromMenu || !wasLeft(left, c)).sort((a, b) => b.savedAt - a.savedAt);
    if (copies.length === 0) {
      if (fromMenu) toast("There are no kept copies.", "info");
      return;
    }
    const choice = await chooseCopies(copies);
    for (const c of [...choice.drop, ...choice.open]) delete stillLeft[String(c.key)];
    for (const c of choice.drop) await deleteCopy(c);
    if (!choice.answered) {
      // left as they are: not offered at startup again, but still in File > Recover Drawings…
      const kept = copies.filter((c) => !choice.drop.includes(c));
      for (const c of kept) stillLeft[String(c.key)] = c.savedAt;
      noteLeft(stillLeft);
      if (kept.length > 0 && !fromMenu) toast("Kept for up to 7 days in File › Recover Drawings…", "info");
      return;
    }
    noteLeft(stillLeft);
    for (const c of choice.open) await openCopy(deps, recovery, c);
  });
}

/** Opens a kept copy as a new, unsaved drawing; its copy goes on as the drawing's own. */
async function openCopy(deps: AutosaveDeps, recovery: Recovery, c: CopyInfo): Promise<void> {
  const b = await readCopy(c);
  if (!b) return;
  const session = await deps.openDocument(backupData(b), b.name);
  if (!session) return;
  session.markUnsaved();
  if (shell()) {
    // The drawing may read its big parts from the kept file, so that file is not copied over or
    // removed here: the drawing takes it over, and its next copy replaces it.
    recovery.adopt(session, c.key);
  } else if (await recovery.copy(session)) {
    // Keep the old backup if the new one cannot commit (quota, close, or a failed open).
    await deleteCopy(c);
  }
  toast(`Opened the kept copy of ${b.name}. Save it to keep its changes.`, "info");
}

/** When a copy was made, as the dialog lists it. */
const when = (t: number): string => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The Recover Drawing dialog: which copies to open and which to delete. `answered` is false when it
 * was closed without opening any (Cancel, Esc or a click outside), the copies left as they are
 * unless "Delete" was ticked.
 */
async function chooseCopies(copies: readonly CopyInfo[]): Promise<{ answered: boolean; open: CopyInfo[]; drop: CopyInfo[] }> {
  const one = copies.length === 1;
  const discard = h("input", { attrs: { type: "checkbox" } });
  const ticks = copies.map((_, i) => h("input", { attrs: { type: "checkbox", ...(i === 0 ? { checked: "" } : {}) } }));
  const body = one
    ? [
        h("p", { cls: "menu-dialog-text", text: `Rodeo kept a copy of "${copies[0].name}" with changes that were not saved (${new Date(copies[0].savedAt).toLocaleString()}).` }),
        h("p", { cls: "muted", text: "Open it, then save it to keep the changes." }),
        h("label", { cls: "menu-dialog-check" }, discard, "Delete the copy"),
      ]
    : [
        h("p", { cls: "menu-dialog-text", text: "Rodeo kept copies of drawings with changes that were not saved." }),
        h(
          "div",
          { cls: "recover-copies" },
          ...copies.map((c, i) =>
            h(
              "label",
              { cls: "menu-dialog-check" },
              ticks[i],
              h("span", { cls: "recover-name", text: c.name, attrs: { translate: "no" } }),
              h("span", { cls: "recover-when", text: when(c.savedAt), attrs: { translate: "no" } }),
            ),
          ),
        ),
        h("label", { cls: "menu-dialog-check" }, discard, "Delete the copies not opened"),
      ];
  const picked = await showDialog<CopyInfo[]>({
    title: "Recover Drawing",
    okLabel: one ? "Open Copy" : "Open",
    body,
    check: () => {
      const open = one ? [...copies] : copies.filter((_, i) => ticks[i].checked);
      return open.length > 0 ? { value: open } : { error: "Tick a drawing to open.", focus: ticks[0] };
    },
  });
  const open = picked ?? [];
  // a copy opened is replaced by the drawing's own; the others go only when asked
  const drop = discard.checked ? copies.filter((c) => !open.includes(c)) : [];
  return { answered: picked !== null, open, drop };
}
