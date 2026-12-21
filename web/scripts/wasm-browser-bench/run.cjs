// Times a package's module against its TypeScript in a real browser engine (headless Chromium by default), where the
// editor runs: Node's V8 is older, and its calls from a module into the engine's maths cost several times Chromium's
// (2026-12-21: Math.pow imported into a module, 110 ns a call in Node 22, 22 ns in Chromium 156). Judge a weak point by
// these numbers whenever its time is in js:: maths (sin, cos, pow, hypot and the rest) or in tiny calls.
//
// From web/:
//   node_modules/.bin/esbuild <entry.ts> --bundle --format=esm --platform=browser --outfile=/tmp/<dir>/b.js
//   NODE_PATH=$(npm root -g) node scripts/wasm-browser-bench/run.cjs /tmp/<dir>/b.js packages/<name>/<name>.wasm
// CHROME_ARGS passes the browser flags (e.g. "--js-flags=--no-liftoff"). ENGINE=firefox or ENGINE=webkit picks another engine, if Playwright has it installed. Playwright is the global install
// (npm root -g). The entry exports `run(bytes: ArrayBuffer): Promise<string[]>`, given the module's bytes: it times the
// TypeScript first, then hands its package's slot the bytes (`await wasm.use(bytes)`), compares the answers to the bit,
// times the routed or strict call, times the TypeScript again, and gives back its lines. See example.ts.
// the global Playwright (NODE_PATH) before web/node_modules' own, which is older and has no browser installed
const pw = require(require.resolve("playwright", { paths: [...(process.env.NODE_PATH || "").split(":").filter(Boolean), __dirname] }));
const fs = require("fs");
(async () => {
  const [bundle, wasmPath] = process.argv.slice(2);
  if (!bundle || !wasmPath) throw new Error("usage: run.cjs <bundle.js> <module.wasm>");
  const engine = process.env.ENGINE || "chromium";
  // CHROME_ARGS="--js-flags=--no-liftoff" and the like: engine flags, to see what a tier or a feature costs
  const args = (process.env.CHROME_ARGS || "").split(" ").filter(Boolean);
  const b = await pw[engine].launch({ headless: true, args });
  const p = await b.newPage();
  await p.route("http://bench.test/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/m.wasm") return r.fulfill({ body: fs.readFileSync(wasmPath), contentType: "application/wasm" });
    if (path === "/b.js") return r.fulfill({ body: fs.readFileSync(bundle, "utf8"), contentType: "text/javascript" });
    return r.fulfill({
      contentType: "text/html",
      body: "<!doctype html><script type=module>import { run } from '/b.js'; window.__out = run(await (await fetch('/m.wasm')).arrayBuffer()).then((l) => l.join('\\n'), (e) => 'ERROR ' + e.stack);</script>",
    });
  });
  await p.goto("http://bench.test/");
  await p.waitForFunction(() => window.__out !== undefined, null, { timeout: 600000 });
  console.log(`${engine} ${b.version()}`);
  console.log(await p.evaluate(() => window.__out));
  await b.close();
})();
