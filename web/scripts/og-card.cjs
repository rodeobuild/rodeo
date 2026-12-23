// Makes the picture a link to Rodeo shows (web/public/og/rodeo.png, 1200 × 630): the landing page's
// own headline beside its stage, rendered. Run it again when the headline or the scene changes:
//   npm run dev                                   (from web/)
//   node scripts/og-card.cjs [http://localhost:5173]
// Playwright is the global install (npm root -g), as ui-lint uses.
const { execSync } = require("node:child_process");
const { createRequire } = require("node:module");
const path = require("node:path");
const { chromium } = createRequire(path.join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");

const site = process.argv[2] ?? "http://localhost:5173";
const out = path.join(__dirname, "../public/og/rodeo.png");

// the page with only what a card needs: the logo, the headline, the formats and the address
const CARD = `
  .nav-links, .nav-end, .pill, .cta, .fine, .modes, .hud, .scroll-cue, .story, .after { display: none !important; }
  .nav { top: 52px; left: 0; width: auto; padding: 0 0 0 72px; transform: none; background: none; border: 0; box-shadow: none; }
  .logo-mark { width: 46px; height: 46px; }
  .logo-word { height: 30px; }
  .hero { min-height: 630px; padding: 60px 72px 0; }
  .hero-copy { gap: 28px; margin: 0; }
  .js .hero-copy > * { opacity: 1; transform: none; animation: none; }
  .display { font-size: 112px; }
  .hero .lede { max-width: 17em; font-size: 25px; line-height: 1.4; }
  .lede b { color: var(--brand); font-weight: 600; }
`;

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto(`${site}/landing.html`);
  await page.waitForSelector("#stage.ready");
  await page.click("[data-project=stage]");
  await page.addStyleTag({ content: CARD });
  await page.evaluate(() => {
    const lede = document.querySelector(".hero .lede");
    lede.innerHTML = "VWX · DWG · RVT · IFC<br />SKP · 3DM · PDF and more<br /><b>rodeo.build</b>";
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out });
  await browser.close();
  console.log(out);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
