// Presses Vectorworks' keys in the Vectorworks layout and checks what they do, as Vectorworks' own
// list and help say: X X, C C, the number and Option keys, the number pad, the arrows, U, Ctrl+2,
// the tools' tips and Help › Keyboard Shortcuts. keys.cjs checks that every key names something;
// this checks what the habits do.
//
//   node scripts/worklike-check/vectorworks.cjs [--shot file.png]
//
// from web/, against a dev editor at EDITOR (default http://localhost:5398), as keys.cjs.
const { execSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const EDITOR = process.env.EDITOR || "http://localhost:5398";
const SHOT = process.argv.includes("--shot") ? process.argv[process.argv.indexOf("--shot") + 1] : null;
const { chromium } = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.routeWebSocket(/.*/, () => {});
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(20000);
    localStorage.setItem("openvwx.look", "vectorworks");
    localStorage.setItem("openvwx.look.started", "vectorworks");
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(EDITOR, { waitUntil: "load" });
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => /\/src\/app\/ext\.ts/.test(e.name)), null, { timeout: 60000 });
  await page.evaluate(async () => {
    const url = (p) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(`${p}?`) || n.endsWith(p)) || p;
    const mod = (p) => import(url(p));
    const ext = await mod("/src/app/ext.ts");
    const menubar = await mod("/src/app/menubar.ts");
    for (let i = 0; i < 200 && !ext.appContext?.(); i++) await new Promise((r) => setTimeout(r, 100));
    window.__wl = { ext, menubar, state: await mod("/src/app/state.ts"), toolKeys: await mod("/src/app/toolKeys.ts"), looks: await mod("/src/app/looks/looks.ts") };
    const nw = document.getElementById("welcome-new");
    if (nw && nw.offsetParent !== null) nw.click();
    else menubar.runMenuCommand("File › New");
    for (let i = 0; i < 100 && !ext.appContext().scene?.doc; i++) await new Promise((r) => setTimeout(r, 100));
  });
  await page.waitForTimeout(1500);

  const st = () =>
    page.evaluate(() => {
      const { ext, state } = window.__wl;
      const c = ext.appContext();
      const o = c.view.toScreen({ x: 0, y: 0 });
      return {
        tool: state.store.tool,
        sel: state.store.selection.size,
        scale: c.view.scale,
        origin: [Math.round(o.x), Math.round(o.y)],
        view3d: !!state.store.view3d,
        undo: (state.store.session?.stepNames().undo ?? []).slice(-1)[0] ?? null,
        mode: c.controller.modes().map((g) => g.active).join(","),
      };
    });
  const results = [];
  const check = (name, ok, got) => results.push({ name, ok, got: JSON.stringify(got) });
  const press = async (k) => {
    await page.keyboard.press(k);
    await page.waitForTimeout(250);
  };

  // where the drawing is: the 2D canvas's middle
  const box = await page.evaluate(() => {
    const r = window.__wl.ext.appContext().canvas.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);

  // 4 picks the Rectangle; draw one
  await press("Digit4");
  let s = await st();
  check("4 picks Rectangle", s.tool === "rect", s.tool);
  await page.mouse.move(box.x - 80, box.y - 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 60, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  // X picks Select; the rectangle can then be selected by clicking its edge
  await press("KeyX");
  s = await st();
  check("X from Rectangle picks Selection", s.tool === "select", s.tool);
  await page.mouse.click(box.x - 80, box.y);
  await page.waitForTimeout(300);
  s = await st();
  check("clicking the rectangle's edge selects it", s.sel === 1, s.sel);
  // one X with Select in use keeps the selection; X twice in quick succession deselects
  await page.waitForTimeout(600);
  await press("KeyX");
  s = await st();
  check("one X in Select keeps the selection", s.sel === 1 && s.tool === "select", s.sel);
  await page.waitForTimeout(600);
  await press("KeyX");
  await press("KeyX");
  s = await st();
  check("X X deselects", s.sel === 0 && s.tool === "select", s.sel);
  // select again, then nudge with Shift+arrow; plain arrows pan
  await page.mouse.click(box.x - 80, box.y);
  await page.waitForTimeout(300);
  const before = await st();
  await press("Shift+ArrowRight");
  s = await st();
  check("Shift+Arrow nudges the selection (an undo step)", s.undo !== before.undo && s.sel === 1, { before: before.undo, after: s.undo });
  const pan0 = await st();
  await press("ArrowLeft");
  s = await st();
  check("Arrow pans the view", s.origin[0] !== pan0.origin[0] && s.undo === pan0.undo, { from: pan0.origin, to: s.origin });
  // C picks Zoom, C again zooms in ×2
  await press("KeyC");
  s = await st();
  check("C picks Zoom", s.tool === "zoom", s.tool);
  const z0 = s.scale;
  await press("KeyC");
  s = await st();
  check("C C zooms in ×2", Math.abs(s.scale / z0 - 2) < 0.01, s.scale / z0);
  // Ctrl+2 zooms out ×2, Ctrl+1 in ×2
  const z1 = s.scale;
  await press("Control+Digit2");
  s = await st();
  check("Ctrl+2 zooms out ×2", Math.abs(s.scale / z1 - 0.5) < 0.01, s.scale / z1);
  // number keys and Alt (Option) keys
  for (const [k, tool] of [["Digit2", "line"], ["Alt+Digit2", "doubleline"], ["Digit6", "circle"], ["Digit9", "wall"], ["Digit1", "text"], ["Equal", "mirror"], ["Alt+Equal", "rotate"], ["Minus", "reshape"], ["Shift+Minus", "offset"], ["KeyH", "pan"], ["KeyV", "visibility"]]) {
    await press(k);
    s = await st();
    check(`${k} picks ${tool}`, s.tool === tool, s.tool);
    await press("Escape");
  }
  // U goes round the Selection tool's first group of modes
  await press("KeyX");
  const m0 = (await st()).mode;
  await press("KeyU");
  s = await st();
  check("U changes the Selection tool's mode", s.mode !== m0, { from: m0, to: s.mode });
  await press("Escape");
  // tips
  const tips = await page.evaluate(() => ["select", "line", "rect", "doubleline", "zoom", "wall"].map((t) => `${t}=${window.__wl.toolKeys.toolKeyLabel(t)}`).join(" "));
  check("tips show Vectorworks' keys", /select=X/.test(tips) && /line=2/.test(tips) && /rect=4/.test(tips), tips);
  // number pad: 1 is Left Isometric (3D), 0 Top/Plan (back to the plan)
  await press("Numpad1");
  await page.waitForTimeout(800);
  s = await st();
  check("Num 1 turns to Left Isometric", s.view3d, s.view3d);
  await press("Numpad0");
  await page.waitForTimeout(800);
  s = await st();
  check("Num 0 back to Top/Plan", !s.view3d, s.view3d);
  // Help › Keyboard Shortcuts lists the layout's keys
  await page.evaluate(() => window.__wl.menubar.runMenuCommand("Help › Keyboard Shortcuts…"));
  await page.waitForTimeout(800);
  const dlg = await page.evaluate(() => {
    const d = [...document.querySelectorAll("dialog[open], .modal, [role=dialog]")].pop();
    return d ? d.innerText.slice(0, 400) : "";
  });
  check("Keyboard Shortcuts lists Vectorworks keys", /Vectorworks keys/.test(dlg) && /Select\nX/.test(dlg), dlg.slice(0, 160));
  if (SHOT) await page.screenshot({ path: SHOT });
  await browser.close();
  for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}  ${r.got}`);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\nvectorworks: ${results.length} checks, ${bad} failing${errors.length ? `; page errors: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  process.exit(bad || errors.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
