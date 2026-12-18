// The desktop app's Help menu: Rodeo on the Web, and updates (update.ts). A quiet check runs once, 20 seconds
// after start, at most one a week, when online and wanted. A newer version is offered in a notice with an
// Update button: the shell downloads and checks it, and the app restarts into it when the user says so. A
// copy of the app that can't replace itself is pointed at the download page instead. In a browser this only
// adds the start hub's "Desktop app" footer link (to the app's downloads), on a computer and not in an embed.

import { h } from "../../app/dom.ts";
import { registerMenu, registerWelcome } from "../../app/ext.ts";
import { showDialog } from "../../app/menubar.ts";
import { NEEDS_INTERNET, online } from "../../app/online.ts";
import { tellIfStopped } from "../../app/pageStopped.ts";
import { openOutside } from "../../app/shellLinks.ts";
import { unsavedSettled } from "../../app/shellWindow.ts";
import { notice, toast, working } from "../../app/toast.ts";
import { inMobileShell, inShell, shell } from "../../platform/shell.ts";
import { COARSE } from "../touch/layout.ts";
import {
  CHECK_EVERY_MS,
  type DesktopRelease,
  fetchReleases,
  newestDesktopRelease,
  progressText,
  saveUpdateState,
  updateState,
} from "./update.ts";

const WEB_ADDRESS = "https://rodeo.build";
/** The desktop app's downloads: its releases on GitHub, for the browser's start hub. */
const DESKTOP_RELEASES = "https://github.com/rodeobuild/rodeo/releases?q=desktop-v&expanded=true";
/** How long after start the quiet check waits, so it never touches start-up. */
const QUIET_CHECK_DELAY_MS = 20_000;

/** The running version and whether this copy can replace itself, from the shell; null when the shell can't say. */
async function running(): Promise<{ version: string; updates: boolean } | null> {
  const s = shell();
  if (!s) return null;
  try {
    const info = await s.call("shell_info", {});
    return { version: info.version, updates: info.updates === true };
  } catch {
    return null;
  }
}

/** The version being downloaded, and the one downloaded and waiting for a restart. */
let fetching: string | null = null;
let fetched: string | null = null;
/** Takes away the notice now showing for an update (offered, ready or failed), so there is one at a time. */
let clearNotice: () => void = () => {};

function show(message: string, label: string, run: () => void, closed?: () => void): void {
  clearNotice();
  clearNotice = notice(message, [{ label, primary: true, run }], closed);
}

/** The update could not be had from inside the app: the download page still can. */
function failed(newer: DesktopRelease, err: unknown): void {
  console.error(err);
  show("Rodeo couldn't install the update.", "Open Download Page", () => {
    clearNotice();
    openOutside(newer.url);
  });
}

/** Downloads the newer version through the shell, showing how far it has got, then offers the restart. */
async function update(newer: DesktopRelease): Promise<void> {
  const s = shell();
  if (!s || fetching !== null) return;
  if (fetched === newer.version) {
    offerRestart(newer);
    return;
  }
  clearNotice();
  fetching = newer.version;
  const progress = working(progressText(newer.version, 0, null));
  const stop = s.on("update", (p) => progress.say(progressText(newer.version, p.received, p.total)));
  try {
    await s.call("update_fetch", { version: newer.version });
  } catch (err) {
    failed(newer, err);
    return;
  } finally {
    stop();
    progress.done();
    fetching = null;
  }
  fetched = newer.version;
  offerRestart(newer);
}

/** The downloaded version waits for the user's word: restarting is theirs to choose, and can wait. */
function offerRestart(newer: DesktopRelease): void {
  show(`Rodeo ${newer.version} is ready to install`, "Restart Now", () => void restart(newer));
}

let installing = false;

/** Deals with unsaved changes as closing does, then has the shell install the update and start the app again. */
async function restart(newer: DesktopRelease): Promise<void> {
  const s = shell();
  if (!s || installing || !(await unsavedSettled("restart"))) return;
  installing = true;
  clearNotice();
  // stays until the app goes away: installing can wait on the system asking for a password
  const progress = working(`Installing Rodeo ${newer.version}…`);
  try {
    await s.call("update_install", {});
  } catch (err) {
    fetched = null;
    progress.done();
    failed(newer, err);
  } finally {
    installing = false;
  }
}

/** Help > Check for Updates…: says what it found, and offers the newer version when there is one. */
async function checkByHand(): Promise<void> {
  if (!online()) {
    toast(NEEDS_INTERNET, "info");
    return;
  }
  const here = await running();
  if (here === null) {
    toast("Rodeo couldn't tell which version this is.", "info");
    return;
  }
  const got = await fetchReleases();
  if (got === null) {
    toast("Rodeo couldn't check for updates just now. Try again later.", "info");
    return;
  }
  const newer = newestDesktopRelease(got.list, here.version);
  if (newer === null) {
    toast(`Rodeo ${here.version} is the newest version.`, "info");
    return;
  }
  if (fetched === newer.version) {
    offerRestart(newer);
    return;
  }
  const go = await showDialog<true>({
    title: `Rodeo ${newer.version} is available`,
    okLabel: here.updates ? "Update" : "Open Download Page",
    cancelLabel: "Not Now",
    body: [h("p", { cls: "menu-dialog-text", text: `You have ${here.version}. Updating is your choice: this version keeps working.` })],
    check: () => ({ value: true }),
  });
  if (go !== true) return;
  if (here.updates) void update(newer);
  else openOutside(newer.url);
}

/**
 * The start-up check: a newer version is offered in a notice with an Update button, never a dialog, until
 * the notice is closed (that version is then not offered again). A copy that can't replace itself gets one
 * toast per version, pointing at the Help menu.
 */
async function quietCheck(): Promise<void> {
  const state = updateState();
  if (!state.auto || !online() || Date.now() - state.checkedAt < CHECK_EVERY_MS) return;
  const here = await running();
  if (here === null) return;
  saveUpdateState({ checkedAt: Date.now() });
  const got = await fetchReleases();
  if (got === null) return;
  const newer = newestDesktopRelease(got.list, here.version);
  if (newer === null || newer.version === updateState().offered) return;
  if (!here.updates) {
    saveUpdateState({ offered: newer.version });
    toast(`Rodeo ${newer.version} is available (Help › Check for Updates…)`, "info");
    return;
  }
  if (fetching !== null || fetched !== null) return;
  show(
    `Rodeo ${newer.version} is available`,
    "Update",
    () => void update(newer),
    () => saveUpdateState({ offered: newer.version }),
  );
}

if (inMobileShell()) {
  // a phone or tablet: the App Store or Google Play brings new versions, so nothing here checks for them
  registerMenu("Help", () => [{ label: "Rodeo on the Web…", run: () => openOutside(WEB_ADDRESS) }]);
  void tellIfStopped();
} else if (inShell()) {
  registerMenu("Help", () => [
    { label: "Rodeo on the Web…", run: () => openOutside(WEB_ADDRESS) },
    { label: "Check for Updates…", run: () => void checkByHand() },
    {
      label: "Check for Updates Automatically",
      checked: () => updateState().auto,
      run: () => saveUpdateState({ auto: !updateState().auto }),
    },
  ]);
  window.setTimeout(() => void quietCheck(), QUIET_CHECK_DELAY_MS);
  // the page before this one was ended by the system (out of memory) and loaded again: say so
  void tellIfStopped();
} else if (!COARSE && !new URLSearchParams(location.search).has("embed")) {
  // a browser on a computer (not a phone or a touch-only device, nor an embed) offers the app's download in the start hub's footer
  registerWelcome(
    () =>
      h("a", {
        cls: "hub-link",
        text: "Desktop app",
        attrs: {
          href: DESKTOP_RELEASES,
          target: "_blank",
          rel: "noopener",
          title: "Rodeo as an app for Mac, Windows and Linux: works with no internet connection",
        },
      }),
    "foot",
  );
}
