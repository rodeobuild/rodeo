// node agents.cjs <device> <step> [modelFile]
// Steps: chat (the Agents panel with the finished conversation, the house in 3D behind it),
//        result (the house alone in 3D), voice (the mic while listening: see voice step below).
// The house is built by the editor's own agent tools: the planner's tool calls come from a stand-in
// stream (the dev server has no /api), and the client runs build and look_3d for real.
const fs = require("node:fs");
const path = require("node:path");
const { open, shot, appModule, playwright, DEVICES, OUT, WORK, BASE } = require("./lib.cjs");

const REQUEST = "Build a small two-storey house with a pitched roof, a front door and windows, and a garden with three trees.";
const SCENE = "agents";
const HERE = path.join(WORK, "agents");
fs.mkdirSync(HERE, { recursive: true });

// ---- the house: the tool calls the stand-in model makes (the editor runs them) ----------------
const WALL = "#efe9dc";
const GROUND_WINDOWS = [
  { type: "door", segment: 0, at: 2000, width: 900, height: 2100, sill: 0, name: "Front door", style: "panel", color: "#2f5d50", handle: true, step: true, hinge: "left" },
  { type: "window", segment: 0, at: 5000, name: "Front window left" },
  { type: "window", segment: 0, at: 7300, name: "Front window right" },
  { type: "window", segment: 1, at: 1500, name: "Side window" },
  { type: "window", segment: 1, at: 4500, name: "Side window rear" },
  { type: "window", segment: 2, at: 2000, name: "Back window left" },
  { type: "window", segment: 2, at: 5500, name: "Back window right" },
  { type: "window", segment: 3, at: 1500, name: "Side window left" },
  { type: "window", segment: 3, at: 4500, name: "Side window left rear" },
];
const OUTLINE = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }];
const ROOF_OUTLINE = OUTLINE;
const UPPER = [
  { type: "window", segment: 0, at: 2000, name: "Upper window front left" },
  { type: "window", segment: 0, at: 5000, name: "Upper window front centre" },
  { type: "window", segment: 0, at: 7300, name: "Upper window front right" },
  { type: "window", segment: 1, at: 1500, name: "Upper window side" },
  { type: "window", segment: 1, at: 4500, name: "Upper window side rear" },
  { type: "window", segment: 2, at: 2000, name: "Upper window back left" },
  { type: "window", segment: 2, at: 5500, name: "Upper window back right" },
  { type: "window", segment: 3, at: 1500, name: "Upper window left" },
  { type: "window", segment: 3, at: 4500, name: "Upper window left rear" },
];
const FLOOR = "#c8a57a";

const STAGE1 = {
  layer: "House",
  elements: [
    { kind: "walls", name: "Ground floor walls", category: "Walls", color: WALL, path: OUTLINE, closed: true, thickness: 300, height: 2800, base: 0, openings: GROUND_WINDOWS },
    { kind: "walls", name: "Upper floor walls", category: "Walls", color: WALL, path: OUTLINE, closed: true, thickness: 300, height: 2700, base: 2800, openings: UPPER },
    { kind: "floor", name: "Ground floor", category: "Floors", color: FLOOR, outline: OUTLINE, top: 150, thickness: 200 },
    { kind: "floor", name: "First floor", category: "Floors", color: FLOOR, outline: OUTLINE, top: 2800, thickness: 200 },
  ],
};
const STAGE2 = {
  layer: "House",
  elements: [
    { kind: "roof", name: "Pitched roof", category: "Roofs", color: "#8c4a3b", outline: ROOF_OUTLINE, eaves: 5500, style: "gable", pitch: 40, ridge: "long", overhang: 300, verge: 200, thickness: 200, material: "tile", gableWalls: true, wallThickness: 300, wallLine: "centre", wallColor: WALL },
    { kind: "chimney", name: "Chimney", category: "Chimneys", color: "#9d8f80", at: { x: 7000, y: 4200 }, size: [600, 450], angle: 0, base: 4000, top: 9200, cap: true, pots: 2, potColor: "#7a4a3a" },
    { kind: "lawn", name: "Garden lawn", category: "Lawns", color: "#7fb069", outline: [{ x: -3000, y: -2500 }, { x: 12000, y: -2500 }, { x: 12000, y: 8500 }, { x: -3000, y: 8500 }], top: 0, thickness: 100 },
    { kind: "path", name: "Front path", category: "Paths", color: "#d8d2c4", path: [{ x: 2000, y: -400 }, { x: 2000, y: -2500 }], width: 1000 },
    { kind: "tree", name: "Tree left", category: "Trees", at: { x: -1800, y: 2500 }, type: "deciduous", height: 6500, spread: 4500, base: 0, color: "#5e8f4a", trunkColor: "#6b4f3a" },
    { kind: "tree", name: "Tree right", category: "Trees", at: { x: 10900, y: 4700 }, type: "deciduous", height: 7000, spread: 5000, base: 0, color: "#5e8f4a", trunkColor: "#6b4f3a" },
    { kind: "tree", name: "Tree back", category: "Trees", at: { x: 10800, y: 7600 }, type: "conifer", height: 6000, spread: 2400, base: 0, color: "#2f5e45", trunkColor: "#5a4232" },
  ],
};

// the stand-in planner: what each request answers, by how many tool results it already has
const TURNS = [
  { text: "I'll start with the walls and the two floors, then check it in 3D.", call: { name: "build", args: STAGE1 } },
  { text: "The walls and floors are in. Now I'll look at it from the front.", call: { name: "look_3d", args: { preset: "iso" } } },
  { text: "Good. Next the roof, the chimney, the lawn, the path and three trees.", call: { name: "build", args: STAGE2 } },
  { text: "The roof and garden are in. One more look from the front to check it.", call: { name: "look_3d", args: { preset: "iso" } } },
  { text: "Done: a 9 × 6 m two-storey house with a pitched roof, a front door, windows on both floors, and a garden with three trees." },
];

// ---- page side: the stand-in for /api and the app's shell sign-in ----------------------------
function standIn(turns) {
  const realFetch = window.fetch.bind(window);
  const DELAY = 40;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const USER = { id: "u-stand-in", email: "reader@example.com", name: "Reader", avatarUrl: null, plan: "free", supporterUntil: null, usage: { files: 0, bytes: 0 }, limits: { files: 0, bytes: 0, versions: 0, shareLinks: false }, admin: false, aiCredit: null };
  const CONFIG = {
    version: "stand-in", auth: { email: true, oauth: [] }, billing: false, collab: false,
    drives: { google: null, microsoft: null }, funding: null, sponsor: null, sponsorContact: null, carbon: null, announcements: [],
    plans: { free: { files: 0, bytes: 0, versions: 0, shareLinks: false }, supporter: { files: 0, bytes: 0, versions: 0, shareLinks: true, monthly: "", yearly: "" } },
    ai: { planner: "anthropic/claude-opus-5.5", worker: "anthropic/claude-haiku-5.5", models: ["anthropic/claude-opus-5.5", "anthropic/claude-haiku-5.5"], credit: null },
    credit: null, render: null, voice: null, image: null,
  };
  window.__standIn = { turn: 0, done: false, requests: [] };
  const stream = (turn) => {
    const enc = new TextEncoder();
    const wait = () => new Promise((r) => setTimeout(r, DELAY));
    return new ReadableStream({
      async start(c) {
        const send = (o) => c.enqueue(enc.encode("data: " + (typeof o === "string" ? o : JSON.stringify(o)) + "\n\n"));
        if (turn.text) for (const w of turn.text.match(/\S+\s*/g)) { send({ choices: [{ delta: { content: w } }] }); await wait(); }
        if (turn.call) {
          const id = "call_standin_" + window.__standIn.turn;
          const args = JSON.stringify(turn.call.args);
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id, type: "function", function: { name: turn.call.name, arguments: "" } }] } }] });
          for (let i = 0; i < args.length; i += 400) { send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + 400) } } ] } }] }); await wait(); }
        }
        send({ choices: [{ delta: {}, finish_reason: turn.call ? "tool_calls" : "stop" }] });
        send("[DONE]");
        c.close();
      },
    });
  };
  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : input.url || String(input);
    if (/\/config(\?|$)/.test(url) && !/\/api\/ai/.test(url)) return json(CONFIG);
    if (/\/me(\?|$)/.test(url)) return json({ user: USER });
    if (/\/api\/ai\/chat/.test(url)) {
      const body = JSON.parse(init?.body || "{}");
      const tools = (body.messages || []).filter((m) => m.role === "tool").length;
      const turn = turns[Math.min(tools, turns.length - 1)];
      window.__standIn.turn = tools;
      window.__standIn.requests.push({ tools, model: body.model, messages: body.messages.length });
      if (tools >= turns.length - 1) window.__standIn.done = true;
      return new Response(stream(turn), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (/\/api\//.test(url)) return json({ error: "not in the stand-in" }, 404);
    return realFetch(input, init);
  };
  // the app is signed in (in the stand-in), so its calls go to the server's address with a token
  const sh = window.__rodeoShell;
  if (sh) {
    const real = sh.call.bind(sh);
    const token = { token: "stand-in-token", expires: Date.now() + 3600e3 };
    sh.call = (cmd, args) => {
      if (cmd === "auth_state") return Promise.resolve({ server: "https://rodeo.build", signedIn: true });
      if (cmd === "auth_token") return Promise.resolve(token);
      return real(cmd, args);
    };
  }
}

async function runTheRequest(page, ext) {
  await page.waitForSelector(".ag-input", { state: "visible", timeout: 20000 });
  await page.waitForTimeout(600);
  await page.click(".ag-input");
  await page.keyboard.type(REQUEST, { delay: 18 });
  await page.waitForTimeout(300);
  await page.click(".ag-send");
  // the run ends when the stand-in has given its last answer and the panel's send button is back
  await page.waitForFunction(() => window.__standIn && window.__standIn.done, null, { timeout: 180000, polling: 200 });
  await page.waitForFunction(() => document.querySelector(".ag-send")?.getAttribute("aria-label") === "Send", null, { timeout: 180000, polling: 300 });
  await page.waitForTimeout(2500);
  // the panel's own "Jump to the latest" button, when the transcript is not at its end
  const geo = await page.evaluate(() => [...document.querySelectorAll(".ag-log, .ag-jump, .ag-body")].map((e) => `${e.className} sh=${e.scrollHeight} ch=${e.clientHeight} st=${e.scrollTop} vis=${!!e.offsetParent}`));
  console.log("transcript", JSON.stringify(geo));
  if (await page.locator(".ag-jump").isVisible().catch(() => false)) {
    await page.click(".ag-jump");
    await page.waitForTimeout(800);
  }
}

const RESULT_ZOOM = { iphone: 1.3, android: 1.3, ipadWide: 1.0, tablet10Wide: 1.1, iphoneS: 1.3, androidS: 1.3, ipadS: 1.0, tabletS: 1.1 };
// how far the 3D view is zoomed in per device (the house fills the pane)
const ZOOM = { iphone: 1.3, android: 1.3, ipadWide: 1.0, tablet10Wide: 1.15, iphoneS: 1.3, androidS: 1.3, ipadS: 1.0, tabletS: 1.15 };

// the picture as the editor shows it after the run: nothing selected (its grips would show), the house
// framed from the front-right, realistic shading
async function settle(page, ext, { frame = true, dir = [0.6, -0.8, 0.5], zoom = 1.0, mode = "realistic", dev = "" } = {}) {
  await page.keyboard.press("Escape");
  await page.evaluate(async ({ ext, frame, dir, zoom, mode, dev }) => {
    const m = await import(ext);
    const ctx = m.appContext();
    // on the tablets the Agents panel shares the right column with Object Info: put Object Info away
    // (Window > Palettes, as the user would) so the conversation has the column
    ctx.setRenderMode(mode);
    const view = ctx.view3d();
    if (frame) { view.frameFrom(dir); if (zoom !== 1) view.zoomBy(zoom); }
    view.requestRender();
  }, { ext, frame, dir, zoom, mode, dev });
  await page.waitForTimeout(3500);
}



// the app's shell, as lib.cjs stubs it (nothing recent, pickers put away); signed in comes from standIn()
function shellStubFor(os) {
  const answers = {
    shell_info: { shell: "tauri", version: "0.3.3", os, arch: "aarch64", updates: false },
    pending_take: [], recent_list: [], kept_list: [], page_stopped: false,
    auth_state: { server: "https://rodeo.build", signedIn: false }, auth_token: null,
    file_pick_open: [], file_pick_save: null,
  };
  const listeners = new Map();
  window.__rodeoShell = {
    os, server: "https://rodeo.build",
    call(command) { return Promise.resolve(command in answers ? answers[command] : null); },
    on(event, handler) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(handler); return () => listeners.get(event).delete(handler); },
  };
  performance.setResourceTimingBufferSize(20000);
}

// ---- voice: the mic while it is listening. The browser has no microphone, so Chromium gets a fake one
// (its own test tone), the words go to Rodeo's speech to text (the server, which the stand-in says is there:
// the recording is not sent until the mic is pressed again), and the app's own states show.
function voiceInit(turns) {
  // the voice settings as the first visit leaves them: voice on, its first-use card seen, the server
  // turns speech into text (the browser's recogniser is taken away here so the server is used)
  try {
    localStorage.setItem("openvwx.voice.v1", JSON.stringify({ enabled: true, key: "Space", lang: "", agentModel: "fast", onDevice: false, engine: "server", serviceFailed: false, introSeen: true }));
  } catch (e) {}
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
  // the server says it turns speech into text, and nothing is sent until the mic is pressed again
  const f = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input.url || String(input);
    if (/\/config(\?|$)/.test(url) && !/\/api\/ai/.test(url)) {
      return f(input, init).then(async (r) => {
        const cfg = await r.clone().json();
        cfg.voice = { transcribe: true, by: "Google, through OpenRouter" };
        return new Response(JSON.stringify(cfg), { status: 200, headers: { "content-type": "application/json" } });
      });
    }
    return f(input, init);
  };
}

async function runVoice(dev) {
  const { chromium } = playwright;
  const d = DEVICES[dev];
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });
  const context = await browser.newContext({
    viewport: { width: d.width, height: d.height }, deviceScaleFactor: d.scale, isMobile: d.mobile, hasTouch: true,
    userAgent: d.ua, colorScheme: "dark", locale: "en-GB", permissions: ["microphone"],
  });
  await context.addInitScript(`(${shellStubFor.toString()})(${JSON.stringify(d.os)});`);
  await context.addInitScript(`(${standIn.toString()})(${JSON.stringify(TURNS)});`);
  await context.addInitScript(`(${voiceInit.toString()})();`);
  const page = await context.newPage();
  await page.routeWebSocket(/.*/, () => {});
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  try {
    await page.waitForSelector("#welcome-new", { timeout: 60000 });
    await page.click("#welcome-new");
    await page.waitForTimeout(1500);
    // the mic button the device shows: the touch button on a phone, the top bar's on a tablet
    const mic = page.locator(".voice-fab:visible, .voice-mic:visible").first();
    await page.waitForFunction(() => [...document.querySelectorAll(".voice-fab, .voice-mic")].some((e) => e.offsetParent && e.dataset.state === "idle"), null, { timeout: 30000 });
    page.on("console", (m) => { if (/voice|listen|record|mic|ready|sign/i.test(m.text())) console.log("CONSOLE", m.type(), m.text().slice(0, 200)); });
    await mic.click();
    await page.waitForTimeout(1500);
    console.log("AFTER CLICK", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll(".voice-fab")].map((e) => e.dataset.state)).catch(() => "x")));
    console.log("CARD", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.offsetParent && /Voice|voice|microphone|Sign in|credit/.test(e.textContent || "") && e.children.length === 0).map((e) => e.textContent.slice(0, 120)).slice(0, 8))));
    try {
      await page.waitForFunction(() => [...document.querySelectorAll(".voice-fab, .voice-mic")].some((e) => e.offsetParent && e.dataset.state === "listening"), null, { timeout: 15000 });
    } catch (e) {
      const dbg = await page.evaluate(() => ({ mics: [...document.querySelectorAll(".voice-fab, .voice-mic")].map((e) => e.className + " " + e.dataset.state + " vis=" + !!e.offsetParent), cards: [...document.querySelectorAll(".voice-bubble, .voice-card, [class*=voice]")].filter((e) => e.offsetParent).map((e) => (e.className + ": " + e.textContent).slice(0, 200)).slice(0, 6) }));
      console.log("DEBUG", JSON.stringify(dbg));
      await page.screenshot({ path: path.join(HERE, `debug-${dev}-voice.png`) });
      throw e;
    }
    await page.waitForTimeout(2500);
    await page.evaluate(() => document.querySelectorAll(".toast").forEach((e) => e.remove()));
    await page.screenshot({ path: (process.env.OUT_DIR ? path.join(process.env.OUT_DIR, `agents-voice.png`) : path.join(HERE, `${SCENE}-${dev}-voice.png`)) });
    const state = await page.evaluate(() => [...document.querySelectorAll(".voice-fab, .voice-mic")].filter((e) => e.offsetParent).map((e) => e.className + " " + e.dataset.state));
    console.log("mic", JSON.stringify(state), "errors:", errors.slice(0, 4).map((e) => e.slice(0, 200)));
  } finally {
    await browser.close();
  }
}

async function main() {
  const [dev = "iphone", step = "chat"] = process.argv.slice(2);
  if (!DEVICES[dev]) throw new Error("no device " + dev);
  if (step === "voice") return runVoice(dev);
  const t0 = Date.now();
  const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
  const { browser, page, errors } = await open(dev, { init: `(${standIn.toString()})(${JSON.stringify(TURNS)});` });
  try {
    await page.waitForSelector("#welcome-new", { timeout: 60000 });
    await page.click("#welcome-new");
    await page.waitForTimeout(1500);
    const ext = await appModule(page, "/src/app/ext.ts");
    if (!ext) throw new Error("ext.ts not loaded");
    await page.evaluate(async (ext) => {
      const m = await import(ext);
      m.appContext().palettes.show("agents");
    }, ext);
    // on the tablets the Agents panel shares the right column with Object Info and Attributes: put them
    // away as the user would (Window > Palettes), so the conversation has the column, before the run
    if (dev === "ipadWide" || dev === "tablet10Wide" || dev === "ipadS" || dev === "tabletS") {
      await page.evaluate(async (ext) => {
        const ctx = (await import(ext)).appContext();
        for (const id of ["objectInfo", "attributes"]) if (ctx.palettes.isShown(id)) ctx.palettes.toggleFront(id);
      }, ext);
      await page.waitForTimeout(800);
    }
    await runTheRequest(page, ext);
    log("run finished", JSON.stringify(await page.evaluate(() => window.__standIn.requests)));
    if (step === "chat") {
      await settle(page, ext, { zoom: ZOOM[dev] || 1.2, dev });
      await page.screenshot({ path: (process.env.OUT_DIR ? path.join(process.env.OUT_DIR, `agents-chat.png`) : path.join(HERE, `${SCENE}-${dev}-chat.png`)) });
    } else if (step === "result") {
      // the Agents panel put away (the bar's Agents button, as the user would), then the model alone in 3D
      await page.evaluate(async (ext) => {
        const ctx = (await import(ext)).appContext();
        if (ctx.palettes.isShown("agents")) ctx.palettes.toggleFront("agents");
        // and on the tablets the other palettes of the right column (Navigation, Resources)
        for (const id of ["navigation", "resources"]) if (ctx.palettes.isShown(id)) ctx.palettes.toggleFront(id);
        await ctx.show3dAlone();
      }, ext);
      await page.waitForTimeout(1200);
      await settle(page, ext, { dir: [0.6, -0.8, 0.5], zoom: RESULT_ZOOM[dev] || 1.0, dev });
      await page.screenshot({ path: (process.env.OUT_DIR ? path.join(process.env.OUT_DIR, `agents-result.png`) : path.join(HERE, `${SCENE}-${dev}-result.png`)) });
    }
    log("errors:", errors.slice(0, 5).map((e) => e.slice(0, 200)));
  } finally {
    await browser.close();
  }
}

main().catch((e) => { console.error(String(e).slice(0, 800)); process.exit(1); });
