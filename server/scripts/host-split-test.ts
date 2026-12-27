// Tests for one deployment on two addresses (src/http.ts hostSplit, src/static.ts, src/auth.ts):
// node scripts/host-split-test.ts
// The decision table (hostSplitAction) is checked directly. Two real servers on loopback ports
// then answer requests sent with an explicit Host header: one with APP_URL (the site at
// rodeo.test, the editor at app.rodeo.test) and one without, which must behave as it always has.
// Config checks start child processes (a bad APP_URL stops the server at start-up).

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillSiteChrome } from "../../web/src/site/chrome.ts";

// Child mode: the config checks import config.ts and print it (or fail to start, with the reason).
if (process.argv[2] === "--print-config") {
  const { config } = await import("../src/config.ts");
  console.log(JSON.stringify({ appUrl: config.appUrl, cookieDomain: config.cookieDomain }));
  process.exit(0);
}

const PORT_A = 18600 + Math.floor(Math.random() * 300);
const PORT_B = PORT_A + 1;
const SITE = `rodeo.test:${PORT_A}`;
const APP = `app.rodeo.test:${PORT_A}`;
const root = mkdtempSync(join(tmpdir(), "rodeo-host-split-"));
const webDist = join(root, "web");
const SESSION = "ovx_session";

// The test process imports the decision function, so its environment matches server A.
process.env.DATA_DIR = join(root, "unit");
process.env.PUBLIC_URL = `http://${SITE}`;
process.env.APP_URL = `http://${APP}`;
process.env.NODE_ENV = "development";

const { hostSplitAction } = await import("../src/http.ts");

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

interface Reply {
  readonly status: number;
  readonly location: string | null;
  readonly setCookie: string[];
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** The environment for a child process: this process's, without the split settings, with `extra` over it (undefined drops a key). */
function childEnv(extra: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.APP_URL;
  delete env.PUBLIC_URL;
  delete env.PORT;
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

/** One request to a loopback port, sent with the given Host header and no redirect following. */
function send(port: number, method: string, path: string, host: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        const setCookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
        resolve({ status: res.statusCode ?? 0, location, setCookie, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** Resolves once `check` is true, polling for up to about 10 seconds; throws naming `what` otherwise. */
async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${what} did not appear`);
}

/** Starts the server with `env`, and resolves once it listens. Its output is kept for failure messages. */
async function start(port: number, env: Record<string, string | undefined>): Promise<{ child: ChildProcess; log: () => string }> {
  let log = "";
  const child = spawn(process.execPath, ["src/index.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: childEnv({ ...env, PORT: String(port) }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  for (let i = 0; i < 150 && !log.includes("listening"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(log.includes("listening"), `the server did not start:\n${log}`);
  return { child, log: () => log };
}

/** Runs a child copy of this file in config mode, with `env`; resolves with its exit code and output. */
function printConfig(env: Record<string, string | undefined>): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [import.meta.filename, "--print-config"], {
      cwd: join(import.meta.dirname, ".."),
      env: childEnv(env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (err += d.toString()));
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

// Small files for the built editor: the editor's page, the landing page, and the files named in the checks.
mkdirSync(webDist, { recursive: true });
writeFileSync(join(webDist, "index.html"), "<!doctype html><html><head><title>Rodeo editor</title></head><body><p>EDITOR-PAGE</p></body></html>");
writeFileSync(join(webDist, "landing.html"), "<!doctype html><html><head><title>Rodeo landing</title></head><body><p>LANDING-PAGE</p></body></html>");
writeFileSync(join(webDist, "sw.js"), "// sw\n");
writeFileSync(join(webDist, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
writeFileSync(join(webDist, "signed-in.html"), "<!doctype html><html><head></head><body>SIGNED-IN</body></html>");
// the forum's template: the site answers /forum with it (the server fills its head and main blocks)
writeFileSync(join(webDist, "forum.html"), fillSiteChrome(readFileSync(join(import.meta.dirname, "../../web/forum.html"), "utf8")));

const deps = {
  appUrl: `http://${APP}`,
  appHost: `app.rodeo.test`,
  publicUrl: `http://${SITE}`,
  languagePrefixes: ["", "/de", "/pt-br"],
  isFile: (p: string) => p === "/icon.svg" || p === "/sw.js",
};
const next = { kind: "next" } as const;
const to = (status: 301 | 302, location: string) => ({ kind: "redirect", status, location }) as const;

let a: { child: ChildProcess; log: () => string } | null = null;
let b: { child: ChildProcess; log: () => string } | null = null;

try {
  await check("the decision table: the site's pages, the landing page and the editor's links", () => {
    const site = (path: string, search = "", method = "GET") => hostSplitAction({ method, host: "rodeo.test", path, search }, deps);
    assert.deepEqual(site("/"), next);
    assert.deepEqual(site("/", "?utm_source=x&utm_medium=y&ref=z"), next);
    assert.deepEqual(site("/", "?", "GET"), next);
    assert.deepEqual(site("/", "?share=abc"), to(302, `http://${APP}/?share=abc`));
    assert.deepEqual(site("/", "?utm_source=x&share=abc"), to(302, `http://${APP}/?utm_source=x&share=abc`));
    assert.deepEqual(site("/", "?signin=failed"), to(302, `http://${APP}/?signin=failed`));
    assert.deepEqual(site("/some/editor/path"), to(302, `http://${APP}/some/editor/path`));
    assert.deepEqual(site("/drawing", "?x=1"), to(302, `http://${APP}/drawing?x=1`));
    assert.deepEqual(site("/icon.svg"), next);
    assert.deepEqual(site("/sw.js"), next);
    assert.deepEqual(site("/og/rodeo.png"), next, "a file with an extension");
    assert.deepEqual(site("/landing.html"), to(301, "/"));
    assert.deepEqual(site("/landing.html", "?utm_source=x"), to(301, "/?utm_source=x"));
    assert.deepEqual(site("/convert"), next);
    assert.deepEqual(site("/convert/dwg-to-pdf"), next);
    assert.deepEqual(site("/de/convert/dwg-to-pdf"), next);
    assert.deepEqual(site("/pt-br/viewer/rvt"), next);
    assert.deepEqual(site("/guide"), next);
    assert.deepEqual(site("/guide/files"), next);
    assert.deepEqual(site("/gallery/abc"), next);
    assert.deepEqual(site("/privacy"), next);
    assert.deepEqual(site("/sponsors"), next);
    assert.deepEqual(site("/sitemap.xml"), next);
    assert.deepEqual(site("/sitemap-convert.xml"), next);
    assert.deepEqual(site("/llms.txt"), next);
    assert.deepEqual(site("/api/config"), next);
    assert.deepEqual(site("/mcp"), next);
    assert.deepEqual(site("/oauth/consent"), next);
    assert.deepEqual(site("/.well-known/oauth-protected-resource"), next);
    assert.deepEqual(site("/assets/index-abc.js"), next);
    assert.deepEqual(site("/admin"), next);
    assert.deepEqual(site("/admin/"), next);
    assert.deepEqual(site("/some/editor/path", "", "POST"), next, "a write continues");
    assert.deepEqual(site("/", "?share=abc", "POST"), next, "a write continues");
    assert.deepEqual(site("/api/config", "", "HEAD"), next);
  });

  await check("the decision table: the app's host sends the site's pages to the site and serves the rest", () => {
    const app = (path: string, search = "", method = "GET") => hostSplitAction({ method, host: "app.rodeo.test", path, search }, deps);
    assert.deepEqual(app("/"), next);
    assert.deepEqual(app("/", "?share=abc"), next);
    assert.deepEqual(app("/some/editor/path"), next);
    assert.deepEqual(app("/convert/dwg-to-pdf", "?x=1"), to(301, `http://${SITE}/convert/dwg-to-pdf?x=1`));
    assert.deepEqual(app("/convert"), to(301, `http://${SITE}/convert`));
    assert.deepEqual(app("/de/viewer/rvt"), to(301, `http://${SITE}/de/viewer/rvt`));
    assert.deepEqual(app("/gallery"), to(301, `http://${SITE}/gallery`));
    assert.deepEqual(app("/gallery/abc"), to(301, `http://${SITE}/gallery/abc`));
    // the privacy page is the site's: the editor's links to it, and the app stores', land on one address
    assert.deepEqual(app("/privacy"), to(301, `http://${SITE}/privacy`));
    assert.deepEqual(app("/sponsors"), to(301, `http://${SITE}/sponsors`));
    assert.deepEqual(app("/guide", "", "HEAD"), to(301, `http://${SITE}/guide`));
    assert.deepEqual(app("/sitemap.xml"), to(301, `http://${SITE}/sitemap.xml`));
    assert.deepEqual(app("/sitemap-guide.xml"), to(301, `http://${SITE}/sitemap-guide.xml`));
    assert.deepEqual(app("/llms.txt"), to(301, `http://${SITE}/llms.txt`));
    assert.deepEqual(app("/landing.html"), to(301, `http://${SITE}/landing.html`));
    assert.deepEqual(app("/api/config"), next);
    assert.deepEqual(app("/convert/dwg-to-pdf", "", "POST"), next);
    assert.deepEqual(app("/icon.svg"), next);
    assert.deepEqual(app("/admin"), next);
  });

  await check("the decision table: the forum is the site's: its pages, topics and pictures", () => {
    const site = (path: string) => hostSplitAction({ method: "GET", host: "rodeo.test", path, search: "" }, deps);
    const app = (path: string, search = "") => hostSplitAction({ method: "GET", host: "app.rodeo.test", path, search }, deps);
    for (const path of ["/forum", "/forum/t/1/x", "/forum/img/a.png"]) {
      assert.deepEqual(site(path), next, `the site answers ${path}`);
      assert.deepEqual(app(path), to(301, `http://${SITE}${path}`), `the app sends ${path} to the site`);
    }
    assert.deepEqual(app("/forum/t/1/x", "?page=2"), to(301, `http://${SITE}/forum/t/1/x?page=2`));
    assert.deepEqual(app("/forum/t/1/x", "?share=abc"), to(301, `http://${SITE}/forum/t/1/x?share=abc`), "a share link on the forum goes to the site, not the editor");
  });

  await check("the decision table: host names compare in lower case, and with no APP_URL nothing is split", () => {
    assert.deepEqual(hostSplitAction({ method: "GET", host: "APP.rodeo.test", path: "/gallery", search: "" }, deps), to(301, `http://${SITE}/gallery`));
    const off = { ...deps, appUrl: null, appHost: null };
    assert.deepEqual(hostSplitAction({ method: "GET", host: "rodeo.test", path: "/some/path", search: "?share=abc" }, off), next);
    assert.deepEqual(hostSplitAction({ method: "GET", host: "app.rodeo.test", path: "/gallery", search: "" }, off), next);
  });

  await check("config: a subdomain APP_URL gives the site's cookie domain; a non-subdomain one stops the start-up", async () => {
    const good = await printConfig({ PUBLIC_URL: `http://${SITE}`, APP_URL: `http://${APP}/`, DATA_DIR: join(root, "cfg1") });
    assert.equal(good.code, 0, good.err);
    assert.deepEqual(JSON.parse(good.out), { appUrl: `http://${APP}`, cookieDomain: "rodeo.test" });
    const bad = await printConfig({ PUBLIC_URL: "https://rodeo.build", APP_URL: "https://app.example.org", DATA_DIR: join(root, "cfg2") });
    assert.notEqual(bad.code, 0);
    assert.match(bad.err, /APP_URL must be a subdomain of PUBLIC_URL's host, so the sign-in cookie reaches both/);
    const path = await printConfig({ PUBLIC_URL: "https://rodeo.build", APP_URL: "https://rodeo.build/app", DATA_DIR: join(root, "cfg3") });
    assert.notEqual(path.code, 0);
    assert.match(path.err, /APP_URL must be an http or https address with no path/);
  });

  await check("config: a localhost site gets no cookie domain, and nothing throws", async () => {
    const local = await printConfig({ PUBLIC_URL: "http://localhost:8080", APP_URL: "http://app.localhost:8080", DATA_DIR: join(root, "cfg4") });
    assert.equal(local.code, 0, local.err);
    assert.deepEqual(JSON.parse(local.out), { appUrl: "http://app.localhost:8080", cookieDomain: null });
    const none = await printConfig({ PUBLIC_URL: "https://rodeo.build", APP_URL: undefined, DATA_DIR: join(root, "cfg5") });
    assert.deepEqual(JSON.parse(none.out), { appUrl: null, cookieDomain: null });
  });

  // ---- server A: APP_URL set
  a = await start(PORT_A, {
    NODE_ENV: "development",
    DATA_DIR: join(root, "a"),
    PUBLIC_URL: `http://${SITE}`,
    APP_URL: `http://${APP}`,
    WEB_DIST: webDist,
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-secret",
  });
  const pa = PORT_A;

  await check("site /: the landing page, with its marker, the app's address and no editor", async () => {
    const r = await send(pa, "GET", "/", SITE);
    assert.equal(r.status, 200);
    assert.ok(r.body.includes("LANDING-PAGE"));
    assert.ok(!r.body.includes("EDITOR-PAGE"));
    assert.ok(r.body.includes(`<meta name="rodeo-app" content="http://${APP}">`));
    assert.ok(r.body.includes(`<link rel="canonical" href="http://${SITE}/">`));
    assert.ok(r.body.includes("<title>Rodeo: free CAD that opens Vectorworks, DWG and Revit files</title>"));
  });

  await check("site /: the landing page's headers keep it out of the editor's offline copy", async () => {
    const r = await send(pa, "GET", "/", SITE);
    assert.equal(r.status, 200);
    assert.equal(r.headers["x-openvwx-page"], "landing");
    // it is a web page: sent as text/plain a browser shows its source
    assert.match(String(r.headers["content-type"]), /^text\/html/);
    assert.equal(r.headers["cache-control"], "no-cache");
    assert.equal(r.headers["content-security-policy"], "frame-ancestors 'self'");
    assert.equal(r.headers["x-frame-options"], "SAMEORIGIN");
    assert.equal(r.headers["referrer-policy"], "strict-origin-when-cross-origin");
  });

  await check("site /?utm_source=x: still the landing page", async () => {
    const r = await send(pa, "GET", "/?utm_source=x", SITE);
    assert.equal(r.status, 200);
    assert.ok(r.body.includes("LANDING-PAGE"));
  });

  await check("site /?share=abc: 302 to the app with the query kept", async () => {
    const r = await send(pa, "GET", "/?share=abc", SITE);
    assert.equal(r.status, 302);
    assert.equal(r.location, `http://${APP}/?share=abc`);
  });

  await check("site /?signin=failed: 302 to the app", async () => {
    const r = await send(pa, "GET", "/?signin=failed", SITE);
    assert.equal(r.status, 302);
    assert.equal(r.location, `http://${APP}/?signin=failed`);
  });

  await check("site /some/editor/path: 302 to the app", async () => {
    const r = await send(pa, "GET", "/some/editor/path", SITE);
    assert.equal(r.status, 302);
    assert.equal(r.location, `http://${APP}/some/editor/path`);
  });

  await check("site /icon.svg and /sw.js: served", async () => {
    assert.equal((await send(pa, "GET", "/icon.svg", SITE)).status, 200);
    assert.equal((await send(pa, "GET", "/sw.js", SITE)).status, 200);
  });

  await check("site /landing.html: 301 to /", async () => {
    const r = await send(pa, "GET", "/landing.html", SITE);
    assert.equal(r.status, 301);
    assert.equal(r.location, "/");
  });

  await check("site /convert and /guide: not sent to the app", async () => {
    for (const path of ["/convert", "/guide"]) {
      const r = await send(pa, "GET", path, SITE);
      assert.ok(r.status !== 301 && r.status !== 302, `${path} answered ${r.status}`);
      assert.ok(!(r.location ?? "").includes(APP), `${path} went to the app`);
    }
  });

  await check("site /forum: the forum's page, with the forum's headers, not the editor", async () => {
    const r = await send(pa, "GET", "/forum", SITE);
    assert.equal(r.status, 200);
    assert.equal(r.headers["x-openvwx-page"], "forum");
    assert.ok(r.body.includes('id="nav"'), "the forum's header");
    assert.ok(!r.body.includes("EDITOR-PAGE") && !r.body.includes("LANDING-PAGE"));
  });

  await check("site /forum/t/1/x and /forum/img/a.png: answered by the site, not sent to the app", async () => {
    const topic = await send(pa, "GET", "/forum/t/1/x", SITE);
    assert.equal(topic.status, 404, "no topic 1 in this folder: the forum's own not-found page");
    assert.equal(topic.headers["x-openvwx-page"], "forum");
    assert.ok(topic.body.includes("That page isn&#39;t here"), "the forum's not-found page (its apostrophe is escaped)");
    const picture = await send(pa, "GET", "/forum/img/a.png", SITE);
    assert.equal(picture.status, 404);
    for (const r of [topic, picture]) assert.ok(!(r.location ?? "").includes(APP), "went to the app");
  });

  await check("app /forum, /forum/t/1/x and /forum/img/a.png: 301 to the site", async () => {
    for (const path of ["/forum", "/forum/t/1/x", "/forum/img/a.png"]) {
      const r = await send(pa, "GET", path, APP);
      assert.equal(r.status, 301, path);
      assert.equal(r.location, `http://${SITE}${path}`, path);
    }
  });

  await check("site /api/config: JSON from the API", async () => {
    const r = await send(pa, "GET", "/api/config", SITE);
    assert.equal(r.status, 200);
    assert.doesNotThrow(() => JSON.parse(r.body));
  });

  await check("app /: the editor, with its own address and no rodeo-app tag", async () => {
    const r = await send(pa, "GET", "/", APP);
    assert.equal(r.status, 200);
    assert.ok(r.body.includes("EDITOR-PAGE"));
    assert.ok(!r.body.includes("LANDING-PAGE"));
    assert.ok(!r.body.includes("rodeo-app"));
    assert.ok(r.body.includes(`<link rel="canonical" href="http://${APP}/">`), "canonical on the app");
    assert.ok(r.body.includes(`<meta property="og:url" content="http://${APP}/">`));
    assert.ok(!r.body.includes("application/ld+json"), "no JSON-LD on the app");
  });

  await check("app /convert/dwg-to-pdf?x=1: 301 to the site with the query kept", async () => {
    const r = await send(pa, "GET", "/convert/dwg-to-pdf?x=1", APP);
    assert.equal(r.status, 301);
    assert.equal(r.location, `http://${SITE}/convert/dwg-to-pdf?x=1`);
  });

  await check("app /gallery: 301 to the site", async () => {
    const r = await send(pa, "GET", "/gallery", APP);
    assert.equal(r.status, 301);
    assert.equal(r.location, `http://${SITE}/gallery`);
  });

  await check("app /api/config: JSON from the API", async () => {
    const r = await send(pa, "GET", "/api/config", APP);
    assert.equal(r.status, 200);
    assert.doesNotThrow(() => JSON.parse(r.body));
  });

  await check("an old session cookie on the site is sent again for the domain, and marked", async () => {
    const r = await send(pa, "GET", "/", SITE, { cookie: `${SESSION}=abc` });
    const session = r.setCookie.find((c) => c.startsWith(`${SESSION}=abc`));
    assert.ok(session, `no session cookie in ${JSON.stringify(r.setCookie)}`);
    assert.match(session!, /Domain=rodeo\.test/);
    assert.match(session!, /HttpOnly/);
    assert.match(session!, /SameSite=Lax/i);
    const wide = r.setCookie.find((c) => c.startsWith("ovx_wide=1"));
    assert.ok(wide, "ovx_wide is set");
    assert.match(wide!, /Domain=rodeo\.test/);
    assert.match(wide!, /Max-Age=31536000/);
    // an answer carrying someone's session is theirs alone: no cache may keep it
    assert.equal(r.headers["cache-control"], "private, no-store");
  });

  await check("the cookie is sent again only on the root and the settings hand-over page, never on a file a cache may keep", async () => {
    for (const path of ["/icon.svg", "/sw.js", "/api/config", "/convert"]) {
      const r = await send(pa, "GET", path, SITE, { cookie: `${SESSION}=abc` });
      assert.equal(r.setCookie.filter((c) => c.startsWith(`${SESSION}=`)).length, 0, `${path} set ${JSON.stringify(r.setCookie)}`);
    }
    const shared = await send(pa, "GET", "/?share=abc", SITE, { cookie: `${SESSION}=abc` });
    assert.equal(shared.status, 302);
    assert.ok(shared.setCookie.some((c) => c.startsWith(`${SESSION}=abc`)), "an editor link on the site carries the session over as it redirects");
    assert.equal(shared.headers["cache-control"], "private, no-store");
  });

  await check("with the marker cookie already sent, no session cookie is set again", async () => {
    const r = await send(pa, "GET", "/", SITE, { cookie: `${SESSION}=abc; ovx_wide=1` });
    assert.equal(r.setCookie.length, 0, JSON.stringify(r.setCookie));
  });

  await check("the app's own requests do not re-send the cookie", async () => {
    const r = await send(pa, "GET", "/", APP, { cookie: `${SESSION}=abc` });
    assert.equal(r.setCookie.length, 0);
  });

  await check("the landing page's JSON-LD names the app as installUrl; the editor's has none", async () => {
    const landing = await send(pa, "GET", "/", SITE);
    const data = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(landing.body)?.[1] ?? "";
    const graph = (JSON.parse(data) as { "@graph": { "@type": string; url?: string; installUrl?: string }[] })["@graph"];
    const app = graph.find((g) => g["@type"] === "SoftwareApplication");
    assert.equal(app?.installUrl, `http://${APP}`);
    assert.equal(app?.url, `http://${SITE}/`, "the url stays the site's home");
    const editor = await send(pa, "GET", "/", APP);
    assert.ok(!editor.body.includes("installUrl"));
  });

  await check("email sign-in from the app: the link goes to the site, and the session reaches the app", async () => {
    const asked = await send(pa, "POST", "/api/auth/email", APP, {
      "X-Requested-With": "openvwx",
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(JSON.stringify({ email: "reader@example.com" }))),
    }, JSON.stringify({ email: "reader@example.com" }));
    assert.equal(asked.status, 200, asked.body);
    await waitFor(() => a!.log().includes("callback?token="), "the sign-in email");
    const link = /https?:\/\/[^\s]+\/api\/auth\/email\/callback\?token=[^\s]+/.exec(a!.log())?.[0] ?? "";
    assert.ok(link.startsWith(`http://${SITE}/api/auth/email/callback`), `the link is ${link}`);
    const path = link.slice(`http://${SITE}`.length);
    const back = await send(pa, "GET", path, SITE);
    assert.equal(back.status, 302);
    assert.equal(back.location, `http://${APP}/?signed-in=1`, "the sign-in ends on the app");
    // the session for the domain; the host-only one an earlier sign-in left is expired alongside it
    const session = back.setCookie.find((c) => c.startsWith(`${SESSION}=`) && /Domain=rodeo\.test/.test(c));
    assert.ok(session, `the session cookie ${JSON.stringify(back.setCookie)}`);
    assert.ok(back.setCookie.some((c) => c.startsWith(`${SESSION}=;`) && !/Domain=/.test(c)), "the host-only session is expired");
    const cookie = session!.split(";")[0];
    const me = await send(pa, "GET", "/api/me", APP, { cookie });
    assert.equal(me.status, 200, me.body);
    assert.equal((JSON.parse(me.body) as { user: { email: string } }).user?.email, "reader@example.com", "the app sees the signed-in account");
  });

  await check("a sign-in begun on one of the site's own pages ends back on it, not on the app", async () => {
    for (const [from, to] of [
      ["/gallery/abc/a-house", "/gallery/abc/a-house?signed-in=1"],
      ["/forum/t/1/x", "/forum/t/1/x?signed-in=1"],
      ["/oauth/authorize?client_id=x", "/oauth/authorize?client_id=x&signed-in=1"],
      ["/admin", "/admin?signed-in=1"],
    ] as const) {
      const email = `site${Math.random().toString(36).slice(2, 8)}@example.com`;
      const body = JSON.stringify({ email, redirect: from });
      const asked = await send(pa, "POST", "/api/auth/email", SITE, { "X-Requested-With": "openvwx", "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) }, body);
      assert.equal(asked.status, 200, asked.body);
      const seen = (): string[] => a!.log().match(/https?:\/\/[^\s]+\/api\/auth\/email\/callback\?token=[^\s]+/g) ?? [];
      const had = seen().length;
      await waitFor(() => seen().length > had || a!.log().includes(email), "the sign-in email");
      await waitFor(() => seen().length > 0, "a sign-in link");
      const link = seen().at(-1) ?? "";
      const back = await send(pa, "GET", link.slice(`http://${SITE}`.length), SITE);
      assert.equal(back.status, 302);
      assert.equal(back.location, to, `a sign-in from ${from}`);
    }
  });

  await check("OAuth start on the app: the state cookie is for the domain, and the callback's failure ends on the app", async () => {
    const start = await send(pa, "GET", "/api/auth/oauth/google", APP);
    assert.equal(start.status, 302);
    assert.match(start.location ?? "", /^https:\/\/accounts\.google\.com\//);
    assert.match(start.location ?? "", new RegExp(`redirect_uri=${encodeURIComponent(`http://${SITE}/api/auth/oauth/google/callback`).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    const state = start.setCookie.find((c) => c.startsWith("ovx_oauth="));
    assert.ok(state && /Domain=rodeo\.test/.test(state) && /Path=\/api\/auth\/oauth/.test(state), `the state cookie ${state}`);
    const failed = await send(pa, "GET", "/api/auth/oauth/google/callback?error=access_denied", SITE, { cookie: "ovx_oauth=abc" });
    assert.equal(failed.status, 302);
    assert.equal(failed.location, `http://${APP}/?signin=failed`);
    const cleared = failed.setCookie.filter((c) => c.startsWith("ovx_oauth=;") || c.startsWith("ovx_oauth=; "));
    assert.ok(cleared.some((c) => !/Domain=/.test(c)), "the host-only state cookie is expired");
    assert.ok(cleared.some((c) => /Domain=rodeo\.test/.test(c)), "the domain state cookie is expired");
  });

  await check("sign-out on the site expires the session for the domain and for the host", async () => {
    const out = await send(pa, "POST", "/api/auth/logout", SITE, { "X-Requested-With": "openvwx", cookie: `${SESSION}=abc` });
    assert.equal(out.status, 204);
    const sess = out.setCookie.filter((c) => c.startsWith(`${SESSION}=;`));
    assert.ok(sess.some((c) => !/Domain=/.test(c)), "host-only expired");
    assert.ok(sess.some((c) => /Domain=rodeo\.test/.test(c)), "domain expired");
  });

  // ---- server B: no APP_URL, nothing changes
  b = await start(PORT_B, {
    NODE_ENV: "development",
    DATA_DIR: join(root, "b"),
    PUBLIC_URL: `http://rodeo.test:${PORT_B}`,
    APP_URL: "",
    WEB_DIST: webDist,
  });
  const pb = PORT_B;
  const siteB = `rodeo.test:${PORT_B}`;

  await check("no APP_URL: / is the editor, /?share=abc too, and nothing sets a cookie domain", async () => {
    const root1 = await send(pb, "GET", "/", siteB);
    assert.equal(root1.status, 200);
    assert.ok(root1.body.includes("EDITOR-PAGE"));
    assert.ok(!root1.body.includes("LANDING-PAGE"));
    assert.ok(!root1.body.includes("rodeo-app"));
    const share = await send(pb, "GET", "/?share=abc", siteB);
    assert.equal(share.status, 200);
    assert.ok(share.body.includes("EDITOR-PAGE"));
    const forum = await send(pb, "GET", "/forum", siteB);
    assert.equal(forum.status, 200);
    assert.equal(forum.headers["x-openvwx-page"], "forum");
    const deep = await send(pb, "GET", "/some/editor/path", siteB);
    assert.equal(deep.status, 200);
    const old = await send(pb, "GET", "/", siteB, { cookie: `${SESSION}=abc` });
    assert.equal(old.setCookie.length, 0, "no cookie is re-sent");
    assert.ok(![root1, share, forum, deep, old].some((r) => r.setCookie.some((c) => c.includes("Domain="))), "no Domain= anywhere");
  });

  console.log(failures === 0 ? "host split checks passed" : `${failures} host split check(s) failed`);
} finally {
  a?.child.kill();
  b?.child.kill();
  rmSync(root, { recursive: true, force: true });
}
if (failures > 0) process.exit(1);
