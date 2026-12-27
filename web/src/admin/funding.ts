// The admin page's Funding and sponsor: the donation links (Help > Support Rodeo and the landing
// page's support section) and the sponsor (the card on the start hub, the landing page's sponsors
// row and, if ticked, a line under the drawing), with where enquiries about sponsoring go: while
// there is no sponsor, the start hub and the landing page show an open slot that leads there.
// The website sponsors' logos are a list of lines, like the donation links. One Save writes them all
// to the server. Each card shows how it will look to visitors, as it is typed. A save that fails keeps
// what was typed. The names on the sponsor wall are under them (wall.ts), each changed as it is clicked.

import "./manage.css";
import { h } from "../app/dom.ts";
import { errorMessage } from "../app/toast.ts";
import { enquiryHref, isWebUrl } from "../features/account/format.ts";
import { billing } from "../platform/api.ts";
import type { Funding, FundingLink, Sponsor, SponsorLogo } from "../platform/protocol.ts";
import { logoOnLight, logoPictures } from "../sponsors/logo.ts";
import type { AdminContext } from "./context.ts";
import { card, section } from "./ui.ts";
import { wallSection } from "./wall.ts";

/** The page's controls, read together when it is saved. */
interface Form {
  readonly currency: HTMLInputElement;
  readonly links: HTMLTextAreaElement;
  readonly noSponsor: HTMLInputElement;
  readonly name: HTMLInputElement;
  readonly text: HTMLTextAreaElement;
  readonly url: HTMLInputElement;
  readonly image: HTMLInputElement;
  readonly imageLight: HTMLInputElement;
  readonly cta: HTMLInputElement;
  readonly strip: HTMLInputElement;
  readonly contact: HTMLInputElement;
  readonly logos: HTMLTextAreaElement;
}

function textInput(value: string, attrs: Record<string, string> = {}): HTMLInputElement {
  return h("input", { cls: "adm-input", value, attrs: { type: "text", autocomplete: "off", spellcheck: "false", ...attrs } });
}

/** A labelled control, the label above it. */
function field(label: string, control: HTMLElement): HTMLElement {
  return h("label", { cls: "adm-fund-field" }, h("span", { text: label }), control);
}

/** The donation links as typed, the lines that read "Label | https://…" and have a web address. */
function linksTyped(text: string): FundingLink[] {
  const out: FundingLink[] = [];
  for (const line of text.split(/\r?\n/)) {
    const sep = line.indexOf("|");
    if (sep < 0) continue;
    const label = line.slice(0, sep).trim();
    const url = line.slice(sep + 1).trim();
    if (label && isWebUrl(url)) out.push({ label, url });
  }
  return out;
}

/** A logo's line, "Name | link | logo | logo for light pages", or null when it does not read as one. */
function logoOf(line: string): SponsorLogo | null {
  const [name = "", url = "", image = "", imageLight = "", ...more] = line.split("|").map((part) => part.trim());
  if (!name || !isWebUrl(url) || !isWebUrl(image) || (imageLight && !isWebUrl(imageLight)) || more.length > 0) return null;
  return { name, url, image, imageLight: imageLight || null };
}

function typedLines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
}

/** What one Save writes. */
interface Typed {
  readonly funding: Funding;
  readonly sponsor: Sponsor | null;
  readonly contact: string;
  readonly logos: SponsorLogo[];
}

/** The settings typed, checked; or what is wrong with them. */
function readForm(form: Form, previous: Sponsor | null): Typed | string {
  const currency = form.currency.value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return "Currency: enter a three-letter code, such as GBP.";

  const links: FundingLink[] = [];
  for (const [i, line] of typedLines(form.links.value).entries()) {
    const sep = line.indexOf("|");
    const label = sep < 0 ? "" : line.slice(0, sep).trim();
    const url = sep < 0 ? "" : line.slice(sep + 1).trim();
    if (!label || !isWebUrl(url)) return `Donation link ${i + 1}: write it as "Label | https://…".`;
    links.push({ label, url });
  }

  const contact = form.contact.value.trim();
  if (contact && enquiryHref(contact) === null) return "Sponsor enquiries: enter an email address or a web address, or leave it empty.";

  let sponsor: Sponsor | null = null;
  if (!form.noSponsor.checked) {
    const name = form.name.value.trim();
    const url = form.url.value.trim();
    const image = form.image.value.trim();
    const imageLight = form.imageLight.value.trim();
    if (!name) return "Sponsor name: enter the sponsor's name, or tick No sponsor.";
    if (!isWebUrl(url)) return "Sponsor link: enter the web address the card goes to.";
    if (image && !isWebUrl(image)) return "Sponsor image: enter a web address, or leave it empty.";
    if (imageLight && !isWebUrl(imageLight)) return "Sponsor image for light pages: enter a web address, or leave it empty.";
    sponsor = {
      id: sponsorId(previous, name, url),
      name,
      text: form.text.value.trim(),
      url,
      image: image || null,
      imageLight: imageLight || null,
      cta: form.cta.value.trim() || "Visit",
      strip: form.strip.checked,
    };
  }

  const logos: SponsorLogo[] = [];
  for (const [i, line] of typedLines(form.logos.value).entries()) {
    const logo = logoOf(line);
    if (!logo) return `Website logo ${i + 1}: write it as "Name | https://… | https://logo…".`;
    logos.push(logo);
  }
  return { funding: { currency, links }, sponsor, contact, logos };
}

/**
 * The sponsor's id. The one it had is kept while its name and link are unchanged, so a visitor who
 * hid the card stops seeing it; a new sponsor gets a new id, so its card shows.
 */
function sponsorId(previous: Sponsor | null, name: string, url: string): string {
  if (previous && previous.name === name && previous.url === url) return previous.id;
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** The Support Rodeo dialog's donation links as visitors see them. */
function hostingPreview(form: Form): Node[] {
  const out: Node[] = [h("p", { cls: "adm-fund-title", text: "Support Rodeo, as visitors see it" })];
  const links = linksTyped(form.links.value);
  if (links.length > 0) out.push(h("div", { cls: "adm-fund-links" }, ...links.map((l) => h("span", { cls: "adm-btn small", text: l.label }))));
  return out;
}

/** Logos on a dark and on a light background, whatever this page's theme: one that can't be seen on either shows here. */
function onBoth(logos: readonly { readonly image: string | null; readonly imageLight?: string | null }[]): Node[] {
  const dark = logos.flatMap((l) => logoPictures({ image: l.image || l.imageLight || null }, "adm-fund-logo"));
  const light = logos.flatMap((l) => logoOnLight(l, "adm-fund-logo"));
  if (dark.length === 0 && light.length === 0) return [];
  return [h("div", { cls: "adm-fund-logos" }, h("div", { cls: "adm-fund-dark" }, ...dark), h("div", { cls: "adm-fund-light" }, ...light))];
}

/** The start hub's sponsor card as visitors see it, or what shows instead. */
function sponsorPreview(form: Form, carbon: boolean): Node[] {
  if (form.noSponsor.checked) {
    const open = enquiryHref(form.contact.value.trim()) !== null;
    const none = open ? "No sponsor: the start hub and the landing page show an open slot, \"Your product here\", whose Enquire leads to the address above." : "No sponsor: no ad shows here.";
    return [h("p", { cls: "adm-muted", text: carbon ? "No sponsor: Carbon's ad shows here instead." : none })];
  }
  const pictures = { image: form.image.value.trim(), imageLight: form.imageLight.value.trim() };
  const url = form.url.value.trim();
  const text = form.text.value.trim();
  const out: Node[] = [
    h("p", { cls: "adm-fund-title", text: "On the start hub" }),
    h(
      "div",
      { cls: "adm-fund-ad" },
      ...logoPictures(pictures, "adm-fund-ad-img"),
      h(
        "span",
        { cls: "adm-fund-ad-text" },
        h("strong", { text: form.name.value.trim() || "Sponsor name" }),
        text ? h("span", { text }) : null,
      ),
      h("span", { cls: "adm-btn small", text: form.cta.value.trim() || "Visit" }),
    ),
  ];
  out.push(...onBoth([pictures]));
  if (!isWebUrl(url)) out.push(h("p", { cls: "adm-muted", text: "The card shows once its link is a web address." }));
  return out;
}

/** what was last saved: the page's config is from when it opened, and the tab is made again each time it is shown */
let latest: Typed | null = null;

export function fundingView(ctx: AdminContext): HTMLElement {
  const funding = latest ? latest.funding : ctx.config.funding;
  const sponsor = latest ? latest.sponsor : (ctx.config.sponsor ?? null);
  const contact = latest ? latest.contact : (ctx.config.sponsorContact ?? "");
  const logos = latest ? latest.logos : (ctx.config.sponsorLogos ?? []);
  const carbon = Boolean(ctx.config.carbon);
  // the sponsor last saved: the next save keeps its id while its name and link are unchanged
  let saved: Sponsor | null = sponsor;

  const form: Form = {
    currency: textInput(funding?.currency ?? "GBP", { maxlength: "3" }),
    links: h("textarea", {
      cls: "adm-input",
      value: (funding?.links ?? []).map((l) => `${l.label} | ${l.url}`).join("\n"),
      attrs: { rows: "4", spellcheck: "false" },
    }),
    noSponsor: h("input", { checked: sponsor === null, attrs: { type: "checkbox" } }),
    name: textInput(sponsor?.name ?? "", { maxlength: "80" }),
    text: h("textarea", { cls: "adm-input", value: sponsor?.text ?? "", attrs: { rows: "2", maxlength: "300" } }),
    url: textInput(sponsor?.url ?? "", { type: "url", inputmode: "url", placeholder: "https://" }),
    image: textInput(sponsor?.image ?? "", { type: "url", inputmode: "url", placeholder: "https:// (optional)" }),
    imageLight: textInput(sponsor?.imageLight ?? "", { type: "url", inputmode: "url", placeholder: "https:// (optional)" }),
    cta: textInput(sponsor?.cta ?? "Visit", { maxlength: "24" }),
    strip: h("input", { checked: sponsor ? sponsor.strip === true : true, attrs: { type: "checkbox" } }),
    contact: textInput(contact, { maxlength: "200", placeholder: "sponsor@… or https://…" }),
    logos: h("textarea", {
      cls: "adm-input",
      value: logos.map((l) => [l.name, l.url, l.image, ...(l.imageLight ? [l.imageLight] : [])].join(" | ")).join("\n"),
      attrs: { rows: "4", spellcheck: "false" },
    }),
  };
  const sponsorInputs: (HTMLInputElement | HTMLTextAreaElement)[] = [form.name, form.text, form.url, form.image, form.imageLight, form.cta, form.strip];

  const hostingBox = h("div", { cls: "adm-fund-preview" });
  const sponsorBox = h("div", { cls: "adm-fund-preview" });
  const logosBox = h("div", { cls: "adm-fund-preview" });
  const drawPreviews = (): void => {
    hostingBox.replaceChildren(...hostingPreview(form));
    sponsorBox.replaceChildren(...sponsorPreview(form, carbon));
    const typed = onBoth(typedLines(form.logos.value).map(logoOf).filter((l) => l !== null));
    logosBox.replaceChildren(...typed);
    logosBox.hidden = typed.length === 0;
  };
  const syncSponsor = (): void => {
    for (const c of sponsorInputs) c.disabled = form.noSponsor.checked;
  };

  const hosting = card(
    "Hosting",
    h("p", {
      cls: "adm-card-note",
      text: "The donation links. Stripe has what came in.",
    }),
    field("Currency (a code, such as GBP)", form.currency),
    field("Donation links, one per line: Label | https://…", form.links),
    hostingBox,
  );
  const sponsorCard = card(
    "Sponsor",
    h("p", { cls: "adm-card-note", text: "The card under Recent on the start hub and the landing page's sponsors row. Rodeo Plus members see no ad. Carbon Ads run only while there is no sponsor. The Overview tab counts how often each was seen and followed." }),
    field("Enquiries about sponsoring go to (an email or web address; empty: no open slot is shown)", form.contact),
    h("label", { cls: "adm-check" }, form.noSponsor, "No sponsor"),
    field("Name", form.name),
    field("Text", form.text),
    field("Link", form.url),
    field("Image (optional)", form.image),
    field("Image for light pages (if the one above doesn't show on white)", form.imageLight),
    field("Button text", form.cta),
    h("label", { cls: "adm-check" }, form.strip, "Also a line under the drawing in the editor, which anyone can close"),
    sponsorBox,
  );

  const logosCard = card(
    "Website logos",
    h("p", { cls: "adm-card-note", text: "Logos on the landing page and the wall." }),
    field("One per line: Name | link | logo | logo for light pages (optional)", form.logos),
    logosBox,
  );

  const status = h("p", { cls: "adm-muted", attrs: { role: "status" } });
  const error = h("p", { cls: "adm-error", attrs: { role: "alert" }, hidden: true });
  const saveButton = h("button", { cls: "adm-btn primary", text: "Save", attrs: { type: "button" } });

  const save = async (): Promise<void> => {
    error.hidden = true;
    status.textContent = "";
    const next = readForm(form, saved);
    if (typeof next === "string") {
      error.textContent = next;
      error.hidden = false;
      return;
    }
    saveButton.disabled = true;
    try {
      await billing.setFunding(next.funding);
      await billing.setSponsor(next.sponsor);
      await billing.setSponsorContact(next.contact);
      await billing.setSponsorLogos(next.logos);
      saved = next.sponsor;
      latest = next;
      status.textContent = "Saved";
    } catch (err) {
      error.textContent = errorMessage(err);
      error.hidden = false;
    } finally {
      saveButton.disabled = false;
    }
  };
  saveButton.addEventListener("click", () => void save());

  const body = h(
    "div",
    { cls: "adm-fund-wrap" },
    h("div", { cls: "adm-fund" }, hosting, sponsorCard, logosCard),
    h("div", { cls: "adm-fund-save" }, error, h("div", { cls: "adm-actions" }, saveButton, status)),
  );
  // what is typed shows in the previews at once, and "Saved" goes once something changes
  body.addEventListener("input", () => {
    status.textContent = "";
    drawPreviews();
  });
  body.addEventListener("change", () => {
    status.textContent = "";
    syncSponsor();
    drawPreviews();
  });
  syncSponsor();
  drawPreviews();

  return h("div", {}, section("Funding and sponsor", "The donation links, the sponsor and the website logos. One Save writes them all.", body), wallSection(ctx.signal, (n) => ctx.badge("funding", n)));
}
