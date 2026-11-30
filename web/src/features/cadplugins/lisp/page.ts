// The AutoLISP host as the installer and the menus see it (../hosts.ts). The interpreter itself is
// loaded only when a program is installed (session.ts), so a visit with none never fetches it.

import { onDocument } from "../../../app/ext.ts";
import type { Row } from "../../../app/menu.ts";
import { errorMessage, toast } from "../../../app/toast.ts";
import { guestChanged, registerGuestHost, type GuestCommand } from "../hosts.ts";
import type { Package } from "../store.ts";

const runtime = (): Promise<typeof import("./session.ts")> => import("./session.ts");

let installed = false;
let names: string[] = [];
let scripts: string[] = [];

async function refresh(): Promise<void> {
  if (!installed) {
    names = [];
    scripts = [];
  } else {
    try {
      const rt = await runtime();
      names = await rt.commandNames();
      scripts = rt.scriptPaths();
    } catch (err) {
      toast(`AutoLISP couldn't start: ${errorMessage(err)}`);
    }
  }
  guestChanged();
}

const run = (name: string): void => void runtime().then((rt) => rt.runCommand(name));

registerGuestHost({
  id: "autolisp",
  async load(packages: readonly Package[]) {
    installed = packages.length > 0;
    if (installed) (await runtime()).setPackages(packages);
    await refresh();
  },
  menu(): Row[] {
    const rows: Row[] = names.map((name) => ({ label: name, run: () => run(name) }));
    if (scripts.length) {
      if (rows.length) rows.push("-");
      for (const path of scripts) rows.push({ label: `Run ${path.split("/").pop() ?? path}`, run: () => void runtime().then((rt) => rt.runScript(path)) });
    }
    if (!rows.length) rows.push({ label: "No commands: open a drawing to load the programs", enabled: () => false });
    rows.push("-", { label: "Stop the Running Program", run: () => void runtime().then((rt) => rt.stopRunning()) });
    return rows;
  },
  commands(): readonly GuestCommand[] {
    return names.map((name) => ({ name, run: () => run(name) }));
  },
});

// each drawing has its own interpreter: the commands are read again for the one brought to the front
onDocument(() => {
  if (installed) void refresh();
});
