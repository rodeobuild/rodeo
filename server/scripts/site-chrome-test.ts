// Tests for the site's shared frame (web/src/site/chrome.ts, filled into each page by the build) and the
// server's template loader (src/template.ts): node scripts/site-chrome-test.ts
// The unit part checks the filling and the header, footer and theme script, every template's markers,
// and the landing page's links. The server part starts a real server twice (once without APP_URL, once
// with it) on its own port and data folder, with the filled templates in a temporary WEB_DIST, and
// checks what each page sends: the header with the right link marked, the footer, the editor's link,
// and that every link answers on the site.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_HREF, fillSiteChrome, SITE_LINKS, siteFooterLinksHtml, siteHeaderHtml, siteThemeScript, type SiteSection } from "../../web/src/site/chrome.ts";

const SERVER = join(import.meta.dirname, "..");
const WEB = join(import.meta.dirname, "../../web");
const GITHUB = "https://github.com/rodeobuild/rodeo";
const SECTIONS: Record<string, SiteSection> = { "guide.html": "guide", "learn.html": "learn", "gallery.html": "gallery", "convert.html": "convert", "forum.html": "forum", "send.html": "send" };

let failures = 0;
/** Runs one check, printing its result; a failure is counted and the run goes on. */
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}\n     ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The header's links as [href, label, current?] in the order the row lists them. */
function headerLinks(html: string): { href: string; label: string; current: boolean }[] {
  const row = /<nav class="site-links"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
  return [...row.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)<\/a>/g)].map((m) => ({ href: m[1], label: m[3], current: m[2] !== undefined }));
}

/** The footer's links as their addresses, in order. */
function footerHrefs(html: string): string[] {
  const row = /<nav class="site-foot-links"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
  return [...row.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
}

/** The header element alone (so a link in the page's main is not counted). */
function headerOf(html: string): string {
  return /<header class="site-nav"[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
}

function count(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

const EXPECTED_FOOTER = ["/", "/guide", "/learn", "/gallery", "/convert", "/forum", "/send", "/blog", "/sponsors", GITHUB];

// ---- unit -----------------------------------------------------------------------

await check("fillSiteChrome leaves text without markers as it is", () => {
  const plain = "<!doctype html><p>nothing to fill here</p>";
  assert.equal(fillSiteChrome(plain), plain);
});

await check("fillSiteChrome fills all three markers", () => {
  const out = fillSiteChrome("<!-- site:theme --><!-- site:nav guide --><!-- /site:nav --><!-- site:foot -->");
  assert.ok(out.includes("<script>"), "the theme script");
  assert.ok(out.includes('<header class="site-nav"'), "the header");
  assert.ok(out.includes('<nav class="site-foot-links"'), "the footer's links");
  assert.ok(!/<!--\s*\/?site:/.test(out), "no marker left");
});

await check("the nav for guide marks only the Guide link, in the row of links and in the phone menu", () => {
  const header = headerOf(fillSiteChrome("<!-- site:nav guide --><!-- /site:nav -->"));
  assert.equal(count(header, /aria-current="page"/g), 2, "one in the row, one in the menu");
  assert.equal(count(header, /<a href="\/guide" aria-current="page">Guide<\/a>/g), 2, "both are the Guide link");
  assert.ok(!/href="\/learn" aria-current/.test(header), "Tutorials is not marked");
  assert.ok(header.includes('<nav class="site-menu-list" aria-label="Rodeo"><a href="/guide" aria-current="page">Guide</a>'), "the menu marks it too");
});

await check("an unknown section marks no link", () => {
  const header = headerOf(fillSiteChrome("<!-- site:nav nope --><!-- /site:nav -->"));
  assert.equal(count(header, /aria-current/g), 0);
});

await check("a page's own slot lands in the header's end, before the theme switch", () => {
  const header = headerOf(fillSiteChrome("<!-- site:nav gallery --><span class=\"slot-probe\">x</span><!-- /site:nav -->"));
  const end = header.indexOf('class="site-end"');
  const probe = header.indexOf("slot-probe");
  const theme = header.indexOf('id="theme"');
  assert.ok(end >= 0 && probe > end, "the slot is inside the end");
  assert.ok(probe < theme, "and before the theme switch");
});

await check("the header has exactly the six links of SITE_LINKS, in order, with their labels", () => {
  const links = headerLinks(siteHeaderHtml(null));
  assert.deepEqual(
    links.map((l) => [l.href, l.label]),
    SITE_LINKS.map((l) => [l.href, l.label]),
  );
  assert.equal(links.length, 6);
});

await check("the header's logo goes to the front page, and it has the theme switch, the skip link and Open Rodeo", () => {
  const header = siteHeaderHtml(null);
  assert.ok(header.includes('<a class="site-logo" href="/"'), "the logo");
  assert.ok(header.includes('id="theme"'), "the theme switch");
  assert.ok(header.includes('<a class="site-skip" href="#main">'), "the skip link to #main");
  assert.ok(header.includes(`<a class="site-btn" data-app href="${APP_HREF}">Open Rodeo</a>`), "Open Rodeo, with the editor's address");
});

await check("the footer row has the front page, the six sections and GitHub, in order", () => {
  assert.deepEqual(footerHrefs(siteFooterLinksHtml()), EXPECTED_FOOTER);
});

await check("the theme script is an inline script that names rodeo.site.theme", () => {
  const script = siteThemeScript();
  assert.ok(script.startsWith("<script>") && script.endsWith("</script>"), "an inline script");
  assert.ok(!script.includes("src="), "no file");
  assert.ok(script.includes("rodeo.site.theme"), "the site's theme key");
  assert.ok(!script.includes("openvwx.theme"), "not the old key");
});

// ---- the templates ----------------------------------------------------------------

for (const [file, section] of Object.entries(SECTIONS)) {
  const raw = readFileSync(join(WEB, file), "utf8");
  const filled = fillSiteChrome(raw);

  await check(`${file}: each of its three markers once, and its nav names the ${section} section`, () => {
    assert.equal(count(raw, /<!-- site:theme -->/g), 1, "theme");
    assert.equal(count(raw, /<!-- site:foot -->/g), 1, "foot");
    assert.equal(count(raw, /<!-- site:nav [a-z]+ -->/g), 1, "nav opening");
    assert.equal(count(raw, /<!-- \/site:nav -->/g), 1, "nav closing");
    assert.ok(raw.includes(`<!-- site:nav ${section} -->`), `the nav marker says ${section}`);
  });

  await check(`${file}: the filled page has the header, the footer and an element with id="main"`, () => {
    assert.ok(/<[a-z][a-z0-9]*\b[^>]*\bid="main"/.test(filled), "id=main");
    assert.equal(count(filled, /<header class="site-nav"/g), 1, "one header");
    assert.equal(count(filled, /<nav class="site-foot-links"/g), 1, "one footer row");
    const current = headerLinks(filled).filter((l) => l.current);
    assert.deepEqual(
      current.map((l) => l.href),
      [`/${section}`],
      "the link marked current is the page's own section",
    );
  });

  await check(`${file}: no marker text is left after filling, and no old header or footer`, () => {
    assert.ok(!/<!--\s*\/?site:/.test(filled), "no marker");
    for (const old of ['class="g-top"', 'class="cv-top"', 'class="f-foot"']) {
      assert.ok(!raw.includes(old), `${old} is gone from the source`);
    }
  });

  await check(`${file}: it does not mention openvwx.theme any more`, () => {
    assert.ok(!raw.includes("openvwx.theme") && !filled.includes("openvwx.theme"));
  });
}

await check("web/landing.html's header links are the six of SITE_LINKS, in the same order", () => {
  const landing = readFileSync(join(WEB, "landing.html"), "utf8");
  const nav = /<nav class="nav-links"[^>]*>([\s\S]*?)<\/nav>/.exec(landing)?.[1] ?? "";
  assert.ok(nav.length > 0, "the nav.nav-links element");
  const links = [...nav.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(links, SITE_LINKS.map((l) => [l.href, l.label]));
});

// ---- the server ---------------------------------------------------------------------

/** The pages a visitor opens, with the section each one's header marks. */
const PAGES: [string, SiteSection][] = [
  ["/guide", "guide"],
  ["/guide/drawing", "guide"],
  ["/learn", "learn"],
  ["/gallery", "gallery"],
  ["/convert", "convert"],
  ["/convert/dwg-to-pdf", "convert"],
  ["/viewer", "convert"],
  ["/forum", "forum"],
];

interface Got {
  readonly status: number;
  readonly location: string | null;
  readonly body: string;
}

/** One GET to a loopback port with the given Host header, not following redirects. */
function get(port: number, host: string, path: string): Promise<Got> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { host } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, location: typeof res.headers.location === "string" ? res.headers.location : null, body: Buffer.concat(chunks).toString("utf8") }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

/** Starts the server with `env` and waits until it listens. */
async function start(env: NodeJS.ProcessEnv): Promise<{ child: ChildProcess; log: () => string }> {
  let log = "";
  const child = spawn(process.execPath, ["src/index.ts"], { cwd: SERVER, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  for (let i = 0; i < 150 && !log.includes("listening"); i++) await new Promise((r) => setTimeout(r, 100));
  if (!log.includes("listening")) throw new Error(`the server did not start:\n${log}`);
  return { child, log: () => log };
}

/**
 * One real server run. `appUrl` null: the site is on localhost with no editor address of its own, so the
 * editor's link is the site's own address. Otherwise the site is rodeo.test and the editor app.rodeo.test.
 */
async function serverRun(label: string, port: number, appUrl: string | null): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "rodeo-site-chrome-"));
  const webDist = join(root, "web");
  mkdirSync(webDist);
  for (const file of Object.keys(SECTIONS)) writeFileSync(join(webDist, file), fillSiteChrome(readFileSync(join(WEB, file), "utf8")));
  // the landing page and the editor's page go as they are (the build copies them)
  writeFileSync(join(webDist, "landing.html"), readFileSync(join(WEB, "landing.html"), "utf8"));
  writeFileSync(join(webDist, "index.html"), readFileSync(join(WEB, "index.html"), "utf8"));

  const host = appUrl === null ? `localhost:${port}` : `rodeo.test:${port}`;
  const publicUrl = `http://${host}`;
  const origin = appUrl ?? publicUrl;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(port),
    DATA_DIR: join(root, "data"),
    PUBLIC_URL: publicUrl,
    WEB_DIST: webDist,
  };
  delete env.WEB_DEV_URL;
  delete env.APP_URL;
  if (appUrl !== null) env.APP_URL = appUrl;

  const { child } = await start(env);
  try {
    for (const [path, section] of PAGES) {
      await check(`${label}: GET ${path} is 200, marks ${section} in the header, has the footer and Open Rodeo to ${origin}/`, async () => {
        const r = await get(port, host, path);
        assert.equal(r.status, 200, `status ${r.status}`);
        const header = headerOf(r.body);
        assert.ok(header.includes('class="site-nav"'), "the header");
        const current = headerLinks(header).filter((l) => l.current);
        assert.deepEqual(current.map((l) => l.href), [`/${section}`], "the marked link");
        assert.equal(count(header, /aria-current="page"/g), 2, "in the row and in the menu");
        assert.deepEqual(footerHrefs(r.body), EXPECTED_FOOTER, "the footer's links");
        assert.ok(r.body.includes(`<a class="site-btn" data-app href="${origin}/">Open Rodeo</a>`), "Open Rodeo");
        assert.equal(count(r.body, new RegExp(`data-app href="${origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/"`, "g")), 2, "the editor's link, in the row and the menu");
        assert.ok(!r.body.includes('href="https://app.rodeo.build/"'), "never rodeo.build's editor address");
        assert.ok(!/<!--\s*\/?site:/.test(r.body), "no marker sent");
      });
    }

    await check(`${label}: every header and footer link answers 200 on the site`, async () => {
      const addresses = [...new Set([...SITE_LINKS.map((l) => l.href), "/", GITHUB])].filter((a) => a.startsWith("/"));
      for (const path of addresses) {
        const r = await get(port, host, path);
        assert.equal(r.status, 200, `${path} answered ${r.status}${r.location ? ` to ${r.location}` : ""}`);
      }
    });
  } finally {
    child.kill();
    rmSync(root, { recursive: true, force: true });
  }
}

const base = 16000 + Math.floor(Math.random() * 400);
try {
  await serverRun("no APP_URL", base, null);
  await serverRun("with APP_URL", base + 1, "http://app.rodeo.test:" + (base + 1));
} catch (e) {
  failures++;
  console.log(`FAIL the server run\n     ${e instanceof Error ? e.message : String(e)}`);
}

console.log(failures === 0 ? "site chrome checks passed" : `${failures} site chrome check(s) failed`);
if (failures > 0) process.exitCode = 1;
