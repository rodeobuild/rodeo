// A message with the buttons a plug-in asked for (OK; Yes, No, Cancel; Abort, Retry, Ignore…), in
// the editor's own dialog style. Esc gives the button marked `cancel`, Enter the one marked `primary`.

import { h } from "../../app/dom.ts";
import { dismissDialog } from "../../app/motion.ts";

export interface Choice<T> {
  readonly label: string;
  readonly value: T;
  readonly primary?: boolean;
  readonly cancel?: boolean;
}

let counter = 0;

/** Shows `text` under `title` and resolves with the chosen button's value. */
export function chooseButton<T>(title: string, text: string, choices: readonly Choice<T>[]): Promise<T> {
  return new Promise((resolve) => {
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const backdrop = h("div", { cls: "menu-dialog-backdrop" });
    const titleId = `guest-choice-${++counter}`;
    const finish = (value: T): void => {
      document.removeEventListener("keydown", onKey, true);
      dismissDialog(backdrop);
      if (returnFocus?.isConnected) returnFocus.focus();
      resolve(value);
    };
    const escape = choices.find((c) => c.cancel) ?? choices[choices.length - 1];
    const main = choices.find((c) => c.primary) ?? choices[0];
    const buttons = choices.map((c) => {
      const b = h("button", { cls: c === main ? "btn primary" : "btn", text: c.label, attrs: { type: "button" } });
      b.addEventListener("click", () => finish(c.value));
      return b;
    });
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && escape) {
        e.preventDefault();
        e.stopPropagation();
        finish(escape.value);
      } else if (e.key === "Enter" && main && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        e.stopPropagation();
        finish(main.value);
      } else if (!backdrop.contains(e.target as Node)) e.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    const box = h(
      "div",
      { cls: "menu-dialog", attrs: { role: "alertdialog", "aria-modal": "true", "aria-labelledby": titleId } },
      h("h2", { cls: "menu-dialog-title", text: title, attrs: { id: titleId } }),
      h("p", { cls: "pi-alert", text, attrs: { translate: "no", style: "white-space: pre-wrap; max-height: 50vh; overflow: auto" } }),
      h("div", { cls: "menu-dialog-actions" }, ...buttons),
    );
    backdrop.append(box);
    document.body.append(backdrop);
    buttons[choices.indexOf(main as Choice<T>)]?.focus();
  });
}
