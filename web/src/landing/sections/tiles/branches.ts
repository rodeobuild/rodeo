// The branches picture (the wide tile): main with its commits, a branch called option-b that is
// tried and merged back, and the plan saved at each commit as a small thumbnail.
import { animate, clamp, easeInOut, easeOut, easeSpring, h, ramp, s } from "../../lib.ts";

const LOOP = 10;
// a house plan in a 64 by 44 box; the wing is what the branch adds
const HOUSE = "M14 12H40V32H14Z";
const WING = "M40 20H52V32H40";
// where things sit, as fractions of the picture's width
const AT = { start: 0.03, d1: 0.12, d2: 0.28, d3: 0.5, d4: 0.86, end: 0.94, lane0: 0.4, o1: 0.5, o2: 0.68, lane1: 0.78 };

/** A cubic curve from one point to another that starts and ends level, like a branch leaving a line. */
function curve(x0: number, y0: number, x1: number, y1: number): string {
  const k = (x1 - x0) / 2;
  return `M${x0} ${y0}C${x0 + k} ${y0} ${x1 - k} ${y1} ${x1} ${y1}`;
}

/** When main's line reaches a fraction of the width, in loop seconds. */
const mainAt = (f: number): number => 0.3 + ((f - AT.start) / (AT.end - AT.start)) * 2.5;
/** When option-b's line reaches a fraction of the width, in loop seconds. */
const laneAt = (f: number): number => 2.2 + ((f - AT.lane0) / (AT.lane1 - AT.lane0)) * 1.4;

/** Draws a path on from nothing (p = 0) to all of it (p = 1). */
function draw(path: SVGPathElement, length: number, p: number): void {
  path.style.strokeDasharray = `${length} ${length}`;
  path.style.strokeDashoffset = `${length * (1 - p)}`;
}

/** A commit dot pops in, with a little spring, from t0. */
function pop(node: HTMLElement, t: number, t0: number): void {
  const k = easeSpring(ramp(t, t0, t0 + 0.5));
  node.style.transform = `translate(-50%, -50%) scale(${k.toFixed(3)})`;
}

/** A plan thumbnail fades up and settles into place from t0. */
function fadeUp(node: HTMLElement, t: number, t0: number): void {
  const p = easeOut(ramp(t, t0, t0 + 0.6));
  node.style.opacity = p.toFixed(3);
  node.style.transform = `translateY(${((1 - p) * 6).toFixed(2)}px)`;
}

/** One plan thumbnail: a house, and optionally a wing with the class that colours it. */
function plan(wingClass: string | null): { box: HTMLDivElement; wing: SVGPathElement | null } {
  const wing = wingClass ? s("path", { d: WING, class: wingClass }) : null;
  const box = h("div", { class: "tl-br-th" }, s("svg", { class: "tl-br-plan", viewBox: "0 0 64 44", "aria-hidden": "true" }, s("path", { d: HOUSE }), wing));
  return { box, wing };
}

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;

  const mainLine = s("path", { class: "tl-br-main" });
  const branchCurve = s("path", { class: "tl-br-branch" });
  const laneLine = s("path", { class: "tl-br-branch" });
  const mergeCurve = s("path", { class: "tl-br-branch" });
  const lines = s("svg", { class: "tl-br-lines", "aria-hidden": "true" }, mainLine, branchCurve, laneLine, mergeCurve);

  const dotMain = [0, 1, 2, 3].map(() => h("span", { class: "tl-br-dot" }));
  const dotLane = [0, 1].map(() => h("span", { class: "tl-br-dot tl-br-dot-branch" }));
  const nameMain = h("span", { class: "tl-br-name tl-br-name-main", text: "main" });
  const nameLane = h("span", { class: "tl-br-name tl-br-name-branch", text: "option-b" });

  const mainThumbs = [plan(null), plan(null), plan(null), plan("tl-br-wing-merge")];
  const laneThumbs = [plan("tl-br-wing-new"), plan("tl-br-wing-new")];

  const box = h(
    "div",
    { class: "tl-br", "aria-hidden": "true" },
    lines,
    nameMain,
    nameLane,
    ...dotMain,
    ...dotLane,
    ...mainThumbs.map((p) => p.box),
    ...laneThumbs.map((p) => p.box),
  );
  art.append(box);

  let W = 0;
  let H = 0;
  let mainY = 0;
  let laneY = 0;
  let thumbW = 0;
  let thumbH = 0;
  let len = { main: 1, branch: 1, lane: 1, merge: 1 };

  // Places every line, dot, thumbnail and name for a picture of w by hgt pixels.
  const layout = (w: number, hgt: number): void => {
    W = w;
    H = hgt;
    thumbW = clamp(0.11 * W, 40, 68);
    thumbH = thumbW * 0.69;
    mainY = thumbH + 34;
    laneY = Math.max(mainY + 60, H - thumbH - 30);
    const x = (f: number): number => f * W;
    lines.setAttribute("viewBox", `0 0 ${W} ${H}`);
    mainLine.setAttribute("d", `M${x(AT.start)} ${mainY}H${x(AT.end)}`);
    branchCurve.setAttribute("d", curve(x(AT.d2), mainY, x(AT.lane0), laneY));
    laneLine.setAttribute("d", `M${x(AT.lane0)} ${laneY}H${x(AT.lane1)}`);
    mergeCurve.setAttribute("d", curve(x(AT.lane1), laneY, x(AT.d4), mainY));
    len = {
      main: mainLine.getTotalLength(),
      branch: branchCurve.getTotalLength(),
      lane: laneLine.getTotalLength(),
      merge: mergeCurve.getTotalLength(),
    };

    const put = (node: HTMLElement, left: number, top: number): void => {
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    };
    [AT.d1, AT.d2, AT.d3, AT.d4].forEach((f, i) => put(dotMain[i] as HTMLElement, x(f), mainY));
    [AT.o1, AT.o2].forEach((f, i) => put(dotLane[i] as HTMLElement, x(f), laneY));
    const size = (p: { box: HTMLDivElement }, f: number, top: number): void => {
      p.box.style.width = `${thumbW}px`;
      p.box.style.height = `${thumbH}px`;
      put(p.box, x(f) - thumbW / 2, top);
    };
    [AT.d1, AT.d2, AT.d3, AT.d4].forEach((f, i) => size(mainThumbs[i] as (typeof mainThumbs)[number], f, mainY - 16 - thumbH));
    [AT.o1, AT.o2].forEach((f, i) => size(laneThumbs[i] as (typeof laneThumbs)[number], f, laneY + 16));
    put(nameMain, x(AT.start), mainY + 10);
    put(nameLane, x(AT.lane0) + 6, laneY - 22);
  };

  animate(art, (time) => {
    if (box.clientWidth !== W || box.clientHeight !== H) layout(box.clientWidth, box.clientHeight);
    if (W === 0 || H === 0) return;
    // one loop: draw, merge, hold, then fade out before it starts again
    const t = time % LOOP;
    box.style.opacity = (1 - easeInOut(ramp(t, 8.9, 9.7))).toFixed(3);

    draw(mainLine, len.main, easeInOut(ramp(t, 0.3, 2.8)));
    draw(branchCurve, len.branch, easeInOut(ramp(t, 1.2, 2.2)));
    draw(laneLine, len.lane, easeInOut(ramp(t, 2.2, 3.6)));
    draw(mergeCurve, len.merge, easeInOut(ramp(t, 4.8, 5.8)));

    pop(dotMain[0] as HTMLElement, t, mainAt(AT.d1));
    pop(dotMain[1] as HTMLElement, t, mainAt(AT.d2));
    pop(dotMain[2] as HTMLElement, t, mainAt(AT.d3));
    pop(dotMain[3] as HTMLElement, t, 5.8);
    pop(dotLane[0] as HTMLElement, t, laneAt(AT.o1));
    pop(dotLane[1] as HTMLElement, t, laneAt(AT.o2));

    fadeUp(mainThumbs[0]?.box as HTMLElement, t, mainAt(AT.d1) + 0.3);
    fadeUp(mainThumbs[1]?.box as HTMLElement, t, mainAt(AT.d2) + 0.3);
    fadeUp(mainThumbs[2]?.box as HTMLElement, t, mainAt(AT.d3) + 0.3);
    fadeUp(mainThumbs[3]?.box as HTMLElement, t, 6.0);
    fadeUp(laneThumbs[0]?.box as HTMLElement, t, laneAt(AT.o1) + 0.3);
    fadeUp(laneThumbs[1]?.box as HTMLElement, t, laneAt(AT.o2) + 0.3);

    // the wing on option-b is new, so it is brand coloured; on main it settles to the plain colour after the merge
    const newWing = easeOut(ramp(t, 3.9, 4.5));
    laneThumbs.forEach((p) => {
      if (p.wing) p.wing.style.opacity = newWing.toFixed(3);
    });
    const mergeWing = mainThumbs[3]?.wing;
    if (mergeWing) {
      mergeWing.style.opacity = easeOut(ramp(t, 6.0, 6.4)).toFixed(3);
      const brand = Math.round((1 - easeInOut(ramp(t, 6.4, 7.6))) * 100);
      mergeWing.style.stroke = `color-mix(in srgb, var(--brand) ${brand}%, var(--text-2))`;
    }

    nameMain.style.opacity = easeOut(ramp(t, 0.6, 1.2)).toFixed(3);
    nameLane.style.opacity = easeOut(ramp(t, 2.4, 3.0)).toFixed(3);
  }, 7.8);
}
