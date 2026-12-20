// File > Project Info…: the drawing's project data (project name, client, date, ID, address), kept in the
// drawing whether or not it has a title block (titleBlockData.ts), and the active sheet's number and
// title, which are the sheet layer's own. Linked texts (textFields.ts) follow the change in the same
// undo step. Date, status and revision per sheet are in Title Block Manager.

import { attempt } from "./commands.ts";
import { h } from "./dom.ts";
import { showDialog } from "./menubar.ts";
import { store } from "./state.ts";
import { PROJECT_FIELDS, projectData, setProjectData } from "./titleBlockData.ts";
import "./titleBlockManager.css";

interface Entry {
  readonly name: string;
  readonly input: HTMLInputElement;
}

function row(name: string, value: string): Entry {
  const input = h("input", { cls: "menu-dialog-input tb-input", value, attrs: { type: "text", "aria-label": name, spellcheck: "false" } });
  return { name, input };
}

/** Opens Project Info, then applies what was entered. */
export async function projectInfo(): Promise<void> {
  const doc = store.session?.doc;
  if (!doc) return;
  const data = projectData(doc);
  const project = PROJECT_FIELDS.map((name) => row(name, data[name] ?? ""));
  const layer = doc.layers().find((l) => l.id === store.activeLayerId);
  const sheet = layer?.kind === "sheet" ? layer : null;
  const number = sheet ? row("Sheet Number", sheet.name) : null;
  const title = sheet ? row("Sheet Title", sheet.title) : null;
  const fields = (rows: readonly Entry[]): HTMLElement => h("div", { cls: "tb-fields" }, ...rows.map((e) => h("label", { cls: "tb-row" }, h("span", { cls: "tb-label", text: e.name }), e.input)));

  const result = await showDialog<{ project: Record<string, string>; sheet: { number: string; title: string } | null }>({
    title: "Project Info",
    okLabel: "Apply",
    cls: "tb-dialog",
    body: sheet && number && title
      ? [
          h("p", { cls: "tb-head" }, h("strong", { text: "Project" })),
          fields(project),
          h("p", { cls: "tb-head" }, h("strong", { text: "Sheet" })),
          fields([number, title]),
        ]
      : [h("p", { cls: "tb-head" }, h("strong", { text: "Project" })), fields(project)],
    check: () => {
      const values: Record<string, string> = {};
      for (const e of project) values[e.name] = e.input.value.trim();
      const n = number?.input.value.trim() ?? null;
      if (number && n === "") return { error: "A sheet needs a number.", focus: number.input };
      const same = PROJECT_FIELDS.every((name) => (values[name] ?? "") === (data[name] ?? "")) && (!sheet || (n === sheet.name && title?.input.value.trim() === sheet.title));
      if (same) return { error: "Nothing has been changed." };
      return { value: { project: values, sheet: sheet && number && title ? { number: n ?? "", title: title.input.value.trim() } : null } };
    },
  });
  if (!result) return;
  attempt("Project Info", (s) =>
    s.batch(() => {
      setProjectData(s, result.project);
      const now = result.sheet && sheet ? s.doc.layers().find((l) => l.id === sheet.id) : undefined;
      if (result.sheet && now && (result.sheet.number !== now.name || result.sheet.title !== now.title)) s.renameLayer(now.id, result.sheet.number, result.sheet.title);
    }),
  );
}
