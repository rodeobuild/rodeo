// The small builders Object Info's sections are made of: a section, a labelled field, a drop-down, a check
// box and a name-and-control row. Shared with drawingInfo.ts, so the drawing's own settings line up with a
// selected object's fields (the same label column and field column).

import { h } from "../dom.ts";
import { foldingSection } from "./sections.ts";

export function section(title: string, ...children: Node[]): HTMLElement {
  return foldingSection("objectInfo", title, ...children);
}

/** A labelled field; `i18n` is the key its label is translated by where the word alone means something else ("Scale", to resize). */
export function field(label: string, control: Node, i18n?: string): HTMLElement {
  return h("label", { cls: "field" }, h("span", { cls: "field-label", text: label, attrs: i18n ? { "data-i18n": i18n } : {} }), control);
}

export function selectInput(
  options: readonly { value: string; label: string; disabled?: boolean; own?: boolean }[],
  current: string,
  onChange: (v: string) => void,
): HTMLSelectElement {
  const sel = h(
    "select",
    { cls: "select" },
    // `own`: a name from the drawing, shown as it is in any language
    ...options.map((o) => h("option", { text: o.label, disabled: o.disabled, attrs: o.own ? { translate: "no", value: o.value } : { value: o.value } })),
  );
  sel.value = current;
  sel.addEventListener("change", () => {
    if (sel.value !== "") onChange(sel.value);
  });
  return sel;
}

export function checkBox(checked: boolean, commit: (v: boolean) => boolean): HTMLInputElement {
  const box = h("input", { attrs: { type: "checkbox" }, checked });
  box.addEventListener("change", () => {
    if (!commit(box.checked)) box.checked = checked;
  });
  return box;
}

/** A compact row: the name on the left, its control on the right. `cls` adds a row variant (a narrow control: info-row-vp). */
export function infoRow(name: string, control: Node, cls = ""): HTMLElement {
  // a drop-down inside a label is named by its chosen option too ("Cable CAT6"): name it by the row, so it is found by that
  if ((control instanceof HTMLSelectElement || control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) && !control.hasAttribute("aria-label")) control.setAttribute("aria-label", name);
  return h("label", { cls: `info-row${cls ? ` ${cls}` : ""}` }, h("span", { cls: "info-name", text: name, title: name }), control);
}
