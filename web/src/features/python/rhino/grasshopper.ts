// Grasshopper definitions in Rodeo: each .gh or .ghx file of an installed Rhino package is a menu row ("Open <name>…")
// that opens a floating panel. The panel shows the definition's inputs (sliders, toggles, value lists, input panels and
// colour swatches, from grasshopperInputs.ts), a summary of what can't run yet, and two buttons: Run solves the definition
// and draws its results (the previous run's drawing is replaced), Close shuts the panel. Each run is one Python script
// (lib/_gh/bake.py, through the runner), so it is one undo step. Browser only (DOM): the pure part is grasshopperInputs.ts.

import { h } from "../../../app/dom.ts";
import type { Row } from "../../../app/menu.ts";
import { keptBytes } from "../../cadplugins/kinds.ts";
import type { Package } from "../../cadplugins/store.ts";
import { withWasm } from "../../../app/formatWasm.ts";
import type { GhDefinition } from "@rodeo.build/grasshopper";
import { showAlert } from "../../plugins/ui.ts";
import { runScript, type RunEvents } from "../runner.ts";
import { colourOverride, driverCode, inputsOf, reportOf, valueOfChoice, type GhInput } from "./grasshopperInputs.ts";
import "./grasshopper.css";
import { capturePointer } from "../../../app/pointerCapture.ts";

/** What bake.py returns (the fields the panel reads). */
interface RunReport {
  report: {
    objects: { id: string; name: string; nickname: string; kind: string; status: string; messages: string[] }[];
    counts: Record<string, number>;
    unknown: Record<string, number>;
  };
  drawn: { count: number };
  ids: string[];
  /** the name the run gave its drawing (the group, or the one object), which the next run replaces */
  name?: string | null;
}

/** The panels open now, by definition path, so opening a definition again shows one panel. */
const open = new Map<string, { close: () => void }>();
/** The run's debounce delay when "Run as I change a setting" is on. */
const AUTO_MS = 300;

/** The menu rows for the Grasshopper definitions of the enabled Rhino packages: one row per file. */
export function grasshopperRows(packages: readonly Package[]): Row[] {
  const rows: Row[] = [];
  for (const pkg of packages) {
    if (pkg.host !== "rhino" || !pkg.enabled) continue;
    for (const path of Object.keys(pkg.files)) {
      if (!/\.ghx?$/i.test(path)) continue;
      const name = (path.split("/").pop() ?? path).replace(/\.ghx?$/i, "");
      rows.push({ label: `Open ${name}…`, run: () => void openDefinition(pkg, path) });
    }
  }
  return rows;
}

async function openDefinition(pkg: Package, path: string): Promise<void> {
  const file = path.split("/").pop() ?? path;
  const name = file.replace(/\.ghx?$/i, "");
  let def: GhDefinition;
  try {
    def = (await withWasm(import("@rodeo.build/grasshopper"), "grasshopper")).readGrasshopper(keptBytes(pkg.files[path] ?? ""), name);
  } catch (e) {
    void showAlert("Grasshopper", `${file}: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  open.get(path)?.close();
  const modules = Object.fromEntries(Object.entries(pkg.files).filter(([p]) => /\.py$/i.test(p)));
  const panel = buildPanel(def, name, path, modules);
  open.set(path, panel);
}

/** The definition as JSON for the driver: the reader's raw archive chunks are left out (they are not read). */
function defJsonOf(def: GhDefinition): string {
  // (bytes, which are stored geometry, go as their length: JSON would write them one number at a time)
  return JSON.stringify(def, (key, value) => (key === "raw" ? undefined : value instanceof Uint8Array ? { bytes: value.length } : value));
}

function hexOf(c: { R: number; G: number; B: number }): string {
  return "#" + [c.R, c.G, c.B].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

function rgbOf(hex: string): { R: number; G: number; B: number } {
  const n = parseInt(hex.slice(1), 16);
  return { R: (n >> 16) & 255, G: (n >> 8) & 255, B: n & 255 };
}

/** The panel for one definition. Returns its close function (also used when the same definition is opened again). */
function buildPanel(def: GhDefinition, name: string, path: string, modules: Record<string, string>): { close: () => void } {
  const inputs = inputsOf(def);
  const defJson = defJsonOf(def);
  // the current value of each input, as the override the run sends (by object id)
  const values = new Map<string, unknown>();
  const alphaOf = new Map<string, number>();
  for (const i of inputs) {
    if (i.kind === "slider") values.set(i.id, i.value);
    else if (i.kind === "toggle") values.set(i.id, i.value);
    else if (i.kind === "valuelist") {
      if (i.selected >= 0) values.set(i.id, valueOfChoice(i.choices[i.selected].expression));
    } else if (i.kind === "panel") values.set(i.id, i.text.split("\n"));
    else if (i.kind === "colour") {
      values.set(i.id, colourOverride(i.colour).colour);
      alphaOf.set(i.id, i.colour.A);
    }
  }

  let lastIds: string[] = [];
  let lastName: string | null = null;
  let busy = false;
  let pending = false;
  let timer: number | null = null;
  let closed = false;

  // ---- the frame: title bar (dragged by it), summary, inputs, errors, and the buttons ---------------------------
  const closeX = h("button", { cls: "gh-close", attrs: { type: "button", "aria-label": "Close", title: "Close" }, text: "×" });
  const bar = h("div", { cls: "gh-bar" }, h("span", { cls: "gh-title", text: name }), closeX);
  const summary = h("p", { cls: "gh-summary", text: "Reading the definition…" });
  const unknownBox = h("details", { cls: "gh-unknown", attrs: { hidden: "" } });
  const form = h("div", { cls: "gh-inputs" });
  const errors = h("ul", { cls: "gh-errors", attrs: { "aria-live": "polite" } });
  const auto = h("input", { cls: "gh-auto-box", attrs: { type: "checkbox", id: `gh-auto-${Math.random().toString(36).slice(2)}` } });
  const autoLabel = h("label", { cls: "gh-auto" }, auto, h("span", { text: "Run as I change a setting" }));
  // "Run" alone is also a stair's run in the language files: the context key names the button's sense
  const RUN_KEY = "Button › Run";
  const runButton = h("button", { cls: "gh-run btn primary", attrs: { type: "button", "data-i18n": RUN_KEY }, text: "Run" });
  const closeButton = h("button", { cls: "gh-cancel btn", attrs: { type: "button" }, text: "Close" });
  const footer = h("div", { cls: "gh-footer" }, autoLabel, runButton, closeButton);
  const body = h("div", { cls: "gh-body" }, summary, unknownBox, form, errors, footer);
  const root = h("div", { cls: "gh-panel", attrs: { role: "dialog", "aria-label": name, tabindex: "-1" } }, bar, body);

  // ---- the inputs ----------------------------------------------------------------------------------------------
  let heading: string | null | undefined = undefined;
  const addInput = (i: GhInput) => {
    if (i.group !== heading) {
      heading = i.group;
      if (i.group) form.append(h("h3", { cls: "gh-group", text: i.group }));
    }
    form.append(control(i));
  };
  const control = (i: GhInput): HTMLElement => {
    const label = h("span", { cls: "gh-label", text: i.name });
    if (i.kind === "slider") {
      const step = i.integer ? "1" : String(10 ** -i.digits);
      const attrs = { min: String(i.min), max: String(i.max), step, "aria-label": i.name };
      const range = h("input", { cls: "gh-range", attrs: { type: "range", ...attrs } });
      const num = h("input", { cls: "gh-number", attrs: { type: "number", ...attrs } });
      range.value = String(i.value);
      num.value = String(i.value);
      const set = (v: number) => {
        values.set(i.id, v);
        scheduleAuto();
      };
      range.addEventListener("input", () => {
        num.value = range.value;
        set(Number(range.value));
      });
      num.addEventListener("input", () => {
        const v = Number(num.value);
        if (num.value === "" || !Number.isFinite(v)) return;
        range.value = String(Math.max(i.min, Math.min(i.max, v)));
        set(v);
      });
      return h("label", { cls: "gh-field gh-slider" }, label, range, num);
    }
    if (i.kind === "toggle") {
      const box = h("input", { cls: "gh-check", attrs: { type: "checkbox", "aria-label": i.name } });
      box.checked = i.value;
      box.addEventListener("change", () => {
        values.set(i.id, box.checked);
        scheduleAuto();
      });
      return h("label", { cls: "gh-field gh-toggle" }, box, label);
    }
    if (i.kind === "valuelist") {
      const select = h("select", { cls: "gh-select", attrs: { "aria-label": i.name } });
      i.choices.forEach((c, k) => {
        const opt = h("option", { attrs: { value: String(k) }, text: c.name || c.expression });
        if (k === i.selected) opt.selected = true;
        select.append(opt);
      });
      select.addEventListener("change", () => {
        values.set(i.id, valueOfChoice(i.choices[Number(select.value)].expression));
        scheduleAuto();
      });
      return h("label", { cls: "gh-field" }, label, select);
    }
    if (i.kind === "panel") {
      const area = h("textarea", { cls: "gh-text", attrs: { rows: "3", "aria-label": i.name } });
      area.value = i.text;
      area.addEventListener("input", () => {
        values.set(i.id, area.value.split("\n"));
        scheduleAuto();
      });
      return h("label", { cls: "gh-field gh-field-text" }, label, area);
    }
    const swatch = h("input", { cls: "gh-colour", attrs: { type: "color", "aria-label": i.name } });
    swatch.value = hexOf(i.colour);
    swatch.addEventListener("input", () => {
      const rgb = rgbOf(swatch.value);
      values.set(i.id, colourOverride({ A: alphaOf.get(i.id) ?? 255, ...rgb }).colour);
      scheduleAuto();
    });
    return h("label", { cls: "gh-field" }, label, swatch);
  };
  inputs.forEach(addInput);
  if (inputs.length === 0) form.append(h("p", { cls: "gh-none", text: "No inputs to set." }));

  // ---- runs ------------------------------------------------------------------------------------------------------
  /** One Python run: solves (and draws, unless report) and returns the report, or the error it gave. */
  async function run(mode: "outputs" | "report"): Promise<{ report: RunReport | null; error: string | null }> {
    const overrides: Record<string, unknown> = Object.fromEntries(values);
    if (mode === "outputs") {
      overrides.__replace = lastIds;
      if (lastName) overrides.__replace_name = lastName;
    }
    const printed: string[] = [];
    const events: RunEvents = { print: (_kind, text) => printed.push(text) };
    const outcome = await runScript(driverCode(defJson, overrides, mode), `${name}.py`, events, undefined, { dialect: "rhino", modules });
    const report = reportOf(printed) as RunReport | undefined;
    const error = outcome.error ? `${outcome.error.name}: ${outcome.error.message}${outcome.error.line ? ` (line ${outcome.error.line})` : ""}` : null;
    return { report: report ?? null, error };
  }

  /** Shows a run's summary, unknown components and errors. */
  function show(result: { report: RunReport | null; error: string | null }, drawnNote: string): void {
    errors.replaceChildren();
    const r = result.report;
    if (result.error) errors.append(h("li", { text: result.error }));
    if (!r) {
      summary.textContent = result.error ? "The definition did not run." : "The definition gave no report.";
      unknownBox.hidden = true;
      return;
    }
    const parts = r.report.objects.filter((o) => ["component", "script", "cluster"].includes(o.kind));
    const cant = parts.filter((o) => o.status === "unknown component").length;
    summary.textContent = `${parts.length} components, ${cant} can't run yet${drawnNote}`;
    const unknown = Object.entries(r.report.unknown ?? {});
    unknownBox.replaceChildren();
    if (unknown.length) {
      unknownBox.hidden = false;
      unknownBox.append(h("summary", { text: "Components that can't run yet" }));
      unknownBox.append(h("ul", { cls: "gh-unknown-list" }, ...unknown.map(([n, c]) => h("li", { text: c > 1 ? `${n} (${c})` : n }))));
    } else {
      unknownBox.hidden = true;
    }
    for (const o of r.report.objects) {
      if (o.status !== "error" && o.status !== "cycle") continue;
      const who = o.nickname || o.name;
      for (const m of o.messages.length ? o.messages : [o.status]) errors.append(h("li", { text: `${who}: ${m}` }));
    }
  }

  async function runNow(mode: "outputs" | "report"): Promise<void> {
    if (busy) {
      pending = true;
      return;
    }
    busy = true;
    runButton.disabled = true;
    runButton.removeAttribute("data-i18n");
    runButton.textContent = "Running…";
    try {
      const result = await run(mode).catch((e: unknown) => ({ report: null, error: e instanceof Error ? e.message : String(e) }));
      if (closed) return;
      // a run that draws replaces the drawing it made before: its ids are the next run's __replace
      // (an object a script makes keeps its id only for that run, so the drawing is found again by its name)
      if (mode === "outputs" && result.report) {
        lastIds = result.report.ids ?? [];
        lastName = result.report.name ?? null;
      }
      const note = mode === "outputs" && result.report ? ` · ${result.report.drawn.count} drawn` : "";
      show(result, note);
    } finally {
      busy = false;
      if (!closed) {
        runButton.disabled = false;
        runButton.setAttribute("data-i18n", RUN_KEY);
        runButton.textContent = "Run";
      }
      if (pending && !closed) {
        pending = false;
        scheduleAuto();
      }
    }
  }

  function scheduleAuto(): void {
    if (!auto.checked || closed) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      void runNow("outputs");
    }, AUTO_MS);
  }

  // ---- placement, keys and closing -------------------------------------------------------------------------------
  const close = () => {
    if (closed) return;
    closed = true;
    if (timer !== null) window.clearTimeout(timer);
    root.remove();
    if (open.get(path)?.close === close) open.delete(path);
  };
  closeX.addEventListener("click", close);
  closeButton.addEventListener("click", close);
  runButton.addEventListener("click", () => void runNow("outputs"));
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  bar.addEventListener("pointerdown", (event) => startDrag(root, event, bar));
  root.style.left = "80px";
  root.style.top = "80px";
  document.body.append(root);
  root.focus({ preventScroll: true });
  void runNow("report");
  return { close };
}

/** Drags the panel by its title bar, kept inside the window. */
function startDrag(root: HTMLElement, event: PointerEvent, bar: HTMLElement): void {
  if (event.button !== 0 || (event.target as HTMLElement).closest(".gh-close")) return;
  const startX = event.clientX;
  const startY = event.clientY;
  const startLeft = root.offsetLeft;
  const startTop = root.offsetTop;
  capturePointer(bar, event.pointerId);
  const move = (e: PointerEvent) => {
    const left = startLeft + e.clientX - startX;
    const top = startTop + e.clientY - startY;
    root.style.left = `${Math.max(0, Math.min(left, window.innerWidth - root.offsetWidth))}px`;
    root.style.top = `${Math.max(0, Math.min(top, window.innerHeight - root.offsetHeight))}px`;
  };
  const up = () => {
    bar.removeEventListener("pointermove", move);
    bar.removeEventListener("pointerup", up);
    bar.removeEventListener("pointercancel", up);
  };
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerup", up);
  bar.addEventListener("pointercancel", up);
}
