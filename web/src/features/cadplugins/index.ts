// Plug-ins from other CAD programs: Plug-ins > Install Plug-in… (or dropping the files on the window)
// takes AutoLISP programs with their dialogs and scripts, SketchUp extensions, Rhino Python scripts and
// Vectorworks plug-ins, alone or zipped, sorts them by program (kinds.ts), keeps them in this browser
// (store.ts) and hands each to its host (hosts.ts), whose commands then show in the Plug-ins menu and
// at the command line. Files that are compiled or encrypted are named with the reason, never run.

import { onReady, registerFileTaker, registerMenu, registerTypedCommands } from "../../app/ext.ts";
import { h } from "../../app/dom.ts";
import type { Row } from "../../app/menu.ts";
import { showDialog } from "../../app/menubar.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { unzip } from "@rodeo.build/codecs";
import { showAlert } from "../plugins/ui.ts";
import { guestChanged, guestCommands, guestHost, guestHosts } from "./hosts.ts";
import { ending, fileKind, HOST_LABEL, isPluginFile, sortFiles, type HostId, type PickedFile } from "./kinds.ts";
import { listPackages, packageId, putPackage, removePackage, type Package } from "./store.ts";
import "./lisp/page.ts";
import "./ruby/page.ts";
import { openInstallFromGitHub, openLibrary } from "./library/dialog.ts";
import "../plugins/plugins.css";

/** What the file chooser offers: every kind kinds.ts knows, so a refused kind is told why rather than greyed out. */
const ACCEPT = ".lsp,.mnl,.dcl,.scr,.rb,.rbz,.py,.rvb,.gh,.ghx,.vsm,.vst,.vso,.zip,.fas,.vlx,.rbe,.rbs,.rhp,.gha,.rhi,.yak";

/** The most a package's files may come to, in bytes as given: a larger one is refused whole. */
const PACKAGE_LIMIT = 60 * 1024 * 1024;

let packages: Package[] = [];

async function reload(only?: HostId): Promise<void> {
  try {
    packages = await listPackages();
  } catch (err) {
    console.warn("rodeo: installed plug-ins couldn't be read", err);
  }
  for (const host of guestHosts()) {
    if (only && host.id !== only) continue;
    const mine = packages.filter((p) => p.host === host.id && p.enabled);
    // a host with nothing to run isn't started: its language's runtime is only fetched when needed
    if (!mine.length && !only) continue;
    try {
      await host.load(mine);
    } catch (err) {
      toast(`${HOST_LABEL[host.id]} plug-ins couldn't start: ${errorMessage(err)}`);
    }
  }
  guestChanged();
}

/** The files given, with each archive's entries in its place under the archive's name. */
async function expand(files: readonly File[]): Promise<{ picked: PickedFile[]; name: string | undefined }> {
  const picked: PickedFile[] = [];
  let name: string | undefined;
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (fileKind(f.name).role !== "archive") {
      picked.push({ path: f.name, bytes });
      continue;
    }
    name ??= f.name;
    for (const [path, read] of unzip(bytes)) {
      if (path.endsWith("/")) continue;
      picked.push({ path, bytes: read() });
    }
  }
  return { picked, name };
}

/** Installs the plug-ins among `files`; tells what was installed and what was refused. */
export async function installFiles(files: readonly File[]): Promise<void> {
  if (!files.length) return;
  // Vectorworks' own installer reads its plug-in files' format
  const vw = files.filter((f) => /\.(vsm|vst|vso)$/i.test(f.name));
  if (vw.length) {
    const { install } = await import("../vwplugins/index.ts");
    await install(vw.concat(files.filter((f) => /\.py$/i.test(f.name))));
    files = files.filter((f) => !vw.includes(f));
    if (!files.some((f) => fileKind(f.name).role !== "companion")) return;
  }
  let sorted: ReturnType<typeof sortFiles>;
  try {
    const { picked, name } = await expand(files);
    sorted = sortFiles(picked, name);
  } catch (err) {
    await showAlert("Install Plug-in", `Those files couldn't be read: ${errorMessage(err)}`);
    return;
  }
  const done: string[] = [];
  const refused = sorted.refused.map((r) => r.why);
  const touched = new Set<HostId>();
  for (const p of sorted.packages) {
    if (!guestHost(p.host)) {
      refused.push(`${p.name}: Rodeo doesn't run ${HOST_LABEL[p.host]} plug-ins from here yet`);
      continue;
    }
    const size = Object.values(p.files).reduce((n, text) => n + text.length, 0);
    if (size > PACKAGE_LIMIT) {
      refused.push(`${p.name}: its files come to more than ${PACKAGE_LIMIT / 1024 / 1024} MB`);
      continue;
    }
    await putPackage({ id: packageId(p.host, p.name), host: p.host, name: p.name, files: p.files, enabled: true, installed: Date.now() });
    touched.add(p.host);
    done.push(`${p.name} (${HOST_LABEL[p.host]})`);
  }
  for (const host of touched) await reload(host);
  if (done.length) toast(`Installed ${done.join(", ")}. Its commands are in the Plug-ins menu.`, "info");
  if (refused.length) await showAlert("Install Plug-in", `${done.length ? "Not installed:" : "Nothing was installed."}\n\n${refused.join("\n")}`);
  else if (!done.length) await showAlert("Install Plug-in", "None of those files is a plug-in Rodeo knows: it takes AutoLISP (.lsp, .dcl, .scr), SketchUp (.rb, .rbz), Rhino Python (.py) and Vectorworks (.vsm, .vst, .vso) plug-ins, alone or zipped.");
}

function chooseFiles(): void {
  const input = h("input", { attrs: { type: "file", accept: ACCEPT, multiple: "" }, hidden: true });
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.remove();
    void installFiles(files);
  });
  document.body.append(input);
  input.click();
}

async function openManager(): Promise<void> {
  const list = h("div", { cls: "pi-list", attrs: { role: "list" } });
  const fill = (): void => {
    if (!packages.length) {
      list.replaceChildren(h("p", { cls: "pi-empty muted", text: "None installed. Install… takes AutoLISP, SketchUp, Rhino and Vectorworks plug-in files, alone or zipped. Or drop them on the window." }));
      return;
    }
    list.replaceChildren(
      ...packages.map((p) => {
        const count = Object.keys(p.files).length;
        const toggle = h("button", { cls: "btn small", text: p.enabled ? "Turn Off" : "Turn On", attrs: { type: "button" } });
        toggle.addEventListener("click", () => {
          void putPackage({ ...p, enabled: !p.enabled })
            .then(() => reload(p.host))
            .then(fill);
        });
        const remove = h("button", { cls: "btn small", text: "Remove", attrs: { type: "button" } });
        remove.addEventListener("click", () => {
          void removePackage(p.id)
            .then(() => reload(p.host))
            .then(fill);
        });
        return h(
          "div",
          { cls: "pi-row", attrs: { role: "listitem" } },
          h(
            "div",
            { cls: "pi-row-main" },
            h("div", { cls: "pi-row-title" }, h("span", { cls: "pi-row-name", text: p.name, attrs: { translate: "no" } }), h("span", { cls: "pi-row-meta muted", text: `${HOST_LABEL[p.host]} · ${count === 1 ? "1 file" : `${count} files`}${p.enabled ? "" : " · off"}` })),
          ),
          h("div", { cls: "pi-row-actions" }, toggle, remove),
        );
      }),
    );
  };
  fill();
  const add = h("button", { cls: "btn small", text: "Install…", attrs: { type: "button" } });
  add.addEventListener("click", chooseFiles);
  await showDialog<true>({
    title: "Plug-ins from Other Programs",
    okLabel: "Done",
    cls: "pi-dialog",
    body: [h("p", { cls: "pi-note", text: "Plug-ins written for AutoCAD, SketchUp and Rhino run in this browser, on the drawing in front. They stay in this browser; nothing is uploaded. Only install ones you trust." }), list, h("div", { cls: "pi-manager-actions" }, add)],
    check: () => ({ value: true }),
  });
}

registerMenu("Plug-ins", (): Row[] => {
  const rows: Row[] = [];
  for (const host of guestHosts()) {
    if (!packages.some((p) => p.host === host.id && p.enabled)) continue;
    rows.push({ label: HOST_LABEL[host.id], items: () => host.menu() });
  }
  if (rows.length) rows.push("-");
  rows.push(
    { label: "Install Plug-in…", run: chooseFiles },
    { label: "Plug-in Library…", run: () => void openLibrary() },
    { label: "Install from GitHub…", run: () => void openInstallFromGitHub() },
    { label: "Plug-ins from Other Programs…", run: () => void openManager() },
  );
  return rows;
});

// files dropped on the window: plug-ins go to the installer, anything else is opened as before
registerFileTaker((files) => {
  if (!files.length || !files.every((f) => isPluginFile(f.name) || (ending(f.name) === "dcl"))) return false;
  void installFiles(files);
  return true;
});

// a plug-in's commands run by name at a look's command line (AutoCAD's and Rhino's)
registerTypedCommands(() => guestCommands());

onReady(() => {
  void reload();
});
