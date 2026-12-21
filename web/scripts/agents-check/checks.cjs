// Checks of what the Agents chat does, in a real browser: the line that says what the agent is
// doing, the pill over the drawing, a message written while it works, the camera travelling rather
// than jumping, the work folding into one line, object chips, the selection sent with a message,
// Undo and Redo of a reply, a place asked for and clicked, a conversation opened again, and
// View > Standard Views travelling. It needs the dev editor (npm run dev) and the stand-in server
// beside it (node scripts/agents-check/server.mjs), and Playwright, which is not one of this
// package's dependencies (npm i -g playwright && npx playwright install chromium):
//
//   node scripts/agents-check/checks.cjs [folder for its pictures]
//
// EDITOR=http://localhost:5181 points it at a dev editor on another port (npx vite --port 5181
// --strictPort, with RODEO_SERVER=http://localhost:8091 and the stand-in started with PORT=8091).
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

const EDITOR = (process.env.EDITOR || "http://localhost:5173").replace(/\/$/, "");
const out = process.argv[2] || path.join(require("node:os").tmpdir(), "rodeo-agents-check");
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
};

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

  const open = async () => {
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
  };
  const say = async (text) => {
    await page.locator(".ag-input").click();
    await page.locator(".ag-input").fill(text);
    await page.keyboard.press("Enter");
  };
  const running = () => page.evaluate(() => !!document.querySelector(".ag.running"));
  /** sends a message and waits for the run it starts to end */
  const ask = async (text) => {
    const n = sent.length;
    await say(text);
    await page.waitForFunction(() => !!document.querySelector(".ag.running"), null, { timeout: 20000 });
    await idle();
    await page.waitForTimeout(150);
    if (sent.length === n) throw new Error(`no request went out for "${text}"`);
  };
  const idle = (ms = 120000) => page.waitForFunction(() => !document.querySelector(".ag.running"), null, { timeout: ms });
  const lastUserText = () => {
    const m = sent[sent.length - 1]?.messages ?? [];
    const users = m.filter((x) => x.role === "user");
    const u = users[users.length - 1];
    return typeof u?.content === "string" ? u.content : (u?.content ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n");
  };
  const objects = () => page.evaluate(() => {
    const d = window.__app.frontDrawing();
    return d.session.doc.objects(d.activeLayerId()).filter((o) => o.parentId === null).length;
  });

  await open();

  // ---- the chat takes its whole side ----
  const before = await page.locator(".ag").boundingBox();
  await page.locator('.ag-head .ag-icon[aria-label="Full Height"]').click();
  await page.waitForTimeout(200);
  const tall = await page.locator(".ag").boundingBox();
  check(tall.height > before.height + 200 && tall.height > 700, "Full Height gives the chat its whole column", `${Math.round(before.height)} → ${Math.round(tall.height)} px`);
  await page.screenshot({ path: path.join(out, "01-tall-empty.png") });

  // ---- a run: camera travels, a message waits its turn, the work folds, Undo takes it back ----
  await say("build a house");
  await page.waitForSelector(".ag.running");
  check((await page.locator(".ag-now").isVisible()) && /Thinking|Reading|Writing/.test(await page.locator(".ag-now-text").innerText()), "the line over the message box says what the agent is doing");
  check((await page.locator(".ag-pill").count()) === 1, "a pill over the drawing says so too");
  check((await page.locator(".ag-input").getAttribute("placeholder")) === "Working. What comes next?", "the message box asks what comes next while it works");
  // write the next message while it works
  await say("what's in this drawing?");
  check(await running(), "Enter while the agent works does not stop it");
  check((await page.locator(".ag-chip.next").count()) === 1 && /what's in this drawing/.test(await page.locator(".ag-chip.next").innerText()), "the message written meanwhile waits as a chip");
  // the camera while the agent orbits: sampled every frame
  await page.waitForFunction(() => /Orbiting/.test(document.querySelector(".ag-now-text")?.textContent ?? ""), null, { timeout: 60000 });
  await page.screenshot({ path: path.join(out, "02-orbiting.png") });
  const path3d = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const v = window.__app.view3d();
        const pts = [];
        const t0 = performance.now();
        const step = () => {
          pts.push(v.cameraState().position);
          if (performance.now() - t0 < 2000) requestAnimationFrame(step);
          else resolve(pts);
        };
        requestAnimationFrame(step);
      }),
  );
  const steps = path3d.slice(1).map((p, i) => Math.hypot(p[0] - path3d[i][0], p[1] - path3d[i][1], p[2] - path3d[i][2]));
  const travel = steps.reduce((a, b) => a + b, 0);
  const moved = steps.filter((d) => d > 1).length;
  check(moved > 30 && Math.max(...steps) < travel * 0.2, "the camera travels round the model rather than jumping", `${moved} moving frames of ${steps.length}, longest step ${Math.round((Math.max(...steps) / travel) * 100)}% of the way`);

  // the first run ends, and the queued message goes by itself
  await page.waitForFunction(() => document.querySelectorAll(".ag-user").length === 2, null, { timeout: 120000 });
  check(true, "the waiting message is sent when the run ends");
  check((await page.locator(".ag-chip.next").count()) === 0, "its chip goes");
  await idle();
  await page.waitForTimeout(300);
  const heads = await page.locator(".ag-work-label").allInnerTexts();
  check(/^5 steps · \d+ s$/.test(heads[0] ?? ""), "the first reply's work folds into one line", heads[0]);
  check(await page.evaluate(() => !document.querySelector(".ag-turn .ag-work")?.classList.contains("open")), "folded once the answer is in");
  check((await page.locator(".ag-turn").first().locator(".ag-pics .ag-thumb").count()) === 1, "the picture it took stays beside the answer");
  const chipCount = await page.locator(".ag-turn").first().locator(".ag-answer button.ag-obj").count();
  check(chipCount >= 3, "objects the answer names are chips", `${chipCount} chips`);
  await page.screenshot({ path: path.join(out, "03-two-turns.png") });

  // a chip pointed at outlines its object; pressed, selects it
  const chip = page.locator(".ag-turn").first().locator(".ag-answer button.ag-obj").first();
  await chip.scrollIntoViewIfNeeded();
  await chip.hover();
  await page.waitForTimeout(400);
  check((await page.locator(".ag-outline.point:not([hidden])").count()) >= 1, "pointing at a chip outlines its object in the drawing");
  await page.screenshot({ path: path.join(out, "04-chip-hover.png") });
  await chip.click();
  await page.waitForTimeout(900);
  const sel = await page.evaluate(() => window.__app.frontDrawing().selection().size);
  check(sel === 1, "pressing it selects the object", `${sel} selected`);
  await page.mouse.move(600, 500);
  await page.waitForTimeout(300);
  check((await page.locator(".ag-outline.point").count()) === 0, "the outline goes when the pointer leaves");

  // the selection is in the message box and goes with the next message
  check((await page.locator(".ag-chip.sel").count()) === 1, "the selection shows as a chip in the message box", await page.locator(".ag-chip.sel").innerText().catch(() => ""));
  await ask("what is this?");
  const now = lastUserText().split("## Now")[1] ?? "";
  check(/The user has 1 object selected/.test(now) && /^- @?\S+ /m.test(now), "the message tells the agent what is selected", now.split("\n").slice(2, 4).join(" / ").slice(0, 140));
  check(/3D view/.test(now) && /eye \[/.test(now), "and where the 3D view stands");
  check((await page.locator(".ag-user").last().locator(".ag-user-ctx .ag-obj").count()) === 1, "the message shows the selection it carried");

  // left out: the chip's cross
  await page.locator(".ag-chip.sel .ag-chip-x").click();
  check((await page.locator(".ag-chip.sel").count()) === 0, "the selection can be left out of a message");
  await ask("and this?");
  check(!/selected/.test(lastUserText().split("## Now")[1] ?? ""), "then the message says nothing of it");

  // Undo on the first reply: nothing since has changed the drawing
  const had = await objects();
  const undo = page.locator(".ag-turn").first().locator(".ag-foot-chip");
  check((await undo.count()) === 1 && (await undo.innerText()).trim() === "Undo", "a reply that changed the drawing offers Undo");
  await undo.click();
  await page.waitForTimeout(500);
  const after = await objects();
  check(had > 0 && after === 0, "one press takes the whole turn back", `${had} → ${after} objects`);
  check((await undo.innerText()).trim() === "Redo", "and offers to put it back");
  await undo.click();
  await page.waitForTimeout(500);
  check((await objects()) === had, "Redo puts it back", `${await objects()} objects`);
  // an edit of the user's own makes the turn no longer the chat's to take back
  await page.evaluate(() => {
    const d = window.__app.frontDrawing();
    d.session.addObject(d.activeLayerId(), { kind: "rect", x0: 20000, y0: 0, x1: 21000, y1: 1000 });
  });
  await page.waitForTimeout(200);
  check(!(await undo.isVisible()), "after the user's own edit, the chip goes");

  // ---- asked to click a place ----
  await page.evaluate(() => window.__app.show2d());
  await page.waitForTimeout(300);
  await say("where should the tree go, I'll click");
  await page.waitForSelector(".ag-ask", { timeout: 30000 });
  check(/Click where the tree goes/.test(await page.locator(".ag-pill").innerText()), "the agent's request shows over the drawing", (await page.locator(".ag-pill").innerText()).replace(/\s+/g, " "));
  const canvas = await page.locator("#canvas").boundingBox();
  await page.mouse.click(canvas.x + canvas.width * 0.7, canvas.y + canvas.height * 0.3);
  await idle();
  await page.waitForTimeout(200);
  check(/"point":\{"x":-?[1-9]\d*,"y":-?[1-9]\d*/.test(await page.locator(".ag-turn").last().locator(".ag-answer").innerText()), "a click on the drawing answers it with its place", (await page.locator(".ag-turn").last().locator(".ag-answer").innerText()).slice(0, 80));

  // ---- a saved conversation comes back as it was ----
  const turns = await page.locator(".ag-turn").count();
  await page.locator('.ag-head .ag-icon[aria-label="New chat"]').click();
  await page.waitForTimeout(200);
  check((await page.locator(".ag-empty").count()) === 1, "New chat starts empty");
  await page.locator(".ag-title").click();
  await page.locator(".ctx-menu, .menu, [role=menu]").getByText(/build a house/).first().click();
  await page.waitForTimeout(800);
  check((await page.locator(".ag-turn").count()) === turns, "the conversation opens again with every reply", `${await page.locator(".ag-turn").count()} of ${turns}`);
  check(/^5 steps$/.test((await page.locator(".ag-work-label").first().innerText()).trim()), "its work folded as before", await page.locator(".ag-work-label").first().innerText());
  await page.screenshot({ path: path.join(out, "05-restored.png") });

  // ---- standard views travel too (View > Standard Views) ----
  await page.evaluate(() => window.__app.show3d());
  await page.waitForTimeout(600);
  const menubar = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/src\/app\/menubar\.ts(\?|$)/.test(n)));
  const jump = await page.evaluate(
    async (u) => {
      const { allMenus } = await import(u);
      const rows = [];
      const walk = (prefix, list, depth) => {
        for (const row of list) {
          if (row === "-") continue;
          const p = `${prefix} › ${row.label}`;
          if (row.items) {
            if (depth < 4) walk(p, typeof row.items === "function" ? row.items() : row.items, depth + 1);
          } else if (row.run) rows.push({ p, row });
        }
      };
      for (const m of allMenus()) walk(m.title, m.rows, 0);
      const front = rows.find((r) => /View › Standard Views › Front$/.test(r.p));
      if (!front) return { missing: rows.filter((r) => /Standard Views/.test(r.p)).map((r) => r.p).slice(0, 6) };
      const v = window.__app.view3d();
      const pts = [v.cameraState().position];
      front.row.run();
      return new Promise((resolve) => {
        const t0 = performance.now();
        const step = () => {
          pts.push(v.cameraState().position);
          if (performance.now() - t0 < 1600) requestAnimationFrame(step);
          else resolve({ pts });
        };
        requestAnimationFrame(step);
      });
    },
    menubar,
  );
  if (jump.missing) check(false, "View › Standard Views › Front is in the menus", jump.missing.join(", "));
  else {
    const d = jump.pts.slice(1).map((p, i) => Math.hypot(p[0] - jump.pts[i][0], p[1] - jump.pts[i][1], p[2] - jump.pts[i][2]));
    const total = d.reduce((a, b) => a + b, 0);
    const moving = d.filter((x) => x > 1).length;
    const end = jump.pts[jump.pts.length - 1];
    check(moving >= 8 && Math.max(...d) < total * 0.35, "View › Standard Views travels to the view rather than jumping", `${moving} moving frames, longest step ${Math.round((Math.max(...d) / (total || 1)) * 100)}% of the way`);
    check(Math.abs(end[0] - jump.pts[jump.pts.length - 2][0]) < 1e-6, "and comes to rest");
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
