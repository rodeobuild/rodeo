// The Rhino host: the Python scripts written for Rhino that are installed (Plug-ins > Install Plug-in)
// run here with the Rhino library (lib/) on the same vs-based machinery as the Vectorworks scripts.
// Each .py file of a package that Rhino knows (fileKind) is one script: a Plug-ins menu row, and a
// command named by the file's name. Its print output goes to the console, and an error is shown with
// its line number.

import { registerGuestHost, type GuestCommand } from "../../cadplugins/hosts.ts";
import { fileKind } from "../../cadplugins/kinds.ts";
import type { Package } from "../../cadplugins/store.ts";
import type { Row } from "../../../app/menu.ts";
import { showAlert } from "../../plugins/ui.ts";
import { runScript, type RunEvents } from "../runner.ts";
import "./asks.ts";
import { grasshopperRows } from "./grasshopper.ts";

/** The packages of Rhino plug-ins that are turned on, as the host was last loaded with them. */
let enabled: readonly Package[] = [];

/** The Rhino scripts of the enabled packages: each file's path, its text, and the package's other Python files. */
function scripts(): { name: string; path: string; text: string; modules: Record<string, string> }[] {
  const out: { name: string; path: string; text: string; modules: Record<string, string> }[] = [];
  for (const pkg of enabled) {
    const py = Object.entries(pkg.files).filter(([path]) => /\.py$/i.test(path));
    for (const [path, text] of py) {
      if (fileKind(path, text).host !== "rhino") continue;
      const modules = Object.fromEntries(py.filter(([other]) => other !== path));
      out.push({ name: (path.split("/").pop() ?? path).replace(/\.py$/i, ""), path, text, modules });
    }
    // RhinoScript files (.rvb): each is a script too, translated to Python as it runs
    for (const [path, text] of Object.entries(pkg.files)) {
      if (!/\.rvb$/i.test(path) || text.startsWith("base64:")) continue;
      out.push({ name: (path.split("/").pop() ?? path).replace(/\.rvb$/i, ""), path, text, modules: Object.fromEntries(py) });
    }
  }
  return out;
}

const events: RunEvents = {
  print(_kind, text) {
    console.log(text);
  },
};

/** Runs one script; an error is shown with its line number. */
async function run(script: { name: string; path: string; text: string; modules: Record<string, string> }): Promise<void> {
  const outcome = await runScript(script.text, script.path, events, undefined, { dialect: "rhino", modules: script.modules });
  if (outcome.error) {
    const where = outcome.error.line ? ` (line ${outcome.error.line})` : "";
    await showAlert("Rhino script", `${script.name}: ${outcome.error.name}: ${outcome.error.message}${where}`);
  }
}

registerGuestHost({
  id: "rhino",
  load(packages) {
    enabled = packages.filter((p) => p.host === "rhino" && p.enabled);
  },
  menu(): Row[] {
    // the scripts, then the Grasshopper definitions, each opening its panel of sliders and settings
    const rows: Row[] = scripts().map((s) => ({ label: s.name, run: () => void run(s) }));
    const definitions = grasshopperRows(enabled);
    if (rows.length && definitions.length) rows.push("-");
    return [...rows, ...definitions];
  },
  commands(): readonly GuestCommand[] {
    return scripts().map((s) => ({ name: s.name, run: () => run(s) }));
  },
});
