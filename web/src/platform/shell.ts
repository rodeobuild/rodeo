// The page-to-shell API of the desktop app and the iPhone and iPad app (desktop/), defined once here.
//
// In a browser there is no shell and shell() is null: the editor then reads and writes files
// through the browser, as it always has. In an app the shell sets window.__rodeoShell
// before any of the page's scripts run, and the editor reads, writes and lists files through it.
//
// The whole API is two functions (ShellWire): call a named command, and listen for a named event.
// The commands are listed in ShellCommands below and nowhere else; a shell implements exactly
// those names and refuses any other. Another shell (or another backend of the same one) is a
// second implementation of this file's commands, with nothing in the editor to change.
//
// What a shell must never give the page: a path it can use, a way to run a program, or a way to
// read a file the user did not choose. A file is named by an id the shell made up when the user
// chose the file (a dialog, a drop, a double click in the file manager, the recent list); the
// shell keeps the path. Kept copies (crash recovery) live in one folder of the shell's own, under
// plain names.

/** A file the user chose, as the shell names it. */
export interface ShellFile {
  /** the shell's name for the file, good until the app quits; never a path */
  readonly id: string;
  /** the file's own name, with its extension */
  readonly name: string;
  readonly size: number;
  /** when it was last written, ms since the epoch */
  readonly modified: number;
  /** the folder it is in, to show beside its name (never used to reach it) */
  readonly folder: string;
}

/** A file on the recent list. */
export interface ShellRecent extends ShellFile {
  /** when it was last opened or saved here, ms since the epoch */
  readonly openedAt: number;
  /** false when the file is no longer where it was */
  readonly exists: boolean;
}

/** A kept copy in the shell's recovery folder. */
export interface ShellKept {
  readonly name: string;
  readonly size: number;
  readonly modified: number;
}

export interface ShellFilter {
  /** what the dialog calls these files, e.g. "Vectorworks drawing" */
  readonly name: string;
  /** without dots, lower case: ["vwx", "sta"] */
  readonly extensions: readonly string[];
}

/** The systems a shell runs on. "ios" is iPadOS too. */
export type ShellOs = "macos" | "windows" | "linux" | "ios" | "android";

export interface ShellInfo {
  /** which shell this is: "tauri", "electron", … */
  readonly shell: string;
  /** the app's version, "0.1.0" */
  readonly version: string;
  readonly os: ShellOs;
  readonly arch: string;
  /**
   * whether this copy of the app can replace itself with a newer version (update_fetch); false for a copy
   * run from the disk image it came on, or a build that is none of the installers
   */
  readonly updates: boolean;
}

/** How far a download started by update_fetch has got. */
export interface ShellUpdateProgress {
  /** bytes so far */
  readonly received: number;
  /** bytes in all, when the server said */
  readonly total: number | null;
}

/**
 * Every command a shell answers: its name, what it takes and what it gives back.
 * A command that takes `bytes` is sent them as the call's body; one that returns Uint8Array
 * answers with raw bytes. Everything else is JSON.
 */
export interface ShellCommands {
  shell_info: { args: Record<string, never>; result: ShellInfo };

  /** The Open dialog. Empty when cancelled. */
  file_pick_open: { args: { filters: readonly ShellFilter[]; multiple: boolean }; result: ShellFile[] };
  /**
   * The Save dialog. Null when cancelled. The file need not exist yet (size 0, modified 0).
   *
   * A phone or tablet has no such dialog: there the file is made under `suggestedName` in the app's own
   * folder, and the system asks where it goes once it is written (write_end with commit). With `share` (an
   * export, a copy to send out) that is the share sheet; without, "Save to Files", after which the id names
   * the file where the user put it and the editor goes on saving to it. A computer ignores `share`.
   */
  file_pick_save: { args: { suggestedName: string; filters: readonly ShellFilter[]; share?: boolean }; result: ShellFile | null };
  /** The file as it is now. Fails with "gone" when it is no longer there. */
  file_stat: { args: { id: string }; result: ShellFile };
  /**
   * Bytes start..end of the file. With `modified`, fails with "changed" when the file was written
   * since (the page then asks for the file again rather than read a different file's bytes).
   */
  file_read: { args: { id: string; start: number; end: number; modified?: number }; result: Uint8Array };
  /** Starts writing the file anew, beside it; the file itself is untouched until write_end commits. */
  file_write_begin: { args: { id: string }; result: { write: string } };
  /** Shows the file in the file manager. */
  file_reveal: { args: { id: string }; result: null };

  /** The next bytes of a write, or with `at` bytes written over what is there (the header, once sizes are known). */
  write_chunk: { args: { write: string; at?: number }; bytes: Uint8Array; result: null };
  /**
   * Ends a write: `commit` puts it in the file's place in one step, otherwise it is thrown away. A commit
   * answers with the file as it now is; its name and folder too, when the write gave the file its place
   * (a phone's or tablet's "Save to Files"). Fails with "cancelled" when the user put that sheet away: the
   * write is then thrown away.
   */
  write_end: { args: { write: string; commit: boolean }; result: { size: number; modified: number; name?: string; folder?: string } | null };

  /** Files the app was started with, or was handed before the page was ready; each is given once. */
  pending_take: { args: Record<string, never>; result: ShellFile[] };

  recent_list: { args: Record<string, never>; result: ShellRecent[] };
  recent_add: { args: { id: string }; result: null };
  recent_remove: { args: { id: string }; result: null };
  recent_clear: { args: Record<string, never>; result: null };

  /** Kept copies: crash recovery, on disk in the shell's own folder. Names are [A-Za-z0-9._-], 1 to 120 long. */
  kept_list: { args: Record<string, never>; result: ShellKept[] };
  kept_read: { args: { name: string; start: number; end: number }; result: Uint8Array };
  kept_write_begin: { args: { name: string }; result: { write: string } };
  kept_remove: { args: { name: string }; result: null };

  /** The window's title, and whether it holds unsaved changes (the dot in a Mac's close button). */
  window_state: { args: { title: string; edited: boolean }; result: null };
  /** Closes the window; the page calls it once it has dealt with unsaved changes (see the "close" event). */
  window_close: { args: Record<string, never>; result: null };
  /**
   * Whether the page before this one was ended by the system (WebKit ends a page that takes more memory
   * than it allows) and the shell loaded it again; told once.
   */
  page_stopped: { args: Record<string, never>; result: boolean };

  /** Opens an https: or mailto: link in the system's browser. Anything else is refused. */
  open_external: { args: { url: string }; result: null };

  /**
   * Downloads the desktop release `version` ("0.3.0") and checks it was signed for this app, telling how far
   * it has got with "update" events. The shell finds the file itself; the page names only the version. Fails
   * with "unsupported" when this copy can't replace itself, and "none" when the release isn't newer.
   */
  update_fetch: { args: { version: string }; result: { version: string } };
  /**
   * Installs what update_fetch downloaded and starts the app again as the new version. The page calls it
   * once it has dealt with unsaved changes, as before window_close.
   */
  update_install: { args: Record<string, never>; result: null };

  /** Whether the app holds a sign-in to a Rodeo account, and the server it is with. */
  auth_state: { args: Record<string, never>; result: { server: string; signedIn: boolean } };
  /**
   * Signs in to a Rodeo account through the system's browser (the system's sign-in sheet on a phone or
   * tablet), and answers once the app holds its tokens. Fails with "cancelled" when the person called it
   * off or never finished, "offline" when the server could not be reached, "unsupported" where the shell
   * has no way to, or with what went wrong.
   */
  auth_sign_in: { args: Record<string, never>; result: null };
  /** Calls off the sign-in under way, if there is one (auth_sign_in then fails with "cancelled"). */
  auth_cancel: { args: Record<string, never>; result: null };
  /**
   * The access token for the page's calls to the server's /api: good for an hour at most, replaced by the
   * shell before it runs out, or at once with `fresh` (the server refused the one the page had). Null when
   * the app is not signed in, or its sign-in has ended. Fails with "offline" when a new one was needed and
   * the server could not be reached. The longer-lived token that gets new ones never leaves the shell.
   */
  auth_token: { args: { fresh?: boolean }; result: { token: string; expires: number } | null };
  /** Signs the app out: the server ends the connection, and the shell forgets its tokens. */
  auth_sign_out: { args: Record<string, never>; result: null };
}

/** What the shell tells the page. */
export interface ShellEvents {
  /**
   * files to open: a double click in the file manager, a drop on the app's icon, a second launch; and, marked
   * `dropped`, files let go over the window, which come into the drawing open there. (An older shell marks none.)
   */
  open: (ShellFile & { readonly dropped?: boolean })[];
  /** files are being dragged over the window (true) or have left it (false) */
  drag: boolean;
  /** the user asked to close the window; the page answers with window_close when that is fine */
  close: null;
  /** a download started by update_fetch has got further */
  update: ShellUpdateProgress;
}

export type ShellCommand = keyof ShellCommands;
export type ShellEvent = keyof ShellEvents;

/** What a shell puts at window.__rodeoShell. */
export interface ShellWire {
  call(command: string, args: unknown, bytes?: Uint8Array): Promise<unknown>;
  /** Returns a function that stops listening. */
  on(event: string, handler: (payload: unknown) => void): () => void;
  /** the system the shell runs on, known before the page's first script (shell_info says it too, later) */
  readonly os?: string;
  /** the origin of the Rodeo server the app signs in to and calls ("https://rodeo.build") */
  readonly server?: string;
}

/** The shell's errors the page tells apart, as the start of an error's message. */
export const SHELL_GONE = "gone";
export const SHELL_CHANGED = "changed";
/** the user put away the sheet that asks where a new file goes (a phone or tablet), or called a sign-in off */
export const SHELL_CANCELLED = "cancelled";
/** the Rodeo server could not be reached */
export const SHELL_OFFLINE = "offline";

type Args<C extends ShellCommand> = ShellCommands[C]["args"];
type Result<C extends ShellCommand> = ShellCommands[C]["result"];
type Bytes<C extends ShellCommand> = ShellCommands[C] extends { bytes: Uint8Array } ? [bytes: Uint8Array] : [];

export interface Shell {
  call<C extends ShellCommand>(command: C, args: Args<C>, ...bytes: Bytes<C>): Promise<Result<C>>;
  on<E extends ShellEvent>(event: E, handler: (payload: ShellEvents[E]) => void): () => void;
}

function wire(): ShellWire | null {
  const w = (globalThis as { __rodeoShell?: ShellWire }).__rodeoShell;
  return w && typeof w.call === "function" && typeof w.on === "function" ? w : null;
}

let typed: Shell | null | undefined;

/** The desktop shell, or null in a browser. */
export function shell(): Shell | null {
  if (typed !== undefined) return typed;
  const w = wire();
  typed = w
    ? {
        call: async (command, args, ...bytes) => {
          const out = await w.call(command, args, bytes[0]);
          // raw answers arrive as an ArrayBuffer
          return (out instanceof ArrayBuffer ? new Uint8Array(out) : out) as never;
        },
        on: (event, handler) => w.on(event, handler as (payload: unknown) => void),
      }
    : null;
  return typed;
}

/** Whether the editor is running in an app (the desktop app, or the iPhone and iPad app). */
export function inShell(): boolean {
  return shell() !== null;
}

/**
 * Whether the editor is running in the app on a phone or tablet: no windows, no save dialog (a file's
 * place is asked once it is written), and the store updates the app.
 */
export function inMobileShell(): boolean {
  const os = wire()?.os;
  return os === "ios" || os === "android";
}

/**
 * Whether the page runs in the system's WebKit (the app on a Mac, Linux, iPhone or iPad). WebKit ends a page that
 * holds more than about 4 GB once its window has been out of sight for 8 minutes, whatever the computer has; in
 * front it allows about 16 GB (WebKit's MemoryPressureHandler.cpp and PerformanceMonitor.cpp).
 */
export function inWebKitShell(): boolean {
  const os = wire()?.os;
  return os !== undefined && os !== "windows" && os !== "android";
}

/**
 * The origin of the Rodeo server the app calls ("https://rodeo.build"), or null: in a browser (whose
 * server is the page's own), or in a shell too old to say.
 */
export function shellServer(): string | null {
  const server = wire()?.server;
  return typeof server === "string" && /^https?:\/\/[^/]+$/.test(server) ? server : null;
}

/** Whether a shell's error says the file is no longer there (`SHELL_GONE`), was written since (`SHELL_CHANGED`), a sheet was put away or a sign-in called off (`SHELL_CANCELLED`), or the server was out of reach (`SHELL_OFFLINE`). */
export function shellErrorIs(err: unknown, kind: typeof SHELL_GONE | typeof SHELL_CHANGED | typeof SHELL_CANCELLED | typeof SHELL_OFFLINE): boolean {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return message === kind || message.startsWith(`${kind}:`);
}
