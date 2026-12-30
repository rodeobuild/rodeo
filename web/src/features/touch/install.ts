// Installing openvwx and opening files from the system. The service worker (public/sw.js)
// is registered in production builds only; a newer build on the server is announced with a
// notice to reload (checkForUpdate). "Open with openvwx" arrives through the launch
// queue, for the file_handlers entry in manifest.webmanifest.

import { appContext, type AppContext } from "../../app/ext.ts";
import { writeHandle } from "../../app/fileio.ts";
import { leaveHeld } from "../../app/shellWindow.ts";
import { rememberRecent } from "../../app/recent.ts";
import { errorMessage, notice, toast } from "../../app/toast.ts";
import { inShell } from "../../platform/shell.ts";

interface LaunchParams {
  readonly files?: readonly FileSystemHandle[];
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void | Promise<void>): void;
}

/** A file opened from the system (Finder, Files) opens here; its handle lets Save write it back. */
export function openFromLaunchQueue(ctx: AppContext): void {
  const queue = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue;
  queue?.setConsumer(async (params) => {
    const handle = params.files?.[0];
    if (!handle || handle.kind !== "file") return;
    const fileHandle = handle as FileSystemFileHandle;
    try {
      const file = await fileHandle.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      await ctx.openDocument(bytes, file.name, { source: { kind: "local", save: (out) => writeHandle(fileHandle, out) } });
      void rememberRecent(fileHandle);
    } catch (err) {
      toast(`Could not open the file: ${errorMessage(err)}`);
    }
  });
}

/** Registers the service worker in a production build, and watches for a newer build (watchForUpdates). */
export function registerServiceWorker(): void {
  // the desktop app's files are already on disk, and a cached copy would outlive an update of the app
  if (inShell()) return;
  const env = (import.meta as unknown as { env?: { PROD?: boolean } }).env;
  if (!env?.PROD) return;
  watchForUpdates();
  if (!("serviceWorker" in navigator)) return;
  // the build's bundle name changes with every build: a new script URL installs a new worker
  const build = new URL(import.meta.url).pathname.split("/").pop() ?? "";
  const register = (): void => {
    navigator.serviceWorker.register(`./sw.js?v=${encodeURIComponent(build)}`).catch((err: unknown) => {
      console.warn("openvwx: offline use is off:", errorMessage(err));
    });
  };
  // Safari stops the last build's worker with files still on their way through it, and a page can't load a file that failed
  // that way again: a page that already has a worker starts first, then brings in the new one.
  const start = (): void => void (navigator.serviceWorker.controller ? setTimeout(register, 20_000) : register());
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
  // Another page of the editor installed its build's worker. That page may be a newer build than
  // this one, or this very page (its worker replaces the old build's on its first load), so the
  // server is asked which build it hands out rather than taking the change as news.
  navigator.serviceWorker.addEventListener("controllerchange", () => void checkForUpdate());
}

// ---- a newer build --------------------------------------------------------------------------
//
// The page knows its own build by its entry script's name (assets/main-<hash>.js, a new name every
// build) and asks the server's index.html for the one it hands out now: every few minutes while
// the page is seen, when it comes back into view or online, when another page's worker takes over,
// and when a part of the editor fails to load. A different name is checked again a little later
// before it is announced (mid-deploy the old and new servers both answer for a moment), then the
// notice offers a reload that keeps the open drawings (AppContext.reload). Closing the notice puts
// that build aside for this tab; a later one is announced again.

const ENTRY = /\/assets\/(main-[\w-]+\.js)(?=["'?#\s>]|$)/;
const CHECK_EVERY_MS = 5 * 60_000;
/** a check when the page comes back into view waits this long after the last */
const RECHECK_AFTER_MS = 60_000;
/** how long a new build must go on being served before it is announced */
const CONFIRM_AFTER_MS = 20_000;
const DISMISSED = "openvwx.update.dismissed";

let checking: Promise<void> | null = null;
let lastCheck = 0;
/** the build announced now, while the notice shows */
let announced: string | null = null;
let removeNotice: (() => void) | null = null;

/** This page's build: its entry script's name, or null when that can't be told (not a built page). */
function ownBuild(): string | null {
  for (const s of document.querySelectorAll<HTMLScriptElement>("script[type=module][src]")) {
    const m = ENTRY.exec(new URL(s.src, location.href).pathname);
    if (m) return m[1];
  }
  return null;
}

/** The build the server hands out now (its index.html's entry script), or null when it can't be read. */
async function servedBuild(): Promise<string | null> {
  try {
    const res = await fetch(new URL("./", location.href), { cache: "no-store", credentials: "same-origin", headers: { Accept: "text/html" } });
    if (!res.ok) return null;
    return ENTRY.exec(await res.text())?.[1] ?? null;
  } catch {
    return null; // offline, or the server is between builds
  }
}

function dismissedBuild(): string | null {
  try {
    return sessionStorage.getItem(DISMISSED);
  } catch {
    return null;
  }
}

/** Asks the server which build it hands out, and announces it when it is not this page's (one check at a time). */
export function checkForUpdate(): Promise<void> {
  checking ??= (async () => {
    lastCheck = Date.now();
    const own = ownBuild();
    if (!own) return;
    const served = await servedBuild();
    if (!served || served === own || served === announced || served === dismissedBuild()) return;
    // the old server may still answer for a moment mid-deploy: the new build must still be there
    await new Promise((r) => setTimeout(r, CONFIRM_AFTER_MS));
    if ((await servedBuild()) !== served) return;
    announce(served);
  })().finally(() => {
    lastCheck = Date.now();
    checking = null;
  });
  return checking;
}

function announce(build: string): void {
  removeNotice?.();
  announced = build;
  removeNotice = notice(
    "Rodeo was updated",
    [
      {
        label: "Reload",
        primary: true,
        run: () => {
          const ctx = appContext();
          if (ctx) void ctx.reload();
          else {
            const held = leaveHeld();
            if (held) toast(held, "info");
            else location.reload();
          }
        },
      },
    ],
    () => {
      // put aside for this tab: a later build is announced again
      announced = null;
      removeNotice = null;
      try {
        sessionStorage.setItem(DISMISSED, build);
      } catch {
        // storage blocked: it stays closed until the page is reloaded
      }
    },
  );
}

function watchForUpdates(): void {
  // a page in another site's frame (an embed) is that site's to reload
  if (window.top !== window.self) return;
  const seen = (): boolean => document.visibilityState === "visible";
  window.setInterval(() => {
    if (seen()) void checkForUpdate();
  }, CHECK_EVERY_MS);
  document.addEventListener("visibilitychange", () => {
    if (seen() && Date.now() - lastCheck > RECHECK_AFTER_MS) void checkForUpdate();
  });
  window.addEventListener("online", () => void checkForUpdate());
  // a part that loads on demand could not be fetched: most often a deploy since the page opened
  window.addEventListener("vite:preloadError", () => void checkForUpdate());
}
