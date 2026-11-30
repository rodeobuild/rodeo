// What the page gives the Ruby host calls of the UI module (calls/ui.ts): the input box, the file
// panels, the toolbars extensions make, timers, links and notes, each as the editor's own piece of
// interface. `call` runs a proc Ruby kept (a toolbar button, a timer).

import { h } from "../../../../app/dom.ts";
import { toast } from "../../../../app/toast.ts";
import { promptValues } from "../../../plugins/ui.ts";
import type { RubySide } from "../bridge.ts";
import type { RubyToolbar } from "../calls/ui.ts";
import "./toolbars.css";

type Call = (handler: number, args?: readonly unknown[]) => Promise<string>;

let strip: HTMLElement | null = null;

/** Draws the extensions' toolbars: a strip at the left of the drawing, a row of buttons for each one showing. */
function drawToolbars(toolbars: readonly RubyToolbar[], call: Call): void {
  const showing = toolbars.filter((t) => t.visible && t.items.some((i) => i !== null));
  if (!showing.length) {
    strip?.remove();
    strip = null;
    return;
  }
  if (!strip) {
    strip = h("div", { cls: "su-toolbars", attrs: { role: "region", "aria-label": "Extension toolbars" } });
    document.body.append(strip);
  }
  strip.replaceChildren(
    ...showing.map((bar) =>
      h(
        "div",
        { cls: "su-toolbar", attrs: { role: "toolbar", "aria-label": bar.name, title: bar.name } },
        ...bar.items.map((item) => {
          if (item === null) return h("span", { cls: "su-toolbar-gap", attrs: { role: "separator" } });
          const tip = [item.tooltip || item.label, item.status].filter(Boolean).join(": ");
          const b = h("button", { cls: "su-toolbar-button", attrs: { type: "button", title: tip, "aria-label": item.tooltip || item.label, translate: "no" } });
          if (item.icon) b.append(h("img", { attrs: { src: item.icon, alt: "", draggable: "false" } }));
          else b.append(h("span", { text: (item.label || "?").slice(0, 12) }));
          b.addEventListener("click", () => void call(item.handler));
          return b;
        }),
      ),
    ),
  );
}

/** Takes the toolbars away (Ruby is stopping). */
export function clearToolbars(): void {
  strip?.remove();
  strip = null;
}

/** A file the person picks; null when they pick none. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h("input", { attrs: { type: "file", accept }, hidden: true });
    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    });
    input.addEventListener("change", () => {
      const file = input.files?.[0] ?? null;
      input.remove();
      resolve(file);
    });
    document.body.append(input);
    input.click();
  });
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** SketchUp's filter ("Images|*.png;*.jpg||", or a file name) as a file input's accept list. */
function acceptOf(filter: string): string {
  const exts = [...filter.matchAll(/\*\.([A-Za-z0-9]+)/g)].map((m) => `.${m[1] as string}`);
  return [...new Set(exts)].join(",");
}

/** The members of RubySide the UI module's calls use, for a Ruby whose kept procs `call` runs. */
export function pageUiSide(side: RubySide, call: Call): Partial<RubySide> {
  const timers = new Map<number, number>();
  let nextTimer = 0;
  return {
    async inputbox(prompts, defaults, lists, title) {
      const fields = prompts.map((label, i) => {
        const options = (lists[i] ?? "").split("|").filter((o) => o !== "");
        return options.length ? { name: `f${i}`, label, type: "select", options, value: defaults[i] ?? options[0] } : { name: `f${i}`, label, type: "text", value: defaults[i] ?? "" };
      });
      const got = await promptValues(title || "SketchUp", fields);
      return got ? prompts.map((_p, i) => String(got[`f${i}`] ?? "")) : null;
    },
    async filePanel(kind, _title, _directory, filter) {
      if (kind === "save") {
        // where the extension writes; what it wrote is offered as a download when its Ruby returns (page.ts)
        const name = filter && !filter.includes("*") ? filter : "untitled";
        return { path: `/home/saved/${name.split(/[\\/]/).pop() ?? "untitled"}` };
      }
      if (kind === "directory") return { path: "/home" };
      const file = await pickFile(acceptOf(filter));
      if (!file) return null;
      return { path: `/home/opened/${file.name}`, bytes: base64(new Uint8Array(await file.arrayBuffer())) };
    },
    savePaths: [],
    toolbars: [],
    toolbarsChanged: () => drawToolbars(side.toolbars ?? [], call),
    timers: {
      start(handler, ms, repeat) {
        const id = ++nextTimer;
        const run = (): void => void call(handler);
        timers.set(id, repeat ? window.setInterval(run, Math.max(ms, 16)) : window.setTimeout(() => (timers.delete(id), run()), ms));
        return id;
      },
      stop(id) {
        const t = timers.get(id);
        if (t === undefined) return;
        window.clearTimeout(t);
        window.clearInterval(t);
        timers.delete(id);
      },
    },
    openUrl(url) {
      if (!/^https?:\/\//i.test(url)) return false;
      window.open(url, "_blank", "noopener");
      return true;
    },
    notify(text) {
      toast(text, "info");
    },
    contextItems: [],
  };
}
