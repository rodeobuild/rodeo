// The app's line to the Rodeo server.
//
// In a browser the editor and the server share an address: a call to "/api/…" reaches the server,
// and the sign-in cookie goes with it. In the app (desktop, iPhone, iPad) the editor is served from
// the app itself, so the same call would ask the app, and no cookie of the server's exists there.
// This file makes those calls work as they are written everywhere else: installShellNet() wraps
// fetch so that a call to this page's own "/api/…" goes to the server the shell names
// (shellServer), without cookies and with the app's access token. Only once the app is signed in:
// signed out, the app asks the server nothing, as the desktop app never has, but for a report the
// person sends (Help › Report a Bug…, Send file on a file that didn't open): that goes because they
// asked it to, signed out as from a browser.
//
// The token. The shell signs in (auth_sign_in) and keeps the long-lived token to itself. What it
// hands the page (auth_token) is an access token good for an hour at most, held here in a variable
// nothing else can read: not on window, not in storage. The fetch used for the server's calls is the
// browser's own, taken before any other script could put another in its place.
//
// Outside the app none of this runs: installShellNet() does nothing, and the other functions say
// there is no shell.

import { SHELL_CANCELLED, SHELL_OFFLINE, shell, shellErrorIs, shellServer } from "./shell.ts";

/** the browser's own fetch, before anything wraps it */
const nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis);

/** A token this close to its end is asked for again before it is used. */
const NEAR_END_MS = 60_000;

let token: { readonly value: string; readonly expires: number } | null = null;
let asking: Promise<string | null> | null = null;
let installed = false;

/** The server's origin when the editor runs in an app that names one; null in a browser. */
export function appServer(): string | null {
  return shell() ? shellServer() : null;
}

/**
 * Where a call to the server goes: in a browser the path as it is; in the app the same path on the
 * server. For the few callers that can't go through fetch (an upload watched with XMLHttpRequest).
 */
export function serverUrl(path: string): string {
  const server = appServer();
  return server ? server + path : path;
}

/**
 * The app's access token for the server, or null: not in an app, not signed in, or the server could
 * not be reached for a new one. `fresh` asks the shell for a new one whatever the one in hand says.
 */
export function accessToken(fresh = false): Promise<string | null> {
  const s = shell();
  if (!s || !appServer()) return Promise.resolve(null);
  if (!fresh && token && token.expires - Date.now() > NEAR_END_MS) return Promise.resolve(token.value);
  // one question at a time: calls made together share its answer
  asking ??= s
    .call("auth_token", fresh ? { fresh: true } : {})
    .then(
      (got) => {
        token = got ? { value: got.token, expires: got.expires } : null;
        return token?.value ?? null;
      },
      () => null,
    )
    .finally(() => {
      asking = null;
    });
  return asking;
}

/** How a sign-in from the app ended. */
export type AppSignIn = "signed-in" | "cancelled" | "offline" | { readonly failed: string };

/** Signs in through the shell (the system's browser or sign-in sheet). Never throws. */
export async function appSignIn(): Promise<AppSignIn> {
  const s = shell();
  if (!s) return { failed: "Signing in needs the app" };
  try {
    await s.call("auth_sign_in", {});
  } catch (err) {
    if (shellErrorIs(err, SHELL_CANCELLED)) return "cancelled";
    if (shellErrorIs(err, SHELL_OFFLINE)) return "offline";
    return { failed: err instanceof Error ? err.message : String(err) };
  }
  token = null;
  return (await accessToken(true)) ? "signed-in" : "offline";
}

/** Calls off a sign-in the shell is waiting on (its browser tab was closed, say). */
export function cancelAppSignIn(): void {
  void shell()
    ?.call("auth_cancel", {})
    .catch(() => undefined);
}

/** Signs the app out: the shell tells the server and forgets its tokens; the one held here goes too. */
export async function appSignOut(): Promise<void> {
  token = null;
  await shell()?.call("auth_sign_out", {});
}

/**
 * Whether the app holds a sign-in, as the shell says (it may be offline, or the sign-in may turn out
 * to have ended: the next call to the server tells). False in a browser.
 */
export async function appHoldsSignIn(): Promise<boolean> {
  const s = shell();
  if (!s || !appServer()) return false;
  try {
    return (await s.call("auth_state", {})).signedIn;
  } catch {
    return false;
  }
}

/** Whether an address is this page's own "/api" (the server's API as the editor writes it). */
function ownApi(url: URL): boolean {
  return url.protocol === location.protocol && url.host === location.host && (url.pathname === "/api" || url.pathname.startsWith("/api/"));
}

/** Whether an address is a report's (platform/api.ts feedback): sent by the person, so it goes signed out too. */
function reportCall(url: URL): boolean {
  return url.pathname === "/api/feedback" || url.pathname.startsWith("/api/feedback/");
}

/** Whether a request's body can be sent a second time (a stream can't). */
function replayable(body: BodyInit | null | undefined): boolean {
  return !(typeof ReadableStream === "function" && body instanceof ReadableStream);
}

/**
 * fetch for the app: a call to this page's "/api/…" goes to the Rodeo server, with no cookies and
 * with the access token when the app is signed in. A call the server refuses as signed out is made
 * once more with a new token (the shell replaces a token that ran out, or says the sign-in ended).
 * Every other call is the browser's own fetch, untouched.
 */
async function appFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const server = appServer();
  if (!server) return nativeFetch(input, init);
  let url: URL;
  try {
    url = new URL(input instanceof Request ? input.url : String(input), location.href);
  } catch {
    return nativeFetch(input, init);
  }
  if (!ownApi(url)) return nativeFetch(input, init);

  const target = server + url.pathname + url.search;
  const send = async (bearer: string | null): Promise<Response> => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
    const options: RequestInit = { ...init, headers, credentials: "omit", mode: "cors" };
    return input instanceof Request ? nativeFetch(new Request(target, input), options) : nativeFetch(target, options);
  };
  const first = await accessToken();
  // Signed out, the app asks the server nothing: the call stays with the app, which has no /api, and
  // fails as it did before the app could sign in. The app never calls home on its own: a report is
  // the person's own doing, and goes without a token.
  if (first === null) return reportCall(url) ? send(null) : nativeFetch(input, init);
  const res = await send(first);
  if (res.status !== 401 || input instanceof Request || !replayable(init?.body)) return res;
  const second = await accessToken(true);
  return second !== null && second !== first ? send(second) : res;
}

/** Puts appFetch in fetch's place, once, and only in an app that names its server. */
export function installShellNet(): void {
  if (installed || !appServer()) return;
  installed = true;
  globalThis.fetch = appFetch as typeof fetch;
}

// main.ts imports this file before any other, so the wrap is in place before the first call
installShellNet();
