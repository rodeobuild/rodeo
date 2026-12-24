// The Start page's art (welcome.css places it): the landing page's three projects, played by the same
// player (landing/scene/player.ts). A house, a stage and a gearbox take turns: each plan draws
// itself, stands up into a model and is rendered, at night in the dark theme and by day in the light
// one. The player is fetched once the page has settled, and gives its graphics memory back whenever
// the page goes away, so none is held under a drawing. While Rodeo is not the window in front, or
// with Reduce Motion, it rests on the rendered picture. Where there is no WebGL the card keeps its
// words alone.

import { reducedMotion } from "../landing/lib.ts";
import type { Player } from "../landing/scene/player.ts";
import { h } from "./dom.ts";

/** how much larger than on the landing page's wide window each way is drawn, so it fills the card's short room and no more */
const ZOOM = { plan: 1.22, model: 1.55, render: 1.58, site: 1 } as const;
/** the art's shape those sizes fill, width to height; a narrower one is drawn smaller */
const SHAPE = 1.6;

const isNight = (): boolean => document.documentElement.dataset.theme !== "light";

/** Runs `fn` once the page has nothing better to do. */
function whenIdle(fn: () => void): void {
  if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: 1000 });
  else setTimeout(fn, 200);
}

export function startArt(): HTMLElement {
  const art = h("div", { cls: "art", attrs: { "aria-hidden": "true" } });
  let player: Player | null = null;
  let width = 0;
  let height = 0;
  /** counts the page's showings, so one that ended while the player loaded is left alone */
  let showing = 0;

  const begin = async (): Promise<void> => {
    const mine = ++showing;
    const { createPlayer, ORDER } = await import("../landing/scene/player.ts");
    if (mine !== showing) return;
    const canvas = h("canvas");
    art.replaceChildren(canvas);
    // each day another project leads
    const first = ORDER[Math.floor(Date.now() / 86_400_000) % ORDER.length] ?? "house";
    const made = createPlayer(
      canvas,
      {
        small: () => true,
        ground: 0xeff3f7,
        // over the words (a narrow page) the art fades out at its foot, so the drawing sits a little higher
        place: (mode) => ({ sx: 0, sy: height < 250 ? -0.06 : -0.03, back: 1, zoom: ZOOM[mode] * Math.min(1, width / height / SHAPE) }),
        visible: () => !made.settled() || (document.hasFocus() && !reducedMotion),
        rolling: () => document.hasFocus(),
      },
      first,
      isNight(),
    );
    player = made;
    made.resize(width, height);
    await made.begin();
  };
  const end = (): void => {
    showing++;
    player?.dispose();
    player = null;
    art.replaceChildren();
  };

  // no size means the page is hidden: a drawing is in front, or one is opening
  new ResizeObserver(() => {
    const was = width * height > 0;
    width = art.clientWidth;
    height = art.clientHeight;
    const is = width * height > 0;
    if (was && is) player?.resize(width, height);
    else if (was) end();
    else if (is) {
      whenIdle(() => {
        if (width * height === 0 || player) return;
        begin().catch((e: unknown) => console.warn("[start] the art did not start:", e));
      });
    }
  }).observe(art);
  addEventListener("focus", () => player?.wake());
  new MutationObserver(() => player?.setNight(isNight())).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return art;
}
