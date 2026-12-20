// Google Play's feature graphic (1024 × 500): the name, the line, and the app on a tablet and a phone.
// Drawn at twice the size and scaled down, so the small text stays crisp.
//
//   NODE_PATH=$(npm root -g) node tools/feature.cjs        writes ../out/play-feature.png
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, FONTS, THEMES, mark, deviceHtml, b64, ROOT } = require("./compose.cjs");

const W = 1024, H = 500, t = THEMES.night;
const raw = (set, name) => `data:image/png;base64,${b64(path.join(ROOT, "raw", set, `${name}.png`))}`;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}
* { box-sizing: border-box; margin: 0; }
html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
body { position: relative; background: linear-gradient(160deg, ${t.bg1}, ${t.bg0} 70%); color: ${t.ink}; font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; }
.grid { position: absolute; inset: 0; background-image: linear-gradient(${t.line} 1px, transparent 1px), linear-gradient(90deg, ${t.line} 1px, transparent 1px); background-size: 32px 32px; -webkit-mask-image: radial-gradient(90% 120% at 20% 30%, #000, transparent 80%); }
.glow { position: absolute; left: 700px; top: 290px; width: 760px; height: 520px; transform: translate(-50%, -50%); background: radial-gradient(closest-side, ${t.glow}, transparent); filter: blur(12px); }
.text { position: absolute; left: 58px; top: 86px; width: 430px; }
.brand { display: flex; align-items: center; gap: 8px; font: 650 25px/1 "Inter Display", Inter; letter-spacing: -.03em; margin-bottom: 26px; }
.brand svg { width: 38px; height: 38px; }
h1 { font: 760 74px/.96 "Inter Display", Inter; letter-spacing: -.04em; }
p { margin-top: 18px; font-size: 21px; line-height: 1.25; color: ${t.muted}; font-weight: 460; letter-spacing: -.01em; }
.chips { display: flex; gap: 7px; margin-top: 24px; }
.chips b { font: 560 14.5px/1 "JetBrains Mono", monospace; padding: 7px 10px 8px; border-radius: 7px; background: ${t.chipBg}; color: ${t.chipInk}; box-shadow: 0 0 0 1px ${t.chipLine} inset; }
.device { position: absolute; }
.screen { position: relative; overflow: hidden; background: #000; display: flex; flex-direction: column; }
.st { position: relative; display: flex; justify-content: space-between; flex: none; }
.ic { display: flex; align-items: center; }
.island, .hole { position: absolute; left: 50%; transform: translateX(-50%); background: #000; border-radius: 50%; }
.shot { display: block; flex: none; }
.home { position: relative; flex: none; }
.home i { position: absolute; left: 50%; transform: translateX(-50%); border-radius: 99px; background: currentColor; opacity: .82; }
.tab { left: 500px; top: 74px; }
.phone { left: 448px; top: 150px; }
</style></head><body>
<div class="grid"></div><div class="glow"></div>
<div class="text"><div class="brand">${mark(t.accent)}<span>Rodeo</span></div><h1>CAD,<br>set loose.</h1><p>Draw, model and render. Anywhere.</p>
<div class="chips"><b>.dwg</b><b>.rvt</b><b>.skp</b><b>.3dm</b><b>.ifc</b><b>.vwx</b></div></div>
<div class="tabwrap">${deviceHtml("atablet", 640, raw("atablet", "house-hero"), t).replace('class="device atablet"', 'class="device atablet tab"')}</div>
<div class="phonewrap">${deviceHtml("android", 150, raw("android", "stage-front"), t).replace('class="device android"', 'class="device android phone"')}</div>
<script>
for (const d of document.querySelectorAll(".device")) { const im = d.querySelector(".shot"); const paint = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext("2d"); g.drawImage(im, 0, 0);
  const at = (y) => { const p = g.getImageData(Math.round(c.width / 2), y, 1, 1).data; return [p[0], p[1], p[2]]; };
  const set = (el, rgb) => { el.style.background = "rgb(" + rgb.join(",") + ")"; el.style.color = (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) > 150 ? "#111" : "#fff"; };
  set(d.querySelector(".st"), at(3)); set(d.querySelector(".home"), at(c.height - 4)); d.dataset.ready = "1"; };
  if (im.complete && im.naturalWidth) paint(); else im.onload = paint; }
</script></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForFunction(() => [...document.querySelectorAll(".device")].every((d) => d.dataset.ready === "1"));
  await page.evaluate(() => document.fonts.ready);
  const big = path.join(ROOT, "out", "play-feature@2x.png");
  const out = path.join(ROOT, "out", "play-feature.png");
  await page.screenshot({ path: big });
  await browser.close();
  execFileSync("sips", ["-z", String(H), String(W), big, "--out", out], { stdio: "ignore" });
  fs.unlinkSync(big);
  console.log(path.relative(ROOT, out));
})().catch((e) => { console.error(e); process.exit(1); });
