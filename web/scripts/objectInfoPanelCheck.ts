// Object Info's several-object panels, as the page shows them, for each made-up selection of a public drawing: the Shape
// panel and the Attributes panel, every text and control (value, checked, indeterminate, disabled, placeholder, title).
// The check compares two runs: `--out <file>` writes the snapshot of the editor as it is; `--diff <a> <b>` says how many
// selections differ between two snapshots (0 is a pass). Old and new code are compared by running the capture on each.
//
//   npx tsx scripts/objectInfoPanelCheck.ts --out /tmp/x/new.json         (a snapshot, this code)
//   npx tsx scripts/objectInfoPanelCheck.ts --diff old.json new.json       (0 differences)
//
// The selections: 1, 2, 7, 50 and 1,000 objects of the biggest layer, the whole layer, and 12 seeded random subsets of
// 2 to 300 objects from every layer (a made-up mix). It needs Playwright and runs the editor like view-bench.ts.

import { createReadStream, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createServer } from "vite";

const args = process.argv.slice(2);
/** Object ids are new in each open (UUIDs): each is named by the order it first appears in its selection. */
const unguid = (text: string): string => {
  const seen = new Map<string, string>();
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
    if (!seen.has(id)) seen.set(id, `<id${seen.size + 1}>`);
    return seen.get(id)!;
  });
};
if (args[0] === "--diff") {
  const a = Object.fromEntries(Object.entries(JSON.parse(readFileSync(args[1]!, "utf8")) as Record<string, string>).map(([k, v]) => [k, unguid(v)]));
  const b = Object.fromEntries(Object.entries(JSON.parse(readFileSync(args[2]!, "utf8")) as Record<string, string>).map(([k, v]) => [k, unguid(v)]));
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let differ = 0;
  for (const k of keys) if (a[k] !== b[k]) {
    differ++;
    console.log(`differs: ${k}`);
  }
  console.log(`${keys.size} selections compared, ${differ} differ`);
  process.exit(differ ? 1 : 0);
}
const outAt = args.indexOf("--out");
const outFile = outAt >= 0 ? args[outAt + 1]! : "/dev/stdout";
const FILES = ["dwg/found-2026-12-08/libredwg-2018-Dynblocks.dwg", "vwx/found-2026-12-08/bedlam-floor-plan/floor-plan.vwx"];
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples");
const req = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"));
const { chromium } = req("playwright");

const server = await createServer({
  logLevel: "silent",
  server: { port: Number(process.env.BENCH_PORT ?? 5493), hmr: false, watch: null, forwardConsole: false },
  plugins: [
    {
      name: "panel-check-files",
      configureServer(s) {
        s.middlewares.use("/api/", (_q, res) => {
          res.statusCode = 404;
          res.end();
        });
        s.middlewares.use("/__check/", (req2, res) => {
          const file = join(SAMPLES, FILES[Number(req2.url!.replace(/\D/g, ""))]!);
          res.setHeader("content-length", statSync(file).size);
          createReadStream(file).pipe(res);
        });
      },
    },
  ],
});
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const snapshot: Record<string, string> = {};

/** The panels' controls, as text: every element under an .info panel with what a user sees of it. */
const PANELS = `(() => {
  const out = [];
  const walk = (el, depth) => {
    const tag = el.tagName.toLowerCase();
    const parts = [depth, tag, el.className && typeof el.className === "string" ? el.className : ""];
    if ("value" in el && el.value !== undefined && (tag === "input" || tag === "select" || tag === "textarea")) parts.push("value=" + JSON.stringify(el.value));
    if (tag === "input") parts.push("type=" + el.type, "checked=" + el.checked, "indeterminate=" + el.indeterminate, "placeholder=" + JSON.stringify(el.placeholder));
    if (tag === "select") parts.push("options=" + JSON.stringify([...el.options].map((o) => [o.value, o.text, o.disabled])));
    if (el.disabled) parts.push("disabled");
    if (el.title) parts.push("title=" + JSON.stringify(el.title));
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean).join(" ");
    if (own) parts.push("text=" + JSON.stringify(own));
    out.push(parts.join(" "));
    for (const c of el.children) walk(c, depth + 1);
  };
  for (const root of document.querySelectorAll(".info")) walk(root, 0);
  return out.join("\\n");
})()`;

for (const [k, file] of FILES.entries()) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(600000);
  page.on("pageerror", (e: Error) => console.log(`  page error: ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(`performance.getEntriesByType("resource").some((e) => /\\/src\\/app\\/ext\\.ts(\\?|$)/.test(e.name)) && !!document.querySelector("#welcome-new")`);
  await page.evaluate(`(async () => {
    const at = (name) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes("/src/" + name + "?") || n.endsWith("/src/" + name));
    window.__app = (await import(at("app/ext.ts"))).appContext();
  })()`);
  await page.evaluate(`(async () => {
    const blob = await (await fetch("/__check/${k}")).blob();
    await window.__app.openAnyFile(blob, ${JSON.stringify(basename(file))});
    window.__app.fit(false);
    await new Promise((r) => setTimeout(r, 2000));
  })()`);
  // the made-up selections: fixed sizes of the biggest layer, the whole layer, then seeded random subsets of all layers
  const sets = (await page.evaluate(`(() => {
    const doc = window.__app.frontDrawing().session.doc;
    const layers = doc.layers().map((l) => doc.objects(l.id).map((o) => o.id)).filter((a) => a.length).sort((a, b) => b.length - a.length);
    const big = layers[0];
    const every = layers.flat();
    let seed = 5;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
    const sets = [];
    for (const n of [1, 2, 7, 50, 1000]) if (big.length >= n) sets.push(big.slice(0, n));
    sets.push(big);
    for (let i = 0; i < 12; i++) {
      const n = 2 + Math.floor(rnd() * 299);
      const picked = new Set();
      while (picked.size < Math.min(n, every.length)) picked.add(every[Math.floor(rnd() * every.length)]);
      sets.push([...picked]);
    }
    return sets;
  })()`)) as string[][];
  for (const [i, ids] of sets.entries()) {
    await page.evaluate(`window.__app.frontDrawing().setSelection(${JSON.stringify(ids)})`);
    await page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))))");
    snapshot[`${basename(file)} #${i} (${ids.length} objects)`] = unguid((await page.evaluate(PANELS)) as string);
  }
  await page.close();
}
await browser.close();
await server.close();
writeFileSync(outFile, JSON.stringify(snapshot, null, 1));
console.log(`${Object.keys(snapshot).length} selections written to ${outFile}`);
