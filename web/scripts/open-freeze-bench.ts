// How long the editor's page stands still while it opens each file: for the first and the second open, the whole time, the
// longest the page went without answering, and how much of the time it was held (stretches over 50 ms), in milliseconds.
// A file whose import asks something (a PDF's page, an OBJ's units) says "over 40 s": nobody answers here.
//
//   npx tsx scripts/open-freeze-bench.ts <file>...      (from web/)
//
// Needs Playwright installed globally, as view-bench.ts does.

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { createServer } from "vite";

const files = process.argv.slice(2);
if (!files.length) throw new Error("npx tsx scripts/open-freeze-bench.ts <file>...");
const pw = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright") as { chromium: { launch(o: object): Promise<any> } };
const serve = {
  name: "bench-files",
  configureServer(s: { middlewares: { use(path: string, f: (q: { url?: string }, r: { statusCode: number; end(b?: unknown): void }) => void): void } }) {
    // no server here: its calls answer at once instead of being proxied
    s.middlewares.use("/api/", (_q, r) => {
      r.statusCode = 404;
      r.end();
    });
    s.middlewares.use("/__bench/", (q, r) => r.end(readFileSync(files[Number(q.url!.replace(/\D/g, ""))]!)));
  },
};
const server = await createServer({ logLevel: "silent", server: { port: 5473, hmr: false, watch: null }, plugins: [serve as never] });
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await pw.chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu"] });

/** Runs in the page: opens file `i` twice, timing the page's own message loop beside it. */
const measure = (i: number, name: string): string => `(async () => {
  const at = performance.getEntriesByType("resource").map((e) => e.name).find((x) => x.includes("/src/app/ext.ts"));
  const app = (await import(at)).appContext();
  const blob = await (await fetch("/__bench/${i}")).blob();
  const out = [];
  for (let k = 0; k < 2; k++) {
    let last = performance.now(), worst = 0, held = 0, on = true;
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      if (now - last > 50) held += now - last;
      last = now;
      if (on) c.port2.postMessage(0);
    };
    c.port2.postMessage(0);
    const t = performance.now();
    await app.openAnyFile(blob, ${JSON.stringify(name)});
    await new Promise((r) => setTimeout(r, 60));
    on = false;
    out.push([performance.now() - t, worst, held].map((x) => x.toFixed(0).padStart(6)).join(" "));
    await new Promise((r) => setTimeout(r, 800));
  }
  return out.join("  | ");
})()`;

console.log(`${"".padEnd(44)}  first: total  worst  held  | second: total  worst  held`);
for (const [i, f] of files.entries()) {
  const page = await browser.newPage();
  const label = `${basename(f).slice(0, 34).padEnd(35)}${(readFileSync(f).length / 1e6).toFixed(1).padStart(6)} MB  `;
  try {
    await page.addInitScript("performance.setResourceTimingBufferSize(20000)");
    await page.goto(url);
    await page.waitForSelector("#welcome-new");
    await page.waitForTimeout(2000);
    console.log(label, await Promise.race([page.evaluate(measure(i, basename(f))), new Promise((r) => setTimeout(() => r("over 40 s"), 40_000))]));
  } catch (e) {
    console.log(label, String(e).slice(0, 120));
  }
  await page.close().catch(() => undefined);
}
await browser.close();
await server.close();
process.exit(0);
