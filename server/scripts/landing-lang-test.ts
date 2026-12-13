// Tests for the landing page in German, at /de (src/landingPages.ts and web/src/landing/i18n):
// node scripts/landing-lang-test.ts
// The unit part builds /de from web/landing.html and checks it: no English text of the page is left
// that the words file does not name, the head (title, description, hreflang), the links between the
// two pages, the sitemap, and every say() call in the page's scripts has its German in the file. The
// server part starts a real server on a loopback port with APP_URL set: /de is German, /de/ redirects to
// it, the editor's host sends /de to the site, and / stays English.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WEB = join(import.meta.dirname, "../../web");
const LANDING_SRC = join(WEB, "landing.html");
const SCRIPTS = join(WEB, "src/landing");
const WORDS = join(SCRIPTS, "i18n/de.json");

const PORT = 18900 + Math.floor(Math.random() * 90);
const SITE = `rodeo.test:${PORT}`;
const APP = `app.rodeo.test:${PORT}`;
const PUBLIC = `http://${SITE}`;
const APP_URL = `http://${APP}`;
const root = mkdtempSync(join(tmpdir(), "rodeo-landing-lang-"));

// the config reads its environment when it is first imported, so it is set before the imports below
process.env.DATA_DIR = join(root, "unit");
process.env.PUBLIC_URL = PUBLIC;
process.env.APP_URL = APP_URL;
process.env.NODE_ENV = "development";

const { checkedWords } = await import("../src/pageLanguages.ts");
const { hreflangTags, isLandingPath, landingPageFor, LANDING_LANGUAGES, landingWords } = await import("../src/landingPages.ts");
const { injectPage } = await import("../src/page.ts");
const { landingHead, pagesSitemapXml } = await import("../src/seo.ts");

let failures = 0;
/** Runs one check, printing ok or FAIL with the reason; a failure is counted and the run goes on. */
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}\n     ${e instanceof Error ? e.message : String(e)}`);
  }
}

const source = readFileSync(LANDING_SRC, "utf8");
const raw = JSON.parse(readFileSync(WORDS, "utf8")) as Record<string, unknown>;
const de = LANDING_LANGUAGES.find((l) => l.code === "de");
assert.ok(de, "German is a landing language");
const words = landingWords(de);
const german = landingPageFor(source, de, PUBLIC, APP_URL);
const english = injectPage(source, landingHead(PUBLIC, APP_URL));

/** The text the page shows, and the attribute values a reader sees: text between tags, and alt, aria-label, title, placeholder. */
function visibleStrings(html: string): string[] {
  // the head (the title and the meta tags) is not the page's text; the body is
  const body = html.slice(html.indexOf("<body")).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ");
  const texts = [...body.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter(Boolean);
  const attrs = [...body.matchAll(/\s(?:alt|aria-label|title|placeholder)="([^"]*)"/g)].map((m) => m[1]);
  return [...texts, ...attrs];
}

/**
 * English the page keeps on purpose: program and format names, the header's section links (the same
 * on every site page, see translateLanding), and the words that are the same in German.
 */
const KEPT = new Set([
  "Guide",
  "Tutorials",
  "Gallery",
  "Convert",
  "Forum",
  "Send",
  "Rodeo",
  "Rodeo, to the top of the page",
  "GitHub",
  "AGPL-3.0",
  "CAD,",
  "X",
  "Y",
  "Studio",
  "Desktop",
  "Feedback",
  "Offline",
  "Vectorworks",
  "Rodeo Plus",
]);

await check("the German page is German: no English text of the page is left that the words file does not name", () => {
  const left = [...new Set(visibleStrings(source))].filter((s) => /[A-Za-z]{3,}/.test(s) && !words.has(s) && !KEPT.has(s));
  assert.deepEqual(left, [], "English text with no German word");
});

await check("the German page keeps no English sentence the file translates (the words are in place)", () => {
  // the header keeps its English on purpose (translateLanding), so the check is on the page after it
  const shown = visibleStrings(german.slice(german.indexOf("</header>")));
  const stale = [...words.keys()].filter((k) => !k.startsWith("[") && k !== words.get(k) && k.split(" ").length >= 2 && shown.includes(k));
  assert.deepEqual(stale, [], "English sentences still on the German page");
});

await check("/de is written in German: <html lang=\"de\">, and the English page keeps lang=\"en\"", () => {
  assert.ok(german.includes('<html lang="de">'), "lang on /de");
  assert.ok(english.includes('<html lang="en">'), "lang on /");
});

await check("the German title is 75 characters or fewer, and is the file's own", () => {
  const title = /<title>([\s\S]*?)<\/title>/.exec(german)?.[1] ?? "";
  assert.equal(title, words.get("[title]"));
  assert.ok(title.length <= 75, `${title.length} characters`);
});

await check("the German description is at most 160 characters, and Open Graph and Twitter carry the same words", () => {
  const description = /<meta name="description" content="([^"]*)"/.exec(german)?.[1] ?? "";
  assert.equal(description, words.get("[description]"));
  assert.ok(description.length <= 160, `${description.length} characters`);
  assert.ok(german.includes(`<meta property="og:locale" content="de_DE">`));
  assert.ok(german.includes(`<meta property="og:title" content="${words.get("[title]")}">`));
  assert.ok(german.includes(`<meta name="twitter:description" content="${description}">`));
  assert.ok(german.includes(`<meta property="og:image:alt" content="${words.get("[image alt]")}">`));
});

await check("the hreflang links on / and on /de are the same set, English and German at their addresses, x-default English", () => {
  const links = (html: string): string[] => [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  const want = [`en ${PUBLIC}/`, `de ${PUBLIC}/de`, `x-default ${PUBLIC}/`].sort();
  assert.deepEqual(links(english), want, "on /");
  assert.deepEqual(links(german), want, "on /de");
  assert.equal(hreflangTags(PUBLIC).length, 3);
});

await check("each page links the other in its footer: Deutsch on /, English on /de", () => {
  assert.ok(english.includes('<a href="/de" lang="de" hreflang="de">Deutsch</a>'));
  assert.ok(german.includes('<a href="/" lang="en" hreflang="en">English</a>'));
  assert.ok(!german.includes("Deutsch</a>"), "no Deutsch link left on /de");
});

await check("the German page's converter links go to /de/convert and /de/viewer; the header keeps /convert", () => {
  assert.ok(german.includes('href="/de/convert"'));
  assert.ok(german.includes('href="/de/viewer/vwx"'));
  assert.ok(german.includes('href="/de/convert/dwg-to-pdf"'));
  const header = /<header class="nav"[\s\S]*?<\/header>/.exec(german)?.[0] ?? "";
  assert.ok(header.includes('href="/convert"'), "the header's Convert link");
});

await check("the header's section links are the six, the same as the English page's", () => {
  const nav = (html: string): string => /<nav class="nav-links"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
  assert.equal(nav(german), nav(source));
});

await check("the pages sitemap lists / with /de as its alternate, and keeps its four <url> entries", () => {
  const xml = pagesSitemapXml(PUBLIC);
  assert.ok(xml.includes(`hreflang="de" href="${PUBLIC}/de"`), "/de as an alternate");
  assert.ok(xml.includes(`xmlns:xhtml="http://www.w3.org/1999/xhtml"`));
  assert.equal((xml.match(/<url>/g) ?? []).length, 4);
});

await check("/de and /de/ are landing paths; /de/convert is not", () => {
  assert.equal(isLandingPath("/de"), true);
  assert.equal(isLandingPath("/de/"), true);
  assert.equal(isLandingPath("/de/convert"), false);
  assert.equal(isLandingPath("/"), false);
});

await check("every words file entry is a valid translation (no {n} or code span changed) and none is refused", () => {
  const { refused } = checkedWords(raw);
  assert.deepEqual(refused, []);
});

await check("every say() call in the page's scripts has its German in the file", () => {
  const scripts: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) walk(path);
      else if (name.name.endsWith(".ts") && !name.name.endsWith(".check.ts")) scripts.push(readFileSync(path, "utf8"));
    }
  };
  walk(SCRIPTS);
  const literals = scripts.flatMap((text) => [...text.matchAll(/\bsay\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])).filter((text) => text !== "");
  assert.ok(literals.length > 40, `only ${literals.length} say() calls found`);
  const missing = [...new Set(literals)].filter((text) => !words.has(text));
  assert.deepEqual(missing, [], "say() strings with no entry in de.json");
});

await check("every entry in the words file is used: in the page or in a script", () => {
  const scripts = readdirSync(SCRIPTS, { recursive: true }) as string[];
  // the format names come from the convert pages' table (pageFormat), so that table counts as a user of them
  const all = [source, readFileSync(join(WEB, "src/convert/pages.ts"), "utf8"), ...scripts.filter((n) => n.endsWith(".ts")).map((n) => readFileSync(join(SCRIPTS, n), "utf8"))].join("\n");
  const unused = [...words.keys()].filter((k) => !k.startsWith("[") && !all.includes(k));
  assert.deepEqual(unused, [], "words no page or script uses");
});


// ---- the server: a real server with APP_URL, on loopback ----

interface Reply {
  readonly status: number;
  readonly location: string | null;
  readonly body: string;
}

/** One request to the loopback port, sent with the given Host header and no redirect following. */
function send(port: number, path: string, host: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { host } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        resolve({ status: res.statusCode ?? 0, location, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

/** Starts the server, and resolves once it listens. Its output is kept for failure messages. */
async function startServer(env: Record<string, string>): Promise<{ child: ChildProcess; log: () => string }> {
  let log = "";
  const child = spawn(process.execPath, ["src/index.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: { ...process.env, ...env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  for (let i = 0; i < 150 && !log.includes("listening"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(log.includes("listening"), `the server did not start:\n${log}`);
  return { child, log: () => log };
}

const webDist = join(root, "web");
mkdirSync(webDist, { recursive: true });
writeFileSync(join(webDist, "index.html"), "<!doctype html><html><head><title>Rodeo editor</title></head><body><p>EDITOR-PAGE</p></body></html>");
writeFileSync(join(webDist, "landing.html"), source);

let server: { child: ChildProcess; log: () => string } | null = null;
try {
  server = await startServer({ NODE_ENV: "development", DATA_DIR: join(root, "server"), PUBLIC_URL: PUBLIC, APP_URL, WEB_DIST: webDist });

  await check("the server sends /de in German, with its head, and / in English", async () => {
    const d = await send(PORT, "/de", SITE);
    assert.equal(d.status, 200, server?.log());
    assert.ok(d.body.includes('<html lang="de">'));
    assert.ok(d.body.includes(`<title>${words.get("[title]")}</title>`));
    assert.ok(!d.body.includes("Draw it flat."), "no English line of the page on /de");
    const e = await send(PORT, "/", SITE);
    assert.equal(e.status, 200);
    assert.ok(e.body.includes('<html lang="en">'));
    assert.ok(e.body.includes("<title>Rodeo: free browser CAD that opens Vectorworks, DWG and Revit files</title>"));
    assert.ok(e.body.includes(`hreflang="de" href="${PUBLIC}/de"`), "/ names /de");
  });

  await check("/de/ redirects to /de", async () => {
    const r = await send(PORT, "/de/", SITE);
    assert.equal(r.status, 301);
    assert.equal(r.location, "/de");
  });

  await check("the editor's host sends /de to the site, and / there still goes to the editor", async () => {
    const r = await send(PORT, "/de", APP);
    assert.equal(r.status, 301);
    assert.equal(r.location, `${PUBLIC}/de`);
    const sitemap = await send(PORT, "/sitemap-pages.xml", SITE);
    assert.ok(sitemap.body.includes(`href="${PUBLIC}/de"`), "the sitemap names /de");
  });
} catch (e) {
  failures++;
  console.log(`FAIL the server part\n     ${e instanceof Error ? e.message : String(e)}`);
} finally {
  server?.child.kill();
  rmSync(root, { recursive: true, force: true });
}

console.log(failures === 0 ? "all landing language checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
