// What the editor holds in memory after opening a file, and after closing it: the page's JavaScript objects, its array
// buffers (records, pictures) and its wasm modules' memories, in megabytes, garbage collected first. The file is opened and
// closed three times, each a new drawing: "closed" that grows from one time to the next is a leak.
//
//   npx tsx scripts/open-memory-bench.ts [--3d] <file>...      (from web/)
//
// --3d: each is also shown in 3D, everything in it moved, and the move undone.
//
// Needs Playwright installed globally, as view-bench.ts does.

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { createServer } from "vite";

const in3d = process.argv.includes("--3d");
const files = process.argv.slice(2).filter((a) => a !== "--3d");
if (!files.length) throw new Error("npx tsx scripts/open-memory-bench.ts <file>...");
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
const server = await createServer({ logLevel: "silent", server: { port: 5478, hmr: false, watch: null }, plugins: [serve as never] });
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await pw.chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu"] });

/** Counts the memories of the wasm modules started on the page; a memory given up no longer counts. */
const COUNT_MEMORIES = `(() => {
  const held = new Set();
  const seen = (i) => { for (const e of Object.values(i.exports)) if (e instanceof WebAssembly.Memory) held.add(new WeakRef(e)); return i; };
  const own = WebAssembly.Instance;
  WebAssembly.Instance = new Proxy(own, { construct: (t, a) => seen(new t(...a)) });
  for (const k of ["instantiate", "instantiateStreaming"]) {
    const f = WebAssembly[k].bind(WebAssembly);
    WebAssembly[k] = async (...a) => { const r = await f(...a); seen(r.instance ?? r); return r; };
  }
  window.__wasmBytes = () => { let n = 0; for (const r of held) { const m = r.deref(); if (m) n += m.buffer.byteLength; else held.delete(r); } return n; };
})()`;

const APP = `(await import(performance.getEntriesByType("resource").map((e) => e.name).find((x) => x.includes("/src/app/ext.ts")))).appContext()`;
const mb = (n: number): string => (n / 1e6).toFixed(0).padStart(5);

console.log(`${"".padEnd(44)}  MB: objects + buffers + wasm`);
for (const [i, f] of files.entries()) {
  const page = await browser.newPage();
  const label = `${basename(f).slice(0, 34).padEnd(35)}${(readFileSync(f).length / 1e6).toFixed(1).padStart(6)} MB  `;
  try {
    await page.addInitScript(`performance.setResourceTimingBufferSize(20000);${COUNT_MEMORIES}`);
    await page.goto(url);
    await page.waitForSelector("#welcome-new");
    await page.waitForTimeout(2000);
    const cdp = await page.context().newCDPSession(page);
    const held = async (): Promise<string> => {
      await page.waitForTimeout(6000);
      for (let k = 0; k < 3; k++) await cdp.send("HeapProfiler.collectGarbage");
      const { usedSize, backingStorageSize } = await cdp.send("Runtime.getHeapUsage");
      return `${mb(usedSize)} +${mb(backingStorageSize)} +${mb(await page.evaluate("__wasmBytes()"))}`;
    };
    console.log(label, "start ", await held());
    for (let k = 0; k < 3; k++) {
      await page.evaluate(`(async () => { const app = ${APP}; await app.openAnyFile(await (await fetch("/__bench/${i}")).blob(), ${JSON.stringify(basename(f))}); })()`);
      if (in3d) {
        await page.evaluate(`(async () => { const app = ${APP}; const c = await import(performance.getEntriesByType("resource").map((e) => e.name).find((x) => x.includes("/src/app/commands.ts"))); await app.show3dAlone(); await new Promise((r) => setTimeout(r, 3000)); c.selectAll(app.scene); const { store } = await import(performance.getEntriesByType("resource").map((e) => e.name).find((x) => x.includes("/src/app/state.ts"))); c.moveObjects([...store.selection].slice(0, 200), 10, 0); await new Promise((r) => setTimeout(r, 1500)); c.undo(); await new Promise((r) => setTimeout(r, 1500)); })()`);
      }
      const open = await held();
      while (await page.locator(".doc-tab-close").count()) {
        await page.locator(".doc-tab-close").first().click({ force: true });
        await page.waitForTimeout(500);
        const discard = page.getByRole("button", { name: "Discard", exact: true });
        if (await discard.count()) await discard.first().click();
        await page.waitForTimeout(500);
      }
      console.log("".padEnd(44), "open  ", open, "  closed", await held());
    }
  } catch (e) {
    console.log(label, String(e).slice(0, 200));
  }
  await page.close().catch(() => undefined);
}
await browser.close();
await server.close();
process.exit(0);
