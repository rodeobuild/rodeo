// Composes the App Store and Google Play listing pictures: a caption, and the app's own screen inside a
// drawn phone or tablet, on a Rodeo background. The screens are real captures of the editor (raw/), taken
// at each device's size less the system's strips, which the frames here draw (status bar, home indicator).
//
//   NODE_PATH=$(npm root -g) node tools/compose.cjs [set[,set]] [panel id prefix]
//
// Reads ../panels.json; writes ../out/<set>/<nn>-<id>.png. Needs Playwright (a global install is enough).
const fs = require("node:fs");
const path = require("node:path");
// NODE_PATH first: a Playwright found by walking up from here may be one whose browsers are not installed
const { chromium } = require(require.resolve("playwright", { paths: [...(process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean), ...module.paths] }));

const ROOT = path.resolve(__dirname, "..");
const WEB = path.resolve(ROOT, "..", "..", "web");
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, "panels.json"), "utf8"));

const b64 = (file) => fs.readFileSync(file).toString("base64");
const font = (pkg, file) => `data:font/woff2;base64,${b64(path.join(WEB, "node_modules", "@fontsource-variable", pkg, "files", file))}`;
const FONTS = `
@font-face { font-family: "Inter Display"; font-weight: 100 900; src: url("${font("inter", "inter-latin-opsz-normal.woff2")}") format("woff2-variations"); }
@font-face { font-family: "Inter"; font-weight: 100 900; src: url("${font("inter", "inter-latin-wght-normal.woff2")}") format("woff2-variations"); }
@font-face { font-family: "JetBrains Mono"; font-weight: 100 800; src: url("${font("jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2")}") format("woff2-variations"); }`;

// The lasso mark alone (brand/rodeo-icon.svg's drawing), in one colour.
const mark = (color) => `<svg viewBox="0 0 230 230" xmlns="http://www.w3.org/2000/svg"><g transform="translate(-6 0)"><ellipse cx="121" cy="114.7" rx="61.6" ry="47.6" transform="rotate(-12 121 114.7)" fill="none" stroke="${color}" stroke-width="13.3"/><rect x="105.4" y="99.1" width="31.2" height="31.2" rx="4.3" fill="${color}"/><path d="M61.4 109.1C38 136.4 70.3 172.4 44.6 188S18 203.6 19.6 216.1" fill="none" stroke="${color}" stroke-width="13.3" stroke-linecap="round"/><circle cx="61.4" cy="109.1" r="12.1" fill="${color}"/></g></svg>`;

const THEMES = {
  night: { bg0: "#08090c", bg1: "#171a21", ink: "#f5f6f8", muted: "#a3a7b1", line: "rgba(255,255,255,.06)", accent: "#ff6a2b", glow: "rgba(255,106,43,.30)", chipBg: "rgba(255,255,255,.07)", chipInk: "#eceef1", chipLine: "rgba(255,255,255,.16)", frame: "#3b3e46", frame2: "#191a1e" },
  ember: { bg0: "#ff5a1f", bg1: "#ff8244", ink: "#190903", muted: "rgba(25,9,3,.74)", line: "rgba(25,9,3,.085)", accent: "#190903", glow: "rgba(255,222,196,.55)", chipBg: "#190903", chipInk: "#ffe3d4", chipLine: "#190903", frame: "#2b2d33", frame2: "#0f1013" },
  paper: { bg0: "#f4f0e7", bg1: "#e6e0d2", ink: "#14161b", muted: "#5d616b", line: "rgba(20,22,27,.07)", accent: "#f2500f", glow: "rgba(255,106,43,.22)", chipBg: "#ffffff", chipInk: "#14161b", chipLine: "rgba(20,22,27,.14)", frame: "#30333a", frame2: "#111215" },
  cobalt: { bg0: "#0a1c57", bg1: "#163a9c", ink: "#f4f6ff", muted: "#b4c1ea", line: "rgba(255,255,255,.085)", accent: "#ffb38f", glow: "rgba(120,160,255,.38)", chipBg: "rgba(255,255,255,.10)", chipInk: "#f4f6ff", chipLine: "rgba(255,255,255,.24)", frame: "#30333a", frame2: "#0d0e11" },
};

// What each drawn device needs: the capture's size in points and the strips around it.
const DEVICES = {
  iphone: { w: 440, h: 872, top: 54, bottom: 30, pad: 13, outer: 78, inner: 65, kind: "iphone" },
  android: { w: 412, h: 867, top: 28, bottom: 20, pad: 9, outer: 48, inner: 39, kind: "android" },
  ipad: { w: 1376, h: 988, top: 24, bottom: 20, pad: 22, outer: 46, inner: 24, kind: "ipad" },
  atablet: { w: 1280, h: 760, top: 24, bottom: 16, pad: 18, outer: 38, inner: 20, kind: "atablet" },
};

const icons = (c, k, battery = true) => `
  <svg width="${18 * k}" height="${12 * k}" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx=".8" fill="${c}"/><rect x="5" y="5.5" width="3" height="6.5" rx=".8" fill="${c}"/><rect x="10" y="3" width="3" height="9" rx=".8" fill="${c}"/><rect x="15" y="0" width="3" height="12" rx=".8" fill="${c}"/></svg>
  <svg width="${16 * k}" height="${12 * k}" viewBox="0 0 16 12"><path d="M8 2.2c2.3 0 4.4.9 6 2.4l1-1.1A10 10 0 0 0 8 .7 10 10 0 0 0 1 3.5l1 1.1a8.500 8.500 0 0 1 6-2.400zm0 3.300c1.400 0 2.700.5 3.700 1.400l1-1.100A7 7 0 0 0 8 4a7 7 0 0 0-4.700 1.800l1 1.100c1-.9 2.300-1.400 3.700-1.400zm0 3.300c-.8 0-1.500.300-2 .800L8 11.800l2-2.200c-.5-.5-1.200-.8-2-.8z" fill="${c}"/></svg>
  ${battery ? `<svg width="${27 * k}" height="${13 * k}" viewBox="0 0 27 13"><rect x=".5" y=".5" width="22" height="12" rx="3.600" fill="none" stroke="${c}" opacity=".45"/><rect x="2" y="2" width="19" height="9" rx="2.200" fill="${c}"/><path d="M24 4.500v4c.9-.3 1.500-1.100 1.500-2s-.6-1.700-1.500-2z" fill="${c}" opacity=".5"/></svg>` : ""}`;

function deviceHtml(kind, screenW, img, t) {
  const d = DEVICES[kind];
  const k = screenW / d.w;
  const px = (n) => `${(n * k).toFixed(2)}px`;
  const time = `<span style="font:600 ${px(kind === "iphone" ? 17 : 13.5)}/1 Inter;letter-spacing:-.01em">9:41</span>`;
  let status = "";
  if (kind === "iphone") {
    status = `<div class="st" style="height:${px(d.top)};padding:0 ${px(34)} 0 ${px(52)};align-items:flex-end;padding-bottom:${px(13)}">${time}<i class="island" style="width:${px(124)};height:${px(36)};top:${px(11)};border-radius:${px(20)}"></i><span class="ic" style="gap:${px(6)}">${icons("currentColor", k)}</span></div>`;
  } else if (kind === "android") {
    status = `<div class="st" style="height:${px(d.top)};padding:0 ${px(22)};align-items:center">${time}<i class="hole" style="width:${px(13)};height:${px(13)};top:${px(8)}"></i><span class="ic" style="gap:${px(5)}">${icons("currentColor", k * 0.9)}</span></div>`;
  } else {
    status = `<div class="st" style="height:${px(d.top)};padding:0 ${px(22)};align-items:center"><span style="display:flex;gap:${px(9)};align-items:baseline">${time}<span style="font:500 ${px(13)}/1 Inter;opacity:.85">Tue 9 Jun</span></span>${kind === "atablet" ? `<i class="hole" style="width:${px(9)};height:${px(9)};top:${px(7.5)}"></i>` : ""}<span class="ic" style="gap:${px(6)}">${icons("currentColor", k * 0.95)}</span></div>`;
  }
  const pill = kind === "iphone" ? [140, 5, 9] : kind === "android" ? [108, 4, 8] : kind === "ipad" ? [300, 5, 7] : [190, 4, 6];
  return `<div class="device ${kind}" style="padding:${px(d.pad)};border-radius:${px(d.outer)};background:linear-gradient(150deg, ${t.frame}, ${t.frame2} 55%, ${t.frame});box-shadow:0 0 0 ${px(1.2)} rgba(255,255,255,.10) inset, 0 ${px(1.5)} 0 rgba(255,255,255,.14) inset, 0 ${px(60 / (kind === "iphone" || kind === "android" ? 1 : 0.5))} ${px(120 / (kind === "iphone" || kind === "android" ? 1 : 0.45))} rgba(0,0,0,.5), 0 ${px(18)} ${px(40)} rgba(0,0,0,.35)">
    <div class="screen" style="width:${px(d.w)};border-radius:${px(d.inner)}">
      ${status}
      <img class="shot" src="${img}" style="width:${px(d.w)};height:${px(d.h)}">
      <div class="home" style="height:${px(d.bottom)}"><i style="width:${px(pill[0])};height:${px(pill[1])};bottom:${px(pill[2])}"></i></div>
    </div>
  </div>`;
}

function panelHtml(set, panel, img) {
  const t = THEMES[panel.theme || "night"];
  const [W, H] = set.canvas;
  const portrait = H > W;
  const u = W / (portrait ? 1320 : 2752);
  const U = (n) => `${(n * u).toFixed(2)}px`;
  const o = { ...(set.layout || {}), ...((panel.layout || {})[portrait ? "portrait" : "landscape"] || {}) };
  const d = DEVICES[set.device];
  const screenW = (o.screenW || (portrait ? 930 : 2250)) * u;
  const k = screenW / d.w;
  const outerW = screenW + 2 * d.pad * k;
  const outerH = (d.h + d.top + d.bottom) * k + 2 * d.pad * k;
  const bottom = (o.bottom ?? (portrait ? 80 : -70)) * u;
  const top = H - bottom - outerH;
  const title = (portrait ? panel.title : (panel.titleWide || panel.title).replace(/\n/g, " ")).split("\n").map((l) => `<span>${l}</span>`).join("");
  const sub = portrait ? panel.sub : panel.subWide || panel.sub;
  const chipList = portrait ? panel.chips : panel.chipsWide || panel.chips;
  const chips = chipList ? `<div class="chips">${chipList.map((c) => `<b>${c}</b>`).join("")}</div>` : "";
  const dim = panel.dim ? `<div class="dim"><i></i><em>${panel.dim}</em><i></i></div>` : "";
  const brand = panel.brand ? `<div class="brand">${mark(t.accent)}<span>Rodeo</span></div>` : "";
  const titleSize = (portrait ? o.titleSize || 150 : o.titleSize || 128) * u;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
  body { position: relative; background: linear-gradient(168deg, ${t.bg1} 0%, ${t.bg0} 62%); color: ${t.ink}; font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; }
  .grid { position: absolute; inset: 0; background-image: linear-gradient(${t.line} ${U(2)}, transparent ${U(2)}), linear-gradient(90deg, ${t.line} ${U(2)}, transparent ${U(2)}), linear-gradient(${t.line} ${U(1)}, transparent ${U(1)}), linear-gradient(90deg, ${t.line} ${U(1)}, transparent ${U(1)}); background-size: ${U(330)} ${U(330)}, ${U(330)} ${U(330)}, ${U(66)} ${U(66)}, ${U(66)} ${U(66)}; background-position: ${U(-1)} ${U(-1)}; -webkit-mask-image: radial-gradient(120% 90% at ${portrait ? "50% 18%" : "30% 10%"}, #000 0%, rgba(0,0,0,.5) 45%, transparent 85%); }
  .glow { position: absolute; left: 50%; top: ${(top + outerH * 0.42).toFixed(0)}px; width: ${(outerW * 1.5).toFixed(0)}px; height: ${(outerH * (portrait ? 0.75 : 1.0)).toFixed(0)}px; transform: translate(-50%, -50%); background: radial-gradient(closest-side, ${t.glow}, transparent 100%); filter: blur(${U(30)}); }
  .text { position: absolute; left: 0; right: 0; top: 0; }
  .portrait .text { padding: ${U(o.padTop ?? 132)} ${U(98)} 0; }
  .landscape .text { padding: ${U(o.padTop ?? 104)} ${U((2752 - (outerW / u)) / 2 + 10)} 0; display: flex; justify-content: space-between; align-items: flex-end; gap: ${U(80)}; }
  h1 { font-family: "Inter Display", Inter, sans-serif; font-weight: 760; font-size: ${titleSize.toFixed(1)}px; line-height: .98; letter-spacing: -.038em; font-variation-settings: "opsz" 32; }
  h1 span { display: block; white-space: nowrap; }
  h1 span:last-child::after { content: ""; }
  .sub { font-size: ${U(portrait ? 51 : 44)}; line-height: 1.24; letter-spacing: -.012em; font-weight: 460; color: ${t.muted}; }
  .portrait .sub { margin-top: ${U(34)}; max-width: ${U(1060)}; }
  .landscape .side { text-align: right; max-width: ${U(1000)}; padding-bottom: ${U(12)}; }
  .chips { display: flex; flex-wrap: wrap; gap: ${U(13)}; margin-top: ${U(portrait ? 42 : 22)}; }
  .landscape .chips { justify-content: flex-end; }
  .chips b { font: 560 ${U(portrait ? 33 : 30)}/1 "JetBrains Mono", monospace; letter-spacing: -.01em; padding: ${U(13)} ${U(21)} ${U(14)}; border-radius: ${U(14)}; background: ${t.chipBg}; color: ${t.chipInk}; box-shadow: 0 0 0 ${U(1.5)} ${t.chipLine} inset; }
  .dim { display: flex; align-items: center; gap: ${U(22)}; margin-top: ${U(portrait ? 46 : 20)}; color: ${t.accent}; }
  .dim em { font: 560 ${U(portrait ? 34 : 31)}/1 "JetBrains Mono", monospace; font-style: normal; white-space: nowrap; letter-spacing: -.01em; }
  .dim i { position: relative; flex: 1; height: ${U(2.5)}; background: currentColor; opacity: .9; min-width: ${U(40)}; }
  .dim i::before, .dim i::after { content: ""; position: absolute; top: 50%; width: ${U(2.5)}; height: ${U(30)}; background: currentColor; transform: translateY(-50%) rotate(35deg); }
  .dim i:first-child::before { left: 0; } .dim i:first-child::after { display: none; }
  .dim i:last-child::after { right: 0; } .dim i:last-child::before { display: none; }
  .landscape .dim { justify-content: flex-end; } .landscape .dim i { flex: 0 0 ${U(120)}; }
  .brand { display: flex; align-items: center; gap: ${U(14)}; margin-bottom: ${U(portrait ? 40 : 22)}; font: 650 ${U(portrait ? 50 : 44)}/1 "Inter Display", Inter; letter-spacing: -.03em; }
  .brand svg { width: ${U(portrait ? 76 : 66)}; height: ${U(portrait ? 76 : 66)}; }
  .device { position: absolute; left: 50%; top: ${top.toFixed(1)}px; transform: translateX(-50%); }
  .screen { position: relative; overflow: hidden; background: #000; display: flex; flex-direction: column; }
  .st { position: relative; display: flex; justify-content: space-between; flex: none; }
  .ic { display: flex; align-items: center; }
  .island, .hole { position: absolute; left: 50%; transform: translateX(-50%); background: #000; border-radius: 50%; }
  .hole { box-shadow: 0 0 0 1.5px rgba(255,255,255,.06); }
  .shot { display: block; flex: none; }
  .home { position: relative; flex: none; }
  .home i { position: absolute; left: 50%; transform: translateX(-50%); border-radius: 99px; background: currentColor; opacity: .82; }
  </style></head><body class="${portrait ? "portrait" : "landscape"}">
  <div class="grid"></div><div class="glow"></div>
  <div class="text">${portrait
    ? `${brand}<h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}${chips}${dim}`
    : `<div>${brand}<h1>${title}</h1></div><div class="side">${sub ? `<p class="sub">${sub}</p>` : ""}${chips}${dim}</div>`}</div>
  ${deviceHtml(set.device, screenW, img, t)}
  <script>
    // the strips take the colour of the app's own bars at the capture's top and bottom edge
    { const im = document.querySelector(".shot");
    const paint = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext("2d"); g.drawImage(im, 0, 0);
      const at = (y) => { const p = g.getImageData(Math.round(c.width * 0.5), y, 1, 1).data; return [p[0], p[1], p[2]]; };
      const set = (el, rgb) => { el.style.background = "rgb(" + rgb.join(",") + ")"; el.style.color = (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) > 150 ? "#111" : "#fff"; };
      set(document.querySelector(".st"), at(3)); set(document.querySelector(".home"), at(c.height - 4)); document.body.dataset.ready = "1"; };
    if (im.complete && im.naturalWidth) paint(); else im.onload = paint; }
  </script></body></html>`;
}

module.exports = { chromium, FONTS, THEMES, DEVICES, mark, deviceHtml, b64, ROOT };

if (require.main === module) (async () => {
  const [setsArg, only] = process.argv.slice(2);
  const sets = setsArg && setsArg !== "all" ? setsArg.split(",") : Object.keys(spec.sets);
  const browser = await chromium.launch();
  for (const name of sets) {
    const set = spec.sets[name];
    if (!set) throw new Error(`no set ${name}`);
    const out = path.join(ROOT, "out", name);
    fs.mkdirSync(out, { recursive: true });
    const page = await browser.newPage({ viewport: { width: set.canvas[0], height: set.canvas[1] }, deviceScaleFactor: 1 });
    page.on("pageerror", (e) => console.log("  page error:", String(e).slice(0, 300)));
    let n = 0;
    for (const panel of spec.panels) {
      if (panel.sets && !panel.sets.includes(name)) continue;
      n += 1;
      if (only && !panel.id.startsWith(only)) continue;
      const raw = path.join(ROOT, "raw", set.raw, `${(panel.screen && (panel.screen[set.raw] || panel.screen.all)) || panel.id}.png`);
      if (!fs.existsSync(raw)) { console.log(`  skip ${name}/${panel.id}: no ${path.relative(ROOT, raw)}`); continue; }
      await page.setContent(panelHtml(set, panel, `data:image/png;base64,${b64(raw)}`), { waitUntil: "load" });
      await page.waitForFunction(() => document.body.dataset.ready === "1");
      await page.evaluate(() => document.fonts.ready);
      const file = path.join(out, `${String(n).padStart(2, "0")}-${panel.id}.png`);
      await page.screenshot({ path: file });
      console.log(`  ${path.relative(ROOT, file)}`);
    }
    await page.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
