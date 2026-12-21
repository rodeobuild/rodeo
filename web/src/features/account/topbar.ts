// The account control at the end of the top bar, and again at the end of a menu or title bar: a
// person in a circle while nobody is signed in (it opens sign-in), else the user's avatar, which
// opens the account menu (who and which plan, Account…, Manage Plan or Get Rodeo Plus…, Sign Out).

import { h } from "../../app/dom.ts";
import { menuButton, type Row } from "../../app/menu.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { account, currentUser, onUser } from "../../platform/api.ts";
import type { SignInSource, User } from "../../platform/protocol.ts";
import { openAccountDialog } from "./accountDialog.ts";
import { config } from "./config.ts";
import { who, onWho } from "./guest.ts";
import { avatarColour, formatDate, initialsOf, isWebUrl } from "./format.ts";
import { openSignIn } from "./signin.ts";
import { managePlan, openSupporterDialog } from "./supporter.ts";

/** The small star that marks Rodeo Plus. */
export const STAR = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.2l1.45 3 3.3.45-2.4 2.3.58 3.25L6 8.8 3.07 10.2l.58-3.25-2.4-2.3 3.3-.45z" fill="currentColor"/></svg>`;

/** A head and shoulders: Sign in on a phone. */
const PERSON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="5.6" r="2.8"/><path d="M2.8 14c.6-2.7 2.7-4.3 5.2-4.3s4.6 1.6 5.2 4.3"/></svg>`;

/**
 * The account control, in the top bar or at the end of a menu or title bar (a look of View › Work
 * Like without the top bar: small, in the bar's own colours). Who is at the editor decides what it
 * shows (guest.ts): a person in a circle while nobody is signed in, the avatar once someone is, and
 * nothing while it is not known yet. The start page has none of its own: the bar is over it as it
 * is over a drawing.
 */
export function accountSlot(place: "topbar" | "bar" = "topbar"): HTMLElement {
  const slot = h("div", { cls: place === "bar" ? "acct-slot acct-strip" : "acct-slot", hidden: true });
  // the same circle as the avatar, in its place and size (account.css): a person, no words
  const signIn = h(
    "button",
    { cls: place === "bar" ? "acct-strip-signin" : "tb-btn acct-signin", attrs: { type: "button", "aria-label": "Sign in", title: "Sign in or create a free account" } },
    h("span", { cls: "acct-signin-icon", html: PERSON }),
  );
  // where it sits is where the sign-in starts from (the admin page counts what leads to accounts)
  const from: SignInSource = place === "bar" ? "layout-bar" : "top-bar";
  signIn.addEventListener("click", () => openSignIn("", undefined, "methods", from));
  const avatar = h("button", { cls: "acct-avatar", attrs: { type: "button", "aria-label": "Account", title: "Account and plan" } });
  menuButton(avatar, accountRows);
  slot.append(signIn, avatar);

  const render = (): void => {
    const now = who();
    slot.hidden = now === "unknown";
    signIn.hidden = now !== "guest";
    avatar.hidden = now !== "user";
    const user = currentUser();
    if (user) avatar.replaceChildren(avatarFace(user));
  };
  onWho(render);
  // a new picture or name for the same person: the avatar is drawn again
  onUser(render);
  return slot;
}

/** The rows of the account menu, read as it opens. */
function accountRows(): Row[] {
  const cfg = config();
  const user = currentUser();
  if (!cfg || !user) return [];
  const supporter = user.plan === "supporter";
  const until = user.supporterUntil ? formatDate(user.supporterUntil) : "";
  const rows: Row[] = [
    { label: user.name || user.email, enabled: () => false },
    { label: user.email, enabled: () => false },
    "-",
    supporter
      ? { label: until ? `Plus until ${until}` : "Rodeo Plus", icon: STAR, enabled: () => false }
      : { label: "Free plan", enabled: () => false },
    "-",
    { label: "Account…", run: openAccountDialog },
    { label: "Connect an Agent…", run: () => void import("../mcp/index.ts").then((m) => m.openAgentsDialog()) },
  ];
  if (cfg.billing) {
    rows.push(supporter ? { label: "Manage Plan…", run: () => void managePlan() } : { label: "Get Rodeo Plus…", run: openSupporterDialog });
  }
  rows.push("-", { label: "Sign Out", run: () => void signOut() });
  return rows;
}

async function signOut(): Promise<void> {
  try {
    await account.logout();
    toast("Signed out", "info");
  } catch (err) {
    toast(errorMessage(err));
  }
}

/** The avatar picture, or the initials on a colour of their own when there is no picture. */
function avatarFace(user: User): HTMLElement {
  if (user.avatarUrl && isWebUrl(user.avatarUrl)) {
    const img = h("img", { cls: "acct-avatar-img", attrs: { src: user.avatarUrl, alt: "", referrerpolicy: "no-referrer" } });
    // a picture the server refuses (Google rate-limits them) would leave an empty circle: the initials show instead
    img.addEventListener("error", () => img.replaceWith(initialsFace(user)), { once: true });
    return img;
  }
  return initialsFace(user);
}

function initialsFace(user: User): HTMLElement {
  const initials = h("span", { cls: "acct-initials", text: initialsOf(user.name, user.email) });
  initials.style.background = avatarColour(user.email);
  return initials;
}
