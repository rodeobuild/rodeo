// The gallery picture (the "Publish to the gallery" tile): two columns of small drawing cards drifting
// slowly upward in a seamless loop. Every so often one card lifts and offers to open a copy.
import { animate, easeInOut, easeOut, h, ramp, s } from "../../lib.ts";
import { say } from "../../i18n/say.ts";

const LOOP = 14; // seconds for a column to move one set of cards, so the wall joins up
// the cards that lift: which card (its index in DRAWINGS) and when in the loop
const PICKS = [
  { card: 1, at: 3.0 },
  { card: 4, at: 10.0 },
];
const LIFT = 2.6; // seconds a picked card stays lifted

// Each drawing is a plan of a small thing, in a 120 by 90 box, drawn with the same thin strokes.
const LN = "tl-ga-ln";

function drawing(i: number): SVGSVGElement {
  const kids: SVGElement[] = [];
  if (i === 0) {
    // a floor plan: outer walls with a window and a door gap, two partitions, a bed, a table and a sofa
    kids.push(
      s("path", { class: LN, d: "M24 8H10V82H110V8H40" }),
      s("path", { class: LN, d: "M24 6.5H40M24 9.5H40" }),
      s("path", { class: LN, d: "M56 8V50M56 58V82" }),
      s("path", { class: LN, d: "M56 50H110" }),
      s("path", { class: LN, d: "M56 50V58" }),
      s("rect", { class: LN, x: 14, y: 16, width: 20, height: 22 }),
      s("path", { class: LN, d: "M14 26H34" }),
      s("circle", { class: LN, cx: 84, cy: 24, r: 7 }),
      s("rect", { class: LN, x: 64, y: 64, width: 16, height: 12, rx: 2 }),
      s("path", { class: LN, d: "M80 64V52" }),
    );
  } else if (i === 1) {
    // a section through a house: its roof, walls, a floor, two windows, a door and the ground with its hatching
    kids.push(
      s("path", { class: LN, d: "M18 46L60 18L102 46" }),
      s("path", { class: LN, d: "M26 46V76M94 46V76" }),
      s("path", { class: LN, d: "M26 60H94" }),
      s("path", { class: LN, d: "M82 30V20H88V35" }),
      s("rect", { class: LN, x: 36, y: 50, width: 14, height: 10 }),
      s("rect", { class: LN, x: 70, y: 50, width: 14, height: 10 }),
      s("rect", { class: LN, x: 52, y: 64, width: 14, height: 12 }),
      s("path", { class: LN, d: "M4 76H116" }),
      s("path", { class: LN, d: "M8 80L4 84M22 80L18 84M36 80L32 84M50 80L46 84M64 80L60 84M78 80L74 84M92 80L88 84M106 80L102 84" }),
    );
  } else if (i === 2) {
    // an isometric of two blocks, the taller one behind, drawn back to front so the hidden edges stay hidden
    const S = 6;
    const P = (x: number, y: number, z: number): string => `${(60 + (x - y) * 0.866 * S).toFixed(2)} ${(52 + (x + y) * 0.5 * S - z * S).toFixed(2)}`;
    const prism = (x0: number, x1: number, y0: number, y1: number, hgt: number): SVGPolygonElement[] => [
      s("polygon", { class: `${LN} tl-ga-face`, points: `${P(x1, y0, 0)} ${P(x1, y1, 0)} ${P(x1, y1, hgt)} ${P(x1, y0, hgt)}` }),
      s("polygon", { class: `${LN} tl-ga-face`, points: `${P(x0, y1, 0)} ${P(x1, y1, 0)} ${P(x1, y1, hgt)} ${P(x0, y1, hgt)}` }),
      s("polygon", { class: `${LN} tl-ga-face`, points: `${P(x0, y0, hgt)} ${P(x1, y0, hgt)} ${P(x1, y1, hgt)} ${P(x0, y1, hgt)}` }),
    ];
    kids.push(s("polygon", { class: LN, fill: "none", points: `${P(-4, -4, 0)} ${P(4, -4, 0)} ${P(4, 4, 0)} ${P(-4, 4, 0)}` }));
    kids.push(...prism(-2.5, 1, -2.5, 0, 5));
    kids.push(...prism(1, 3, 0, 3, 2.5));
  } else if (i === 3) {
    // a site plan: the boundary, a building, a car park and trees as circles, and a north arrow
    kids.push(
      s("path", { class: LN, d: "M12 14L106 10L110 78L18 80Z" }),
      s("rect", { class: LN, x: 34, y: 30, width: 36, height: 26 }),
      s("path", { class: LN, d: "M74 60H100M74 66H100M74 72H100" }),
      s("circle", { class: LN, cx: 24, cy: 24, r: 4 }),
      s("circle", { class: LN, cx: 90, cy: 28, r: 6 }),
      s("circle", { class: LN, cx: 98, cy: 46, r: 4.5 }),
      s("circle", { class: LN, cx: 86, cy: 52, r: 3.5 }),
      s("circle", { class: LN, cx: 22, cy: 60, r: 5.5 }),
      s("path", { class: LN, d: "M110 14V6M108 9L110 6L112 9" }),
    );
  } else if (i === 4) {
    // a stair in elevation: a floor, the landing above, nine steps and a handrail on posts
    kids.push(
      s("path", { class: LN, d: "M6 80H114M80 20H114" }),
      s("path", { class: LN, d: "M12 80V73.3H19.5V66.7H27V60H34.5V53.3H42V46.7H49.5V40H57V33.3H64.5V26.7H72V20H80" }),
      s("path", { class: LN, d: "M12 66L72 10H114" }),
      s("path", { class: LN, d: "M12 66V60M27 52V46M42 38V32M57 24V18M72 10V4" }),
    );
  } else {
    // a truss: a pitched top chord, a flat bottom chord, zig-zag webs and a support at each end
    kids.push(
      s("path", { class: LN, d: "M10 62L60 22L110 62Z" }),
      s("path", { class: LN, d: "M22 62L35 42L48 62L60 42L72 62L85 42L98 62" }),
      s("path", { class: LN, d: "M4 70H16L10 62ZM104 70H116L110 62Z" }),
      s("path", { class: LN, d: "M4 74H16M104 74H116" }),
    );
  }
  return s("svg", { class: "tl-ga-draw", viewBox: "0 0 120 90", "aria-hidden": "true" }, ...kids);
}

const TITLES = [0.56, 0.4, 0.62, 0.48, 0.58, 0.44];

interface CardRef {
  index: number;
  card: HTMLDivElement;
  hl: HTMLSpanElement;
  bar: HTMLSpanElement;
  pill: HTMLSpanElement;
}

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;
  art.classList.add("tl-ga-art");

  const refs: CardRef[] = [];
  // one column of cards: the set twice over, so moving it by one set's height joins up
  const column = (indices: number[]): { track: HTMLDivElement; sets: HTMLDivElement[] } => {
    const sets = [0, 1].map(() => {
      const set = h("div", { class: "tl-ga-set" });
      for (const index of indices) {
        const hl = h("span", { class: "tl-ga-hl" });
        const bar = h("span", { class: "tl-ga-bar", style: `width: ${Math.round((TITLES[index] ?? 0.5) * 100)}%` });
        const pill = h("span", { class: "tl-ga-pill", text: say("Open a copy") });
        const card = h("div", { class: "tl-ga-card" }, hl, drawing(index), bar, pill);
        refs.push({ index, card, hl, bar, pill });
        set.append(card);
      }
      return set;
    });
    return { track: h("div", { class: "tl-ga-track" }, ...sets), sets };
  };
  const left = column([0, 1, 2]);
  const right = column([3, 4, 5]);
  const wall = h("div", { class: "tl-ga-wall", "aria-hidden": "true" }, h("div", { class: "tl-ga-col" }, left.track), h("div", { class: "tl-ga-col tl-ga-col-b" }, right.track));
  art.append(wall);

  let W = 0;
  let setH = 0;
  animate(
    art,
    (time) => {
      if (art.clientWidth !== W || setH === 0) {
        W = art.clientWidth;
        setH = left.sets[0]?.offsetHeight ?? 0;
      }
      const t = time % LOOP;
      const p = t / LOOP;
      // the left column starts at the top of its set, the right one half a set down, and both drift up
      if (setH > 0) {
        left.track.style.transform = `translateY(${(-(p % 1) * setH).toFixed(2)}px)`;
        right.track.style.transform = `translateY(${(-((p + 0.5) % 1) * setH).toFixed(2)}px)`;
      }
      for (const r of refs) {
        let lift = 0;
        for (const pick of PICKS) {
          if (pick.card !== r.index) continue;
          lift = Math.max(lift, easeOut(ramp(t, pick.at, pick.at + 0.5)) * (1 - easeInOut(ramp(t, pick.at + LIFT - 0.6, pick.at + LIFT))));
        }
        r.card.style.transform = `scale(${(1 + 0.04 * lift).toFixed(4)})`;
        r.hl.style.opacity = lift.toFixed(3);
        r.bar.style.opacity = (1 - lift).toFixed(3);
        r.pill.style.opacity = lift.toFixed(3);
        r.pill.style.transform = `translate(-50%, ${((1 - lift) * 6).toFixed(2)}px)`;
      }
    },
    4.0,
  );
}
