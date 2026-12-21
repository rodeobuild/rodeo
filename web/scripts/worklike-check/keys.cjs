// Tries a Work Like layout's keys in a real editor: every key and two-key shortcut in the look's
// spec must name a tool, menu command or palette Rodeo has, and every key that picks a tool is
// pressed over the drawing and must pick it. It prints a table and exits 1 when anything fails.
//
//   node scripts/worklike-check/keys.cjs <look> [--out file.json] [--shot file.png]
//
// from web/, against a dev editor (npm run dev -- --port 5398 --strictPort), at EDITOR
// (default http://localhost:5398). Playwright is the global install (npm root -g), as ui-lint uses.
// Menu commands are looked up, not run; palettes are looked up, not opened; code commands ({run})
// are pressed only when they pick a tool (Vectorworks' X X, `picks`).

const { execSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { writeFileSync } = require("node:fs");

const look = process.argv[2];
if (!look) {
  console.error("usage: node scripts/worklike-check/keys.cjs <look> [--out file.json] [--shot file.png]");
  process.exit(2);
}
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const EDITOR = process.env.EDITOR || "http://localhost:5398";

const { chromium } = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");

/** Playwright's name for the key a look's key name ("⇧1", "Alt+2", "Num0", "x") stands for; null when it can't be typed as one key. */
function pressName(name) {
  const PLACE = { "-": "Minus", "=": "Equal", ";": "Semicolon", "'": "Quote", ",": "Comma", ".": "Period", "/": "Slash", "\\": "Backslash", "[": "BracketLeft", "]": "BracketRight", "`": "Backquote" };
  const mods = [];
  let rest = name;
  for (;;) {
    const m = /^(Ctrl|Alt|Shift)\+(?=.)/.exec(rest) || /^(⇧)(?=.)/.exec(rest);
    if (!m) break;
    mods.push(m[1] === "Ctrl" ? "Control" : m[1] === "Alt" ? "Alt" : "Shift");
    rest = rest.slice(m[0].length);
  }
  let key = null;
  if (/^[a-z]$/i.test(rest)) key = `Key${rest.toUpperCase()}`;
  else if (/^\d$/.test(rest)) key = `Digit${rest}`;
  else if (/^Num\d$/.test(rest)) key = `Numpad${rest.slice(3)}`;
  else if (PLACE[rest]) key = PLACE[rest];
  else if (/^(F\d{1,2}|Delete|Backspace|Enter|Tab|Escape|Home|End|PageUp|PageDown|Arrow(Left|Right|Up|Down))$/.test(rest)) key = rest;
  if (!key) return null;
  return [...mods, key].join("+");
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  // other sessions' edits would reload the page mid-run
  await page.routeWebSocket(/.*/, () => {});
  await page.addInitScript((id) => {
    performance.setResourceTimingBufferSize(20000);
    localStorage.setItem("openvwx.look", id);
    localStorage.setItem("openvwx.look.started", id);
  }, look);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(EDITOR, { waitUntil: "load" });

  // the app's own module instances, by the URL it loaded them from
  const ready = await page.waitForFunction(
    () => performance.getEntriesByType("resource").some((e) => /\/src\/app\/ext\.ts/.test(e.name)),
    null,
    { timeout: 60000 },
  );
  await ready.dispose();
  await page.evaluate(async () => {
    const url = (path) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(`${path}?`) || n.endsWith(path)) || path;
    const mod = async (path) => import(url(path));
    const ext = await mod("/src/app/ext.ts");
    const menubar = await mod("/src/app/menubar.ts");
    for (let i = 0; i < 200 && !ext.appContext?.(); i++) await new Promise((r) => setTimeout(r, 100));
    window.__wl = { ext, menubar, looks: await mod("/src/app/looks/looks.ts"), state: await mod("/src/app/state.ts"), toolKeys: await mod("/src/app/toolKeys.ts") };
    // a blank drawing, so tools can be picked
    const nw = document.getElementById("welcome-new");
    if (nw && nw.offsetParent !== null) nw.click();
    else menubar.runMenuCommand("File › New");
    for (let i = 0; i < 100 && !ext.appContext().scene?.doc; i++) await new Promise((r) => setTimeout(r, 100));
  });
  await page.waitForTimeout(1500);

  const spec = await page.evaluate(() => {
    const { looks } = window.__wl;
    const s = looks.currentSpec();
    const one = (c) => ("tool" in c ? { tool: c.tool, mode: c.mode } : "menu" in c ? { menu: c.menu } : "palette" in c ? { palette: c.palette } : { run: true, picks: c.picks });
    return {
      id: s.id,
      current: looks.currentLook(),
      keys: Object.entries(s.keys || {}).map(([k, c]) => ({ key: k, cmd: one(c) })),
      sequences: Object.entries(s.sequences || {}).map(([k, c]) => ({ key: k, cmd: one(c) })),
    };
  });
  if (spec.current !== look) {
    console.error(`the editor came up in "${spec.current}", not "${look}"`);
    await browser.close();
    process.exit(1);
  }

  const rows = [];
  for (const [kind, list] of [["key", spec.keys], ["sequence", spec.sequences]]) {
    for (const { key, cmd } of list) {
      const row = { kind, key, does: cmd.tool ? `tool ${cmd.tool}${cmd.mode ? ` (${cmd.mode})` : ""}` : cmd.menu ? `menu ${cmd.menu}` : cmd.palette ? `palette ${cmd.palette}` : `code${cmd.picks ? ` (picks ${cmd.picks})` : ""}`, ok: true, note: "" };
      const found = await page.evaluate((c) => {
        const { ext, menubar } = window.__wl;
        if (c.menu) return menubar.menuItemAt(c.menu) ? "" : "no such menu command";
        if (c.palette) {
          const p = ext.appContext().palettes;
          const specs = p.specs;
          return specs && typeof specs.has === "function" && !specs.has(c.palette) ? "no such palette" : "";
        }
        return "";
      }, cmd);
      if (found) {
        row.ok = false;
        row.note = found;
      }
      const tool = cmd.tool && !cmd.mode ? cmd.tool : cmd.picks;
      if (kind === "key" && tool && row.ok) {
        const press = pressName(key);
        if (!press) row.note = "not pressed (no single key)";
        else {
          // start from another tool, so a key pressed again (X X) picks rather than does its second thing
          await page.evaluate((t) => {
            const { ext, state } = window.__wl;
            ext.appContext().setTool(t === "select" ? "pan" : "select");
            state.setSelection([]);
            document.activeElement?.blur?.();
          }, tool);
          await page.waitForTimeout(60);
          await page.keyboard.press(press);
          await page.waitForTimeout(120);
          const got = await page.evaluate(() => window.__wl.state.store.tool);
          const tip = await page.evaluate((t) => window.__wl.toolKeys.toolKeyLabel(t), tool);
          if (got !== tool) {
            row.ok = false;
            row.note = `pressed ${press}: the tool is ${got}`;
          } else row.note = `pressed ${press}; tip ${tip || "(none)"}`;
          await page.keyboard.press("Escape");
        }
      }
      rows.push(row);
    }
  }

  const shot = arg("--shot");
  if (shot) await page.screenshot({ path: shot });
  await browser.close();

  const bad = rows.filter((r) => !r.ok);
  const w = (s, n) => String(s).padEnd(n).slice(0, n);
  console.log(`${w("", 2)}${w("key", 16)}${w("does", 52)}note`);
  for (const r of rows) console.log(`${r.ok ? "✓ " : "✗ "}${w(r.key, 16)}${w(r.does, 52)}${r.note}`);
  console.log(`\n${look}: ${rows.length} keys and shortcuts, ${bad.length} failing${errors.length ? `; page errors: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  const out = arg("--out");
  if (out) writeFileSync(out, JSON.stringify({ look, rows, errors }, null, 2));
  process.exit(bad.length || errors.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
