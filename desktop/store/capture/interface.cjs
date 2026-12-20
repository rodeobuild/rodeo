// node interface.cjs <device> <step> [modelFile]
// Takes the editor, with a model open in 3D, into one state of its real interface and saves the picture as
// screens-<device>-<step>.png in this folder. Steps: render | pathtraced | export | worklike | look-autocad |
// look-revit | look-rhino | look-sketchup | search | layers. Every state is reached by tapping the real buttons
// and menu rows (or the function those call). See REPORT notes in the final message.
const fs = require("node:fs");
const path = require("node:path");
const { open, appModule, serveFile, WORK } = require("./lib.cjs");

const HERE = path.join(WORK, "interface");
fs.mkdirSync(HERE, { recursive: true });
const DEFAULT_MODEL = path.join(WORK, "house", "scene.vwx");
const SCENE = "screens";

const [dev = "iphone", step = "render", modelArg] = process.argv.slice(2);
const modelFile = modelArg || DEFAULT_MODEL;
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The shell's file picker is absent on phones and most tablets: Save As then asks its own dialog (the
// phone path). Chromium's headless picker would hang, so it is taken away before the page's scripts run.
const noNativePicker = () => {
  try {
    delete window.showSaveFilePicker;
    delete window.showOpenFilePicker;
  } catch {}
};

// the visible element with this text, tapped the way a finger taps it
async function tapText(page, selector, text, { exact = true, nth = 0 } = {}) {
  const re = new RegExp(exact ? `^\\s*${esc(text)}\\s*$` : esc(text));
  const loc = page.locator(`${selector}:visible`).filter({ hasText: re }).nth(nth);
  await loc.waitFor({ state: "visible", timeout: 15000 });
  await loc.tap();
  return loc;
}

async function tapSel(page, selector) {
  const loc = page.locator(`${selector}:visible`).first();
  await loc.waitFor({ state: "visible", timeout: 15000 });
  await loc.tap();
}

// Clears what should not be in the picture: a toast, a menu left open, a card over the drawing.
async function tidy(page) {
  await page.evaluate(() => {
    document.querySelectorAll(".toast, .notice-pop, .import-note, #toasts > *").forEach((e) => e.remove());
    // the offer a Vectorworks file brings up, answered "Not now" as a user would
    const no = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Not now" && x.offsetParent); if (no) no.click();
  });
}

async function openMenuPath(page, titles) {
  await tapSel(page, "#btn-menu");
  await page.waitForTimeout(400);
  for (const t of titles) {
    await tapText(page, ".menu-label", t);
    await page.waitForTimeout(450);
  }
}

async function closeMenus(page) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

(async () => {
  const { browser, context, page, device, errors } = await open(dev, { theme: "dark", init: noNativePicker });
  const isPhone = device.width < 700;
  const served = await serveFile(path.resolve(modelFile));
  await page.waitForSelector("#welcome-new", { timeout: 60000 });
  await page.waitForTimeout(1200);
  const ext = await appModule(page, "/src/app/ext.ts");
  const opened = await page.evaluate(async ({ ext, fname, src }) => {
    const m = await import(ext);
    const ctx = m.appContext();
    const blob = await (await fetch(src)).blob();
    const ok = await ctx.openAnyFile(blob, fname);
    return { ok };
  }, { ext, fname: path.basename(modelFile), src: served.url });
  log("opened", JSON.stringify(opened));
  await page.waitForTimeout(1500);
  // into 3D as the top bar's 3D button does
  await tapSel(page, "#btn-3d");
  await page.waitForTimeout(2500);

  // the model framed as a standard view does (hero.cjs): from the south-east, a little nearer
  const frame = async (dir = process.env.DIR ? JSON.parse(process.env.DIR) : [0, -1, 0.22], zoom = Number(process.env.ZOOM || 0.9)) => {
    await page.evaluate(async ({ ext, dir, zoom }) => {
      const m = await import(ext);
      const view = m.appContext().view3d();
      if (!view) return;
      if (typeof dir === "string") view.setView(dir);
      else view.frameFrom(dir);
      if (zoom) view.zoomBy(zoom);
      view.requestRender();
    }, { ext, dir, zoom });
  };

  const save = async (name, { keepFrame = false } = {}) => {
    // a new camera restarts Path Traced's samples, so that picture keeps the framing it was made with
    if (!keepFrame) await frame();
    await page.waitForTimeout(600);
    await tidy(page);
    const file = process.env.OUT_DIR ? path.join(process.env.OUT_DIR, `${name}.png`) : path.join(HERE, `${SCENE}-${dev}-${name}.png`);
    await page.screenshot({ path: file });
    log("saved", file);
  };

  switch (step) {
    case "render": {
      // Render Studio on a tablet (the top bar's Render); on a phone the Render palette from the Palettes sheet
      if (isPhone) {
        await tapSel(page, "#btn-palettes");
        await tapText(page, ".menu-label", "Render", { exact: true });
      } else {
        await tapSel(page, "#btn-render-studio");
      }
      await page.waitForTimeout(2500);
      // Realistic, then the Scene tab's sky preset
      await tapText(page, "button", "Realistic", { exact: true }).catch(() => log("no Realistic button"));
      await page.waitForTimeout(800);
      await tapText(page, "button", "Scene", { exact: true }).catch(() => log("no Scene tab"));
      await page.waitForTimeout(600);
      await tapText(page, "button", process.env.PRESET || "Dusk", { exact: false }).catch((e) => log("no Golden hour tile", String(e).slice(0, 200)));
      await page.waitForTimeout(10000);
      await frame();
      await save("render");
      break;
    }
    case "pathtraced": {
      if (isPhone) {
        await tapSel(page, "#btn-palettes");
        await tapText(page, ".menu-label", "Render", { exact: true });
      } else {
        await tapSel(page, "#btn-render-studio");
      }
      await page.waitForTimeout(2000);
      await tapText(page, "button", process.env.PRESET || "Dusk", { exact: false }).catch(() => {});
      await page.waitForTimeout(800);
      await frame();
      await tapText(page, "button", "Path Traced", { exact: true });
      // wait for the status line to say the picture has enough samples
      const until = Date.now() + 90000;
      let status = "";
      while (Date.now() < until) {
        status = await page.evaluate(() => document.querySelector(".rs-status-text")?.textContent ?? "");
        const m = status.match(/·\s*(\d+)\s+(?:of\s+\d+\s+)?samples/);
        // done once the samples have come in (the target is 256; "done" alone can show 0 while it starts)
        if (m && Number(m[1]) >= 256) break;
        if (m) log("samples", m[1]);
        if (/· done/.test(status) && m && Number(m[1]) > 0) break;
        await page.waitForTimeout(1500);
      }
      log("status", status);
      await page.waitForTimeout(1500);
      await save("pathtraced", { keepFrame: true });
      break;
    }
    case "export": {
      // File > Export, the list of formats Rodeo writes
      await openMenuPath(page, ["File", "Export"]);
      await page.waitForTimeout(600);
      await save("export");
      await closeMenus(page);
      break;
    }
    case "worklike": {
      if (isPhone) {
        // a phone has no picker tiles (the start hub's side is off): the View menu's Work Like list
        await openMenuPath(page, ["View", "Work Like"]);
        await page.waitForTimeout(600);
        await save("worklike");
        await closeMenus(page);
      } else {
        // a tablet: the Work Like picker tiles on the start hub, over the drawing (Window > Home Screen)
        await openMenuPath(page, ["Window", "Home Screen"]);
        await page.waitForTimeout(1500);
        await save("worklike");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(800);
      }
      break;
    }
    case "look-autocad":
    case "look-revit":
    case "look-rhino":
    case "look-sketchup": {
      const name = { "look-autocad": "AutoCAD", "look-revit": "Revit", "look-rhino": "Rhino", "look-sketchup": "SketchUp" }[step];
      await openMenuPath(page, ["View", "Work Like"]);
      await tapText(page, ".menu-label", name);
      await page.waitForTimeout(3500);
      await closeMenus(page);
      if (step === "look-rhino") {
        // Rhino's four panes are busy at this size: the Perspective pane's own title menu, Maximize (rhinoPaneMenu.ts)
        const title = page.locator("button:visible, span:visible, div:visible").filter({ hasText: /^\s*Perspective\s*•?\s*$/ }).first();
        await title.tap();
        await page.waitForTimeout(500);
        await tapText(page, ".menu-label", "Maximize");
        await page.waitForTimeout(1500);
        await closeMenus(page);
      }
      await tapSel(page, "#btn-3d").catch(() => {});
      await page.waitForTimeout(3000);
      await save(step);
      // back to Rodeo's own layout: a look has no View menu of its own, so the call the Rodeo row makes (setLook)
      const looks = await appModule(page, "/src/app/looks/looks.ts");
      await page.evaluate(async (u) => (await import(u)).setLook("rodeo"), looks);
      await page.waitForTimeout(1500);
      break;
    }
    case "search": {
      await tapSel(page, 'button[title^="Search Everything"]');
      await page.waitForTimeout(800);
      const input = page.locator(".sx-input:visible").first();
      await input.fill("wall");
      await page.waitForTimeout(1800);
      await save("search");
      break;
    }
    case "layers": {
      if (isPhone) {
        await tapSel(page, "#btn-palettes");
        await tapText(page, ".menu-label", "Navigation", { exact: true });
      } else {
        // select the model by a tap in the 3D view, then Object Info shows its data
        const box = await page.locator("#view3d-host").boundingBox();
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.waitForTimeout(1200);
      }
      await page.waitForTimeout(1800);
      await save("layers");
      break;
    }
    default:
      throw new Error(`no step ${step}`);
  }
  if (errors.length) log("errors:", errors.slice(0, 5).map((e) => e.slice(0, 200)));
  await browser.close();
  served.close();
})().catch((e) => {
  console.error(String(e).slice(0, 800));
  process.exit(1);
});
