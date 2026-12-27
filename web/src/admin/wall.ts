// The names on the sponsor wall (/sponsors), under Funding and sponsor. A name typed on the donation
// page waits here until it is shown or hidden; one added by hand is on the wall at once. Each name can
// be reworded, moved between the monthly and the one-off ones, or deleted, and each change is saved as
// it is made.

import { h } from "../app/dom.ts";
import { errorMessage } from "../app/toast.ts";
import { adminApi } from "../platform/api.ts";
import type { AdminWallName, WallKind } from "../platform/protocol.ts";
import { day } from "./format.ts";
import { card, emptyView, errorView, loadingView, section } from "./ui.ts";

const KINDS: readonly { readonly id: WallKind; readonly label: string }[] = [
  { id: "month", label: "Every month" },
  { id: "once", label: "One-off" },
];
const NAME_MAX = "40";

function kindSelect(value: WallKind, label: string): HTMLSelectElement {
  const select = h("select", { cls: "adm-input", attrs: { "aria-label": label } }, ...KINDS.map((k) => h("option", { text: k.label, value: k.id })));
  select.value = value;
  return select;
}

function button(text: string, cls: string, run: () => void): HTMLButtonElement {
  const b = h("button", { cls: `adm-btn ${cls}`, text, attrs: { type: "button" } });
  b.addEventListener("click", run);
  return b;
}

/** `waiting` is told how many names wait, whenever the list is fetched. */
export function wallSection(signal: AbortSignal, waiting: (n: number) => void): HTMLElement {
  const error = h("p", { cls: "adm-error", attrs: { role: "alert" }, hidden: true });
  const list = h("div", { cls: "adm-wall" }, loadingView());
  // a disabled fieldset disables every control in it, so nothing is sent twice while a change is saved
  const root = h("fieldset", { cls: "adm-wall-set" });

  const load = async (): Promise<void> => {
    try {
      const names = await adminApi.wall();
      if (signal.aborted) return;
      waiting(names.filter((n) => n.status === "waiting").length);
      list.replaceChildren(...groups(names));
    } catch (err) {
      if (!signal.aborted) list.replaceChildren(errorView(err));
    }
  };

  /** Saves one change, then shows the list as the server has it. False when it failed: the reason shows. */
  const change = async (save: () => Promise<void>): Promise<boolean> => {
    if (root.disabled) return false;
    root.disabled = true;
    error.hidden = true;
    let saved = false;
    try {
      await save();
      saved = true;
    } catch (err) {
      error.textContent = errorMessage(err);
      error.hidden = false;
    }
    await load();
    root.disabled = false;
    return saved;
  };

  const row = (n: AdminWallName): HTMLElement => {
    const name = h("input", { cls: "adm-input", value: n.name, attrs: { type: "text", maxlength: NAME_MAX, autocomplete: "off", spellcheck: "false", "aria-label": "Name" } });
    name.addEventListener("change", () => void change(() => adminApi.wallChange(n.id, { name: name.value })));
    const kind = kindSelect(n.kind, `Where ${n.name} goes`);
    kind.addEventListener("change", () => void change(() => adminApi.wallChange(n.id, { kind: kind.value as WallKind })));
    const show = button("Show", n.status === "waiting" ? "primary" : "", () => void change(() => adminApi.wallChange(n.id, { name: name.value, status: "shown" })));
    const hide = button("Hide", "", () => void change(() => adminApi.wallChange(n.id, { status: "hidden" })));
    const remove = button("Delete", "ghost danger", () => {
      if (window.confirm(`Delete “${n.name}”? It can't be brought back.`)) void change(() => adminApi.wallRemove(n.id));
    });
    return h(
      "div",
      { cls: "adm-wall-row" },
      name,
      kind,
      h("span", { cls: "adm-muted", text: n.ended ? `stopped ${day(n.ended)}` : day(n.at) }),
      h("span", { cls: "adm-wall-do" }, n.status === "shown" ? null : show, n.status === "hidden" ? null : hide, remove),
    );
  };

  const groups = (names: readonly AdminWallName[]): HTMLElement[] => {
    if (names.length === 0) return [emptyView("No names yet. A name typed on the donation page waits here for your yes.")];
    const of = (title: string, status: AdminWallName["status"]): HTMLElement[] => {
      const some = names.filter((n) => n.status === status);
      return some.length > 0 ? [h("h4", { cls: "adm-fund-title", text: `${title} (${some.length})` }), ...some.map(row)] : [];
    };
    return [...of("Waiting for your yes", "waiting"), ...of("On the wall", "shown"), ...of("Hidden", "hidden")];
  };

  const newName = h("input", { cls: "adm-input", attrs: { type: "text", maxlength: NAME_MAX, autocomplete: "off", spellcheck: "false", placeholder: "Name", "aria-label": "Name to add" } });
  const newKind = kindSelect("once", "Where the new name goes");
  const add = async (): Promise<void> => {
    if (newName.value.trim() === "") return newName.focus();
    if (await change(() => adminApi.wallAdd(newName.value, newKind.value as WallKind))) newName.value = "";
  };
  newName.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void add();
  });

  root.append(h("div", { cls: "adm-wall-add" }, newName, newKind, button("Add", "", () => void add())), error, list);
  void load();
  return section("Sponsor wall", null, card("Names", root));
}
