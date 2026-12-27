// HTTP plumbing: CORS for the configured origins, the CSRF header check, JSON bodies, a log line
// for slow or failed requests, and the error handler that turns HttpError into { error, code }
// answers (any other error is a 500, logged and passed to onServerError's listeners).

import { statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import type { Context, MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { widenSessionCookie } from "./auth.ts";
import { config } from "./config.ts";
import { pageLanguages } from "./pageLanguages.ts";
import { isLandingPath } from "./landingPages.ts";
import { fail, HttpError } from "./util.ts";

/** every header the editor sends to /api: one left out here fails the app's request at its preflight */
const ALLOW_HEADERS =
  "Content-Type, X-Requested-With, X-File-Name, X-Base-Version, X-Version-Label, X-Collab-Seq, X-Upload-Id, X-Upload-Size, X-Autosave, " +
  "X-Feedback-Token, X-From-Version, X-Into-Version, X-Render-Job, X-Send-Password";
/** the app origins also send their bearer token */
const APP_ALLOW_HEADERS = `${ALLOW_HEADERS}, Authorization`;
const EXPOSE_HEADERS = "X-Version-Id, X-Collab-Seq";

/**
 * CORS. CORS_ORIGINS (development) get it with credentials. APP_ORIGINS (the native apps) get it
 * without: they never send the cookie, only an Authorization header, which they may send because
 * they are allowed to read the answer.
 */
export const cors: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header("origin");
  const withCredentials = origin !== undefined && config.corsOrigins.includes(origin);
  const fromApp = origin !== undefined && !withCredentials && config.appOrigins.includes(origin);
  if (origin !== undefined && (withCredentials || fromApp)) {
    c.header("Access-Control-Allow-Origin", origin);
    if (withCredentials) c.header("Access-Control-Allow-Credentials", "true");
    c.header("Access-Control-Expose-Headers", EXPOSE_HEADERS);
    c.header("Vary", "Origin");
  }
  if (c.req.method === "OPTIONS") {
    if (withCredentials || fromApp) {
      c.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      c.header("Access-Control-Allow-Headers", withCredentials ? ALLOW_HEADERS : APP_ALLOW_HEADERS);
      c.header("Access-Control-Max-Age", "600");
    }
    return c.body(null, 204);
  }
  await next();
  // A handler that answers with its own Response (a model's stream, a picture's bytes) never picks up
  // the headers set above, and without them the app cannot read the answer: put them on it here.
  if (origin !== undefined && (withCredentials || fromApp) && !c.res.headers.has("Access-Control-Allow-Origin")) {
    const put = (headers: Headers): void => {
      headers.set("Access-Control-Allow-Origin", origin);
      if (withCredentials) headers.set("Access-Control-Allow-Credentials", "true");
      headers.set("Access-Control-Expose-Headers", EXPOSE_HEADERS);
      headers.append("Vary", "Origin");
    };
    try {
      put(c.res.headers);
    } catch {
      // headers that cannot be changed (an answer passed on from another server): a copy with ours
      if (c.res.status >= 200) {
        const headers = new Headers(c.res.headers);
        put(headers);
        c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers });
      }
    }
  }
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Every change under /api must send X-Requested-With: openvwx (a CSRF guard). */
export const csrf: MiddlewareHandler = async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && c.req.path !== "/api/billing/webhook" && c.req.header("x-requested-with") !== "openvwx") {
    return c.json({ error: "This request must come from the Rodeo editor", code: "forbidden" }, 403);
  }
  await next();
};

/**
 * A request to one of REDIRECT_HOSTS goes to the same path on PUBLIC_URL, for good: sign-in
 * works only on PUBLIC_URL (its cookies and the OAuth return address are there).
 */
export const redirectHosts: MiddlewareHandler = async (c, next) => {
  const host = (c.req.header("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  if (config.redirectHosts.has(host)) {
    const url = new URL(c.req.url);
    return c.redirect(`${config.publicUrl}${url.pathname}${url.search}`, 301);
  }
  await next();
};

/** A Host header as a lower-case host name, without its port. */
export function hostOf(raw: string | undefined): string {
  return (raw ?? "").toLowerCase().replace(/:\d+$/, "");
}

export interface HostSplitRequest {
  readonly method: string;
  /** the Host header's name, as hostOf gives it */
  readonly host: string;
  readonly path: string;
  /** the query string with its "?", or "" */
  readonly search: string;
}

export interface HostSplitDeps {
  /** APP_URL; null: nothing is split and every request continues */
  readonly appUrl: string | null;
  /** the editor's host name (APP_URL's), lower case */
  readonly appHost: string | null;
  /** PUBLIC_URL, where the site's pages live */
  readonly publicUrl: string;
  /** the converter's language prefixes: "" for English, "/de", "/pt-br"... */
  readonly languagePrefixes: readonly string[];
  /** whether a path names a file of the built editor */
  readonly isFile: (path: string) => boolean;
}

export type HostSplitAction = { readonly kind: "next" } | { readonly kind: "redirect"; readonly status: 301 | 302; readonly location: string };

const NEXT: HostSplitAction = { kind: "next" };
/** query parameters that only tag where a visitor came from: a page with nothing else is the landing page */
const CAMPAIGN = /^(utm_.*|ref|source|gclid|fbclid|mc_cid|mc_eid)$/i;

/** `path` is `base` or lies under it. */
function under(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}/`);
}

/** The site's own pages, which the app host sends to the site (the landing page is listed apart). */
function isSitePage(path: string, prefixes: readonly string[]): boolean {
  // the landing page in another language (/de) is the site's, not the editor's
  if (isLandingPath(path)) return true;
  if (under(path, "/gallery") || under(path, "/guide") || under(path, "/learn") || under(path, "/forum") || under(path, "/send") || under(path, "/blog") || under(path, "/privacy") || under(path, "/sponsors") || under(path, "/stage")) return true;
  if (prefixes.some((p) => under(path, `${p}/convert`) || under(path, `${p}/viewer`))) return true;
  return path === "/sitemap.xml" || /^\/sitemap-[^/]*\.xml$/.test(path) || path === "/llms.txt";
}

/** Paths the site answers itself, whatever the method's reads: the API, the MCP server, OAuth, the admin page and the build's assets. */
function isServerPath(path: string): boolean {
  return path.startsWith("/api/") || path === "/api" || under(path, "/mcp") || under(path, "/oauth") || under(path, "/.well-known") || under(path, "/assets") || path === "/admin" || path === "/admin/";
}

/**
 * Whether a path is one the site answers itself when APP_URL is set (its pages, the admin page,
 * the OAuth pages agents sign in through): a sign-in that started there ends there, not on the app.
 */
export function staysOnSite(path: string): boolean {
  return isServerPath(path) || isSitePage(path, pageLanguages().map((l) => l.prefix));
}

/** Whether a query string names anything but a campaign tag: a share, an embed, an invite, a sign-in result... */
function hasEditorParam(search: string): boolean {
  for (const [name] of new URLSearchParams(search)) if (!CAMPAIGN.test(name)) return true;
  return false;
}

/**
 * Where a request goes when APP_URL is set. The site (PUBLIC_URL) answers its pages and the
 * landing page; the app host (APP_URL) answers the editor, and sends the site's pages to the
 * site. An editor link on the site (a share, a sign-in result) goes to the app with its query
 * kept, and so does every path the editor's single-page fallback would answer. Pure: the
 * middleware (hostSplit) supplies the request and the file check.
 */
export function hostSplitAction(req: HostSplitRequest, deps: HostSplitDeps): HostSplitAction {
  if (!deps.appUrl || !deps.appHost) return NEXT;
  const method = req.method.toUpperCase();
  const read = method === "GET" || method === "HEAD";
  const { path, search } = req;

  if (req.host.toLowerCase() === deps.appHost) {
    if (read && (isSitePage(path, deps.languagePrefixes) || path === "/landing.html")) {
      return { kind: "redirect", status: 301, location: `${deps.publicUrl}${path}${search}` };
    }
    return NEXT;
  }

  // the site
  if (!read || isServerPath(path) || isSitePage(path, deps.languagePrefixes)) return NEXT;
  if (path === "/landing.html") return { kind: "redirect", status: 301, location: `/${search}` };
  if (path === "/" || path === "/index.html") {
    return hasEditorParam(search) ? { kind: "redirect", status: 302, location: `${deps.appUrl}${path}${search}` } : NEXT;
  }
  // a file of the build (an icon, sw.js, the manifest), or any name with an extension, is the site's own
  if (deps.isFile(path) || extname(path) !== "") return NEXT;
  return { kind: "redirect", status: 302, location: `${deps.appUrl}${path}${search}` };
}

/** Whether `path` names a regular file of the built editor (web/dist). */
function isEditorFile(path: string): boolean {
  let name: string;
  try {
    name = decodeURIComponent(path);
  } catch {
    return false;
  }
  const full = resolve(config.webDist, `.${name}`);
  if (!full.startsWith(config.webDist + sep)) return false;
  try {
    return statSync(full).isFile();
  } catch {
    return false;
  }
}

/** where an old session cookie is re-sent for the whole domain (widenSessionCookie) */
const WIDEN_PATHS = new Set(["/", "/index.html", "/moved.html"]);

/**
 * APP_URL's split of the two hosts (hostSplitAction). Also re-sends an old session cookie for the
 * whole domain on a site visit (widenSessionCookie), so the editor's host sees it.
 */
export const hostSplit: MiddlewareHandler = async (c, next) => {
  if (!config.appUrl) return next();
  const host = hostOf(c.req.header("host"));
  const url = new URL(c.req.url);
  // only on the pages every returning visitor reaches first: the site's root, and the page the editor
  // opens in a hidden frame on its first run at the new address (web/public/moved.html)
  const widened = host !== config.appHost && c.req.method === "GET" && WIDEN_PATHS.has(url.pathname) && widenSessionCookie(c);
  const action = hostSplitAction(
    { method: c.req.method, host, path: url.pathname, search: url.search },
    {
      appUrl: config.appUrl,
      appHost: config.appHost,
      publicUrl: config.publicUrl,
      languagePrefixes: pageLanguages().map((l) => l.prefix),
      isFile: isEditorFile,
    },
  );
  if (action.kind === "redirect") {
    if (widened) c.header("Cache-Control", "private, no-store");
    return c.redirect(action.location, action.status);
  }
  await next();
  // an answer that carries a session cookie is one person's: no cache in front may keep it
  if (widened) c.res.headers.set("Cache-Control", "private, no-store");
};

/**
 * API answers are never cached unless a route says otherwise: a CDN in front (Cloudflare) must
 * not keep one person's /api/me or drawing list and hand it to the next.
 */
export const noStore: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "private, no-store");
};

/** A JSON object body (at most `max` bytes). */
export async function readJson(c: Context, max = 4 * 1024 * 1024): Promise<Record<string, unknown>> {
  const value = await readJsonAny(c, max);
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "Expected a JSON object");
  return value as Record<string, unknown>;
}

/** A JSON body of any shape (null included). */
export async function readJsonAny(c: Context, max = 4 * 1024 * 1024): Promise<unknown> {
  if (Number(c.req.header("content-length") ?? 0) > max) fail(413, "The request is too large", "too_large");
  const text = await c.req.text();
  if (text.length > max) fail(413, "The request is too large", "too_large");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return fail(400, "The request is not valid JSON");
  }
}

/** API requests that take longer than this are logged, with their size */
const SLOW_MS = 8000;

/** Logs an API request that failed on the server or was slow (an upload on a poor line, a stuck call). */
export const requestLog: MiddlewareHandler = async (c, next) => {
  const start = performance.now();
  await next();
  const ms = performance.now() - start;
  const status = c.res.status;
  if (status < 500 && ms < SLOW_MS) return;
  const size = Number(c.req.header("content-length") ?? 0);
  const sent = size > 0 ? ` ${(size / 1048576).toFixed(1)} MB in` : "";
  console.error(`[${status >= 500 ? "error" : "slow"}] ${c.req.method} ${c.req.path} ${status}${sent} ${(ms / 1000).toFixed(1)} s`);
};

const errorListeners: ((err: Error, c: Context) => void)[] = [];

/** Calls `fn` with each error the server didn't expect (a 500), after it is logged. */
export function onServerError(fn: (err: Error, c: Context) => void): void {
  errorListeners.push(fn);
}

export function onError(err: Error, c: Context): Response {
  if (err instanceof HttpError) {
    const body = err.code ? { error: err.message, code: err.code } : { error: err.message };
    // Cloudflare (in front of rodeo.build) swaps an origin's 502 or 504 for its own HTML page, and
    // the reason with it: a service behind this one failing goes out as 503, which it passes on
    const status = err.status === 502 || err.status === 504 ? 503 : err.status;
    return c.json(body, status as ContentfulStatusCode);
  }
  console.error(`[${c.req.method} ${c.req.path}]`, err);
  for (const fn of errorListeners) fn(err, c);
  return c.json({ error: "Something went wrong on the server" }, 500);
}

export function apiNotFound(c: Context): Response {
  return c.json({ error: "Not found", code: "not_found" }, 404);
}
