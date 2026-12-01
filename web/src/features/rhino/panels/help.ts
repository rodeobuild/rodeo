// Rhino's Help panel (palette "rhHelp"): a command search and Dynamic Help. Typing a command name
// lists the typed commands of the Rhino look (looks/rhino.ts, commandLine.commands) with what each
// runs in Rodeo; Enter or a double-click runs one. Dynamic Help shows the tool that is running and
// its prompt, and a link to the User Guide. Rhino's help pages are not in Rodeo, so the guide is
// Rodeo's own (Help › User Guide).

import { h } from "../../../app/dom.ts";
import { extensionPalettes, registerPalette } from "../../../app/ext.ts";
import { runCommand } from "../../../app/looks/commands.ts";
import { look } from "../../../app/looks/rhino.ts";
import type { Command, LineCommand } from "../../../app/looks/types.ts";
import { t } from "../../../app/i18n.ts";
import { toolDef } from "../../../app/toolbar.ts";
import { store } from "../../../app/state.ts";
import { live, panelRoot, RH_ICON, rowList, searchField } from "./kit.ts";
import "./displayHelp.css";

/** Most results listed at once; a shorter name is more likely what was typed. */
const MAX_RESULTS = 60;
/** Where Dynamic Help's choice is kept, so it stays as the user left it. */
const DYNAMIC_KEY = "openvwx.rhinoDynamicHelp";

/** One typed command: its name, the command it runs (none for options only, such as Zoom) and what it runs, in words. */
interface Hit {
  readonly name: string;
  readonly run: Command | undefined;
  readonly runs: string;
}

/** The typed commands of the Rhino look, read when the panel is used. */
function commandTable(): Hit[] {
  const commands = look.commandLine?.commands ?? {};
  return Object.entries(commands).map(([name, entry]) => {
    // a typed command is a Command, or a LineCommand whose `do` runs it (Zoom has none: Enter's choice stands in)
    const line = !("tool" in entry || "menu" in entry || "palette" in entry || "run" in entry);
    const run: Command | undefined = line ? ((entry as LineCommand).do ?? (entry as LineCommand).enter) : (entry as Command);
    return { name, run, runs: describe(run) };
  });
}

/** What a command runs in Rodeo, as its menu path or the tool's name. */
function describe(run: Command | undefined): string {
  if (!run) return "";
  if ("tool" in run) return t(toolDef(run.tool)?.label ?? run.tool);
  if ("menu" in run) return run.menu;
  if ("palette" in run) return paletteTitle(run.palette);
  return "";
}

/** Rodeo's own palettes as the Rhino look names them; a feature's palette by the title it registered. */
const BUILT_IN: Readonly<Record<string, string>> = { objectInfo: "Properties", navigation: "Layers", attributes: "Attributes", resources: "Resources" };

function paletteTitle(id: string): string {
  const title = BUILT_IN[id] ?? extensionPalettes().find((p) => p.id === id)?.title;
  return title ? t(title) : "";
}

/** Matches for what was typed: names that start with it first, then names that contain it. */
function matches(table: readonly Hit[], text: string): Hit[] {
  if (!text) return [];
  const starts: Hit[] = [];
  const inside: Hit[] = [];
  for (const hit of table) {
    const name = hit.name.toLowerCase();
    if (name.startsWith(text)) starts.push(hit);
    else if (name.includes(text)) inside.push(hit);
  }
  return [...starts, ...inside].slice(0, MAX_RESULTS);
}

function helpPanel(): HTMLElement {
  let query = "";
  let results: Hit[] = [];

  /** Runs a typed command's Rodeo command; a command that only offers options runs nothing. */
  const run = (hit: Hit | undefined): void => {
    if (hit?.run) runCommand(hit.run);
  };

  const list = rowList<Hit>(
    [
      { title: "Command", width: "1fr", cell: (r) => r.name },
      { title: "Runs in Rodeo", width: "1.4fr", cell: (r) => r.runs },
    ],
    {
      key: (r) => r.name,
      open: run,
      empty: () => (query ? t("No command has that name.") : ""),
    },
  );

  const search = searchField((text) => {
    query = text;
    results = matches(commandTable(), text);
    list.set(results);
  });
  // Enter runs the picked result, or the first one
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    run(list.picked()[0] ?? results[0]);
  });

  const searchHead = h("div", { cls: "rh-help-hint", text: t("Type a command name. Enter runs it.") });

  // ---- Dynamic Help: the running tool and its prompt ----
  const dynamicBox = document.createElement("input");
  dynamicBox.type = "checkbox";
  dynamicBox.checked = readDynamic();
  dynamicBox.addEventListener("change", () => {
    writeDynamic(dynamicBox.checked);
    draw();
  });
  const dynamicLabel = h("label", { cls: "rh-help-toggle" }, dynamicBox, h("span", { text: t("Dynamic Help") }));

  const toolLine = h("div", { cls: "rh-help-tool" });
  const promptLine = h("div", { cls: "rh-help-prompt" });
  const guide = h("button", { cls: "rh-help-link", text: t("Open the User Guide"), attrs: { type: "button" } });
  guide.addEventListener("click", () => runCommand({ menu: "Help › User Guide" }));
  const dynamic = h("div", { cls: "rh-help-dynamic" }, toolLine, promptLine, h("div", {}, guide));

  function draw(): void {
    dynamic.hidden = !dynamicBox.checked;
    const tool = store.tool;
    toolLine.textContent = t(toolDef(tool)?.label ?? tool);
    promptLine.textContent = store.hint.trim();
    promptLine.hidden = promptLine.textContent === "";
  }

  live(["tool", "hint"], draw);

  const root = panelRoot("rh-help");
  root.append(searchHead, search, list.el, dynamicLabel, dynamic);
  return root;
}

/** Dynamic Help's saved choice; on when nothing is stored or storage is blocked. */
function readDynamic(): boolean {
  try {
    return localStorage.getItem(DYNAMIC_KEY) !== "off";
  } catch {
    return true;
  }
}

function writeDynamic(on: boolean): void {
  try {
    localStorage.setItem(DYNAMIC_KEY, on ? "on" : "off");
  } catch {
    // storage blocked: the choice lasts for this visit
  }
}

registerPalette({
  id: "rhHelp",
  title: "Help",
  side: "right",
  hidden: true,
  fill: true,
  icon: RH_ICON.help,
  body: helpPanel(),
});
