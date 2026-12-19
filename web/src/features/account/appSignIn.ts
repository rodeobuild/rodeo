// Signing in from the app (desktop, iPhone, iPad). The page has no sign-in forms there: the shell
// signs in through the system's browser, or the system's sign-in sheet on a phone or tablet
// (platform/shellNet.ts), and this page then asks the server who it is.
//
// On a computer the browser is another window, so a notice says where to look and offers Cancel
// until the sign-in is done. On a phone or tablet the system's sheet covers the app and has its own.

import { errorMessage, notice, toast } from "../../app/toast.ts";
import { currentUser, forgetServerConfig, refreshUser } from "../../platform/api.ts";
import { inMobileShell } from "../../platform/shell.ts";
import { appSignIn, cancelAppSignIn } from "../../platform/shellNet.ts";
import { loadConfig } from "./config.ts";

let running: Promise<boolean> | null = null;

/** Signs in through the app's shell; resolves true once someone is signed in. One at a time: a second call joins the first. */
export function signInFromApp(): Promise<boolean> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<boolean> {
  const close = inMobileShell() ? () => undefined : notice("Finish signing in in your browser", [{ label: "Cancel", run: () => cancelAppSignIn() }]);
  let result: Awaited<ReturnType<typeof appSignIn>>;
  try {
    result = await appSignIn();
  } finally {
    close();
  }
  if (result === "cancelled") return false;
  if (result === "offline") {
    toast("Rodeo's server couldn't be reached. Check your connection.");
    return false;
  }
  if (result !== "signed-in") {
    toast(`Sign-in did not complete: ${errorMessage(new Error(result.failed))}`);
    return false;
  }
  // the server's config was never asked for while signed out: now it is, and then who signed in
  forgetServerConfig();
  await loadConfig();
  const user = await refreshUser();
  if (user) toast(`Signed in as ${user.name || user.email}`, "info");
  return currentUser() !== null;
}
