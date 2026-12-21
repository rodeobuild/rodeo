// The start hub's one ad, under Recent: the sponsor an admin set (Help > Funding and Sponsor
// Settings), or else Carbon's ad when the server has a Carbon placement (CARBON_SERVE and
// CARBON_PLACEMENT). Never for Rodeo Plus members; where billing is set up its head offers them
// Plus with "Remove ads". The hub is never over a drawing unless asked for, so the ad never is.
// Carbon's script loads the first time the slot has it to show, and the slot stays hidden until
// Carbon fills it (no ad to show, or a blocker, leaves it hidden). Carbon refreshes an ad only
// on a new page, so the one it gives stays until the page reloads.
//
// With neither, and an address for sponsor enquiries on the server (sponsorContact), the slot is
// shown open: the same card with a dashed edge, "Your product here" and Enquire, which leads to
// that address. The sponsor's card and the open slot are counted as they come on screen and when
// they are followed (visits.ts countPrompt "sponsor" and "slot"); Carbon counts its own.

import { h } from "../../app/dom.ts";
import { countPrompt } from "../../app/visits.ts";
import { currentUser, onUser, userLoaded } from "../../platform/api.ts";
import type { CarbonAd, Sponsor } from "../../platform/protocol.ts";
import { config, onConfig } from "./config.ts";
import { openEnquiry } from "./enquire.ts";
import { enquiryWay, isWebUrl } from "./format.ts";
import { openSupporterDialog } from "./supporter.ts";

export function adCard(): HTMLElement {
  const remove = h("button", { cls: "hub-link hub-ad-remove", text: "Remove ads", hidden: true, attrs: { type: "button" } });
  remove.addEventListener("click", () => openSupporterDialog());
  const body = h("div", { cls: "hub-ad-body" });
  const card = h(
    "aside",
    { cls: "hub-ad", hidden: true, attrs: { "aria-label": "Sponsored" } },
    h("div", { cls: "hub-ad-head" }, h("span", { cls: "hub-heading", text: "Sponsored" }), remove),
    body,
  );

  // Carbon's block, made once; it is filled when Carbon's script adds its ad to it
  let carbon: HTMLElement | null = null;
  let carbonFilled = false;

  // which of the two counted cards is in the slot, and which have been counted as seen this visit
  let showing: "sponsor" | "slot" | null = null;
  const seen = new Set<"sponsor" | "slot">();
  const count = (): void => {
    if (!showing || seen.has(showing) || card.hidden) return;
    seen.add(showing);
    countPrompt(showing, "shown");
  };
  // the start screen is not always on show (a share link opens straight into a drawing)
  let onScreen = false;
  new IntersectionObserver((entries) => {
    onScreen = entries.some((e) => e.isIntersecting);
    if (onScreen) count();
  }).observe(card);
  card.addEventListener("click", (e) => {
    if (showing && (e.target as Element).closest("a")) countPrompt(showing, "taken");
  });

  const render = (): void => {
    const cfg = config();
    const shown = cfg !== null && userLoaded() && currentUser()?.plan !== "supporter";
    const sponsor = shown && cfg.sponsor && isWebUrl(cfg.sponsor.url) ? cfg.sponsor : null;
    const way = shown && !sponsor && !cfg.carbon ? enquiryWay(cfg.sponsorContact) : null;
    remove.hidden = !cfg?.billing || way !== null;
    card.classList.toggle("hub-ad-open", way !== null);
    showing = sponsor ? "sponsor" : way ? "slot" : null;
    if (sponsor) {
      card.hidden = false;
      body.replaceChildren(sponsorRow(sponsor));
      if (onScreen) count();
    } else if (way) {
      card.hidden = false;
      body.replaceChildren(openSlot(way));
      if (onScreen) count();
    } else if (shown && cfg.carbon) {
      if (!carbon) {
        carbon = carbonBlock(cfg.carbon, () => {
          carbonFilled = true;
          render();
        });
      }
      card.hidden = !carbonFilled;
      body.replaceChildren(carbon);
    } else {
      card.hidden = true;
      body.replaceChildren();
    }
  };
  onConfig(render);
  onUser(render);
  return card;
}

/** The sponsor: its picture, name and line, and its link. */
function sponsorRow(s: Sponsor): HTMLElement {
  const picture = s.image && isWebUrl(s.image) ? h("img", { cls: "hub-ad-img", attrs: { src: s.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer" } }) : null;
  return h(
    "a",
    { cls: "hub-ad-sponsor", attrs: { href: s.url, target: "_blank", rel: "noopener sponsored" } },
    picture,
    h("span", { cls: "hub-ad-text" }, h("strong", { text: s.name }), s.text ? h("span", { text: s.text }) : null),
    h("span", { cls: "btn small", text: s.cta || "Visit" }),
  );
}

const SLOT_ART = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>`;

/**
 * The slot with no sponsor in it: where a sponsor's picture, name and line would be, and Enquire. An
 * address on the server opens the enquiry dialog (enquire.ts), as a button that looks like the link
 * it stands for; a web address is a link to it.
 */
function openSlot(way: { readonly form: true } | { readonly form: false; readonly href: string }): HTMLElement {
  const picture = h("span", { cls: "hub-ad-img hub-ad-blank", html: SLOT_ART });
  const text = h("span", { cls: "hub-ad-text" }, h("strong", { text: "Your product here" }), h("span", { text: "Seen by architects and designers each time Rodeo opens." }));
  const enquire = h("span", { cls: "btn small", text: "Enquire" });
  if (!way.form) return h("a", { cls: "hub-ad-sponsor", attrs: { href: way.href, target: "_blank", rel: "noopener" } }, picture, text, enquire);
  const button = h("button", { cls: "hub-ad-sponsor hub-ad-slot-btn", attrs: { type: "button" } }, picture, text, enquire);
  button.addEventListener("click", () => openEnquiry("start"));
  return button;
}

/** A block holding Carbon's script, which puts its ad (#carbonads) beside itself; `filled` runs when it has. */
function carbonBlock(c: CarbonAd, filled: () => void): HTMLElement {
  const block = h("div", { cls: "hub-ad-carbon" });
  const watch = new MutationObserver(() => {
    if (!block.querySelector("#carbonads")) return;
    watch.disconnect();
    filled();
  });
  watch.observe(block, { childList: true, subtree: true });
  const script = document.createElement("script");
  script.async = true;
  script.id = "_carbonads_js";
  script.src = `https://cdn.carbonads.com/carbon.js?serve=${encodeURIComponent(c.serve)}&placement=${encodeURIComponent(c.placement)}`;
  block.append(script);
  return block;
}
