// Lists every command in Rodeo's own menus by the path a Work Like look's keys and buttons name it
// with ("Modify › Group"), with its key as the menu shows it, one per line, for writing a look's
// `keys` against (types.ts: the paths are never made up).
//
//   node scripts/worklike-check/menus.cjs [out.txt]
//
// from web/, against a dev editor at EDITOR (default http://localhost:5398), as keys.cjs. LOOK=<id>
// lists them with that layout on, so with the keys its menus show (its own keys on the commands it
// keys, none where it takes Rodeo's key for something else).

const { execSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { writeFileSync } = require("node:fs");

const EDITOR = process.env.EDITOR || "http://localhost:5398";
const { chromium } = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.routeWebSocket(/.*/, () => {});
  await page.addInitScript((look) => {
    performance.setResourceTimingBufferSize(20000);
    localStorage.setItem("openvwx.look", look);
    localStorage.setItem("openvwx.look.started", look);
  }, process.env.LOOK || "rodeo");
  await page.goto(EDITOR, { waitUntil: "load" });
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => /\/src\/app\/menubar\.ts/.test(e.name)), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const lines = await page.evaluate(async () => {
    const url = (path) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(`${path}?`) || n.endsWith(path)) || path;
    const menubar = await import(url("/src/app/menubar.ts"));
    const out = [];
    const walk = (rows, path) => {
      for (const r of rows) {
        if (r === "-" || !r.label) continue;
        const here = [...path, r.label];
        if (r.items) {
          let sub = [];
          try {
            sub = typeof r.items === "function" ? r.items() : r.items;
          } catch {
            sub = [];
          }
          walk(sub, here);
        } else if (r.run) out.push(`${here.join(" › ")}${r.keys ? `\t${r.keys}` : ""}`);
      }
    };
    for (const m of menubar.allMenus()) walk(m.rows, [m.title]);
    return out;
  });
  await browser.close();
  const text = `${lines.join("\n")}\n`;
  if (process.argv[2]) writeFileSync(process.argv[2], text);
  else process.stdout.write(text);
  console.error(`${lines.length} menu commands`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
