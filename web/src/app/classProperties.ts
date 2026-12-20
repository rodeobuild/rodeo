// Edit Class…: a class's attributes, RenderWorks texture and text style, for one class or several at
// once. A field the classes differ in shows "Varies" and stays as each has it unless it is changed.
// Tools > Organization… and the Navigation panel's class menu both open it; each applies what it
// returns in its own undo step (or with the dialog's OK).

import type { Attributes, VwxDocument } from "@rodeo.build/vwx";
import { h } from "./dom.ts";
import { showDialog } from "./menubar.ts";
import { classAttributeControls } from "./panels/objectInfo.ts";

const VARIES = "Varies";

export interface ClassProps {
  readonly name: string;
  /** null for a class whose record has no attributes: they are not edited */
  readonly attrs: Attributes | null;
  /** a RenderWorks texture's name index, 0 for none */
  readonly texture: number;
  /** a text style's name index, 0 for none */
  readonly textStyle: number;
}

export interface ClassEdits {
  /** each class's attributes as the dialog leaves them, in the order given (null where there were none) */
  readonly attrs: (Attributes | null)[];
  /** the texture to set on every class, or null to leave each as it is */
  readonly texture: number | null;
  /** the text style to set on every class, or null to leave each as it is */
  readonly textStyle: number | null;
}

/** The attributes that differ between `before` and `after`, or null for none. */
export function changedAttrs(before: Attributes | null, after: Attributes | null): Partial<Attributes> | null {
  if (!before || !after) return null;
  const out: Partial<Attributes> = {};
  for (const k of Object.keys(after) as (keyof Attributes)[]) if (after[k] !== before[k]) out[k] = after[k];
  return Object.keys(out).length ? out : null;
}

/** A select over the drawing's resources of one kind: None, then each by name; "Varies" when the classes differ. */
function resourceSelect(label: string, items: readonly { index: number; name: string }[], values: readonly number[]): { el: HTMLSelectElement; changed: () => number | null } {
  const noun = label.toLowerCase();
  const shared = values.every((v) => v === values[0]) ? values[0] : null;
  const el = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select org-texture", attrs: { "aria-label": label } },
    ...(shared === null ? [h("option", { value: "", text: VARIES, attrs: { disabled: "" } })] : []),
    h("option", { value: "0", text: "None" }),
    ...items.map((t) => h("option", { attrs: { translate: "no", value: String(t.index) }, text: t.name })),
    ...(shared && !items.some((t) => t.index === shared) ? [h("option", { value: String(shared), text: `${noun} #${shared}` })] : []),
  );
  el.value = shared === null ? "" : String(shared);
  let touched = false;
  el.addEventListener("change", () => (touched = true));
  return { el, changed: () => (touched ? Number(el.value) : null) };
}

/** Edit Class…: the dialog over `classes`; resolves to what it changed, or null when cancelled. */
export function classPropertiesDialog(doc: VwxDocument, classes: readonly ClassProps[]): Promise<ClassEdits | null> {
  const textures = doc
    .resources()
    .filter((r) => r.kind === "texture")
    .sort((a, b) => a.name.localeCompare(b.name));
  const styles = doc
    .resources()
    .filter((r) => r.kind === "text-style")
    .sort((a, b) => a.name.localeCompare(b.name));
  // each class's own copy: the controls change these, and only what they change is applied
  const attrs = classes.map((c) => (c.attrs ? { ...c.attrs } : null));
  const withAttrs = attrs.filter((a): a is Attributes => a !== null);
  const texture = resourceSelect("Texture", textures, classes.map((c) => c.texture));
  const textStyle = resourceSelect("Text style", styles, classes.map((c) => c.textStyle));
  const title = classes.length === 1 ? `Edit Class: ${classes[0].name.trim() || "New class"}` : `Edit ${classes.length} Classes`;
  return showDialog<ClassEdits>({
    title,
    okLabel: "OK",
    cls: "org-class-dialog",
    body: [
      classAttributeControls(doc, withAttrs),
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Texture" }), texture.el),
      h("p", { cls: "muted", text: textures.length ? "Objects whose texture is set to the class's show it in 3D." : "This drawing has no textures yet." }),
      h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Text style" }), textStyle.el),
      h("p", { cls: "muted", text: styles.length ? "Texts set to Class Text Style follow it." : "This drawing has no text styles yet." }),
    ],
    check: () => ({ value: { attrs, texture: texture.changed(), textStyle: textStyle.changed() } }),
  });
}
