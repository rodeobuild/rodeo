// Checks that the Agents chat keeps its conversation as it goes: a reload brings a cut-off
// conversation back with an Interrupted note and Continue, which goes on from where it stopped
// with nothing new sent; a finished conversation comes back whole; New chat is empty after a
// reload (its old conversation still in the title menu); and a network failure offers Continue.
// It needs the dev editor (EDITOR, e.g. http://localhost:5182) and the stand-in server beside it
// on the port the editor's RODEO_SERVER names (node scripts/agents-check/server.mjs), and
// Playwright, installed globally as checks.cjs uses it:
//
//   EDITOR=http://localhost:5182 node scripts/agents-check/persist.cjs [folder for its pictures]
//
// Each check prints ok or FAIL; it exits 1 when any fails.

const { execSync } = require("node:child_process");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const os = require("node:os");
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
const out = process.argv[2] || path.join(os.tmpdir(), "rodeo-agents-persist");
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
};

/** The text of a message as the model sees it (string or parts). */
const textOf = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n"));
/** A user message the conversation's own (not the pictures handed back after a tool). */
const isUserMessage = (m) => m?.role === "user" && !textOf(m).startsWith("Pictures from the tools above:");

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.stack || e).split("\n").slice(0, 3).join(" | ")));
  const sent = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/ai/chat")) sent.push(JSON.parse(r.postData() || "{}"));
  });
  await page.routeWebSocket(/.*/, () => {});
  await page.addInitScript(() => performance.setResourceTimingBufferSize(20000));

  /** Gives the page its app handle and shows the Agents panel (after a load, too). */
  const attach = async () => {
    await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => /\/src\/app\/ext\.ts(\?|$)/.test(e.name)), null, { timeout: 30000 });
    const ext = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/src\/app\/ext\.ts(\?|$)/.test(n)));
    await page.evaluate(async (u) => {
      const m = await import(u);
      window.__app = m.appContext();
      window.__app.palettes.show("agents");
    }, ext);
    await page.waitForTimeout(400);
  };
  /**
   * Reloads the page keeping the open drawings (AppContext.reload), answering the question a run in
   * progress asks. A reload is refused while an agent call holds the window (the leave guard says
   * so in a toast), so it is asked again until the page goes.
   */
  const reloadKeeping = async () => {
    for (let tries = 0; tries < 30; tries++) {
      const loaded = page.waitForEvent("load", { timeout: 2500 }).then(() => true, () => false);
      // the call's own promise ends with the page going, so it is not waited for
      page.evaluate(() => window.__app.reload()).catch(() => undefined);
      const again = page.getByRole("button", { name: "Reload", exact: true });
      if (await again.waitFor({ state: "visible", timeout: 1200 }).then(() => true, () => false)) {
        console.log("     (the reload asks first: Reload)");
        await again.click({ timeout: 5000 }).catch(() => undefined);
      }
      if (await loaded) break;
      console.log(`     (the reload was refused, asking again: try ${tries + 1})`);
      await page.waitForTimeout(800);
    }
    await page.waitForTimeout(800);
    await attach();
  };
  const say = async (text) => {
    await page.locator(".ag-input").click();
    await page.locator(".ag-input").fill(text);
    await page.keyboard.press("Enter");
  };
  const running = () => page.evaluate(() => !!document.querySelector(".ag.running"));
  const idle = (ms = 120000) => page.waitForFunction(() => !document.querySelector(".ag.running"), null, { timeout: ms });
  const userCount = () => page.locator(".ag-user").count();

  await page.goto(`${EDITOR}/`, { waitUntil: "networkidle", timeout: 120000 });
  await page.getByRole("button", { name: "New drawing" }).click();
  await page.waitForTimeout(1000);
  await attach();

  // (a) a run cut off by a reload comes back Interrupted, and Continue goes on from where it stopped
  try {
    await say("build a house");
    // the overview and the first build have both run and shown their results
    await page.waitForFunction(() => document.querySelectorAll('.ag-tool[data-state="done"]').length >= 2, null, { timeout: 60000 });
    console.log("   (the first build has shown its result)");
    // the planner saves a step as it ends, at most every 1.5 s: give that save time to land
    await page.waitForTimeout(2500);
    const name = await page.evaluate(() => window.__app.frontDrawing().name());
    await reloadKeeping();
    await page.waitForSelector(".ag-interrupted", { timeout: 20000 });
    const back = await page.evaluate(() => window.__app.frontDrawing().name());
    check(back === name, "the drawing comes back under its name", `${name} → ${back}`);
    const firstUser = await page.locator(".ag-user").first().innerText().catch(() => "");
    check((await userCount()) === 1 && /build a house/.test(firstUser), "the conversation is shown again with its message");
    check((await page.locator('.ag-tool[data-state="done"]').count()) >= 2, "and the work it had done, with the results");
    const note = page.locator(".ag-interrupted");
    check((await note.count()) === 1 && /Interrupted/.test(await note.innerText()) && (await note.locator("button", { hasText: "Continue" }).count()) === 1, "it says Interrupted, with Continue");
    await note.screenshot({ path: path.join(out, "persist-interrupted.png") });
    await page.screenshot({ path: path.join(out, "persist-interrupted-page.png") });

    const n = sent.length;
    await note.locator("button", { hasText: "Continue" }).click();
    await page.waitForFunction(() => !!document.querySelector(".ag.running"), null, { timeout: 20000 });
    check((await page.locator(".ag-interrupted").count()) === 0, "Continue takes the note away");
    await idle();
    await page.waitForTimeout(300);
    const first = sent[n];
    const msgs = first?.messages ?? [];
    const call = msgs.flatMap((m) => m.tool_calls ?? []).find((c) => c.function.name === "build");
    const result = msgs.find((m) => m.role === "tool" && call && m.tool_call_id === call.id);
    check(!!call && !!result && !/^(Stopped|Not run)/.test(result.content), "the first request after Continue has the earlier build call and its result", call ? result?.content?.slice(0, 50) : "no build call");
    const users = msgs.filter(isUserMessage);
    check(users.length === 1 && /build a house/.test(textOf(users[0])), "no new user message was added", `${users.length} user message(s) sent`);
    const answer = await page.locator(".ag-turn").last().locator(".ag-answer").innerText();
    check(!(await running()) && /house/.test(answer) && (await page.locator(".ag-interrupted").count()) === 0, "the run goes on and finishes with an answer", answer.replace(/\s+/g, " ").slice(0, 70));
  } catch (err) {
    check(false, "(a) cut off by a reload, then Continue", String(err.message).split("\n")[0]);
  }

  // (b) a finished conversation comes back whole, with no note
  try {
    const before = await page.locator(".ag-answer").last().innerText();
    await reloadKeeping();
    await page.waitForSelector(".ag-user", { timeout: 20000 });
    await page.waitForTimeout(500);
    check((await userCount()) === 1 && /build a house/.test(await page.locator(".ag-user").first().innerText()), "a finished conversation survives a reload: the same message");
    check((await page.locator(".ag-interrupted").count()) === 0, "and no Interrupted note");
    const after = await page.locator(".ag-answer").last().innerText();
    check(/Built a 9/.test(after) && /Built a 9/.test(before), "and its answer", after.replace(/\s+/g, " ").slice(0, 70));
  } catch (err) {
    check(false, "(b) a finished conversation survives a reload", String(err.message).split("\n")[0]);
  }

  // (c) New chat, then a reload: the drawing's chat is empty, the old one still in the title menu
  try {
    await page.locator('.ag-head .ag-icon[aria-label="New chat"]').click();
    await page.waitForTimeout(300);
    check((await page.locator(".ag-empty").count()) === 1, "New chat starts empty");
    await reloadKeeping();
    await page.waitForTimeout(800);
    check((await page.locator(".ag-empty").count()) === 1 && (await userCount()) === 0 && (await page.locator(".ag-interrupted").count()) === 0, "after a reload the drawing's chat is empty");
    await page.locator(".ag-title").click();
    // the menu is listed from the saved conversations, after the click
    await page.waitForSelector(".ctx-menu, .menu, [role=menu]", { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    const hits = await page.locator(".ctx-menu, .menu, [role=menu]").getByText(/build a house/).count();
    check(hits >= 1, "the old conversation is still in the title menu");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  } catch (err) {
    check(false, "(c) New chat then a reload", String(err.message).split("\n")[0]);
  }

  // (d) the network fails for a while: the error has Continue, and it finishes the run
  try {
    await page.route("**/api/ai/chat", (r) => r.abort());
    try {
      await say("build a house");
      const cont = page.locator(".ag-error button", { hasText: "Continue" });
      await cont.waitFor({ timeout: 60000 });
      const errText = await page.locator(".ag-error").last().innerText();
      check(/could not be reached/.test(errText), "a lost connection says so, with Continue", errText.replace(/\s+/g, " ").slice(0, 80));
      await page.screenshot({ path: path.join(out, "persist-error-continue.png") });
    } finally {
      await page.unroute("**/api/ai/chat");
    }
    await page.locator(".ag-error button", { hasText: "Continue" }).click();
    await page.waitForFunction(() => !!document.querySelector(".ag.running"), null, { timeout: 20000 });
    await idle();
    await page.waitForTimeout(300);
    const answer = await page.locator(".ag-turn").last().locator(".ag-answer").innerText();
    check(/house/.test(answer) && (await page.locator(".ag-error").count()) === 0, "Continue after the failure finishes the run", answer.replace(/\s+/g, " ").slice(0, 70));
  } catch (err) {
    check(false, "(d) a network failure, then Continue", String(err.message).split("\n")[0]);
  }

  if (errors.length) console.log("PAGE ERRORS:\n" + [...new Set(errors)].slice(0, 10).join("\n"));
  check(errors.length === 0, "no script errors");
  console.log(failed ? `\n${failed} FAILED` : "\nall passed");
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
