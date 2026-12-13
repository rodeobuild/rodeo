/// <reference types="vite/client" />
// The sponsors row, under the support section: one line on why there are sponsors, and the
// sponsor's logo and name as a link to them. While there is no sponsor and the server names where
// to ask about being one (GET /api/config `sponsorContact`, an email or web address), the row
// shows an open slot instead: an empty tile that reads "Your logo" and Enquire. A server with
// neither has no row: it takes itself off the page.
//
// The row is counted as it comes on screen and when its link is followed (POST /api/visits, event
// "site": a count a day and nothing about the visitor), so a sponsor can be told how often they
// were seen. Test browsers send nothing.

import { h, onceVisible } from "../lib.ts";
import { say } from "../i18n/say.ts";

interface Sponsor {
  readonly name: string;
  readonly text: string;
  readonly url: string;
  readonly image: string | null;
}

interface Config {
  readonly sponsor?: Sponsor | null;
  readonly sponsorContact?: string | null;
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
    ? { sponsor: { name: "Northlight Renders", text: "Cloud rendering for architects", url: "https://example.com/", image: null } }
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

export async function mount(el: HTMLElement): Promise<void> {
  const cfg = await config();
  const sponsor = cfg?.sponsor && isWebUrl(cfg.sponsor.url) ? cfg.sponsor : null;
  const enquire = sponsor ? null : enquiryHref(cfg?.sponsorContact);
  if (!sponsor && !enquire) {
    // no sponsor and nowhere to ask about being one: the row has nothing to say
    el.closest(".sponsors")?.remove();
    return;
  }
  const kind = sponsor ? "site" : "siteslot";

  let slot: HTMLElement;
  if (sponsor) {
    const logo = isWebUrl(sponsor.image)
      ? h("img", { class: "spn-logo", src: sponsor.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
      : h("span", { class: "spn-logo spn-initial", "aria-hidden": "true", text: sponsor.name.slice(0, 1).toUpperCase() });
    slot = h(
      "a",
      { class: "spn-slot", href: sponsor.url, target: "_blank", rel: "noopener sponsored" },
      logo,
      h("span", { class: "spn-who" }, h("strong", { text: sponsor.name }), sponsor.text ? h("span", { text: sponsor.text }) : null),
    );
  } else {
    const button = h("span", { class: "btn quiet" }, say("Enquire"));
    button.insertAdjacentHTML("beforeend", ARROW);
    slot = h("a", { class: "spn-slot spn-open", href: enquire ?? "", target: "_blank", rel: "noopener" }, h("span", { class: "spn-logo spn-blank", text: say("Your logo") }), button);
  }
  slot.addEventListener("click", () => count(kind, "taken"));

  el.replaceChildren(
    h(
      "div",
      { class: "card spn-card" },
      h("div", { class: "spn-words" }, h("span", { class: "tag", text: say(sponsor ? "Sponsor" : "Sponsors") }), h("p", { text: say("Rodeo is free and open source. Sponsors keep it that way.") })),
      slot,
    ),
  );
  onceVisible(el, () => count(kind, "shown"));
}
