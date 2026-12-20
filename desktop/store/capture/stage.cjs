// node stage.cjs <device>   (device: iphone | ipadWide)
// Builds the stage scene in a blank drawing through the editor's own code: the Create Stage command, the
// Straight Truss and Truss Tower tools (driven through their pointer handlers), the Lighting Device placement
// that the Lighting Device tool calls, Dark Stage and Show Beams in 3D. Then saves pictures and scene.vwx.
const fs = require("node:fs");
const path = require("node:path");
const { open, appModule, WORK } = require("./lib.cjs");

const HERE = path.join(WORK, "stage");
fs.mkdirSync(HERE, { recursive: true });
const DEVICE = process.argv[2] || "iphone";
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const snap = (page, name) => page.screenshot({ path: path.join(HERE, `${name}.png`) });

// Stage geometry, mm. Stage centre on the origin; the audience sits toward -y (the front).
const STAGE = { hw: 6000, hd: 4000, h: 1200 };
const TRUSS_H = 5500;
const TOWER_X = 6800;
const FRONT_Y = -3200;
const MID_Y = 0;
const REAR_Y = 3200;

// Palette: ember orange, hot magenta, deep blue, warm white (hex, read by colorOf in gels.ts).
const EMBER = "R21";
const MAGENTA = "#ff1fa0";
const BLUE = "L120";
const WARM = "L206";

(async () => {
  const { browser, page, errors } = await open(DEVICE, { theme: "dark" });
  await page.waitForSelector("#welcome-new", { timeout: 60000 });
  await page.click("#welcome-new");
  await page.waitForTimeout(2000);

  const ext = await appModule(page, "/src/app/ext.ts");
  const stateUrl = await appModule(page, "/src/app/state.ts");
  const cmdUrl = await appModule(page, "/src/app/commands.ts");
  const instUrl = await appModule(page, "/src/features/theatre/instrument.ts");
  const stageUrl = await appModule(page, "/src/features/theatre/event/eventStage.ts");
  const darkUrl = await appModule(page, "/src/features/render/darkStage.ts");
  const beamUrl = await appModule(page, "/src/features/theatre/looks/beams3d.ts");
  log("modules", JSON.stringify({ ext, stateUrl, cmdUrl, instUrl, stageUrl, darkUrl, beamUrl }));
  if (!ext || !stateUrl || !cmdUrl || !instUrl) throw new Error("core modules not loaded");

  // ---- 1. the stage deck: a 12 x 8 m rectangle, laid by Create Stage (its dialog filled in) ----
  const stageRect = await page.evaluate(async ({ stateUrl, cmdUrl, hw, hd }) => {
    const st = await import(stateUrl);
    const cmd = await import(cmdUrl);
    const s = st.store.session;
    const layerId = st.store.activeLayerId;
    const pts = [{ x: -hw, y: -hd }, { x: hw, y: -hd }, { x: hw, y: hd }, { x: -hw, y: hd }];
    const r = cmd.attempt("Stage outline", (ss) => ss.addObject(layerId, { kind: "polygon", points: pts, closed: true }, st.store.activeClassIndex, { fillPattern: 0 }));
    if (!r) return null;
    st.setSelection([r.value]);
    return r.value;
  }, { stateUrl, cmdUrl, hw: STAGE.hw, hd: STAGE.hd });
  log("outline", stageRect);
  if (!stageRect) throw new Error("could not draw the stage outline");

  if (stageUrl) {
    // Create Stage's dialog: Stage Height, deck sizes, structure; OK lays the decks.
    const created = page.evaluate(async ({ stageUrl }) => {
      const m = await import(stageUrl);
      m.createStage();
      return true;
    }, { stageUrl }).catch((e) => String(e));
    await page.waitForSelector(".menu-dialog-backdrop", { timeout: 15000 });
    await page.waitForTimeout(300);
    const fill = await page.evaluate(({ h }) => {
      const set = (label, value) => {
        const el = document.querySelector(`[aria-label="${label}"]`);
        if (!el) return "missing " + label;
        el.value = String(value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return "ok";
      };
      return {
        height: set("Stage Height", h),
        structure: set("Structure", "legsBasic"),
        minimize: null,
        labels: [...document.querySelectorAll(".menu-dialog-backdrop [aria-label]")].map((e) => e.getAttribute("aria-label")),
      };
    }, { h: 1200 });
    log("create stage dialog", JSON.stringify(fill));
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll(".menu-dialog-backdrop button")].find((b) => /^(OK|Create|Done|Lay)/i.test(b.textContent.trim()));
      if (btn) btn.click();
      return !!btn;
    });
    await page.waitForTimeout(2500);
    log("create stage result", JSON.stringify(await created));
  }

  // ---- 2. the truss: ground-support towers at the corners and mid-sides, runs hung at TRUSS_H ----
  const ctl = async (fn) => page.evaluate(fn, { ext });
  const pi = (x, y) => ({ pos: { x, y }, raw: { x, y }, screen: { x: 0, y: 0 }, snap: "none", shift: false, mod: false });

  await ctl(async ({ ext }) => {
    const m = await import(ext);
    const c = m.appContext();
    window.__ctx = c;
    return true;
  });
  // a tool's clicks: down/up on each point (a click, not a drag), down on the end finishes a two-point tool
  const runTool = (id, points, prep) =>
    page.evaluate(async ({ id, points, prep }) => {
      const ctx = window.__ctx;
      ctx.setTool(id);
      const tool = ctx.controller.active;
      if (prep) Object.assign(tool, prep);
      const pi = (x, y) => ({ pos: { x, y }, raw: { x, y }, screen: { x: 0, y: 0 }, snap: "none", shift: false, mod: false });
      for (const [x, y] of points) {
        tool.down(pi(x, y));
        tool.up(pi(x, y));
      }
      tool.cancel && tool.cancel();
      ctx.setTool("select");
      return id;
    }, { id, points, prep });

  const towers = [
    [-TOWER_X, FRONT_Y], [TOWER_X, FRONT_Y], [-TOWER_X, MID_Y], [TOWER_X, MID_Y], [-TOWER_X, REAR_Y], [TOWER_X, REAR_Y],
  ];
  for (const p of towers) await runTool("trusstower", [p], { height: TRUSS_H });
  log("towers placed");
  await runTool("trussstraight", [[-TOWER_X, FRONT_Y], [TOWER_X, FRONT_Y]], { height: TRUSS_H });
  await runTool("trussstraight", [[-TOWER_X, MID_Y], [TOWER_X, MID_Y]], { height: TRUSS_H });
  await runTool("trussstraight", [[-TOWER_X, REAR_Y], [TOWER_X, REAR_Y]], { height: TRUSS_H });
  await runTool("trussstraight", [[-TOWER_X, FRONT_Y], [-TOWER_X, REAR_Y]], { height: TRUSS_H });
  await runTool("trussstraight", [[TOWER_X, FRONT_Y], [TOWER_X, REAR_Y]], { height: TRUSS_H });
  log("trusses placed");

  // ---- 3. the lights: hung on the runs, aimed at the stage, gelled from the palette ----
  const rig = [
    // front run (ground-row wash, warm white), hung just under the chord
    ...[-4800, -2400, 0, 2400, 4800].map((x) => ({ at: [x, FRONT_Y], type: "ledpar", h: 5150, focus: [x * 0.9, -600, 1200], color: WARM, pos: "Front Truss", purpose: "Front wash", ch: 0 })),
    // mid run: movers, ember and magenta cross
    ...[[-4800, EMBER], [-1600, MAGENTA], [1600, EMBER], [4800, MAGENTA]].map(([x, c], i) => ({ at: [x, MID_Y], type: "spotmover", h: 5150, focus: [x * 0.5, 800, 1700], color: c, pos: "Mid Truss", purpose: "Key spot", ch: 0 })),
    // rear run: backlight in deep blue and ember
    ...[[-4800, BLUE], [-2400, BLUE], [0, EMBER], [2400, BLUE], [4800, EMBER]].map(([x, c]) => ({ at: [x, REAR_Y], type: "washmover", h: 5150, focus: [x * 0.6, -1000, 1700], color: c, pos: "Rear Truss", purpose: "Backlight", ch: 0 })),
    // side profiles on the side trusses, aimed across the stage
    { at: [-TOWER_X, -1600], type: "profilemover", h: 5100, focus: [-2500, 0, 1700], color: MAGENTA, pos: "Side Truss", purpose: "Side profile", ch: 0 },
    { at: [TOWER_X, 1600], type: "profilemover", h: 5100, focus: [2500, 0, 1700], color: BLUE, pos: "Side Truss", purpose: "Side profile", ch: 0 },
  ];
  // one undo step for the rig
  const lights = await page.evaluate(async ({ stateUrl, cmdUrl, instUrl, rig }) => {
    const st = await import(stateUrl);
    const cmd = await import(cmdUrl);
    const inst = await import(instUrl);
    const layerId = st.store.activeLayerId;
    const aim = (at, f) => Math.atan2(f[1] - at[1], f[0] - at[0]) * 180 / Math.PI;
    const r = cmd.attempt("Lighting Device", (s) => s.batch(() => rig.map((L, i) => {
      const at = { x: L.at[0], y: L.at[1] };
      const edit = {
        position: L.pos,
        unit: String(101 + i),
        channel: String(i + 1),
        color: L.color,
        purpose: L.purpose,
        heightMm: L.h,
        focus: { x: L.focus[0], y: L.focus[1], z: L.focus[2] },
        aimDeg: aim(L.at, L.focus),
      };
      return inst.placeInstrument(s, layerId, at, L.type, edit);
    })));
    return r ? r.value : [];
  }, { stateUrl, cmdUrl, instUrl, rig });
  log("lights placed", lights.length);

  // Dark Stage (Stage > Lighting) and Show Beams in 3D (Stage > Lighting), as their menu rows call them
  if (darkUrl) await page.evaluate(async ({ darkUrl }) => (await import(darkUrl)).setDarkStage(true), { darkUrl });
  if (beamUrl) await page.evaluate(async ({ beamUrl }) => (await import(beamUrl)).toggleBeams(), { beamUrl });
  await page.waitForTimeout(3000);

  // ---- 4. pictures ----
  const cam = (eye, target) => page.evaluate(async ({ ext, eye, target }) => {
    const c = (await import(ext)).appContext();
    const v = c.view3d();
    v.lookFrom(eye, target);
    v.redraw();
    return !!v;
  }, { ext, eye, target });
  const show3d = () => page.evaluate(async ({ ext }) => !!(await (await import(ext)).appContext().show3dAlone()), { ext });
  const show2d = () => page.evaluate(async ({ ext }) => { const c = (await import(ext)).appContext(); c.show2d(); c.fit(); return true; }, { ext });
  const pick = (ids) => page.evaluate(async ({ stateUrl, ids }) => { (await import(stateUrl)).setSelection(ids); return ids.length; }, { stateUrl, ids });
  // the phone is tall, so its hero stands further back to keep the whole rig across the width
  const back = DEVICE === "iphone" ? 1.3 : 1;
  const hero = { x: 0, y: -200, z: 1400 };
  const VIEWS = {
    hero: { eye: { x: hero.x - 6000 * back, y: hero.y - 29800 * back, z: hero.z + 9600 * back }, target: hero },
    close: { eye: { x: 2000, y: -11000, z: 3200 }, target: { x: -1200, y: -3200, z: 4900 } },
  };
  const shotView = async (name) => { await page.waitForTimeout(2500); await snap(page, `stage-${DEVICE}-${name}`); log("shot", name); };
  await show3d();
  await cam(VIEWS.hero.eye, VIEWS.hero.target);
  await shotView("3d-hero");
  await cam(VIEWS.close.eye, VIEWS.close.target);
  await shotView("3d-close");
  await show2d();
  await shotView("plan");
  if (DEVICE === "ipadWide") {
    await show3d();
    await cam(VIEWS.hero.eye, VIEWS.hero.target);
    await pick([lights[5]]);
    await shotView("3d-selected");
    await pick([]);
  }

  // save the drawing
  const bytes = await page.evaluate(async ({ ext }) => {
    const m = await import(ext);
    const b = await m.appContext().documentBytes();
    return b ? Array.from(b) : null;
  }, { ext });
  if (bytes) fs.writeFileSync(path.join(HERE, "scene.vwx"), Buffer.from(bytes));
  log("saved scene.vwx", bytes ? bytes.length : 0);

  // a first look
  await snap(page, `stage-${DEVICE}-draft`);
  log("errors:", errors.slice(0, 5).map((e) => e.slice(0, 200)));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
