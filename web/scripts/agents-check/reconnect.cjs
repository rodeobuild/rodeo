// Checks that the Agents chat waits out a restart of the server: a run whose second model request
// breaks off, while the stand-in server is a 502 gateway for 6 s (server.mjs, "restart" in the
// message). The chat shows Reconnecting…, keeps one row of dots, and when the server answers again
// the run goes on with no error, no dots left, the answer once and each tool row once. It needs the
// dev editor and the stand-in server on their ports (see checks.cjs):
//
//   EDITOR=http://localhost:5181 node scripts/agents-check/reconnect.cjs [folder for its pictures]
//
// Each check prints ok or FAIL; it exits 1 when any fails.

const { execSync } = require("node:child_process");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");

/** Playwright from the global install: this package does not depend on it. */
function playwright() {
  try {
    return createRequire(path.join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");
  } catch {
    console.error("Playwright is not installed: npm i -g playwright && npx playwright install chromium");
    process.exit(2);
  }
}
const { chromium } = playwright();

const EDITOR = process.env.EDITOR || "http://localhost:5173";
const out = process.argv[2] || path.join(require("node:os").tmpdir(), "rodeo-agents-reconnect");
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
};

const RECONNECTING = "Reconnecting…";
const FINAL = "Built a 9 × 6 m house";
const STREAMED = "Walls first, then the roof";

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const errors = [];
  let page;
  // each run gets a fresh browser context, so a conversation saved by one run is not shown in the next
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    page = await context.newPage();
    page.on("pageerror", (e) => errors.push(String(e.stack || e).split("\n").slice(0, 3).join(" | ")));
    await page.routeWebSocket(/.*/, () => {});
    await page.addInitScript(() => performance.setResourceTimingBufferSize(20000));
    await page.goto(`${EDITOR}/`, { waitUntil: "networkidle", timeout: 120000 });
    await page.getByRole("button", { name: "New drawing" }).click();
    await page.waitForTimeout(1000);
    const ext = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/src\/app\/ext\.ts(\?|$)/.test(n)));
    await page.evaluate(async (u) => {
      const m = await import(u);
      window.__app = m.appContext();
      window.__app.palettes.show("agents");
    }, ext);
    await page.waitForTimeout(400);
    // samples every 100 ms, from before the message is sent to the end of the run
    await page.evaluate((reconnecting) => {
      window.__samples = { maxWaiting: 0, sawReconnect: false, waitingWhileReconnecting: [] };
      setInterval(() => {
        const waiting = document.querySelectorAll(".ag-waiting").length;
        const status = document.querySelector(".ag-now-text")?.textContent ?? "";
        const s = window.__samples;
        s.maxWaiting = Math.max(s.maxWaiting, waiting);
        if (status.includes(reconnecting)) {
          s.sawReconnect = true;
          s.waitingWhileReconnecting.push(waiting);
        }
      }, 100);
    }, RECONNECTING);
  };
  const say = async (text) => {
    await page.locator(".ag-input").click();
    await page.locator(".ag-input").fill(text);
    await page.keyboard.press("Enter");
  };
  const idle = (ms = 180000) => page.waitForFunction(() => !document.querySelector(".ag.running"), null, { timeout: ms });
  /** what the chat shows after a run: the tool rows' labels, and the page's text */
  const shown = () =>
    page.evaluate(
      ({ final, streamed }) => ({
        tools: [...document.querySelectorAll(".ag-tool .ag-tool-label")].map((el) => el.textContent),
        errors: document.querySelectorAll(".ag-error").length,
        waiting: document.querySelectorAll(".ag-waiting").length,
        finalCount: [...document.querySelectorAll(".ag-md")].filter((el) => el.textContent.includes(final)).length,
        streamedLeft: document.body.innerText.includes(streamed),
      }),
      { final: FINAL, streamed: STREAMED },
    );

  // ---- a baseline run with no restart: the tool rows it shows are what a restart must not change ----
  await open();
  await say("build a house");
  await page.waitForSelector(".ag.running", { timeout: 20000 });
  await idle();
  await page.waitForTimeout(300);
  const base = await shown();
  check(base.tools.length > 0 && base.finalCount === 1, "baseline: a house is built and answered", `${base.tools.length} tool rows, answer shown ${base.finalCount} time(s)`);

  // ---- the run with a restart in the middle ----
  await open();
  await say("build a house restart");
  await page.waitForSelector(".ag.running", { timeout: 20000 });
  try {
    await page.waitForFunction(
      (text) => (document.querySelector(".ag-now-text")?.textContent ?? "").includes(text),
      RECONNECTING,
      { timeout: 90000, polling: 100 },
    );
    await page.screenshot({ path: path.join(out, "reconnecting.png") });
  } catch (e) {
    // says what the chat showed instead, so a miss can be read
    const seen = await page.evaluate(() => document.querySelector(".ag")?.innerText.slice(0, 1200) ?? "(no chat)");
    console.log(`the chat never read ${RECONNECTING}; it showed:\n${seen}`);
    throw e;
  }
  await idle();
  await page.waitForTimeout(300);
  const samples = await page.evaluate(() => window.__samples);
  const after = await shown();

  check(samples.sawReconnect, "the status line reads Reconnecting… while the server is away");
  check(samples.maxWaiting <= 1, "never more than one row of dots at any moment", `max ${samples.maxWaiting}`);
  check(
    samples.waitingWhileReconnecting.length > 0 && samples.waitingWhileReconnecting.every((n) => n === 1),
    "while Reconnecting… the answer keeps exactly one row of dots",
    `${samples.waitingWhileReconnecting.length} samples`,
  );
  check(after.errors === 0, "no error is shown", `${after.errors} error row(s)`);
  check(after.waiting === 0, "no dots are left when the run ends", `${after.waiting} left`);
  check(after.finalCount === 1, "the final answer is shown once", `${after.finalCount} times`);
  check(!after.streamedLeft, "what streamed before the break is taken away");
  check(JSON.stringify(after.tools) === JSON.stringify(base.tools), "each build tool row is shown once, as in the baseline run", `${after.tools.length} rows, baseline ${base.tools.length}`);
  check(errors.length === 0, "no script errors", errors.slice(0, 3).join(" ; "));

  console.log(failed ? `\n${failed} FAILED` : "\nall passed");
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
