// The sponsor wall (/sponsors, web/sponsors.html): the main sponsor, the website sponsors' logos, then
// the names of people who give every month and of those who gave once, as bricks in a wall
// (courses.ts lays them). The server answers what is on it (GET /api/sponsors, sponsorWall.ts): only
// names people asked to have there and an admin has let through, oldest first, and no amounts. A place
// nobody has taken yet shows as one: a dashed brick for a sponsor, and an orange one after the last name.

import { h } from "../app/dom.ts";
import { enquiryHref, isWebUrl } from "../features/account/format.ts";
import type { Sponsor, SponsorLogo, SponsorWall } from "../platform/protocol.ts";
import { layCourses, type WallSize } from "./courses.ts";
import { logoPictures } from "./logo.ts";

/** where a gift is made: the landing page's support section */
const GIVE = "/#support";
/** the logo row holds this many places at least, so a few logos are not stretched over the wall */
const LEAST_LOGOS = 4;
const JOINT = 7;

/** The brick after the last name of `names`, and the sizes its section's bricks are laid at. */
interface Names {
  readonly cls: "w-month" | "w-once";
  readonly half: number;
  readonly blank: number;
  readonly least: number;
}

const MONTH: Names = { cls: "w-month", half: 46, blank: 170, least: 2 };
const ONCE: Names = { cls: "w-once", half: 46, blank: 120, least: 3 };

async function fetchWall(): Promise<SponsorWall | null> {
  try {
    const r = await fetch("/api/sponsors", { credentials: "omit" });
    if (r.ok) return (await r.json()) as SponsorWall;
  } catch {
    // no server behind this page, or no network
  }
  // the dev server has no API: made-up names, so the page can be worked on (?empty for a bare wall)
  if (!import.meta.env.DEV) return null;
  const { sampleWall } = await import("./sample.ts");
  return sampleWall(location.search.includes("empty"));
}

function tag(text: string): HTMLElement {
  return h("h2", { cls: "w-tag", text });
}

function blankBrick(cls: string): HTMLElement {
  return h("span", { cls: `w-b ${cls}`, attrs: { "aria-hidden": "true" } });
}

function mainSponsor(s: Sponsor): HTMLElement {
  return h(
    "a",
    { cls: "w-b w-main", attrs: { href: s.url, target: "_blank", rel: "noopener sponsored" } },
    ...logoPictures(s, "w-main-logo"),
    h("span", { cls: "w-who" }, h("strong", { text: s.name }), s.text ? h("span", { text: s.text }) : null),
  );
}

function openMain(href: string): HTMLElement {
  return h(
    "a",
    { cls: "w-b w-main w-open", attrs: { href, target: "_blank", rel: "noopener" } },
    h("span", { text: "Your product here" }),
    h("span", { cls: "w-btn quiet", text: "Enquire" }),
  );
}

function logoBrick(l: SponsorLogo): HTMLElement {
  return h("a", { cls: "w-b w-logo", attrs: { href: l.url, target: "_blank", rel: "noopener sponsored", title: l.name } }, ...logoPictures(l, "w-logo-img", l.name));
}

/** The website sponsors' logos, then the place for one more, then blank bricks up to a row. */
function logoRow(logos: readonly SponsorLogo[], enquire: string | null): HTMLElement {
  const row = h("div", { cls: "w-logos" }, ...logos.map(logoBrick));
  if (enquire) row.append(h("a", { cls: "w-b w-logo w-open", text: "Your logo", attrs: { href: enquire, target: "_blank", rel: "noopener", "aria-label": "Your logo here: enquire" } }));
  while (row.childElementCount < LEAST_LOGOS) row.append(blankBrick("w-logo"));
  return row;
}

/** A section's names as bricks, laid again whenever the wall's width changes. */
function namesWall(names: readonly string[], give: boolean, look: Names): { readonly el: HTMLElement; readonly lay: () => void } {
  const el = h("div", { cls: "w-courses", attrs: { role: "list" } });
  const bricks: HTMLElement[] = names.map((n) => h("span", { cls: `w-b ${look.cls}`, attrs: { role: "listitem", title: n, dir: "auto" } }, h("span", { cls: "w-name", text: n })));
  if (give) bricks.push(h("span", { cls: "w-you-item", attrs: { role: "listitem" } }, h("a", { cls: `w-b ${look.cls} w-you`, text: "You?", attrs: { href: GIVE, "aria-label": "You? Add your name" } })));

  let widths: number[] | null = null;
  let laidAt = 0;
  const lay = (): void => {
    const width = el.clientWidth;
    if (width === 0 || (widths && width === laidAt)) return;
    if (!widths) {
      // each brick at the width its name needs, on one long line nobody sees
      const line = h("div", { cls: "w-measure" }, ...bricks);
      el.append(line);
      widths = bricks.map((b) => Math.ceil(b.getBoundingClientRect().width));
      line.remove();
    }
    laidAt = width;
    const phone = width < 560;
    const size: WallSize = { width, gap: JOINT, half: phone ? look.half / 2 : look.half, blank: phone ? look.blank * 0.7 : look.blank, least: look.least };
    el.style.setProperty("--w-half", `${size.half}px`);
    el.replaceChildren(
      ...layCourses(widths, size).map((c) => {
        const row = h("div", { cls: "w-c", attrs: { role: "presentation" } }, ...c.bricks.map((i) => bricks[i]));
        for (let i = 0; i < c.blanks; i++) row.append(blankBrick(`${look.cls} w-blank`));
        const half = blankBrick(`${look.cls} w-half`);
        if (c.half === "start") row.prepend(half);
        else row.append(half);
        return row;
      }),
    );
  };
  return {
    el,
    lay: () => {
      widths = null;
      lay();
    },
  };
}

async function show(host: HTMLElement): Promise<void> {
  const [wall] = await Promise.all([fetchWall(), document.fonts.ready.catch(() => undefined)]);
  if (!wall) {
    host.replaceChildren(h("p", { cls: "w-note", text: "The names didn't load. Reload the page to try again.", attrs: { role: "status" } }));
    return;
  }
  document.querySelector<HTMLElement>("#add")!.hidden = !wall.donate;

  const enquire = enquiryHref(wall.contact);
  const sponsor = wall.sponsor && isWebUrl(wall.sponsor.url) ? wall.sponsor : null;
  const parts: HTMLElement[] = [];
  if (sponsor) parts.push(tag("Main sponsor"), mainSponsor(sponsor));
  else if (enquire) parts.push(tag("Main sponsor"), openMain(enquire));
  if (wall.logos.length > 0 || enquire) parts.push(tag("Sponsors"), logoRow(wall.logos, enquire));

  const month = namesWall(wall.monthly, wall.donate, MONTH);
  const once = namesWall(wall.once, wall.donate, ONCE);
  parts.push(tag("Every month"), month.el, tag("One-off"), once.el, h("div", { cls: "w-ground", attrs: { "aria-hidden": "true" } }));
  host.replaceChildren(...parts);

  // a face that arrives after the names are measured changes their widths; a new width changes the courses
  const lay = (): void => {
    month.lay();
    once.lay();
  };
  lay();
  document.fonts.addEventListener("loadingdone", lay);
  let width = host.clientWidth;
  new ResizeObserver(() => {
    if (host.clientWidth === width) return;
    width = host.clientWidth;
    lay();
  }).observe(host);
}

void show(document.querySelector<HTMLElement>("#wall")!);
