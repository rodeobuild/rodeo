// Checks a set of parts from the Agents chat to the print check and the exploded view: the model's own
// titles show on the status line while it thinks; calls made together run in one step; look_3d with
// views hands back a picture of each; check_3d with print finds the thin side and the overlaps; an
// exploded look moves the view's parts and nothing in the drawing; and Model > 3D Print Check and
// View > Exploded View do the same by hand. Then a file of three parts, which comes in as one group:
// each part is checked on its own, and a finding selects its part, not the group. It needs the dev editor and the stand-in server, as
// persist.cjs does:
//
//   EDITOR=http://localhost:5182 node scripts/agents-check/parts.cjs [folder for its pictures]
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
const out = process.argv[2] || path.join(os.tmpdir(), "rodeo-parts");
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
};

const textOf = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n"));

/** a page of its own on the editor, with what its chat sends and what fails in it */
async function editor(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.stack || e).split("\n").slice(0, 3).join(" | ")));
  const sent = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/ai/chat")) sent.push(JSON.parse(r.postData() || "{}"));
  });
  await page.routeWebSocket(/.*/, () => {});
  await page.addInitScript(() => performance.setResourceTimingBufferSize(20000));
  await page.goto(EDITOR);
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => /\/src\/app\/ext\.ts(\?|$)/.test(e.name)), null, { timeout: 30000 });
  await page.locator("#welcome-new").waitFor({ timeout: 30000 });
  await page.evaluate(async () => {
    const at = (name) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(`/src/${name}?`) || n.endsWith(`/src/${name}`));
    window.__app = (await import(at("app/ext.ts"))).appContext();
    window.__explode = await import(at("app/explode.ts"));
    window.__state = await import(at("app/state.ts"));
  });
  /** picks a row of one of the menu bar's menus, as a click does */
  const menu = async (title, row) => {
    await page.click("#btn-menu");
    await page.click(`.menu-panel .menu-label:text-is(${JSON.stringify(title)})`);
    await page.click(`.menu-panel .menu-label:text-is(${JSON.stringify(row)})`);
  };
  const say = async (text) => {
    await page.evaluate(() => window.__app.palettes.show("agents"));
    await page.locator(".ag-input").click();
    await page.locator(".ag-input").fill(text);
    await page.keyboard.press("Enter");
  };
  const rows = async () => (await page.locator(".print3d-row").allInnerTexts()).map((r) => r.replace(/\s+/g, " "));
  return { page, errors, sent, menu, say, rows };
}

/** Three parts built from the chat, and the two commands by hand. */
async function built(browser) {
  const { page, errors, sent, menu, say, rows } = await editor(browser);
  await page.locator("#welcome-new").click();
  await page.evaluate(() => window.__app.palettes.show("agents"));
  await page.waitForTimeout(400);

  /** each object's lowest and highest z, in the drawing and as the 3D view draws it */
  const heights = () =>
    page.evaluate(() => {
      const doc = window.__app.frontDrawing().session.doc;
      const box = new Map();
      for (const m of doc.model3d()) {
        const b = box.get(m.objectId) ?? [Infinity, -Infinity];
        for (let i = 2; i < m.triangles.length; i += 3) {
          b[0] = Math.min(b[0], m.triangles[i]);
          b[1] = Math.max(b[1], m.triangles[i]);
        }
        box.set(m.objectId, b);
      }
      const all = {};
      for (const [id, b] of box) {
        const seen = window.__app.view3d()?.boundsOf(new Set([id]));
        all[doc.object(id).name] = { drawing: b.map(Math.round), view: seen ? [Math.round(seen.min[2]), Math.round(seen.max[2])] : null };
      }
      return all;
    });
  const same = (h) => Object.values(h).every((p) => p.view && p.view[0] === p.drawing[0] && p.view[1] === p.drawing[1]);
  const amount = () => page.evaluate(() => window.__explode.exploded());
  const dirty = () => page.evaluate(() => window.__app.frontDrawing().session.undoCount ?? window.__app.frontDrawing().session.doc.objects().length);

  // ---- from the chat ----
  const lines = page.evaluate(
    () =>
      new Promise((resolve) => {
        const seen = [];
        let ran = false;
        const step = () => {
          const t = document.querySelector(".ag-now-text")?.textContent?.trim();
          const on = !!document.querySelector(".ag.running");
          if (on && t && seen.at(-1) !== t) seen.push(t);
          ran ||= on;
          if (ran && !on) resolve(seen);
          else requestAnimationFrame(step);
        };
        step();
      }),
  );
  await say("make three parts to 3d print");
  await page.waitForFunction(() => window.__explode.exploded() === 1, null, { timeout: 60000 });
  const apart = await heights();
  await page.waitForTimeout(300);
  const [bar, pill] = [await page.locator(".explode-bar").boundingBox(), await page.locator(".ag-pill").boundingBox()];
  check(!!bar && !!pill && bar.y >= pill.y + pill.height, "the Exploded bar comes with it, clear of the agent's pill");
  await page.screenshot({ path: path.join(out, "01-exploded.png") });
  const seen = await lines;
  check(
    ["Working out the box and lid", "Choosing wall thicknesses", "Checking it prints and looking round it"].every((t) => seen.some((s) => s.includes(t))),
    "the model's titles show on the status line as it thinks",
    seen.join(" → "),
  );
  check(apart.Box.view[0] === apart.Box.drawing[0] && apart.Lid.view[0] > apart.Box.view[1] && apart.Pin.view[0] > apart.Lid.view[1], "an exploded look parts the lid and pin upward", JSON.stringify(apart));
  const last = sent.at(-1).messages;
  const results = last.filter((m) => m.role === "tool").map(textOf);
  check(sent.length === 4, "the two reads made together took one step", `${sent.length} requests`);
  const pictures = last.filter((m) => m.role === "user" && Array.isArray(m.content)).map((m) => m.content.filter((p) => p.type === "image_url").length);
  const looked = results.find((r) => r.startsWith("1. 3D view")) ?? "";
  check(pictures.includes(3) && /\n3\. 3D view.*Exploded view, 100%.*\n?.*\(The 3 pictures follow\.\)$/s.test(looked), "one look with three views hands back three pictures, said to be exploded", `${pictures.join(", ")} pictures`);
  const print = results.map((r) => (r.includes('"print"') ? JSON.parse(r).print : null)).find(Boolean);
  check(Math.abs(print?.thinWalls?.[0]?.mm - 1) < 0.02 && print.thinWalls[0].name === "Box", "check_3d with print finds the box's 1 mm side", JSON.stringify(print?.thinWalls?.[0]));
  check(print?.overlaps?.length === 2 && print.overlaps.every((o) => [o.a.name, o.b.name].includes("Pin")), "and the pin running through the lid and into the floor", JSON.stringify(print?.overlaps));
  check((await amount()) === 0 && same(await heights()), "set back to 0, the view shows the parts where the drawing has them");
  check(!(await page.locator(".explode-bar").isVisible()), "and the bar it brought goes");

  // ---- by hand: Model > 3D Print Check ----
  const was = await dirty();
  await menu("Model", "3D Print Check");
  await page.waitForSelector(".print3d-row", { timeout: 15000 });
  const found = await rows();
  check(found.filter((r) => /^Overlap/.test(r)).length === 2 && found.filter((r) => r === "Wall 1 mm Box").length === 1, "3D Print Check lists the same, the wall once", found.join(" | "));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, "02-print-check.png") });
  await page.locator(".print3d-row", { hasText: "Wall 1 mm" }).first().click();
  await page.waitForTimeout(1500);
  check((await page.locator(".print3d-go").innerText()) === "Check Selection", "a click on a finding selects what it is on");
  await page.screenshot({ path: path.join(out, "03-thin-wall.png") });
  const overhang = page.locator(".print3d-row", { hasText: "Overhang" });
  if (await overhang.count()) {
    await overhang.first().click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(out, "04-overhang.png") });
  }

  // ---- by hand: View > Exploded View ----
  await menu("View", "Exploded View");
  await page.waitForSelector(".explode-bar:not([hidden])", { timeout: 5000 });
  await page.waitForFunction(() => window.__explode.exploded() === 1, null, { timeout: 10000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, "05-exploded-bar.png") });
  await page.locator(".explode-range").fill("40");
  await page.waitForFunction(() => Math.abs(window.__explode.exploded() - 0.4) < 0.001, null, { timeout: 5000 });
  check(!same(await heights()), "the slider moves the parts part way");
  await page.locator(".explode-close").click();
  await page.waitForFunction(() => window.__explode.exploded() === 0, null, { timeout: 5000 });
  check(same(await heights()) && !(await page.locator(".explode-bar").isVisible()), "closing the bar puts them back");
  check((await dirty()) === was, "and the drawing was never changed");
  check(errors.length === 0, "nothing failed in the page", errors[0]);
}

/** A file of three parts, which comes in as one group. */
async function kit(browser) {
  const { page, errors, sent, menu, say, rows } = await editor(browser);
  const solid = (name, [x0, y0, z0, x1, y1, z1]) => {
    const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const tris = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]);
    return `solid ${name}\n${tris.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${p[i].join(" ")}`).join("\n")}\nendloop\nendfacet`).join("\n")}\nendsolid ${name}\n`;
  };
  const stl = solid("Base", [0, 0, 0, 60, 40, 20]) + solid("Lid", [0, 0, 20, 60, 40, 21]) + solid("Pin", [20, 10, 15, 30, 20, 40]);
  const file = await page.evaluateHandle((text) => {
    const d = new DataTransfer();
    d.items.add(new File([text], "kit.stl"));
    return d;
  }, stl);
  for (const ev of ["dragenter", "dragover", "drop"]) await page.dispatchEvent("body", ev, { dataTransfer: file });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.waitForFunction(() => window.__app.frontDrawing()?.session.doc.model3d().length >= 3, null, { timeout: 15000 });
  await page.waitForTimeout(500);
  const chosen = () => page.evaluate(() => [...window.__state.store.selection].map((id) => window.__app.frontDrawing().session.doc.object(id)?.name));
  const top = await page.evaluate(() => window.__app.frontDrawing().session.doc.objects(window.__app.frontDrawing().activeLayerId()).filter((o) => o.parentId === null).map((o) => o.typeName));
  await menu("Model", "3D Print Check");
  await page.waitForSelector(".print3d-row", { timeout: 15000 });
  await page.waitForTimeout(300);
  const listed = await rows();
  check(top.length === 1 && listed.includes("Wall 1 mm Lid") && listed.filter((r) => /^Overlap .*Pin/.test(r)).length === 2, "a file of three parts comes in as one group, and each part is checked", listed.join(" | "));
  const eye = () => page.evaluate(() => window.__app.view3d().cameraState().position);
  const from = await eye();
  await page.locator(".print3d-row", { hasText: "Wall 1 mm" }).first().click();
  await page.waitForTimeout(1500);
  const to = await eye();
  check((await chosen()).join() === "Lid" && Math.hypot(...to.map((v, i) => v - from[i])) > 1, "a click on the wall selects the lid alone and goes to it", (await chosen()).join());
  await page.screenshot({ path: path.join(out, "06-group-part.png") });
  await page.locator(".print3d-go").click();
  await page.waitForFunction(() => document.querySelectorAll(".print3d-row").length === 1, null, { timeout: 10000 });
  check((await rows()).join() === "Wall 1 mm Lid", "Check Selection then checks the lid alone");
  await page.evaluate(() => window.__state.setSelection([]));
  await say("will this print?");
  await page.waitForFunction(() => /The lid is/.test(document.querySelector(".ag-turn:last-child .ag-answer")?.textContent ?? "") && !document.querySelector(".ag.running"), null, { timeout: 30000 });
  const told = JSON.parse(textOf(sent.at(-1).messages.filter((m) => m.role === "tool").at(-1))).print;
  check(sent.length === 2 && /^3 solids: 1 thin wall/.test(told.verdict) && told.thinWalls[0].name === "Lid" && told.overlaps.length === 2, "and an agent asked if it prints is told the same", told.verdict);
  check(errors.length === 0, "nothing failed in the page", errors[0]);
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const ends = await Promise.allSettled([built(browser), kit(browser)]);
  for (const e of ends) if (e.status === "rejected") check(false, "a part of the check broke off", String(e.reason.stack || e.reason).split("\n").slice(0, 4).join(" | "));
  await browser.close();
  console.log(failed ? `${failed} failed` : "all ok");
  process.exit(failed ? 1 : 0);
})();
