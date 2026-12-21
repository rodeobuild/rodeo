// The guest bar: one thin orange row along the very top of the window, for someone not signed in.
// Its far left asks them to sign in, and signing in hides it. Its far right is the sponsor's place:
// the sponsor an admin set (its name, line and link), else an open slot for enquiries about sponsoring
// Rodeo, which opens the enquiry dialog where the server has an address for it (enquire.ts), or a
// link where it has a web address. It is over every layout's rows and the top bar, in every look of
// View › Work Like. Never in an embed, nor on a phone or touch screen, where the top bar's own Sign in
// is there already. Shown and followed are counted (visits.ts countPrompt "guestbar", "barsponsor",
// "barslot"); the open slot's enquiry counts itself when it is sent.

import { h } from "../../app/dom.ts";
import { countPrompt } from "../../app/visits.ts";
import type { Sponsor } from "../../platform/protocol.ts";
import { config, onConfig } from "./config.ts";
import { openEnquiry } from "./enquire.ts";
import { enquiryWay, isWebUrl } from "./format.ts";
import { onWho, who } from "./guest.ts";
import { openSignIn } from "./signin.ts";
import "./guestBar.css";

/** A head and shoulders: the sign-in at the bar's end (as in topbar.ts). */
const PERSON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="5.6" r="2.8"/><path d="M2.8 14c.6-2.7 2.7-4.3 5.2-4.3s4.6 1.6 5.2 4.3"/></svg>`;

const embedded = new URLSearchParams(location.search).has("embed");
/** a phone or a touch screen, or a window this narrow: the top bar keeps its own Sign in there */
const small = matchMedia("(pointer: coarse), (max-width: 560px)");

/** the prompts this bar counts as shown, once each for this page load */
const counted = new Set<string>();

function shownOnce(prompt: "guestbar" | "barsponsor" | "barslot"): void {
  if (counted.has(prompt)) return;
  counted.add(prompt);
  countPrompt(prompt, "shown");
}

const bar = h("div", { cls: "guest-bar", hidden: true });
const end = h("div", { cls: "gb-end" });

const signIn = h(
  "button",
  { cls: "gb-signin", attrs: { type: "button", title: "Sign in or create a free account" } },
  h("span", { cls: "gb-signin-icon", html: PERSON }),
  h("span", { cls: "gb-signin-text", text: "Sign in to hide this bar" }),
);
signIn.addEventListener("click", () => {
  countPrompt("guestbar", "taken");
  openSignIn("", undefined, "methods", "guest-bar");
});
bar.append(signIn, end);

/** The sponsor an admin set, as a link: its name and line, and the link's word. */
function sponsorLink(s: Sponsor): HTMLElement {
  const picture = s.image && isWebUrl(s.image) ? h("img", { cls: "gb-sponsor-img", attrs: { src: s.image, alt: "", referrerpolicy: "no-referrer" } }) : null;
  const link = h(
    "a",
    { cls: "gb-sponsor", attrs: { href: s.url, target: "_blank", rel: "noopener sponsored", translate: "no" } },
    h("span", { cls: "gb-sponsor-tag", text: "Sponsored" }),
    picture,
    h("strong", { cls: "gb-sponsor-name", text: s.name }),
    s.text ? h("span", { cls: "gb-sponsor-text", text: s.text }) : null,
    h("span", { cls: "gb-sponsor-cta", text: s.cta || "Visit" }),
  );
  link.addEventListener("click", () => countPrompt("barsponsor", "taken"));
  return link;
}

/** The open slot where enquiries go to the server (enquire.ts): a button that opens the dialog. */
function openSlotButton(): HTMLElement {
  const slot = h("button", { cls: "gb-slot", attrs: { type: "button" } }, h("span", { cls: "gb-slot-text", text: "Your product here" }), h("strong", { cls: "gb-slot-action", text: "Enquire" }));
  slot.addEventListener("click", () => openEnquiry("bar"));
  return slot;
}

/** The open slot where enquiries go to a web address: a link to it. */
function openSlotLink(href: string): HTMLElement {
  const slot = h(
    "a",
    { cls: "gb-slot", attrs: { href, target: "_blank", rel: "noopener" } },
    h("span", { cls: "gb-slot-text", text: "Your product here" }),
    h("strong", { cls: "gb-slot-action", text: "Enquire" }),
  );
  slot.addEventListener("click", () => countPrompt("barslot", "taken"));
  return slot;
}

function render(): void {
  // only someone known to be signed out: a signed-in account, or one not yet known, gets no bar
  if (who() !== "guest" || embedded || small.matches) {
    bar.hidden = true;
    document.documentElement.classList.remove("has-guest-bar");
    end.replaceChildren();
    return;
  }

  const cfg = config();
  const s = cfg?.sponsor ?? null;
  const way = enquiryWay(cfg?.sponsorContact);
  let slot: HTMLElement | null = null;
  let place: "barsponsor" | "barslot" | null = null;
  if (s && isWebUrl(s.url)) {
    slot = sponsorLink(s);
    place = "barsponsor";
  } else if (way?.form) {
    slot = openSlotButton();
    place = "barslot";
  } else if (way) {
    slot = openSlotLink(way.href);
    place = "barslot";
  }

  end.replaceChildren(...(slot ? [slot] : []));
  bar.hidden = false;
  document.documentElement.classList.add("has-guest-bar");
  shownOnce("guestbar");
  if (place) shownOnce(place);
}

// the bar goes first in the window: a look's title row is prepended to the app, and the bar's order
// in guestBar.css keeps it above that as well
document.querySelector(".app")?.prepend(bar);

onConfig(render);
onWho(render);
small.addEventListener("change", render);
