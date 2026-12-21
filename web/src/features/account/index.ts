// The account feature: optional sign-in, Rodeo Plus, donations, the start hub's ad and the
// sponsor's line under the drawing (strip.ts). It registers with app/ext.ts when imported.
// Everything shows only when the server answers /api/config; with no server (a static host)
// nothing does.

import { onReady, registerBarEnd, registerMenu, registerTopBar, registerUrlHandler, registerWelcome } from "../../app/ext.ts";
import type { Row } from "../../app/menu.ts";
import { toast } from "../../app/toast.ts";
import { currentUser, forgetServerConfig, refreshUser, serverUnanswered } from "../../platform/api.ts";
import { appServer } from "../../platform/shellNet.ts";
import { config, loadConfig } from "./config.ts";
import { privacyHref } from "./dialog.ts";
import { inShell } from "../../platform/shell.ts";
import { balanceBeforeTopUp, creditTerms, formatCredit } from "./credit.ts";
import { openFundingDialog } from "./funding.ts";
import { adCard } from "./ad.ts";
import { announceSignIn, watchSignIn } from "./authSignal.ts";
import { donateLink } from "./hub.ts";
import { joinCard } from "./join.ts";
import { accountSlot } from "./topbar.ts";
import "./strip.ts";
import "./guestBar.ts";
import "./account.css";

/** Settles once the start-up config and sign-in check are in; the URL handlers wait for it. */
let booted: Promise<void> = Promise.resolve();

/** how long to wait before asking for the config again after it went unanswered, one after another */
const CONFIG_RETRY_MS = [3000, 10_000, 30_000];

onReady(() => {
  booted = (async () => {
    // a server that didn't answer (restarting for a deploy, the network) is asked again: an answer
    // that never came would leave Sign in and the avatar off for the whole visit
    for (let i = 0; (await loadConfig()) === null; i++) {
      if (!serverUnanswered() || i >= CONFIG_RETRY_MS.length) return;
      await new Promise((resolve) => setTimeout(resolve, CONFIG_RETRY_MS[i]));
    }
    await refreshUser();
  })();
});

/** Removes a parameter from the address bar, so a reload does not repeat what it asked for. */
function dropParam(name: string): void {
  try {
    const url = new URL(location.href);
    url.searchParams.delete(name);
    history.replaceState(history.state, "", url.toString());
  } catch {
    // the address bar keeps the parameter; nothing else depends on it
  }
}

// the sign-in redirect returns with ?signed-in=1
registerUrlHandler("signed-in", () => {
  dropParam("signed-in");
  void booted.then(() => {
    if (!config()) return;
    const user = currentUser();
    if (user) {
      toast(`Signed in as ${user.name || user.email}`, "info");
      // an emailed link opens here in a tab of its own: the tab that asked for it, and its drawing, sign in too
      announceSignIn();
    } else toast("Sign-in did not complete. Try again.");
  });
});

// a sign-in link that was used before or has run out returns with ?signin=failed
registerUrlHandler("signin", (value) => {
  dropParam("signin");
  if (value === "failed") toast("That sign-in link has been used or has run out. Ask for a new one.");
});

// a sign-in made in another page of this browser (a provider's window, an emailed link's tab) reaches this one
watchSignIn();

// a Rodeo Plus checkout returns with ?billing=success or ?billing=cancel
registerUrlHandler("billing", (value) => {
  dropParam("billing");
  // a cancelled checkout has nothing to say
  if (value !== "success") return;
  void booted.then(async () => {
    if (!config()) return;
    // the plan changes when Stripe's webhook lands, a moment after the return
    await refreshUser();
    for (let i = 0; i < 5 && currentUser() && currentUser()?.plan !== "supporter"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await refreshUser();
    }
    toast("Welcome to Rodeo Plus. Thank you for supporting Rodeo", "info");
  });
});

// an AI credit top-up returns with ?credit=success or ?credit=cancel
registerUrlHandler("credit", (value) => {
  dropParam("credit");
  if (value !== "success") return;
  void booted.then(async () => {
    const t = creditTerms();
    if (!t) return;
    // the credit lands with Stripe's webhook, which may come a moment after the return
    const before = balanceBeforeTopUp();
    await refreshUser();
    for (let i = 0; before !== null && i < 5 && (currentUser()?.aiCredit ?? 0) <= before; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await refreshUser();
    }
    const now = currentUser()?.aiCredit ?? 0;
    const landed = before === null || now > before;
    toast(landed ? `Thanks: you have ${formatCredit(now, t.currency)} of AI credit` : "Thanks: your AI credit will show in a moment", "info");
  });
});

// The app: back in front (a top-up was paid for in the browser, a sign-in ended elsewhere) or back
// online (it started with no connection), it asks the server again. Only an app that holds a
// sign-in asks anything (platform/shellNet.ts), so a signed-out app stays silent.
if (appServer()) {
  let asked = 0;
  const again = (): void => {
    if (document.visibilityState !== "visible" || Date.now() - asked < 10_000) return;
    asked = Date.now();
    void booted.then(async () => {
      if (!config()) {
        forgetServerConfig();
        if ((await loadConfig()) === null) return;
      }
      await refreshUser();
    });
  };
  document.addEventListener("visibilitychange", again);
  window.addEventListener("online", again);
}

registerTopBar(() => accountSlot("topbar"), "right");
// a look of View › Work Like without the top bar has it at the end of its menu or title bar
registerBarEnd(() => accountSlot("bar"), 90);

// the start page: in its second column the free account for someone not signed in and, last there, its
// one ad (features/index.ts brings the news in before this); Donate in its footer. Sign in and the avatar
// are in the bar over the page, as over a drawing
registerWelcome(joinCard, "side");
registerWelcome(adCard, "side");
registerWelcome(donateLink, "foot");

// the privacy page says what the server keeps, so it shows where there is one, and always in the apps
// (signed out they have no server's settings, and the stores' listings point at the same page)
registerMenu("Help", () => (config() || inShell() ? [{ label: "Privacy…", run: () => void window.open(privacyHref(), "_blank", "noopener") }] : []), {
  after: "About Rodeo…",
});

registerMenu("Help", () => {
  const rows: Row[] = [];
  if (config()?.funding?.links.length) rows.push({ label: "Support Rodeo…", run: openFundingDialog });
  return rows;
});
