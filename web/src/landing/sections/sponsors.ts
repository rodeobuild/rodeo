/// <reference types="vite/client" />
// The sponsors row, under the support section: one line on why there are sponsors with a link to the
// wall they are all on (/sponsors), and the main sponsor's logo and name as a link to them. While
// there is no main sponsor and the server names where to ask about being one (GET /api/config
// `sponsorContact`, an email or web address), the row shows an open slot instead: an empty tile that
// reads "Your logo" and Enquire. The website sponsors' logos (`sponsorLogos`), when there are any,
// are a row of their own under it, with the place for one more at its end. A server with none of
// these has no row: it takes itself off the page.
//
// The row is counted as it comes on screen and when its link is followed (POST /api/visits, event
// "site": a count a day and nothing about the visitor), so a sponsor can be told how often they
// were seen. Test browsers send nothing.

import { h, onceVisible } from "../lib.ts";
import { logoPictures } from "../../sponsors/logo.ts";
import { say } from "../i18n/say.ts";

interface Sponsor {
  readonly name: string;
  readonly text: string;
  readonly url: string;
  readonly image: string | null;
  /** the logo for the light theme (missing: `image` on both) */
  readonly imageLight?: string | null;
}

interface Logo {
  readonly name: string;
  readonly url: string;
  readonly image: string;
  readonly imageLight?: string | null;
}

interface Config {
  readonly sponsor?: Sponsor | null;
  readonly sponsorContact?: string | null;
  readonly sponsorLogos?: readonly Logo[];
}

const ARROW = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9.5M8.5 3.5 13 8l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>`;

function isWebUrl(text: string | null | undefined): text is string {
  try {
    return /^https?:$/.test(new URL(text ?? "").protocol);
  } catch {
    return false;
  }
}

/** Where Enquire goes: the web address, or a mail to the address with its subject filled in. */
function enquiryHref(contact: string | null | undefined): string | null {
  if (!contact) return null;
  if (isWebUrl(contact)) return contact;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(contact) ? `mailto:${contact}?subject=${encodeURIComponent(say("Sponsoring Rodeo"))}` : null;
}

async function config(): Promise<Config | null> {
  try {
    const r = await fetch("/api/config", { credentials: "omit" });
    if (r.ok) return (await r.json()) as Config;
  } catch {
    // no server behind this page
  }
  // the dev server has no API: a stand-in, so the row can be seen and worked on (?sponsor fills the slot)
  if (!import.meta.env.DEV) return null;
  return location.search.includes("sponsor")
    ? { sponsor: { name: "Northlight Renders", text: "Cloud rendering for architects", url: "https://example.com/", image: null }, sponsorContact: "sponsor@example.com" }
    : { sponsor: null, sponsorContact: "sponsor@example.com" };
}

/** A test browser, which sends no counts (unless localStorage "openvwx.visits" is "on", as in the editor). */
function testing(): boolean {
  if (!navigator.webdriver) return false;
  try {
    return localStorage.getItem("openvwx.visits") !== "on";
  } catch {
    return true;
  }
}

function count(prompt: "site" | "siteslot", step: "shown" | "taken"): void {
  if (testing()) return;
  void fetch("/api/visits", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "openvwx" },
    body: JSON.stringify({ event: "site", prompt, step }),
    keepalive: true,
  }).catch(() => {
    // a count missed: nothing to tell anyone
  });
}

/** The main sponsor: their logo (or their initial), name and line. */
function sponsorSlot(s: Sponsor): HTMLElement {
  const logo = logoPictures(s, "spn-logo");
  return h(
    "a",
    { class: "spn-slot", href: s.url, target: "_blank", rel: "noopener sponsored" },
    ...(logo.length > 0 ? logo : [h("span", { class: "spn-logo spn-initial", "aria-hidden": "true", text: s.name.slice(0, 1).toUpperCase() })]),
    h("span", { class: "spn-who" }, h("strong", { text: s.name }), s.text ? h("span", { text: s.text }) : null),
  );
}

/** The main sponsor's place with nobody in it. Over a row of logos it says "Your product here", since "Your logo" is in the row. */
function openSlot(href: string, label: string): HTMLElement {
  const button = h("span", { class: "btn quiet" }, say("Enquire"));
  button.insertAdjacentHTML("beforeend", ARROW);
  return h("a", { class: "spn-slot spn-open", href, target: "_blank", rel: "noopener" }, h("span", { class: "spn-logo spn-blank", text: label }), button);
}

/** The website sponsors' logos, and the place for one more. */
function logoRow(logos: readonly Logo[], enquire: string | null): HTMLElement {
  return h(
    "div",
    { class: "spn-row" },
    ...logos.map((l) => h("a", { href: l.url, target: "_blank", rel: "noopener sponsored", title: l.name }, ...logoPictures(l, "spn-row-logo", l.name))),
    enquire ? h("a", { class: "spn-row-open", href: enquire, target: "_blank", rel: "noopener", text: say("Your logo") }) : null,
  );
}

export async function mount(el: HTMLElement): Promise<void> {
  const cfg = await config();
  const sponsor = cfg?.sponsor && isWebUrl(cfg.sponsor.url) ? cfg.sponsor : null;
  const logos = (cfg?.sponsorLogos ?? []).filter((l) => isWebUrl(l.url) && isWebUrl(l.image));
  const enquire = enquiryHref(cfg?.sponsorContact);
  if (!sponsor && !enquire && logos.length === 0) {
    // no sponsor and nowhere to ask about being one: the row has nothing to say
    el.closest(".sponsors")?.remove();
    return;
  }

  const slot = sponsor ? sponsorSlot(sponsor) : enquire ? openSlot(enquire, say(logos.length > 0 ? "Your product here" : "Your logo")) : null;
  const wall = h("a", { class: "spn-wall", href: "/sponsors" }, say("See the wall"));
  wall.insertAdjacentHTML("beforeend", ARROW);
  el.replaceChildren(
    h(
      "div",
      { class: "card spn-card" },
      h(
        "div",
        { class: "spn-top" },
        h(
          "div",
          { class: "spn-words" },
          h("span", { class: "tag", text: say(sponsor && logos.length === 0 ? "Sponsor" : "Sponsors") }),
          h("p", { text: say("Rodeo is free and open source. Sponsors keep it that way.") }),
          wall,
        ),
        slot,
      ),
      logos.length > 0 ? logoRow(logos, enquire) : null,
    ),
  );
  if (!slot) return;
  // the main sponsor, or the open place for one, is what is counted
  const kind = sponsor ? "site" : "siteslot";
  slot.addEventListener("click", () => count(kind, "taken"));
  onceVisible(el, () => count(kind, "shown"));
}
