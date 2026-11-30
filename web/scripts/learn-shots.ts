// Takes the pictures of the tutorials in docs/learn. Each tutorial has a shot script,
// docs/learn/shots/<slug>.json: the steps that do in the real editor what the tutorial tells the
// reader to do (open a menu, pick a tool, drag on the drawing, fill a field), with a "shot" wherever
// the tutorial shows a picture. Running it proves the steps still work (a menu row or a button that
// is not there stops the run and says which) and writes docs/learn/img/<slug>-<name>.webp, so
// the pictures can be taken again whenever the interface changes. Run from web/, with the editor's
// dev server up (npm run dev):
//
//   npx tsx scripts/learn-shots.ts <slug> [<slug> ...]      those tutorials
//   npx tsx scripts/learn-shots.ts --all                    every shot script
//   options: --url http://localhost:5173   --keep-png   --debug <folder> (a PNG after every step)
//
// It drives headless Chromium through Playwright, which is not one of this package's
// dependencies: install it once with `npm i -g playwright && npx playwright install chromium`.
// Pictures are written as WebP with cwebp (or ImageMagick's magick), whichever is on the PATH.
//
// A shot script:
//   { "viewport": [1280, 800], "steps": [ ... ] }
// Every script starts in a new, empty drawing in millimetres at 1:100. Steps ("do"):
//   menu     { "path": ["Modify", "Convert", "Convert to Group"] }   picks a command from the app menu;
//            with "open": true the last row is only pointed at, the menus left open for a shot
//   tool     { "id": "rect" }                                        picks a tool by its id
//   click | dblclick | hover | rightclick                            at a target (below)
//   drag     { "from": target, "to": target }     with "through": [target, ...] the pointer passes those points in order
//            before it reaches "to" (a freehand stroke, an arc swept past 180 degrees)
//   any step may carry "choose": "plan.dxf" (the step opens a file dialog, which is given docs/learn/files/plan.dxf)
//            or "download": "plan.dxf" (the step saves a file, which is kept as docs/learn/files/plan.dxf)
//            click, dblclick, rightclick and drag take "with": "Shift" (or "Alt", "Meta", "Alt+Shift") to hold keys down
//   type     { "text": "2500" }      key   { "keys": "Enter" }       (Playwright key names: "Escape", "Meta+z")
//   fill     { target of a field, "value": "12" }   select { target of a drop-down, "value" or "label" }
//   check    { target of a checkbox, "on": true }
//   eval     { "code": "..." }       JavaScript run in the page: see L below
//   view     { "mode": "3d" | "2d" }   fit {}   zoom { "box": [x0, y0, x1, y1] } (world mm)
//   wait     { "ms": 300 }   waitFor { "sel": ".st-card" }
//   shot     { "name": "1", "clip": "window" | "canvas" | "menus" | { "sel": "...", "pad": 12 } | { "world": [x0, y0, x1, y1], "pad": 30 },
//              "marks": [ { target, "label": "1" } ] }               boxes drawn round things, numbered
// A target is one of:
//   "world": [x, y]        a point of the drawing, in mm
//   "at": [0.5, 0.5]       a point of the drawing's canvas, as fractions of its width and height
//   "text": "Place"        something showing exactly that text (add "in": ".th-panel" to look only inside one thing)
//   "button": "Rectangle"  a button by its tooltip or accessible name (the top bar's tools and icons show no text)
//   "sel": ".st-card"      a CSS selector (the first one showing); "nth": 2 picks another
//   "label": "Latitude"    the field, drop-down or checkbox labelled so ("field": "Latitude" means the same, and is
//                          the one to use in a mark, where "label" is the mark's number)
// In eval code (L stays this helper even if a page library such as Leaflet takes over window.L; the harness itself uses window.__learn), L has: L.s (the edit session), L.doc, L.store, L.ctx (the editor), L.layer (the active
// layer's id), L.add(shape, attrs?) (adds a shape, gives its id; colours as "#rrggbb" under fill / pen),
// L.select(ids), L.ids() (the active layer's top-level objects), L.fit(). The code is an async
// function's body; what it returns is printed.

import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Step = { readonly do: string } & { readonly [key: string]: Json };

/** The little of Playwright this script uses. */
interface Locator {
  first(): Locator;
  last(): Locator;
  nth(i: number): Locator;
  filter(o: { hasText?: RegExp; visible?: boolean }): Locator;
  locator(sel: string): Locator;
  click(o?: object): Promise<void>;
  dblclick(o?: object): Promise<void>;
  hover(o?: object): Promise<void>;
  fill(v: string): Promise<void>;
  selectOption(v: object | string): Promise<unknown>;
  setChecked(on: boolean): Promise<void>;
  waitFor(o?: object): Promise<void>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  count(): Promise<number>;
  isVisible(): Promise<boolean>;
}
interface Page {
  goto(url: string, o?: object): Promise<unknown>;
  waitForSelector(sel: string, o?: object): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  click(sel: string, o?: object): Promise<void>;
  locator(sel: string): Locator;
  getByText(text: string | RegExp, o?: { exact?: boolean }): Locator;
  getByLabel(text: string | RegExp, o?: { exact?: boolean }): Locator;
  evaluate(code: string): Promise<unknown>;
  screenshot(o: object): Promise<Uint8Array>;
  routeWebSocket(url: RegExp, handler: () => void): Promise<void>;
  addInitScript(script: string): Promise<void>;
  waitForEvent(event: string, o?: object): Promise<{ setFiles(path: string): Promise<void>; saveAs(path: string): Promise<void> }>;
  on(event: string, fn: (arg: { text(): string; type(): string }) => void): void;
  mouse: { move(x: number, y: number, o?: object): Promise<void>; down(): Promise<void>; up(): Promise<void>; click(x: number, y: number, o?: object): Promise<void>; dblclick(x: number, y: number): Promise<void> };
  keyboard: { press(keys: string): Promise<void>; type(text: string, o?: object): Promise<void>; down(key: string): Promise<void>; up(key: string): Promise<void> };
  close(): Promise<void>;
}
interface Browser {
  newPage(o: object): Promise<Page>;
  close(): Promise<void>;
}

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? "") : null;
};
const url = flag("--url") ?? "http://localhost:5173";
const debugDir = flag("--debug");
const keepPng = args.includes("--keep-png");
const root = resolve(import.meta.dirname, "../../docs/learn");
const shotsDir = join(root, "shots");
const imgDir = join(root, "img");
/** small files the scripts open, each made by a script from an empty drawing (never anyone's work) */
const filesDir = join(root, "files");
/** A file's name inside docs/learn/files: no folders, a plain name. */
function safeName(v: Json | undefined): string {
  const name = typeof v === "string" ? v : "";
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error(`"${name}" is not a plain file name`);
  return name;
}
const taken = new Set(["--url", "--debug"].flatMap((f) => (flag(f) === null ? [] : [f, flag(f)!])));
const named = args.filter((a) => !a.startsWith("--") && !taken.has(a));
const slugs = args.includes("--all") ? readdirSync(shotsDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : named;
if (!slugs.length) {
  console.error("usage: npx tsx scripts/learn-shots.ts <slug> [<slug> ...] | --all   [--url http://localhost:5173] [--debug <folder>] [--keep-png]");
  process.exit(2);
}

/** Playwright from the global install: this package does not depend on it. */
function playwright(): { chromium: { launch(o: object): Promise<Browser> } } {
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  try {
    return createRequire(join(globalRoot, "x.js"))("playwright") as { chromium: { launch(o: object): Promise<Browser> } };
  } catch {
    console.error("Playwright is not installed: npm i -g playwright && npx playwright install chromium");
    process.exit(2);
  }
}

/** What the page gets before a script's steps: L, and the marks' drawing. */
const HELPERS = `(async () => {
  const find = (p) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => new RegExp(p.replace(/[.]/g, "\\\\.") + "(\\\\?|$)").test(n));
  const { store } = await import(find("/src/app/state.ts"));
  const { appContext } = await import(find("/src/app/ext.ts"));
  const { setSelection } = await import(find("/src/app/commands.ts"));
  const L = {
    store,
    get ctx() { return appContext(); },
    get s() { return store.session; },
    get doc() { return store.session.doc; },
    get layer() { return store.activeLayerId; },
    add(shape, attrs) {
      const s = store.session;
      const a = {};
      const hexes = [attrs && attrs.fill, attrs && attrs.pen].filter(Boolean);
      const idx = hexes.length ? s.addColors(hexes) : [];
      if (attrs && attrs.fill) { a.fillPattern = 1; a.fillFore = idx[0]; a.fillBack = idx[0]; a.fillOpacity = attrs.opacity ?? 100; }
      if (attrs && attrs.pen) { const c = idx[attrs.fill ? 1 : 0]; a.penFore = c; a.penBack = c; a.lineStyle = 2; }
      if (attrs && attrs.weight) a.lineWeight = Math.round(attrs.weight / 0.0254);
      return s.addObject(store.activeLayerId, shape, undefined, Object.keys(a).length ? a : undefined);
    },
    select(ids) { setSelection(ids); appContext().requestDraw(); },
    ids() { return store.session.doc.objects(store.activeLayerId).filter((o) => o.parentId === null).map((o) => o.id); },
    fit() { appContext().fit(); },
    zoom(box) { appContext().frontDrawing().zoomTo({ x0: box[0], y0: box[1], x1: box[2], y1: box[3] }); appContext().requestDraw(); },
    toScreen(x, y) { const c = appContext(); const r = c.canvas.getBoundingClientRect(); const p = c.view.toScreen({ x, y }); return { x: r.left + p.x, y: r.top + p.y }; },
    canvasRect() { const r = appContext().canvas.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; },
    marks(list) {
      document.querySelectorAll(".learn-mark").forEach((e) => e.remove());
      for (const m of list) {
        const box = document.createElement("div");
        box.className = "learn-mark";
        box.style.cssText = "position:fixed;z-index:99999;pointer-events:none;border:2px solid #ff5a1f;border-radius:6px;box-shadow:0 0 0 2px rgba(255,255,255,.85);left:" + (m.x - 4) + "px;top:" + (m.y - 4) + "px;width:" + (m.width + 8) + "px;height:" + (m.height + 8) + "px";
        if (m.label) {
          const tag = document.createElement("div");
          tag.textContent = m.label;
          tag.style.cssText = "position:absolute;left:-11px;top:-11px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#ff5a1f;color:#fff;font:600 12px/20px Inter,system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px rgba(255,255,255,.9)";
          box.append(tag);
        }
        document.body.append(box);
      }
    },
  };
  window.__learn = L;
  window.L = L;
  return true;
})()`;

const str = (v: Json | undefined, what: string): string => {
  if (typeof v !== "string" || !v) throw new Error(`${what} is missing`);
  return v;
};
const pair = (v: Json | undefined, what: string): [number, number] => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === "number")) throw new Error(`${what} takes two numbers`);
  return v as [number, number];
};
const esc = (text: string): RegExp => new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);

/** Where on the page a target is: a locator for things of the page, a point for places on the drawing. */
async function locate(page: Page, t: { readonly [key: string]: Json }): Promise<{ locator: Locator } | { x: number; y: number }> {
  if (t.world !== undefined) {
    const [x, y] = pair(t.world, "world");
    const at = (await page.evaluate(`__learn.toScreen(${x}, ${y})`)) as { x: number; y: number };
    // a point outside the drawing's window cannot be clicked, and the click would be lost without a word
    const r = (await page.evaluate("__learn.canvasRect()")) as { x: number; y: number; width: number; height: number };
    if (at.x < r.x || at.y < r.y || at.x > r.x + r.width || at.y > r.y + r.height)
      throw new Error(`the world point [${x}, ${y}] is outside the window: add a zoom step that brings it into view first`);
    return at;
  }
  if (t.at !== undefined) {
    const [fx, fy] = pair(t.at, "at");
    const r = (await page.evaluate("__learn.canvasRect()")) as { x: number; y: number; width: number; height: number };
    return { x: r.x + r.width * fx, y: r.y + r.height * fy };
  }
  // every showing thing the "in" selector matches: a menu and its open submenus are several panels
  const scope = typeof t.in === "string" ? page.locator(t.in).filter({ visible: true }) : null;
  const nth = typeof t.nth === "number" ? t.nth - 1 : 0;
  let found: Locator;
  // "field" is "label" under another name, for a mark, whose "label" is its number
  if (typeof t.field === "string") return locate(page, { ...t, field: null, label: t.field });
  if (typeof t.text === "string") found = (scope ? scope.locator("*") : page.locator("button, a, label, [role], span, div, li, td, th, h1, h2, h3, p, summary, option")).filter({ hasText: esc(t.text), visible: true });
  else if (typeof t.button === "string") {
    // a button known by its tooltip or accessible name: the top bar's tools and icons have no text
    const name = t.button.replaceAll('"', '\\"');
    const sel = `button[aria-label="${name}"], button[title="${name}"], button[aria-label^="${name}:"], button[title^="${name} ("]`;
    found = (scope ? scope.locator(sel) : page.locator(sel)).filter({ visible: true });
  } else if (typeof t.sel === "string") found = (scope ? scope.locator(t.sel) : page.locator(t.sel)).filter({ visible: true });
  else if (typeof t.label === "string") found = scope ? scope.locator(`label:has-text("${t.label.replaceAll('"', '\\"')}") input, label:has-text("${t.label.replaceAll('"', '\\"')}") select, label:has-text("${t.label.replaceAll('"', '\\"')}") textarea`) : page.getByLabel(t.label, { exact: true });
  else throw new Error("a target needs one of world, at, text, button, sel or label");
  const n = await found.count();
  if (n === 0) throw new Error(`nothing on the page matches ${JSON.stringify({ text: t.text, button: t.button, sel: t.sel, label: t.label, in: t.in })}`);
  // of nested matches for a text, the innermost is the thing itself
  return { locator: typeof t.text === "string" && typeof t.nth !== "number" ? found.last() : found.nth(nth) };
}

async function boxOf(page: Page, t: { readonly [key: string]: Json }): Promise<{ x: number; y: number; width: number; height: number }> {
  if (t.worldBox !== undefined || (Array.isArray(t.world) && t.world.length === 4)) {
    const b = (t.worldBox ?? t.world) as number[];
    const a = (await page.evaluate(`__learn.toScreen(${b[0]}, ${b[3]})`)) as { x: number; y: number };
    const c = (await page.evaluate(`__learn.toScreen(${b[2]}, ${b[1]})`)) as { x: number; y: number };
    return { x: a.x, y: a.y, width: c.x - a.x, height: c.y - a.y };
  }
  const at = await locate(page, t);
  if ("locator" in at) {
    const b = await at.locator.boundingBox();
    if (!b) throw new Error(`${JSON.stringify(t)} has no place on the page`);
    return b;
  }
  return { x: at.x - 14, y: at.y - 14, width: 28, height: 28 };
}

async function pointer(page: Page, t: { readonly [key: string]: Json }, how: "click" | "dblclick" | "hover" | "rightclick"): Promise<void> {
  const at = await locate(page, t);
  if ("locator" in at) {
    if (how === "click") await at.locator.click();
    else if (how === "dblclick") await at.locator.dblclick();
    else if (how === "rightclick") await at.locator.click({ button: "right" });
    else await at.locator.hover();
    return;
  }
  if (how !== "hover") await clearOfFurniture(page, at, `the point you ${how}`);
  if (how === "click") await page.mouse.click(at.x, at.y);
  else if (how === "dblclick") await page.mouse.dblclick(at.x, at.y);
  else if (how === "rightclick") await page.mouse.click(at.x, at.y, { button: "right" });
  else await page.mouse.move(at.x, at.y);
}

/** A click or drag that starts on a point of the drawing must not start under the view cube or a bar floating over it: the bar would take it. */
async function clearOfFurniture(page: Page, p: { x: number; y: number }, what: string): Promise<void> {
  const hit = (await page.evaluate(
    `(() => { const x = ${p.x}, y = ${p.y};
      for (const [name, sel] of [["the view cube", ".ovc"], ["the View bar", "#viewbar > *"], ["the Mode bar", "#modebar"], ["the Snapping bar", "#snapbar"], ["the cursor readout", "#sb-cursor"], ["the data bar", ".databar"]]) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return name;
        }
      }
      return ""; })()`,
  )) as string;
  if (hit) throw new Error(`${what} is under ${hit}: zoom so it is clear`);
}

/** Does something with keys held down: "with": "Shift", or "Alt+Shift" (Playwright key names; ⌘ is "Meta", ⌥ is "Alt"). */
async function holding(page: Page, keys: Json | undefined, act: () => Promise<void>): Promise<void> {
  const held = typeof keys === "string" ? keys.split("+").map((k) => k.trim()).filter(Boolean) : [];
  for (const k of held) await page.keyboard.down(k);
  try {
    await act();
  } finally {
    for (const k of held.reverse()) await page.keyboard.up(k);
  }
}

/** Writes a PNG as WebP beside it (and drops the PNG), with whichever converter is on the PATH. */
function toWebp(png: string): string {
  const out = png.replace(/\.png$/, ".webp");
  try {
    execFileSync("cwebp", ["-quiet", "-q", "82", png, "-o", out]);
  } catch {
    try {
      execFileSync("magick", [png, "-quality", "82", out]);
    } catch {
      throw new Error("no WebP converter found: install cwebp (brew install webp) or ImageMagick");
    }
  }
  if (!keepPng) rmSync(png);
  return out;
}

async function runScript(browser: Browser, slug: string): Promise<{ shots: number; problem: string | null }> {
  const file = join(shotsDir, `${slug}.json`);
  if (!existsSync(file)) return { shots: 0, problem: `no shot script at ${file}` };
  let script: { viewport?: [number, number]; steps?: Step[] };
  try {
    script = JSON.parse(readFileSync(file, "utf8")) as { viewport?: [number, number]; steps?: Step[] };
  } catch (err) {
    return { shots: 0, problem: `${file} is not JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  const [w, h] = script.viewport ?? [1280, 800];
  // a British locale gives a new drawing in millimetres at 1:100
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, locale: "en-GB", colorScheme: "dark" });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // edits to the source while the pictures are taken must not reload the page
  await page.routeWebSocket(/.*/, () => {});
  // without the browser's own file pickers the editor falls back to a file input and a download,
  // which a step can answer ("choose") and catch ("download")
  await page.addInitScript("delete window.showOpenFilePicker; delete window.showSaveFilePicker; delete window.showDirectoryPicker;");
  let shots = 0;
  let at = -1;
  try {
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("#welcome-new", { timeout: 60_000 });
    await page.click("#welcome-new");
    await page.waitForTimeout(900);
    await page.evaluate(HELPERS);
    // every script starts in the plan view, whatever the editor did on opening
    await page.evaluate("__learn.ctx.show2d()");
    await page.waitForTimeout(200);
    const steps = script.steps ?? [];
    for (const [i, step] of steps.entries()) {
      at = i;
      // a step that opens a file dialog names the file to give it; one that saves a file names what to keep it as
      const chooser = typeof step.choose === "string" ? page.waitForEvent("filechooser", { timeout: 20_000 }).catch(() => null) : null;
      const download = typeof step.download === "string" ? page.waitForEvent("download", { timeout: 90_000 }).catch(() => null) : null;
      switch (step.do) {
        case "menu": {
          const path = step.path as string[];
          if (!Array.isArray(path) || !path.length) throw new Error("menu needs a path");
          // a menu left open by an earlier step (for its picture) is closed first: the button would only shut it
          // (Escape shuts one level at a time)
          for (let i = 0; i < 5 && (await page.locator(".menu-panel").filter({ visible: true }).count()) > 0; i++) {
            await page.keyboard.press("Escape");
            await page.waitForTimeout(150);
          }
          // a look with its own menu bar (Vectorworks) has no menu button: the path's first name is a title there
          const strip = page.locator(`.menu-strip-title[data-title="${path[0]}"]`);
          const bar = !(await page.locator("#btn-menu").isVisible()) && (await strip.count()) > 0;
          if (bar) await strip.first().click();
          else await page.click("#btn-menu");
          await page.waitForTimeout(150);
          // the rows already taken, by where they are: a submenu's row can carry its parent's name (Modify › Join › Join)
          const taken: string[] = [];
          for (const [k, label] of path.entries()) {
            if (bar && k === 0) continue;
            const rows = page.locator(".menu-panel .menu-label").filter({ hasText: esc(label), visible: true });
            // the row in the panel opened last is the rightmost one: a submenu row can carry a top-level name (Tools › Plug-ins)
            let row: Locator | null = null;
            let rowX = -Infinity;
            for (let i = (await rows.count()) - 1; i >= 0; i--) {
              const b = await rows.nth(i).boundingBox();
              if (b && b.x > rowX && !taken.includes(`${Math.round(b.x)},${Math.round(b.y)}`)) { row = rows.nth(i); rowX = b.x; }
            }
            if (!row) throw new Error(`the menu has no row "${label}" (in ${path.slice(0, k).join(" › ") || "the menu bar"})`);
            const at = await row.boundingBox();
            if (at) taken.push(`${Math.round(at.x)},${Math.round(at.y)}`);
            if (k === path.length - 1 && step.open === true) await row.hover();
            else await row.click();
            await page.waitForTimeout(180);
          }
          break;
        }
        case "tool":
          await page.evaluate(`__learn.ctx.setTool(${JSON.stringify(str(step.id, "tool id"))})`);
          break;
        case "click":
        case "dblclick":
        case "hover":
        case "rightclick":
          await holding(page, step.with, () => pointer(page, step, step.do as "click"));
          break;
        case "drag": {
          const a = await locate(page, step.from as { [key: string]: Json });
          const b = await locate(page, step.to as { [key: string]: Json });
          const p = async (x: { locator: Locator } | { x: number; y: number }): Promise<{ x: number; y: number }> => {
            if (!("locator" in x)) return x;
            const r = await x.locator.boundingBox();
            if (!r) throw new Error("a drag's end has no place on the page");
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          };
          const [from, to] = [await p(a), await p(b)];
          const via: { x: number; y: number }[] = [];
          if (Array.isArray(step.through)) for (const t of step.through) via.push(await p(await locate(page, t as { [key: string]: Json })));
          if (!("locator" in a)) await clearOfFurniture(page, from, "the point the drag starts at");
          await holding(page, step.with, async () => {
            await page.mouse.move(from.x, from.y);
            await page.mouse.down();
            if (!via.length) await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
            for (const v of via) await page.mouse.move(v.x, v.y, { steps: 6 });
            await page.mouse.move(to.x, to.y, { steps: 6 });
            if (step.hold !== true) await page.mouse.up();
          });
          break;
        }
        case "release":
          await page.mouse.up();
          break;
        case "type":
          await page.keyboard.type(str(step.text, "text"), { delay: 15 });
          break;
        case "key":
          await page.keyboard.press(str(step.keys, "keys"));
          break;
        case "fill": {
          const t = await locate(page, step);
          if (!("locator" in t)) throw new Error("fill needs a field (label, sel or text)");
          await t.locator.fill(String(step.value ?? ""));
          await page.keyboard.press("Tab");
          break;
        }
        case "select": {
          const t = await locate(page, step);
          if (!("locator" in t)) throw new Error("select needs a drop-down (label or sel)");
          await t.locator.selectOption(typeof step.value === "string" ? step.value : { label: str(step.label2 ?? step.option, "option") });
          break;
        }
        case "check": {
          const t = await locate(page, step);
          if (!("locator" in t)) throw new Error("check needs a checkbox (label or sel)");
          await t.locator.setChecked(step.on !== false);
          break;
        }
        case "eval": {
          const got = await page.evaluate(`(async (L) => { ${str(step.code, "code")} })(window.__learn)`);
          if (got !== undefined && got !== null) console.log(`  ${slug} step ${i + 1} eval:`, typeof got === "string" ? got : JSON.stringify(got).slice(0, 600));
          break;
        }
        case "view":
          await page.evaluate(step.mode === "3d" ? "__learn.ctx.show3dAlone()" : "__learn.ctx.show2d()");
          await page.waitForTimeout(step.mode === "3d" ? 1500 : 300);
          break;
        case "fit":
          await page.evaluate("__learn.fit()");
          break;
        case "zoom":
          await page.evaluate(`__learn.zoom(${JSON.stringify(step.box)})`);
          break;
        case "wait":
          await page.waitForTimeout(typeof step.ms === "number" ? step.ms : 300);
          break;
        case "waitFor":
          await page.locator(str(step.sel, "sel")).first().waitFor({ state: "visible", timeout: 15_000 });
          break;
        case "shot": {
          const name = str(step.name, "a shot's name");
          await page.waitForTimeout(250);
          const marks: { x: number; y: number; width: number; height: number; label: string }[] = [];
          for (const m of (step.marks as { [key: string]: Json }[] | undefined) ?? []) marks.push({ ...(await boxOf(page, m)), label: typeof m.label === "string" ? m.label : "" });
          await page.evaluate(`__learn.marks(${JSON.stringify(marks)})`);
          // passing notes ("1 study drawn again") stay out of the picture unless the shot asks for them
          await page.evaluate(`(() => { const t = document.getElementById("toasts"); if (t) t.style.visibility = ${step.toasts === true ? '"visible"' : '"hidden"'}; })()`);
          let clip: { x: number; y: number; width: number; height: number } | undefined;
          const c = step.clip;
          if (c === "canvas") clip = (await page.evaluate("__learn.canvasRect()")) as { x: number; y: number; width: number; height: number };
          else if (c === "menus") {
            // the open menu and its submenus together
            const b = (await page.evaluate(`(() => { const r = [...document.querySelectorAll(".menu-panel")].map((e) => e.getBoundingClientRect()).filter((q) => q.width > 0 && q.height > 0); if (!r.length) return null; const x0 = Math.min(...r.map((q) => q.left)), y0 = Math.min(...r.map((q) => q.top)), x1 = Math.max(...r.map((q) => q.right)), y1 = Math.max(...r.map((q) => q.bottom)); return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }; })()`)) as { x: number; y: number; width: number; height: number } | null;
            if (!b) throw new Error('no menu is open for "clip": "menus" (use the menu step with "open": true first)');
            clip = { x: b.x - 24, y: b.y - 24, width: b.width + 48, height: b.height + 48 };
          } else if (c && typeof c === "object" && !Array.isArray(c)) {
            const b = await boxOf(page, c);
            const pad = typeof c.pad === "number" ? c.pad : 12;
            clip = { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad };
          }
          if (clip && marks.length > 0 && clip.width > 6 * clip.height) {
            // a long thin strip (the top bar) with something marked in it: the part round the marks is kept,
            // so the buttons are large enough to make out on the page
            const x0 = Math.min(...marks.map((m) => m.x));
            const x1 = Math.max(...marks.map((m) => m.x + m.width));
            const width = Math.min(clip.width, Math.max(600, x1 - x0 + 240));
            const x = Math.min(clip.x + clip.width - width, Math.max(clip.x, (x0 + x1) / 2 - width / 2));
            clip = { ...clip, x, width };
          }
          if (clip) {
            // kept inside the window, on whole pixels
            const x = Math.max(0, Math.floor(clip.x));
            const y = Math.max(0, Math.floor(clip.y));
            clip = { x, y, width: Math.max(8, Math.min(w - x, Math.ceil(clip.width))), height: Math.max(8, Math.min(h - y, Math.ceil(clip.height))) };
          }
          mkdirSync(imgDir, { recursive: true });
          const png = join(imgDir, `${slug}-${name}.png`);
          writeFileSync(png, await page.screenshot({ ...(clip ? { clip } : {}), type: "png" }));
          await page.evaluate("__learn.marks([])");
          const out = toWebp(png);
          shots++;
          console.log(`  ${slug}-${name}.webp  ${Math.round(statSync(out).size / 1024)} KB${clip ? `  ${clip.width}×${clip.height}` : `  ${w}×${h}`}`);
          break;
        }
        default:
          throw new Error(`no step is called "${step.do}"`);
      }
      if (chooser) {
        const dialog = await chooser;
        if (!dialog) throw new Error('the step opened no file dialog for its "choose"');
        const file = join(filesDir, safeName(step.choose));
        if (!existsSync(file)) throw new Error(`there is no docs/learn/files/${String(step.choose)} to choose`);
        await dialog.setFiles(file);
        await page.waitForTimeout(600);
      }
      if (download) {
        const got = await download;
        if (!got) throw new Error('the step saved no file for its "download"');
        mkdirSync(filesDir, { recursive: true });
        await got.saveAs(join(filesDir, safeName(step.download)));
      }
      if (step.do !== "shot" && step.do !== "wait") await page.waitForTimeout(120);
      if (debugDir) {
        mkdirSync(debugDir, { recursive: true });
        writeFileSync(join(debugDir, `${slug}-step${String(i + 1).padStart(2, "0")}-${step.do}.png`), await page.screenshot({ type: "png" }));
      }
    }
    if (errors.length) return { shots, problem: `the page reported an error: ${errors[0]}` };
    return { shots, problem: null };
  } catch (err) {
    if (debugDir) {
      mkdirSync(debugDir, { recursive: true });
      writeFileSync(join(debugDir, `${slug}-FAILED-step${at + 1}.png`), await page.screenshot({ type: "png" }).catch(() => new Uint8Array()));
    }
    const step = at >= 0 ? `step ${at + 1} (${JSON.stringify((script.steps ?? [])[at]).slice(0, 160)})` : "starting the editor";
    return { shots, problem: `${step}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}` };
  } finally {
    await page.close();
  }
}

const browser = await playwright().chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
let failed = 0;
for (const slug of slugs) {
  const { shots, problem } = await runScript(browser, slug);
  if (problem) {
    failed++;
    console.log(`FAIL ${slug}: ${problem}`);
  } else console.log(`ok   ${slug}: ${shots} picture${shots === 1 ? "" : "s"}`);
}
await browser.close();
process.exit(failed ? 1 : 0);
