// The start hub in the iPhone and iPad app (features/touch): the same page as the browser's, with the
// words that do not fit an app dropped. Done in script at start-up for the mobile shell only, in the
// same elements, so the browser's page and its translations are untouched.

import { inMobileShell } from "../../platform/shell.ts";

/** The browser's text, by its selector, and the app's text for it (null: the element is hidden). */
const BY_SELECTOR: readonly [selector: string, text: string | null][] = [
  [".hub-title", "Draw and model."],
  [".hub-tagline", "Open any CAD file. Free and open source."],
  [".hub-fine", "Files you open stay on this device."],
];

/** Puts the app's wording into the start hub, when the editor runs in the app on a phone or tablet. */
export function appHub(): void {
  if (!inMobileShell()) return;
  for (const [selector, text] of BY_SELECTOR) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (text === null) el.hidden = true;
      else el.textContent = text;
    }
  }
}
