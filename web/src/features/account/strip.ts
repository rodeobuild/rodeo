// The sponsor's line in the editor: one thin row along the foot of the window, under the drawing
// and every bar, for a sponsor an admin set with "also in the editor" (Sponsor.strip). It is a row
// of the window, never over the drawing: a small picture, the name, one line and the link, then
// "Remove ads" (Rodeo Plus, where billing is set up) and a ×.
//
// It comes with the drawing, as the window is laid out for it, so nothing moves under the pointer
// later. Never for Rodeo Plus members, in an embed, on a phone, on someone's first visit (the first
// look at Rodeo has no ad in it), or for someone signed out (their guest bar has the sponsor). The ×
// takes it away for 30 days, for that sponsor: a new sponsor shows again. Shown, followed and closed
// are counted (visits.ts countPrompt "strip").

import { h } from "../../app/dom.ts";
import { store } from "../../app/state.ts";
import { countPrompt } from "../../app/visits.ts";
import { currentUser, onUser, userLoaded } from "../../platform/api.ts";
import type { Sponsor } from "../../platform/protocol.ts";
import { config, onConfig } from "./config.ts";
import { isWebUrl } from "./format.ts";
import { onWho, who } from "./guest.ts";
import { openSupporterDialog } from "./supporter.ts";
import "./strip.css";

/** when this browser first opened Rodeo (ms since the epoch) */
const FIRST_KEY = "openvwx.sponsor.first";
/** the sponsor whose line was closed, and until when it stays away: { id, until } */
const CLOSED_KEY = "openvwx.sponsor.closed";
const AWAY_MS = 30 * 24 * 60 * 60 * 1000;

const CLOSE = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>`;

/** Whether this is the browser's first visit; the visit is noted so the next one is not. */
function firstVisit(): boolean {
  try {
    if (localStorage.getItem(FIRST_KEY) !== null) return false;
    localStorage.setItem(FIRST_KEY, String(Date.now()));
    return true;
  } catch {
    // storage blocked: every visit looks like the first, so no line is shown
    return true;
  }
}

/** the last sponsor asked about, so the store is read once for it (this runs on every change to the drawing) */
let asked: { id: string; closed: boolean } | null = null;

function closed(id: string): boolean {
  if (asked?.id === id) return asked.closed;
  let was = false;
  try {
    const kept = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "null") as { id?: unknown; until?: unknown } | null;
    was = kept !== null && kept.id === id && typeof kept.until === "number" && kept.until > Date.now();
  } catch {
    // storage blocked or the entry unreadable: not closed
  }
  asked = { id, closed: was };
  return was;
}

function rememberClosed(id: string): void {
  asked = { id, closed: true };
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify({ id, until: Date.now() + AWAY_MS }));
  } catch {
    // storage blocked: it stays away for this visit only
  }
}

const first = firstVisit();
const embedded = new URLSearchParams(location.search).has("embed");
const small = matchMedia("(pointer: coarse), (max-width: 560px)");

let strip: HTMLElement | null = null;
/** the sponsor the line on show is for */
let shownId: string | null = null;
let counted = false;

function build(s: Sponsor, canRemove: boolean): HTMLElement {
  const picture = s.image && isWebUrl(s.image) ? h("img", { cls: "sp-strip-img", attrs: { src: s.image, alt: "", referrerpolicy: "no-referrer" } }) : null;
  const link = h(
    "a",
    { cls: "sp-strip-link", attrs: { href: s.url, target: "_blank", rel: "noopener sponsored", translate: "no" } },
    picture,
    h("strong", { text: s.name }),
    s.text ? h("span", { cls: "sp-strip-text", text: s.text }) : null,
    h("span", { cls: "sp-strip-cta", text: s.cta || "Visit" }),
  );
  link.addEventListener("click", () => countPrompt("strip", "taken"));
  const remove = h("button", { cls: "sp-strip-remove", text: "Remove ads", hidden: !canRemove, attrs: { type: "button" } });
  remove.addEventListener("click", () => openSupporterDialog());
  const close = h("button", { cls: "sp-strip-close", html: CLOSE, attrs: { type: "button", "aria-label": "Close", title: "Close" } });
  close.addEventListener("click", () => {
    rememberClosed(s.id);
    countPrompt("strip", "refused");
    render();
  });
  return h("aside", { cls: "sp-strip", attrs: { "aria-label": "Sponsored" } }, h("span", { cls: "sp-strip-tag", text: "Sponsored" }), link, h("span", { cls: "sp-strip-end" }, remove, close));
}

function render(): void {
  const cfg = config();
  const s = cfg?.sponsor ?? null;
  const wanted =
    s !== null &&
    s.strip === true &&
    isWebUrl(s.url) &&
    !first &&
    !embedded &&
    !small.matches &&
    who() === "user" &&
    store.session !== null &&
    userLoaded() &&
    currentUser()?.plan !== "supporter" &&
    !closed(s.id);
  if (!wanted) {
    strip?.remove();
    strip = null;
    shownId = null;
    return;
  }
  // the same sponsor's line stays as it is; only "Remove ads" follows the config
  if (strip && shownId === s.id) {
    const remove = strip.querySelector<HTMLElement>(".sp-strip-remove");
    if (remove) remove.hidden = !cfg?.billing;
    return;
  }
  strip?.remove();
  strip = build(s, Boolean(cfg?.billing));
  shownId = s.id;
  document.querySelector(".app")?.append(strip);
  if (!counted) {
    counted = true;
    countPrompt("strip", "shown");
  }
}

onConfig(render);
onUser(render);
onWho(render);
store.on("session", render);
small.addEventListener("change", render);
