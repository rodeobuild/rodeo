// Shared harness: the editor at a phone's or tablet's size, told it is inside the Rodeo app.
// NODE_PATH first: a Playwright found by walking up from here may be one whose browsers are not installed.
const playwright = require(require.resolve("playwright", { paths: [...(process.env.NODE_PATH || "").split(require("node:path").delimiter).filter(Boolean), ...module.paths] }));
const { chromium } = playwright;
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.RODEO_URL || "http://localhost:5391";
// where the scripts keep what they make and the public files they open (not kept in git)
const WORK = process.env.STORE_WORK || path.join(__dirname, "work");
const OUT = path.join(WORK, "out");
fs.mkdirSync(OUT, { recursive: true });

const DEVICES = {
  // CSS size × scale = the store's pixel size
  iphone: { width: 440, height: 956, scale: 3, os: "ios", mobile: true, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" },
  ipad: { width: 1032, height: 1376, scale: 2, os: "ios", mobile: true, ua: "Mozilla/5.0 (iPad; CPU OS 26_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" },
  ipadWide: { width: 1376, height: 1032, scale: 2, os: "ios", mobile: true, ua: "Mozilla/5.0 (iPad; CPU OS 26_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" },
  android: { width: 412, height: 915, scale: 3.5, os: "android", mobile: true, ua: "Mozilla/5.0 (Linux; Android 16; Pixel 10 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36" },
  tablet10: { width: 800, height: 1280, scale: 2, os: "android", mobile: true, ua: "Mozilla/5.0 (Linux; Android 16; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36" },
  tablet10Wide: { width: 1280, height: 800, scale: 2, os: "android", mobile: true, ua: "Mozilla/5.0 (Linux; Android 16; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36" },
  // the same screens less the system's own strips (status bar above, home indicator below), which the store frames draw
  iphoneS: { width: 440, height: 872, scale: 3, os: "ios", mobile: true, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" },
  androidS: { width: 412, height: 867, scale: 3.5, os: "android", mobile: true, ua: "Mozilla/5.0 (Linux; Android 16; Pixel 10 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36" },
  ipadS: { width: 1376, height: 988, scale: 2, os: "ios", mobile: true, ua: "Mozilla/5.0 (iPad; CPU OS 26_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" },
  tabletS: { width: 1280, height: 760, scale: 2, os: "android", mobile: true, ua: "Mozilla/5.0 (Linux; Android 16; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36" },
};

// What the app's shell puts in the page before its scripts run (desktop/src-tauri/src/init.js), with
// answers that need no device: no recent files, nobody signed in, pickers put away.
function shellStub(os) {
  const answers = {
    shell_info: { shell: "tauri", version: "0.3.3", os, arch: "aarch64", updates: false },
    pending_take: [],
    recent_list: [],
    kept_list: [],
    page_stopped: false,
    auth_state: { server: "https://rodeo.build", signedIn: false },
    auth_token: null,
    file_pick_open: [],
    file_pick_save: null,
  };
  const listeners = new Map();
  window.__rodeoShell = {
    os,
    server: "https://rodeo.build",
    call(command) {
      if (command in answers) return Promise.resolve(answers[command]);
      return Promise.resolve(null);
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
      return () => listeners.get(event).delete(handler);
    },
  };
  performance.setResourceTimingBufferSize(20000);
}

async function open(deviceName, opts = {}) {
  const d = DEVICES[deviceName];
  if (!d) throw new Error(`no device ${deviceName}`);
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"] });
  const context = await browser.newContext({
    viewport: { width: d.width, height: d.height },
    deviceScaleFactor: d.scale,
    isMobile: d.mobile,
    hasTouch: true,
    userAgent: d.ua,
    colorScheme: opts.theme === "light" ? "light" : "dark",
    locale: "en-GB",
  });
  await context.addInitScript(shellStub, d.os);
  if (opts.init) await context.addInitScript(opts.init);
  const page = await context.newPage();
  await page.routeWebSocket(/.*/, () => {});
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + (opts.path || "/"), { waitUntil: "load" });
  return { browser, context, page, device: d, errors };
}

async function shot(page, name) {
  const file = path.join(OUT, name + ".png");
  await page.screenshot({ path: file });
  return file;
}

// The app's own module instance (a plain import() of the path would give a second, empty copy).
async function appModule(page, suffix) {
  return page.evaluate((s) => {
    const hit = performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes(s + "?") || n.endsWith(s));
    return hit || null;
  }, suffix);
}

// A file of any size, served from this machine for the page to fetch (route.fulfill cannot carry hundreds of MB).
function serveFile(abs) {
  const http = require("node:http");
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const size = fs.statSync(abs).size;
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": size, "access-control-allow-origin": "*" });
      fs.createReadStream(abs).pipe(res);
    });
    server.unref(); server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/${encodeURIComponent(path.basename(abs))}`, close: () => server.close() }));
  });
}

module.exports = { open, shot, appModule, serveFile, playwright, DEVICES, OUT, WORK, BASE };
