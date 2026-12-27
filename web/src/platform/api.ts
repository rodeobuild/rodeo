// Client for the openvwx server (docs/PLATFORM.md). Calls go to /api on this
// site (Vite proxies it to the server in development). serverConfig() is null
// when there is no server, as on a static host: features then stay hidden.

import type {
  AdminEngagement,
  AdminGeo,
  AdminLive,
  AdminLogEntry,
  AdminOverview,
  AdminPayments,
  AdminRevenue,
  AdminSendFilter,
  AdminSends,
  AdminSettings,
  AdminSystem,
  AdminUsage,
  AdminUser,
  AdminWallName,
  AdminUserDetail,
  AdminUserFilter,
  AdminUserSort,
  AiCreditInfo,
  Announcement,
  CloudFile,
  Comment,
  ErrorReport,
  ErrorReportGroup,
  Feedback,
  FeedbackNotified,
  FeedbackNotify,
  FeedbackSent,
  Funding,
  Invite,
  Member,
  NewComment,
  NewFeedback,
  NewRenderJob,
  RenderJob,
  Role,
  ServerConfig,
  Share,
  SharedFile,
  SignInSource,
  Sponsor,
  SponsorLogo,
  User,
  Version,
  WallKind,
  MailAlias,
  MailFolder,
  MailSend,
  MailSent,
  MailTest,
  MailSettings,
  MailThread,
  MailThreadFull,
  MailThreadPage,
  MailView,
} from "./protocol.ts";

import { inShell } from "./shell.ts";
import { accessToken, appServer, appSignOut, serverUrl } from "./shellNet.ts";

const BASE = "/api";

/** How long the config may take: a server that accepts the connection and never answers must not hold up every server feature. */
const CONFIG_TIMEOUT_MS = 8000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** the answer was not the server's own JSON: a proxy in front of it answered (a deploy swapping containers) */
    readonly proxied = false,
  ) {
    super(message);
  }
}

/**
 * How a call that fails for a moment is tried again (a deploy: the proxy answers 502/503/504 or drops
 * the connection for some seconds). Tests shorten these.
 */
export const retryTiming = {
  /** the whole time a retried call may take, from its first try */
  forMs: 45_000,
  /** the first wait between tries, doubled each time up to maxWaitMs */
  firstWaitMs: 400,
  maxWaitMs: 8000,
  /** a part whose upload makes no progress for this long is cut off and sent again */
  stallMs: 30_000,
};

/**
 * Whether a failed call is one a retry can mend: no answer at all (status 0), the proxy's 502, 503,
 * 504 or 520-527, or a 404 that was not the server's own JSON (a proxy's page for a route it has lost).
 * A 4xx or 5xx answer from the server itself is final.
 */
export function transientFailure(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504) return true;
  if (err.status >= 520 && err.status <= 527) return true;
  return err.status === 404 && err.proxied;
}

/** Runs `attempt` again for a transient failure until retryTiming.forMs has passed from the first try. */
export async function retrying<T>(attempt: () => Promise<T>): Promise<T> {
  const until = Date.now() + retryTiming.forMs;
  for (let n = 0; ; n++) {
    try {
      return await attempt();
    } catch (err) {
      if (!transientFailure(err) || Date.now() >= until) throw err;
      await pause(Math.min(retryTiming.maxWaitMs, retryTiming.firstWaitMs * 2 ** n));
    }
  }
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

type Body = unknown;

/**
 * A call to the server. With `retry` (only for reads, which are safe to ask twice) a transient failure
 * is tried again for up to retryTiming.forMs; other calls are tried once, since a lost answer to a
 * change would be a second change. Callers that poll, or that must answer fast, leave it off.
 */
export function request(method: string, path: string, body?: Body, headers: Record<string, string> = {}, retry = false): Promise<Response> {
  return retry ? retrying(() => requestOnce(method, path, body, headers)) : requestOnce(method, path, body, headers);
}

async function requestOnce(method: string, path: string, body?: Body, headers: Record<string, string> = {}): Promise<Response> {
  const h: Record<string, string> = { "X-Requested-With": "openvwx", ...headers };
  let payload: BodyInit | undefined;
  if (body instanceof Uint8Array) {
    // sent as is, not as a Blob: the browser's store for Blobs fills up long before memory does
    payload = body as Uint8Array<ArrayBuffer>;
    h["Content-Type"] ??= "application/octet-stream";
  } else if (body instanceof Blob) {
    payload = body;
    h["Content-Type"] ??= body.type || "application/octet-stream";
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers: h, body: payload, credentials: "include" });
  } catch {
    throw new ApiError("The Rodeo server could not be reached", 0, "network");
  }
  if (!res.ok) {
    let message = plainStatus(res.status, res.statusText);
    let code: string | undefined;
    let proxied = true;
    try {
      const j = (await res.json()) as { error?: string; code?: string };
      if (j.error) message = j.error;
      code = j.code;
      proxied = false;
    } catch {
      // not JSON: a proxy in front answered (Cloudflare's own pages are HTML)
    }
    throw new ApiError(message, res.status, code, proxied);
  }
  return res;
}

/** What a status means when the answer isn't the server's own JSON. */
function plainStatus(status: number, statusText: string): string {
  if (status === 413) return "It is too large for the server to take";
  if (status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 527)) {
    return `The Rodeo server didn't answer (${status}). Try again in a minute`;
  }
  return `${status} ${statusText}`.trim();
}

/**
 * request() and json() for a body whose going out is watched: fetch says nothing until the answer,
 * so a part on a slow line showed no progress for its whole length. `onSent` hears how many of
 * the body's bytes have gone. Fails as request() does.
 */
async function sendWatched<T>(method: string, path: string, body: Blob | Uint8Array, headers: Record<string, string>, onSent: (sent: number) => void): Promise<T> {
  // in the app the request goes to the server's own address, with the app's token in place of the cookie
  const bearer = await accessToken();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, serverUrl(BASE + path));
    xhr.withCredentials = !inShell();
    const type = body instanceof Blob && body.type ? body.type : "application/octet-stream";
    const auth: Record<string, string> = bearer ? { Authorization: `Bearer ${bearer}` } : {};
    for (const [k, v] of Object.entries({ "X-Requested-With": "openvwx", "Content-Type": type, ...headers, ...auth })) xhr.setRequestHeader(k, v);
    // a connection that stops moving (no progress, no answer) is cut off and reported as a dropped one, so the
    // part is sent again; the watchdog is armed from the start and again after each bit of progress
    let watchdog = 0;
    const arm = (): void => {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(() => xhr.abort(), retryTiming.stallMs);
    };
    const done = (): void => window.clearTimeout(watchdog);
    arm();
    xhr.upload.onprogress = (e) => {
      arm();
      onSent(e.loaded);
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => {
      done();
      reject(new ApiError("The Rodeo server could not be reached", 0, "network"));
    };
    xhr.onload = () => {
      done();
      let answer: { error?: string; code?: string } | null = null;
      try {
        answer = JSON.parse(xhr.responseText) as { error?: string; code?: string };
      } catch {
        // not JSON: a proxy in front answered (Cloudflare's own pages are HTML)
      }
      if (xhr.status >= 200 && xhr.status < 300 && answer) resolve(answer as T);
      else reject(new ApiError(answer?.error ?? plainStatus(xhr.status, xhr.statusText), xhr.status, answer?.code, answer === null));
    };
    xhr.send(body as Blob | Uint8Array<ArrayBuffer>);
  });
}

/** Upload progress: bytes sent so far, of the whole. */
export type Progress = (sent: number, total: number) => void;

/**
 * Bytes larger than this go up in parts (POST /uploads), each this size at most: a proxy in front
 * may refuse a large request outright (Cloudflare takes 100 MB at most), and parts show progress.
 */
const PART = 8 * 1024 * 1024;
/** how long a part that fails is tried again: a deploy swaps the server in about 30 s */
const PART_FOR_MS = 60_000;
/** how long a report's file part is tried again: a few minutes, so a slow line or a long deploy is ridden out */
const REPORT_PART_FOR_MS = 5 * 60_000;
/** the most a part's tries may take in all, however many bytes move: no part is sent for ever */
const PART_HARD_MS = 60 * 60_000;
/** the smallest part a slow line is sent in */
const PART_MIN = 256 * 1024;
/** a part that took longer than this lowers the next part's size; one quicker than FAST_PART_MS raises it */
const SLOW_PART_MS = 20_000;
const FAST_PART_MS = 6_000;

/**
 * The size of each next part, from how the last ones went: a line that takes a part slowly gets smaller parts (a part
 * cut off by a stall, or still going when a proxy gives up on it, costs less to send again), and a quick line gets
 * back to the largest. Parts start at PART, the largest.
 */
export function partPacer(max = PART) {
  let size = max;
  return {
    size: (): number => size,
    took(bytes: number, ms: number): void {
      if (ms > SLOW_PART_MS) size = Math.max(PART_MIN, Math.floor(size / 2));
      else if (ms < FAST_PART_MS && bytes >= size) size = Math.min(max, size * 2);
    },
  };
}

function megabytes(n: number): string {
  return `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;
}

/**
 * A new id for one save. The server keeps the version it made under it (X-Save-Id), so a save sent
 * again after its answer was lost is not stored twice.
 */
function newSaveId(): string {
  return crypto.randomUUID();
}

/**
 * Sends a drawing's or a job's bytes for `method path`: in one request when small, else in parts
 * first and then the call itself with X-Upload-Id. Bytes larger than the server takes fail at once.
 * `keyed` (saves and new drawings) gives the call a save id and tries it again for a transient
 * failure: the server answers a repeat with the version the first call made. Other calls are sent once.
 */
export async function sendBytes(
  method: string,
  path: string,
  bytes: Uint8Array | Blob,
  what: string,
  headers: Record<string, string>,
  onProgress?: Progress,
  keyed = false,
): Promise<Response> {
  const size = bytes instanceof Blob ? bytes.size : bytes.length;
  const max = (await serverConfig())?.maxUploadBytes;
  if (max && size > max) {
    throw new ApiError(`${what} is ${megabytes(size)}, more than the ${megabytes(max)} the cloud takes`, 413, "too_large");
  }
  onProgress?.(0, size);
  const all = keyed ? { ...headers, "X-Save-Id": newSaveId() } : headers;
  if (size <= PART) {
    const res = keyed ? await retrying(() => request(method, path, bytes, all)) : await request(method, path, bytes, all);
    onProgress?.(size, size);
    return res;
  }
  for (let restart = 0; ; restart++) {
    const { id } = await retrying(() => json<{ id: string }>("POST", "/uploads", undefined, { "X-Upload-Size": String(size) }));
    // each part is cut from the bytes as it goes: a large drawing made into one Blob can be more than
    // the browser's store for Blobs holds (ERR_BLOB_OUT_OF_MEMORY part way through the upload)
    let sent = 0;
    const pacer = partPacer();
    while (sent < size) {
      const from = sent;
      const n = pacer.size();
      const part = bytes instanceof Blob ? bytes.slice(from, from + n) : bytes.subarray(from, from + n);
      const began = Date.now();
      sent = await sendPart(`/uploads/${encodeURIComponent(id)}`, from, part, {}, (k) => onProgress?.(from + k, size));
      pacer.took(sent - from, Date.now() - began);
      onProgress?.(sent, size);
    }
    const last = { ...all, "X-Upload-Id": id };
    try {
      return keyed ? await retrying(() => request(method, path, undefined, last)) : await request(method, path, undefined, last);
    } catch (err) {
      // the upload is gone (the server restarted before the call took it): a save sent again from its
      // first part is still one save, since the server answers a repeat it already made
      if (keyed && restart < 2 && err instanceof ApiError && err.code === "upload_expired") continue;
      throw err;
    }
  }
}

/**
 * Sends one part at `offset` to `at` (an upload, or a report's file), telling `onSent` how much of
 * it has gone (counted from the part's start). A part that fails is sent again while it keeps getting
 * further: it gives up after `forMs` without a byte more than before (a stall, not the part's length,
 * decides), or after PART_HARD_MS in all. Each try starts from where the server says it got to, so a part that
 * arrived though its answer didn't is not sent twice. Resolves with how much has arrived.
 */
async function sendPart(
  at: string,
  offset: number,
  part: Blob | Uint8Array,
  headers: Record<string, string> = {},
  onSent: (sent: number) => void = () => undefined,
  forMs = PART_FOR_MS,
): Promise<number> {
  const began = Date.now();
  // when the part last got further than ever before: bytes sent again after a refusal are no progress
  let moved = began;
  let furthest = offset;
  const reached = (at: number): void => {
    if (at <= furthest) return;
    furthest = at;
    moved = Date.now();
  };
  const end = offset + (part instanceof Blob ? part.size : part.length);
  // where the next try starts, and the bytes still to send from there
  let from = offset;
  let rest: Blob | Uint8Array = part;
  for (let attempt = 1; ; attempt++) {
    const start = from;
    try {
      return (
        await sendWatched<{ size: number }>("PUT", `${at}?offset=${start}`, rest, headers, (n) => {
          reached(start + n);
          onSent(start - offset + n);
        })
      ).size;
    } catch (err) {
      // a 409 is the server busy with a part, or not at the offset sent: asking where it is settles which
      const again = transientFailure(err) || (err instanceof ApiError && err.status === 409);
      const now = Date.now();
      if (!again || now - moved >= forMs || now - began >= PART_HARD_MS) throw err;
      await pause(Math.min(retryTiming.maxWaitMs, retryTiming.firstWaitMs * 2 ** (attempt - 1)));
      let size: number;
      try {
        size = (await json<{ size: number }>("GET", at, undefined, headers)).size;
      } catch (ask) {
        // asking failed too (the proxy again): the part is sent once more from where it was
        if (transientFailure(ask)) continue;
        throw ask;
      }
      if (size >= end) return size;
      if (size < offset) throw err;
      if (size > from) {
        reached(size);
        onSent(size - offset);
        from = size;
        rest = part instanceof Blob ? part.slice(size - offset) : part.subarray(size - offset);
      }
    }
  }
}

export async function json<T>(method: string, path: string, body?: Body, headers?: Record<string, string>, retry = false): Promise<T> {
  return (await (await request(method, path, body, headers, retry)).json()) as T;
}

export async function bytesOf(res: Response): Promise<Uint8Array> {
  return new Uint8Array(await res.arrayBuffer());
}

// ---- server and signed-in user ---------------------------------------------------

let config: Promise<ServerConfig | null> | null = null;

/**
 * What the server offers, or null with no server (fetched once).
 *
 * The app has no server at its own address. Signed out it asks nothing anywhere: null at once, and
 * everything that waits on the config stays off. Signed in (platform/shellNet.ts) it asks the Rodeo
 * server, and takes from the answer what works in an app (forApp). An answer that didn't come (no
 * connection) is asked for again the next time, not kept as "no server" for the whole run.
 */
export function serverConfig(): Promise<ServerConfig | null> {
  if (inShell()) {
    if (!appServer()) {
      configUnanswered = false;
      return Promise.resolve(null);
    }
    config ??= accessToken().then((bearer) => {
      if (bearer !== null) return fetchConfig().then((cfg) => (cfg ? forApp(cfg) : null));
      // signed out, the app asks nothing: no server, for now, and not an unanswered one
      configUnanswered = false;
      return null;
    });
    const asked = config;
    void asked.then((cfg) => {
      if (cfg === null && config === asked) config = null;
    });
    return asked;
  }
  config ??= fetchConfig();
  const asked = config;
  // no answer (a deploy restarting the server, the network) is not "no server": the next call asks again
  void asked.then((cfg) => {
    if (cfg === null && configUnanswered && config === asked) config = null;
  });
  return asked;
}

/** Whether the last ask for the config went unanswered (a timeout, no connection, the server failing), where a static host with no server answers with a page. */
let configUnanswered = false;

/** Whether the config's last ask went unanswered, so asking again later may find the server. */
export function serverUnanswered(): boolean {
  return configUnanswered;
}

function fetchConfig(): Promise<ServerConfig | null> {
  return fetch(`${BASE}/config`, { credentials: "include", signal: AbortSignal.timeout(CONFIG_TIMEOUT_MS) })
    .then(async (r) => {
      configUnanswered = r.status >= 500;
      return r.ok && (r.headers.get("content-type") ?? "").includes("json") ? ((await r.json()) as ServerConfig) : null;
    })
    .catch(() => {
      // a timeout or no connection reads as no server for now
      configUnanswered = true;
      return null;
    });
}

/** Forgets the config in hand, so the next serverConfig() asks again: the app signed in or out. */
export function forgetServerConfig(): void {
  config = null;
}

/**
 * The server's config as an app can use it. Left out: signing in with the page's own forms and
 * windows (the shell signs in, platform/shellNet.ts); buying a plan (a page the app can't go to, and
 * on a phone or tablet the store's own rule); editing together and agents from outside (their
 * sockets sign in by cookie); the drive pickers (pop-up windows); donations, the sponsor and the ad;
 * cloud renders (untried from an app).
 */
export function forApp(cfg: ServerConfig): ServerConfig {
  return {
    ...cfg,
    auth: { email: true, oauth: [] },
    billing: false,
    collab: false,
    drives: { google: null, microsoft: null },
    funding: null,
    sponsor: null,
    sponsorContact: null,
    sponsorLogos: [],
    carbon: null,
    render: null,
  };
}

let user: User | null = null;
let userKnown = false;
const userListeners = new Set<(u: User | null) => void>();

/** The signed-in user as last fetched (null: signed out, or not fetched yet). */
export function currentUser(): User | null {
  return user;
}

/** Whether refreshUser() has answered at least once. */
export function userLoaded(): boolean {
  return userKnown;
}

/** Calls `fn` now and whenever the signed-in user changes; returns a function that stops it. */
export function onUser(fn: (u: User | null) => void): () => void {
  userListeners.add(fn);
  fn(user);
  return () => userListeners.delete(fn);
}

function setUser(u: User | null): void {
  user = u;
  userKnown = true;
  for (const fn of [...userListeners]) fn(u);
}

let refreshing: Promise<User | null> | null = null;

/** how long to wait before asking /me again after it went unanswered, one after another */
const ME_RETRY_MS = [2000, 5000, 15_000, 60_000];
let meRetries = 0;
let meRetry: number | null = null;

/**
 * Fetches who is signed in (null with no server or when signed out). /me answers null for someone
 * signed out, so a failure (a deploy restarting the server, the network) says nothing about who is:
 * the user known before stays, and with none known yet it stays unknown (userLoaded false, so
 * nothing offers a sign-in to someone signed in) and is asked again in a while.
 */
export function refreshUser(): Promise<User | null> {
  refreshing = (async () => {
    if (!(await serverConfig())) {
      // a server that didn't answer says nothing about who is signed in: unknown, as before
      if (!configUnanswered) setUser(null);
      return user;
    }
    try {
      setUser((await json<{ user: User | null }>("GET", "/me")).user);
      meRetries = 0;
    } catch {
      if (!userKnown && meRetry === null && meRetries < ME_RETRY_MS.length) {
        meRetry = window.setTimeout(() => {
          meRetry = null;
          void refreshUser();
        }, ME_RETRY_MS[meRetries++]);
      }
    }
    return user;
  })();
  return refreshing;
}

/** The signed-in user once the first fetch has answered (a link opened at page load waits for it). */
export function userReady(): Promise<User | null> {
  if (userKnown) return Promise.resolve(user);
  return refreshing ?? refreshUser();
}

/** The current page, as a redirect target after signing in. */
function here(): string {
  return location.pathname + location.search;
}

export const account = {
  async rename(name: string): Promise<User> {
    const { user: u } = await json<{ user: User }>("PATCH", "/me", { name });
    setUser(u);
    return u;
  },
  async deleteAccount(): Promise<void> {
    await request("DELETE", "/me");
    setUser(null);
  },
  /** Emails a sign-in link; `from` is where in the editor the sign-in was started (kept on an account it makes). */
  emailSignIn: (email: string, redirect = here(), from: SignInSource = "other"): Promise<{ ok: true }> => json("POST", "/auth/email", { email, redirect, from }),
  /** Where to send the browser to sign in with a provider; `from` as for emailSignIn. */
  oauthUrl: (provider: string, redirect = here(), from: SignInSource = "other"): string =>
    `${BASE}/auth/oauth/${encodeURIComponent(provider)}?redirect=${encodeURIComponent(redirect)}&from=${encodeURIComponent(from)}`,
  async logout(): Promise<void> {
    // the app's sign-in is the shell's to end: it tells the server and forgets its tokens
    if (appServer()) {
      await appSignOut();
      forgetServerConfig();
    } else await request("POST", "/auth/logout");
    setUser(null);
  },
};

// ---- drawings ------------------------------------------------------------------

export interface Content {
  readonly bytes: Uint8Array;
  readonly versionId: string;
  /** the last live-collaboration change the version holds (0: none) */
  readonly collabSeq: number;
}

/** Tries for a drawing's bytes when the connection drops: the first, then two more (the second and third resume). */
const CONTENT_TRIES = 3;

/** The code of the error a drawing's download gives when every try was cut off part way. */
export const DOWNLOAD_STOPPED = "dropped";

/** A body that ended before the length its answer declared: the connection dropped, as a failed read does. */
class BodyEndedEarly extends Error {}

/**
 * A drawing's bytes. A download the connection drops (the request fails, or the body stream errors or
 * ends before the declared length) is retried for the rest with `Range: bytes=N-`, from the bytes already
 * held; a 4xx or 5xx answer is not retried. When the version changes between the tries the drawing is
 * fetched again from its first byte. Gives DOWNLOAD_STOPPED when every try is cut off.
 */
async function drawingContent(path: string): Promise<Content> {
  // the drawing's bytes so far: written straight into one array of the drawing's length when the answer
  // states it (a large drawing is not held twice), else kept as the parts that came
  let sized: Uint8Array | null = null;
  const parts: Uint8Array[] = [];
  let received = 0;
  let head: { versionId: string; collabSeq: number } | null = null;
  /** the answer stated the drawing's length, so a cut-off download can ask for the rest */
  let resumable = false;
  for (let attempt = 1; ; attempt++) {
    try {
      let res = await request("GET", path, undefined, received > 0 ? { Range: `bytes=${received}-` } : {}, true);
      if (received > 0 && (res.status !== 206 || res.headers.get("X-Version-Id") !== head?.versionId)) {
        // the server sent the whole drawing again, or another version: the bytes held are no part of it
        received = 0;
        res = await request("GET", path, undefined, {}, true);
      }
      const versionId = res.headers.get("X-Version-Id") ?? "";
      const collabSeq = Number(res.headers.get("X-Collab-Seq") ?? 0);
      head = { versionId, collabSeq };
      const range = res.status === 206 ? /\/(\d+)$/.exec(res.headers.get("Content-Range") ?? "") : null;
      // a body something on the way compressed states its compressed length, not the drawing's: its length is then not known
      const encoded = !["", "identity"].includes((res.headers.get("Content-Encoding") ?? "").trim().toLowerCase());
      const whole = encoded ? -1 : range ? Number(range[1]) : Number(res.headers.get("Content-Length") ?? -1);
      resumable = whole >= 0;
      if (received === 0) {
        sized = whole >= 0 ? new Uint8Array(whole) : null;
        parts.length = 0;
      }
      if (!res.body) throw new Error("the drawing came with no body");
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (sized && received + value.length > sized.length) {
          // more came than the answer said: the bytes are kept as parts from here, and the stated length is not gone by
          parts.length = 0;
          parts.push(sized.slice(0, received));
          sized = null;
          resumable = false;
        }
        if (sized) sized.set(value, received);
        else parts.push(value);
        received += value.length;
      }
      if (sized && received < whole) throw new BodyEndedEarly("the drawing's body ended early");
      if (sized) return { bytes: sized, versionId, collabSeq };
      const bytes = new Uint8Array(received);
      let at = 0;
      for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
      }
      return { bytes, versionId, collabSeq };
    } catch (err) {
      // a 4xx or 5xx answer, or a bug in this code, is not a dropped connection; a failed read of the
      // body is a TypeError in every browser ("Load failed" in Safari)
      const dropped = (err instanceof ApiError && err.status === 0) || err instanceof TypeError || err instanceof BodyEndedEarly;
      if (!dropped) throw err;
      if (attempt >= CONTENT_TRIES) throw new ApiError("The download stopped part way (the connection dropped).", 0, DOWNLOAD_STOPPED);
      // without a length to go by, the rest can't be asked for: the next try starts from the first byte
      if (!resumable) received = 0;
      await new Promise((resolve) => window.setTimeout(resolve, 700 * attempt));
    }
  }
}

export const files = {
  list: async (): Promise<CloudFile[]> => (await json<{ files: CloudFile[] }>("GET", "/files", undefined, undefined, true)).files,
  create: async (bytes: Uint8Array, name: string, onProgress?: Progress): Promise<CloudFile> => {
    const res = await sendBytes("POST", "/files", bytes, "The drawing", { "X-File-Name": encodeURIComponent(name) }, onProgress, true);
    return ((await res.json()) as { file: CloudFile }).file;
  },
  get: (id: string): Promise<{ file: CloudFile; members: Member[] }> => json("GET", `/files/${id}`, undefined, undefined, true),
  rename: async (id: string, name: string): Promise<CloudFile> => (await json<{ file: CloudFile }>("PATCH", `/files/${id}`, { name })).file,
  remove: async (id: string): Promise<void> => void (await request("DELETE", `/files/${id}`)),
  async content(id: string, versionId?: string): Promise<Content> {
    return drawingContent(`/files/${id}/content${versionId ? `?version=${encodeURIComponent(versionId)}` : ""}`);
  },
  /** Saves a new version; `baseVersion` makes it fail with code "conflict" if someone saved since. */
  save: async (
    id: string,
    bytes: Uint8Array,
    opts: { baseVersion?: string; label?: string; collabSeq?: number; autosave?: "keep" | "replace"; onProgress?: Progress } = {},
  ): Promise<{ file: CloudFile; version: Version }> => {
    const headers: Record<string, string> = {};
    if (opts.baseVersion) headers["X-Base-Version"] = opts.baseVersion;
    if (opts.label) headers["X-Version-Label"] = encodeURIComponent(opts.label);
    if (opts.collabSeq !== undefined) headers["X-Collab-Seq"] = String(opts.collabSeq);
    if (opts.autosave) headers["X-Autosave"] = opts.autosave;
    const res = await sendBytes("PUT", `/files/${id}/content`, bytes, "The drawing", headers, opts.onProgress, true);
    return (await res.json()) as { file: CloudFile; version: Version };
  },
  versions: async (id: string): Promise<Version[]> => (await json<{ versions: Version[] }>("GET", `/files/${id}/versions`, undefined, undefined, true)).versions,
  restore: (id: string, versionId: string): Promise<{ file: CloudFile; version: Version }> =>
    json("POST", `/files/${id}/versions/${versionId}/restore`),
  labelVersion: async (id: string, versionId: string, label: string): Promise<Version> =>
    (await json<{ version: Version }>("PATCH", `/files/${id}/versions/${versionId}`, { label })).version,
  putThumbnail: async (id: string, png: Blob): Promise<void> => void (await request("PUT", `/files/${id}/thumbnail`, png, { "Content-Type": "image/png" })),
  thumbnailUrl: (id: string, bust = ""): string => `${BASE}/files/${id}/thumbnail${bust ? `?v=${encodeURIComponent(bust)}` : ""}`,
};

// ---- sharing ---------------------------------------------------------------------

export const sharing = {
  members: async (id: string): Promise<Member[]> => (await json<{ members: Member[] }>("GET", `/files/${id}/members`, undefined, undefined, true)).members,
  setRole: async (id: string, userId: string, role: Role): Promise<Member> =>
    (await json<{ member: Member }>("PATCH", `/files/${id}/members/${userId}`, { role })).member,
  removeMember: async (id: string, userId: string): Promise<void> => void (await request("DELETE", `/files/${id}/members/${userId}`)),
  invite: async (id: string, role: Exclude<Role, "owner">, email?: string): Promise<Invite> =>
    (await json<{ invite: Invite }>("POST", `/files/${id}/invites`, { role, email })).invite,
  inviteInfo: (token: string): Promise<{ fileName: string; role: Role; inviterName: string }> => json("GET", `/invites/${token}`),
  acceptInvite: async (token: string): Promise<CloudFile> => (await json<{ file: CloudFile }>("POST", `/invites/${token}/accept`)).file,
  shares: async (id: string): Promise<Share[]> => (await json<{ shares: Share[] }>("GET", `/files/${id}/shares`)).shares,
  createShare: async (id: string, allowDownload: boolean): Promise<Share> =>
    (await json<{ share: Share }>("POST", `/files/${id}/shares`, { allowDownload })).share,
  revokeShare: async (token: string): Promise<void> => void (await request("DELETE", `/shares/${token}`)),
  shared: (token: string): Promise<SharedFile> => json("GET", `/s/${token}`, undefined, undefined, true),
  sharedContent: (token: string): Promise<Content> => drawingContent(`/s/${token}/content`),
};

// ---- crit mode -------------------------------------------------------------------

export const comments = {
  list: async (fileId: string): Promise<Comment[]> => (await json<{ comments: Comment[] }>("GET", `/files/${fileId}/comments`, undefined, undefined, true)).comments,
  add: async (fileId: string, c: NewComment): Promise<Comment> => (await json<{ comment: Comment }>("POST", `/files/${fileId}/comments`, c)).comment,
  update: async (id: string, patch: { body?: string; resolved?: boolean }): Promise<Comment> =>
    (await json<{ comment: Comment }>("PATCH", `/comments/${id}`, patch)).comment,
  remove: async (id: string): Promise<void> => void (await request("DELETE", `/comments/${id}`)),
  uploadAudio: async (fileId: string, audio: Blob): Promise<string> => (await json<{ id: string }>("POST", `/files/${fileId}/audio`, audio)).id,
  audioUrl: (id: string): string => `${BASE}/audio/${id}`,
};

// ---- supporter plan and funding -------------------------------------------------

export const billing = {
  checkout: async (interval: "month" | "year"): Promise<string> => (await json<{ url: string }>("POST", "/billing/checkout", { interval })).url,
  portal: async (): Promise<string> => (await json<{ url: string }>("POST", "/billing/portal")).url,
  /** a Checkout page for an AI credit top-up of `amount` (one the server sells) */
  topUp: async (amount: number): Promise<string> => (await json<{ url: string }>("POST", "/billing/credit", { amount })).url,
  credit: (): Promise<AiCreditInfo> => json<AiCreditInfo>("GET", "/ai/credit"),
  setFunding: async (f: Funding): Promise<void> => void (await request("PUT", "/admin/funding", f)),
  setSponsor: async (s: Sponsor | null): Promise<void> => void (await request("PUT", "/admin/sponsor", s)),
  /** the website sponsors' logos, in the order shown */
  setSponsorLogos: async (logos: readonly SponsorLogo[]): Promise<void> => void (await request("PUT", "/admin/sponsor-logos", logos)),
  /** where sponsor enquiries go: an email or web address, or "" for none */
  setSponsorContact: async (contact: string): Promise<void> => void (await request("PUT", "/admin/sponsor-contact", { contact })),
  setAnnouncements: async (list: readonly Announcement[]): Promise<void> => void (await request("PUT", "/admin/announcements", list)),
};

export const renders = {
  /** Starts a cloud render of a packed job (features/render/pack.ts). */
  start: async (job: NewRenderJob, pack: Blob, onProgress?: Progress): Promise<RenderJob> => {
    const headers = { "X-Render-Job": encodeURIComponent(JSON.stringify(job)), "Content-Type": "application/octet-stream" };
    const res = await sendBytes("POST", "/render/jobs", pack, "The model", headers, onProgress);
    return ((await res.json()) as { job: RenderJob }).job;
  },
  list: async (): Promise<RenderJob[]> => (await json<{ jobs: RenderJob[] }>("GET", "/render/jobs")).jobs,
  get: async (id: string): Promise<RenderJob> => (await json<{ job: RenderJob }>("GET", `/render/jobs/${encodeURIComponent(id)}`)).job,
  /** finish keeps the picture in hand; cancel discards it */
  stop: async (id: string, mode: "finish" | "cancel"): Promise<RenderJob> =>
    (await json<{ job: RenderJob }>("POST", `/render/jobs/${encodeURIComponent(id)}/stop`, { mode })).job,
  remove: async (id: string): Promise<void> => void (await request("DELETE", `/render/jobs/${encodeURIComponent(id)}`)),
  picture: async (id: string, n: number): Promise<Blob> => (await request("GET", `/render/jobs/${encodeURIComponent(id)}/pictures/${n}`)).blob(),
};

export const feedback = {
  /** `website` is the form's hidden bot trap: people leave it empty */
  /** Sends a report; what it attaches follows with the answer's token (screenshot, file). */
  send: async (f: NewFeedback & { readonly website: string }): Promise<FeedbackSent> => json<FeedbackSent>("POST", "/feedback", f),
  screenshot: async (sent: FeedbackSent, picture: Blob): Promise<void> =>
    void (await request("PUT", `/feedback/${encodeURIComponent(sent.id)}/screenshot`, picture, { "X-Feedback-Token": sent.token ?? "" })),
  /**
   * Sends a report's file in parts, saying how far it has got; `signal` stops it between parts. With
   * `resume`, it asks first how much has arrived and goes on from there (sending again after it stopped).
   */
  async file(sent: FeedbackSent, bytes: Blob | Uint8Array, onProgress?: Progress, signal?: AbortSignal, resume = false): Promise<void> {
    const at = `/feedback/${encodeURIComponent(sent.id)}/file`;
    const headers = { "X-Feedback-Token": sent.token ?? "" };
    const size = bytes instanceof Blob ? bytes.size : bytes.length;
    let done = resume ? (await json<{ size: number }>("GET", at, undefined, headers)).size : 0;
    onProgress?.(done, size);
    const pacer = partPacer();
    while (done < size) {
      signal?.throwIfAborted();
      const from = done;
      const n = pacer.size();
      // a part's bytes, read first: a desktop file kept on disk (app/shellFiles.ts) is a Blob only to
      // the page, and XHR would send it empty
      const part = bytes instanceof Blob ? new Uint8Array(await bytes.slice(from, from + n).arrayBuffer()) : bytes.subarray(from, from + n);
      const began = Date.now();
      done = await sendPart(at, from, part, headers, (k) => onProgress?.(from + k, size), REPORT_PART_FOR_MS);
      pacer.took(done - from, Date.now() - began);
      onProgress?.(done, size);
    }
  },
  /** Where an admin's browser reads a report's screenshot and file. */
  screenshotUrl: (id: string): string => `${BASE}/admin/feedback/${encodeURIComponent(id)}/screenshot`,
  fileUrl: (id: string): string => `${BASE}/admin/feedback/${encodeURIComponent(id)}/file`,
  list: async (): Promise<Feedback[]> => (await json<{ feedback: Feedback[] }>("GET", "/admin/feedback")).feedback,
  setStatus: async (id: string, status: Feedback["status"]): Promise<Feedback> =>
    (await json<{ feedback: Feedback }>("PATCH", `/admin/feedback/${encodeURIComponent(id)}`, { status })).feedback,
  remove: async (id: string): Promise<void> => void (await request("DELETE", `/admin/feedback/${encodeURIComponent(id)}`)),
  /** Emails everyone waiting on a failure that their file opens now, and marks its reports done. */
  notify: async (n: FeedbackNotify): Promise<FeedbackNotified> => json<FeedbackNotified>("POST", "/admin/feedback/notify", n),
};

/** The admin page's Mail tab: the mailbox the rodeo.build addresses receive into (admins only). */
export const mailbox = {
  threads: async (view: MailView, opts: { q?: string; before?: string | null } = {}): Promise<MailThreadPage> => {
    const query = new URLSearchParams({ view });
    if (opts.q) query.set("q", opts.q);
    if (opts.before) query.set("before", opts.before);
    return json<MailThreadPage>("GET", `/admin/mail/threads?${query}`);
  },
  /** the conversation with every message; reading it marks it read */
  thread: async (id: string): Promise<MailThreadFull> => json<MailThreadFull>("GET", `/admin/mail/threads/${encodeURIComponent(id)}`),
  update: async (id: string, change: { folder?: MailFolder; unread?: boolean; starred?: boolean }): Promise<MailThread> =>
    (await json<{ thread: MailThread }>("PATCH", `/admin/mail/threads/${encodeURIComponent(id)}`, change)).thread,
  /** deletes for good (only a conversation in the trash) */
  remove: async (id: string): Promise<void> => void (await request("DELETE", `/admin/mail/threads/${encodeURIComponent(id)}`)),
  send: async (m: MailSend): Promise<MailSent> => json<MailSent>("POST", "/admin/mail/send", m),
  settings: async (): Promise<MailSettings> => json<MailSettings>("GET", "/admin/mail/settings"),
  saveSettings: async (s: { aliases: readonly MailAlias[]; signature: string }): Promise<MailSettings> => json<MailSettings>("PUT", "/admin/mail/settings", s),
  /** where the admin's browser downloads an attachment, and a message as its .eml */
  attachmentUrl: (id: string): string => `${BASE}/admin/mail/attachments/${encodeURIComponent(id)}`,
  rawUrl: (messageId: string): string => `${BASE}/admin/mail/messages/${encodeURIComponent(messageId)}/raw`,
};

export const errorReports = {
  /** admins: each error's group, the latest first */
  list: async (): Promise<ErrorReportGroup[]> => (await json<{ groups: ErrorReportGroup[] }>("GET", "/admin/reports")).groups,
  /** admins: the reports kept of one error, newest first */
  group: async (fingerprint: string): Promise<ErrorReport[]> =>
    (await json<{ reports: ErrorReport[] }>("GET", `/admin/reports?group=${encodeURIComponent(fingerprint)}`)).reports,
  clear: async (fingerprint: string): Promise<void> => void (await request("DELETE", `/admin/reports/${encodeURIComponent(fingerprint)}`)),
};

/** The admin page (web/src/admin): every call needs an admin's account. */
export const adminApi = {
  overview: (days: number): Promise<AdminOverview> => json<AdminOverview>("GET", `/admin/overview?days=${days}`),
  users: (q: string, filter: AdminUserFilter, sort: AdminUserSort, offset: number): Promise<{ users: AdminUser[]; total: number; page: number }> =>
    json("GET", `/admin/users?${new URLSearchParams({ q, filter, sort, offset: String(offset) }).toString()}`),
  user: (id: string): Promise<AdminUserDetail> => json<AdminUserDetail>("GET", `/admin/users/${encodeURIComponent(id)}`),
  /** gives (or, negative, takes back) AI credit; resolves with the balance after */
  grant: async (userId: string, amount: number, note: string, notify: boolean): Promise<number> =>
    (await json<{ balance: number }>("POST", "/admin/ai-credit", { userId, amount, note, notify })).balance,
  plus: (id: string, months: number): Promise<AdminUserDetail> => json<AdminUserDetail>("POST", `/admin/users/${encodeURIComponent(id)}/plus`, { months }),
  signOut: (id: string): Promise<AdminUserDetail> => json<AdminUserDetail>("POST", `/admin/users/${encodeURIComponent(id)}/sign-out`),
  suspend: (id: string, suspended: boolean): Promise<AdminUserDetail> =>
    json<AdminUserDetail>("POST", `/admin/users/${encodeURIComponent(id)}/suspend`, { suspended }),
  /** for good; `email` is the account's, typed to confirm */
  remove: async (id: string, email: string): Promise<void> => void (await request("DELETE", `/admin/users/${encodeURIComponent(id)}`, { email })),
  /** the names given for the sponsor wall, newest first */
  wall: async (): Promise<AdminWallName[]> => (await json<{ names: AdminWallName[] }>("GET", "/admin/wall")).names,
  /** puts a name on the wall by hand */
  wallAdd: async (name: string, kind: WallKind): Promise<void> => void (await request("POST", "/admin/wall", { name, kind })),
  wallChange: async (id: string, patch: { name?: string; kind?: WallKind; status?: AdminWallName["status"] }): Promise<void> =>
    void (await request("PATCH", `/admin/wall/${encodeURIComponent(id)}`, patch)),
  wallRemove: async (id: string): Promise<void> => void (await request("DELETE", `/admin/wall/${encodeURIComponent(id)}`)),
  settings: (): Promise<AdminSettings> => json<AdminSettings>("GET", "/admin/settings"),
  saveSettings: (s: AdminSettings): Promise<AdminSettings> => json<AdminSettings>("PUT", "/admin/settings", s),
  live: (): Promise<AdminLive> => json<AdminLive>("GET", "/admin/live"),
  geo: (days: number): Promise<AdminGeo> => json<AdminGeo>("GET", `/admin/geo?days=${days}`),
  engagement: (days: number): Promise<AdminEngagement> => json<AdminEngagement>("GET", `/admin/engagement?days=${days}`),
  revenue: (days: number): Promise<AdminRevenue> => json<AdminRevenue>("GET", `/admin/revenue?days=${days}`),
  /** what Stripe took in the period and the subscriptions paying now, each with its account */
  payments: (days: number): Promise<AdminPayments> => json<AdminPayments>("GET", `/admin/payments?days=${days}`),
  usage: (days: number): Promise<AdminUsage> => json<AdminUsage>("GET", `/admin/usage?days=${days}`),
  system: (): Promise<AdminSystem> => json<AdminSystem>("GET", "/admin/system"),
  mailTest: (): Promise<MailTest> => json<MailTest>("POST", "/admin/system/mail-test"),
  /** the steps admins took, newest first, 50 at a time */
  log: (offset: number): Promise<{ entries: AdminLogEntry[]; total: number }> => json("GET", `/admin/log?offset=${offset}`),
  /** the Sends tab: the sends with the filter, newest first, a page at a time, with the totals */
  sends: (filter: AdminSendFilter, limit: number, offset: number): Promise<AdminSends> =>
    json<AdminSends>("GET", `/admin/sends?${new URLSearchParams({ filter, limit: String(limit), offset: String(offset) }).toString()}`),
  hideSend: async (token: string): Promise<void> => void (await request("POST", `/admin/sends/${encodeURIComponent(token)}/hide`)),
  unhideSend: async (token: string): Promise<void> => void (await request("POST", `/admin/sends/${encodeURIComponent(token)}/unhide`)),
  deleteSend: async (token: string): Promise<void> => void (await request("DELETE", `/admin/sends/${encodeURIComponent(token)}`)),
};

/** The live-collaboration socket's address for a drawing. */
export function collabUrl(fileId: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}${BASE}/collab/${encodeURIComponent(fileId)}`;
}
