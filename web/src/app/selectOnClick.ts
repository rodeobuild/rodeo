// A click into a number's field selects the number, so what is typed next replaces it ("2700 mm" to
// 2400) instead of landing in the middle of it. A second click puts the caret where it is, and a drag
// selects as it always has. Rodeo's own layout only: a Work Like layout's fields do what its program's do.

import { ownLayout } from "./ownLayout.ts";

const NUMBERS = 'input.num, input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]';

export function installSelectOnClick(): void {
  let entering: HTMLInputElement | null = null;
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target instanceof HTMLInputElement && e.target.matches(NUMBERS) ? e.target : null;
      entering = el && el !== document.activeElement && ownLayout() ? el : null;
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      const el = entering;
      entering = null;
      if (!el || e.target !== el || document.activeElement !== el) return;
      // a number field tells no caret (null both ends): it is always the plain click
      if (el.selectionStart === el.selectionEnd) el.select();
    },
    true,
  );
}
