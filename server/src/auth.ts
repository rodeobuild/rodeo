// Accounts and sign-in: sessions (cookie ovx_session, the token stored as a hash), email
// sign-in links, OAuth (Google, Microsoft, GitHub) with PKCE, and the user helpers.

import { getConnInfo } from "@hono/node-server/conninfo";
import { createHash, randomInt } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { CookieOptions } from "hono/utils/cookie";
import { SIGN_IN_SOURCES, type Limits, type Plan, type User } from "../../web/src/platform/protocol.ts";
import type { CollabUser } from "./collab.ts";
import { config, type OAuthApp, type Provider } from "./config.ts";
import { bumpToday } from "./counts.ts";
import { all, get, run, tx } from "./db.ts";
import { readJson, staysOnSite } from "./http.ts";
import { mailRefused, sendMail } from "./mail.ts";
import { apiResourceOf, bearerOf } from "./oauth/shared.ts";
import { oauthOwner, revokeToken, touchGrant } from "./oauth/tokens.ts";
import { cleanLine, DAY, fail, HOUR, inMs, MINUTE, newId, newToken, nowIso, safeEqual, safePath, sha256Hex, signedInPath } from "./util.ts";

export const SESSION_COOKIE = "ovx_session";
/** set once a site visit has re-sent the session cookie for the whole domain (widenSessionCookie) */
export const WIDE_COOKIE = "ovx_wide";
const SESSION_MS = 30 * DAY;
const OAUTH_COOKIE = "ovx_oauth";
const OAUTH_PATH = "/api/auth/oauth";

/** A users row. */
export interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  created_at: string;
  plan: string;
  supporter_until: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  /** AI credit, millionths of the credit's currency (credit.ts) */
  ai_credit: number;
  /** when the editor last heard from the account (visits.ts), at most a few minutes out */
  last_seen_at: string | null;
  /** set by an admin: the account can't sign in, and its sessions are gone */
  suspended_at: string | null;
  /** where in the editor the sign-in that made the account was started (protocol.ts SIGN_IN_SOURCES); null: another way, or before this was kept */
  signup_source: string | null;
  /**
   * Set only on the row tokenUser returns: the request is signed in by an app's OAuth token, not the
   * cookie. Such a request has no admin power at all (isAdmin is false for it, so userOut says
   * admin: false). Not a database column: a row read again from the database must carry it across
   * (markedAs). Never set on a row kept or sent anywhere else.
   */
  via_token?: true;
}

/** The row `fresh` read again from the database for the same request as `from`, carrying from's token mark. */
export function markedAs(from: UserRow, fresh: UserRow): UserRow {
  return from.via_token ? { ...fresh, via_token: true } : fresh;
}

export function planOf(row: { supporter_until: string | null }): Plan {
  return row.supporter_until !== null && Date.parse(row.supporter_until) > Date.now() ? "supporter" : "free";
}

export function limitsFor(plan: Plan): Limits {
  return plan === "supporter" ? config.limits.supporter : config.limits.free;
}

export function limitsOf(row: { supporter_until: string | null }): Limits {
  return limitsFor(planOf(row));
}

/** Drawings the user owns, and the bytes of every version of them (a branch's count, though it isn't a drawing of its own: files.ts countOwned). */
export function usageOf(userId: string): { files: number; bytes: number } {
  const row = get<{ files: number; bytes: number }>(
    `SELECT COUNT(*) AS files,
       COALESCE((SELECT SUM(v.size) FROM versions v JOIN files f ON f.id = v.file_id WHERE f.owner_id = ?), 0) AS bytes
     FROM files WHERE owner_id = ? AND lineage IS NOT 'branch'`,
    userId,
    userId,
  );
  return { files: row?.files ?? 0, bytes: row?.bytes ?? 0 };
}

/** Admins are the accounts listed in ADMIN_EMAILS. A request signed in by an app's token is never an admin's, whatever its account. */
export function isAdmin(row: UserRow): boolean {
  if (row.via_token) return false;
  return config.admins.has(row.email);
}

export function userOut(row: UserRow): User {
  const plan = planOf(row);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    plan,
    supporterUntil: plan === "supporter" ? row.supporter_until : null,
    usage: usageOf(row.id),
    limits: limitsFor(plan),
    admin: isAdmin(row),
    aiCredit: config.credit ? row.ai_credit / 1_000_000 : null,
  };
}

/** The attributes of a sign-in cookie: for the site's domain when APP_URL is set, so both hosts get it (config.cookieDomain). */
export function cookieOptions(maxAge: number): CookieOptions {
  return { path: "/", httpOnly: true, sameSite: "Lax", secure: config.secureCookies, maxAge, ...(config.cookieDomain ? { domain: config.cookieDomain } : {}) };
}

/**
 * Expires a cookie twice: as the domain cookie, and as the host-only one an earlier version set
 * (the browser keeps the two apart, so the host-only one would otherwise go on being sent).
 */
function expireCookie(c: Context, name: string, path: string): void {
  deleteCookie(c, name, { path });
  if (config.cookieDomain) deleteCookie(c, name, { path, domain: config.cookieDomain });
}

/** Starts a session for the user and sets its cookie. */
export function startSession(c: Context, userId: string): void {
  const token = newToken();
  const now = nowIso();
  run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", sha256Hex(token), userId, now, inMs(SESSION_MS));
  // a host-only session cookie left by an earlier sign-in would hide this one from the site (its token is stale)
  if (config.cookieDomain) deleteCookie(c, SESSION_COOKIE, { path: "/" });
  setCookie(c, SESSION_COOKIE, token, cookieOptions(SESSION_MS / 1000));
}

/**
 * Sessions made before APP_URL hold a host-only cookie on the site, which the editor's host never
 * sees. A site visit that carries the session but not WIDE_COOKIE sends the same session again for
 * the whole domain, and marks it. No database work. True when it did: the answer then carries a
 * session cookie, and must not be kept by any cache (hostSplit sees to that).
 */
export function widenSessionCookie(c: Context): boolean {
  if (!config.cookieDomain) return false;
  const header = c.req.header("cookie");
  const token = cookieValue(header, SESSION_COOKIE);
  if (!token || cookieValue(header, WIDE_COOKIE) !== undefined) return false;
  setCookie(c, SESSION_COOKIE, token, cookieOptions(SESSION_MS / 1000));
  setCookie(c, WIDE_COOKIE, "1", { path: "/", httpOnly: true, sameSite: "Lax", secure: config.secureCookies, maxAge: 365 * DAY / 1000, domain: config.cookieDomain });
  return true;
}

/**
 * Where a sign-in ends: `path` itself with no APP_URL or for one of the site's own pages, else `path`
 * on the editor's host. `path` must start with one "/" (safePath).
 */
export function appPath(path: string): string {
  if (!config.appUrl) return path;
  // a sign-in begun on one of the site's own pages (the gallery, the admin page, an agent's OAuth page) goes back to it
  if (staysOnSite(path.split(/[?#]/)[0] ?? path)) return path;
  return `${config.appUrl}${path}`;
}

/**
 * The signed-in user, or null. The cookie session comes first, as it always has. Failing that, on the
 * API only (/api/...), an OAuth access token for the API resource signs in its account: that is how
 * Rodeo's apps call the API, which they reach from another origin where no cookie is sent. A token
 * signs in nothing outside /api/, so the OAuth pages stay cookie-only. A request signed in this way is
 * marked (signedInByToken), and the admin checks refuse it.
 */
export function currentUser(c: Context): UserRow | null {
  return cookieUser(c) ?? tokenUser(c);
}

/** The user the cookie session names (sliding 30-day session), or null. */
function cookieUser(c: Context): UserRow | null {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const row = get<UserRow & { expires_at: string }>(
    "SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
    sha256Hex(token),
  );
  if (!row || row.suspended_at !== null) return null;
  const left = Date.parse(row.expires_at) - Date.now();
  if (left <= 0) {
    run("DELETE FROM sessions WHERE token_hash = ?", sha256Hex(token));
    return null;
  }
  if (left < SESSION_MS - DAY) {
    run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", inMs(SESSION_MS), sha256Hex(token));
    setCookie(c, SESSION_COOKIE, token, cookieOptions(SESSION_MS / 1000));
  }
  return row;
}

/** The bearer token of an API request, when it is an API access token of ours: its account, marked on the request. Else null. */
function tokenUser(c: Context): UserRow | null {
  if (!c.req.path.startsWith("/api/")) return null;
  const token = bearerOf(c.req.header("authorization"));
  if (!token) return null;
  const owner = oauthOwner(token, apiResourceOf(config.publicUrl));
  if (!owner) return null;
  const row = get<UserRow>("SELECT * FROM users WHERE id = ? AND suspended_at IS NULL", owner.userId);
  if (!row) return null;
  touchGrant(owner.grantId, "Rodeo app");
  c.set("signedInBy", "token");
  return { ...row, via_token: true };
}

/** Whether this request was signed in by an OAuth token rather than the cookie session. */
export function signedInByToken(c: Context): boolean {
  return c.get("signedInBy") === "token";
}

export function requireUser(c: Context): UserRow {
  const user = currentUser(c);
  if (!user) fail(401, "Sign in to continue", "auth");
  return user;
}

/** Ends the cookie session, and, when an API request carries a token, the connection that token belongs to. */
export function signOut(c: Context): void {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) run("DELETE FROM sessions WHERE token_hash = ?", sha256Hex(token));
  expireCookie(c, SESSION_COOKIE, "/");
  const bearer = c.req.path.startsWith("/api/") ? bearerOf(c.req.header("authorization")) : null;
  if (bearer) revokeToken(bearer);
}

/** The cookie value of a name in a Cookie header. */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** The signed-in user of a WebSocket upgrade request (the collaboration socket). */
export function userFromRequest(req: IncomingMessage): CollabUser | null {
  const token = cookieValue(req.headers.cookie, SESSION_COOKIE);
  if (!token) return null;
  const row = get<UserRow & { expires_at: string }>(
    "SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
    sha256Hex(token),
  );
  if (!row || row.suspended_at !== null || Date.parse(row.expires_at) <= Date.now()) return null;
  return { id: row.id, name: row.name, avatarUrl: row.avatar_url };
}

export interface SignIn {
  readonly email: string;
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly provider?: Provider;
  readonly subject?: string;
  /** where in the editor the sign-in was started, when it said (sourceOf) */
  readonly source?: string | null;
}

/** Where a sign-in says it was started, if that is one of the places the editor names (protocol.ts SIGN_IN_SOURCES). */
export function sourceOf(v: unknown): string | null {
  return typeof v === "string" && (SIGN_IN_SOURCES as readonly string[]).includes(v) ? v : null;
}

const newUserHooks: ((user: UserRow) => void)[] = [];

/** Calls `fn` with each account as it is made, just after (welcome credit, admin.ts). */
export function onNewUser(fn: (user: UserRow) => void): void {
  newUserHooks.push(fn);
}

/**
 * Finds the user a sign-in belongs to (by provider identity, else by email), or creates one.
 * Throws a 403 for an account an admin has suspended.
 */
export function signInUser(s: SignIn): UserRow {
  let created = false;
  const user = tx(() => findOrCreateUser(s, () => (created = true)));
  if (user.suspended_at !== null) fail(403, "This account is suspended", "suspended");
  // what leads to accounts (admin.ts): a new account keeps where its sign-in started; someone coming back is a count a day
  if (!created && s.source) {
    try {
      bumpToday(`signin:back:${s.source}`);
    } catch (e) {
      console.error("[auth] a sign-in was not counted:", e);
    }
  }
  if (created) {
    for (const fn of newUserHooks) {
      try {
        fn(user);
      } catch (e) {
        console.error("[auth] a new-account step failed:", e);
      }
    }
  }
  return user;
}

function findOrCreateUser(s: SignIn, onCreate: () => void): UserRow {
  if (s.provider && s.subject) {
    const linked = get<UserRow>(
      "SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.subject = ?",
      s.provider,
      s.subject,
    );
    if (linked) return linked;
  }
  let user = get<UserRow>("SELECT * FROM users WHERE email = ?", s.email);
  if (!user) {
    onCreate();
    const id = newId();
    run(
      "INSERT INTO users (id, email, name, avatar_url, created_at, plan, signup_source) VALUES (?, ?, ?, ?, ?, 'free', ?)",
      id,
      s.email,
      cleanLine(s.name, 80) || localPart(s.email),
      s.avatarUrl,
      nowIso(),
      s.source ?? null,
    );
    user = get<UserRow>("SELECT * FROM users WHERE id = ?", id);
  }
  if (!user) fail(500, "The account could not be created");
  if (s.provider && s.subject) {
    run("INSERT OR IGNORE INTO identities (provider, subject, user_id) VALUES (?, ?, ?)", s.provider, s.subject, user.id);
  }
  return user;
}

export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export function localPart(email: string): string {
  return email.split("@")[0] || "Member";
}

// ---- rate limits (in memory) ----

const hits = new Map<string, number[]>();

/** Counts a hit on `key`; false once it has had `max` hits within `windowMs`. */
export function allowed(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  const ok = recent.length < max;
  if (ok) recent.push(now);
  hits.set(key, recent);
  return ok;
}

/** Gives back the newest hit on `key`, for a request that failed on our side and should not count. */
export function forgetHit(key: string): void {
  hits.get(key)?.pop();
}

export function pruneRateLimits(): void {
  const now = Date.now();
  for (const [key, list] of hits) {
    const recent = list.filter((t) => now - t < HOUR);
    if (recent.length) hits.set(key, recent);
    else hits.delete(key);
  }
}

/**
 * The client's address: CLIENT_IP_HEADER when it is set and present, else the rightmost
 * X-Forwarded-For entry (the proxy's view), else the socket's.
 */
export function clientIp(c: Context): string {
  const named = config.clientIpHeader ? c.req.header(config.clientIpHeader)?.split(",")[0]?.trim() : undefined;
  if (named) return named;
  const xff = c.req.header("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

// ---- OAuth providers ----

interface ProviderSpec {
  readonly authUrl: string;
  readonly tokenUrl: string;
  readonly userUrl: string;
  readonly scope: string;
}

const SPECS: Record<Provider, ProviderSpec> = {
  google: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    userUrl: "https://openidconnect.googleapis.com/v1/userinfo",
    scope: "openid email profile",
  },
  microsoft: {
    authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    userUrl: "https://graph.microsoft.com/oidc/userinfo",
    scope: "openid email profile",
  },
  github: {
    authUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    userUrl: "https://api.github.com/user",
    scope: "read:user user:email",
  },
};

function isProvider(v: string): v is Provider {
  return v === "google" || v === "microsoft" || v === "github";
}

function callbackUrl(p: Provider): string {
  return `${config.publicUrl}/api/auth/oauth/${p}/callback`;
}

interface OAuthProfile {
  readonly subject: string;
  readonly email: string;
  readonly name: string;
  readonly avatarUrl: string | null;
}

async function fetchJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Trades the code for a token and reads who signed in. */
async function exchangeCode(p: Provider, app: OAuthApp, code: string, verifier: string): Promise<OAuthProfile> {
  const spec = SPECS[p];
  const tok = await fetchJson<{ access_token?: string }>(spec.tokenUrl, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: callbackUrl(p),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  if (!tok.access_token) throw new Error(`${p} sent no access token`);
  const bearer = { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json" };

  if (p === "github") {
    const gh = { ...bearer, Accept: "application/vnd.github+json", "User-Agent": "openvwx" };
    const user = await fetchJson<{ id: number; login: string; name: string | null; avatar_url: string | null }>(spec.userUrl, { headers: gh });
    const emails = await fetchJson<{ email: string; primary: boolean; verified: boolean }[]>("https://api.github.com/user/emails", { headers: gh });
    const pick = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
    if (!pick) throw new Error("GitHub gave no verified email address");
    return { subject: String(user.id), email: pick.email, name: user.name || user.login, avatarUrl: user.avatar_url };
  }
  if (p === "google") {
    const u = await fetchJson<{ sub: string; email?: string; email_verified?: boolean; name?: string; picture?: string }>(spec.userUrl, { headers: bearer });
    if (!u.email || u.email_verified !== true) throw new Error("Google gave no verified email address");
    return { subject: u.sub, email: u.email, name: u.name ?? "", avatarUrl: u.picture ?? null };
  }
  const u = await fetchJson<{ sub: string; email?: string; name?: string }>(spec.userUrl, { headers: bearer });
  if (!u.email) throw new Error("Microsoft gave no email address");
  return { subject: u.sub, email: u.email, name: u.name ?? "", avatarUrl: null };
}

// ---- routes ----

/** A wrong or spent code: the same answer for every reason, so it says nothing about which addresses have a link waiting. */
const BAD_CODE = "That code isn't right, or it has run out. Ask for a new one.";
/** Wrong codes a link takes before it is spent. */
const CODE_TRIES = 5;

/** A six-digit code from the system's random source, leading zeros kept. */
function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** The code as the email shows it: two groups of three, "123 456". */
function spacedCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** What a code is kept as: the hash of its address and the code, so the same code for two addresses differs. */
function codeHashOf(email: string, code: string): string {
  return sha256Hex(`${email}:${code}`);
}

export function registerAuth(app: Hono): void {
  // Email sign-in: a link valid for 15 minutes, single use.
  app.post("/api/auth/email", async (c) => {
    if (!config.emailAuth) fail(404, "Email sign-in is not set up on this server", "not_found");
    const body = await readJson(c);
    const email = normalizeEmail(body.email);
    if (!email) fail(400, "Enter a valid email address");
    const redirect = safePath(body.redirect);
    const source = sourceOf(body.from);
    if (!allowed(`email:${email}`, 5, HOUR) || !allowed(`ip:${clientIp(c)}`, 20, HOUR)) {
      fail(429, "Too many sign-in links requested. Try again later.", "rate_limited");
    }
    const token = newToken();
    // A code goes with the link only where there is a field to type it into (the sign-in page the
    // apps and agents use asks for one); the editor's own sign-in has none, and its mail does not name one.
    // The app stores' reviewers cannot read a mailbox: their address's code is the one set for it, and nothing is
    // mailed. Tries, limits and single use are the same as for any code; the link alone never signs that address in.
    const review = config.storeReview !== null && body.code === true && email === config.storeReview.email ? config.storeReview : null;
    const code = body.code === true ? (review?.code ?? newCode()) : null;
    run(
      "INSERT INTO magic_links (token_hash, email, redirect, created_at, expires_at, source, code_hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
      sha256Hex(token),
      email,
      redirect,
      nowIso(),
      inMs(15 * MINUTE),
      source,
      code === null ? null : codeHashOf(email, code),
    );
    const link = `${config.publicUrl}/api/auth/email/callback?token=${token}`;
    if (review) return c.json({ ok: true });
    try {
      await sendMail(
        email,
        "Your Rodeo sign-in link",
        `Sign in to Rodeo:\n\n${link}\n\n${code === null ? "" : `Or type this code where you asked for it: ${spacedCode(code)}\n\n`}The link works once and expires in 15 minutes. If you did not ask for it, you can ignore this email.`,
      );
    } catch (err) {
      run("DELETE FROM magic_links WHERE token_hash = ?", sha256Hex(token));
      // The mail server refused this address (a mistyped domain, a mailbox that doesn't exist) or
      // it bounced: the person is told, so they don't wait for a link that was never sent. Any
      // address gets a link here, so this says nothing of who has an account.
      if (mailRefused(err)) fail(400, "That email address was refused. Check it for a typo.", "email_refused");
      // Our side failed (connection, sender, login): the attempts do not count, and the admins
      // get a report (mailHealth.ts files one for every send that fails).
      forgetHit(`email:${email}`);
      forgetHit(`ip:${clientIp(c)}`);
      fail(503, "The sign-in email couldn't be sent just now. Try again in a minute.", "email_unavailable");
    }
    return c.json({ ok: true });
  });

  // The code from the same email, typed on the page the link was asked for. A link opened in another
  // browser (Safari, when the sign-in began in an app's sheet) can't finish that sign-in; a code can.
  // Each wrong code counts against every waiting code of the address, and a code tried five times is spent.
  app.post("/api/auth/email/code", async (c) => {
    if (!config.emailAuth) fail(404, "Email sign-in is not set up on this server", "not_found");
    const body = await readJson(c);
    const email = normalizeEmail(body.email);
    if (!email) fail(400, BAD_CODE, "bad_code");
    if (!allowed(`code-email:${email}`, 10, HOUR) || !allowed(`code-ip:${clientIp(c)}`, 30, HOUR)) {
      fail(429, "Too many codes tried. Try again later.", "rate_limited");
    }
    const typed = typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "";
    if (!/^\d{6}$/.test(typed)) fail(400, BAD_CODE, "bad_code");
    const now = nowIso();
    const waiting = all<{ token_hash: string; code_hash: string; source: string | null }>(
      "SELECT token_hash, code_hash, source FROM magic_links WHERE email = ? AND used_at IS NULL AND expires_at > ? AND code_hash IS NOT NULL AND code_tries < ? ORDER BY created_at DESC",
      email,
      now,
      CODE_TRIES,
    );
    const want = codeHashOf(email, typed);
    const row = waiting.find((r) => safeEqual(r.code_hash, want));
    if (!row) {
      tx(() => {
        for (const r of waiting) {
          run(
            "UPDATE magic_links SET code_tries = code_tries + 1, used_at = CASE WHEN code_tries + 1 >= ? THEN ? ELSE used_at END WHERE token_hash = ? AND used_at IS NULL",
            CODE_TRIES,
            now,
            r.token_hash,
          );
        }
      });
      fail(400, BAD_CODE, "bad_code");
    }
    // the same single-use mark as the link's: two requests at once can't both win
    if (run("UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", now, row.token_hash) !== 1) {
      fail(400, BAD_CODE, "bad_code");
    }
    let user: UserRow;
    try {
      user = signInUser({ email, name: localPart(email), avatarUrl: null, source: sourceOf(row.source) });
    } catch {
      fail(400, BAD_CODE, "bad_code");
    }
    startSession(c, user.id);
    return c.json({ ok: true });
  });

  app.get("/api/auth/email/callback", (c) => {
    const token = c.req.query("token") ?? "";
    const row = token ? get<{ token_hash: string; email: string; redirect: string; expires_at: string; used_at: string | null; source: string | null }>(
      "SELECT * FROM magic_links WHERE token_hash = ?",
      sha256Hex(token),
    ) : undefined;
    const now = nowIso();
    if (!row || row.used_at !== null || row.expires_at <= now) {
      // an old link opened again where its own account is signed in already: nothing failed, so on to the editor
      if (row && currentUser(c)?.email === row.email) return c.redirect(appPath(safePath(row.redirect)), 302);
      return c.redirect(appPath("/?signin=failed"), 302);
    }
    const used = run("UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", now, row.token_hash);
    if (used !== 1) return c.redirect(appPath("/?signin=failed"), 302);
    let user: UserRow;
    try {
      user = signInUser({ email: row.email, name: localPart(row.email), avatarUrl: null, source: sourceOf(row.source) });
    } catch {
      return c.redirect(appPath("/?signin=failed"), 302);
    }
    startSession(c, user.id);
    return c.redirect(appPath(signedInPath(safePath(row.redirect))), 302);
  });

  // OAuth: the state and PKCE verifier wait in a short HttpOnly cookie.
  app.get("/api/auth/oauth/:provider", (c) => {
    const provider = c.req.param("provider");
    if (!isProvider(provider) || !config.oauth[provider]) fail(404, "That sign-in method is not set up", "not_found");
    const creds = config.oauth[provider] as OAuthApp;
    const state = newToken();
    const verifier = newToken();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = safePath(c.req.query("redirect"));
    // where in the editor the sign-in started waits with them, for the account it may make
    const saved = Buffer.from(JSON.stringify({ p: provider, s: state, v: verifier, r: redirect, f: sourceOf(c.req.query("from")) })).toString("base64url");
    setCookie(c, OAUTH_COOKIE, saved, { path: OAUTH_PATH, httpOnly: true, sameSite: "Lax", secure: config.secureCookies, maxAge: 600, ...(config.cookieDomain ? { domain: config.cookieDomain } : {}) });
    const spec = SPECS[provider];
    const url = new URL(spec.authUrl);
    url.searchParams.set("client_id", creds.clientId);
    url.searchParams.set("redirect_uri", callbackUrl(provider));
    if (provider !== "github") url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", spec.scope);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return c.redirect(url.toString(), 302);
  });

  app.get("/api/auth/oauth/:provider/callback", async (c) => {
    const provider = c.req.param("provider");
    if (!isProvider(provider) || !config.oauth[provider]) fail(404, "That sign-in method is not set up", "not_found");
    const raw = getCookie(c, OAUTH_COOKIE);
    expireCookie(c, OAUTH_COOKIE, OAUTH_PATH);
    const failed = () => c.redirect(appPath("/?signin=failed"), 302);
    if (c.req.query("error") || !raw) return failed();
    const code = c.req.query("code");
    const state = c.req.query("state");
    let saved: { p?: unknown; s?: unknown; v?: unknown; r?: unknown; f?: unknown };
    try {
      saved = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as typeof saved;
    } catch {
      return failed();
    }
    if (!code || !state || saved.p !== provider || saved.s !== state || typeof saved.v !== "string") return failed();
    try {
      const profile = await exchangeCode(provider, config.oauth[provider] as OAuthApp, code, saved.v);
      const email = normalizeEmail(profile.email);
      if (!email) throw new Error("the provider's email address is not usable");
      const user = signInUser({
        email,
        name: cleanLine(profile.name, 80),
        avatarUrl: profile.avatarUrl,
        provider,
        subject: profile.subject,
        source: sourceOf(saved.f),
      });
      startSession(c, user.id);
      return c.redirect(appPath(signedInPath(safePath(saved.r))), 302);
    } catch (e) {
      console.error(`[oauth ${provider}]`, e instanceof Error ? e.message : e);
      return failed();
    }
  });

  app.post("/api/auth/logout", (c) => {
    signOut(c);
    return c.body(null, 204);
  });
}
