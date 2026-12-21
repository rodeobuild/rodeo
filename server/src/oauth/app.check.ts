// Checks Rodeo's own app's sign-in over real HTTP, the way the phone, tablet and desktop apps use it:
// the built-in client and its two redirect addresses, the consent and sign-in pages' wording, the
// signin=email option, the codes and tokens for the API resource (scope account), a bearer token on
// /api (and not on /mcp, and not outside /api), the separation from a third-party app's MCP token,
// refresh, logout, suspension, the admin refusal, and CORS for the app's origins. Prints an ok line
// per check; exits 1 on any failure.
//
// Run: cd server && node src/oauth/app.check.ts

import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

// the data folder, the public address, the admin list, the sign-in providers and the CORS list are read
// when config.ts loads, so they are set first and the server modules load late
const dir = mkdtempSync(join(tmpdir(), "oauth-app-"));
process.env.DATA_DIR = dir;
process.env.PUBLIC_URL = "http://127.0.0.1";
process.env.NODE_ENV = "development";
process.env.ADMIN_EMAILS = "alice@example.com";
process.env.GOOGLE_CLIENT_ID = "check-google-id";
process.env.GOOGLE_CLIENT_SECRET = "check-google-secret";
process.env.CORS_ORIGINS = "http://localhost:5173";

const { database, get, openDatabase, run } = await import("../db.ts");
const { DAY, inMs, nowIso, sha256Hex } = await import("../util.ts");
const shared = await import("./shared.ts");
const tokens = await import("./tokens.ts");
const clients = await import("./clients.ts");
const oauth = await import("./index.ts");
const { onError, cors, csrf, noStore } = await import("../http.ts");
const { registerAccount } = await import("../account.ts");
const { registerAuth } = await import("../auth.ts");
const { registerAdminLog } = await import("../adminLog.ts");
const { registerCredit } = await import("../credit.ts");
const { registerFeedback } = await import("../feedback.ts");
const mcp = await import("../mcp/index.ts");
const store = await import("../mcp/store.ts");

const PUBLIC = "http://127.0.0.1";
const RESOURCE = "http://127.0.0.1/mcp";
const API = "http://127.0.0.1/api";
const APP = shared.APP_CLIENT_ID;
// the desktop app's loopback address, on a port the app picked (RFC 8252 §7.3)
const LOOPBACK_APP = "http://127.0.0.1:43999/signed-in";
// the phone and tablet apps' own scheme
const SCHEME_APP = "build.rodeo.app:/signed-in";
// a third-party app's loopback redirect, as Claude Code uses it
const LOOPBACK_MCP = "http://127.0.0.1:43123/callback";
const BINDER = "ovx_oauth_req";

/** A JSON answer read loosely: the checks look at a few fields. */
type Obj = Record<string, any>;
/** The cookies one browser holds for the site, by name. */
type Jar = Record<string, string>;
/** Query parameters: null drops one, an array repeats it. */
type Params = Record<string, string | string[] | null>;

/** One HTTP answer, read to the end. */
interface Got {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  readonly location: string | null;
  readonly setCookies: readonly string[];
}

/** A request's parts: a form, a JSON body, extra headers and the cookies sent. */
interface Req {
  readonly form?: URLSearchParams;
  readonly json?: unknown;
  readonly headers?: Record<string, string>;
  readonly cookies?: Jar;
}

/** An authorize request as the check made it: the answer, and the verifier and state it used. */
interface Asked {
  readonly got: Got;
  readonly verifier: string;
  readonly state: string;
}

let failures = 0;
let port = 0;
let BASE = "";
let DCR = "";
let meta: Obj = {};
let nextId = 1;
let stateN = 0;
/** Alice in her browser: signed in as u1, the one admin. */
const alice: Jar = { ovx_session: "sess" };
/** Bob's browser: signed in as u2, whose account is suspended for one check. */
const bob: Jar = { ovx_session: "sess2" };

/** Prints one check's line. The detail is shown only when the check fails. */
function expect(label: string, ok: boolean, detail = ""): void {
  console.log(ok ? `ok   ${label}` : `FAIL ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

/** A path on the server, or a full address Rodeo gave out, with its host swapped for the check's port. */
function at(address: string): string {
  if (address.startsWith("/")) return `${BASE}${address}`;
  const u = new URL(address);
  return `${BASE}${u.pathname}${u.search}`;
}

/** The cookies a response sets, name to value; a cookie being cleared has an empty value. */
function cookiesOf(setCookies: readonly string[]): Jar {
  const jar: Jar = {};
  for (const line of setCookies) {
    const pair = line.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return jar;
}

/** Sends a request to the server and reads the answer to the end. Redirects are not followed. */
async function http(method: string, address: string, req: Req = {}): Promise<Got> {
  const headers: Record<string, string> = { ...req.headers };
  if (req.cookies && Object.keys(req.cookies).length > 0) {
    headers.cookie = Object.entries(req.cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
  let body: string | undefined;
  if (req.form) {
    body = req.form.toString();
    headers["content-type"] = "application/x-www-form-urlencoded";
  }
  if (req.json !== undefined) {
    body = JSON.stringify(req.json);
    headers["content-type"] = "application/json";
  }
  const res = await fetch(at(address), { method, headers, body, redirect: "manual" });
  return {
    status: res.status,
    headers: res.headers,
    text: await res.text(),
    location: res.headers.get("location"),
    setCookies: res.headers.getSetCookie(),
  };
}

/** An answer's body as JSON. */
function parse(got: Got): Obj {
  return JSON.parse(got.text) as Obj;
}

/** The headers of a call with a bearer token; `changing` adds the X-Requested-With the API's CSRF guard wants. */
function bearer(token: string, changing = false): Record<string, string> {
  return changing
    ? { accept: "application/json", authorization: `Bearer ${token}`, "x-requested-with": "openvwx" }
    : { accept: "application/json", authorization: `Bearer ${token}` };
}

/** A JSON-RPC request with a fresh id. */
function rpc(method: string, params: Record<string, unknown> = {}): Record<string, unknown> {
  return { jsonrpc: "2.0", id: nextId++, method, params };
}

/** A verifier (43 characters, as an app makes one) and its S256 challenge. */
function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: shared.challengeOf(verifier) };
}

/** The consent or sign-in page's csrf value, read from its HTML. */
function csrfOf(text: string): string {
  return /name="csrf" value="([^"]+)"/.exec(text)?.[1] ?? "";
}

/**
 * Sends a browser to the authorize step with the given parameters (none of them defaulted: the
 * resource is named only when a check names it). Cookies it sets go to the browser's jar.
 */
async function ask(jar: Jar, clientId: string, redirectUri: string, extra: Params = {}): Promise<Asked> {
  const { verifier, challenge } = pkce();
  const state = `st-${++stateN}`;
  const params: Params = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    ...extra,
  };
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value === null) continue;
    for (const v of Array.isArray(value) ? value : [value]) query.append(name, v);
  }
  const got = await http("GET", `${at(meta.authorization_endpoint as string)}?${query}`, { cookies: jar });
  Object.assign(jar, cookiesOf(got.setCookies));
  return { got, verifier, state };
}

/** True when an authorize answer is a redirect to the app's address (any query) with this error and the state the app sent. */
function backWith(asked: Asked, base: string, error: string): boolean {
  const loc = asked.got.location ?? "";
  if (asked.got.status !== 302 || !loc.startsWith(`${base}?`)) return false;
  const u = new URL(loc);
  return u.searchParams.get("error") === error && u.searchParams.get("state") === asked.state && u.searchParams.get("iss") === PUBLIC;
}

/** The person's side of a connect: authorize, then Allow on the consent page. Returns the code and the verifier it belongs to. */
async function allow(jar: Jar, clientId: string, redirectUri: string, extra: Params = {}): Promise<{ code: string; verifier: string; asked: Asked }> {
  const asked = await ask(jar, clientId, redirectUri, extra);
  const id = new URL(asked.got.location ?? "", PUBLIC).searchParams.get("request") ?? "";
  const page = await http("GET", `/oauth/consent?request=${id}`, { cookies: jar });
  const posted = await http("POST", "/oauth/consent", {
    form: new URLSearchParams({ request: id, csrf: csrfOf(page.text), decision: "allow" }),
    headers: { origin: PUBLIC },
    cookies: jar,
  });
  const code = new URL(posted.location ?? "http://invalid/").searchParams.get("code") ?? "";
  return { code, verifier: asked.verifier, asked };
}

/** A form post to the token endpoint. */
function tokenReq(form: Record<string, string>): Promise<Got> {
  return http("POST", meta.token_endpoint as string, { form: new URLSearchParams(form) });
}

/** Trades a code for a pair of tokens, naming the resource when one is given. */
function exchange(clientId: string, code: string, verifier: string, redirectUri: string, resource?: string): Promise<Got> {
  const form: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier };
  if (resource !== undefined) form.resource = resource;
  return tokenReq(form);
}

/** A call to the API as a person's app: a bearer token and, for a change, the CSRF header. */
function apiCall(method: string, path: string, token: string | null, json?: unknown): Promise<Got> {
  const headers = token ? bearer(token, method !== "GET") : { accept: "application/json", "x-requested-with": "openvwx" };
  return http(method, `${BASE}${path}`, { headers, json });
}

function addUser(id: string, email: string, name: string): void {
  run("INSERT INTO users (id, email, name, avatar_url, created_at, plan) VALUES (?, ?, ?, ?, ?, 'free')", id, email, name, null, nowIso());
}

/** Starts a session row for a user and returns the cookie value that reaches it. */
function addSession(value: string, userId: string): void {
  run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", sha256Hex(value), userId, nowIso(), inMs(30 * DAY));
}

let server: Server | null = null;

try {
  openDatabase();
  database().exec(shared.OAUTH_SCHEMA);
  database().exec(store.MCP_SCHEMA);
  addUser("u1", "alice@example.com", "Alice");
  addUser("u2", "bob@example.com", "Bob");
  addSession("sess", "u1");
  addSession("sess2", "u2");

  const app = new Hono();
  app.onError(onError);
  // the /api stack, as index.ts mounts it
  app.use("/api/*", cors);
  app.use("/api/*", csrf);
  app.use("/api/*", noStore);
  registerAccount(app);
  registerAuth(app);
  registerAdminLog(app);
  registerCredit(app);
  registerFeedback(app);
  // an answer made as its own Response, as the model's stream is (ai.ts)
  app.get("/api/check/stream", () => new Response("data: one\n\n", { headers: { "Content-Type": "text/event-stream; charset=utf-8" } }));
  app.all("/api/*", (c) => c.json({ error: "Not found", code: "not_found" }, 404));
  mcp.registerMcp(app);
  oauth.registerOAuth(app);
  server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }) as Server;
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
  BASE = `http://127.0.0.1:${port}`;
  // the MCP relay answers only once attached, as in index.ts; no browser tab is open here, so no caller is a person
  mcp.attachMcp(server, { userFromRequest: () => null });

  meta = parse(await http("GET", "/.well-known/oauth-authorization-server"));

  // 1. the built-in client
  const appClient = await clients.resolveClient(APP);
  expect("rodeo-app resolves to the built-in app with its two redirect addresses", appClient.ok && appClient.client.kind === "app" && JSON.stringify(appClient.ok ? appClient.client.redirectUris : []) === JSON.stringify(["build.rodeo.app:/signed-in", "http://127.0.0.1/signed-in"]));
  expect("rodeo-app is known, and an id that only starts the same is not", clients.clientKnown(APP) && !clients.clientKnown("rodeo-app2") && !clients.clientKnown("rodeo-other"));
  const unknownShort = await clients.resolveClient("rodeo-other");
  expect("an unknown short id still does not resolve", !unknownShort.ok);
  const look = shared.describeClient(APP, LOOPBACK_APP, "");
  expect(
    "rodeo-app is shown as a local app on this device, never verified",
    look.name === "Rodeo app" && look.where === "this device" && look.local === true && look.verified === false && look.detailsFrom === null,
  );

  // 2. the authorize step: the loopback port and the app's scheme are both allowed, anything else is not
  const loopbackAsk = await ask(alice, APP, LOOPBACK_APP, { resource: API });
  expect("rodeo-app's loopback redirect on another port reaches the consent page", loopbackAsk.got.status === 302 && (loopbackAsk.got.location ?? "").startsWith("/oauth/consent?request="));
  const schemeAsk = await ask(alice, APP, SCHEME_APP, { resource: API });
  expect("rodeo-app's build.rodeo.app:/signed-in redirect reaches the consent page", schemeAsk.got.status === 302 && (schemeAsk.got.location ?? "").startsWith("/oauth/consent?request="));
  const unregistered = await ask(alice, APP, "build.rodeo.app:/other", { resource: API });
  expect("rodeo-app: a redirect it did not register is an error page, no redirect", unregistered.got.status === 400 && unregistered.got.location === null);
  const unregisteredHttp = await ask(alice, APP, "http://127.0.0.1/other", { resource: API });
  expect("rodeo-app: an unregistered loopback path is refused", unregisteredHttp.got.status === 400 && unregisteredHttp.got.location === null);
  const mcpResource = await ask(alice, APP, SCHEME_APP, { resource: RESOURCE });
  expect("rodeo-app asking for the MCP resource: invalid_target, back to the app", backWith(mcpResource, SCHEME_APP, "invalid_target"));

  // 3. the consent page for Rodeo's app: its own wording, and no list of what an agent can do
  const consentPage = await http("GET", `/oauth/consent?request=${new URL(schemeAsk.got.location ?? "", PUBLIC).searchParams.get("request")}`, { cookies: alice });
  const t = consentPage.text;
  expect(
    "the app's consent page: heading, one line, Cancel and Sign in, and the sign-out footer",
    consentPage.status === 200 &&
      t.includes("<h1>Sign in to the Rodeo app?</h1>") &&
      t.includes("It will work as you, Alice: your drawings, your account and your AI credit.") &&
      t.includes(">Cancel</button>") &&
      t.includes(">Sign in</button>") &&
      t.includes("Use another account"),
  );
  expect(
    "the app's consent page has the one muted line, and no old box",
    t.includes(`<p class="muted">Only go on if you just pressed Sign in in the Rodeo app.</p>`) && !t.includes("program on this computer") && !t.includes("this computer"),
  );
  expect(
    "the app's consent page has no MCP list and no AI line",
    !t.includes("Work in your open drawings") && !t.includes("Render pictures") && !t.includes("uses its own AI") && !t.includes(">Allow</button>"),
  );

  // 4. the sign-in page for the app, and signin=email
  const anonymous: Jar = {};
  const emailOnlyAsk = await ask(anonymous, APP, SCHEME_APP, { resource: API, signin: "email" });
  const emailOnlyId = new URL(emailOnlyAsk.got.location ?? "", PUBLIC).searchParams.get("request") ?? "";
  const emailOnlyPage = await http("GET", `/oauth/consent?request=${emailOnlyId}`, { cookies: anonymous });
  expect(
    "signin=email: the sign-in page has the email form and no provider buttons",
    emailOnlyPage.text.includes('id="email"') && !emailOnlyPage.text.includes("Continue with"),
  );
  expect("signin=email: the app's sign-in heading is Sign in to Rodeo", emailOnlyPage.text.includes("<h1>Sign in to Rodeo</h1>"));
  expect(
    "the app's sign-in page has the one muted line, and no old box",
    emailOnlyPage.text.includes("Only go on if you just pressed Sign in in the Rodeo app.") && !emailOnlyPage.text.includes("program on this computer"),
  );
  const providersJar: Jar = {};
  const withProviders = await ask(providersJar, APP, SCHEME_APP, { resource: API });
  const withProvidersId = new URL(withProviders.got.location ?? "", PUBLIC).searchParams.get("request") ?? "";
  const providersPage = await http("GET", `/oauth/consent?request=${withProvidersId}`, { cookies: providersJar });
  expect("without signin=email the app's sign-in page keeps the provider buttons", providersPage.text.includes("Continue with Google"));
  // the option is for Rodeo's app only: another app's sign-in keeps its providers
  const otherReg = parse(
    await http("POST", meta.registration_endpoint as string, {
      json: { client_name: "Other App", redirect_uris: ["http://127.0.0.1/callback"], token_endpoint_auth_method: "none" },
    }),
  );
  DCR = otherReg.client_id ?? "";
  const otherJar: Jar = {};
  const otherAsk = await ask(otherJar, DCR, LOOPBACK_MCP, { resource: RESOURCE, signin: "email" });
  const otherPage = await http("GET", `/oauth/consent?request=${new URL(otherAsk.got.location ?? "", PUBLIC).searchParams.get("request")}`, { cookies: otherJar });
  expect("signin=email is ignored for another app: its providers stay", otherPage.text.includes("Continue with Google"));

  // 5. a code for the app redeems to an account-scoped pair, and the token signs in /api
  const first = await allow(alice, APP, SCHEME_APP, { resource: API });
  const pairRes = await exchange(APP, first.code, first.verifier, SCHEME_APP, API);
  const pair = parse(pairRes);
  expect("the app's code redeems: 200, scope account", pairRes.status === 200 && pair.scope === "account" && String(pair.access_token).startsWith("rodeo_at_"), pairRes.text.slice(0, 200));
  const me = await apiCall("GET", "/api/me", pair.access_token);
  expect("the app's access token signs in GET /api/me without a cookie", me.status === 200 && parse(me).user?.id === "u1", me.text.slice(0, 200));
  const renamed = await apiCall("PATCH", "/api/me", pair.access_token, { name: "Alice" });
  expect("the app's token changes /api/me with X-Requested-With", renamed.status === 200 && parse(renamed).user?.name === "Alice", renamed.text.slice(0, 200));
  const unmarked = await http("PATCH", `${BASE}/api/me`, { headers: { authorization: `Bearer ${pair.access_token}`, "content-type": "application/json" }, json: { name: "x" } });
  expect("the same token without X-Requested-With is refused by the CSRF guard", unmarked.status === 403);
  const onMcp = await http("POST", "/mcp", { json: rpc("tools/list"), headers: bearer(pair.access_token) });
  expect("the app's token is refused on /mcp", onMcp.status === 401, String(onMcp.status));
  expect(
    "oauthOwner: the app's token is for the API only, and an MCP token for the MCP endpoint only",
    tokens.oauthOwner(pair.access_token, API) !== null && tokens.oauthOwner(pair.access_token, RESOURCE) === null,
  );

  // 6. the default resource: a request that names none gets the API
  const dflt = await allow(alice, APP, LOOPBACK_APP);
  const dfltPair = parse(await exchange(APP, dflt.code, dflt.verifier, LOOPBACK_APP));
  expect("rodeo-app with no resource named gets the API (scope account)", dfltPair.scope === "account" && (await apiCall("GET", "/api/me", dfltPair.access_token)).status === 200);

  // 7. the token endpoint enforces the rule, and a refused resource doesn't spend the code
  const second = await allow(alice, APP, SCHEME_APP, { resource: API });
  const wrongAtToken = await exchange(APP, second.code, second.verifier, SCHEME_APP, RESOURCE);
  expect("rodeo-app asking for the MCP resource at the token endpoint: invalid_target", wrongAtToken.status === 400 && parse(wrongAtToken).error === "invalid_target");
  const rightAfter = await exchange(APP, second.code, second.verifier, SCHEME_APP, API);
  expect("the code still redeems after the refused resource", rightAfter.status === 200 && parse(rightAfter).scope === "account");

  // 8. a third-party app: its MCP token works on /mcp, not on /api, and it can't ask for the API
  const mcpAsk = await ask(alice, DCR, LOOPBACK_MCP, { resource: API });
  expect("a third-party app asking for the API resource: invalid_target, back to the app", backWith(mcpAsk, LOOPBACK_MCP, "invalid_target"));
  const mcpCode = await allow(alice, DCR, LOOPBACK_MCP);
  const mcpWrongAtToken = await exchange(DCR, mcpCode.code, mcpCode.verifier, LOOPBACK_MCP, API);
  expect("a third-party app asking for the API at the token endpoint: invalid_target", mcpWrongAtToken.status === 400 && parse(mcpWrongAtToken).error === "invalid_target");
  const mcpPairRes = await exchange(DCR, mcpCode.code, mcpCode.verifier, LOOPBACK_MCP, RESOURCE);
  const mcpPair = parse(mcpPairRes);
  expect("a third-party app's code redeems for the MCP endpoint with scope drawings", mcpPairRes.status === 200 && mcpPair.scope === "drawings", mcpPairRes.text.slice(0, 200));
  const mcpMe = await apiCall("GET", "/api/me", mcpPair.access_token);
  expect("a third-party app's token signs in nothing on /api", mcpMe.status === 200 && parse(mcpMe).user === null);
  const mcpOnMcp = await http("POST", "/mcp", { json: rpc("tools/list"), headers: bearer(mcpPair.access_token) });
  expect("a third-party app's token still works on /mcp", mcpOnMcp.status === 200, String(mcpOnMcp.status));

  // 9. refresh keeps the scope of the grant; the old access token lives until it expires, as before
  const refreshed = parse(await tokenReq({ grant_type: "refresh_token", refresh_token: pair.refresh_token, client_id: APP }));
  expect("refresh for the app returns scope account", refreshed.scope === "account" && typeof refreshed.access_token === "string");
  const stillOld = await apiCall("GET", "/api/me", pair.access_token);
  expect("after refresh, the old access token still works until it expires", stillOld.status === 200 && parse(stillOld).user?.id === "u1");
  const newOne = await apiCall("GET", "/api/me", refreshed.access_token);
  expect("the refreshed access token works on /api", newOne.status === 200 && parse(newOne).user?.id === "u1");
  const mcpRefreshed = parse(await tokenReq({ grant_type: "refresh_token", refresh_token: mcpPair.refresh_token, client_id: DCR }));
  expect("refresh for a third-party app still returns scope drawings", mcpRefreshed.scope === "drawings");

  // 10. the API's resource is refused at refresh when named for the wrong app
  const wrongRefresh = await tokenReq({ grant_type: "refresh_token", refresh_token: refreshed.refresh_token, client_id: APP, resource: RESOURCE });
  expect("refresh for the app naming the MCP resource: invalid_target", wrongRefresh.status === 400 && parse(wrongRefresh).error === "invalid_target");

  // 11. logout with the token ends its connection; the cookie part stays as it is
  const lo = await allow(alice, APP, SCHEME_APP, { resource: API });
  const loPair = parse(await exchange(APP, lo.code, lo.verifier, SCHEME_APP, API));
  const beforeLogout = await apiCall("GET", "/api/me", loPair.access_token);
  expect("the logout check's token works before logout", beforeLogout.status === 200);
  const logout = await http("POST", "/api/auth/logout", { headers: bearer(loPair.access_token, true) });
  expect("POST /api/auth/logout with the token answers 204", logout.status === 204, String(logout.status));
  const afterLogout = await apiCall("GET", "/api/me", loPair.access_token);
  expect("after logout the token signs in nothing", afterLogout.status === 200 && parse(afterLogout).user === null);
  const afterLogoutRefresh = await tokenReq({ grant_type: "refresh_token", refresh_token: loPair.refresh_token, client_id: APP });
  expect("after logout the refresh token is refused", afterLogoutRefresh.status === 400 && parse(afterLogoutRefresh).error === "invalid_grant");

  // 12. a suspended account's token signs in nothing
  const bobAllow = await allow(bob, APP, SCHEME_APP, { resource: API });
  const bobTokens = parse(await exchange(APP, bobAllow.code, bobAllow.verifier, SCHEME_APP, API));
  run("UPDATE users SET suspended_at = ? WHERE id = 'u2'", nowIso());
  const suspended = await apiCall("GET", "/api/me", bobTokens.access_token);
  expect("a suspended account's token signs in nothing", suspended.status === 200 && parse(suspended).user === null);
  run("UPDATE users SET suspended_at = NULL WHERE id = 'u2'");
  const restored = await apiCall("GET", "/api/me", bobTokens.access_token);
  expect("when the account is back, its token signs in again", restored.status === 200 && parse(restored).user?.id === "u2");

  // 13. the admin pages refuse a request signed in by a token, and still answer the cookie admin
  const adminByToken = await apiCall("GET", "/api/admin/log", pair.access_token);
  expect(
    "an admin route with an app's token: 403 Use rodeo.build in a browser for this",
    adminByToken.status === 403 && parse(adminByToken).error === "Use rodeo.build in a browser for this" && parse(adminByToken).code === "forbidden",
    adminByToken.text.slice(0, 160),
  );
  const adminByCookie = await http("GET", "/api/admin/log", { headers: { accept: "application/json" }, cookies: alice });
  expect("the same admin route with the cookie session still answers 200", adminByCookie.status === 200 && Array.isArray(parse(adminByCookie).entries));

  // 13b. an admin's app token has no admin power: the flag is false, and the admin routes refuse it
  const adminMe = await apiCall("GET", "/api/me", pair.access_token);
  expect("an admin's app token: GET /api/me says admin: false", adminMe.status === 200 && parse(adminMe).user?.id === "u1" && parse(adminMe).user?.admin === false, adminMe.text.slice(0, 200));
  const adminRenamed = await apiCall("PATCH", "/api/me", pair.access_token, { name: "Alice" });
  expect("an admin's app token: PATCH /api/me, which re-reads the account, says admin: false", adminRenamed.status === 200 && parse(adminRenamed).user?.admin === false, adminRenamed.text.slice(0, 200));
  const adminCookieMe = await http("GET", "/api/me", { headers: { accept: "application/json" }, cookies: alice });
  expect("the same admin's cookie session: GET /api/me says admin: true", parse(adminCookieMe).user?.admin === true, adminCookieMe.text.slice(0, 200));
  const creditBody = { email: "bob@example.com", amount: 1, note: "check" };
  const creditByToken = await apiCall("POST", "/api/admin/ai-credit", pair.access_token, creditBody);
  expect(
    "an admin's app token: the credit-grant route answers 403 Only admins can grant credit",
    creditByToken.status === 403 && parse(creditByToken).error === "Only admins can grant credit",
    creditByToken.text.slice(0, 160),
  );
  const creditByCookie = await http("POST", `${BASE}/api/admin/ai-credit`, {
    headers: { accept: "application/json", "x-requested-with": "openvwx" },
    json: creditBody,
    cookies: alice,
  });
  // this server runs without AI credit, so the route stops after its admin check with 404: not a 403
  expect("the same admin's cookie session gets past the credit route's admin check", creditByCookie.status !== 403, `${creditByCookie.status} ${creditByCookie.text.slice(0, 120)}`);
  const feedbackByToken = await apiCall("GET", "/api/admin/feedback", pair.access_token);
  expect(
    "an admin's app token: an admin feedback route answers 403 Only admins can read feedback",
    feedbackByToken.status === 403 && parse(feedbackByToken).error === "Only admins can read feedback",
    feedbackByToken.text.slice(0, 160),
  );
  const feedbackByCookie = await http("GET", "/api/admin/feedback", { headers: { accept: "application/json" }, cookies: alice });
  expect("the same admin's cookie session still reads the admin feedback route", feedbackByCookie.status === 200, feedbackByCookie.text.slice(0, 120));

  // 14. a token sent to a path outside /api signs in nobody, even on the sign-in pages
  const noCookieAsk = await ask(bob, APP, SCHEME_APP, { resource: API });
  const noCookieId = new URL(noCookieAsk.got.location ?? "", PUBLIC).searchParams.get("request") ?? "";
  const noCookiePage = await http("GET", `/oauth/consent?request=${noCookieId}`, { cookies: { [BINDER]: bob[BINDER] ?? "" }, headers: bearer(pair.access_token) });
  expect("a token on an OAuth page does not sign in: the sign-in page is shown", noCookiePage.text.includes("<h1>Sign in to Rodeo</h1>") && !noCookiePage.text.includes("It will work as you"));

  // 15. CORS for the app's origins, and the development origin's unchanged credentials
  for (const origin of ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]) {
    const pre = await http("OPTIONS", "/api/me", { headers: { origin, "access-control-request-method": "PATCH", "access-control-request-headers": "authorization,content-type,x-requested-with" } });
    expect(
      `CORS preflight from ${origin}: 204, the origin echoed, Authorization allowed, no credentials`,
      pre.status === 204 &&
        pre.headers.get("access-control-allow-origin") === origin &&
        pre.headers.get("access-control-allow-credentials") === null &&
        (pre.headers.get("access-control-allow-headers") ?? "").includes("Authorization") &&
        (pre.headers.get("access-control-allow-methods") ?? "").includes("PATCH") &&
        pre.headers.get("vary") === "Origin",
      JSON.stringify([...pre.headers.entries()]).slice(0, 300),
    );
  }
  const getFromApp = await http("GET", "/api/me", { headers: { origin: "tauri://localhost", ...bearer(pair.access_token) } });
  expect(
    "a GET from tauri://localhost: the origin, Expose-Headers and Vary, no credentials",
    getFromApp.status === 200 &&
      getFromApp.headers.get("access-control-allow-origin") === "tauri://localhost" &&
      getFromApp.headers.get("access-control-allow-credentials") === null &&
      getFromApp.headers.get("access-control-expose-headers") !== null &&
      getFromApp.headers.get("vary") === "Origin",
  );
  const evil = await http("GET", "/api/me", { headers: { origin: "https://evil.example" } });
  expect("a GET from https://evil.example gets no CORS header", evil.headers.get("access-control-allow-origin") === null);
  const evilPre = await http("OPTIONS", "/api/me", { headers: { origin: "https://evil.example", "access-control-request-method": "GET" } });
  expect("a preflight from https://evil.example gets no CORS header", evilPre.status === 204 && evilPre.headers.get("access-control-allow-origin") === null);
  const devGet = await http("GET", "/api/me", { headers: { origin: "http://localhost:5173" } });
  expect(
    "CORS_ORIGINS (development) keeps its credentials",
    devGet.headers.get("access-control-allow-origin") === "http://localhost:5173" && devGet.headers.get("access-control-allow-credentials") === "true",
  );
  const devPre = await http("OPTIONS", "/api/me", { headers: { origin: "http://localhost:5173", "access-control-request-method": "PATCH" } });
  expect(
    "CORS_ORIGINS preflight keeps its allowed headers without Authorization",
    devPre.headers.get("access-control-allow-credentials") === "true" && !(devPre.headers.get("access-control-allow-headers") ?? "").includes("Authorization"),
  );
  const appStream = await http("GET", "/api/check/stream", { headers: { origin: "tauri://localhost" } });
  expect(
    "a streamed answer (its own Response) from the app's origin carries the CORS header, without credentials",
    appStream.status === 200 &&
      appStream.text.includes("data: one") &&
      appStream.headers.get("access-control-allow-origin") === "tauri://localhost" &&
      appStream.headers.get("access-control-allow-credentials") === null &&
      (appStream.headers.get("content-type") ?? "").startsWith("text/event-stream"),
    `${appStream.headers.get("access-control-allow-origin")} ${appStream.headers.get("content-type")}`,
  );
  const devStream = await http("GET", "/api/check/stream", { headers: { origin: "http://localhost:5173" } });
  expect(
    "a streamed answer from the development origin carries it with credentials",
    devStream.headers.get("access-control-allow-origin") === "http://localhost:5173" && devStream.headers.get("access-control-allow-credentials") === "true",
  );
  const evilStream = await http("GET", "/api/check/stream", { headers: { origin: "https://evil.example" } });
  expect("a streamed answer from https://evil.example carries no CORS header", evilStream.headers.get("access-control-allow-origin") === null);

  // 15b. a report from the app, signed out (its Send file button): the report, then its file with the report's token
  const reportPre = await http("OPTIONS", "/api/feedback/x/file", {
    headers: { origin: "tauri://localhost", "access-control-request-method": "PUT", "access-control-request-headers": "content-type,x-feedback-token,x-requested-with" },
  });
  expect(
    "CORS preflight for a report's file from tauri://localhost allows X-Feedback-Token",
    reportPre.status === 204 && (reportPre.headers.get("access-control-allow-headers") ?? "").toLowerCase().includes("x-feedback-token"),
    reportPre.headers.get("access-control-allow-headers") ?? "",
  );
  const reportFromApp = await http("POST", "/api/feedback", {
    headers: { origin: "tauri://localhost", "x-requested-with": "openvwx" },
    json: { kind: "bug", message: "Didn't open: a.pln", email: null, attach: { screenshot: false, file: { name: "a.pln", size: 5 } }, failure: { file: "a.pln", error: "it isn't an Archicad 17 or later file" }, website: "" },
  });
  const reportSent = reportFromApp.status === 201 ? (parse(reportFromApp) as { id?: string; token?: string }) : {};
  expect(
    "a signed-out report from tauri://localhost is taken (201), readable by the app, with a token for its file",
    reportFromApp.status === 201 && reportFromApp.headers.get("access-control-allow-origin") === "tauri://localhost" && typeof reportSent.token === "string",
    reportFromApp.text.slice(0, 160),
  );
  const fileFromApp = await fetch(at(`/api/feedback/${reportSent.id}/file?offset=0`), {
    method: "PUT",
    headers: { origin: "tauri://localhost", "x-requested-with": "openvwx", "x-feedback-token": reportSent.token ?? "", "content-type": "application/octet-stream" },
    body: new Uint8Array([1, 2, 3, 4, 5]),
  });
  const fileGot = (await fileFromApp.json()) as { size?: number };
  expect(
    "the report's file from tauri://localhost arrives whole, and the app may read the answer",
    fileFromApp.status === 200 && fileGot.size === 5 && fileFromApp.headers.get("access-control-allow-origin") === "tauri://localhost",
    JSON.stringify(fileGot),
  );

  // 16. the app's connection shows in the owner's list of connected apps, under its name
  const list = tokens.listGrants("u1").find((g) => g.clientId === APP);
  expect("the app's connection is listed under its name, Rodeo app", list?.clientName === "Rodeo app", String(list?.clientName));
  expect("rodeo-app is never stored in oauth_clients", get<{ n: number }>("SELECT COUNT(*) AS n FROM oauth_clients WHERE id = ?", APP)?.n === 0);
} catch (err) {
  console.error(err);
  failures++;
} finally {
  clients.setDocFetcher(null);
  server?.close();
  try {
    database().close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
}

console.log(failures === 0 ? "all good" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
