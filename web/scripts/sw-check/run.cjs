// Checks that a release doesn't break the page that is loading while it arrives: the new build's service worker takes
// over from the last one with files still on their way, and every one of them must still load. Safari stops the old worker
// as soon as it has answered with headers, so this runs in the system's WebKit (macOS with Xcode's tools, no dev server).
//
//   node scripts/sw-check/run.cjs [another sw.js]
//
// from web/. About three minutes; exits 1 when a file failed to load, or when no worker changed over (nothing was tested).

const http = require("node:http");
const { execFileSync, spawn } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const VISITS = Number(process.env.VISITS || 10);
const WORKER = readFileSync(process.argv[2] ?? join(__dirname, "../../public/sw.js"), "utf8");

/** The page: registers its release's worker, then loads files three at a time with short gaps, for the changeover to fall among them. */
const page = (release, shared) => `<!doctype html><script type="module">
window.log = [];
navigator.serviceWorker.addEventListener("controllerchange", () => log.push("changeover"));
navigator.serviceWorker.register("./sw.js?v=${release}");
const load = (url) => import(url).catch((e) => log.push("FAIL " + url + ": " + e.message));
window.done = (async () => {
  for (let i = 0; performance.now() < 2500; i += 3) {
    await Promise.all([0, 1, 2].map((k) => load("./assets/part-${shared ? "same" : release}-" + (i + k) + ".js")));
    await new Promise((r) => setTimeout(r, 50 * Math.random()));
  }
})();
</script>`;

/** One run: `shared`, the releases have the same files (so the worker has them stored); `ms`, how long a file takes to arrive. */
function run(host, shared, ms) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const js = { "content-type": "text/javascript" };
    if (url.pathname === "/sw.js") return res.writeHead(200, js).end(WORKER);
    if (!url.pathname.startsWith("/assets/")) return res.writeHead(200, { "content-type": "text/html" }).end(page(url.searchParams.get("release") ?? "0", shared));
    res.writeHead(200, { ...js, "cache-control": "public, max-age=31536000, immutable" });
    res.write("export const n = 1;");
    let sent = 0;
    const timer = setInterval(() => {
      res.write("/*x*/".repeat(10000));
      if (++sent < 5) return;
      clearInterval(timer);
      res.end();
    }, ms / 5);
  });
  return new Promise((done) => {
    server.listen(0, () => {
      let out = "";
      const child = spawn(host, [`http://localhost:${server.address().port}/`, String(VISITS)], { stdio: ["ignore", "pipe", "inherit"] });
      child.stdout.on("data", (d) => (out += d));
      child.on("exit", () => {
        server.closeAllConnections();
        server.close();
        done(out.trim().split("\n").map((l) => JSON.parse(l)));
      });
    });
  });
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), "sw-check-"));
  let bad = 0;
  try {
    const host = join(dir, "host");
    execFileSync("swiftc", ["-O", "-o", host, join(__dirname, "host.swift")], { stdio: ["ignore", "ignore", "inherit"] });
    for (const shared of [false, true])
      for (const ms of [30, 90, 200]) {
        const visits = (await run(host, shared, ms)).map((l) => (Array.isArray(l) ? l : [`FAIL ${l}`]));
        const failed = visits.filter((l) => l.some((x) => x.startsWith("FAIL")));
        const changes = visits.filter((l) => l.includes("changeover")).length;
        const ok = !failed.length && visits.length === VISITS && changes > 1;
        if (!ok) bad++;
        console.log(`${ok ? "ok  " : "FAIL"} ${shared ? "files stored before" : "files of the new release"}, ${ms} ms each: ${visits.length} visits, ${changes} changeovers, ${failed.length} with a file that didn't load`);
        if (failed[0]) console.log(`     ${failed[0].find((x) => x.startsWith("FAIL"))}`);
      }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(bad ? `${bad} failed` : "all passed");
  process.exit(bad ? 1 : 0);
})();
