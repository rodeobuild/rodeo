// Times what the editor's interface does when it only reads or shows: every palette opened (and its filter typed into where it
// has one), every dialog a menu command opens (then cancelled), the command search and Quick Search, the selection commands with
// Object Info open, switching drawings and 2D / 3D / Split, the 3D display modes, fit, turning and zooming, a worksheet, a
// schedule and a report made, and the PDF and print dialogs. Each action runs at three selection states: none, 200 objects, all.
// Drawing-changing actions are undone after each run.
//
//   npx tsx scripts/ui-bench.ts                          every drawing, every action; one JSON line per action and state to --out
//   npx tsx scripts/ui-bench.ts sh3d                     only the drawings whose name has one of these words
//   npx tsx scripts/ui-bench.ts --list                   the actions it would run, and the menu commands it skips with the reason
//   npx tsx scripts/ui-bench.ts --rank <results.jsonl>   everything over 100 ms, slowest first (median of the three runs)
//   npx tsx scripts/ui-bench.ts --profile <results.jsonl> --k 12 --top 15
//                                                        re-runs the k slowest once more, profiled: the functions that took the time
//   npx tsx scripts/ui-bench.ts sh3d --snapshot <out.jsonl>
//                                                        also writes the text and input values of the dialogs and palettes each action
//                                                        left on screen (first run of each action), to compare before and after a change
//
// A menu command that is greyed for the selection is noted with its reason and not waited for; a dialog that does not come
// is noted as enabled but not shown (some commands open a palette, a tool or a bar instead). The time spent waiting for such
// a dialog is left out of "paint", and a dialog's OK is pressed by script.
//
// Each action runs three times. The figures per run: "paint" (from the call to the frame that shows its result, two frames
// waited for), "longest" (the longest long task in that span) and "blocked" (over every long task in it, its time above 50 ms).
// The line gives the median of each. Needs Playwright and the public samples, as ops-bench.ts does; BENCH_PORT sets the port (5510).

import { execSync } from "node:child_process";
import { appendFileSync, createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, loadavg, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createServer } from "vite";

const DRAWINGS: readonly { readonly name: string; readonly file: string }[] = [
  { name: "sh3d home", file: "sh3d/gallery_Loft_Apartment-compressed.sh3d" },
  { name: "ifc4 house", file: "ifc/IFC4/ifc4rac_basic_sample_project.ifc" },
  { name: "rvt omar", file: "rvt/found-2026-12-07b/omar-studio-34.rvt" },
  { name: "rvt rac 2014", file: "rvt/2014/rac_basic_sample_project.rvt" },
];
const SAMPLES = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
const SCRATCH = join(tmpdir(), "rodeo-ui-bench");
const RUNS = 3;
const STATES = ["none", "200", "all"] as const;
type State = (typeof STATES)[number];

/** Menu commands the bench leaves out, with the reason. Matched against "Menu › Item". */
const SKIP: readonly [RegExp, string][] = [
  [/^File › (?!File Info|Project Info|Page Setup|Print|Export PDF)/, "file commands: open, save, close, import, export or the file picker"],
  [/Import|Export|Convert Files|Publish/, "reads or writes a file, or uploads (Export PDF and Print are measured as their own actions)"],
  [/Study Gallery|Plug-in Library|Install from GitHub|Plug-ins from Other Programs|Vectorworks Plug-ins|Install Plug-in|Run Script|Script Console|Plug-in Manager|Plug-in API|Reset All Plug-Ins/, "the plug-in library, a script file, or the network"],
  [/Voice|Agent|Connect an|Collaborat|Cloud|Account|Sign|Home Screen|Workspaces|Mcp|Report a Bug|Request a Feature|User Guide|Tutorials|Keyboard Shortcuts|What's New|About Rodeo|Help ›|Recover|Gallery|Crit/, "signs in, calls the network, or opens a page on the web"],
  [/Batch Render|Render Studio|AI Render|Path Traced|Realistic|Create Animation|Timelapse|Start Batch/, "renders or animates for a long time (GPU work, not interface)"],
  [/Compress Images|Replace Font|Purge|Batch Rename|Change Symbol Attrs|Replace with Symbol|Organization|Snap Settings|Find-Replace|Check Spelling/, "a dialog whose OK rewrites the drawing or many objects (left out to keep the run short)"],
  [/Quit|Close|New from Template|Save|Revert/, "closes or replaces the drawing"],
];

const args = process.argv.slice(2);
const take = (flag: string): string | null => {
  const i = args.indexOf(flag);
  return i < 0 ? null : args.splice(i, 2)[1]!;
};
const flag = (name: string): boolean => args.includes(name) && args.splice(args.indexOf(name), 1).length > 0;
const listOnly = flag("--list");
const only = take("--only");
const STATES_RUN = (take("--states") ?? "none,200,all").split(",") as State[];
const rankFile = take("--rank");
const profileFile = take("--profile");
const kSlow = Number(take("--k") ?? 12);
const top = Number(take("--top") ?? 15);
const snapFile = take("--snapshot");
const outFile = take("--out") ?? join(SCRATCH, `results-${new Date().toISOString().slice(0, 16).replace(/:/g, "")}.jsonl`);
const words = args;
mkdirSync(dirname(outFile), { recursive: true });

interface Row {
  drawing: string;
  group: string;
  name: string;
  state: State;
  paint: number[];
  longest: number[];
  blocked: number[];
  note: string;
  /** the machine's load average (1 minute) when the action's runs began: other work on the Mac shows here */
  load: number;
}

const median = (a: number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

if (rankFile) {
  const rows = readFileSync(rankFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row);
  const table = rows.filter((r) => r.paint.length).map((r) => ({ ...r, p: median(r.paint), l: median(r.longest), b: median(r.blocked) })).sort((a, b) => b.p - a.p);
  console.log(`${rows.length} actions; over 100 ms (median paint, longest and blocked of the runs):`);
  console.log(" paint  longest blocked  drawing      state  action");
  for (const r of table) {
    if (r.p <= 100) continue;
    console.log(`${r.p.toFixed(0).padStart(6)} ${r.l.toFixed(0).padStart(8)} ${r.b.toFixed(0).padStart(8)}  ${r.drawing.padEnd(12)} ${r.state.padEnd(5)}  ${r.group}: ${r.name}${r.note ? ` [${r.note}]` : ""}`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------- page helpers, installed in each drawing's page
/** Long tasks, the timed span, the frames to wait for, and the session's steps (undone after each run). */
const PAGE_HELPERS = `(() => {
  const lt = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) lt.push({ s: e.startTime, e: e.startTime + e.duration }); }).observe({ type: "longtask", buffered: false });
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
  window.__ub = {
    t0: 0,
    begin() { lt.length = 0; this.t0 = performance.now(); },
    async end() {
      await frames();
      const t1 = performance.now();
      const durs = lt.filter((x) => x.e > this.t0 && x.s < t1).map((x) => Math.min(x.e, t1) - Math.max(x.s, this.t0));
      return { paint: t1 - this.t0, longest: Math.max(0, ...durs), blocked: durs.reduce((n, d) => n + Math.max(0, d - 50), 0) };
    },
    idle: () => new Promise((r) => setTimeout(r, 60)),
    dialogOpen: () => !!document.querySelector("form[role=dialog], .sx-query-input"),
    palsShown: () => [...document.querySelectorAll(".pal[data-pal]")].map((p) => p.getAttribute("data-pal")),
    count(s) { window.__steps = 0; window.__off = s.onStep(() => window.__steps++); },
    uncount() { if (window.__off) window.__off(); window.__off = null; const n = window.__steps; window.__steps = 0; return n; },
  };
})()`;

/** Opens the drawing with index k, then the next one, and brings the first back to the front. */
async function openPair(page: any, k: number): Promise<void> {
  await page.evaluate(`(async () => {
    const at = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(n));
    const app = (window.__app = (await import(at)).appContext());
    window.__mb = await import(at.replace(/ext\\.ts/, "menubar.ts"));
    await app.openAnyFile(await (await fetch("/__bench/${k}")).blob(), ${JSON.stringify(basename(DRAWINGS[k]!.file))});
    app.fit(false);
  })()`);
  await page.waitForTimeout(3000);
  await page.evaluate(PAGE_HELPERS);
  await page.evaluate(`(async () => {
    await window.__app.openAnyFile(await (await fetch("/__bench/${(k + 1) % DRAWINGS.length}")).blob(), "other.vwx");
  })()`);
  await page.waitForTimeout(2000);
  await page.evaluate(`window.__app.drawings()[0].show()`);
  await page.evaluate("window.__ub.idle()");
}

/** Sets the selection of the drawing in front: none, the first 200 top-level objects, or all of them. */
async function selectState(page: any, state: State): Promise<void> {
  await page.evaluate(`(() => {
    const d = window.__app.frontDrawing(), doc = d.session.doc, ids = [];
    for (const l of doc.layers()) for (const o of doc.objects(l.id)) if (!o.id.includes("/") && o.type !== 11) ids.push(o.id);
    d.setSelection(${JSON.stringify(state)} === "all" ? ids : ${JSON.stringify(state)} === "200" ? ids.slice(0, 200) : []);
  })()`);
}

/** Every menu row that is a leaf: its path and label. Submenus read on opening are not listed. */
async function menuLeaves(page: any): Promise<{ path: string; label: string }[]> {
  return page.evaluate(`(() => {
    const out = [];
    const walk = (prefix, rows) => { for (const r of rows) { if (r === "-") continue; const p = prefix + " › " + r.label; if (r.items) { if (Array.isArray(r.items)) walk(p, r.items); continue; } out.push({ path: p, label: r.label }); } };
    for (const m of window.__mb.allMenus()) walk(m.title, m.rows);
    return out;
  })()`);
}

/** Palettes left out: they sign in, show other people's work, or call the network. */
const PALETTE_SKIP = /^(Agents|Collaborators|Merge Requests|Blame|Version History|Crit|Help)$/;

/** The palettes the dock knows, with their titles, and whether each has a filter. Each is opened once to find out, then closed. */
async function palettes(page: any): Promise<{ id: string; title: string; filter: boolean }[]> {
  return page.evaluate(`(async () => {
    const ids = Object.keys(window.__app.palettes.layout.palettes);
    const out = [];
    for (const id of ids) {
      window.__app.palettes.show(id);
      await new Promise((r) => setTimeout(r, 60));
      const el = document.querySelector('.pal[data-pal="' + id + '"]');
      if (!el) continue;
      const shown = [...el.querySelectorAll('input[type=search]')].some((i) => i.offsetParent !== null);
      out.push({ id, title: el.getAttribute("aria-label") ?? id, filter: shown });
      window.__app.palettes.toggle(id);
    }
    return out;
  })()`);
}

// ---------------------------------------------------------------- the actions
/** One thing the interface does. `before` sets up untimed; `run` is timed; the bench cancels and undoes after it. */
interface Action {
  group: string;
  name: string;
  before?: (page: any) => Promise<void>;
  run: (page: any) => Promise<string>;
}

const cmd = (page: any, path: string): Promise<boolean> => page.evaluate(`window.__mb.runMenuCommand(${JSON.stringify(path)})`);
const evalIdle = async (page: any, fn: string): Promise<void> => {
  await page.evaluate(fn);
  await page.evaluate("window.__ub.idle()");
};
const focusedInput = "document.activeElement && document.activeElement.tagName === 'INPUT'";

/** Milliseconds the run spent waiting for a dialog that did not come: taken off its paint time (set by dialogOf, read by runOnce). */
let benchWaited = 0;

/** The dialog a command opens: its form appears, or the run says none did. With `submit`, its OK is pressed and the wait ends when the form closes, is replaced (a worksheet opens its editor) or shows a message. */
async function dialogOf(page: any, path: string, submit: boolean): Promise<string> {
  // a command that is greyed for this selection opens nothing: say why, and do not wait for a dialog that cannot come
  const greyed = await page.evaluate(`(() => { const it = window.__mb.menuItemAt(${JSON.stringify(path)}); if (!it) return "not found"; let on = true; try { on = !it.enabled || !!it.enabled(); } catch (e) { on = false; } if (on) return ""; return "greyed: " + (it.why ? it.why() ?? "" : ""); })()`);
  if (greyed) return greyed;
  await cmd(page, path);
  // a dialog comes up within a few frames; one that does not is measured at 600 ms and noted
  const t0 = Date.now();
  const shown = await page.evaluate(`new Promise((r) => { const t = performance.now(); (function poll() { if (document.querySelector("form[role=dialog], .sx-query-input")) return r(true); if (performance.now() - t > 600) return r(false); setTimeout(poll, 8); })(); })`);
  if (!shown) {
    benchWaited += Date.now() - t0;
    return "enabled, but no dialog within 600 ms";
  }
  if (submit) {
    // a list whose first choice is greyed (no doors to schedule, say) takes the first one that can be picked
    await page.evaluate(`(() => { for (const sel of document.querySelectorAll("form[role=dialog] select")) { if (!sel.selectedOptions[0]?.disabled) continue; const ok = [...sel.options].find((o) => !o.disabled); if (ok) { sel.value = ok.value; sel.dispatchEvent(new Event("change", { bubbles: true })); } } })()`);
    // the OK is pressed by script (a button under the dialog's edge is not a reason to wait for a click timeout)
    const clicked = await page.evaluate(`(() => { const f = document.querySelector("form[role=dialog]"); window.__ubForm = f; const b = f && f.querySelector("button[type=submit]"); if (!b) return "no OK button"; b.click(); return ""; })()`);
    // closed, replaced (a worksheet opens its editor), or a message shown for the values it refused: any ends the wait
    await page.waitForFunction(`(() => { const f = document.querySelector("form[role=dialog]"); return !f || f !== window.__ubForm || !!document.querySelector("form[role=dialog] .menu-dialog-error:not([hidden])"); })()`, null, { timeout: 3000 }).catch(() => {});
    const closed = !(await page.evaluate(`!!document.querySelector("form[role=dialog]")`));
    await page.evaluate("window.__ub.idle()");
    if (closed) return "";
    const err = await page.evaluate(`document.querySelector("form[role=dialog] .menu-dialog-error:not([hidden])")?.textContent ?? ""`);
    return `stayed open after OK${clicked ? ` (click: ${clicked.slice(0, 80)})` : ""}${err ? `: ${err}` : ""}`;
  }
  return "";
}

function actionsFor(all: { id: string; title: string; filter: boolean }[], leaves: { path: string; label: string }[]): Action[] {
  const out: Action[] = [];
  // palettes that sign in or talk to other people's drawings, or the network
  const pals = all.filter((p) => !PALETTE_SKIP.test(p.title));
  const showObjectInfo = (page: any) => evalIdle(page, `(() => { const id = Object.keys(window.__app.palettes.layout.palettes).find((k) => /object-?info/i.test(k)); if (id && !document.querySelector('.pal[data-pal="' + id + '"]')) window.__app.palettes.show(id); })()`);
  // every palette and panel: opened, and where it has a filter, typed into
  for (const p of pals) {
    out.push({
      group: "palette",
      name: `open ${p.title}`,
      run: async (page) => {
        await page.evaluate(`window.__app.palettes.show(${JSON.stringify(p.id)})`);
        await page.waitForSelector(`.pal[data-pal="${p.id}"]`, { timeout: 4000 }).catch(() => {});
        return "";
      },
    });
    if (p.filter) {
      out.push({
        group: "palette",
        name: `${p.title}: type in its filter`,
        run: async (page) => {
          await page.evaluate(`window.__app.palettes.show(${JSON.stringify(p.id)})`);
          // the filter of the tab in front (a palette with tabs has one per tab)
          const box = page.locator(`.pal[data-pal="${p.id}"] input[type=search]`).filter({ visible: true }).first();
          await box.focus({ timeout: 2000 }).catch(() => {});
          await page.keyboard.type("wall", { delay: 0 });
          return "";
        },
      });
    }
  }
  // the command search and Quick Search, opened, and typed into
  out.push({ group: "search", name: "Search Everything: open", run: async (page) => { await cmd(page, "Edit › Search Everything…"); await page.waitForFunction(focusedInput, null, { timeout: 4000 }).catch(() => {}); return ""; } });
  out.push({ group: "search", name: "Search Everything: type 'wall'", run: async (page) => { await cmd(page, "Edit › Search Everything…"); await page.waitForFunction(focusedInput, null, { timeout: 4000 }).catch(() => {}); await page.keyboard.type("wall", { delay: 0 }); return ""; } });
  out.push({ group: "search", name: "Quick Search: type 'wall'", run: async (page) => { await cmd(page, "Tools › Quick Search…"); await page.waitForFunction(focusedInput, null, { timeout: 4000 }).catch(() => {}); await page.keyboard.type("wall", { delay: 0 }); return ""; } });
  // selection, with Object Info open
  for (const path of ["Edit › Select All", "Edit › Invert Selection", "Edit › Select None"]) {
    out.push({ group: "selection", name: `${path.split(" › ")[1]}, Object Info open`, before: showObjectInfo, run: async (page) => { await cmd(page, path); return ""; } });
  }
  out.push({
    group: "selection",
    name: "Select Similar, Object Info open",
    before: async (page) => {
      await showObjectInfo(page);
      // Select Similar needs an object: with none selected, the first one is picked (untimed)
      await page.evaluate(`(() => { const d = window.__app.frontDrawing(); if (d.selection().size) return; const doc = d.session.doc; const first = doc.objects(doc.layers()[0].id).find((o) => !o.id.includes("/") && o.type !== 11); if (first) d.setSelection([first.id]); })()`);
    },
    run: async (page) => { await cmd(page, "Edit › Select Similar"); return ""; },
  });
  // switching drawings, 2D / 3D / Split
  out.push({ group: "drawings", name: "switch to the other open drawing", run: async (page) => { await page.evaluate(`(() => { const ds = window.__app.drawings(), f = window.__app.frontDrawing(); (ds.find((d) => d !== f) ?? f).show(); })()`); await page.evaluate("window.__ub.idle()"); return ""; } });
  out.push({ group: "views", name: "2D to 3D", before: (page) => evalIdle(page, "void window.__app.show2d()"), run: async (page) => { await page.evaluate("void window.__app.show3dAlone()"); return ""; } });
  out.push({ group: "views", name: "3D to Split (3D beside 2D)", before: (page) => evalIdle(page, "void window.__app.show3dAlone()"), run: async (page) => { await page.evaluate("void window.__app.show3d()"); return ""; } });
  out.push({ group: "views", name: "Split to 2D", before: (page) => evalIdle(page, "void window.__app.show3d()"), run: async (page) => { await page.evaluate("void window.__app.show2d()"); return ""; } });
  // the 3D display modes
  for (const mode of ["Wireframe", "Hidden Line", "Dashed Hidden Line", "Sketch", "Shaded", "Textured"]) {
    out.push({ group: "3D mode", name: mode, before: (page) => evalIdle(page, "void window.__app.show3dAlone()"), run: async (page) => { await cmd(page, `View › Rendering › ${mode}`); await page.evaluate("window.__ub.idle()"); return ""; } });
  }
  // fit, turning, zooming
  out.push({ group: "views", name: "Fit to Window, 2D", before: (page) => evalIdle(page, "void window.__app.show2d()"), run: async (page) => { await cmd(page, "View › Fit to Window"); return ""; } });
  out.push({ group: "views", name: "Fit to Window, 3D", before: (page) => evalIdle(page, "void window.__app.show3dAlone()"), run: async (page) => { await cmd(page, "View › Fit to Window"); return ""; } });
  out.push({
    group: "views",
    name: "turn the 3D view (a drag of 300 px)",
    before: (page) => evalIdle(page, "void window.__app.show3dAlone()"),
    run: async (page) => {
      const box = await page.locator("#view3d-host canvas").first().boundingBox();
      if (!box) return "no 3D canvas";
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 20; i++) await page.mouse.move(x + (300 * i) / 20, y + (60 * i) / 20);
      await page.mouse.up();
      return "";
    },
  });
  out.push({ group: "views", name: "zoom in ten times (2D)", before: (page) => evalIdle(page, "void window.__app.show2d()"), run: async (page) => { for (let i = 0; i < 10; i++) await cmd(page, "View › Zoom In"); return ""; } });
  out.push({ group: "views", name: "zoom out ten times (2D)", before: (page) => evalIdle(page, "void window.__app.show2d()"), run: async (page) => { for (let i = 0; i < 10; i++) await cmd(page, "View › Zoom Out"); return ""; } });
  // worksheets, schedules and reports made (undone after), then the worksheets recalculated
  const sheetFirst = async (page: any): Promise<void> => {
    await dialogOf(page, "Tools › Reports › Create Schedule…", true);
  };
  out.push({ group: "make", name: "worksheet on the whole drawing", before: sheetFirst, run: (page) => dialogOf(page, "Tools › Reports › Worksheet on Drawing…", true) });
  out.push({ group: "make", name: "Recalculate Worksheets", before: sheetFirst, run: async (page) => { await cmd(page, "Tools › Reports › Recalculate Worksheets"); await page.evaluate("window.__ub.idle()"); return ""; } });
  out.push({ group: "make", name: "Create Schedule", run: (page) => dialogOf(page, "Tools › Reports › Create Schedule…", true) });
  out.push({ group: "make", name: "Create Report", run: (page) => dialogOf(page, "Tools › Reports › Create Report…", true) });
  // the PDF export and print dialogs, cancelled
  out.push({ group: "print", name: "Export PDF dialog", run: (page) => dialogOf(page, "File › Export › Export PDF…", false) });
  out.push({ group: "print", name: "Print dialog", run: (page) => dialogOf(page, "File › Print…", false) });
  // every other menu command with "…": the dialog it opens, cancelled
  for (const leaf of leaves) {
    if (!leaf.label.endsWith("…") || leaf.path.startsWith("Window › Palettes")) continue;
    // the search and Quick Search open the command palette: measured above; the make and print dialogs are measured below
    if (/^Edit › Search Everything|^Tools › Quick Search|^Tools › Reports › (Worksheet on Drawing|Create Schedule|Create Report)|^File › (Export › Export PDF|Print)/.test(leaf.path)) continue;
    if (SKIP.some(([re]) => re.test(leaf.path))) continue;
    out.push({ group: "dialog", name: leaf.path, run: (page) => dialogOf(page, leaf.path, false) });
  }
  return out;
}

// ---------------------------------------------------------------- running
const req = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"));
const { chromium } = req("playwright");

/** Cancels what is open, closes the palettes the action opened, and undoes the drawing steps it made. */
async function tidy(page: any, shownBefore: string[]): Promise<number> {
  for (let i = 0; i < 3 && (await page.evaluate("window.__ub.dialogOpen()")); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(40);
  }
  await page.evaluate(`(() => { for (const id of window.__ub.palsShown()) if (!${JSON.stringify(shownBefore)}.includes(id)) window.__app.palettes.toggle(id); })()`);
  const steps = await page.evaluate(`window.__ub.uncount()`);
  for (let i = 0; i < steps; i++) await page.evaluate(`window.__app.frontDrawing().session.undo()`);
  await page.evaluate("window.__ub.idle()");
  return steps;
}

/** The text and values of the dialogs and palettes on screen, read once after an action's first run (--snapshot): the panels' output, to compare before and after a change. */
const SNAP_READ = `(() => {
  const pick = (root) => [...root.querySelectorAll("input, select, textarea")].map((el) => el.tagName + ":" + (el.type || "") + ":" + (el.type === "checkbox" || el.type === "radio" ? el.checked : el.value) + ":" + (el.disabled ? "off" : "on"));
  const out = [];
  for (const f of document.querySelectorAll("form[role=dialog]")) out.push({ kind: "dialog", text: f.innerText, values: pick(f) });
  for (const p of document.querySelectorAll(".pal[data-pal]")) out.push({ kind: "palette", id: p.getAttribute("data-pal"), text: p.innerText, values: pick(p) });
  return out;
})()`;
let currentDrawing = "";
const snapped = new Set<string>();

/** One timed run of an action at a selection state. */
async function runOnce(page: any, a: Action, state: State, shownBefore: string[]): Promise<{ paint: number; longest: number; blocked: number; note: string }> {
  const ph: number[] = [];
  const mark = (): void => void ph.push(Date.now());
  mark();
  await page.evaluate("window.__ub.count(window.__app.frontDrawing().session)");
  await selectState(page, state);
  const picked = await page.evaluate("window.__app.frontDrawing().selection().size");
  if (a.before) await a.before(page);
  mark();
  await page.evaluate("window.__ub.idle()");
  mark();
  await page.evaluate("window.__ub.begin()");
  benchWaited = 0;
  const note = await a.run(page);
  mark();
  const r = await page.evaluate("window.__ub.end()");
  if (snapFile && !snapped.has(`${a.group}: ${a.name}|${state}`)) {
    snapped.add(`${a.group}: ${a.name}|${state}`);
    appendFileSync(snapFile, JSON.stringify({ drawing: currentDrawing, group: a.group, name: a.name, state, note, panels: await page.evaluate(SNAP_READ) }) + "\n");
  }
  r.paint = Math.max(0, r.paint - benchWaited);
  mark();
  const steps = await tidy(page, shownBefore);
  mark();
  if (process.env.PHASES) console.log(`    phases ms ${ph.slice(1).map((t, i) => t - ph[i]!).join(" ")}  (${a.name})`);
  const sel = `${picked} selected`;
  return { ...r, note: [note, steps ? `undid ${steps} step${steps > 1 ? "s" : ""}` : "", sel].filter(Boolean).join("; ") };
}

/** The functions the action spent its time in: the ones it is, and the ones with what they call. */
async function profileRun(cdp: any, page: any, a: Action, state: State, shownBefore: string[]): Promise<string> {
  await selectState(page, state);
  if (a.before) await a.before(page);
  await page.evaluate("window.__ub.idle()");
  await page.evaluate("window.__ub.count(window.__app.frontDrawing().session)");
  await cdp.send("Profiler.start");
  await a.run(page);
  await page.evaluate("window.__ub.end()");
  const { profile } = (await cdp.send("Profiler.stop")) as { profile: { nodes: any[]; samples: number[]; timeDeltas: number[] } };
  await tidy(page, shownBefore);
  const by = new Map<number, string>();
  const up = new Map<number, number>();
  for (const x of profile.nodes) {
    for (const c of x.children ?? []) up.set(c, x.id);
    by.set(x.id, `${x.callFrame.functionName || "(anon)"} ${x.callFrame.url.replace(/^.*?\/(src|packages|node_modules)\//, "$1/").replace(/\?.*/, "")}:${x.callFrame.lineNumber + 1}`);
  }
  const self = new Map<string, number>();
  const incl = new Map<string, number>();
  profile.samples.forEach((id, i) => {
    const ms = profile.timeDeltas[i]! / 1000;
    const name = by.get(id)!;
    self.set(name, (self.get(name) ?? 0) + ms);
    const seen = new Set<string>();
    for (let at: number | undefined = id; at !== undefined; at = up.get(at)) seen.add(by.get(at)!);
    for (const f of seen) incl.set(f, (incl.get(f) ?? 0) + ms);
  });
  const most = (m: Map<string, number>): [string, number][] => [...m].filter(([f]) => !/^\((program|idle|root|garbage)\)/.test(f)).sort((a, b) => b[1] - a[1]).slice(0, top);
  let text = "    itself:\n";
  for (const [f, ms] of most(self)) text += `    ${ms.toFixed(1).padStart(9)} ms  ${f}\n`;
  text += "    with what it calls:\n";
  for (const [f, ms] of most(incl)) text += `    ${ms.toFixed(1).padStart(9)} ms  ${f}\n`;
  return text;
}

async function main(): Promise<void> {
  const selected = DRAWINGS.map((d, k) => ({ d, k })).filter(({ d }) => !words.length || words.some((w) => d.name.includes(w)));
  const server = await createServer({
    logLevel: "silent",
    root: process.cwd(),
    server: { port: Number(process.env.BENCH_PORT ?? 5510), hmr: false, watch: null, forwardConsole: false },
    plugins: [
      {
        name: "bench-files",
        configureServer(s) {
          s.middlewares.use("/api/", (_q, res) => {
            res.statusCode = 404;
            res.end();
          });
          s.middlewares.use("/__bench/", (q, res) => {
            const f = join(SAMPLES, DRAWINGS[Number(q.url!.slice(1))]!.file);
            res.setHeader("content-length", statSync(f).size);
            createReadStream(f).pipe(res);
          });
        },
      },
    ],
  });
  await server.listen();
  const url = server.resolvedUrls!.local[0]!;
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const skipped = new Map<string, number>();
  if (!profileFile && !listOnly) writeFileSync(outFile, "");
  if (snapFile) writeFileSync(snapFile, "");

  for (const { d, k } of selected) {
    currentDrawing = d.name;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(600000);
    page.on("pageerror", (e: Error) => console.log(`  page error: ${e.message}`));
    await page.goto(url);
    await page.waitForFunction(`performance.getEntriesByType("resource").some((e) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(e.name)) && !!document.querySelector("#welcome-new")`);
    await openPair(page, k);
    const leaves = await menuLeaves(page);
    const pals = await palettes(page);
    const actions = actionsFor(pals, leaves);
    for (const leaf of leaves) {
      const why = SKIP.find(([re]) => re.test(leaf.path));
      if (why && leaf.label.endsWith("…")) skipped.set(why[1], (skipped.get(why[1]) ?? 0) + 1);
    }
    if (listOnly) {
      console.log(`\n${d.name}: ${actions.length} actions, ${pals.length} palettes (${pals.map((p) => p.title).join(", ")})`);
      for (const a of actions) console.log(`  ${a.group}: ${a.name}`);
      await page.close();
      continue;
    }
    if (profileFile) {
      const slow = readFileSync(profileFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row).filter((r) => r.drawing === d.name && r.paint.length && !/no dialog/.test(r.note));
      const ranked = slow.map((r) => ({ r, p: median(r.paint) })).filter((x) => x.p > 100).sort((a, b) => b.p - a.p).slice(0, kSlow);
      for (const { r, p } of ranked) {
        const a = actions.find((x) => x.group === r.group && x.name === r.name);
        if (!a) {
          console.log(`  (no action ${r.group}: ${r.name})`);
          continue;
        }
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
        const shownBefore = await page.evaluate("window.__ub.palsShown()");
        await runOnce(page, a, r.state, shownBefore);
        console.log(`\n${d.name} [${r.state}] ${p.toFixed(0)} ms median paint: ${r.group}: ${r.name}`);
        console.log(await profileRun(cdp, page, a, r.state, shownBefore));
        await cdp.detach();
      }
      await page.close();
      continue;
    }
    const todo = actions.filter((a) => !only || new RegExp(only, "i").test(`${a.group}: ${a.name}`));
    console.log(`\n${d.name}: ${todo.length} actions, selection states ${STATES_RUN.join(", ")}`);
    for (const state of STATES_RUN) {
      for (const a of todo) {
        const shownBefore = await page.evaluate("window.__ub.palsShown()");
        const runs: { paint: number; longest: number; blocked: number; note: string }[] = [];
        for (let i = 0; i < RUNS; i++) runs.push(await runOnce(page, a, state, shownBefore));
        const row: Row = {
          drawing: d.name,
          group: a.group,
          name: a.name,
          state,
          paint: runs.map((x) => Math.round(x.paint)),
          longest: runs.map((x) => Math.round(x.longest)),
          blocked: runs.map((x) => Math.round(x.blocked)),
          note: [...new Set(runs.map((x) => x.note).filter(Boolean))].join("; "),
          load: Number(loadavg()[0]!.toFixed(1)),
        };
        appendFileSync(outFile, JSON.stringify(row) + "\n");
        console.log(`  ${state.padEnd(4)} ${String(median(row.paint)).padStart(6)} ms painted, ${String(median(row.longest)).padStart(5)} longest, ${String(median(row.blocked)).padStart(5)} blocked   ${a.group}: ${a.name}${row.note ? `  [${row.note}]` : ""}`);
      }
    }
    await page.close();
  }
  if (listOnly) {
    console.log("\nmenu commands with \u2026 left out:");
    for (const [why, n] of skipped) console.log(`  ${n} x ${why}`);
  } else if (!profileFile) console.log(`\nresults: ${outFile}`);
  await browser.close();
  await server.close();
  process.exit(0);
}

void main();
