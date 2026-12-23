// Checks that every file the desktop app is handed (a double click in the Finder, a drop on the window) keeps its
// link to that file, the first and the ones after it: a drawing without it can't sleep while the window is away,
// and isn't there after a restart (src/app/asleep.ts).
//
//   node scripts/shell-check/opens.cjs a.pln b.pln [more files]
//
// from web/, against a dev editor at EDITOR (default http://localhost:5398). The files are your own (Archicad or
// Revit projects, or drawings): opened one at a time through a stand-in shell, then the page's own note of what is
// open is read. Exits 1 when a drawing has no file, or a file no drawing.

const { execSync } = require("node:child_process");
const { closeSync, openSync, readSync, statSync } = require("node:fs");
const { createRequire } = require("node:module");
const { basename, join } = require("node:path");

const EDITOR = process.env.EDITOR || "http://localhost:5398";
const { chromium } = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");

const files = process.argv.slice(2);
if (files.length < 2) {
  console.error("Name two files or more: the first one opens by another route than the rest.");
  process.exit(2);
}
const refs = files.map((path, i) => {
  const s = statSync(path);
  return { id: `f${i}`, name: basename(path), size: s.size, modified: Math.round(s.mtimeMs), folder: "/" };
});
const read = ({ id, start, end }) => {
  const f = openSync(files[Number(id.slice(1))], "r");
  const bytes = Buffer.alloc(end - start);
  readSync(f, bytes, 0, bytes.length, start);
  closeSync(f);
  return bytes;
};

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.routeWebSocket(/.*/, () => {});
  await page.route("**/__shell/file_read?*", (route) => route.fulfill({ body: read(JSON.parse(new URL(route.request().url()).searchParams.get("a"))) }));
  await page.addInitScript((known) => {
    const heard = {};
    const answers = {
      shell_info: { shell: "check", version: "9.9.9", os: "macos", arch: "arm64", updates: false },
      page_stopped: false,
      pending_take: [],
      recent_list: [],
      kept_list: [],
      auth_state: { server: "https://rodeo.invalid", signedIn: false },
    };
    window.__rodeoShell = {
      os: "macos",
      server: "https://rodeo.invalid",
      on: (event, fn) => ((heard[event] ??= []).push(fn), () => {}),
      call: async (command, args) => {
        if (command === "file_read") return (await fetch(`/__shell/file_read?a=${encodeURIComponent(JSON.stringify(args))}`)).arrayBuffer();
        if (command === "file_stat") return known.find((r) => r.id === args.id);
        if (command === "kept_write_begin") throw new Error("nothing is kept in this check");
        return answers[command] ?? null;
      },
    };
    window.__hand = (list) => (heard.open ?? []).forEach((fn) => fn(list));
  }, refs);
  await page.goto(EDITOR, { waitUntil: "load" });
  await page.waitForSelector("#welcome-new", { timeout: 60000 });
  await page.waitForTimeout(1500);

  // the note the page keeps every few seconds of what is open (asleep.ts, keepOpenNote)
  const noted = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("rodeo.open") ?? "{}").drawings ?? []);
  for (const [i, ref] of refs.entries()) {
    await page.evaluate((r) => window.__hand([r]), ref);
    for (let waited = 0; (await noted()).length <= i && waited < 120; waited++) await page.waitForTimeout(500);
  }
  // (a drawing is in the note before its file is, while it is still being read in)
  await page.waitForTimeout(9000);
  const drawings = await noted();
  await browser.close();

  let failed = 0;
  for (const ref of refs) {
    const ok = drawings.some((d) => d.file?.id === ref.id && !d.dirty);
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${ref.name}: ${ok ? "its drawing knows its file" : "no drawing knows this file"}`);
  }
  if (drawings.length !== refs.length) failed++;
  console.log(`${drawings.length} of ${refs.length} open`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
