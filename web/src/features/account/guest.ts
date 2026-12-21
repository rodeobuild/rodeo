// Who is at this editor, as far as the account controls need to know: someone signed in ("user"),
// someone known to be signed out ("guest"), or not known ("unknown": the server hasn't answered yet,
// there is no server, or the app holds a sign-in it can't use just now). The account control
// (topbar.ts) and the guest bar (guestBar.ts) go by it, so the two never disagree: nothing offers a
// sign-in to someone who may be signed in, and the guest bar is never over a signed-in account.

import { currentUser, onUser, userLoaded } from "../../platform/api.ts";
import { appHoldsSignIn, appServer } from "../../platform/shellNet.ts";
import { config, onConfig } from "./config.ts";

export type Who = "user" | "guest" | "unknown";

/** the app signed out: it asks the server nothing then, so it has no config to go by */
let appSignedOut = false;
let last: Who = "unknown";
const listeners = new Set<(who: Who) => void>();

/** Who is at the editor now. */
export function who(): Who {
  if (!userLoaded()) return "unknown";
  if (currentUser()) return "user";
  return config() || appSignedOut ? "guest" : "unknown";
}

/** Calls `fn` now and whenever who is at the editor changes; returns a function that stops it. */
export function onWho(fn: (who: Who) => void): () => void {
  listeners.add(fn);
  fn(who());
  return () => listeners.delete(fn);
}

function tell(): void {
  const now = who();
  if (now === last) return;
  last = now;
  for (const fn of [...listeners]) fn(now);
}

onConfig(tell);
onUser((user) => {
  // the app's Sign in shows all the same while it is signed out; not while it holds a sign-in it
  // can't use just now (no connection): that would offer a second sign-in to someone signed in
  if (appServer() && userLoaded() && !config()) {
    void appHoldsSignIn().then((holds) => {
      appSignedOut = !holds && user === null;
      tell();
    });
  } else if (user !== null) appSignedOut = false;
  tell();
});
