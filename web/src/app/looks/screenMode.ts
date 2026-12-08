// Photoshop's screen modes (F, the slot at the foot of the toolbar) and Tab / Shift+Tab hiding the
// panels. The mode and the hidden parts are data attributes on the root element; screenMode.css
// takes the parts away, and the drawing takes the space it gets (its canvas follows its size).
// Full Screen Mode asks the browser for its own full screen too, and Escape or leaving that goes back.

import "./screenMode.css";
import { appContext } from "../ext.ts";
import { currentPaper, setPaper } from "../renderer.ts";
import { refreshButtons } from "./commands.ts";

export type ScreenMode = "standard" | "menu" | "full";

/** The screen mode in use. */
let mode: ScreenMode = "standard";
/** Tab: the toolbar, the options bar and every panel are hidden */
let panelsHidden = false;
/** Shift+Tab: the panels on the right are hidden */
let rightHidden = false;
/** the drawing's paper colour before Full Screen Mode made it black, put back when it ends */
let paperBefore: string | null = null;

/** The screen mode in use. */
export function screenMode(): ScreenMode {
  return mode;
}

/** Changes the screen mode. */
export function setScreenMode(m: ScreenMode): void {
  if (m === mode) return;
  const was = mode;
  mode = m;
  if (m === "full" && was !== "full") {
    // Full Screen Mode: a black pasteboard around the drawing, and the browser's own full screen
    paperBefore = currentPaper();
    setPaper("#000000");
    void enterBrowserFullScreen();
  } else if (was === "full") {
    setPaper(paperBefore);
    paperBefore = null;
    void leaveBrowserFullScreen();
  }
  apply();
}

/** The next screen mode, as F goes round them: Standard, With Menu Bar, Full Screen, then Standard. */
export function nextScreenMode(): void {
  setScreenMode(mode === "standard" ? "menu" : mode === "menu" ? "full" : "standard");
}

/** Tab: hides the toolbar, the options bar and every panel, or shows them again. */
export function togglePanels(): void {
  panelsHidden = !panelsHidden;
  apply();
}

/** Shift+Tab: hides the panels on the right, or shows them again. */
export function toggleRightPanels(): void {
  rightHidden = !rightHidden;
  apply();
}

/** Writes the mode and the hidden parts onto the root element, then has the buttons and the drawing follow. */
function apply(): void {
  const root = document.documentElement;
  if (mode === "standard") delete root.dataset.screen;
  else root.dataset.screen = mode;
  if (panelsHidden) root.dataset.hidePanels = "on";
  else delete root.dataset.hidePanels;
  if (rightHidden) root.dataset.hideRight = "on";
  else delete root.dataset.hideRight;
  refreshButtons();
  appContext()?.requestDraw();
}

/** The browser's full screen request while it is being granted, so leaving can wait for it. */
let fullScreenRequest: Promise<void> | null = null;

/** Asks the browser for its full screen. Refused (or not allowed): the layout still goes full, without the browser's. */
async function enterBrowserFullScreen(): Promise<void> {
  const root = document.documentElement;
  if (!document.fullscreenEnabled || !root.requestFullscreen) return;
  fullScreenRequest = root.requestFullscreen().catch(() => {
    // refused, as headless browsers and some embeds do: the window's layout is still full screen
  });
  await fullScreenRequest;
}

/** Leaves the browser's full screen, if it is in one (a request still being granted is waited for first). */
async function leaveBrowserFullScreen(): Promise<void> {
  await fullScreenRequest;
  fullScreenRequest = null;
  if (!document.fullscreenElement) return;
  await document.exitFullscreen().catch(() => {
    // already out
  });
}

// the browser's full screen ended by itself (Escape in the browser): back to Standard
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && mode === "full") setScreenMode("standard");
});

// Escape in Full Screen Mode (where the browser keeps no full screen, or passed the key on): back to Standard
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && mode === "full" && !e.defaultPrevented) {
    e.preventDefault();
    setScreenMode("standard");
  }
});
