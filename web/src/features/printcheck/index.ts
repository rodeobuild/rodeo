// Model > 3D Print Check: walls too thin to print, faces that hang out over nothing and parts that
// run into each other (@rodeo.build/agent/print3d), listed in a palette and marked in the 3D view. It
// checks the selected objects, or everything the 3D view shows. A click on a finding selects what it
// is on and looks at it. The list follows edits while the 3D view shows and checking is quick, and
// is cleared by one otherwise: what it says is always of the model as it stands.

import type { PrintCheck, PrintLimits, Up } from "@rodeo.build/agent/print3d";
import { PRINT_OVERHANG, PRINT_WALL } from "@rodeo.build/agent/print3d";
import { parseLength } from "@rodeo.build/vwx/units";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { setActiveLayer, setSelection } from "../../app/commands.ts";
import { h } from "../../app/dom.ts";
import { exploded, onExplode } from "../../app/explode.ts";
import { appContext, on3d, onDocument, registerMenu, registerPalette } from "../../app/ext.ts";
import { glide3d } from "../../app/glide.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { explodeTo } from "../explode/travel.ts";
import { clearMarks, showMarks } from "./marks.ts";
import { facesOf, printSolids, runPrintCheck } from "./run.ts";
import "./printcheck.css";

const PALETTE_ID = "printcheck";
const KEY = "openvwx.printCheck.v1";
const ICON =
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h12M10 3v4M8 7h4l-2 2.5zM5 17h10M6 14.5h8M7 12h6"/></svg>';
const UPS: readonly { readonly value: Up; readonly label: string }[] = [
  { value: "z", label: "Z" },
  { value: "-z", label: "−Z" },
  { value: "y", label: "Y" },
  { value: "-y", label: "−Y" },
  { value: "x", label: "X" },
  { value: "-x", label: "−X" },
];
/** rows of each kind at most; the rest are counted */
const ROWS = 50;
/** a check that took longer than this isn't run again after each edit, ms */
const QUICK_MS = 600;
/** how long the model has to rest after an edit, ms */
const REST_MS = 500;

let limits: Required<PrintLimits> = readLimits();
/** what was checked (null: everything shown), what it found, and the faces it read */
let done: { readonly only: ReadonlySet<string> | null; readonly found: PrintCheck; readonly faces: readonly Float32Array[]; readonly ms: number } | null = null;
let serial = 0;
let busy = false;
let timer = 0;

function readLimits(): Required<PrintLimits> {
  const out = { wall: PRINT_WALL, overhang: PRINT_OVERHANG, up: "z" as Up };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PrintLimits> | null;
    if (typeof saved?.wall === "number" && saved.wall > 0) out.wall = saved.wall;
    if (typeof saved?.overhang === "number" && saved.overhang >= 0 && saved.overhang < 90) out.overhang = saved.overhang;
    if (UPS.some((u) => u.value === saved?.up)) out.up = saved!.up as Up;
  } catch {
    // storage blocked or unreadable: the usual limits
  }
  return out;
}

function setLimits(change: Partial<PrintLimits>): void {
  limits = { ...limits, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(limits));
  } catch {
    // storage blocked or full: the limits last for this visit
  }
  if (done) void check(done.only);
}

/** The faces the 3D view shows of the objects in `only`, or of everything. */
function meshesOf(only: ReadonlySet<string> | null): readonly Mesh3D[] {
  const model = appContext()?.shownModel();
  if (!model) return [];
  const shown = model.meshes.filter((m) => m.triangles.length > 0 && model.layers.has(m.layerId));
  return only ? facesOf(shown, only) : shown;
}

async function check(only: ReadonlySet<string> | null): Promise<void> {
  const run = ++serial;
  window.clearTimeout(timer);
  const meshes = meshesOf(only);
  const solids = printSolids(meshes);
  busy = true;
  render();
  const t0 = performance.now();
  try {
    const found = await runPrintCheck(solids, limits);
    if (run !== serial) return;
    done = { only, found, faces: meshes.map((m) => m.triangles), ms: performance.now() - t0 };
  } catch (err) {
    if (run !== serial) return;
    done = null;
    toast(`3D Print Check: ${errorMessage(err)}`);
  }
  busy = false;
  render();
  mark();
}

function clear(): void {
  serial++;
  window.clearTimeout(timer);
  busy = false;
  done = null;
  clearMarks();
  render();
}

/** Marks the findings in the 3D view, while its parts are where the drawing has them. */
function mark(): void {
  const view = appContext()?.view3d();
  if (!view || !done || exploded() > 0) {
    clearMarks();
    return;
  }
  const doc = store.session?.doc;
  showMarks(view, done.found, (id) => doc?.object(id)?.layerId);
}

/** After an edit: the same check again once the model rests, or none when it would take too long. */
function edited(): void {
  if (!done || busy) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (!done) return;
    // with the 3D view away its model isn't built after each edit only for this
    if (!store.view3d) return clear();
    const now = meshesOf(done.only);
    if (now.length === done.faces.length && now.every((m, i) => m.triangles === done!.faces[i])) return;
    if (done.ms > QUICK_MS) clear();
    else void check(done.only);
  }, REST_MS);
}

/** Selects `ids` and looks at them, from below when what matters is under them. */
async function lookAt(ids: readonly string[], under: boolean): Promise<void> {
  const ctx = appContext();
  const doc = store.session?.doc;
  if (!ctx || !doc) return;
  const layer = doc.object(ids[0])?.layerId;
  if (layer && layer !== store.activeLayerId) setActiveLayer(layer);
  setSelection(ids);
  const view = await ctx.show3d();
  if (!view) return;
  if (exploded() > 0) await explodeTo(0);
  await glide3d(view, () => {
    if (under) {
      const { position: p } = view.activeCamera;
      const t = view.orbitTarget;
      const axis = "xyz".indexOf(limits.up[limits.up.length - 1]);
      const way = limits.up.startsWith("-") ? -1 : 1;
      const d: [number, number, number] = [p.x - t.x, p.y - t.y, p.z - t.z];
      const far = Math.hypot(...d) || 1;
      if ((d[axis] * way) / far > -0.2) {
        d[axis] = 0;
        const level = Math.hypot(...d);
        // straight over it: from the front corner
        if (level < far * 0.05) [0, 1, 2].filter((k) => k !== axis).forEach((k, i) => (d[k] = i ? -far : far));
        d[axis] = -0.5 * Math.hypot(...d) * way;
        view.lookFrom({ x: t.x + d[0], y: t.y + d[1], z: t.z + d[2] }, t);
      }
    }
    view.fitObjects(new Set(ids));
  });
}

/** What a finding's object is called: its own name, or its layer's when it is all there is on it, or its kind. */
function nameOf(id: string): { readonly text: string; readonly own: boolean } {
  const doc = store.session?.doc;
  const o = doc?.object(id);
  if (o?.name) return { text: o.name, own: true };
  const layer = doc?.layers().find((l) => l.id === o?.layerId);
  if (layer && o?.parentId === null && doc!.objects(layer.id).filter((x) => x.parentId === null).length === 1) return { text: layer.name, own: true };
  return { text: o?.typeName ?? "", own: false };
}

const small = (n: number): string => String(Number(n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0)));

function row(kind: "thin" | "overhang" | "clash" | "open", what: string, ids: readonly string[]): HTMLElement {
  const names = ids.flatMap((id, i) => {
    const n = nameOf(id);
    return [...(i ? [" · "] : []), h("span", { text: n.text, attrs: n.own ? { translate: "no" } : {} })];
  });
  const b = h("button", { cls: "row print3d-row", attrs: { type: "button" } }, h("span", { cls: `print3d-dot ${kind}` }), h("span", { cls: "names" }, h("span", { cls: "name", text: what }), h("span", { cls: "sub" }, ...names)));
  b.addEventListener("click", () => {
    lookAt(ids, kind === "overhang").catch((err: unknown) => toast(errorMessage(err)));
  });
  return b;
}

const body = h("div", { cls: "print3d" });
const wall = h("input", { cls: "num", attrs: { type: "text", inputmode: "decimal", "aria-label": "Thinnest wall" } });
const overhang = h("input", { cls: "num", attrs: { type: "text", inputmode: "decimal", "aria-label": "Overhang" } });
const up = h("select", { cls: "select" }, ...UPS.map((u) => h("option", { text: u.label, attrs: { value: u.value, translate: "no" } })));
const button = h("button", { cls: "btn accent print3d-go", attrs: { type: "button" } });
const list = h("div", { cls: "list print3d-list" });

wall.addEventListener("change", () => {
  const v = parseLength(wall.value, "Millimeters");
  if (v !== null && v > 0) setLimits({ wall: v });
  render();
});
overhang.addEventListener("change", () => {
  const v = Number(overhang.value.replace("°", "").replace(",", ".").trim() || NaN);
  if (v >= 0 && v < 90) setLimits({ overhang: v });
  render();
});
up.addEventListener("change", () => setLimits({ up: up.value as Up }));
button.addEventListener("click", () => void check(store.selection.size ? new Set(store.selection) : null));

function field(label: string, control: HTMLElement): HTMLElement {
  return h("label", { cls: "field" }, h("span", { cls: "field-label", text: label }), control);
}

body.append(h("div", { cls: "info-section print3d-limits" }, field("Thinnest wall", wall), field("Overhang", overhang), field("Up", up), button), list);

function render(): void {
  wall.value = `${small(limits.wall)} mm`;
  overhang.value = `${small(limits.overhang)}°`;
  up.value = limits.up;
  button.textContent = busy ? "Checking…" : store.selection.size ? "Check Selection" : "Check Model";
  button.disabled = busy || !store.session;
  if (!done) {
    list.replaceChildren();
    return;
  }
  const { thin, overhangs, clashes, open, pairsLeft } = done.found;
  const rows = [
    ...clashes.slice(0, ROWS).map((c) => row("clash", "Overlap", [c.a, c.b])),
    ...thin.slice(0, ROWS).map((t) => row("thin", `Wall ${small(t.thickness)} mm`, [t.id])),
    ...overhangs.slice(0, ROWS).map((o) => row("overhang", `Overhang ${small(o.size[0])} × ${small(o.size[1])} mm`, [o.id])),
    ...open.slice(0, ROWS).map((id) => row("open", "Not a closed solid", [id])),
  ];
  const more = [clashes, thin, overhangs, open].reduce((n, l) => n + Math.max(0, l.length - ROWS), 0);
  if (more) rows.push(h("p", { cls: "note", text: `And ${more} more` }));
  if (pairsLeft) rows.push(h("p", { cls: "note", text: "Too many parts to check every overlap" }));
  if (!rows.length) rows.push(h("p", { cls: "empty", text: done.found.solids ? "Nothing to fix" : "Nothing in 3D to check" }));
  list.replaceChildren(...rows);
}

registerPalette({ id: PALETTE_ID, title: "3D Print Check", side: "right", icon: ICON, hidden: true, fill: true, body });

registerMenu(
  "Model",
  () => [
    {
      label: "3D Print Check",
      enabled: () => store.session !== null,
      run: () => {
        const ctx = appContext();
        if (!ctx) return;
        ctx.palettes.show(PALETTE_ID);
        ctx
          .show3d()
          .then(() => check(store.selection.size ? new Set(store.selection) : null))
          .catch((err: unknown) => toast(errorMessage(err)));
      },
    },
  ],
  { after: "Volumetric Properties…" },
);

on3d(mark);
onExplode(() => {
  if (done) mark();
});
onDocument(clear);
store.on("session", edited);
store.on("selection", () => {
  if (!busy) button.textContent = store.selection.size ? "Check Selection" : "Check Model";
});
render();
