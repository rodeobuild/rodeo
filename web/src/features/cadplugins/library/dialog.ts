// The Plug-ins menu's two GitHub dialogs: Plug-in Library… (the starter list in entries.ts, one row per
// plug-in) and Install from GitHub… (one text field). The fetching is in github.ts. Plain DOM, classes
// prefixed lib-.

import { h } from "../../../app/dom.ts";
import { showDialog } from "../../../app/menubar.ts";
import { errorMessage } from "../../../app/toast.ts";
import { showAlert } from "../../plugins/ui.ts";
import { LIBRARY, type LibraryEntry } from "./entries.ts";
import { installFromGitHub, installPlan, planGitHub, type GitHubPlan } from "./github.ts";
import "./library.css";

type Program = LibraryEntry["program"];

const PROGRAMS: readonly [Program, string][] = [
  ["autolisp", "AutoCAD LISP"],
  ["sketchup", "SketchUp"],
  ["rhino", "Rhino"],
];

/** One plug-in's row: its name, author and licence, what it does, a link to its source, and Install. */
function entryRow(e: LibraryEntry): HTMLElement {
  const error = h("p", { cls: "lib-error", attrs: { role: "alert" }, hidden: true });
  const install = h("button", { cls: "btn small", text: "Install", attrs: { type: "button" } });
  const source = h("a", {
    cls: "lib-source",
    text: "Source",
    attrs: { href: `https://github.com/${e.repo}`, target: "_blank", rel: "noopener" },
  });
  install.addEventListener("click", () => {
    install.disabled = true;
    install.textContent = "Installing…";
    error.hidden = true;
    installFromGitHub(`${e.repo}/${e.path}@${e.ref}`).then(
      (res) => {
        if (res.failed.length) {
          error.textContent = `Some files didn't arrive: ${res.failed[0]}`;
          error.hidden = false;
          install.disabled = false;
          install.textContent = "Install";
          return;
        }
        install.textContent = "Installed";
      },
      (err: unknown) => {
        error.textContent = errorMessage(err);
        error.hidden = false;
        install.disabled = false;
        install.textContent = "Install";
      },
    );
  });
  return h(
    "div",
    { cls: "lib-row", attrs: { role: "listitem" } },
    h(
      "div",
      { cls: "lib-main" },
      h(
        "div",
        { cls: "lib-title" },
        h("span", { cls: "lib-name", text: e.name, attrs: { translate: "no" } }),
        h("span", { cls: "lib-meta muted", text: `${e.author} · ${e.licence}` }),
      ),
      h("p", { cls: "lib-about", text: e.about }),
      h("p", { cls: "lib-adds muted", text: `Adds ${e.adds}.` }),
      error,
    ),
    h("div", { cls: "lib-actions" }, source, install),
  );
}

/** Plug-ins menu › Plug-in Library…: the starter list, one program at a time. */
export async function openLibrary(): Promise<void> {
  let program: Program = "autolisp";
  const buttons = PROGRAMS.map(([id, label]) => {
    const b = h("button", { cls: "btn small lib-filter", text: label, attrs: { type: "button", "aria-pressed": "false" } });
    b.addEventListener("click", () => {
      program = id;
      paint();
    });
    return { id, b };
  });
  const list = h("div", { cls: "lib-list", attrs: { role: "list" } });
  const paint = (): void => {
    for (const { id, b } of buttons) {
      const on = id === program;
      b.classList.toggle("lib-filter-on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    list.replaceChildren(...LIBRARY.filter((e) => e.program === program).map(entryRow));
  };
  paint();
  await showDialog<true>({
    title: "Plug-in Library",
    okLabel: "Close",
    cls: "lib-dialog",
    body: [
      h("p", { cls: "lib-note", text: "Open-source plug-ins, fetched from their authors' repositories on GitHub. Only install ones you trust." }),
      h("div", { cls: "lib-filters", attrs: { role: "group", "aria-label": "Program" } }, ...buttons.map((x) => x.b)),
      list,
    ],
    check: () => ({ value: true }),
  });
}

/** Installs a plan after showing what it leaves out, if anything. */
async function installChecked(plan: GitHubPlan): Promise<void> {
  if (plan.left.length) {
    const go = await showDialog<true>({
      title: "Install from GitHub",
      okLabel: "Install",
      cls: "lib-dialog",
      body: [
        h("p", { cls: "lib-note", text: `These files are left out (${plan.left.length}):` }),
        h("ul", { cls: "lib-left" }, ...plan.left.map((line) => h("li", { text: line }))),
      ],
      check: () => ({ value: true }),
    });
    if (go === null) return;
  }
  try {
    const res = await installPlan(plan);
    if (res.failed.length) await showAlert("Install from GitHub", `Some files didn't arrive:\n\n${res.failed.join("\n")}`);
  } catch (err) {
    await showAlert("Install from GitHub", errorMessage(err));
  }
}

/** Plug-ins menu › Install from GitHub…: one repository, folder or file, from a name or a GitHub link. */
export async function openInstallFromGitHub(): Promise<void> {
  const input = h("input", {
    attrs: { type: "text", autocomplete: "off", spellcheck: "false", "aria-label": "owner/repo, or a GitHub link" },
  });
  const text = await showDialog<string>({
    title: "Install from GitHub",
    okLabel: "Install",
    cls: "lib-dialog",
    body: [h("label", { cls: "lib-field" }, h("span", { cls: "lib-field-label", text: "owner/repo, or a GitHub link" }), input)],
    check: () => {
      const value = input.value.trim();
      return value ? { value } : { error: "Type owner/repo, or paste a GitHub link." };
    },
  });
  if (text === null) return;
  let plan: GitHubPlan;
  try {
    plan = await planGitHub(text);
  } catch (err) {
    await showAlert("Install from GitHub", errorMessage(err));
    return;
  }
  await installChecked(plan);
}
