/// <reference types="vite/client" />
// The support section: a few suggested amounts, each of which draws a little more of a small
// building (a line, a wall, a room, a whole floor), and one button that opens the donation page
// with that amount filled in. No goal and no total are shown: the ask is open.
//
// Where the money goes is the server's to say: GET /api/config gives `funding.links`, the first of
// which is the pay-what-you-want link (FUNDING_LINKS, docs/PLATFORM.md). Links whose label says
// "month" ("£10 a month|https://…") are monthly amounts, and a Monthly | Once switch appears when
// there are any; one labelled "Manage…" is where a monthly gift is changed or stopped. A server with
// no link has no section: it takes itself off the page.

import { appUrl } from "../links.ts";
import { h, reducedMotion, s } from "../lib.ts";
import { localeNow, say } from "../i18n/say.ts";

interface FundingLink {
  readonly label: string;
  readonly url: string;
}

interface Config {
  readonly billing?: boolean;
  readonly funding?: { readonly currency?: string; readonly links?: readonly FundingLink[] } | null;
  readonly plans?: { readonly supporter?: { readonly monthly?: string } };
}

/** One thing to pick: an amount, the page that takes it, and how much of the building it draws. */
interface Gift {
  readonly amount: number;
  readonly href: string;
  /** 1 a line, 2 a wall, 3 a room, 4 a floor */
  readonly stage: number;
}

/** the amounts suggested for a single gift, in whole units of the currency */
const ONCE = [5, 15, 40, 100];
const DRAWS = ["", "a line", "a wall", "a room", "a floor"];
/** the suggested amount picked at the start */
const START = 1;

// ---- the building, in a drawing's isometric view: x runs right and down, y left and down, z up ----
const S = 40;
const OX = 262;
const OY = 150;
const W = 6;
const D = 4.5;
const H = 3;

const at = (x: number, y: number, z: number): string => `${(OX + (x - y) * 0.866 * S).toFixed(1)} ${(OY + (x + y) * 0.5 * S - z * S).toFixed(1)}`;
const path = (points: readonly (readonly [number, number, number])[], close = false): string =>
  `M${points.map(([x, y, z]) => at(x, y, z)).join("L")}${close ? "Z" : ""}`;

/** A line that draws itself on when its stage arrives. */
const line = (points: readonly (readonly [number, number, number])[], cls = "", close = false): SVGPathElement =>
  s("path", { class: `sp-line ${cls}`, d: path(points, close), pathLength: 1 });
/** A surface that fades in behind its lines. */
const face = (points: readonly (readonly [number, number, number])[], cls: string): SVGPathElement => s("path", { class: `sp-face ${cls}`, d: path(points, true) });

function building(): { svg: SVGSVGElement; stages: SVGGElement[] } {
  const svg = s("svg", { class: "sp-svg", viewBox: "0 0 520 400", "aria-hidden": "true" });

  // the ground: a grid to build on
  let grid = "";
  for (let i = -2; i <= W + 2; i++) grid += `M${at(i, -2, 0)}L${at(i, D + 2, 0)}`;
  for (let j = -2; j <= D + 2; j += 0.5) if (Number.isInteger(j) || j === D + 2) grid += `M${at(-2, j, 0)}L${at(W + 2, j, 0)}`;
  svg.append(s("path", { class: "sp-grid", d: grid }));

  const stage = (n: number, ...parts: SVGElement[]): SVGGElement => s("g", { class: "sp-stage", "data-stage": n }, ...parts);

  // 1. a line: the foot of the front wall, with the two handles of something just drawn
  const handle = (x: number, y: number): SVGRectElement => {
    const [px, py] = at(x, y, 0).split(" ").map(Number) as [number, number];
    return s("rect", { class: "sp-handle", x: px - 3.5, y: py - 3.5, width: 7, height: 7, rx: 1.5 });
  };
  const one = stage(
    1,
    line([
      [0, D, 0],
      [W, D, 0],
    ]),
    handle(0, D),
    handle(W, D),
  );

  // 2. a wall: that line stood up, with a window in it
  const two = stage(
    2,
    face(
      [
        [0, D, 0],
        [W, D, 0],
        [W, D, H],
        [0, D, H],
      ],
      "sp-left",
    ),
    line(
      [
        [0, D, 0],
        [0, D, H],
        [W, D, H],
        [W, D, 0],
      ],
      "",
    ),
    line(
      [
        [1.3, D, 1],
        [3.5, D, 1],
        [3.5, D, 2.2],
        [1.3, D, 2.2],
      ],
      "sp-thin",
      true,
    ),
    line(
      [
        [2.4, D, 1],
        [2.4, D, 2.2],
      ],
      "sp-thin",
    ),
  );

  // 3. a room: the floor, the far walls seen through, and the side wall with its door
  const three = stage(
    3,
    face(
      [
        [0, 0, 0],
        [W, 0, 0],
        [W, D, 0],
        [0, D, 0],
      ],
      "sp-floor",
    ),
    line(
      [
        [0, D, 0],
        [0, 0, 0],
        [W, 0, 0],
      ],
      "sp-far",
    ),
    line(
      [
        [0, 0, 0],
        [0, 0, H],
      ],
      "sp-far",
    ),
    line(
      [
        [0, D, H],
        [0, 0, H],
        [W, 0, H],
      ],
      "sp-far",
    ),
    face(
      [
        [W, 0, 0],
        [W, D, 0],
        [W, D, H],
        [W, 0, H],
      ],
      "sp-right",
    ),
    line([
      [W, D, 0],
      [W, 0, 0],
      [W, 0, H],
      [W, D, H],
    ]),
    line(
      [
        [W, 1.5, 0],
        [W, 1.5, 2.15],
        [W, 2.6, 2.15],
        [W, 2.6, 0],
      ],
      "sp-thin",
    ),
  );

  // 4. a floor: the roof on, and a tree beside it
  const O = 0.45; // the roof's overhang
  const T = 0.28; // and its thickness
  const roofTop: (readonly [number, number, number])[] = [
    [-O, -O, H + T],
    [W + O, -O, H + T],
    [W + O, D + O, H + T],
    [-O, D + O, H + T],
  ];
  const tree = s("g", { class: "sp-tree" });
  const [tx, ty] = at(-1.2, D + 1.1, 0).split(" ").map(Number) as [number, number];
  tree.append(
    s("path", { class: "sp-line sp-thin", d: `M${tx} ${ty}V${ty - 44}`, pathLength: 1 }),
    s("circle", { class: "sp-crown", cx: tx, cy: ty - 62, r: 24 }),
    s("circle", { class: "sp-crown", cx: tx + 15, cy: ty - 46, r: 14 }),
  );
  const four = stage(
    4,
    s(
      "g",
      { class: "sp-roof" },
      face(roofTop, "sp-top"),
      face(
        [
          [-O, D + O, H + T],
          [W + O, D + O, H + T],
          [W + O, D + O, H],
          [-O, D + O, H],
        ],
        "sp-left",
      ),
      face(
        [
          [W + O, -O, H + T],
          [W + O, D + O, H + T],
          [W + O, D + O, H],
          [W + O, -O, H],
        ],
        "sp-right",
      ),
      line(roofTop, "", true),
      line([
        [-O, D + O, H + T],
        [-O, D + O, H],
        [W + O, D + O, H],
        [W + O, -O, H],
        [W + O, -O, H + T],
      ]),
      line([
        [W + O, D + O, H + T],
        [W + O, D + O, H],
      ]),
    ),
    tree,
  );

  // far things first, so nearer ones cover them
  svg.append(three, one, two, four);

  return { svg, stages: [one, two, three, four] };
}

/** "£15" for 15, in the server's currency. */
function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(localeNow(), { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** The donation page with an amount filled in (Stripe's payment links read prefilled_amount, in pence or cents). */
function withAmount(url: string, amount: number): string {
  try {
    const u = new URL(url);
    u.searchParams.set("prefilled_amount", String(Math.round(amount * 100)));
    return u.href;
  } catch {
    return url;
  }
}

async function config(): Promise<Config | null> {
  try {
    const r = await fetch("/api/config", { credentials: "omit" });
    if (r.ok) return (await r.json()) as Config;
  } catch {
    // no server behind this page
  }
  // the dev server has no API: a stand-in, so the section can be seen and worked on (?monthly adds monthly amounts)
  if (!import.meta.env.DEV) return null;
  const monthly = location.search.includes("monthly")
    ? [...[5, 10, 25].map((n) => ({ label: `£${n} a month`, url: `https://example.com/monthly-${n}` })), { label: "Manage a monthly gift", url: "https://example.com/manage" }]
    : [];
  return { billing: true, plans: { supporter: { monthly: "£2/month" } }, funding: { currency: "GBP", links: [{ label: "Donate", url: "https://example.com/donate" }, ...monthly] } };
}

export async function mount(el: HTMLElement): Promise<void> {
  const cfg = await config();
  const links = cfg?.funding?.links ?? [];
  // a link whose label says "manage" or "cancel" is where a monthly gift is changed or stopped (Stripe's customer portal)
  const isManage = (l: FundingLink): boolean => /manage|cancel/i.test(l.label);
  const manage = links.find(isManage);
  const once = links.find((l) => !/month/i.test(l.label) && !isManage(l));
  if (!once) {
    // nowhere to give: the section has nothing to say, and the footer's link to it goes with it
    el.closest(".band")?.remove();
    for (const a of document.querySelectorAll('a[href="#support"]')) a.remove();
    return;
  }
  const currency = cfg?.funding?.currency ?? "GBP";

  const sets: { once: Gift[]; monthly: Gift[] } = {
    once: ONCE.map((amount, i) => ({ amount, href: withAmount(once.url, amount), stage: i + 1 })),
    monthly: links
      .filter((l) => /month/i.test(l.label) && !isManage(l))
      .map((l) => ({ amount: Number(/\d+(?:\.\d+)?/.exec(l.label)?.[0] ?? 0), href: l.url }))
      .filter((l) => l.amount > 0)
      .sort((a, b) => a.amount - b.amount)
      .slice(0, 4)
      // the largest monthly amount draws the whole floor, and the others the stages below it
      .map((l, i, all) => ({ ...l, stage: 4 - (all.length - 1 - i) })),
  };
  let mode: "once" | "monthly" = "once";
  let picked = START;

  // ---- the picture ----
  const { svg, stages } = building();
  const caption = h("p", { class: "sp-caption mono", "aria-hidden": "true" });
  const art = h("div", { class: "sp-art", "aria-hidden": "true" }, svg, caption);

  // ---- the choices ----
  const tiles = h("div", { class: "sp-tiles", role: "group", "aria-label": say("How much to give") });
  const give = h("a", { class: "btn primary big sp-give" });
  const giveText = h("span");
  give.append(
    giveText,
    s("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" }, s("path", { d: "M3 8h9.5M8.5 3.5 13 8l-4.5 4.5", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" })),
  );
  const other = h("a", { class: "sp-other", href: once.url, text: say("Another amount") });
  const fine = h("p", { class: "sp-fine" });

  /** A choice's name for a screen reader: "£15: a room", with "a month" for a monthly gift, in the page's language. */
  const tileLabel = (g: Gift): string => {
    const amount = money(g.amount, currency);
    const draw = say(DRAWS[g.stage] ?? "");
    return mode === "monthly" ? say("{0} a month: {1}", amount, draw) : say("{0}: {1}", amount, draw);
  };

  const show = (): void => {
    const gifts = sets[mode];
    const gift = gifts[Math.min(picked, gifts.length - 1)];
    if (!gift) return;
    tiles.style.setProperty("--n", String(gifts.length));
    tiles.dataset.n = String(gifts.length);
    tiles.replaceChildren(
      ...gifts.map((g, i) => {
        const tile = h(
          "button",
          { type: "button", class: "sp-tile", "aria-pressed": String(g === gift), "aria-label": tileLabel(g) },
          h("b", { text: money(g.amount, currency) }),
          h("span", { text: say(DRAWS[g.stage] ?? "") }),
        );
        tile.addEventListener("click", () => {
          picked = i;
          show();
        });
        return tile;
      }),
    );
    giveText.textContent = mode === "monthly" ? say("Give {0} a month", money(gift.amount, currency)) : say("Give {0}", money(gift.amount, currency));
    // a monthly gift runs until it is stopped: say so, and where to stop it
    if (mode === "monthly") fine.replaceChildren(say("Paid through Stripe. Stop whenever you like"), ...(manage ? [": ", h("a", { href: manage.url, text: say("manage a monthly gift") }), "."] : ["."]));
    else fine.replaceChildren(say("Paid through Stripe. No account needed."));
    other.hidden = mode === "monthly";
    give.href = gift.href;
    const draws = say(DRAWS[gift.stage] ?? "");
    caption.replaceChildren(h("b", { text: money(gift.amount, currency) }), ` ${mode === "monthly" ? say("a month draws {0}", draws) : say("draws {0}", draws)}`);
    stages.forEach((g, i) => {
      g.classList.toggle("on", i < gift.stage);
      g.classList.toggle("now", i === gift.stage - 1);
    });
  };

  const side = h("div", { class: "sp-side" });
  if (sets.monthly.length > 0) {
    const tabs = h("div", { class: "sp-tabs", role: "group", "aria-label": say("How often") });
    const tab = (which: "once" | "monthly", text: string): HTMLButtonElement => {
      const b = h("button", { type: "button", class: "sp-tab", "aria-pressed": String(which === mode), text });
      b.addEventListener("click", () => {
        mode = which;
        picked = Math.min(START, sets[which].length - 1);
        for (const t of tabs.children) t.setAttribute("aria-pressed", String(t === b));
        show();
      });
      return b;
    };
    tabs.append(tab("monthly", say("Monthly")), tab("once", say("Once")));
    // a living is made month by month: where monthly amounts exist they come first
    mode = "monthly";
    picked = Math.min(START, sets.monthly.length - 1);
    tabs.firstElementChild?.setAttribute("aria-pressed", "true");
    tabs.lastElementChild?.setAttribute("aria-pressed", "false");
    side.append(tabs);
  }
  else side.append(h("span", { class: "tag sp-kind", text: say("Give once") }));
  side.append(tiles, h("div", { class: "sp-go" }, give, other), fine);
  const plus = cfg?.billing ? cfg.plans?.supporter?.monthly : undefined;
  if (plus) {
    // the server's price is "£2/month": the amount goes into the sentence, and the sentence says "a month" in the page's language
    side.append(
      h("p", { class: "sp-fine sp-plus" }, `${say("Rather get something back?")} `, h("a", { href: appUrl(), text: "Rodeo Plus" }), ` ${say("is {0} a month in the app, with room for every drawing.", plus.split("/")[0] ?? plus)}`),
    );
  }

  el.append(h("div", { class: "card sp-card" }, art, side));

  // the building draws itself up to the amount picked, the first time it is seen
  if (reducedMotion) {
    show();
    return;
  }
  const upTo = (): number => sets[mode][Math.min(picked, sets[mode].length - 1)]?.stage ?? 1;
  show();
  stages.forEach((g) => g.classList.remove("on", "now"));
  let n = 0;
  const step = (): void => {
    if (n >= upTo()) {
      show();
      return;
    }
    stages[n]?.classList.add("on", "now");
    stages[n - 1]?.classList.remove("now");
    n++;
    setTimeout(step, 520);
  };
  setTimeout(step, 250);
}
