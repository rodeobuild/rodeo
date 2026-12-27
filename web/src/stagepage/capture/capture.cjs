// node capture.cjs [out-folder]   (NODE_PATH=$(npm root -g) so Playwright is found)
// Builds the demo rig for the stage page in a blank drawing, through the editor's own code: a 12 x 8 m deck
// (Create Stage), three 12 m trusses hung at 5.5 m, about two dozen lights with channels, units, gels and focus,
// the paperwork (Generate Paperwork), then Dark Stage with the beams shown. It photographs the 3D view, the
// plan, Load Check and the Instrument Schedule, and saves the drawing as demo-rig.rodeo for the stage page's demo button.
//
// Needs the dev editor running (RODEO_URL, default http://localhost:5391). Writes to the folder given, or
// STAGE_PAGE_WORK, or a folder in the system's temporary one. encode.cjs beside this file turns the pictures into
// WebP at 2x for web/public/stage; copy demo-rig.rodeo there too.
const fs = require("node:fs");
const path = require("node:path");

const playwright = require(require.resolve("playwright", { paths: [...(process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean), ...module.paths] }));
const { chromium } = playwright;

const BASE = process.env.RODEO_URL || "http://localhost:5391";
const OUT = process.argv[2] || process.env.STAGE_PAGE_WORK || path.join(require("node:os").tmpdir(), "rodeo-stage-page");
fs.mkdirSync(OUT, { recursive: true });
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);

// The picture's size on the page: the stage page shows pictures up to 1240 css px wide, at 2x.
const VIEW = { width: 1600, height: 1000, scale: 2 };

// Stage geometry, mm. Centre of the deck on the origin, the audience toward -y (the front).
const DECK = { hw: 6000, hd: 4000 };
const TRUSS_H = 5500;
const TRUSS_Y = [-3000, 0, 3000];
const TRUSS_NAMES = ["Front Truss", "Mid Truss", "Rear Truss"];
const EMBER = "R21";
const LAVENDER = "R58";
const BLUE = "L120";
const WARM = "L206";

async function appModule(page, suffix) {
  return page.evaluate((s) => {
    const hit = performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(s + "?") || n.endsWith(s));
    return hit || null;
  }, suffix);
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"] });
  const errors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: VIEW.width, height: VIEW.height },
      deviceScaleFactor: VIEW.scale,
      colorScheme: "dark",
      locale: "en-GB",
    });
    await context.addInitScript(() => performance.setResourceTimingBufferSize(20000));
    const page = await context.newPage();
    await page.routeWebSocket(/.*/, () => {});
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(BASE + "/", { waitUntil: "load" });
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
    const paperUrl = await appModule(page, "/src/features/theatre/paperwork/generatePaperwork.ts");
    log("modules", JSON.stringify({ ext: !!ext, stateUrl: !!stateUrl, cmdUrl: !!cmdUrl, instUrl: !!instUrl, stageUrl: !!stageUrl, darkUrl: !!darkUrl, beamUrl: !!beamUrl, paperUrl: !!paperUrl }));
    if (!ext || !stateUrl || !cmdUrl || !instUrl) throw new Error("core editor modules not loaded");

    // 1. the stage outline, a closed shape 12 x 8 m, then Create Stage with its height
    const outline = await page.evaluate(async ({ stateUrl, cmdUrl, hw, hd }) => {
      const st = await import(stateUrl);
      const cmd = await import(cmdUrl);
      const layerId = st.store.activeLayerId;
      const pts = [{ x: -hw, y: -hd }, { x: hw, y: -hd }, { x: hw, y: hd }, { x: -hw, y: hd }];
      const r = cmd.attempt("Stage outline", (ss) => ss.addObject(layerId, { kind: "polygon", points: pts, closed: true }, st.store.activeClassIndex, { fillPattern: 0 }));
      if (!r) return null;
      st.setSelection([r.value]);
      return r.value;
    }, { stateUrl, cmdUrl, hw: DECK.hw, hd: DECK.hd });
    log("outline", outline);
    if (!outline) throw new Error("could not draw the stage outline");

    if (stageUrl) {
      page.evaluate(async ({ stageUrl }) => (await import(stageUrl)).createStage(), { stageUrl }).catch((e) => log("createStage", String(e)));
      await page.waitForSelector(".menu-dialog-backdrop", { timeout: 15000 });
      await page.waitForTimeout(300);
      const labels = await page.evaluate(() => [...document.querySelectorAll(".menu-dialog-backdrop [aria-label]")].map((e) => e.getAttribute("aria-label")));
      log("create stage dialog fields", JSON.stringify(labels));
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll(".menu-dialog-backdrop button")].find((b) => /^(OK|Create|Done|Lay)/i.test(b.textContent.trim()));
        if (btn) btn.click();
        return !!btn;
      });
      await page.waitForTimeout(2500);
    }

    // 2. three 12 m trusses, each named (its Position Name), with two hoists at +-4.5 m, each with a capacity; the
    // trusses are made before the lights, so a light hung on one takes its name and height (the Rodeo Truss format)
    const rigUrl = await appModule(page, "/src/features/theatre/rigging/draw.ts");
    const fieldsUrl = await appModule(page, "/src/features/theatre/rigging/fields.ts");
    await page.evaluate(async ({ ext }) => { window.__ctx = (await import(ext)).appContext(); return !!window.__ctx; }, { ext });
    const made = await page.evaluate(async ({ rigUrl, fieldsUrl, stateUrl, cmdUrl, y, h, trussNames, hw }) => {
      const st = await import(stateUrl);
      const cmd = await import(cmdUrl);
      const rig = await import(rigUrl);
      const f = await import(fieldsUrl);
      const layer = st.store.activeLayerId;
      const valuesOf = (kind, over) => ({ ...Object.fromEntries(f.fieldsOf(kind).map((x) => [x.name, x.value])), ...over });
      const r = cmd.attempt("Rigging", (s) =>
        s.batch(() => {
          const out = [];
          trussNames.forEach((name, i) => {
            const yy = y[i];
            out.push(rig.placeRig(s, layer, "truss", { x: -hw, y: yy }, 0, valuesOf("truss", {
              [f.F.name]: name,
              [f.F.path]: f.encodePath([{ x: 0, y: 0 }, { x: 2 * hw, y: 0 }]),
              [f.F.height]: h,
              [f.F.weightPerM]: "9 kg/m",
              [f.F.maxPoint]: "250 kg",
              [f.F.maxSpread]: "60 kg/m",
            })));
            [-4500, 4500].forEach((x, k) => {
              out.push(rig.placeRig(s, layer, "hoist", { x, y: yy }, 0, valuesOf("hoist", { [f.F.hoistId]: `H${2 * i + k + 1}`, [f.F.capacity]: "1000 kg", [f.F.hoistWeight]: "12 kg" })));
            });
          });
          return out;
        }),
      );
      return r ? r.value.length : 0;
    }, { rigUrl, fieldsUrl, stateUrl, cmdUrl, y: TRUSS_Y, h: TRUSS_H, trussNames: TRUSS_NAMES, hw: 6000 });
    log("truss objects placed", made);

    // 3. the lights: hung on the three trusses, aimed at the deck, gelled from the palette
    const EIGHT = [-5250, -3750, -2250, -750, 750, 2250, 3750, 5250];
    const SIX = [-3750, -2250, -750, 750, 2250, 3750];
    const rig = [
      // front run: a row of warm wash pars, one per 1.5 m
      ...EIGHT.map((x) => ({ at: [x, TRUSS_Y[0]], type: "ledpar", h: TRUSS_H, focus: [x * 0.9, -600, 1200], color: WARM, pos: "Front Truss", purpose: "Front wash" })),
      // mid run: movers, ember and lavender in turn
      ...SIX.map((x, i) => ({ at: [x, TRUSS_Y[1]], type: "spotmover", h: TRUSS_H, focus: [x * 0.5, 800, 1700], color: i % 2 ? LAVENDER : EMBER, pos: "Mid Truss", purpose: "Key spot" })),
      // rear run: backlight in deep blue and ember
      ...EIGHT.map((x, i) => ({ at: [x, TRUSS_Y[2]], type: "washmover", h: TRUSS_H, focus: [x * 0.6, -1000, 1700], color: i % 3 === 1 ? EMBER : BLUE, pos: "Rear Truss", purpose: "Backlight" })),
      // side profiles, aimed across the deck
      { at: [-5400, TRUSS_Y[1]], type: "profilemover", h: TRUSS_H, focus: [-2500, 1800, 1700], color: LAVENDER, pos: "Mid Truss", purpose: "Side profile" },
      { at: [5400, TRUSS_Y[1]], type: "profilemover", h: TRUSS_H, focus: [2500, 1800, 1700], color: BLUE, pos: "Mid Truss", purpose: "Side profile" },
    ];
    const lights = await page.evaluate(async ({ stateUrl, cmdUrl, instUrl, rig }) => {
      const st = await import(stateUrl);
      const cmd = await import(cmdUrl);
      const inst = await import(instUrl);
      const layerId = st.store.activeLayerId;
      const aim = (at, f) => (Math.atan2(f[1] - at[1], f[0] - at[0]) * 180) / Math.PI;
      const r = cmd.attempt("Lighting Device", (s) =>
        s.batch(() =>
          rig.map((L, i) =>
            inst.placeInstrument(s, layerId, { x: L.at[0], y: L.at[1] }, L.type, {
              position: L.pos,
              unit: String(101 + i),
              channel: String(i + 1),
              color: L.color,
              purpose: L.purpose,
              heightMm: L.h,
              focus: { x: L.focus[0], y: L.focus[1], z: L.focus[2] },
              aimDeg: aim(L.at, L.focus),
            }),
          ),
        ),
      );
      return r ? r.value : [];
    }, { stateUrl, cmdUrl, instUrl, rig });
    log("lights placed", Array.isArray(lights) ? lights.length : lights);

    // 4. the paperwork: Generate Paperwork writes its worksheets into the drawing
    if (paperUrl) {
      // generatePaperwork opens its own dialog and waits for the answer, so it is started without being awaited
      page.evaluate(async ({ paperUrl }) => (await import(paperUrl)).generatePaperwork(), { paperUrl }).catch((e) => log("paperwork", String(e)));
      await page.waitForTimeout(1500);
      const dlg = await page.evaluate(() => [...document.querySelectorAll(".menu-dialog-backdrop button")].map((b) => b.textContent.trim()));
      log("paperwork dialog buttons", JSON.stringify(dlg));
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll(".menu-dialog-backdrop button")].find((b) => /^(OK|Generate|Create|Done)/i.test(b.textContent.trim()));
        if (btn) btn.click();
      });
      await page.waitForTimeout(2500);
    }

    // 4b. the Instrument Schedule worksheet, open in Edit Worksheet (a grid as Vectorworks' worksheet window shows it)
    const wsUrl = await appModule(page, "/src/app/worksheetEditor.ts");
    if (wsUrl && stateUrl) {
      const at = await page.evaluate(({ stateUrl }) => {
        return import(stateUrl).then((st) => {
          // editWorksheet takes the resource's own index (its r.index), the one the worksheet picker lists
          const sheet = st.store.session.doc.resources().find((r) => r.kind === "worksheet" && /instrument/i.test(r.name));
          return sheet ? sheet.index : -1;
        });
      }, { stateUrl });
      log("worksheet index", at);
      if (at >= 0) {
        page.evaluate(async ({ wsUrl, at }) => (await import(wsUrl)).editWorksheet(at), { wsUrl, at }).catch((e) => log("editWorksheet", String(e)));
        await page.waitForSelector(".ws-scroll", { timeout: 15000 }).catch(() => log("no worksheet grid"));
        await page.waitForTimeout(1200);
        const box = await page.evaluate(() => {
          // the grid itself, with its column letters and row numbers, as the worksheet reads
          const el = document.querySelector(".ws-scroll");
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height, name: el.className };
        });
        log("worksheet box", JSON.stringify(box));
        await page.screenshot({ path: path.join(OUT, "paperwork.png"), clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
        log("shot paperwork");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(600);
      }
    }

    // 4c. Load Check, on the middle truss: its loads, its hoists, its shear and bending
    const loadUrl = await appModule(page, "/src/features/theatre/loads/loadCheck.ts");
    await page.evaluate(async ({ loadUrl }) => (await import(loadUrl)).openLoadCheck(), { loadUrl });
    await page.waitForSelector(".th-table tbody tr", { timeout: 15000 });
    log("load check", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll(".th-table tbody tr")].map((tr) => tr.innerText.replace(/\s*\t\s*/g, " | ")))));
    await page.locator(".th-table tbody tr").nth(1).click();
    await page.waitForTimeout(900);
    const windowBox = await page.evaluate(() => {
const r = (document.querySelector(".loads-body")?.closest("[role=dialog]") ?? document.querySelector(".loads-body"))?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    });
    log("load check window", JSON.stringify(windowBox));
    await page.screenshot({ path: path.join(OUT, "load-check.png"), ...(windowBox ? { clip: windowBox } : {}) });
    await page.locator("[role=dialog]", { has: page.locator(".loads-body") }).getByRole("button", { name: /close/i }).first().click();
    await page.waitForTimeout(600);

    // 5. Dark Stage and Show Beams in 3D, as the Stage > Lighting rows call them
    if (darkUrl) await page.evaluate(async ({ darkUrl }) => (await import(darkUrl)).setDarkStage(true), { darkUrl });
    if (beamUrl) await page.evaluate(async ({ beamUrl }) => (await import(beamUrl)).toggleBeams(), { beamUrl });
    await page.waitForTimeout(3000);

    // 6. the pictures
    const cam = (eye, target) =>
      page.evaluate(({ eye, target }) => {
        const v = window.__ctx.view3d();
        if (!v) return false;
        v.lookFrom(eye, target);
        v.redraw();
        return true;
      }, { eye, target });
    const hero = { x: 0, y: -200, z: 1400 };
    const VIEWS = {
      hero: { eye: { x: hero.x - 6000, y: hero.y - 29800, z: hero.z + 9600 }, target: hero },
      // from the house, on the centre line
      look: { eye: { x: 0, y: -17000, z: 1700 }, target: { x: 0, y: 0, z: 3000 } },
    };
    // a picture of the 3D canvas, cropped to an aspect (w/h) centred at cy (0..1 of its height), or whole
    const snap = async (name, aspect = 0, cy = 0.5) => {
      await page.waitForTimeout(2500);
      const box = await page.evaluate(() => {
        const c = [...document.querySelectorAll("canvas")].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
        const r = c.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      });
      let clip = box;
      if (aspect) {
        const h = Math.min(box.height, box.width / aspect);
        const y = Math.min(Math.max(box.y + box.height * cy - h / 2, box.y), box.y + box.height - h);
        clip = { x: box.x, y, width: box.width, height: h };
      }
      const file = path.join(OUT, `${name}.png`);
      await page.screenshot({ path: file, clip });
      log("shot", name, JSON.stringify(clip));
      return file;
    };
    await page.evaluate(({ stateUrl }) => import(stateUrl).then((st) => st.setSelection([])), { stateUrl });
    await page.evaluate(async ({ ext }) => { await (await import(ext)).appContext().show3dAlone(); }, { ext });
    await cam(VIEWS.hero.eye, VIEWS.hero.target);
    await snap("3d-hero", 2, 0.52);
    await cam(VIEWS.look.eye, VIEWS.look.target);
    await snap("3d-look", 1.72, 0.46);
    await page.evaluate(async () => { const c = window.__ctx; c.show2d(); await c.frontDrawing().zoomTo({ x0: -7000, y0: -5400, x1: 7000, y1: 5400 }); });
    await snap("plan", 1.72, 0.47);

    // 7. the drawing, as the editor saves it (demo-rig.rodeo: a ZIP of the model and its sources)
    const bytes = await page.evaluate(async ({ stateUrl }) => {
      const { rodeoBlob } = await import("/src/app/rodeoOut.ts");
      const blob = await rodeoBlob((await import(stateUrl)).store.session);
      const u = new Uint8Array(await blob.arrayBuffer());
      let text = "";
      for (let i = 0; i < u.length; i += 0x8000) text += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(text);
    }, { stateUrl });
    const file = Buffer.from(bytes, "base64");
    if (file.toString("latin1", 0, 2) !== "PK") throw new Error("demo-rig.rodeo is not a .rodeo file");
    fs.writeFileSync(path.join(OUT, "demo-rig.rodeo"), file);
    log("saved demo-rig.rodeo", file.length);
    log("page errors:", errors.slice(0, 6).map((e) => e.slice(0, 160)));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
